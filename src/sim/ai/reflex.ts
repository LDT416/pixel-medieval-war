import type { Battalion, Company, Order } from '../arenaTypes';
import type { SimWorld } from '../world';
import { artillery as isArtillery, guard as isGuard, lineTroop as isLineTroop, mounted as isMounted, standard as isStandard } from '../units/abilities';
import { WIDTH, HEIGHT, behindCrest, ridgeLine, ridge, coverAt, movementAt } from '../maps';
import { RANGE, PACE } from '../scale';
import { dist, volley, gunRange } from '../combat';
import { formationTicks } from '../units/roster';
import { commandIntent, applyIntent } from '../commands';
import { BAYONET, REFLEX, REACTION_TICKS, playerInitiative } from './reflexConfig';
import { logAiEvent } from './commandChain';
import { companyHalfWidth } from '../battalion';
import { setFormation } from '../strategy';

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
    /** 本连长期未开火且正遭射击时启用单连防被动挨打补射（不触发营内连双倍齐射）。 */
    selfDefenseFire: boolean;
    /** 防被动挨打（尤其静止骑兵遭火枪射击）脱离射程目标点。 */
    evadeGoal?: { x: number; y: number };
}

/** 4.3 K6 + K7 + K1 生存反射主入口（在 updateCompany 每 6 帧调用，按优先级 2 -> 3 执行）。 */
export function stepCompanyReflexes(w: SimWorld, c: Company): ReflexStepResult {
    const res: ReflexStepResult = {
        suppressSquare: false,
        holdForCloseVolley: false,
        overrideTargetId: -1,
        emergencyOverride: false,
        selfDefenseFire: false,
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
            const fastApproach = d <= REFLEX.k7ApproachDist && sp >= PACE.footRush * 0.78 && closingDot > 0.55;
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
            if (w.tick - c.closeVolleyAt > 180 && c.ammo > 0) {
                if (incomingHorse.dist > REFLEX.k6CloseVolleyMax && incomingHorse.dist <= 280) {
                    const alreadyWaiting = c.reflexPending?.kind === 'k6_wait_volley' && c.reflexPending.targetId === incomingHorse.company.id;
                    if (!alreadyWaiting) {
                        c.reflexPending = { kind: 'k6_wait_volley', readyAt: w.tick + 90, targetId: incomingHorse.company.id };
                        res.holdForCloseVolley = true;
                    } else if (w.tick < c.reflexPending!.readyAt) {
                        res.holdForCloseVolley = true;
                    } else {
                        c.reflexPending = undefined;
                    }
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

        if (w.tick - c.closeVolleyAt > 180 && c.ammo > 0) {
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

    // 优先级 4：K4 严重损失有序后撤（独立连；营级由 stepBattalionAutonomy 统一处理）
    if (isFoot && c.battalion < 0) {
        stepCompanyWithdraw(w, c);
    }

    // 优先级 6A：K5 躲避炮火（跪下降低身高、纵队改横队、700px 内出现敌步骑立即起立）
    if (isFoot) {
        stepK5ArtilleryDodge(w, c, nearestEnemyDist);
    }

    // 优先级 6B：K2 让路与归位（低优先级驻守/预备连为高优先级推进/冲锋/挂车炮兵让出通道，通过后 300 帧内归位）
    if (isFoot) {
        stepK2Yield(w, c);
    }

    // 优先级 6C：K3 独立连找有利地形（每 1800 帧最多一次；营级由 stepBattalionAutonomy 整营一起动）
    if (isFoot && c.battalion < 0 && !c.withdrawState?.active && !c.yieldState?.active) {
        stepK3CompanySeekTerrain(w, c, nearestEnemyDist);
    }

    // 防被动挨打自卫（G1）：仅在非侧后反应等待期（k1_wait），且本连实际停滞在原地（speed < 6）且连续 >= 180 帧未开火、
    // 却在近 300 帧被可见 <=1000px 敌连命中 >= 2 次时介入；绝不干扰正在正常齐射或行进中的连队！
    if (isFoot && !c.engaged && c.reflexPending?.kind !== 'k1_wait') {
        const recent = countRecentHits(w, c, REFLEX.hitLogWindow);
        const lastShotTick = c.members.reduce((mx, u) => u.firedAt > mx ? u.firedAt : mx, -9999);
        const haltedNow = Math.hypot(c.vx, c.vy) < 6;
        if (recent.bestSrc && recent.bestCount >= 2 && w.tick - lastShotTick >= 180 && haltedNow) {
            const dSrc = dist(c, recent.bestSrc);
            if (c.formation === 'column') setFormation(w, c, 'line');
            if (c.ammo > 0 && dSrc < RANGE.effective) {
                res.overrideTargetId = recent.bestSrc.id;
                res.selfDefenseFire = true;
            }
            if (w.controller[c.faction] === 'ai' && (c.ammo <= 0 || dSrc >= RANGE.effective - 30 || w.tick - lastShotTick >= 220)) {
                const dx = c.x - recent.bestSrc.x, dy = c.y - recent.bestSrc.y, d = Math.max(1, Math.hypot(dx, dy));
                if (c.withdrawState?.active) {
                    const nx = Math.max(120, Math.min(WIDTH - 120, c.x + (dx / d) * 240));
                    const ny = Math.max(120, Math.min(HEIGHT - 120, c.y + (dy / d) * 240));
                    c.withdrawState.targetX = nx; c.withdrawState.targetY = ny;
                    w.applyAiIntent(c, { homeX: nx, homeY: ny }, 'local');
                } else if (c.battalion >= 0 && c.battalionSlot >= 0) {
                    const bat = w.battalions[c.battalion];
                    if (bat && bat.order !== 'assault' && (!bat.sidestepGoal || w.tick >= bat.sidestepGoal.until)) {
                        const preferSouth = bat.y < 520 ? 1 : bat.y > HEIGHT - 520 ? -1 : (bat.id % 2 ? 1 : -1);
                        const tx = -bat.hy, ty = bat.hx;
                        const sideDir = ty * preferSouth >= 0 ? 1 : -1;
                        const sx = Math.max(160, Math.min(WIDTH - 160, bat.x + tx * sideDir * 200 - bat.hx * 110));
                        const sy = Math.max(160, Math.min(HEIGHT - 160, bat.y + ty * sideDir * 200 - bat.hy * 110));
                        bat.sidestepGoal = { x: sx, y: sy, until: w.tick + 180 };
                        if (bat.order === 'hold') { w.applyAiIntent(bat, { homeX: sx, homeY: sy }, 'local'); }
                    }
                } else {
                    const nx = Math.max(120, Math.min(WIDTH - 120, c.x + (dx / d) * 180));
                    const ny = Math.max(120, Math.min(HEIGHT - 120, c.y + (dy / d) * 180));
                    w.applyAiIntent(c, { homeX: nx, homeY: ny }, 'local');
                }
            }
        }
    }

    // 补充防被动挨打（G1）：骑兵静止待命时若 300 帧内被可见敌火枪命中 >= 2 次且无冲锋任务，脱离火枪射程避免站桩白挨打
    if (isMounted(c) && w.controller[c.faction] === 'ai' && c.order !== 'charge' && c.chargePhase === 'idle') {
        const recent = countRecentHits(w, c, REFLEX.hitLogWindow);
        if (recent.bestSrc && recent.bestCount >= 2 && Math.hypot(c.vx, c.vy) < 18) {
            const dx = c.x - recent.bestSrc.x, dy = c.y - recent.bestSrc.y, d = Math.max(1, Math.hypot(dx, dy));
            const retreatX = Math.max(120, Math.min(WIDTH - 120, c.x + (dx / d) * 340));
            const retreatY = Math.max(120, Math.min(HEIGHT - 120, c.y + (dy / d) * 340));
            c.cavTask = 'none';
            c.restUntil = 0;
            res.evadeGoal = { x: retreatX, y: retreatY };
            w.applyAiIntent(c, { homeX: retreatX, homeY: retreatY }, 'local');
        }
    }

    return res;
}

/** 每帧极轻量检查等待近距齐射的连（K6/K7）与 K5 躲炮起立（敌步骑进入 700px 立即起立）。 */
export function tickUrgentCloseVolley(w: SimWorld) {
    const checkDuck = w.tick % 3 === 0;
    for (const c of w.companies) {
        if (checkDuck && c.artilleryDuckUntil > w.tick && c.alive > 0 && c.status !== 'rout' && c.status !== 'gone') {
            const safeR2 = (REFLEX.k5EnemySafeDist + 30) ** 2;
            let enemyClose700 = false;
            for (const o of w.companies) {
                if (o.faction === c.faction || o.alive <= 0 || o.status === 'rout' || o.status === 'gone' || o.line === 5 || isArtillery(o)) continue;
                const dx = o.x - c.x, dy = o.y - c.y;
                if (dx * dx + dy * dy <= safeR2) { enemyClose700 = true; break; }
            }
            if (enemyClose700 || c.order !== 'hold' || c.engaged) {
                c.artilleryDuckUntil = 0;
                for (const u of c.members) {
                    if (u.hp > 0 && u.kneelUntil > w.tick) {
                        u.kneelUntil = 0;
                        if (u.pose === 'kneel') u.pose = 'stand';
                    }
                }
            }
        }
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
        if (d <= fireRange && w.tick - c.closeVolleyAt > 180) {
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
    let readyMems = 0;
    for (const u of c.members) {
        if (u.hp > 0 && u.ammo > 0 && u.loadedAt <= w.tick) readyMems++;
    }
    if (readyMems < Math.max(2, Math.ceil(c.alive * 0.25))) return;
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
                c.reflexPending = { kind: 'k1_active', readyAt: w.tick + 200, targetId: bestFlank.id };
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
        bat.nextFireAt = Math.min(bat.nextFireAt, w.tick + 12);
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
        for (const c of comps) c.recentLosses.length = 0;
        b.withdrawCooldownUntil = w.tick + REFLEX.k4LossWindow;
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
            for (const c of comps) {
                w.applyAiIntent(c, { order: 'hold', forced: -1 }, 'local');
                c.assaultStage = 'idle';
            }
        } else {
            applyIntent(b, { order: 'hold', homeX: target.x, homeY: target.y });
            for (const c of comps) {
                applyIntent(c, { order: 'hold', forced: -1 });
                c.assaultStage = 'idle';
            }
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
    c.recentLosses.length = 0;
    c.withdrawCooldownUntil = w.tick + REFLEX.k4LossWindow;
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

/** 炮弹/榴弹落地时通知 120px 内的敌方步兵连（触发 K5 躲避炮火）。 */
export function notifyArtilleryLanding(w: SimWorld, shooterFaction: 0 | 1, x: number, y: number) {
    for (const c of w.companies) {
        if (c.faction === shooterFaction || c.alive <= 0 || c.status === 'rout' || c.status === 'gone' || c.line === 5) continue;
        if (!isLineTroop(c) && !isGuard(c)) continue;
        if (Math.hypot(c.x - x, c.y - y) <= REFLEX.k5ArtilleryRadius) {
            c.artilleryThreatAt = w.tick;
        }
    }
}

/** K5 躲避炮火：90 帧内 120px 落弹或被炮击、700px 无敌步骑、hold 状态 -> 全连跪下 & 纵队变横队；敌入 700px 立刻起立。 */
function stepK5ArtilleryDodge(w: SimWorld, c: Company, nearestEnemyDist: number) {
    if (!initiativeEnabled(w, c, 'k5DodgeArtillery')) return;
    const ducking = c.artilleryDuckUntil > w.tick;
    const recentThreat = w.tick - c.artilleryThreatAt <= REFLEX.k5ArtilleryWindow;
    if (!ducking && !recentThreat) return;

    const safeR2 = REFLEX.k5EnemySafeDist * REFLEX.k5EnemySafeDist;
    let enemyClose700 = false;
    for (const o of w.companies) {
        if (o.faction === c.faction || o.alive <= 0 || o.status === 'rout' || o.status === 'gone' || o.line === 5 || isArtillery(o)) continue;
        const dx = o.x - c.x, dy = o.y - c.y;
        if (dx * dx + dy * dy <= safeR2) { enemyClose700 = true; break; }
    }

    // 敌步骑进入 700px 或不再 hold/已白刃 -> 立即起立解除躲炮跪姿（远快于 60 帧）
    if (ducking) {
        if (enemyClose700 || c.order !== 'hold' || c.engaged) {
            c.artilleryDuckUntil = 0;
            for (const u of c.members) {
                if (u.hp > 0 && u.kneelUntil > w.tick) {
                    u.kneelUntil = 0;
                    if (u.pose === 'kneel') u.pose = 'stand';
                }
            }
            return;
        }
    }

    if (!recentThreat || c.order !== 'hold' || c.engaged || enemyClose700 || Math.hypot(c.vx, c.vy) > 18) return;

    // 满足 K5：全连跪下降低中弹高度（0.55），纵队立即展开横队
    c.artilleryDuckUntil = w.tick + REFLEX.k5KneelDuration;
    for (const u of c.members) {
        if (u.hp > 0 && !u.escaped) {
            u.kneelUntil = Math.max(u.kneelUntil, c.artilleryDuckUntil);
        }
    }
    if (c.formation === 'column') {
        setFormation(w, c, 'line');
    }

    // AI 部队若附近 300px 内有反斜面、900px 内无任何敌军且冷却允许，触发 K3 退到反斜面
    if (w.controller[c.faction] === 'ai' && initiativeEnabled(w, c, 'k3SeekTerrain') && w.layout.ridgeOwner === c.faction) {
        if (c.battalion < 0) {
            stepK3CompanySeekTerrain(w, c, nearestEnemyDist, 300, true);
        }
    }
}

/** 计算单位移动优先级（K2）：换防/冲锋/推进 (3) > 挂车炮兵 (2) > 驻守/预备 (1)。 */
function movePriority(w: SimWorld, c: Company): number {
    if (w.logistics.isRelieving(c) || c.order === 'assault' || c.order === 'charge' || c.order === 'advance') return 3;
    if (isArtillery(c) && c.limbered) return 2;
    return 1;
}

/** K2 让路：低优先级驻守/预备连为正在通过的高优先级友军横移让出通道，通过后 300 帧内回到原位。 */
function stepK2Yield(w: SimWorld, c: Company) {
    if (!initiativeEnabled(w, c, 'k2Yield')) return;
    if (c.withdrawState?.active) return;

    // 正在开火或白刃中的连不让路
    const lastShot = c.members.reduce((mx, u) => u.firedAt > mx ? u.firedAt : mx, -9999);
    const firingNow = w.tick - lastShot < 36 || c.members.some(u => u.hp > 0 && u.fireAt > w.tick);
    if (c.engaged || firingNow) return;

    const myPrio = movePriority(w, c);
    // 已处于让路状态：检查是否仍被移动友军需要通道；否则通过后回到原位
    if (c.yieldState?.active) {
        const moverNearby = findApproachingHigherPriority(w, c, myPrio, true);
        if (moverNearby) {
            c.yieldState.clearSince = -1;
            return;
        }
        if (c.yieldState.clearSince < 0) {
            c.yieldState.clearSince = w.tick;
            return;
        }
        if (w.tick - c.yieldState.clearSince >= 36) {
            const ox = c.yieldState.origX, oy = c.yieldState.origY, oform = c.yieldState.origForm;
            c.yieldState = undefined;
            if (oform && c.formation !== oform && c.formation !== 'square') setFormation(w, c, oform);
            if (w.controller[c.faction] === 'ai') w.applyAiIntent(c, { homeX: ox, homeY: oy }, 'local');
            else applyIntent(c, { homeX: ox, homeY: oy });
        }
        return;
    }

    // 仅 hold / reserve 的低优先级连让路
    if (myPrio > 1 || (c.order !== 'hold' && c.order !== 'reserve')) return;

    const mover = findApproachingHigherPriority(w, c, myPrio, false);
    if (!mover) return;

    const origX = c.homeX, origY = c.homeY, origForm = c.formation;
    const maxShift = companyHalfWidth(c) * 2 + REFLEX.k2ExtraWidth;
    const perpX = -mover.uy, perpY = mover.ux;
    const sideSign = mover.side >= 0 ? 1 : -1;
    const shift = Math.min(maxShift, Math.max(85, mover.neededClearance));
    const nx = Math.max(120, Math.min(WIDTH - 120, origX + perpX * sideSign * shift));
    const ny = Math.max(120, Math.min(HEIGHT - 120, origY + perpY * sideSign * shift));

    c.yieldState = { origX, origY, origForm, clearSince: -1, active: true };
    if (w.controller[c.faction] === 'ai') w.applyAiIntent(c, { homeX: nx, homeY: ny }, 'local');
    else applyIntent(c, { homeX: nx, homeY: ny });
}

function findApproachingHigherPriority(
    w: SimWorld,
    c: Company,
    myPrio: number,
    alreadyYielded: boolean
): { ux: number; uy: number; side: number; neededClearance: number; isBattalion: boolean } | null {
    const myHW = companyHalfWidth(c);
    const checkAheadMax = alreadyYielded ? REFLEX.k2CorridorDist + 160 : REFLEX.k2CorridorDist + 160;
    const checkBehind = alreadyYielded ? -140 : -15;

    for (const other of w.companies) {
        if (other === c || other.faction !== c.faction || other.alive <= 0 || other.status === 'rout' || other.status === 'gone' || other.line === 5) continue;
        if (Math.abs(other.x - c.x) > 460 || Math.abs(other.y - c.y) > 460) continue;
        if (c.battalion >= 0 && other.battalion === c.battalion) continue;
        const p = movePriority(w, other);
        if (p <= myPrio) continue;

        let gx = other.gx, gy = other.gy;
        let isBat = false;
        let refX = other.x, refY = other.y, otherHW = companyHalfWidth(other);
        if (other.battalion >= 0) {
            const ob = w.battalions[other.battalion];
            if (ob && Math.hypot(ob.gx - ob.x, ob.gy - ob.y) > 40) {
                isBat = true;
                gx = other.x + (ob.gx - ob.x);
                gy = other.y + (ob.gy - ob.y);
                refX = ob.x; refY = ob.y;
                otherHW = Math.max(otherHW, 160);
            }
        }
        const gd = Math.hypot(gx - other.x, gy - other.y);
        if (gd < 40) continue;
        const ux = (gx - other.x) / gd, uy = (gy - other.y) / gd;
        const rx = c.x - other.x, ry = c.y - other.y;
        const ahead = rx * ux + ry * uy;
        if (ahead < checkBehind || ahead > checkAheadMax) continue;
        const sideToOther = rx * (-uy) + ry * ux;
        const corridorHW = myHW + companyHalfWidth(other) + REFLEX.k2ExtraWidth + (alreadyYielded ? 24 : 0);
        if (Math.abs(sideToOther) < corridorHW) {
            const sideToBat = (c.x - refX) * (-uy) + (c.y - refY) * ux;
            const side = Math.abs(sideToBat) > 15 ? sideToBat : (c.id % 2 ? 1 : -1);
            return { ux, uy, side, neededClearance: isBat ? otherHW + myHW + 40 : corridorHW - Math.abs(sideToOther) + 28, isBattalion: isBat };
        }
    }
    return null;
}

/** 计算 K3 地形得分：有敌炮威胁优先反斜面，否则高地 ridge() 与掩体 coverAt()。 */
function scoreTerrainPoint(w: SimWorld, faction: 0 | 1, x: number, y: number, artilleryThreat: boolean): number {
    if (x < 160 || x > WIDTH - 160 || y < 160 || y > HEIGHT - 160) return -1e9;
    if (movementAt(x, y, w.layout) < 0.7) return -1e9; // 避开河道
    let score = 0;
    if (artilleryThreat) {
        if (behindCrest(x, y, faction)) score += 100;
        const cov = coverAt(x, y);
        if (cov < 1) score += (1 - cov) * 35;
        return score;
    }
    score += ridge(x, y) * 80;
    const cov = coverAt(x, y);
    if (cov < 1) score += (1 - cov) * 40;
    return score;
}

function hasEnemyArtilleryThreat(w: SimWorld, faction: 0 | 1, x: number, y: number, recentArtTick: number): boolean {
    if (w.tick - recentArtTick <= 300) return true;
    const gRange = gunRange(w);
    const face = faction ? -1 : 1;
    for (const o of w.companies) {
        if (o.faction === faction || !isArtillery(o) || o.alive <= 0 || o.status === 'rout' || o.status === 'gone') continue;
        if ((o.x - x) * face <= -200) continue; // 只关注敌军方向炮兵
        if (Math.hypot(o.x - x, o.y - y) <= gRange) return true;
    }
    return false;
}

/** K3 独立连找有利地形（hold、900px 无敌、300 帧无新位置命令、每 1800 帧 <= 1 次）。 */
function stepK3CompanySeekTerrain(w: SimWorld, c: Company, nearestEnemyDist: number, radius: number = REFLEX.k3SearchRadius, forceArtThreat = false) {
    if (!initiativeEnabled(w, c, 'k3SeekTerrain')) return;
    if (c.order !== 'hold' || c.engaged || c.formation === 'square') return;
    if (nearestEnemyDist <= REFLEX.k3EnemyClearDist) return;
    if (!forceArtThreat && w.tick - c.lastOrderTick < REFLEX.k3OrderQuietTicks) return;
    if (w.tick - c.terrainSeekAt < REFLEX.k3CooldownTicks) return;

    const artThreat = forceArtThreat || hasEnemyArtilleryThreat(w, c.faction, c.x, c.y, c.artilleryThreatAt);
    const curScore = scoreTerrainPoint(w, c.faction, c.x, c.y, artThreat);
    let bestScore = curScore + 3.5;
    let bestX = c.x, bestY = c.y;

    for (let ring = 1; ring <= 2; ring++) {
        const r = radius * (ring * 0.5);
        for (let k = 0; k < 8; k++) {
            const ang = (k * Math.PI) / 4;
            const px = c.x + Math.cos(ang) * r;
            const py = c.y + Math.sin(ang) * r;
            const sc = scoreTerrainPoint(w, c.faction, px, py, artThreat);
            if (sc > bestScore) { bestScore = sc; bestX = px; bestY = py; }
        }
    }
    if (bestX === c.x && bestY === c.y) return;

    c.terrainSeekAt = w.tick;
    if (w.controller[c.faction] === 'ai') w.applyAiIntent(c, { homeX: bestX, homeY: bestY }, 'local');
    else applyIntent(c, { homeX: bestX, homeY: bestY });
    logAiEvent(w, {
        tick: w.tick,
        faction: c.faction,
        level: 'L3',
        unitKind: 'company',
        unitId: c.id,
        action: 'seek_terrain',
        score: +bestScore.toFixed(1),
        top3: [],
        reasonType: 'reflex',
        reason: artThreat ? '敌炮威胁下移往反斜面/掩体' : '移往附近高地/有利地形',
        data: { fromX: Math.round(c.x), fromY: Math.round(c.y), toX: Math.round(bestX), toY: Math.round(bestY), artThreat },
    });
}

/** 独立连 K4 严重损失有序后撤与重整返回（复用公共 withdraw 函数）。 */
function stepCompanyWithdraw(w: SimWorld, c: Company) {
    if (!initiativeEnabled(w, c, 'k4Withdraw')) return;

    if (c.withdrawState?.active) {
        const ws = c.withdrawState;
        const atSafe = Math.hypot(ws.targetX - c.x, ws.targetY - c.y) <= 45;
        if (atSafe && c.morale >= REFLEX.k4RallyMorale) {
            const origOrder = ws.origOrder, origX = ws.origX, origY = ws.origY;
            c.withdrawState = undefined;
            if (w.controller[c.faction] === 'ai') w.applyAiIntent(c, { order: origOrder, homeX: origX, homeY: origY }, 'local');
            else applyIntent(c, { order: origOrder, homeX: origX, homeY: origY });
            logAiEvent(w, {
                tick: w.tick,
                faction: c.faction,
                level: 'L3',
                unitKind: 'company',
                unitId: c.id,
                action: 'withdraw_return',
                score: Math.round(c.morale),
                top3: [],
                reasonType: 'reflex',
                reason: `重整完毕（士气 ${Math.round(c.morale)} >= 60），返回原阵位`,
                data: { toX: Math.round(origX), toY: Math.round(origY) },
            });
        }
        return;
    }

    if (c.holdPosition || c.engaged || (c.withdrawCooldownUntil !== undefined && w.tick < c.withdrawCooldownUntil)) return;
    const cutoff600 = w.tick - REFLEX.k4LossWindow;
    let lost600 = 0;
    for (let i = c.recentLosses.length - 1; i >= 0; i--) {
        if (c.recentLosses[i] < cutoff600) break;
        lost600++;
    }
    const lossFrac600 = lost600 / Math.max(1, c.alive + lost600);
    const lowStrAndMorale = c.peak > 0 && c.alive / c.peak < REFLEX.k4LowStrengthRatio && c.morale < REFLEX.k4LowMorale;
    if (lossFrac600 >= REFLEX.k4LossRatio || lowStrAndMorale) {
        const reason = lossFrac600 >= REFLEX.k4LossRatio
            ? `600 帧内伤亡 ${Math.round(lossFrac600 * 100)}%，保持队形有序后撤`
            : `兵力低于 50% 且士气 ${Math.round(c.morale)} < 45，保持队形有序后撤`;
        withdraw(w, c, reason);
    }
}

/** 营级自主改善（K4 严重损失有序后撤 + K3 整营找有利地形），在 updateBattalions 每 6 帧调用。 */
export function stepBattalionAutonomy(w: SimWorld, b: Battalion, comps: Company[]) {
    if (!comps.length || w.controller[b.faction] !== 'ai') return;

    // 1. K4 营级有序后撤与返回
    if (b.withdrawState?.active) {
        const ws = b.withdrawState;
        const avgMorale = comps.reduce((s, c) => s + c.morale, 0) / comps.length;
        const atSafe = Math.hypot(ws.targetX - b.x, ws.targetY - b.y) <= 55;
        if (atSafe && avgMorale >= REFLEX.k4RallyMorale) {
            const origOrder = ws.origOrder, origX = ws.origX, origY = ws.origY;
            b.withdrawState = undefined;
            w.applyAiIntent(b, { order: origOrder, homeX: origX, homeY: origY }, 'local');
            b.stoppedAt = -1; b.aligned = false;
        }
        return;
    }

    if (!b.holdPosition && !comps.some(c => c.engaged) && (b.withdrawCooldownUntil === undefined || w.tick >= b.withdrawCooldownUntil)) {
        const cutoff600 = w.tick - REFLEX.k4LossWindow;
        let aliveSum = 0, peakSum = 0, lost600 = 0, moraleSum = 0;
        for (const c of comps) {
            aliveSum += c.alive;
            peakSum += c.peak;
            moraleSum += c.morale * c.alive;
            for (let i = c.recentLosses.length - 1; i >= 0; i--) {
                if (c.recentLosses[i] < cutoff600) break;
                lost600++;
            }
        }
        const avgMorale = moraleSum / Math.max(1, aliveSum);
        const lossFrac600 = lost600 / Math.max(1, aliveSum + lost600);
        const lowStrAndMorale = peakSum > 0 && aliveSum / peakSum < REFLEX.k4LowStrengthRatio && avgMorale < REFLEX.k4LowMorale;
        if (lossFrac600 >= REFLEX.k4LossRatio || lowStrAndMorale) {
            const reason = lossFrac600 >= REFLEX.k4LossRatio
                ? `营 600 帧内伤亡 ${Math.round(lossFrac600 * 100)}%，整营有序后撤`
                : `营兵力 < 50% 且士气 ${Math.round(avgMorale)} < 45，整营有序后撤`;
            withdraw(w, b, reason);
            return;
        }
    }

    // 2. K3 整营找有利地形（hold、900px 内无敌、300 帧无新命令、每 1800 帧 <= 1 次）
    if (b.order === 'hold' && !comps.some(c => c.engaged || c.formation === 'square')) {
        if (w.tick - b.lastOrderTick < REFLEX.k3OrderQuietTicks) return;
        if (w.tick - b.terrainSeekAt < REFLEX.k3CooldownTicks) return;
        let nearEnemy = Infinity;
        for (const o of w.companies) {
            if (o.faction === b.faction || o.alive <= 0 || o.status === 'gone' || o.line === 5) continue;
            const d = dist(b, o);
            if (d < nearEnemy) nearEnemy = d;
        }
        if (nearEnemy <= REFLEX.k3EnemyClearDist) return;

        const recentArt = comps.reduce((mx, c) => Math.max(mx, c.artilleryThreatAt), -9999);
        const artThreat = hasEnemyArtilleryThreat(w, b.faction, b.x, b.y, recentArt);
        const curScore = scoreTerrainPoint(w, b.faction, b.x, b.y, artThreat);
        let bestScore = curScore + 4.0;
        let bestX = b.x, bestY = b.y;
        const radius = artThreat ? 300 : REFLEX.k3SearchRadius;
        for (let ring = 1; ring <= 2; ring++) {
            const r = radius * (ring * 0.5);
            for (let k = 0; k < 8; k++) {
                const ang = (k * Math.PI) / 4;
                const px = b.x + Math.cos(ang) * r;
                const py = b.y + Math.sin(ang) * r;
                const sc = scoreTerrainPoint(w, b.faction, px, py, artThreat);
                if (sc > bestScore) { bestScore = sc; bestX = px; bestY = py; }
            }
        }
        if (bestX !== b.x || bestY !== b.y) {
            b.terrainSeekAt = w.tick;
            w.applyAiIntent(b, { homeX: bestX, homeY: bestY }, 'local');
            b.stoppedAt = -1; b.aligned = false;
            logAiEvent(w, {
                tick: w.tick,
                faction: b.faction,
                level: 'L2',
                unitKind: 'battalion',
                unitId: b.id,
                action: 'seek_terrain',
                score: +bestScore.toFixed(1),
                top3: [],
                reasonType: 'reflex',
                reason: artThreat ? '整营退往反斜面躲避炮火' : '整营移往附近高地/掩体',
                data: { fromX: Math.round(b.x), fromY: Math.round(b.y), toX: Math.round(bestX), toY: Math.round(bestY), artThreat },
            });
        }
    }
}

