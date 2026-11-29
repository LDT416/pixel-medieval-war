import type { Battalion, Company, Order } from '../arenaTypes';
import type { SimWorld } from '../world';
import { artillery as isArtillery, guard as isGuard, lineTroop as isLineTroop, mounted as isMounted, standard as isStandard } from '../units/abilities';
import { WIDTH, HEIGHT, behindCrest, ridgeLine } from '../maps';
import { RANGE, PACE } from '../scale';
import { dist, volley } from '../combat';
import { formationTicks } from '../units/roster';
import { commandIntent, applyIntent } from '../commands';
import { BAYONET, REFLEX, REACTION_TICKS, playerInitiative } from './reflexConfig';
import { logAiEvent } from './commandChain';

/** 判断某条连级自主规则是否对该连启用（AI 全部启用，玩家受 playerInitiative 约束）。 */
export function initiativeEnabled(w: SimWorld, c: Company, key: keyof typeof playerInitiative): boolean {
    if (w.controller[c.faction] === 'ai') return true;
    if (w.controller[c.faction] === 'player') return playerInitiative[key];
    return false;
}

/** 4.1 维护连队军官状态：军官阵亡后记录时间戳，120 帧后由存活士兵接任。 */
export function maintainOfficer(w: SimWorld, c: Company) {
    if (c.line === 5 || isArtillery(c) || c.alive <= 0 || c.status === 'gone') return;
    const hasOfficer = c.members.some(u => u.hp > 0 && u.officer);
    if (hasOfficer) {
        c.officerDeadAt = -1;
        return;
    }
    if (c.officerDeadAt < 0) {
        c.officerDeadAt = w.tick;
        return;
    }
    if (w.tick - c.officerDeadAt >= REACTION_TICKS.officerReplaceTicks) {
        const replacement = c.members.find(u => u.hp > 0 && !u.escaped && !isStandard(u)) ?? c.members.find(u => u.hp > 0 && !u.escaped);
        if (replacement) {
            replacement.officer = true;
            c.officerDeadAt = -1;
        }
    }
}

/** 4.1 计算连队当前反应时间（tick）。 */
export function getReactionTicks(w: SimWorld, c: Company): number {
    let ticks: number = isGuard(c) ? REACTION_TICKS.guard : isLineTroop(c) ? REACTION_TICKS.line : REACTION_TICKS.other;
    const hasOfficer = c.members.some(u => u.hp > 0 && u.officer);
    if (!hasOfficer && c.line !== 5 && !isArtillery(c)) {
        ticks += REACTION_TICKS.officerDeadPenalty;
    }
    if (c.status === 'shaken') ticks += REACTION_TICKS.shakenPenalty;
    if (c.smoke > REACTION_TICKS.heavySmokeThreshold) ticks += REACTION_TICKS.heavySmokePenalty;
    return ticks;
}

/** 4.3 K1 在 damage() 中调用：记录攻击来源与来向角（保留最近 300 帧）。 */
export function recordCompanyHit(w: SimWorld, victim: Company, by: Company | null) {
    if (!by || by.faction === victim.faction) return;
    const angle = Math.atan2(by.y - victim.y, by.x - victim.x);
    victim.hitLog.push({ tick: w.tick, byCompany: by.id, angle });
    const cutoff = w.tick - REFLEX.hitLogWindow;
    while (victim.hitLog.length && victim.hitLog[0].tick < cutoff) {
        victim.hitLog.shift();
    }
}

/** 4.3 K8 请求连队上刺刀（耗时 45 帧，期间可移动但不能装填）。 */
export function requestBayonetFix(w: SimWorld, c: Company) {
    if (!isLineTroop(c) && !isGuard(c)) return;
    if (c.bayonet !== 'unfixed') return;
    c.bayonet = 'fixing';
    c.bayonetUntil = w.tick + BAYONET.fixTicks;
    c.bayonetSafeSince = -1;
}

/** 4.3 K8 每 6 帧推进刺刀状态（装填冻结、完成切换、600 帧安全后退下刺刀）。 */
export function updateBayonetState(w: SimWorld, c: Company, nearestEnemyDist: number, nearestEnemyInfDist: number) {
    if (!isLineTroop(c) && !isGuard(c)) return;
    if (!initiativeEnabled(w, c, 'k8Bayonet')) return;

    // 主动冲锋或在 150px 内出现敌步兵时自动上刺刀
    if (c.order === 'assault' || c.assaultStage !== 'idle' || nearestEnemyInfDist <= BAYONET.autoFixInfantryDist) {
        requestBayonetFix(w, c);
    }

    if (c.bayonet === 'fixing') {
        // 上刺刀期间禁止装填：把正在装填士兵的装填完成时间顺延本步 6 帧
        for (const u of c.members) {
            if (u.hp > 0 && u.loadedAt > w.tick) u.loadedAt += 6;
        }
        if (w.tick >= c.bayonetUntil) {
            c.bayonet = 'fixed';
            c.bayonetSafeSince = -1;
        }
        return;
    }

    if (c.bayonet === 'fixed') {
        const safe = !c.engaged && c.order !== 'assault' && c.assaultStage === 'idle' && nearestEnemyDist > BAYONET.unfixSafeDist;
        if (safe) {
            if (c.bayonetSafeSince < 0) c.bayonetSafeSince = w.tick;
            else if (w.tick - c.bayonetSafeSince >= BAYONET.unfixSafeTicks) {
                c.bayonet = 'unfixed';
                c.bayonetSafeSince = -1;
            }
        } else {
            c.bayonetSafeSince = -1;
        }
    }
}

export interface ReflexStepResult {
    /** K6 判定敌骑到达时间 < 结方阵时间：禁止变方阵，保持横队近距齐射并上刺刀。 */
    suppressSquare: boolean;
    /** K7 正在留弹等待 80~120px 近距齐射：抑制远距普射。 */
    holdForCloseVolley: boolean;
    /** K1 独立连或端连侧后还击目标连 id（-1 表示无）。 */
    overrideTargetId: number;
    /** K1 强制转向朝向角（独立连侧后转向，undefined 表示无）。 */
    overrideFacing?: number;
    /** 是否触发了优先级 2 生存反射（可覆盖玩家 holdFire）。 */
    emergencyOverride: boolean;
}

/** 4.3 K6 + K7 + K1 生存反射主入口（在 updateCompany 每 6 帧调用，按优先级 2 -> 3 执行）。 */
export function stepCompanyReflexes(w: SimWorld, c: Company): ReflexStepResult {
    const res: ReflexStepResult = {
        suppressSquare: false,
        holdForCloseVolley: false,
        overrideTargetId: -1,
        emergencyOverride: false,
    };

    if (c.alive <= 0 || c.status === 'rout' || c.status === 'gone' || c.line === 5 || isArtillery(c)) {
        return res;
    }

    maintainOfficer(w, c);

    // 清理过期 hitLog
    const cutoff = w.tick - REFLEX.hitLogWindow;
    while (c.hitLog.length && c.hitLog[0].tick < cutoff) c.hitLog.shift();

    // 统计最近可见敌军与敌步兵距离
    let nearestEnemyDist = Infinity;
    let nearestEnemyInfDist = Infinity;
    let incomingHorse: { company: Company; dist: number; eta: number } | null = null;
    let incomingInfCharge: { company: Company; dist: number; urgent: boolean } | null = null;

    const isFoot = isLineTroop(c) || isGuard(c);

    for (const o of w.companies) {
        if (o.faction === c.faction || o.alive <= 0 || o.status === 'gone' || o.line === 5) continue;
        const d = dist(c, o);
        if (d < nearestEnemyDist) nearestEnemyDist = d;
        if (!isMounted(o) && !isArtillery(o) && o.status !== 'rout' && d < nearestEnemyInfDist) {
            nearestEnemyInfDist = d;
        }
        if (!isFoot || o.status === 'rout' || !w.sight.canSee(w, c, o)) continue;

        // K6 检测敌骑来袭
        if (isMounted(o) && d <= 450 && o.alive >= 6) {
            const sp = Math.hypot(o.vx, o.vy);
            const effSp = Math.max(sp, o.cavSpeed || 0, o.order === 'charge' ? PACE.horseSprint * 0.75 : 0);
            const toCx = (c.x - o.x) / Math.max(1, d), toCy = (c.y - o.y) / Math.max(1, d);
            const closing = sp > 15 ? (o.vx * toCx + o.vy * toCy) / sp : (o.order === 'charge' ? 1 : 0);
            const targetingUs = o.order === 'charge' && (o.forced === c.id || (c.battalion >= 0 && o.forced >= 0 && w.companies[o.forced]?.battalion === c.battalion) || d <= 260);
            if ((targetingUs || (effSp > 85 && closing > 0.55)) && effSp > 20) {
                const eta = Math.max(0, (d - 40) / (effSp / 30));
                if (!incomingHorse || eta < incomingHorse.eta) {
                    incomingHorse = { company: o, dist: d, eta };
                }
            }
        }

        // K7 检测敌步兵冲锋来袭：必须真正在朝本连接近（closingSpeed > 25 或 stage === signal/rush 且距离 <= 280），
        // 避免卡在远处的假想冲锋导致本连无限憋枪不还击
        if ((isLineTroop(o) || isGuard(o)) && d <= 340) {
            const isAssault = o.assaultStage === 'signal' || o.assaultStage === 'rush' || (o.order === 'assault' && d <= 280);
            const sp = Math.hypot(o.vx, o.vy);
            const toCx = (c.x - o.x) / Math.max(1, d), toCy = (c.y - o.y) / Math.max(1, d);
            const closingSpeed = o.vx * toCx + o.vy * toCy;
            const closingDot = sp > 5 ? closingSpeed / sp : 0;
            const facingUs = (o.hx * toCx + o.hy * toCy) > 0.55;
            const targetedUs = o.forced === c.id || o.target === c.id || (c.battalion >= 0 && o.target >= 0 && w.companies[o.target]?.battalion === c.battalion);
            const actuallyClosing = closingSpeed > 25 || o.assaultStage === 'signal';
            const fastApproach = d <= REFLEX.k7ApproachDist && sp > 55 && closingDot > 0.55;
            if ((isAssault && actuallyClosing && (targetedUs || (facingUs && d <= 220))) || fastApproach) {
                const urgent = o.assaultStage === 'rush' || o.assaultStage === 'signal' || fastApproach;
                if (!incomingInfCharge || d < incomingInfCharge.dist) {
                    incomingInfCharge = { company: o, dist: d, urgent };
                }
            }
        }
    }

    // 推进 K8 上刺刀状态
    updateBayonetState(w, c, nearestEnemyDist, nearestEnemyInfDist);

    // 优先级 1：溃散或白刃中不做低级反射
    if (c.engaged) return res;

    // 优先级 2A：K6 敌骑来袭、来不及结方阵
    if (isFoot && incomingHorse && initiativeEnabled(w, c, 'k6AntiCavalry')) {
        const sqTicks = formationTicks(c, 'square', c.status === 'shaken');
        if (c.formation !== 'square' && incomingHorse.eta < sqTicks) {
            res.suppressSquare = true;
            res.emergencyOverride = true;
            res.overrideTargetId = incomingHorse.company.id;
            res.overrideFacing = Math.atan2(incomingHorse.company.y - c.y, incomingHorse.company.x - c.x);
            requestBayonetFix(w, c);
            if (w.tick - c.closeVolleyAt > 90 && c.ammo > 0) {
                if (incomingHorse.dist > REFLEX.k6CloseVolleyMax && incomingHorse.dist <= 280) {
                    res.holdForCloseVolley = true;
                    c.reflexPending = { kind: 'k6_wait_volley', readyAt: w.tick + 90, targetId: incomingHorse.company.id };
                } else if (incomingHorse.dist <= REFLEX.k6CloseVolleyMax) {
                    fireEmergencyCloseVolley(w, c, incomingHorse.company);
                    if (c.reflexPending?.kind === 'k6_wait_volley') c.reflexPending = undefined;
                }
            }
            return res;
        }
    }

    // 优先级 2B：K7 敌步兵冲锋来袭
    if (isFoot && incomingInfCharge && initiativeEnabled(w, c, 'k7AntiCharge')) {
        res.emergencyOverride = true;
        res.overrideTargetId = incomingInfCharge.company.id;
        res.overrideFacing = Math.atan2(incomingInfCharge.company.y - c.y, incomingInfCharge.company.x - c.x);
        requestBayonetFix(w, c);

        if (w.tick - c.closeVolleyAt > 90 && c.ammo > 0) {
            if (incomingInfCharge.dist > REFLEX.k7CloseVolleyMax && incomingInfCharge.dist <= 320) {
                const alreadyWaiting = c.reflexPending?.kind === 'k7_wait_volley' && c.reflexPending.targetId === incomingInfCharge.company.id;
                if (!alreadyWaiting) {
                    c.reflexPending = { kind: 'k7_wait_volley', readyAt: w.tick + 90, targetId: incomingInfCharge.company.id };
                    res.holdForCloseVolley = true;
                } else if (w.tick < c.reflexPending!.readyAt) {
                    res.holdForCloseVolley = true;
                } else {
                    // 留弹超时仍未进入 120px，解除留弹允许正常开火
                    c.reflexPending = undefined;
                }
            } else if (incomingInfCharge.dist <= REFLEX.k7CloseVolleyMax) {
                const aliveBefore = incomingInfCharge.company.alive;
                fireEmergencyCloseVolley(w, c, incomingInfCharge.company);
                c.reflexPending = {
                    kind: 'k7_counter_check',
                    readyAt: w.tick + 18,
                    targetId: incomingInfCharge.company.id,
                    data: { aliveBefore },
                };
            }
        }

        if (
            c.reflexPending?.kind === 'k7_counter_check' &&
            w.tick >= c.reflexPending.readyAt &&
            c.reflexPending.targetId === incomingInfCharge.company.id
        ) {
            const aliveBefore = Number(c.reflexPending.data?.aliveBefore ?? 0);
            c.reflexPending = undefined;
            if (
                w.controller[c.faction] === 'ai' &&
                !w.noAssault[c.faction] &&
                c.formation !== 'square' &&
                c.morale >= REFLEX.k7CounterChargeMorale &&
                aliveBefore > 0 &&
                (aliveBefore - incomingInfCharge.company.alive) / aliveBefore >= REFLEX.k7CounterChargeEnemyLoss &&
                incomingInfCharge.dist <= 130
            ) {
                w.applyAiIntent(c, { order: 'assault', forced: incomingInfCharge.company.id }, 'local');
                c.charges++;
                logAiEvent(w, {
                    tick: w.tick,
                    faction: c.faction,
                    level: 'L3',
                    unitKind: 'company',
                    unitId: c.id,
                    action: 'k7_counter_charge',
                    score: 1,
                    top3: [],
                    reasonType: 'reflex',
                    reason: `近距齐射重创冲锋敌军，士气 ${Math.round(c.morale)} 发起短距反冲锋`,
                    data: { target: incomingInfCharge.company.id, dist: Math.round(incomingInfCharge.dist) },
                });
            }
        }
        return res;
    }

    // 优先级 3：K1 遭侧后攻击转向还击（含反应时间，以及防 G1 被动挨打自卫）
    if (initiativeEnabled(w, c, 'k1FlankRetaliate')) {
        const k1 = evaluateK1FlankRetaliate(w, c);
        if (k1) {
            res.overrideTargetId = k1.targetId;
            res.overrideFacing = k1.facing;
            return res;
        }
    }

    // 防被动挨打自卫（G1）：仅在非侧后反应等待期（k1_wait），对正面被可见 <=1000px 敌连命中 >= 2 次且连续 140 帧没射出子弹的连：
    // 有弹药时尝试对攻击者直接自卫开火；若因友军挡火线连续 180 帧打不出或弹药耗尽，则主动侧移/微退脱离死角
    if (isFoot && !c.engaged && c.reflexPending?.kind !== 'k1_wait') {
        const recent = countRecentHits(w, c, REFLEX.hitLogWindow);
        const lastShotTick = c.members.reduce((mx, u) => u.firedAt > mx ? u.firedAt : mx, -9999);
        const isFrontHit = recent.bestSrc
            ? ((recent.bestSrc.x - c.x) * c.hx + (recent.bestSrc.y - c.y) * c.hy) / Math.max(1, dist(c, recent.bestSrc)) >= REFLEX.k1FrontConeCos
            : false;
        if (recent.bestSrc && isFrontHit && recent.bestCount >= 2 && w.tick - lastShotTick >= 140) {
            if (c.ammo > 0) res.overrideTargetId = recent.bestSrc.id;
            if (w.controller[c.faction] === 'ai' && w.tick - lastShotTick >= 180) {
                if (c.battalion >= 0 && c.battalionSlot >= 0) {
                    const bat = w.battalions[c.battalion];
                    if (bat && bat.order !== 'assault' && !bat.sidestepGoal) {
                        const sideDir = (bat.id % 2 ? 1 : -1);
                        const tx = -bat.hy * sideDir, ty = bat.hx * sideDir;
                        const sx = Math.max(160, Math.min(WIDTH - 160, bat.x + tx * 200 - bat.hx * 80));
                        const sy = Math.max(160, Math.min(HEIGHT - 160, bat.y + ty * 200 - bat.hy * 80));
                        bat.sidestepGoal = { x: sx, y: sy, until: w.tick + 180 };
                        if (bat.order === 'hold') { bat.homeX = sx; bat.homeY = sy; }
                    }
                } else {
                    // 独立连或配属散兵连：后撤/侧移 140px 脱离挨打死角
                    const dx = c.x - recent.bestSrc.x, dy = c.y - recent.bestSrc.y, d = Math.max(1, Math.hypot(dx, dy));
                    const nx = Math.max(120, Math.min(WIDTH - 120, c.x + (dx / d) * 140));
                    const ny = Math.max(120, Math.min(HEIGHT - 120, c.y + (dy / d) * 140));
                    w.applyAiIntent(c, { homeX: nx, homeY: ny }, 'local');
                }
            }
        }
    }

    // 补充防被动挨打（G1）：骑兵静止待命时若 150 帧内被可见敌火枪命中 >= 3 次且无冲锋任务，脱离火枪射程避免站桩白挨打
    if (isMounted(c) && w.controller[c.faction] === 'ai' && c.order !== 'charge' && c.chargePhase === 'idle') {
        const recent = countRecentHits(w, c, REFLEX.k1TriggerWindow);
        if (recent.bestSrc && recent.bestCount >= REFLEX.k1MinHits && Math.hypot(c.vx, c.vy) < 12) {
            const dx = c.x - recent.bestSrc.x, dy = c.y - recent.bestSrc.y, d = Math.max(1, Math.hypot(dx, dy));
            const retreatX = Math.max(120, Math.min(WIDTH - 120, c.x + (dx / d) * 260));
            const retreatY = Math.max(120, Math.min(HEIGHT - 120, c.y + (dy / d) * 260));
            w.applyAiIntent(c, { homeX: retreatX, homeY: retreatY }, 'local');
        }
    }

    return res;
}

/** 每帧极轻量检查等待近距齐射的连（K6/K7），精确在 60~100px / 80~120px 窗口瞬时击发。 */
export function tickUrgentCloseVolley(w: SimWorld) {
    for (const c of w.companies) {
        const pend = c.reflexPending;
        if (!pend || (pend.kind !== 'k6_wait_volley' && pend.kind !== 'k7_wait_volley')) continue;
        if (c.alive <= 0 || c.status === 'rout' || c.status === 'gone' || c.engaged || c.ammo <= 0 || w.tick > pend.readyAt) {
            c.reflexPending = undefined;
            continue;
        }
        const target = w.companies[pend.targetId];
        if (!target || target.alive <= 0 || target.status === 'rout' || target.status === 'gone') {
            c.reflexPending = undefined;
            continue;
        }
        const d = dist(c, target);
        const fireRange = pend.kind === 'k6_wait_volley' ? REFLEX.k6CloseVolleyMax : REFLEX.k7CloseVolleyMax;
        if (d <= fireRange && w.tick - c.closeVolleyAt > 90) {
            const aliveBefore = target.alive;
            fireEmergencyCloseVolley(w, c, target);
            if (pend.kind === 'k7_wait_volley') {
                c.reflexPending = {
                    kind: 'k7_counter_check',
                    readyAt: w.tick + 18,
                    targetId: target.id,
                    data: { aliveBefore },
                };
            } else {
                c.reflexPending = undefined;
            }
        }
    }
}

/** 优先级 2 紧急近距齐射（可覆盖玩家 holdFire，并让已装填步兵急停齐射）。 */
function fireEmergencyCloseVolley(w: SimWorld, c: Company, target: Company) {
    const dx = target.x - c.x, dy = target.y - c.y, d = Math.max(1, Math.hypot(dx, dy));
    c.hx = dx / d; c.hy = dy / d;
    for (const u of c.members) {
        if (u.hp > 0 && u.ammo > 0 && u.loadedAt <= w.tick) {
            u.moving = false;
            u.vx = 0;
            u.vy = 0;
            if (u.fireAt > w.tick) u.fireAt = -1;
        }
    }
    const beforeVolleys = c.volleys;
    volley(w, c, target, true, true);
    if (c.volleys > beforeVolleys) {
        c.closeVolleyAt = w.tick;
        logAiEvent(w, {
            tick: w.tick,
            faction: c.faction,
            level: 'L3',
            unitKind: 'company',
            unitId: c.id,
            action: 'close_volley_reflex',
            score: 1,
            top3: [],
            reasonType: 'reflex',
            reason: `敌军逼近至 ${Math.round(d)}px，打出近距齐射并上刺刀`,
            data: { target: target.id, dist: Math.round(d), bayonet: c.bayonet },
        });
    }
}

function countRecentHits(w: SimWorld, c: Company, windowTicks: number): { bestSrc: Company | null; bestCount: number; counts: Map<number, number> } {
    const counts = new Map<number, number>();
    const cutoff = w.tick - windowTicks;
    for (let i = c.hitLog.length - 1; i >= 0; i--) {
        const h = c.hitLog[i];
        if (h.tick < cutoff) break;
        counts.set(h.byCompany, (counts.get(h.byCompany) ?? 0) + 1);
    }
    let bestSrc: Company | null = null, bestCount = 0;
    for (const [srcId, cnt] of counts) {
        const src = w.companies[srcId];
        if (!src || src.faction === c.faction || src.alive <= 0 || src.status === 'gone' || src.line === 5) continue;
        if (dist(c, src) > RANGE.effective) continue;
        if (!w.sight.canSee(w, c, src)) continue;
        if (cnt > bestCount) { bestCount = cnt; bestSrc = src; }
    }
    return { bestSrc, bestCount, counts };
}

/** 4.3 K1：遭侧后攻击转向还击（独立连转向、营端连折钩、营中连/背后受击触发营朝向豁免）。 */
function evaluateK1FlankRetaliate(w: SimWorld, c: Company): { targetId: number; facing?: number } | null {
    if (!isLineTroop(c) && !isGuard(c)) return null;

    if (c.reflexPending?.kind === 'k1_active') {
        const src = w.companies[c.reflexPending.targetId];
        if (src && src.alive > 0 && src.status !== 'gone' && dist(c, src) <= RANGE.effective && w.sight.canSee(w, c, src) && w.tick <= c.reflexPending.readyAt) {
            return applyK1Action(w, c, src);
        }
        c.reflexPending = undefined;
    }

    const counts = new Map<number, number>();
    const cutoff = w.tick - REFLEX.k1TriggerWindow;
    for (let i = c.hitLog.length - 1; i >= 0; i--) {
        const h = c.hitLog[i];
        if (h.tick < cutoff) break;
        counts.set(h.byCompany, (counts.get(h.byCompany) ?? 0) + 1);
    }

    let bestFlank: Company | null = null, bestFlankHits = 0;
    let bestFront: Company | null = null, bestFrontHits = 0;
    for (const [srcId, cnt] of counts) {
        if (cnt < REFLEX.k1MinHits) continue;
        const src = w.companies[srcId];
        if (!src || src.faction === c.faction || src.alive <= 0 || src.status === 'gone' || src.line === 5) continue;
        const d = dist(c, src);
        if (d > RANGE.effective || !w.sight.canSee(w, c, src)) continue;
        const dot = ((src.x - c.x) * c.hx + (src.y - c.y) * c.hy) / Math.max(1, d);
        if (dot < REFLEX.k1FrontConeCos) {
            if (cnt > bestFlankHits) { bestFlankHits = cnt; bestFlank = src; }
        } else {
            if (cnt > bestFrontHits) { bestFrontHits = cnt; bestFront = src; }
        }
    }

    if (bestFlank) {
        if (c.reflexPending?.kind === 'k1_wait' && c.reflexPending.targetId === bestFlank.id) {
            if (w.tick >= c.reflexPending.readyAt) {
                c.reflexPending = { kind: 'k1_active', readyAt: w.tick + 210, targetId: bestFlank.id };
                logAiEvent(w, {
                    tick: w.tick,
                    faction: c.faction,
                    level: 'L3',
                    unitKind: 'company',
                    unitId: c.id,
                    action: 'k1_flank_retaliate',
                    score: bestFlankHits,
                    top3: [],
                    reasonType: 'reflex',
                    reason: `侧后遭 ${bestFlank.name} 命中 ${bestFlankHits} 次，转向还击`,
                    data: { attacker: bestFlank.id, hits: bestFlankHits },
                });
                return applyK1Action(w, c, bestFlank);
            }
            return null;
        }
        const react = getReactionTicks(w, c);
        c.reflexPending = { kind: 'k1_wait', readyAt: w.tick + react, targetId: bestFlank.id };
        return null;
    }

    if (bestFront && c.target !== bestFront.id) {
        return { targetId: bestFront.id };
    }
    return null;
}

function applyK1Action(w: SimWorld, c: Company, src: Company): { targetId: number; facing?: number } {
    const wantAng = Math.atan2(src.y - c.y, src.x - c.x);
    const bat = c.battalion >= 0 ? w.battalions[c.battalion] : null;
    const batComps = bat ? bat.companies.map(id => w.companies[id]).filter(m => m && m.alive > 0 && m.status !== 'rout' && m.status !== 'gone') : [];
    if (!bat || batComps.length <= 1) {
        return { targetId: src.id, facing: wantAng };
    }

    const dBat = Math.max(1, dist(bat, src));
    const batDot = ((src.x - bat.x) * bat.hx + (src.y - bat.y) * bat.hy) / dBat;
    const isLeftEnd = batComps[0].id === c.id;
    const isRightEnd = batComps[batComps.length - 1].id === c.id;
    const isEndComp = isLeftEnd || isRightEnd;

    const cutoff300 = w.tick - REFLEX.hitLogWindow;
    let srcHitsOnBat = 0;
    let frontHitsOnBat = 0;
    const curFrontTargetBat = bat.target;
    const curFrontTargetComp = bat.targetCompany;
    for (const m of batComps) {
        for (let i = m.hitLog.length - 1; i >= 0; i--) {
            const h = m.hitLog[i];
            if (h.tick < cutoff300) break;
            const byC = w.companies[h.byCompany];
            if (h.byCompany === src.id || (src.battalion >= 0 && byC?.battalion === src.battalion)) {
                srcHitsOnBat++;
            } else if (h.byCompany === curFrontTargetComp || (curFrontTargetBat >= 0 && byC?.battalion === curFrontTargetBat)) {
                frontHitsOnBat++;
            }
        }
    }

    if (isEndComp && batDot > -0.45 && frontHitsOnBat > srcHitsOnBat) {
        const baseAng = Math.atan2(bat.hy, bat.hx);
        let diff = wantAng - baseAng;
        while (diff > Math.PI) diff -= 2 * Math.PI;
        while (diff < -Math.PI) diff += 2 * Math.PI;
        c.refuseAngle = diff;
        if (isLeftEnd) bat.refusedLeft = true;
        if (isRightEnd) bat.refusedRight = true;
        return { targetId: src.id };
    }

    if (srcHitsOnBat >= frontHitsOnBat) {
        bat.reflexTargetOverride = {
            companyId: src.id,
            battalionId: src.battalion,
            until: w.tick + REFLEX.k1BattalionOverrideTicks,
        };
        if (bat.stoppedAt < 0) bat.stoppedAt = w.tick;
        return { targetId: src.id };
    }

    if (isEndComp) {
        const baseAng = Math.atan2(bat.hy, bat.hx);
        let diff = wantAng - baseAng;
        while (diff > Math.PI) diff -= 2 * Math.PI;
        while (diff < -Math.PI) diff += 2 * Math.PI;
        c.refuseAngle = diff;
        return { targetId: src.id };
    }
    return { targetId: src.id };
}

/**
 * 公共有序后撤函数（供 K4 严重损失后撤与后续 R6-01 retreat_rally 共同复用）。
 * 保持队形面朝敌人后撤 300~600px（或退到最近的反斜面），不触发溃散连锁士气打击；士气 >= 60 返回原任务位。
 */
export function withdraw(w: SimWorld, unit: Company | Battalion, reason: string): boolean {
    if ('companies' in unit) {
        const b = unit;
        if (b.holdPosition || b.withdrawState?.active) return false;
        const comps = b.companies.map(id => w.companies[id]).filter(c => c && c.alive > 0 && c.status !== 'rout' && c.status !== 'gone');
        if (!comps.length || comps.some(c => c.engaged)) return false;

        const target = computeWithdrawPoint(w, b.faction, b.x, b.y, b.hx, b.hy);
        b.withdrawState = {
            origX: b.homeX,
            origY: b.homeY,
            origOrder: b.order,
            targetX: target.x,
            targetY: target.y,
            reason,
            active: true,
        };
        if (w.controller[b.faction] === 'ai') {
            w.applyAiIntent(b, { order: 'hold', homeX: target.x, homeY: target.y }, 'local');
        } else {
            applyIntent(b, { order: 'hold', homeX: target.x, homeY: target.y });
        }
        b.stoppedAt = -1;
        b.aligned = false;
        logAiEvent(w, {
            tick: w.tick,
            faction: b.faction,
            level: 'L2',
            unitKind: 'battalion',
            unitId: b.id,
            action: 'withdraw',
            score: 1,
            top3: [],
            reasonType: 'reflex',
            reason,
            data: { fromX: Math.round(b.x), fromY: Math.round(b.y), toX: Math.round(target.x), toY: Math.round(target.y) },
        });
        return true;
    }

    const c = unit;
    if (c.holdPosition || c.withdrawState?.active || c.engaged || c.status === 'rout' || c.status === 'gone') return false;
    const target = computeWithdrawPoint(w, c.faction, c.x, c.y, c.hx, c.hy);
    c.withdrawState = {
        origX: c.homeX,
        origY: c.homeY,
        origOrder: c.order,
        targetX: target.x,
        targetY: target.y,
        reason,
        active: true,
    };
    if (w.controller[c.faction] === 'ai') {
        w.applyAiIntent(c, { order: 'hold', homeX: target.x, homeY: target.y }, 'local');
    } else {
        applyIntent(c, { order: 'hold', homeX: target.x, homeY: target.y });
    }
    logAiEvent(w, {
        tick: w.tick,
        faction: c.faction,
        level: 'L3',
        unitKind: 'company',
        unitId: c.id,
        action: 'withdraw',
        score: 1,
        top3: [],
        reasonType: 'reflex',
        reason,
        data: { fromX: Math.round(c.x), fromY: Math.round(c.y), toX: Math.round(target.x), toY: Math.round(target.y) },
    });
    return true;
}

function computeWithdrawPoint(w: SimWorld, faction: 0 | 1, x: number, y: number, hx: number, hy: number): { x: number; y: number } {
    const face = faction ? -1 : 1;
    if (w.layout.ridgeOwner === faction) {
        const rx = ridgeLine(y) - face * 140;
        const backDist = (x - rx) * face;
        if (backDist >= 250 && backDist <= 650 && behindCrest(rx, y, faction)) {
            return { x: Math.max(120, Math.min(WIDTH - 120, rx)), y: Math.max(120, Math.min(HEIGHT - 120, y)) };
        }
    }
    const distBack = (REFLEX.k4WithdrawMin + REFLEX.k4WithdrawMax) * 0.5;
    const bx = Math.hypot(hx, hy) > 0.1 ? -hx : -face;
    const by = Math.hypot(hx, hy) > 0.1 ? -hy : 0;
    return {
        x: Math.max(120, Math.min(WIDTH - 120, x + bx * distBack)),
        y: Math.max(120, Math.min(HEIGHT - 120, y + by * distBack)),
    };
}
