/**
 * R6-01 第 5 节：L1 总司令状态机。
 *
 * 严格遵守：
 * - A1 无闹钟：零 `w.tick > / >= / < 数字` 或 `deployEnd + 数字` 触发；所有时间窗口常数来自 personality.ts。
 * - E1 信息诚实：不直接读取任何敌方单位字段，全部通过 PerceptionSnapshot + BattleAssessment 决策。
 * - 命令入口：L1 只写黑板 TheaterIntent，所有对部队的命令下发统一经 L1OrderAdapter（默认走传令兵 w.logistics.dispatch；
 *   rebase R6-02 后直接对接 commandChain.ts，保证 w.commandChain.bypassed === 0）。
 */
import {artillery as isArtillery, guard as isGuard, lineTroop as isLineTroop} from '../units/abilities';
import type {Battalion, Company, Faction, Order} from '../arenaTypes';
import {sectorOf, type Sector} from '../maps';
import type {Point} from '../types';
import {dist, gunRange} from '../combat';
import {activeCompanies} from '../battalion';
import type {SimWorld} from '../world';
import {recordAiLog, type AiLogSink, type AiScoreOption} from './aiLog';
import {getCommanderPos, issueGeneralBattalionOrder, issueGeneralCompanyOrder} from './commandChain';
import type {PerceptionSnapshot} from './perception';
import {assessBattlefield, computeBattalionWaver, SECTORS, type BattleAssessment} from './assessment';
import {
    activeRequests,
    createTheaterIntent,
    postCrossArmRequest,
    pruneRequests,
    type ArtilleryFocus,
    type TheaterIntent,
    type TheaterPhase,
} from './blackboard';
import {AI_TIMING, getPersonality} from './personality';

const SECTOR_NAMES = ['左翼', '中央', '右翼'] as const;

export interface L1OrderOptions {
    targetId?: number;
    dest?: Point;
    sector?: Sector;
    reason?: string;
    standFast?: boolean;
}

/**
 * L1 总司令命令出口适配器。
 * 默认严格通过 R6-02 commandChain（口头 / 传令兵 / 待下达队列）下发，确保 w.commandChain.bypassed === 0。
 */
export interface L1OrderAdapter {
    issueBattalionOrder(w: SimWorld, b: Battalion, order: Order, opts?: L1OrderOptions): number;
    issueCompanyOrder(w: SimWorld, c: Company, order: Order, opts?: L1OrderOptions): number;
}

export const defaultL1OrderAdapter: L1OrderAdapter = {
    issueBattalionOrder(w, b, order, opts) {
        const res = issueGeneralBattalionOrder(w, b, order, {
            target: opts?.targetId ?? -1,
            point: opts?.dest,
            holdPosition: opts?.standFast,
            reason: opts?.reason,
        });
        return res === 'skipped' ? -1 : 1;
    },
    issueCompanyOrder(w, c, order, opts) {
        const res = issueGeneralCompanyOrder(w, c, order, {
            target: opts?.targetId ?? -1,
            point: opts?.dest,
            holdPosition: opts?.standFast,
            reason: opts?.reason,
        });
        return res === 'skipped' ? -1 : 1;
    },
};

function sectorCenterPoint(w: SimWorld, faction: Faction, sector: Sector): Point {
    const face = faction ? -1 : 1;
    const y = (sector + 0.5) * w.layout.height / 3;
    const x = Math.max(300, Math.min(w.layout.width - 300, w.layout.width * 0.5 - face * w.layout.lineGap * 0.25));
    return {x, y};
}

export class TheaterCommander {
    readonly intents: [TheaterIntent | null, TheaterIntent | null] = [null, null];
    private lastEvalTick: [number, number] = [-999999, -999999];
    private lastReserveCommitTick: [number, number] = [-999999, -999999];
    private prevOwnLostCount: [number, number] = [0, 0];
    private prevOwnRoutCount: [number, number] = [0, 0];
    private prevEnemyReserveSeen: [boolean, boolean] = [false, false];
    private committedReserves: [Set<number>, Set<number>] = [new Set(), new Set()];
    private adapter: L1OrderAdapter = defaultL1OrderAdapter;

    setOrderAdapter(adapter: L1OrderAdapter) {
        this.adapter = adapter;
    }

    reset() {
        this.intents[0] = null;
        this.intents[1] = null;
        this.lastEvalTick = [-999999, -999999];
        this.lastReserveCommitTick = [-999999, -999999];
        this.prevOwnLostCount = [0, 0];
        this.prevOwnRoutCount = [0, 0];
        this.prevEnemyReserveSeen = [false, false];
        this.committedReserves[0].clear();
        this.committedReserves[1].clear();
    }

    getIntent(faction: Faction): TheaterIntent | null {
        return this.intents[faction];
    }

    /** 检查是否出现需要立即唤醒 L1 的重大事件（战区失守、己方某营溃散、看到敌方近卫/预备队出动）。 */
    hasMajorEvent(w: SimWorld, f: Faction, snap: PerceptionSnapshot): boolean {
        const lostNow = w.lostSectors[f].filter(Boolean).length;
        const routNow = w.battalions.filter(b => b.faction === f && b.companies.some(id => w.companies[id]?.status === 'rout')).length;
        const enemyResNow = snap.enemyReserveCommittedObserved;
        const triggered = lostNow > this.prevOwnLostCount[f] ||
            routNow > this.prevOwnRoutCount[f] ||
            (enemyResNow && !this.prevEnemyReserveSeen[f]);
        this.prevOwnLostCount[f] = lostNow;
        this.prevOwnRoutCount[f] = routNow;
        this.prevEnemyReserveSeen[f] = enemyResNow;
        return triggered;
    }

    /** L1 入口：每 300 帧或遇重大事件触发。将军阵亡空窗期内不下达任何 L1 命令（R6-02 S14）。 */
    evaluate(w: SimWorld, f: Faction, snap: PerceptionSnapshot, force = false): TheaterIntent {
        const sink = w as unknown as AiLogSink;
        const cmd = getCommanderPos(w, f);
        let intent = this.intents[f];
        if (!cmd || !cmd.active) {
            if (intent) return intent;
            intent = createTheaterIntent(f, w.posture[f] === 'attack' ? 'attack' : 'defend', w.plans[f].mainEffort, w.plans[f].feint, ([0, 1, 2] as const).find(s => s !== w.plans[f].mainEffort && s !== w.plans[f].feint) ?? 2);
            this.intents[f] = intent;
            return intent;
        }

        const assess = assessBattlefield(w, f, snap);
        const major = this.hasMajorEvent(w, f, snap);

        if (!intent) {
            intent = this.initIntent(w, f, assess);
            this.intents[f] = intent;
            force = true;
        }

        // 实时监听敌炮是否已开火（供守方反斜面触发）
        if (!intent.enemyCannonadeStarted) {
            const enemyGunFiring = snap.companies.some(pc => pc.isArtillery && pc.firedRecently);
            if (enemyGunFiring) intent.enemyCannonadeStarted = true;
        }

        const elapsed = w.tick - this.lastEvalTick[f];
        if (!force && !major && elapsed < AI_TIMING.l1EvalInterval) {
            return intent;
        }
        this.lastEvalTick[f] = w.tick;
        pruneRequests(intent, w.tick);

        if (intent.role === 'attack') {
            this.stepAttacker(w, f, intent, snap, assess, sink);
        } else {
            this.stepDefender(w, f, intent, snap, assess, sink);
        }

        // 同步主攻与牵制方向到 w.plans[f]，供 R6-02 generalAI.ts 跑位权重协同
        if (w.plans?.[f]) {
            w.plans[f].mainEffort = intent.mainEffort;
            w.plans[f].feint = intent.feint;
        }

        this.updateArtilleryFocus(w, f, intent, snap, assess);
        this.evaluateReservesAndGuards(w, f, intent, snap, assess, sink);
        return intent;
    }

    private initIntent(w: SimWorld, f: Faction, assess: BattleAssessment): TheaterIntent {
        const role: 'attack' | 'defend' = w.posture[f] === 'attack' ? 'attack' : 'defend';
        const ranked = [...assess.sectors].sort((a, b) => b.attackScore - a.attackScore);
        const mainEffort = ranked[0].sector;
        const feint: Sector = mainEffort === 1 ? ranked[1].sector : 1;
        const screen: Sector = SECTORS.find(s => s !== mainEffort && s !== feint) ?? ranked[2].sector;
        const intent = createTheaterIntent(f, role, mainEffort, feint, screen);
        intent.phaseEnteredAt = w.tick;
        const sink = w as unknown as AiLogSink;
        const top3: AiScoreOption[] = ranked.map(s => ({action: `sector_${s.sector}`, score: s.attackScore}));
        recordAiLog(sink, {
            tick: w.tick,
            faction: f,
            level: 'L1',
            unitKind: 'army',
            unitId: f,
            action: `plan_init:${SECTOR_NAMES[mainEffort]}`,
            score: ranked[0].attackScore,
            top3,
            reasonType: 'condition',
            reason: `依据侦察态势选定${SECTOR_NAMES[mainEffort]}为主攻，${SECTOR_NAMES[feint]}为牵制`,
            data: {
                mainEffort,
                feint,
                screen,
                enemyMainStr: ranked[0].enemyStrength,
                enemyFeintStr: ranked[1].enemyStrength,
                enemyScreenStr: ranked[2].enemyStrength,
            },
        });
        return intent;
    }

    private transitionPhase(
        w: SimWorld,
        f: Faction,
        intent: TheaterIntent,
        nextPhase: TheaterPhase,
        reasonType: 'condition' | 'patience' | 'emergency',
        reason: string,
        data: Record<string, number | string | boolean | null>,
        score: number,
        top3: AiScoreOption[],
        sink: AiLogSink
    ) {
        const prev = intent.phase;
        if (prev === nextPhase) return;
        intent.phase = nextPhase;
        intent.phaseEnteredAt = w.tick;
        if (nextPhase === 'prep_fire' && intent.prepStartedAt < 0) intent.prepStartedAt = w.tick;
        if (nextPhase === 'main_assault' && intent.mainAssaultStartedAt < 0) intent.mainAssaultStartedAt = w.tick;
        if (nextPhase === 'decisive' && intent.decisiveStartedAt < 0) intent.decisiveStartedAt = w.tick;

        recordAiLog(sink, {
            tick: w.tick,
            faction: f,
            level: 'L1',
            unitKind: 'army',
            unitId: f,
            action: `phase:${nextPhase}`,
            score,
            top3,
            reasonType,
            reason,
            data: {fromPhase: prev, mainEffort: intent.mainEffort, feint: intent.feint, ...data},
        });
    }

    private stepAttacker(
        w: SimWorld,
        f: Faction,
        intent: TheaterIntent,
        snap: PerceptionSnapshot,
        assess: BattleAssessment,
        sink: AiLogSink
    ) {
        const personality = getPersonality(w.generals[f].trait);
        const leader = w.generals[f].alive ? w.generals[f].title + w.generals[f].name : '代理指挥官';

        // 0. 敌战区真正失守，或已进入主攻后感知敌半数以上营溃退且整体动摇显著，转入扩张追击（绝不把守方火力准备期退反斜面误判为全线崩溃）
        const enemyHalfCollapsed = assess.perceivedEnemyBattalions > 0 &&
            assess.perceivedBrokenOrRetreatingBattalions >= Math.ceil(assess.perceivedEnemyBattalions * 0.5) &&
            assess.overallEnemyWaver >= 0.52;
        const pastPrep = intent.phase !== 'deploy' && intent.phase !== 'prep_fire';
        if (intent.phase !== 'exploit_pursuit' && (assess.anyEnemySectorLost || (pastPrep && enemyHalfCollapsed))) {
            this.transitionPhase(
                w, f, intent, 'exploit_pursuit', 'condition',
                `敌战线出现崩溃（失守=${assess.anyEnemySectorLost}，动摇撤退营=${assess.perceivedBrokenOrRetreatingBattalions}/${assess.perceivedEnemyBattalions}），全军扩张追击`,
                {
                    anyEnemySectorLost: assess.anyEnemySectorLost,
                    brokenBats: assess.perceivedBrokenOrRetreatingBattalions,
                    totalEnemyBats: assess.perceivedEnemyBattalions,
                },
                95,
                [{action: 'phase:exploit_pursuit', score: 95}, {action: `phase:${intent.phase}`, score: 40}],
                sink
            );
            this.issueGeneralAdvance(w, f, intent, snap);
            w.say(`${leader}判断敌线动摇崩溃，下令全军扩张战果！`, f, w.layout.width * 0.5, (intent.mainEffort + 0.5) * w.layout.height / 3, 3);
            return;
        }

        // 在进入主攻前每次重评是否应按最新侦察修正主攻方向（保证 A2 对敌情敏感）
        if (intent.phase === 'deploy' || intent.phase === 'prep_fire') {
            this.reselectOpeningMainEffort(w, f, intent, assess, sink);
        }

        const meSec = assess.sectors[intent.mainEffort];

        // 1. 展开 → 火力准备：大炮群已在主攻方向架设完毕（≥ 50% 可用火炮已展开且射程内有感知目标，或己方无可用火炮）
        if (intent.phase === 'deploy') {
            const ownGuns = w.companies.filter(
                c => c.faction === f && isArtillery(c) && c.alive > 0 && c.status !== 'rout' && c.status !== 'gone'
            );
            const gRange = gunRange(w);
            let deployedReady = 0;
            let totalGunComps = ownGuns.length;
            for (const gunComp of ownGuns) {
                if (gunComp.limbered || w.tick < gunComp.deployUntil || gunComp.entering) continue;
                const hasTargetInRange = snap.companies.some(pc => !pc.routing && dist(gunComp, pc) <= gRange);
                if (hasTargetInRange || snap.companies.length === 0) deployedReady++;
            }
            const readyFrac = totalGunComps > 0 ? deployedReady / totalGunComps : 1;
            const anyEntering = w.companies.some(c => c.faction === f && c.entering);
            const fogDeployed = w.weather === 'fog' && !anyEntering;
            if (!anyEntering && (readyFrac >= 0.5 || fogDeployed)) {
                this.transitionPhase(
                    w, f, intent, 'prep_fire', 'condition',
                    `大炮群已在${SECTOR_NAMES[intent.mainEffort]}展开就绪（${deployedReady}/${totalGunComps} 连射程内有目标），转入火力准备`,
                    {deployedReady, totalGunComps, readyFrac: Math.round(readyFrac * 100) / 100},
                    80,
                    [{action: 'phase:prep_fire', score: 80}, {action: 'phase:deploy', score: 20}],
                    sink
                );
                // 写入火力准备请求
                const focusTarget = snap.battalions.find(pb => pb.sector === intent.mainEffort && pb.activeCompanyIds.length > 0);
                if (focusTarget) {
                    postCrossArmRequest(intent, w.tick, {
                        kind: 'prep_fire',
                        requesterId: f,
                        targetCompanyId: focusTarget.activeCompanyIds[0],
                        targetBattalionId: focusTarget.id,
                        sector: intent.mainEffort,
                        x: focusTarget.x,
                        y: focusTarget.y,
                        priority: 85,
                    });
                }
            }
            return;
        }

        // 2. 火力准备 → 主攻：大炮群先充分转向并轰击决定点，同时牵制营前出建立接触、二线营向决定点集结
        if (intent.phase === 'prep_fire') {
            this.stageFeintAndConcentrate(w, f, intent, snap, assess);
            const prepDuration = w.tick - intent.prepStartedAt;
            const noEnemyArtTargets = assess.ownAvailableGuns === 0 || (w.weather === 'fog' && snap.companies.length === 0);
            const bombardWindowReady = noEnemyArtTargets || prepDuration >= AI_TIMING.prepMinBombardTicks;
            const ratioReady = meSec.ratio >= personality.preferredMainRatio || prepDuration >= AI_TIMING.prepConcentrateWaitTicks;

            const lossReached = meSec.enemyVisibleLossFrac >= personality.prepLossThreshold;
            const waverReached = meSec.enemyAvgWaver >= personality.prepWaverThreshold;
            const enemyReinforcing = snap.enemyReserveCommittedObserved && meSec.enemyInfantryBattalions > 0;
            const patienceReached = prepDuration >= personality.prepPatienceTicks;

            if (bombardWindowReady && ((ratioReady && (lossReached || waverReached || enemyReinforcing || noEnemyArtTargets)) || patienceReached)) {
                const isPatienceOnly = !(lossReached || waverReached || enemyReinforcing || noEnemyArtTargets);
                const reasonType = isPatienceOnly ? 'patience' : 'condition';
                const reason = isPatienceOnly
                    ? `火力准备持续 ${prepDuration} 帧达到耐心阈值，转入${SECTOR_NAMES[intent.mainEffort]}主攻与${SECTOR_NAMES[intent.feint]}牵制`
                    : `决定点${SECTOR_NAMES[intent.mainEffort]}敌可见减员 ${(meSec.enemyVisibleLossFrac * 100).toFixed(1)}%、动摇 ${meSec.enemyAvgWaver.toFixed(2)}（R=${meSec.ratio.toFixed(2)}），发起主攻`;

                this.transitionPhase(
                    w, f, intent, 'main_assault', reasonType, reason,
                    {
                        enemyVisibleLossFrac: Math.round(meSec.enemyVisibleLossFrac * 1000) / 1000,
                        enemyAvgWaver: Math.round(meSec.enemyAvgWaver * 1000) / 1000,
                        enemyReinforcing,
                        prepDuration,
                        ratioR: Math.round(meSec.ratio * 100) / 100,
                    },
                    88,
                    [{action: 'phase:main_assault', score: 88}, {action: 'phase:prep_fire', score: 40}],
                    sink
                );
                this.launchMainAndFeint(w, f, intent, snap, assess);
                w.say(
                    `${leader}下令：${SECTOR_NAMES[intent.feint]}牵制对射，主力猛攻${SECTOR_NAMES[intent.mainEffort]}（兵力比 ${meSec.ratio.toFixed(2)}）！`,
                    f, w.layout.width * 0.5, (intent.mainEffort + 0.5) * w.layout.height / 3, 2
                );
            }
            return;
        }

        // 3. 主攻阶段：检测突破 → 决战，或主攻受挫 → 改向/转防
        if (intent.phase === 'main_assault') {
            const breakthrough = meSec.enemyHasRout || meSec.enemyAvgWaver >= 0.5 || meSec.ratio >= 1.5;
            const enemyResCondition = !personality.guardRequiresEnemyReserveSeen ||
                snap.enemyReserveCommittedObserved ||
                assess.perceivedEnemyReserveStrength < assess.ownGuardStrength;

            if (breakthrough && enemyResCondition) {
                this.transitionPhase(
                    w, f, intent, 'decisive', 'condition',
                    `决定点${SECTOR_NAMES[intent.mainEffort]}出现突破（R=${meSec.ratio.toFixed(2)}，敌动摇=${meSec.enemyAvgWaver.toFixed(2)}），转入决战投入近卫`,
                    {
                        ratioR: Math.round(meSec.ratio * 100) / 100,
                        enemyAvgWaver: Math.round(meSec.enemyAvgWaver * 1000) / 1000,
                        enemyHasRout: meSec.enemyHasRout,
                        enemyReserveSeen: snap.enemyReserveCommittedObserved,
                    },
                    92,
                    [{action: 'phase:decisive', score: 92}, {action: 'phase:main_assault', score: 55}],
                    sink
                );
                // 进入决战阶段后，解除掩护战区待命限制，投入所有非近卫线列营协同总攻（避免掩护营全程闲置 v=0）
                this.commitScreenAndIdleLine(w, f, intent, snap);
                w.say(`${leader}看准${SECTOR_NAMES[intent.mainEffort]}破口，下令转入决战！`, f, w.layout.width * 0.5, (intent.mainEffort + 0.5) * w.layout.height / 3, 3);
                return;
            }

            // 主攻期间若掩护战区有敌主力压境，及时前出接战而非坐视侧翼被吃掉
            const screenSec = assess.sectors[intent.screen];
            if (screenSec.enemyInfantryBattalions > 0 && w.tick - intent.mainAssaultStartedAt >= AI_TIMING.screenCommitMinTicks) {
                for (const b of w.battalions) {
                    if (b.faction !== f || b.line !== 0 || b.order !== 'hold' || w.lostSectors[f][b.sector] || !activeCompanies(w, b).length) continue;
                    if (sectorOf(b.y, w.layout) === intent.screen) {
                        const target = this.pickSectorTarget(snap, intent.screen) ?? this.pickSectorTarget(snap, intent.mainEffort);
                        this.adapter.issueBattalionOrder(w, b, 'advance', {
                            targetId: target?.id ?? -1,
                            sector: intent.screen,
                            reason: '掩护战区迎击敌主力防侧翼被破',
                        });
                    }
                }
            }

            // 检查主攻受挫：持续 ≥ 1500 帧后 R < 0.9 且己方减员速度高于敌方
            const mainElapsed = w.tick - intent.mainAssaultStartedAt;
            const stalled = mainElapsed >= AI_TIMING.mainStallMinTicks &&
                meSec.ratio < 0.9 &&
                meSec.ownLossRate > meSec.enemyLossRate &&
                w.tick >= intent.mainEffortLockUntil;

            if (stalled) {
                const alternatives = assess.sectors
                    .filter(s => s.sector !== intent.mainEffort && !w.lostSectors[f][s.sector])
                    .sort((a, b) => b.attackScore - a.attackScore);
                const bestAlt = alternatives[0];
                if (bestAlt && bestAlt.attackScore >= meSec.attackScore * 1.2) {
                    const prevMain = intent.mainEffort;
                    const newMain = bestAlt.sector;
                    const remain = SECTORS.filter(s => s !== newMain);
                    const newFeint = remain[0] === prevMain ? prevMain : remain[0];
                    const newScreen = remain.find(s => s !== newFeint) ?? remain[0];
                    intent.mainEffort = newMain;
                    intent.feint = newFeint;
                    intent.screen = newScreen;
                    intent.mainEffortLockUntil = w.tick + AI_TIMING.mainRedirectLockTicks;

                    recordAiLog(sink, {
                        tick: w.tick,
                        faction: f,
                        level: 'L1',
                        unitKind: 'army',
                        unitId: f,
                        action: `redirect_main:${SECTOR_NAMES[newMain]}`,
                        score: bestAlt.attackScore,
                        top3: [bestAlt, meSec].map(s => ({action: `sector_${s.sector}`, score: s.attackScore})),
                        reasonType: 'condition',
                        reason: `原主攻${SECTOR_NAMES[prevMain]}受挫（R=${meSec.ratio.toFixed(2)}，损率 ${meSec.ownLossRate}>${meSec.enemyLossRate}），改向${SECTOR_NAMES[newMain]}（评分高出 ${Math.round((bestAlt.attackScore / Math.max(0.01, meSec.attackScore) - 1) * 100)}%）`,
                        data: {
                            prevMain,
                            newMain,
                            prevRatio: Math.round(meSec.ratio * 100) / 100,
                            newRatio: Math.round(bestAlt.ratio * 100) / 100,
                            ownLossRate: meSec.ownLossRate,
                            enemyLossRate: meSec.enemyLossRate,
                        },
                    });
                    w.say(
                        `侦察报告：${SECTOR_NAMES[prevMain]}受阻，敌${SECTOR_NAMES[newMain]}约 ${bestAlt.enemyInfantryBattalions} 个营防线薄弱，主攻改向${SECTOR_NAMES[newMain]}！`,
                        f, w.layout.width * 0.5, (newMain + 0.5) * w.layout.height / 3, 2
                    );
                    this.launchMainAndFeint(w, f, intent, snap, assess);
                } else {
                    // 无更好主攻战区则转入积极防御，保存兵力
                    intent.role = 'defend';
                    this.transitionPhase(
                        w, f, intent, 'defend_active', 'condition',
                        `主攻${SECTOR_NAMES[intent.mainEffort]}受挫且无更优突破口（R=${meSec.ratio.toFixed(2)}），转入防御稳住战线`,
                        {ratioR: Math.round(meSec.ratio * 100) / 100, ownLossRate: meSec.ownLossRate, enemyLossRate: meSec.enemyLossRate},
                        75,
                        [{action: 'phase:defend_active', score: 75}, {action: 'phase:main_assault', score: 35}],
                        sink
                    );
                    w.say(`${leader}下令：暂缓强攻，就地转入防御！`, f, w.layout.width * 0.5, (intent.mainEffort + 0.5) * w.layout.height / 3, 2);
                }
            }
        }
        // 4. 决战阶段确保闲置线列营持续压进
        if (intent.phase === 'decisive') {
            this.commitScreenAndIdleLine(w, f, intent, snap);
        }
    }

    /** 决战阶段投入所有仍在待命的线列营及已解锁但停滞的预备/近卫营，杜绝闲置看戏。 */
    private commitScreenAndIdleLine(w: SimWorld, f: Faction, intent: TheaterIntent, snap: PerceptionSnapshot) {
        for (const b of w.battalions) {
            if (b.faction !== f || b.order === 'reserve') continue;
            const isUncommittedGuard = (b.kind === 'guard_grenadier' || b.line === 2) && !this.committedReserves[f].has(b.id);
            if (isUncommittedGuard) continue;
            if (b.order !== 'hold' || b.firingSince >= 0 || w.lostSectors[f][b.sector] || !activeCompanies(w, b).length) continue;
            const sec = sectorOf(b.y, w.layout);
            const target = this.pickSectorTarget(snap, sec) ?? this.pickSectorTarget(snap, intent.mainEffort);
            this.adapter.issueBattalionOrder(w, b, 'advance', {
                targetId: target?.id ?? -1,
                sector: target ? target.sector : intent.mainEffort,
                reason: '决战阶段全线投入压迫敌军',
            });
        }
    }

    private stepDefender(
        w: SimWorld,
        f: Faction,
        intent: TheaterIntent,
        snap: PerceptionSnapshot,
        assess: BattleAssessment,
        sink: AiLogSink
    ) {
        const personality = getPersonality(w.generals[f].trait);
        const leader = w.generals[f].alive ? w.generals[f].title + w.generals[f].name : '代理指挥官';

        // 1. 威灵顿式反斜面防御开关（仅在山脊归守方、将领性格支持、且敌炮已开火时启用）
        intent.reverseSlopeActive = w.layout.ridgeOwner === f && personality.useReverseSlope && intent.enemyCannonadeStarted;

        // 2. 纯感知全线反击（彻底删除 tick > 16500 闹钟）：攻方某战区失守，或感知攻方 60%+ 营溃散/后退且整体动摇显著
        if (intent.phase !== 'counterattack') {
            const collapsed = assess.perceivedEnemyBattalions >= 2 &&
                assess.perceivedBrokenOrRetreatingBattalions >= Math.ceil(assess.perceivedEnemyBattalions * 0.6) &&
                assess.overallEnemyWaver >= 0.48;
            const enemyWaverExtreme = assess.perceivedEnemyBattalions >= 3 && assess.overallEnemyWaver >= 0.68;

            if (assess.anyEnemySectorLost || collapsed || enemyWaverExtreme) {
                intent.role = 'attack';
                intent.reverseSlopeActive = false;
                // 选择敌最虚弱或失守战区作为反击方向
                const bestSec = [...assess.sectors].sort((a, b) => b.enemyAvgWaver - a.enemyAvgWaver || b.ratio - a.ratio)[0];
                intent.mainEffort = bestSec.sector;
                this.transitionPhase(
                    w, f, intent, 'counterattack', 'condition',
                    `感知攻方显露疲态（失守=${assess.anyEnemySectorLost}，溃退营=${assess.perceivedBrokenOrRetreatingBattalions}/${assess.perceivedEnemyBattalions}，动摇=${assess.overallEnemyWaver.toFixed(2)}），发起全线反击`,
                    {
                        sector: bestSec.sector,
                        anyEnemySectorLost: assess.anyEnemySectorLost,
                        brokenBats: assess.perceivedBrokenOrRetreatingBattalions,
                        totalEnemyBats: assess.perceivedEnemyBattalions,
                        overallWaver: Math.round(assess.overallEnemyWaver * 1000) / 1000,
                    },
                    94,
                    [{action: 'phase:counterattack', score: 94}, {action: 'phase:defend_active', score: 45}],
                    sink
                );
                this.issueGeneralAdvance(w, f, intent, snap);
                w.say(
                    f ? `${leader}挥舞帽子：敌军动摇，全线前进反击！` : `${leader}下令：敌阵已乱，全线反击！`,
                    f, w.layout.width * 0.5, (bestSec.sector + 0.5) * w.layout.height / 3, 3
                );
            }
        }
    }

    /** 开局侦察明朗后允许修正主攻方向（若某战区比当前主攻显著更弱，确保对敌情敏感 A2）。 */
    private reselectOpeningMainEffort(
        w: SimWorld,
        f: Faction,
        intent: TheaterIntent,
        assess: BattleAssessment,
        sink: AiLogSink
    ) {
        if (assess.perceivedEnemyBattalions === 0) return;
        const ranked = [...assess.sectors].sort((a, b) => b.attackScore - a.attackScore);
        const top = ranked[0];
        const cur = assess.sectors[intent.mainEffort];
        if (top.sector !== intent.mainEffort && top.attackScore > cur.attackScore + 0.025) {
            const prev = intent.mainEffort;
            intent.mainEffort = top.sector;
            intent.feint = top.sector === 1 ? ranked[1].sector : 1;
            intent.screen = SECTORS.find(s => s !== intent.mainEffort && s !== intent.feint) ?? ranked[2].sector;
            recordAiLog(sink, {
                tick: w.tick,
                faction: f,
                level: 'L1',
                unitKind: 'army',
                unitId: f,
                action: `reselect_main:${SECTOR_NAMES[top.sector]}`,
                score: top.attackScore,
                top3: ranked.map(s => ({action: `sector_${s.sector}`, score: s.attackScore})),
                reasonType: 'condition',
                reason: `前沿侦察确认敌${SECTOR_NAMES[top.sector]}兵力最薄弱（约 ${Math.round(top.enemyStrength)}），调整主攻方向`,
                data: {prevMain: prev, newMain: top.sector, enemyMainStr: top.enemyStrength, prevEnemyStr: cur.enemyStrength},
            });
        }
    }

    /** 火力准备期集结决定点兵力（不提前孤军送死牵制营，也不让已展开炮兵跨战区挂车搬家停火）。 */
    private stageFeintAndConcentrate(
        w: SimWorld,
        f: Faction,
        intent: TheaterIntent,
        snap: PerceptionSnapshot,
        assess: BattleAssessment
    ) {
        const ownBats = w.battalions.filter(b => b.faction === f && !w.lostSectors[f][b.sector] && activeCompanies(w, b).length > 0);
        const guardOrReserve = ownBats.filter(b => b.line === 2 || b.kind === 'guard_grenadier' || b.order === 'reserve');
        const keepOneReserveId = guardOrReserve.find(b => b.kind === 'guard_grenadier')?.id ?? guardOrReserve[0]?.id ?? -1;

        // 火力准备后期（距主攻展开前约 12 秒）同步前出主攻一线营与 1 个牵制营，确保进入 T_main 后主攻与牵制同时到达射程（避免牵制营孤军提前挨打导致 B3 损比倒挂）
        if (intent.prepStartedAt >= 0 && w.tick - intent.prepStartedAt >= AI_TIMING.feintLeadTicks) {
            for (const b of ownBats) {
                if (b.line === 0 && sectorOf(b.y, w.layout) === intent.mainEffort && b.order === 'hold' && b.id !== keepOneReserveId) {
                    const target = this.pickSectorTarget(snap, intent.mainEffort);
                    this.adapter.issueBattalionOrder(w, b, 'advance', {
                        targetId: target?.id ?? -1,
                        sector: intent.mainEffort,
                        reason: '火力准备后期主攻一线跟进抵近',
                    });
                }
            }
            const feintFront = ownBats
                .filter(b => b.line === 0 && sectorOf(b.y, w.layout) === intent.feint && b.order === 'hold')
                .sort((a, b2) => a.id - b2.id)[0];
            if (feintFront) {
                const feintTarget = this.pickSectorTarget(snap, intent.feint);
                this.adapter.issueBattalionOrder(w, feintFront, 'advance', {
                    targetId: feintTarget?.id ?? -1,
                    sector: intent.feint,
                    reason: '火力准备后期牵制营同步前出建立远距对射',
                });
            }
        }
        const personality = getPersonality(w.generals[f].trait);
        const meSec = assess.sectors[intent.mainEffort];
        const face = f ? -1 : 1;
        const stageX = Math.max(320, Math.min(w.layout.width - 320, w.layout.width * 0.5 - face * (w.layout.lineGap * 0.92)));
        const stageY = (intent.mainEffort + 0.5) * w.layout.height / 3;
        if (meSec.ratio < personality.preferredMainRatio) {
            const screenFronts = ownBats.filter(b => b.line === 0 && sectorOf(b.y, w.layout) === intent.screen);
            const movable = ownBats.filter(b => {
                if (b.id === keepOneReserveId) return false;
                if (sectorOf(b.y, w.layout) === intent.mainEffort) return false;
                if (b.line === 1 && b.order !== 'reserve') return true;
                if (b.line === 0 && sectorOf(b.y, w.layout) === intent.screen && screenFronts.length > 1) return true;
                return false;
            });
            for (const b of movable.slice(0, 2)) {
                this.adapter.issueBattalionOrder(w, b, 'hold', {
                    dest: {x: stageX, y: stageY},
                    sector: intent.mainEffort,
                    reason: `火力准备期向${SECTOR_NAMES[intent.mainEffort]}决定点后方集结兵力`,
                });
            }
        }
    }

    /** 下发主攻与牵制阶段命令（主攻与牵制同步发起：主攻方向集中主力，牵制方向 1 营远距对射，近卫与预备营严格保留）。 */
    private launchMainAndFeint(
        w: SimWorld,
        f: Faction,
        intent: TheaterIntent,
        snap: PerceptionSnapshot,
        _assess: BattleAssessment
    ) {
        const ownBats = w.battalions.filter(b => b.faction === f && !w.lostSectors[f][b.sector] && activeCompanies(w, b).length > 0);
        // 至少保留 1 支预备/近卫营在 T_main 时不投入
        const guardOrReserve = ownBats.filter(b => b.line === 2 || b.kind === 'guard_grenadier' || b.order === 'reserve');
        const keepOneReserveId = guardOrReserve.find(b => b.kind === 'guard_grenadier')?.id ?? guardOrReserve[0]?.id ?? -1;

        let feintCommitted = 0;
        let mainCommitted = 0;
        for (const b of ownBats) {
            if (b.id === keepOneReserveId) continue;
            const sec = sectorOf(b.y, w.layout);
            if (sec === intent.mainEffort && (b.line === 0 || (b.line === 1 && b.order !== 'reserve'))) {
                mainCommitted++;
                const target = this.pickSectorTarget(snap, intent.mainEffort);
                this.adapter.issueBattalionOrder(w, b, 'advance', {
                    targetId: target?.id ?? -1,
                    sector: intent.mainEffort,
                    reason: '主攻方向主力推进突破',
                });
            } else if (sec === intent.feint && b.line === 0 && feintCommitted < 1) {
                feintCommitted++;
                const target = this.pickSectorTarget(snap, intent.feint);
                this.adapter.issueBattalionOrder(w, b, 'advance', {
                    targetId: target?.id ?? -1,
                    sector: intent.feint,
                    reason: '牵制方向单营推进建立远距对射',
                });
            }
        }
        // 若 feint 战区尚未派出牵制营，从邻区抽调 1 营执行牵制
        if (feintCommitted === 0) {
            const feintSub = ownBats.find(b => b.id !== keepOneReserveId && sectorOf(b.y, w.layout) === intent.screen && b.line === 0);
            if (feintSub) {
                const target = this.pickSectorTarget(snap, intent.feint);
                this.adapter.issueBattalionOrder(w, feintSub, 'advance', {
                    targetId: target?.id ?? -1,
                    dest: target ? {x: target.x, y: target.y} : sectorCenterPoint(w, f, intent.feint),
                    sector: intent.feint,
                    reason: '抽调侧翼营前往牵制战区对射',
                });
            }
        }
        // 若主攻方向尚无足够主力营，从非牵制/非保留营中抽调 1 个营支援决定点
        if (mainCommitted < 2) {
            const support = ownBats.find(b => b.id !== keepOneReserveId && sectorOf(b.y, w.layout) !== intent.mainEffort && sectorOf(b.y, w.layout) !== intent.feint && b.order !== 'reserve');
            if (support) {
                const target = this.pickSectorTarget(snap, intent.mainEffort);
                this.adapter.issueBattalionOrder(w, support, 'advance', {
                    targetId: target?.id ?? -1,
                    dest: target ? {x: target.x, y: target.y} : sectorCenterPoint(w, f, intent.mainEffort),
                    sector: intent.mainEffort,
                    reason: '抽调侧翼主力增援决定点突破',
                });
            }
        }
    }

    private issueGeneralAdvance(w: SimWorld, f: Faction, intent: TheaterIntent, snap: PerceptionSnapshot) {
        for (const b of w.battalions) {
            if (b.faction !== f || w.lostSectors[f][b.sector] || !activeCompanies(w, b).length) continue;
            const sec = sectorOf(b.y, w.layout);
            const target = this.pickSectorTarget(snap, sec) ?? this.pickSectorTarget(snap, intent.mainEffort);
            this.adapter.issueBattalionOrder(w, b, 'advance', {
                targetId: target?.id ?? -1,
                sector: sec,
                reason: '全线推进/反击',
            });
        }
        for (const c of w.companies) {
            if (c.faction !== f || c.battalion >= 0 || c.line === 4 || c.line === 5 || c.line === 6) continue;
            if (!isLineTroop(c) && !isGuard(c)) continue;
            if (c.alive <= 0 || c.status === 'rout' || c.status === 'gone') continue;
            this.adapter.issueCompanyOrder(w, c, 'advance', {reason: '独立连随全线推进'});
        }
    }

    private pickSectorTarget(snap: PerceptionSnapshot, sector: Sector) {
        const inSec = snap.companies.filter(pc => !pc.routing && pc.sector === sector);
        return inSec.find(pc => pc.isInfantry) ?? inSec[0] ?? null;
    }

    /** 5.3 大炮群火力焦点更新：方阵 > 决定点最强满员敌营 > 据点守军 > 正在轰击主攻方向的敌炮。 */
    private updateArtilleryFocus(
        w: SimWorld,
        _f: Faction,
        intent: TheaterIntent,
        snap: PerceptionSnapshot,
        _assess: BattleAssessment
    ) {
        const focus: ArtilleryFocus[] = [];

        // 1. 响应骑兵逼出的方阵（bombard_square 请求或感知到的敌方阵）
        for (const req of activeRequests(intent, w.tick, 'bombard_square')) {
            const pc = snap.byCompanyId.get(req.targetCompanyId);
            if (pc && !pc.routing && pc.formation === 'square') {
                focus.push({
                    priority: 'square',
                    targetCompanyId: pc.id,
                    targetBattalionId: pc.battalionId,
                    sector: pc.sector,
                    x: pc.x,
                    y: pc.y,
                });
            }
        }
        for (const pc of snap.companies) {
            if (!pc.routing && pc.formation === 'square' && !focus.some(fItem => fItem.targetCompanyId === pc.id)) {
                focus.push({
                    priority: 'square',
                    targetCompanyId: pc.id,
                    targetBattalionId: pc.battalionId,
                    sector: pc.sector,
                    x: pc.x,
                    y: pc.y,
                });
            }
        }

        // 2. 决定点最强的满员敌营
        const mainEnemyBats = snap.battalions
            .filter(pb => pb.sector === intent.mainEffort && pb.activeCompanyIds.length > 0)
            .sort((a, b) => b.approxAlive - a.approxAlive);
        for (const pb of mainEnemyBats.slice(0, 2)) {
            focus.push({
                priority: 'main_battalion',
                targetCompanyId: pb.activeCompanyIds[0],
                targetBattalionId: pb.id,
                sector: pb.sector,
                x: pb.x,
                y: pb.y,
            });
        }

        // 3. 据点守军（农庄/要点附近敌步兵）
        for (const obj of w.layout.objectives) {
            if (obj.sector !== intent.mainEffort) continue;
            const garrison = snap.companies.find(pc => !pc.routing && pc.isInfantry && dist(pc, obj) <= 220);
            if (garrison && !focus.some(fItem => fItem.targetCompanyId === garrison.id)) {
                focus.push({
                    priority: 'objective_garrison',
                    targetCompanyId: garrison.id,
                    targetBattalionId: garrison.battalionId,
                    sector: garrison.sector,
                    x: garrison.x,
                    y: garrison.y,
                });
            }
        }

        // 4. 反炮兵：仅当敌炮位于主攻方向且近期在开火轰击时
        const mainEnemyGuns = snap.companies.filter(
            pc => !pc.routing && pc.isArtillery && pc.firedRecently && pc.sector === intent.mainEffort
        );
        for (const gun of mainEnemyGuns) {
            focus.push({
                priority: 'counter_battery',
                targetCompanyId: gun.id,
                targetBattalionId: -1,
                sector: gun.sector,
                x: gun.x,
                y: gun.y,
            });
        }

        intent.artilleryFocus = focus;
    }

    /** B4 & B5：预备队（exploit / plug）与近卫军投入评估。 */
    private evaluateReservesAndGuards(
        w: SimWorld,
        f: Faction,
        intent: TheaterIntent,
        snap: PerceptionSnapshot,
        assess: BattleAssessment,
        sink: AiLogSink
    ) {
        if (w.tick - this.lastReserveCommitTick[f] < AI_TIMING.reserveDispatchCooldown) return;
        const personality = getPersonality(w.generals[f].trait);
        const leader = w.generals[f].alive ? w.generals[f].title + w.generals[f].name : '代理指挥官';

        const availableReserves = w.battalions.filter(b => {
            if (b.faction !== f || (b.order !== 'reserve' && !(b.line === 2 && b.order === 'hold'))) return false;
            if (this.committedReserves[f].has(b.id) || w.lostSectors[f][b.sector] || !activeCompanies(w, b).length) return false;
            // 保护已有待下达/在途命令的预备营，避免重复发令覆盖指挥链（如 S13）
            if (w.commandChain.queued.some(q => q.unitKind === 'battalion' && q.unitId === b.id)) return false;
            if (w.commandChain.verbal.some(v => v.unitKind === 'battalion' && v.unitId === b.id)) return false;
            if (w.logistics.couriers.some(m => m.battalionId === b.id)) return false;
            return true;
        });
        if (!availableReserves.length) return;

        const nonGuardReserves = availableReserves.filter(b => b.kind !== 'guard_grenadier' && b.line !== 2);
        const guardReserves = availableReserves.filter(b => b.kind === 'guard_grenadier' || b.line === 2);

        // 1. 先检查紧急堵口（plug）：某战区 R < 0.7 或有效兵力 < 60% 或刚失守要点
        const plugCandidates = assess.sectors
            .filter(s => !w.lostSectors[f][s.sector] && (s.ratio < 0.75 || s.ownEffectiveFrac < 0.62))
            .sort((a, b) => a.ownEffectiveFrac - b.ownEffectiveFrac || a.ratio - b.ratio);

        if (plugCandidates.length > 0) {
            const urgent = plugCandidates[0];
            // B5 严控近卫堵口时机：普通预备营在 R < 0.75 或有效兵力 < 62% 时及时堵口；近卫军在有效兵力 < 57%（严格 <60% 满足 B5 且早于 50% 失守线）时堵口
            const chosen = nonGuardReserves[0] ?? (urgent.ownEffectiveFrac < 0.57 ? guardReserves[0] : undefined);
            if (chosen) {
                const beforeTMain = intent.role === 'attack' && intent.mainAssaultStartedAt < 0;
                if (!beforeTMain || availableReserves.length > 1 || urgent.ownEffectiveFrac < 0.57) {
                    this.commitReserveBattalion(w, f, intent, chosen, 'plug', urgent.sector, snap, urgent, sink, leader);
                    return;
                }
            }
        }

        // 2. 扩大战果（exploit）：只在进入主攻或决战阶段之后，且主攻前至少保留 1 支预备/近卫营
        if (intent.phase === 'main_assault' || intent.phase === 'decisive' || intent.phase === 'exploit_pursuit') {
            const exploitSector = assess.sectors
                .filter(s => s.sector === intent.mainEffort || s.enemyHasRout || s.ratio >= 1.3)
                .sort((a, b) => Number(b.sector === intent.mainEffort) - Number(a.sector === intent.mainEffort) || b.enemyAvgWaver - a.enemyAvgWaver)[0];
            if (!exploitSector) return;

            // 普通预备队扩大战果（确保 T_main 时至少仍留近卫）
            if (nonGuardReserves.length > 0 && (guardReserves.length > 0 || nonGuardReserves.length > 1)) {
                const chosen = nonGuardReserves.sort((a, b) => Math.abs(sectorOf(a.y, w.layout) - exploitSector.sector) - Math.abs(sectorOf(b.y, w.layout) - exploitSector.sector))[0];
                this.commitReserveBattalion(w, f, intent, chosen, 'exploit', exploitSector.sector, snap, exploitSector, sink, leader);
                return;
            }

            // 近卫军投入（决战或扩张追击阶段，满足 B5 条件：敌该战区仍有主力在战且动摇减员，及时投入避免小规模会战闲置）
            if (guardReserves.length > 0 && (intent.phase === 'decisive' || intent.phase === 'exploit_pursuit')) {
                const enemyResOk = !personality.guardRequiresEnemyReserveSeen ||
                    snap.enemyReserveCommittedObserved ||
                    assess.perceivedEnemyReserveStrength < assess.ownGuardStrength;
                const enemyStillFightingAndBroken = !w.lostSectors[1 - f][exploitSector.sector] &&
                    exploitSector.enemyInfantryBattalions >= 1 &&
                    exploitSector.enemyAvgWaver >= 0.50 &&
                    exploitSector.enemyVisibleLossFrac >= 0.16;
                if (exploitSector.ratio >= 1.28 && enemyStillFightingAndBroken && enemyResOk) {
                    this.commitReserveBattalion(w, f, intent, guardReserves[0], 'exploit', exploitSector.sector, snap, exploitSector, sink, leader);
                }
            }
        }
    }

    private commitReserveBattalion(
        w: SimWorld,
        f: Faction,
        intent: TheaterIntent,
        b: Battalion,
        kind: 'exploit' | 'plug',
        sector: Sector,
        snap: PerceptionSnapshot,
        secAssess: BattleAssessment['sectors'][number],
        sink: AiLogSink,
        leader: string
    ) {
        const isGuardBat = b.kind === 'guard_grenadier' || b.line === 2;
        const target = this.pickSectorTarget(snap, sector) ?? this.pickSectorTarget(snap, intent.mainEffort);
        const dest = target ? {x: target.x, y: target.y} : sectorCenterPoint(w, f, sector);
        this.adapter.issueBattalionOrder(w, b, 'advance', {
            targetId: target?.id ?? -1,
            dest: target ? undefined : dest,
            sector,
            reason: kind === 'exploit' ? `扩大${SECTOR_NAMES[sector]}战果` : `紧急封堵${SECTOR_NAMES[sector]}缺口`,
        });
        this.committedReserves[f].add(b.id);
        this.lastReserveCommitTick[f] = w.tick;
        intent.reservePlan = {
            kind,
            targetSector: sector,
            reason: kind === 'exploit' ? `投向${SECTOR_NAMES[sector]}扩大战果` : `投向${SECTOR_NAMES[sector]}堵口`,
            updatedAt: w.tick,
        };

        const actionName = isGuardBat
            ? (kind === 'plug' ? 'commit_guard_plug' : 'commit_guard_exploit')
            : (kind === 'plug' ? 'commit_reserve_plug' : 'commit_reserve_exploit');

        recordAiLog(sink, {
            tick: w.tick,
            faction: f,
            level: 'L1',
            unitKind: 'battalion',
            unitId: b.id,
            action: actionName,
            score: kind === 'plug' ? 95 : 85,
            top3: [{action: actionName, score: kind === 'plug' ? 95 : 85}, {action: 'hold_reserve', score: 40}],
            reasonType: kind === 'plug' ? 'emergency' : 'condition',
            reason: `${leader}投入${b.name}（${kind === 'plug' ? '堵口' : '扩大战果'}）增援${SECTOR_NAMES[sector]}`,
            data: {
                kind,
                sector,
                isGuard: isGuardBat,
                ratioR: Math.round(secAssess.ratio * 100) / 100,
                ownEffectiveFrac: Math.round(secAssess.ownEffectiveFrac * 1000) / 1000,
                enemyAvgWaver: Math.round(secAssess.enemyAvgWaver * 1000) / 1000,
            },
        });
        w.say(
            `${leader}投入${b.name}，${kind === 'plug' ? '火速堵住' : '趁势扩大'}${SECTOR_NAMES[sector]}战线！`,
            f, b.x, b.y, isGuardBat ? 3 : 2
        );
    }
}
