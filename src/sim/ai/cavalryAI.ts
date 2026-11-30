/**
 * R6-01 第 7.1 节（D1 / D2 / D3）：L2 骑兵统一分配战术官。
 *
 * 核心机制：
 * - 每 30 帧对所有“中队 × 任务目标”对打分并做统一分配：同一非溃散目标最多分配 2 个中队（追击溃兵除外）。
 * - 骑兵预备队：决战/扩张追击阶段前，至少保留 ≥ 25% 存活骑兵人数处于 screen / 预备状态（紧急 counter 自卫除外）。
 * - 威慑逼方阵（threaten）：优先选择己方炮兵射程内、偏角 ≤ 30° 的开阔地敌营；敌结阵后向黑板写 bombard_square 请求；
 *   骑兵保持在 450~550px 牵制 200~400 帧，绝不撞上方阵。
 * - 追击（pursue）：敌战区失守或敌营溃散时优先派轻骑兵（hussar）追击；追到 2000px 或入林即返回重整。
 * - 完整保留 6 种任务：counter / flank / pursue / threaten / battery / screen。
 * - 100% E1 信息诚实：只读 PerceptionSnapshot，零直接读取敌方单位字段；零直接写 .order/.forced/.homeX/.homeY/.target。
 */
import {artillery as isArtillery, guard as isGuard, lineTroop as isLineTroop, mounted as isMounted} from '../units/abilities';
import type {CavalryTask, Company, Faction} from '../arenaTypes';
import {HEIGHT, inRect, inWoods, WIDTH} from '../maps';
import {dist, gunRange, angleDiffRad} from '../combat';
import {impactDirectionMult, enterCavalryRally} from '../cavalry';
import {setFormation} from '../strategy';
import type {SimWorld} from '../world';
import {recordAiLog, type AiLogSink} from './aiLog';
import type {PerceivedEnemyBattalion, PerceivedEnemyCompany, PerceptionSnapshot} from './perception';
import {postCrossArmRequest, type TheaterIntent} from './blackboard';
import {AI_TIMING} from './personality';

interface CavCandidate {
    cav: Company;
    task: Exclude<CavalryTask, 'none' | 'screen'>;
    targetComp: PerceivedEnemyCompany;
    targetKey: string;
    score: number;
    waypoint: {x: number; y: number} | null;
}

const MAX_TRAVERSE_RAD = (30 * Math.PI) / 180;

export class CavalryCoordinator {
    private lastEvalTick: [number, number] = [-999999, -999999];

    reset() {
        this.lastEvalTick = [-999999, -999999];
    }

    evaluate(w: SimWorld, f: Faction, intent: TheaterIntent, snap: PerceptionSnapshot) {
        if (w.controller[f] !== 'ai') return;
        if (w.tick - this.lastEvalTick[f] < AI_TIMING.l2EvalInterval) return;
        this.lastEvalTick[f] = w.tick;

        const sink = w as unknown as AiLogSink;
        const face = f ? -1 : 1;
        const cavs = w.companies.filter(
            c => c.faction === f && isMounted(c) && c.line !== 5 && c.alive >= 4 &&
                c.status !== 'rout' && c.status !== 'gone' && !w.logistics.isCommitted(c)
        );
        if (!cavs.length) return;

        // 追击途中检查 2000px 上限或溃兵入林：立即返回重整
        for (const c of cavs) {
            if (c.chargePhase === 'pursue' || c.cavTask === 'pursue') {
                const traveled = Math.hypot(c.x - c.pursueStartX, c.y - c.pursueStartY);
                const tgt = c.forced >= 0 ? snap.byCompanyId.get(c.forced) : undefined;
                if (traveled >= 2000 || (tgt && inWoods(tgt.x, tgt.y, 15))) {
                    enterCavalryRally(w, c, true);
                }
            }
            // 威慑任务中：如果目标敌营/连已结方阵，立即向黑板发布 bombard_square 请求，协同炮兵 200 帧内转火！
            if (c.cavTask === 'threaten' && c.threatenTarget >= 0) {
                const tgt = snap.byCompanyId.get(c.threatenTarget);
                if (tgt && !tgt.routing) {
                    const tBat = tgt.battalionId >= 0 ? snap.byBattalionId.get(tgt.battalionId) : undefined;
                    if (tgt.formation === 'square' || (tBat && tBat.squareCompanyCount > 0)) {
                        postCrossArmRequest(intent, w.tick, {
                            kind: 'bombard_square',
                            requesterId: c.id,
                            targetCompanyId: tgt.id,
                            targetBattalionId: tgt.battalionId,
                            sector: tgt.sector,
                            x: tgt.x,
                            y: tgt.y,
                            priority: 98,
                        });
                    }
                }
            }
        }

        // 己方主力战线坐标与可用炮兵连
        const ownFoot = w.companies.filter(
            c => c.faction === f && (isLineTroop(c) || isGuard(c)) && c.line <= 1 && c.alive > 0 && c.status !== 'rout' && c.status !== 'gone'
        );
        const ownGuns = w.companies.filter(
            c => c.faction === f && isArtillery(c) && !c.limbered && c.alive > 0 && c.status !== 'rout' && c.status !== 'gone'
        );
        const frontX = ownFoot.length ? ownFoot.reduce((s, c) => s + c.x, 0) / ownFoot.length : WIDTH * 0.5 - face * 1000;
        const minFootY = ownFoot.length ? Math.min(...ownFoot.map(c => c.y)) : HEIGHT * 0.3;
        const maxFootY = ownFoot.length ? Math.max(...ownFoot.map(c => c.y)) : HEIGHT * 0.7;

        // 统计当前总骑兵人数及已被占用的攻击配额（D2：仅当本方真正进入过 decisive 决战阶段后才解除 25% 预备骑兵硬约束；保留 35% 缓冲抵御战损波动）
        const totalRiders = cavs.reduce((s, c) => s + c.alive, 0);
        const beforeDecisive = intent.decisiveStartedAt < 0;
        const minReserveRiders = beforeDecisive ? Math.ceil(totalRiders * 0.35) : 0;

        // 先识别已经锁定在冲锋/冲击/追击/威慑/重整中的中队（统一计入同目标计数与预备队人数额度）
        const activeTargetCounts = new Map<string, number>();
        const eligible: Company[] = [];
        const activeNonContactAttackers: Company[] = [];
        let committedAttackRiders = 0;

        const targetKeyOf = (pc: PerceivedEnemyCompany) => pc.battalionId >= 0 ? `b:${pc.battalionId}` : `c:${pc.id}`;

        let leftScreenIdx = 0;
        let rightScreenIdx = 0;
        const assignScreenSlot = (c: Company) => {
            const wing = c.id % 2 ? 1 : -1;
            const idx = wing < 0 ? leftScreenIdx++ : rightScreenIdx++;
            const row = idx % 2;
            const col = Math.floor(idx / 2);
            const offsetOut = 640 + row * 280 + col * 90;
            const underFireBack = c.hitLog.length >= 1 ? 450 : 0;
            const patrolX = Math.max(220, Math.min(WIDTH - 220, frontX - face * (580 + underFireBack + col * 240 + row * 90)));
            const patrolY = wing < 0
                ? Math.max(220, minFootY - offsetOut)
                : Math.min(HEIGHT - 220, maxFootY + offsetOut);
            w.applyAiIntent(c, {order: 'hold', homeX: patrolX, homeY: patrolY, forced: -1}, 'local');
        };

        for (const c of cavs) {
            if (c.chargePhase === 'rally' || c.order === 'rally') continue;
            if (c.chargePhase === 'pursue' || c.chargePhase === 'impact') {
                committedAttackRiders += c.alive;
                continue;
            }
            if (c.order === 'charge') {
                committedAttackRiders += c.alive;
                if (c.cavTask !== 'pursue' && c.forced >= 0) {
                    const pc = snap.byCompanyId.get(c.forced);
                    if (pc && !pc.routing) {
                        const k = targetKeyOf(pc);
                        activeTargetCounts.set(k, (activeTargetCounts.get(k) ?? 0) + 1);
                    }
                }
                if (c.chargePhase !== 'gallop' && c.chargePhase !== 'charge') {
                    activeNonContactAttackers.push(c);
                }
                continue;
            }
            if (c.cavTask === 'threaten' && c.threatenTarget >= 0) {
                committedAttackRiders += c.alive;
                activeNonContactAttackers.push(c);
                continue;
            }
            if (w.tick < c.restUntil) {
                c.cavTask = 'screen';
                assignScreenSlot(c);
                continue;
            }
            eligible.push(c);
        }

        // 若因减员导致决战前预备骑兵不足 30%，将非接战状态的攻击骑兵召回 screen 保持 ≥25% 预备比例（D2）
        const recallFloor = beforeDecisive ? Math.ceil(totalRiders * 0.30) : 0;
        if (recallFloor > 0 && totalRiders - committedAttackRiders < recallFloor) {
            for (const c of activeNonContactAttackers) {
                if (totalRiders - committedAttackRiders >= recallFloor) break;
                committedAttackRiders -= c.alive;
                c.cavTask = 'screen';
                c.chargePhase = 'idle';
                c.threatenTarget = -1;
                c.flankWaypoint = null;
                assignScreenSlot(c);
            }
        }

        if (!eligible.length) return;

        // 从感知表分类敌目标（100% 信息诚实）
        const enemyCav = snap.companies.filter(pc => pc.visibleNow && !pc.routing && pc.isMounted && pc.approxAlive >= 5);
        const enemyGuns = snap.companies.filter(pc => pc.visibleNow && !pc.routing && pc.isArtillery && pc.approxAlive > 0);
        const enemyRout = snap.companies.filter(pc => pc.visibleNow && pc.routing && pc.approxAlive >= 5);
        const enemyFoot = snap.companies.filter(pc => pc.visibleNow && !pc.routing && pc.isInfantry && pc.approxAlive >= 5);
        const unguardedGuns = enemyGuns.filter(g => !inWoods(g.x, g.y, 20) && !enemyFoot.some(ef => dist(ef, g) <= 400));
        const enemySectorLost = w.lostSectors[1 - f].some(Boolean);
        const gRange = gunRange(w);

        // 生成全部 (中队 × 任务目标) 候选对
        const candidates: CavCandidate[] = [];
        for (const c of eligible) {
            const busyThreaten = c.cavTask === 'threaten' && c.threatenTarget >= 0;

            // 1. counter（反冲锋）
            for (const o of enemyCav) {
                const d = dist(c, o);
                if (d > 1200) continue;
                const sp = Math.hypot(o.estVx, o.estVy);
                const approaching = sp > 10 && ((c.x - o.x) * o.estVx + (c.y - o.y) * o.estVy) > 0;
                const towardLine = sp > 10 && ((frontX - o.x) * o.estVx) > 0;
                if (approaching || towardLine || d <= 650) {
                    candidates.push({
                        cav: c,
                        task: 'counter',
                        targetComp: o,
                        targetKey: targetKeyOf(o),
                        score: 4.5 - d / 1400,
                        waypoint: null,
                    });
                }
            }
            if (busyThreaten) continue;

            // 2. pursue（追击溃兵，敌战区失守或溃兵在 3000px 内时优先轻骑兵）
            const pursueMaxDist = enemySectorLost ? 3000 : 2000;
            for (const o of enemyRout) {
                const d = dist(c, o);
                if (d > pursueMaxDist || inWoods(o.x, o.y, 20)) continue;
                const lightBonus = c.variant === 'hussar' ? 0.85 : c.variant === 'lancer' ? 0.35 : 0;
                const collapseBonus = enemySectorLost ? 1.1 : 0;
                candidates.push({
                    cav: c,
                    task: 'pursue',
                    targetComp: o,
                    targetKey: `rout:${o.id}`,
                    score: 3.3 - d / 3200 + lightBonus + collapseBonus,
                    waypoint: null,
                });
            }

            // 3. battery（夺炮：展开/火力准备初期不盲目单骑直冲，等主攻或守方反击展开后突袭无掩护敌炮）
            const earlyHoldPhase = intent.phase === 'deploy' || intent.phase === 'prep_fire';
            if (!earlyHoldPhase) {
                for (const o of unguardedGuns) {
                    const d = dist(c, o);
                    if (d > 2600) continue;
                    candidates.push({
                        cav: c,
                        task: 'battery',
                        targetComp: o,
                        targetKey: targetKeyOf(o),
                        score: 3.5 - d / 2600,
                        waypoint: null,
                    });
                }
            }

            // 4. flank（侧翼打击正在对射、未结方阵且侧翼无掩护的敌营；展开阶段先保存体力）
            if (!earlyHoldPhase) {
                for (const eb of snap.battalions) {
                    if (!eb.visibleNow || eb.activeCompanyIds.length === 0 || !eb.firedRecently) continue;
                    const dBat = dist(c, eb);
                    if (dBat > 3200) continue;
                    const endComps = eb.activeCompanyIds.map(id => snap.byCompanyId.get(id)).filter((x): x is PerceivedEnemyCompany => !!x);
                    if (!endComps.length) continue;
                    const endComp = endComps.reduce((a, b2) => dist(c, a) <= dist(c, b2) ? a : b2);
                    if (endComp.formation === 'square') continue;
                    if (inWoods(endComp.x, endComp.y, 25) || inRect(w.layout.farm, endComp.x, endComp.y, 35)) continue;
                    const tx = -eb.hy, ty = eb.hx;
                    const sideSign = ((c.x - eb.x) * tx + (c.y - eb.y) * ty) >= 0 ? 1 : -1;
                    const flankPt = {
                        x: Math.max(160, Math.min(WIDTH - 160, endComp.x + tx * sideSign * 420 - eb.hx * 220)),
                        y: Math.max(160, Math.min(HEIGHT - 160, endComp.y + ty * sideSign * 420 - eb.hy * 220)),
                    };
                    const covered = enemyCav.some(ec => dist(ec, flankPt) < 1200) ||
                        enemyFoot.some(ef => ef.battalionId !== eb.id && dist(ef, flankPt) < 1200);
                    if (!covered) {
                        const curArc = impactDirectionMult(c, endComp).arc;
                        candidates.push({
                            cav: c,
                            task: 'flank',
                            targetComp: endComp,
                            targetKey: targetKeyOf(endComp),
                            score: 3.6 - dBat / 3400,
                            waypoint: curArc === 'front' ? flankPt : null,
                        });
                    }
                }
            }

            // 5. threaten（威慑逼方阵：优先己方炮兵射程内且偏角 ≤ 30° 的开阔地敌营）
            if (w.tick >= c.assaultReady) {
                for (const eb of snap.battalions) {
                    if (!eb.visibleNow || eb.activeCompanyIds.length === 0 || eb.squareCompanyCount > 0) continue;
                    const lead = snap.byCompanyId.get(eb.activeCompanyIds[Math.floor(eb.activeCompanyIds.length / 2)]);
                    if (!lead || lead.formation === 'square') continue;
                    const d = dist(c, lead);
                    if (d > 2200 || d < 420) continue;
                    if (inWoods(lead.x, lead.y, 30) || inRect(w.layout.farm, lead.x, lead.y, 40)) continue;
                    const inFriendlyGunArc = this.isInFriendlyArtilleryTraverseArc(lead, ownGuns, gRange);
                    const artBonus = inFriendlyGunArc ? 1.15 : 0;
                    const mainBonus = eb.sector === intent.mainEffort ? 0.35 : 0;
                    candidates.push({
                        cav: c,
                        task: 'threaten',
                        targetComp: lead,
                        targetKey: targetKeyOf(lead),
                        score: 2.2 - d / 2600 + artBonus + mainBonus,
                        waypoint: null,
                    });
                }
            }
        }

        // 统一按得分从高到低贪心分配（满足：同一非溃散目标 ≤ 2 中队 + 决战前保留 ≥ 25% 预备骑兵）
        candidates.sort((a, b) => b.score - a.score || a.cav.id - b.cav.id);
        const assignedCav = new Set<number>();

        for (const cand of candidates) {
            if (cand.score <= 0.8 || assignedCav.has(cand.cav.id)) continue;

            // 规则 1：同一非溃散目标最多分配 2 支中队（追击除外）
            if (cand.task !== 'pursue') {
                const curCnt = activeTargetCounts.get(cand.targetKey) ?? 0;
                if (curCnt >= 2) continue;
            }

            // 规则 2：决战阶段前必须始终保留 ≥ 25% 骑兵人数处于预备/掩护状态（严格遵守 D2）
            if (minReserveRiders > 0) {
                const remainingReserve = totalRiders - (committedAttackRiders + cand.cav.alive);
                if (remainingReserve < minReserveRiders) continue;
            }

            assignedCav.add(cand.cav.id);
            committedAttackRiders += cand.cav.alive;
            if (cand.task !== 'pursue') {
                activeTargetCounts.set(cand.targetKey, (activeTargetCounts.get(cand.targetKey) ?? 0) + 1);
            }
            this.applyAssignment(w, f, cand, sink);
        }

        // 其余未分配攻击任务的中队执行 screen（护翼预备队）
        for (const c of eligible) {
            if (assignedCav.has(c.id)) continue;
            if (c.cavTask === 'threaten' && c.threatenTarget >= 0) continue;
            c.cavTask = 'screen';
            w.cavalryTaskCounts.screen = (w.cavalryTaskCounts.screen ?? 0) + 1;
            c.chargePhase = 'idle';
            c.flankWaypoint = null;
            assignScreenSlot(c);
        }
    }

    private isInFriendlyArtilleryTraverseArc(target: PerceivedEnemyCompany, ownGuns: Company[], gRange: number): boolean {
        for (const gc of ownGuns) {
            if (dist(gc, target) > gRange) continue;
            for (const g of gc.members) {
                if (g.hp <= 0 || g.crew <= 0 || g.captured) continue;
                const ang = Math.atan2(target.y - g.y, target.x - g.x);
                if (Math.abs(angleDiffRad(g.aim, ang)) <= MAX_TRAVERSE_RAD) return true;
            }
        }
        return false;
    }

    private applyAssignment(w: SimWorld, f: Faction, cand: CavCandidate, sink: AiLogSink) {
        const {cav: c, task, targetComp, waypoint} = cand;
        const prevTask = c.cavTask;
        c.cavTask = task;
        w.cavalryTaskCounts[task] = (w.cavalryTaskCounts[task] ?? 0) + 1;

        if (task === 'threaten') {
            w.applyAiIntent(c, {order: 'hold', forced: -1});
            c.chargePhase = 'idle';
            c.threatenTarget = targetComp.id;
            const span = AI_TIMING.threatenMaxTicks - AI_TIMING.threatenMinTicks;
            c.threatenUntil = w.tick + AI_TIMING.threatenMinTicks + (c.id * 37) % Math.max(1, span);
            c.flankWaypoint = null;
            if (c.formation !== 'diamond') setFormation(w, c, 'diamond');
        } else {
            w.applyAiIntent(c, {order: 'charge', forced: targetComp.id});
            c.flankWaypoint = waypoint;
            c.threatenTarget = -1;
            if (task === 'pursue') {
                c.pursueStartX = c.x;
                c.pursueStartY = c.y;
                c.pursueStartTick = w.tick;
            }
            const d = dist(c, targetComp);
            c.chargePhase = c.formation === 'diamond' && c.formUntil <= w.tick
                ? (d > 1200 ? 'walk' : d > 500 ? 'trot' : 'gallop')
                : 'form';
            if (c.formation !== 'diamond') setFormation(w, c, 'diamond');
            if (task === 'counter') w.say(`${c.name}迎击敌骑，发起反冲锋！`, f, c.x, c.y, 2);
            else if (task === 'flank') w.say(`${c.name}迂回侧翼，直扑敌营暴露端头！`, f, c.x, c.y, 2);
            else if (task === 'battery') w.say(`${c.name}突袭无掩护敌炮阵！`, f, c.x, c.y, 2);
            else if (task === 'pursue') w.say(`${c.name}纵马追击敌溃兵！`, f, c.x, c.y, 2);
        }

        if (prevTask !== task) {
            recordAiLog(sink, {
                tick: w.tick,
                faction: f,
                level: 'L2',
                unitKind: 'company',
                unitId: c.id,
                action: `cav_${task}`,
                score: cand.score,
                top3: [{action: `cav_${task}`, score: cand.score}],
                reasonType: task === 'counter' ? 'emergency' : 'condition',
                reason: `骑兵统一分配：${c.name}执行 ${task}`,
                data: {task, targetCompanyId: targetComp.id, targetBattalionId: targetComp.battalionId},
            });
        }
    }
}
