/**
 * R6-01 第 6 节：L2 步兵营战术官（效用评分 + 惯性加分 + 承诺锁定期 + 包抄 + 后撤重整 + 反斜面）。
 *
 * 严格约束：
 * - E1 信息诚实：不直接读取任何敌方单位字段，全部读 PerceptionSnapshot。
 * - A1 无闹钟：所有锁定期、惯性、阈值常数从 personality.ts 导入。
 * - 零直接写单位状态（.order/.forced/.homeX/.homeY/.target），全部走 w.applyAiIntent / 钩子回调。
 * - retreat_rally 通过可注入 WithdrawHook 执行，等 rebase R6-02 后直接复用 R6-02 的 withdraw(w, unit, reason)。
 */
import type {Battalion, Company, Faction} from '../arenaTypes';
import {behindCrest, coverAt, HEIGHT, ridge, ridgeLine, sectorOf, WIDTH} from '../maps';
import {RANGE} from '../scale';
import type {Point} from '../types';
import {dist} from '../combat';
import {activeCompanies, isFlankOrRear} from '../battalion';
import type {SimWorld} from '../world';
import {recordAiLog, type AiLogSink, type AiScoreOption} from './aiLog';
import type {PerceivedEnemyBattalion, PerceivedEnemyCompany, PerceptionSnapshot} from './perception';
import {computeBattalionWaver} from './assessment';
import {activeRequests, postCrossArmRequest, type TheaterIntent} from './blackboard';
import {evaluateBattalionAssault, executeBattalionAssault} from './assault';
import {withdraw} from './reflex';
import {AI_TIMING, getPersonality} from './personality';

export type BattalionAction =
    | 'advance_to_line'
    | 'firefight'
    | 'bayonet_charge'
    | 'envelop'
    | 'retreat_rally'
    | 'passage_of_lines'
    | 'close_gap'
    | 'form_square_proactive'
    | 'refuse_flank'
    | 'contest_objective'
    | 'use_cover'
    | 'pin';

export type WithdrawHook = (w: SimWorld, b: Battalion, reason: string, dest: Point) => boolean;

/** 直接复用 R6-02 src/sim/ai/reflex.ts 的公共有序后撤函数 withdraw(w, unit, reason)，绝不另写一套移动逻辑。 */
export const defaultWithdrawHook: WithdrawHook = (w, b, reason, _dest) => {
    return withdraw(w, b, reason);
};

interface BattalionMemory {
    action: BattalionAction;
    lockedUntil: number;
    targetBatId: number;
    targetCompId: number;
    envelopWaypoint: Point | null;
    envelopSide: number;
    homeBeforeCover: Point | null;
    inReverseSlope: boolean;
    localCounterUntil: number;
    localCounterOrigin: Point | null;
    pinningSince: number;
    pinningTargetBatId: number;
    switchHistory: Array<{tick: number; from: BattalionAction; to: BattalionAction}>;
}

function lockDurationFor(action: BattalionAction): number {
    switch (action) {
        case 'advance_to_line':
        case 'firefight':
        case 'pin':
        case 'bayonet_charge':
            return AI_TIMING.lockAdvanceFire;
        case 'envelop':
        case 'close_gap':
        case 'use_cover':
        case 'form_square_proactive':
        case 'refuse_flank':
            return AI_TIMING.lockManeuver;
        case 'passage_of_lines':
        case 'contest_objective':
            return AI_TIMING.lockReliefObjective;
        case 'retreat_rally':
            return AI_TIMING.lockRetreatRally;
    }
}

export class BattalionTactician {
    private readonly memory = new Map<number, BattalionMemory>();
    private withdrawHook: WithdrawHook = defaultWithdrawHook;

    setWithdrawHook(hook: WithdrawHook) {
        this.withdrawHook = hook;
    }

    reset() {
        this.memory.clear();
    }

    /** 供阶段 3 接线 battalion.ts:434 判断该营是否处于包抄机动状态（允许豁免 ±55° 朝向限制）。 */
    isEnveloping(battalionId: number): boolean {
        return this.memory.get(battalionId)?.action === 'envelop';
    }

    getAction(battalionId: number): BattalionAction | null {
        return this.memory.get(battalionId)?.action ?? null;
    }

    updateFaction(w: SimWorld, f: Faction, intent: TheaterIntent, snap: PerceptionSnapshot) {
        const ownBats = w.battalions.filter(
            b => b.faction === f && !w.lostSectors[f][b.sector] && activeCompanies(w, b).length > 0
        );
        for (const b of ownBats) {
            if (b.order === 'reserve') continue;
            this.evaluateBattalion(w, f, b, ownBats, intent, snap);
        }
    }

    private evaluateBattalion(
        w: SimWorld,
        f: Faction,
        b: Battalion,
        ownBats: Battalion[],
        intent: TheaterIntent,
        snap: PerceptionSnapshot
    ) {
        const comps = activeCompanies(w, b);
        if (!comps.length) return;
        const sink = w as unknown as AiLogSink;
        const personality = getPersonality(w.generals[f].trait);
        const face = f ? -1 : 1;
        const sec = sectorOf(b.y, w.layout);

        const ownAlive = comps.reduce((s, c) => s + c.alive, 0);
        const ownPeak = comps.reduce((s, c) => s + c.peak, 0);
        const strengthFrac = ownPeak > 0 ? ownAlive / ownPeak : 1;
        const avgMorale = comps.reduce((s, c) => s + c.morale * c.alive, 0) / Math.max(1, ownAlive);
        const anyEngaged = comps.some(c => c.engaged);

        let mem = this.memory.get(b.id);
        if (!mem) {
            mem = {
                action: b.order === 'advance' ? 'advance_to_line' : 'firefight',
                lockedUntil: 0,
                targetBatId: -1,
                targetCompId: -1,
                envelopWaypoint: null,
                envelopSide: 1,
                homeBeforeCover: {x: b.homeX, y: b.homeY},
                inReverseSlope: behindCrest(b.x, b.y, f),
                localCounterUntil: 0,
                localCounterOrigin: null,
                pinningSince: -1,
                pinningTargetBatId: -1,
                switchHistory: [],
            };
            this.memory.set(b.id, mem);
        }

        // 若本营正在撤退重整并恢复到士气 ≥ 60，重新回归可用状态
        if (mem.action === 'retreat_rally' && avgMorale >= 60 && b.order !== 'rally') {
            mem.lockedUntil = 0;
        }

        // 寻找距离最近的感知敌营/敌连
        const nearestBat = this.findNearestEnemyBat(b, snap);
        const nearestBatDist = nearestBat ? dist(b, nearestBat) : Infinity;

        // 监测本营是否正在正面钉住某敌营（≥ 600 帧写入 flank_pinned 请求，驱动 C2 包抄）
        if (nearestBat && b.firingSince >= 0 && nearestBatDist <= RANGE.effective + 120 && !isFlankOrRear(b, nearestBat)) {
            if (mem.pinningTargetBatId !== nearestBat.id) {
                mem.pinningTargetBatId = nearestBat.id;
                mem.pinningSince = w.tick;
            }
            if (w.tick - mem.pinningSince >= AI_TIMING.envelopPinMinTicks) {
                postCrossArmRequest(intent, w.tick, {
                    kind: 'flank_pinned',
                    requesterId: b.id,
                    targetCompanyId: nearestBat.activeCompanyIds[0] ?? -1,
                    targetBattalionId: nearestBat.id,
                    sector: nearestBat.sector,
                    x: nearestBat.x,
                    y: nearestBat.y,
                    priority: 75,
                });
            }
        } else {
            mem.pinningTargetBatId = -1;
            mem.pinningSince = -1;
        }

        // 检查承诺锁定期是否被打断（5 类紧急打断事件）
        const emergency = this.detectInterrupt(w, f, b, mem, avgMorale, anyEngaged, snap);
        if (w.tick < mem.lockedUntil && !emergency) {
            this.continueCommittedAction(w, f, b, mem, snap);
            return;
        }

        // 计算所有候选动作得分
        const scores = new Map<BattalionAction, number>();
        const isPinSector = intent.role === 'attack' && sec === intent.feint && (intent.phase === 'prep_fire' || intent.phase === 'main_assault');
        const isScreenSector = intent.role === 'attack' && sec === intent.screen;

        // 1. advance_to_line：不抢跑 L1 传令兵——在 deploy/prep_fire 阶段一线步兵营保持等待传令兵送达 advance 命令
        let advScore = 20;
        const l1ReleasedAdvance = intent.phase === 'main_assault' || intent.phase === 'decisive' || intent.phase === 'exploit_pursuit' || intent.phase === 'counterattack';
        if (l1ReleasedAdvance && b.order === 'advance') {
            if (sec === intent.mainEffort && nearestBatDist > RANGE.effective * 0.85) advScore = 66;
            else if (isPinSector && nearestBatDist > RANGE.effective * 0.9) advScore = 58;
            else if (intent.phase === 'exploit_pursuit' || intent.phase === 'counterattack') advScore = 64;
        }
        scores.set('advance_to_line', advScore);

        // 2. firefight / pin
        let fireScore = nearestBat && nearestBatDist <= RANGE.effective + 100 ? 60 : 20;
        if (isScreenSector && nearestBatDist <= RANGE.effective + 150) fireScore += 10;
        scores.set('firefight', fireScore);
        scores.set('pin', isPinSector && b.line === 0 ? 74 : 0);

        // 3. bayonet_charge（统一走 assault.ts）
        const localCounterWindow = intent.role === 'defend' && b.line === 1 && nearestBat !== null &&
            nearestBatDist <= 400 && computeBattalionWaver(nearestBat) >= 0.45;
        const assaultEval = evaluateBattalionAssault(w, b, snap, {isPinSector, isLocalCounter: localCounterWindow});
        if (assaultEval.decision === 'charge' || assaultEval.decision === 'close') {
            scores.set('bayonet_charge', Math.max(62, Math.min(96, assaultEval.score + 20)));
        } else {
            scores.set('bayonet_charge', 0);
        }

        // 4. envelop（C2 包抄：二线或非正面钉住营响应 flank_pinned 请求，或延续进行中的包抄机动）
        const envelopCandidate = this.findEnvelopTarget(w, b, mem, ownBats, intent, snap);
        const minEnvMorale = mem.action === 'envelop' ? 42 : 50;
        if (envelopCandidate && (!isPinSector || b.line >= 1 || mem.action === 'envelop') && !anyEngaged && avgMorale >= minEnvMorale) {
            const baseEnv = 66 + personality.envelopBonus + (b.line >= 1 ? 14 : 0);
            scores.set('envelop', baseEnv);
        } else {
            scores.set('envelop', 0);
        }

        // 5. retreat_rally（C3 主动后撤重整，复用 R6-02 withdraw()；孤营独守战区时避免在 60% 兵力过早让出阵地，多营战区积极轮换重整）
        const rearSafe = this.isRearSafe(w, f, b, snap);
        const withdrawCooldownOk = !b.withdrawState?.active && (!b.withdrawCooldownUntil || w.tick >= b.withdrawCooldownUntil);
        const actuallyBattered = strengthFrac < 0.90 || b.firingSince >= 0;
        const ownBatsInSec = ownBats.filter(ob => sectorOf(ob.y, w.layout) === sec).length;
        const strThr = ownBatsInSec >= 2 ? personality.retreatStrengthThreshold + 0.03 : Math.min(0.48, personality.retreatStrengthThreshold);
        const morThr = ownBatsInSec >= 2 ? personality.retreatMoraleThreshold : Math.min(44, personality.retreatMoraleThreshold);
        const needsRetreat = !anyEngaged && rearSafe && withdrawCooldownOk && !b.holdPosition && actuallyBattered &&
            (strengthFrac < strThr || avgMorale < morThr);
        scores.set('retreat_rally', needsRetreat ? 92 : 0);

        // 6. passage_of_lines（复用 requestRelief）
        const lowAmmoOrShaken = b.line === 0 && !anyEngaged && (avgMorale < 46 || strengthFrac < 0.55);
        const hasLine1Backup = ownBats.some(o => o.id !== b.id && o.line === 1 && sectorOf(o.y, w.layout) === sec);
        scores.set('passage_of_lines', lowAmmoOrShaken && hasLine1Backup ? 72 : 0);

        // 7. close_gap（二线营补防友营溃散缺口）
        const gapTarget = this.findGapToClose(w, f, b, ownBats, snap);
        scores.set('close_gap', gapTarget && b.line >= 1 ? 68 : 0);

        // 8. form_square_proactive（提前预判敌骑逼近结方阵）
        const cavThreatNear = this.hasImminentCavThreat(b, snap);
        scores.set('form_square_proactive', cavThreatNear ? 90 : 0);

        // 9. refuse_flank（侧翼 60°~120° 出现 < 800px 敌军；正在侧翼包抄的营不把自己的包抄目标当成侧翼威胁）
        const flankThreat = this.hasFlankThreat(b, snap, mem.action === 'envelop' ? mem.targetBatId : -1);
        scores.set('refuse_flank', flankThreat && !cavThreatNear ? 76 : 0);

        // 10. contest_objective（仅在非推进/非牵制且未与敌交火时顺势占领附近要点，绝不劫持正在 advance/pin 的营停在原地）
        const objTarget = b.order !== 'advance' && !isPinSector ? this.findObjectiveToContest(w, f, b, snap) : null;
        scores.set('contest_objective', objTarget ? 54 : 0);

        // 11. use_cover（C4 威灵顿反斜面躲炮 / 树林农庄掩体）
        const reverseSlopePlan = this.evaluateReverseSlope(w, f, b, intent, snap);
        let coverScore = 0;
        if (reverseSlopePlan.wantHide) {
            coverScore = 76 + personality.reverseSlopeBonus;
        } else if (reverseSlopePlan.wantReturnToCrest) {
            // 敌步兵逼近 900px 内，压低 use_cover 强制回山脊射击位
            coverScore = 0;
            scores.set('firefight', Math.max(scores.get('firefight') ?? 0, 88));
        } else if (intent.role === 'defend' && coverAt(b.x, b.y) >= 1 && nearestBatDist > 900) {
            const nearCover = this.findNearbyCover(w, b);
            if (nearCover) coverScore = 52;
        }
        scores.set('use_cover', coverScore);

        // 应用 +15 分当前动作惯性（非紧急打断且当前动作基础分 > 0 时）
        if (!emergency && (scores.get(mem.action) ?? 0) > 0) {
            scores.set(mem.action, (scores.get(mem.action) ?? 0) + AI_TIMING.inertiaBonus);
        }

        const ranked: AiScoreOption[] = [...scores.entries()]
            .map(([action, score]) => ({action, score}))
            .sort((a, b2) => b2.score - a.score);

        let chosen = ranked[0].action as BattalionAction;
        let chosenScore = ranked[0].score;
        const prevAction = mem.action;

        // C6 硬防震荡守卫：清理 1200 帧外历史，禁止任意两动作在 1200 帧内来回切换超过阈值（生存结方阵除外）
        const winCut = w.tick - AI_TIMING.oscillationWindowTicks;
        while (mem.switchHistory.length && mem.switchHistory[0].tick < winCut) {
            mem.switchHistory.shift();
        }
        if (chosen !== prevAction && chosen !== 'form_square_proactive') {
            let pairCount = 0;
            for (const hItem of mem.switchHistory) {
                if ((hItem.from === prevAction && hItem.to === chosen) || (hItem.from === chosen && hItem.to === prevAction)) {
                    pairCount++;
                }
            }
            if (pairCount >= AI_TIMING.oscillationMaxPairSwitches) {
                chosen = prevAction;
                chosenScore = scores.get(prevAction) ?? chosenScore;
            }
        }

        if (chosen !== prevAction) {
            mem.switchHistory.push({tick: w.tick, from: prevAction, to: chosen});
            mem.action = chosen;
            mem.lockedUntil = w.tick + lockDurationFor(chosen);
            recordAiLog(sink, {
                tick: w.tick,
                faction: f,
                level: 'L2',
                unitKind: 'battalion',
                unitId: b.id,
                action: chosen,
                score: chosenScore,
                top3: ranked.slice(0, 3),
                reasonType: emergency ? 'emergency' : 'condition',
                reason: emergency
                    ? `紧急事件(${emergency})打断锁定，切换为 ${chosen}`
                    : `效用评分最高(${chosenScore.toFixed(1)})，由 ${prevAction} 切换为 ${chosen}`,
                data: {
                    prevAction,
                    strengthFrac: Math.round(strengthFrac * 1000) / 1000,
                    avgMorale: Math.round(avgMorale * 10) / 10,
                    nearestBatDist: Number.isFinite(nearestBatDist) ? Math.round(nearestBatDist) : -1,
                },
            });
        }

        this.executeAction(w, f, b, mem, chosen, {
            face,
            assaultEval,
            envelopCandidate,
            gapTarget,
            objTarget,
            reverseSlopePlan,
            localCounterWindow,
            snap,
        });
    }

    private executeAction(
        w: SimWorld,
        f: Faction,
        b: Battalion,
        mem: BattalionMemory,
        action: BattalionAction,
        ctx: {
            face: number;
            assaultEval: ReturnType<typeof evaluateBattalionAssault>;
            envelopCandidate: {enemy: PerceivedEnemyBattalion; waypoint: Point; side: number} | null;
            gapTarget: Point | null;
            objTarget: Point | null;
            reverseSlopePlan: {wantHide: boolean; wantReturnToCrest: boolean; hideDest: Point; crestDest: Point};
            localCounterWindow: boolean;
            snap: PerceptionSnapshot;
        }
    ) {
        const comps = activeCompanies(w, b);
        if (!comps.length) return;

        switch (action) {
            case 'bayonet_charge': {
                if (ctx.localCounterWindow && !mem.localCounterOrigin) {
                    mem.localCounterOrigin = {x: b.homeX, y: b.homeY};
                    mem.localCounterUntil = w.tick + AI_TIMING.localCounterMaxTicks;
                }
                executeBattalionAssault(w, b, ctx.assaultEval);
                return;
            }
            case 'envelop': {
                if (!ctx.envelopCandidate) return;
                const {enemy, waypoint, side} = ctx.envelopCandidate;
                mem.targetBatId = enemy.id;
                mem.targetCompId = enemy.activeCompanyIds[0] ?? -1;
                mem.envelopWaypoint = waypoint;
                mem.envelopSide = side;
                // 若已经稳固绕到敌营深侧翼（夹角 > 75°，即 dot < 0.25）或已抵达侧翼航路点，且在有效射程内，立即停步斜射或评估冲锋
                const ed = dist(b, enemy);
                const flankDot = ed > 1 ? ((b.x - enemy.x) * enemy.hx + (b.y - enemy.y) * enemy.hy) / ed : 1;
                const deepFlank = flankDot < 0.42 || (isFlankOrRear(b, enemy) && Math.hypot(waypoint.x - b.x, waypoint.y - b.y) <= 130);
                if (deepFlank && ed <= RANGE.effective - 30) {
                    const envAssault = evaluateBattalionAssault(w, b, ctx.snap);
                    if (envAssault.decision === 'charge') {
                        executeBattalionAssault(w, b, envAssault);
                    } else {
                        if (Math.hypot(b.homeX - b.x, b.homeY - b.y) > 45 || b.order !== 'hold') {
                            w.applyAiIntent(b, {order: 'hold', homeX: b.x, homeY: b.y, target: enemy.id, targetCompany: mem.targetCompId}, 'local');
                        }
                        for (const c of comps) {
                            if (c.forced !== mem.targetCompId || c.order !== 'hold') {
                                w.applyAiIntent(c, {order: 'hold', forced: mem.targetCompId}, 'local');
                            }
                        }
                    }
                    return;
                }
                const wpShift = Math.hypot(waypoint.x - b.homeX, waypoint.y - b.homeY);
                if (wpShift > 45 || b.order !== 'hold' || b.target !== enemy.id) {
                    w.applyAiIntent(b, {order: 'hold', homeX: waypoint.x, homeY: waypoint.y, target: enemy.id, targetCompany: mem.targetCompId}, 'local');
                    for (const c of comps) w.applyAiIntent(c, {forced: mem.targetCompId}, 'local');
                    if (wpShift > 45) {
                        b.stoppedAt = -1;
                        b.aligned = false;
                    }
                }
                return;
            }
            case 'retreat_rally': {
                const backDist = 720;
                const destX = Math.max(180, Math.min(WIDTH - 180, b.x - ctx.face * backDist));
                const dest: Point = {x: destX, y: b.y};
                this.withdrawHook(w, b, 'retreat_rally', dest);
                return;
            }
            case 'passage_of_lines': {
                for (const c of comps) {
                    w.logistics.requestRelief(w, c);
                }
                return;
            }
            case 'close_gap': {
                if (ctx.gapTarget) {
                    w.applyAiIntent(b, {order: 'hold', homeX: ctx.gapTarget.x, homeY: ctx.gapTarget.y});
                    b.stoppedAt = -1;
                    b.aligned = false;
                }
                return;
            }
            case 'contest_objective': {
                if (ctx.objTarget) {
                    w.applyAiIntent(b, {order: 'hold', homeX: ctx.objTarget.x, homeY: ctx.objTarget.y});
                    b.stoppedAt = -1;
                    b.aligned = false;
                }
                return;
            }
            case 'use_cover': {
                if (ctx.reverseSlopePlan.wantHide) {
                    mem.inReverseSlope = true;
                    w.applyAiIntent(b, {order: 'hold', homeX: ctx.reverseSlopePlan.hideDest.x, homeY: ctx.reverseSlopePlan.hideDest.y});
                    b.stoppedAt = -1;
                    b.aligned = false;
                } else {
                    const coverPt = this.findNearbyCover(w, b);
                    if (coverPt) {
                        w.applyAiIntent(b, {order: 'hold', homeX: coverPt.x, homeY: coverPt.y});
                        b.stoppedAt = -1;
                        b.aligned = false;
                    }
                }
                return;
            }
            case 'advance_to_line': {
                // 不抢跑 L1 传令兵：仅当营已处于 advance 或在近距交战推进时微调
                if (b.order === 'advance') {
                    w.applyAiIntent(b, {order: 'advance'}, 'local');
                }
                return;
            }
            case 'firefight':
            case 'pin': {
                if (ctx.reverseSlopePlan.wantReturnToCrest) {
                    mem.inReverseSlope = false;
                    w.applyAiIntent(b, {order: 'hold', homeX: ctx.reverseSlopePlan.crestDest.x, homeY: ctx.reverseSlopePlan.crestDest.y});
                    b.stoppedAt = -1;
                    b.aligned = false;
                    return;
                }
                if (mem.localCounterOrigin && w.tick >= mem.localCounterUntil) {
                    w.applyAiIntent(b, {order: 'hold', homeX: mem.localCounterOrigin.x, homeY: mem.localCounterOrigin.y});
                    mem.localCounterOrigin = null;
                    return;
                }
                if (b.order !== 'advance') {
                    w.applyAiIntent(b, {order: 'hold'});
                }
                return;
            }
            case 'form_square_proactive':
            case 'refuse_flank': {
                // 方阵和端连钩形由既有执行层（strategy.ts / battalion.ts）接管，这里确保营不鲁莽冲锋或散开
                b.closing = false;
                if (b.order === 'assault') w.applyAiIntent(b, {order: 'hold', homeX: b.x, homeY: b.y});
                return;
            }
        }
    }

    private continueCommittedAction(w: SimWorld, _f: Faction, b: Battalion, mem: BattalionMemory, snap: PerceptionSnapshot) {
        if (mem.action === 'envelop' && mem.targetBatId >= 0) {
            const enemy = snap.byBattalionId.get(mem.targetBatId);
            if (enemy) {
                const ed = dist(b, enemy);
                const flankDot = ed > 1 ? ((b.x - enemy.x) * enemy.hx + (b.y - enemy.y) * enemy.hy) / ed : 1;
                const wpDist = mem.envelopWaypoint ? Math.hypot(mem.envelopWaypoint.x - b.x, mem.envelopWaypoint.y - b.y) : Infinity;
                if ((flankDot < 0.42 || (isFlankOrRear(b, enemy) && wpDist <= 130)) && ed <= RANGE.effective - 30) {
                    const comps = activeCompanies(w, b);
                    const tc = enemy.activeCompanyIds[0] ?? -1;
                    if (tc >= 0 && (Math.hypot(b.homeX - b.x, b.homeY - b.y) > 45 || b.order !== 'hold')) {
                        w.applyAiIntent(b, {order: 'hold', homeX: b.x, homeY: b.y, target: enemy.id, targetCompany: tc}, 'local');
                        for (const c of comps) w.applyAiIntent(c, {order: 'hold', forced: tc}, 'local');
                    }
                }
            }
        }
    }

    private detectInterrupt(
        _w: SimWorld,
        _f: Faction,
        b: Battalion,
        mem: BattalionMemory,
        avgMorale: number,
        anyEngaged: boolean,
        snap: PerceptionSnapshot
    ): string | null {
        if (anyEngaged) return 'engaged_melee';
        if (avgMorale < 40 && mem.action !== 'retreat_rally') return 'morale_below_40';
        if (this.hasImminentCavThreat(b, snap) && mem.action !== 'form_square_proactive') return 'enemy_cavalry_close';
        if (
            this.hasFlankThreat(b, snap) &&
            mem.action !== 'refuse_flank' &&
            mem.action !== 'envelop' &&
            mem.action !== 'firefight' &&
            mem.action !== 'pin' &&
            mem.action !== 'retreat_rally'
        ) return 'flank_threat';
        if (mem.targetBatId >= 0) {
            const tb = snap.byBattalionId.get(mem.targetBatId);
            if (!tb || tb.activeCompanyIds.length === 0) return 'target_routed_or_gone';
        }
        return null;
    }

    private findNearestEnemyBat(b: Battalion, snap: PerceptionSnapshot): PerceivedEnemyBattalion | null {
        let best: PerceivedEnemyBattalion | null = null;
        let bd = Infinity;
        for (const pb of snap.battalions) {
            if (pb.activeCompanyIds.length === 0) continue;
            const d = dist(b, pb);
            if (d < bd) { bd = d; best = pb; }
        }
        return best;
    }

    private hasImminentCavThreat(b: Battalion, snap: PerceptionSnapshot): boolean {
        let riders = 0;
        for (const pc of snap.companies) {
            if (!pc.isMounted || pc.routing || pc.approxAlive <= 0) continue;
            if (dist(b, pc) <= 560) riders += pc.approxAlive;
        }
        return riders >= 15;
    }

    private hasFlankThreat(b: Battalion, snap: PerceptionSnapshot, ignoreBatId = -1): boolean {
        for (const pc of snap.companies) {
            if (pc.routing || pc.approxAlive <= 0) continue;
            if (ignoreBatId >= 0 && pc.battalionId === ignoreBatId) continue;
            const d = dist(b, pc);
            if (d >= 800 || d < 1) continue;
            const dot = ((pc.x - b.x) * b.hx + (pc.y - b.y) * b.hy) / d;
            if (Math.abs(dot) <= 0.5) return true; // 60°~120° 侧翼
        }
        return false;
    }

    private isRearSafe(w: SimWorld, f: Faction, b: Battalion, snap: PerceptionSnapshot): boolean {
        const face = f ? -1 : 1;
        const backX = b.x - face * 700;
        if (backX < 180 || backX > WIDTH - 180) return false;
        return !snap.companies.some(pc => !pc.routing && Math.hypot(pc.x - backX, pc.y - b.y) < 420);
    }

    /** 查找可包抄的已被正面钉住敌营，计算避开其正面射界的侧翼机动点（夹角 > 60°）。 */
    private findEnvelopTarget(
        w: SimWorld,
        b: Battalion,
        mem: BattalionMemory,
        ownBats: Battalion[],
        intent: TheaterIntent,
        snap: PerceptionSnapshot
    ): {enemy: PerceivedEnemyBattalion; waypoint: Point; side: number} | null {
        // 0. 若本营已在进行包抄且目标仍存活，继续完成侧翼机动，不半途放弃
        if (mem.action === 'envelop' && mem.targetBatId >= 0) {
            const curEnemy = snap.byBattalionId.get(mem.targetBatId);
            if (curEnemy && curEnemy.activeCompanyIds.length > 0 && dist(b, curEnemy) <= 2200) {
                const wp = this.computeFlankWaypoint(b, curEnemy);
                if (wp) return {enemy: curEnemy, waypoint: wp.point, side: wp.side};
            }
        }
        // 1. 优先响应黑板 flank_pinned 请求
        const reqs = activeRequests(intent, w.tick, 'flank_pinned');
        for (const req of reqs) {
            if (req.requesterId === b.id) continue;
            const enemy = snap.byBattalionId.get(req.targetBattalionId);
            if (!enemy || enemy.activeCompanyIds.length === 0) continue;
            if (dist(b, enemy) > 2200) continue;
            const wp = this.computeFlankWaypoint(b, enemy);
            if (wp) return {enemy, waypoint: wp.point, side: wp.side};
        }
        // 2. 若附近有友营正在正面与某敌营对射，且本营未陷入正面僵持（或为二线营），主动发起侧翼包抄
        if (b.firingSince < 0 || b.line >= 1) {
            for (const enemy of snap.battalions) {
                if (enemy.activeCompanyIds.length === 0 || dist(b, enemy) > 1800) continue;
                const friendPinning = ownBats.some(
                    fb => fb.id !== b.id && fb.firingSince >= 0 && dist(fb, enemy) <= RANGE.effective + 140 && !isFlankOrRear(fb, enemy)
                );
                if (!friendPinning) continue;
                const wp = this.computeFlankWaypoint(b, enemy);
                if (wp) return {enemy, waypoint: wp.point, side: wp.side};
            }
        }
        return null;
    }

    /** 计算与敌营朝向夹角 > 60°（约 77°~90° 侧翼斜射位）、且避开敌营正面射界的机动点。 */
    private computeFlankWaypoint(b: Battalion, enemy: PerceivedEnemyBattalion): {point: Point; side: number} | null {
        const tx = -enemy.hy;
        const ty = enemy.hx;
        const sideDot = (b.x - enemy.x) * tx + (b.y - enemy.y) * ty;
        const preferredSide = sideDot >= 0 ? 1 : -1;

        for (const side of [preferredSide, -preferredSide]) {
            // 位于敌营正侧后方（夹角 ~105° > 60°，距敌约 580px 在有效射程内，不易触发敌正面转向）
            const px = Math.max(180, Math.min(WIDTH - 180, enemy.x + tx * side * 560 - enemy.hx * 150));
            const py = Math.max(180, Math.min(HEIGHT - 180, enemy.y + ty * side * 560 - enemy.hy * 150));
            if (Math.hypot(px - enemy.x, py - enemy.y) < 260) continue;
            return {point: {x: px, y: py}, side};
        }
        return null;
    }

    private findGapToClose(w: SimWorld, f: Faction, b: Battalion, ownBats: Battalion[], snap: PerceptionSnapshot): Point | null {
        // 检查是否有敌营推进到己方某段战线但该处 1000px 内无任何己方营正面阻挡（已有友营正面对射的不算缺口，应交给 envelop 包抄）
        for (const eb of snap.battalions) {
            if (eb.activeCompanyIds.length === 0 || dist(b, eb) > 1800) continue;
            // 若本营自己已在有效射程内与该敌营接敌/侧翼压制，不应舍近求远绕回正面补缺口
            if (dist(b, eb) <= RANGE.effective + 50) continue;
            const covered = ownBats.some(fb => fb.id !== b.id && dist(fb, eb) < 1050);
            if (!covered) {
                const face = f ? -1 : 1;
                return {
                    x: Math.max(180, Math.min(WIDTH - 180, eb.x - face * 650)),
                    y: Math.max(180, Math.min(HEIGHT - 180, eb.y)),
                };
            }
        }
        return null;
    }

    private findObjectiveToContest(w: SimWorld, f: Faction, b: Battalion, snap: PerceptionSnapshot): Point | null {
        const sec = sectorOf(b.y, w.layout);
        const obj = w.layout.objectives.find(o => o.sector === sec && o.owner !== f && dist(b, o) <= 1400);
        if (!obj) return null;
        const enemyGuards = snap.companies.filter(pc => !pc.routing && dist(pc, obj) <= 350).reduce((s, pc) => s + pc.approxAlive, 0);
        const ownAlive = activeCompanies(w, b).reduce((s, c) => s + c.alive, 0);
        return ownAlive >= enemyGuards * 0.9 ? {x: obj.x, y: obj.y} : null;
    }

    /** 评估威灵顿反斜面防御：敌炮开火后无敌步兵在 1200px 内退到反斜面；敌步兵进入 900px 后回到山脊射击位。 */
    private evaluateReverseSlope(
        w: SimWorld,
        f: Faction,
        b: Battalion,
        intent: TheaterIntent,
        snap: PerceptionSnapshot
    ): {wantHide: boolean; wantReturnToCrest: boolean; hideDest: Point; crestDest: Point} {
        const face = f ? -1 : 1;
        const rx = ridgeLine(b.y);
        // behindCrest(x, y, f) 要求 (ridgeLine(y) - x) * face 在 (15, 460) 内
        const hideDest: Point = {
            x: Math.max(180, Math.min(WIDTH - 180, rx - face * 210)),
            y: b.y,
        };
        const crestDest: Point = {
            x: Math.max(180, Math.min(WIDTH - 180, rx + face * 40)),
            y: b.y,
        };

        if (w.layout.ridgeOwner !== f || b.line !== 0) {
            return {wantHide: false, wantReturnToCrest: false, hideDest, crestDest};
        }

        let minEnemyInfDist = Infinity;
        for (const pc of snap.companies) {
            if (!pc.isInfantry || pc.routing || pc.approxAlive <= 0) continue;
            const d = dist(b, pc);
            if (d < minEnemyInfDist) minEnemyInfDist = d;
        }

        const currentlyBehind = behindCrest(b.x, b.y, f);
        if (currentlyBehind && minEnemyInfDist <= 900) {
            return {wantHide: false, wantReturnToCrest: true, hideDest, crestDest};
        }
        const trait = w.generals[f].trait;
        const hideMinDist = trait === 'cautious' ? 1100 : trait === 'steadfast' ? 1240 : 1360;
        // cautious 全线隐蔽反斜面；steadfast 常规反斜面；cunning 仅在真正挨炮弹时退反斜面，未挨炮时留在山脊准备伏击（F5 性格区分）
        const cunningShelled = trait !== 'cunning' || b.companies.some(id => (w.companies[id]?.hitLog.length ?? 0) > 0);
        if (intent.reverseSlopeActive && minEnemyInfDist > hideMinDist && cunningShelled) {
            return {wantHide: true, wantReturnToCrest: false, hideDest, crestDest};
        }
        return {wantHide: false, wantReturnToCrest: false, hideDest, crestDest};
    }

    private findNearbyCover(w: SimWorld, b: Battalion): Point | null {
        let best: Point | null = null;
        let bestScore = ridge(b.x, b.y) * 1.2 + (1 - coverAt(b.x, b.y)) * 1.5;
        for (let dx = -240; dx <= 240; dx += 120) {
            for (let dy = -240; dy <= 240; dy += 120) {
                if (dx === 0 && dy === 0) continue;
                const x = Math.max(180, Math.min(WIDTH - 180, b.x + dx));
                const y = Math.max(180, Math.min(HEIGHT - 180, b.y + dy));
                const sc = ridge(x, y) * 1.2 + (1 - coverAt(x, y)) * 1.5;
                if (sc > bestScore + 0.18) {
                    bestScore = sc;
                    best = {x, y};
                }
            }
        }
        return best;
    }
}
