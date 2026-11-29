/**
 * R6-01 第 4 节（E1 信息诚实唯一入口）：感知模块。
 *
 * 硬约束：
 * - 本文件是 src/sim/ai/** 中【唯一】允许读取敌方单位字段的模块。
 * - 对可见敌连（w.sight.canSee 为真），只允许读取：
 *   id, faction, x, y, hx, hy, kind, formation, status(仅映射为 routing: boolean),
 *   battalion, alive(四舍五入到最近 5 人), members[].firedAt / smoke(是否开火),
 *   以及前后两次观测推导的最近 300 帧可见减员与移动方向。
 * - 对不可见敌连，仅保留 BoardSight 侦察报告内的最后网格位置与观测时刻，超过 REPORT_LIFETIME 作废。
 * - 绝对禁止读取敌方：morale, base, ammo, fatigue, recentLosses, order, forced, homeX, homeY, target。
 */
import {artillery as isArtillery, guard as isGuard, lineTroop as isLineTroop, mounted as isMounted} from '../units/abilities';
import type {Company, Faction, Formation, Kind} from '../arenaTypes';
import {REPORT_LIFETIME} from '../boardSight';
import {sectorOf, type Sector} from '../maps';
import type {SimWorld} from '../world';
import {AI_TIMING} from './personality';

const SIGHT_TILE = 160;

export interface PerceivedEnemyCompany {
    readonly id: number;
    readonly faction: Faction;
    readonly kind: Kind;
    readonly battalionId: number;
    readonly visibleNow: boolean;
    readonly lastSeenTick: number;
    readonly x: number;
    readonly y: number;
    readonly hx: number;
    readonly hy: number;
    readonly sector: Sector;
    readonly formation: Formation;
    /** 仅暴露是否溃散，不暴露 shaken / steady 细粒度士气状态 */
    readonly routing: boolean;
    /** 经四舍五入到最近 5 人后的估计兵力 */
    readonly approxAlive: number;
    /** 最近 300 帧是否观察到开火（依据 firedAt / 硝烟） */
    readonly firedRecently: boolean;
    /** 最近 300 帧观察到的开火人数比例估计（0~1） */
    readonly recentFireIntensity: number;
    /** 相比 600 帧前的火力强度是否明显变稀 */
    readonly fireThinned: boolean;
    /** 最近 300 帧可见减员人数（由前后两次观测 approxAlive 差推导） */
    readonly visibleLoss300: number;
    /** 最近 300 帧可见减员比例 */
    readonly visibleLossFrac300: number;
    /** 自首次观测以来的累计可见减员比例 */
    readonly totalVisibleLossFrac: number;
    /** 根据两次可见位置推导的估计速度向量（像素/秒） */
    readonly estVx: number;
    readonly estVy: number;
    /** 是否正在向己方后方退却（仅基于可见位置变化推导） */
    readonly retreating: boolean;
    /** 是否属于骑兵/炮兵/步兵分类快捷标记 */
    readonly isMounted: boolean;
    readonly isArtillery: boolean;
    readonly isInfantry: boolean;
    readonly isGuard: boolean;
    /** 是否在首次观测后出现大幅前移（用于感知敌方预备队出动，不读 enemy.line / enemy.order） */
    readonly movedForwardSinceFirstSeen: boolean;
}

export interface PerceivedEnemyBattalion {
    readonly id: number;
    readonly faction: Faction;
    readonly kind: Kind;
    readonly x: number;
    readonly y: number;
    readonly hx: number;
    readonly hy: number;
    readonly sector: Sector;
    readonly visibleNow: boolean;
    readonly lastSeenTick: number;
    readonly companyIds: number[];
    readonly activeCompanyIds: number[];
    readonly routingCompanyCount: number;
    readonly squareCompanyCount: number;
    readonly approxAlive: number;
    readonly initialApproxAlive: number;
    readonly visibleLoss300: number;
    readonly visibleLossFrac300: number;
    readonly totalVisibleLossFrac: number;
    readonly firedRecently: boolean;
    readonly fireThinned: boolean;
    readonly retreating: boolean;
    readonly isGuard: boolean;
}

interface CompanyObsSample {
    tick: number;
    approxAlive: number;
    fireIntensity: number;
    x: number;
    y: number;
}

interface TrackedEnemy {
    id: number;
    faction: Faction;
    kind: Kind;
    battalionId: number;
    firstSeenTick: number;
    firstX: number;
    firstY: number;
    firstApproxAlive: number;
    lastSeenTick: number;
    x: number;
    y: number;
    hx: number;
    hy: number;
    formation: Formation;
    routing: boolean;
    approxAlive: number;
    firedRecently: boolean;
    recentFireIntensity: number;
    fireThinned: boolean;
    estVx: number;
    estVy: number;
    retreating: boolean;
    samples: CompanyObsSample[];
}

export interface PerceptionSnapshot {
    readonly faction: Faction;
    readonly tick: number;
    readonly companies: readonly PerceivedEnemyCompany[];
    readonly byCompanyId: ReadonlyMap<number, PerceivedEnemyCompany>;
    readonly battalions: readonly PerceivedEnemyBattalion[];
    readonly byBattalionId: ReadonlyMap<number, PerceivedEnemyBattalion>;
    /** 仅基于可见敌军位移/新现身近卫推断出的“是否观测到敌方预备队已投入” */
    readonly enemyReserveCommittedObserved: boolean;
}

/** 四舍五入到最近的 5 人（存活至少计 5，已阵亡计 0）。 */
export function roundAliveTo5(alive: number): number {
    if (alive <= 0) return 0;
    return Math.max(5, Math.round(alive / 5) * 5);
}

export class FactionPerception {
    private readonly tracked = new Map<number, TrackedEnemy>();
    private snapshot: PerceptionSnapshot;

    constructor(readonly faction: Faction) {
        this.snapshot = {
            faction,
            tick: -1,
            companies: [],
            byCompanyId: new Map(),
            battalions: [],
            byBattalionId: new Map(),
            enemyReserveCommittedObserved: false,
        };
    }

    reset() {
        this.tracked.clear();
        this.snapshot = {
            faction: this.faction,
            tick: -1,
            companies: [],
            byCompanyId: new Map(),
            battalions: [],
            byBattalionId: new Map(),
            enemyReserveCommittedObserved: false,
        };
    }

    latest(): PerceptionSnapshot {
        return this.snapshot;
    }

    update(w: SimWorld): PerceptionSnapshot {
        const f = this.faction;
        const now = w.tick;
        const face = f ? -1 : 1; // 己方进攻方向（敌方后撤方向也是 face）
        const ownObservers = w.companies.filter(
            c => c.faction === f && c.alive > 0 && c.status !== 'rout' && c.status !== 'gone'
        );

        const visibleNowIds = new Set<number>();

        // 1. 仅扫描当前可见的敌连（严格通过 w.sight.canSee）
        for (const enemy of w.companies) {
            if (enemy.faction === f || enemy.alive <= 0 || enemy.status === 'gone') continue;
            // 忽略参谋部本身（仅以 formation === 'staff' 判断，不读敌方 line）
            if (enemy.formation === 'staff') continue;
            let seen = false;
            for (const obs of ownObservers) {
                if (w.sight.canSee(w, obs, enemy)) {
                    seen = true;
                    break;
                }
            }
            if (!seen) continue;
            visibleNowIds.add(enemy.id);
            this.recordVisibleCompany(w, enemy, now, face);
        }

        // 2. 清理超期（>= REPORT_LIFETIME）的不可见敌情记录
        for (const [id, tr] of this.tracked) {
            if (visibleNowIds.has(id)) continue;
            if (now - tr.lastSeenTick >= REPORT_LIFETIME) {
                this.tracked.delete(id);
            }
        }

        // 3. 构建只读感知表（连级）
        const companies: PerceivedEnemyCompany[] = [];
        const byCompanyId = new Map<number, PerceivedEnemyCompany>();

        for (const tr of this.tracked.values()) {
            const visibleNow = visibleNowIds.has(tr.id);
            // 不可见时按 BoardSight 网格粒度（TILE=160）返回最后已知位置
            const px = visibleNow ? tr.x : (Math.floor(tr.x / SIGHT_TILE) + 0.5) * SIGHT_TILE;
            const py = visibleNow ? tr.y : (Math.floor(tr.y / SIGHT_TILE) + 0.5) * SIGHT_TILE;
            const {loss300, lossFrac300} = this.computeRecentLoss(tr, now);
            const totalLossFrac = tr.firstApproxAlive > 0
                ? Math.max(0, (tr.firstApproxAlive - tr.approxAlive) / tr.firstApproxAlive)
                : 0;
            // 判断是否相对初见位置大幅向己方推进（作为“观测到预备队出动”的纯位置线索）
            const movedTowardUs = (tr.x - tr.firstX) * (-face) > 350;

            const item: PerceivedEnemyCompany = {
                id: tr.id,
                faction: tr.faction,
                kind: tr.kind,
                battalionId: tr.battalionId,
                visibleNow,
                lastSeenTick: tr.lastSeenTick,
                x: px,
                y: py,
                hx: tr.hx,
                hy: tr.hy,
                sector: sectorOf(py, w.layout),
                formation: tr.formation,
                routing: tr.routing,
                approxAlive: tr.approxAlive,
                firedRecently: tr.firedRecently,
                recentFireIntensity: tr.recentFireIntensity,
                fireThinned: tr.fireThinned,
                visibleLoss300: loss300,
                visibleLossFrac300: lossFrac300,
                totalVisibleLossFrac: totalLossFrac,
                estVx: visibleNow ? tr.estVx : 0,
                estVy: visibleNow ? tr.estVy : 0,
                retreating: tr.retreating,
                isMounted: isMounted({kind: tr.kind}),
                isArtillery: isArtillery({kind: tr.kind}),
                isInfantry: isLineTroop({kind: tr.kind}) || isGuard({kind: tr.kind}),
                isGuard: isGuard({kind: tr.kind}),
                movedForwardSinceFirstSeen: movedTowardUs,
            };
            companies.push(item);
            byCompanyId.set(item.id, item);
        }

        // 4. 按 battalionId 聚合出感知到的敌营表（绝不读取未见敌营）
        const batGroups = new Map<number, PerceivedEnemyCompany[]>();
        for (const pc of companies) {
            if (pc.battalionId < 0) continue;
            const list = batGroups.get(pc.battalionId);
            if (list) list.push(pc);
            else batGroups.set(pc.battalionId, [pc]);
        }

        const battalions: PerceivedEnemyBattalion[] = [];
        const byBattalionId = new Map<number, PerceivedEnemyBattalion>();
        let enemyReserveCommittedObserved = false;

        for (const [batId, group] of batGroups) {
            const active = group.filter(c => !c.routing && c.approxAlive > 0);
            const ref = active.length ? active : group;
            let sx = 0, sy = 0, shx = 0, shy = 0, approxAlive = 0, initialApprox = 0, loss300 = 0;
            let routingCount = 0, squareCount = 0, retreatingCount = 0;
            let visibleNow = false, firedRecently = false, fireThinnedCount = 0;
            let lastSeenTick = -1;
            let isGuardBat = false;
            let movedForwardCount = 0;

            for (const c of group) {
                if (c.visibleNow) visibleNow = true;
                if (c.lastSeenTick > lastSeenTick) lastSeenTick = c.lastSeenTick;
                if (c.routing) routingCount++;
                if (c.formation === 'square') squareCount++;
                if (c.retreating) retreatingCount++;
                if (c.firedRecently) firedRecently = true;
                if (c.fireThinned) fireThinnedCount++;
                if (c.isGuard) isGuardBat = true;
                if (c.movedForwardSinceFirstSeen) movedForwardCount++;
                const tr = this.tracked.get(c.id);
                initialApprox += tr ? tr.firstApproxAlive : c.approxAlive;
                loss300 += c.visibleLoss300;
            }
            for (const c of ref) {
                sx += c.x; sy += c.y;
                shx += c.hx; shy += c.hy;
                approxAlive += c.approxAlive;
            }
            const cx = sx / Math.max(1, ref.length);
            const cy = sy / Math.max(1, ref.length);
            const hLen = Math.hypot(shx, shy) || 1;
            const lossFrac300 = loss300 / Math.max(1, approxAlive + loss300);
            const totalLossFrac = initialApprox > 0 ? Math.max(0, (initialApprox - approxAlive) / initialApprox) : 0;

            // 观测到敌近卫进入交火/前推，或二线位置敌营显著向前投入
            if ((isGuardBat && (firedRecently || movedForwardCount > 0)) || movedForwardCount >= Math.ceil(group.length * 0.6)) {
                enemyReserveCommittedObserved = true;
            }

            const pb: PerceivedEnemyBattalion = {
                id: batId,
                faction: group[0].faction,
                kind: group[0].kind,
                x: cx,
                y: cy,
                hx: shx / hLen,
                hy: shy / hLen,
                sector: sectorOf(cy, w.layout),
                visibleNow,
                lastSeenTick,
                companyIds: group.map(c => c.id),
                activeCompanyIds: active.map(c => c.id),
                routingCompanyCount: routingCount,
                squareCompanyCount: squareCount,
                approxAlive,
                initialApproxAlive: initialApprox,
                visibleLoss300: loss300,
                visibleLossFrac300: lossFrac300,
                totalVisibleLossFrac: totalLossFrac,
                firedRecently,
                fireThinned: fireThinnedCount >= Math.max(1, Math.ceil(active.length * 0.5)),
                retreating: retreatingCount >= Math.max(1, Math.ceil(group.length * 0.5)),
                isGuard: isGuardBat,
            };
            battalions.push(pb);
            byBattalionId.set(batId, pb);
        }

        this.snapshot = {
            faction: f,
            tick: now,
            companies,
            byCompanyId,
            battalions,
            byBattalionId,
            enemyReserveCommittedObserved,
        };
        return this.snapshot;
    }

    private recordVisibleCompany(_w: SimWorld, enemy: Company, now: number, ownFace: number) {
        const approxAlive = roundAliveTo5(enemy.alive);
        const routing = enemy.status === 'rout';
        const windowCut = now - AI_TIMING.perceptionWindowTicks;

        // 仅依据 firedAt（枪口闪光/声响）与硝烟判断近期是否开火及火力密度，绝不读 ammo
        let recentShooters = 0;
        let liveMembers = 0;
        for (const u of enemy.members) {
            if (u.hp <= 0) continue;
            liveMembers++;
            if (u.firedAt >= windowCut && u.firedAt <= now) recentShooters++;
        }
        const fireIntensity = liveMembers > 0 ? recentShooters / liveMembers : 0;
        const firedRecently = recentShooters > 0 || enemy.smoke > 0.12;

        const existing = this.tracked.get(enemy.id);
        if (!existing) {
            this.tracked.set(enemy.id, {
                id: enemy.id,
                faction: enemy.faction,
                kind: enemy.kind,
                battalionId: enemy.battalion,
                firstSeenTick: now,
                firstX: enemy.x,
                firstY: enemy.y,
                firstApproxAlive: approxAlive,
                lastSeenTick: now,
                x: enemy.x,
                y: enemy.y,
                hx: enemy.hx,
                hy: enemy.hy,
                formation: enemy.formation,
                routing,
                approxAlive,
                firedRecently,
                recentFireIntensity: fireIntensity,
                fireThinned: false,
                estVx: 0,
                estVy: 0,
                retreating: routing,
                samples: [{tick: now, approxAlive, fireIntensity, x: enemy.x, y: enemy.y}],
            });
            return;
        }

        const dtTicks = Math.max(1, now - existing.lastSeenTick);
        const dtSec = dtTicks / 30;
        const dx = enemy.x - existing.x;
        const dy = enemy.y - existing.y;
        const estVx = dx / dtSec;
        const estVy = dy / dtSec;

        // 判断是否在后退：沿敌方后撤方向（即 ownFace 方向）显著移动，或已溃散
        const movingAway = (dx * ownFace) > 18 && dtTicks <= AI_TIMING.perceptionWindowTicks;

        existing.lastSeenTick = now;
        existing.x = enemy.x;
        existing.y = enemy.y;
        existing.hx = enemy.hx;
        existing.hy = enemy.hy;
        existing.formation = enemy.formation;
        existing.routing = routing;
        existing.approxAlive = approxAlive;
        existing.firedRecently = firedRecently;
        existing.recentFireIntensity = fireIntensity;
        existing.estVx = estVx;
        existing.estVy = estVy;
        existing.retreating = routing || movingAway;
        existing.battalionId = enemy.battalion;

        existing.samples.push({tick: now, approxAlive, fireIntensity, x: enemy.x, y: enemy.y});
        // 只保留最近 600+ 帧观测样本用于火力衰减与 300 帧减员估算
        const keepCut = now - AI_TIMING.fireRateHistoryTicks - AI_TIMING.l2EvalInterval;
        while (existing.samples.length > 2 && existing.samples[0].tick < keepCut) {
            existing.samples.shift();
        }

        // 检查火力是否比 600 帧前明显变稀
        const oldFireSample = existing.samples.find(s => now - s.tick >= AI_TIMING.fireRateHistoryTicks * 0.65);
        existing.fireThinned = !!oldFireSample && oldFireSample.fireIntensity >= 0.18 && fireIntensity <= oldFireSample.fireIntensity * 0.55;
    }

    private computeRecentLoss(tr: TrackedEnemy, now: number): {loss300: number; lossFrac300: number} {
        if (tr.samples.length < 2) return {loss300: 0, lossFrac300: 0};
        const targetTick = now - AI_TIMING.perceptionWindowTicks;
        let ref = tr.samples[0];
        for (const s of tr.samples) {
            if (s.tick <= targetTick) ref = s;
            else break;
        }
        const loss300 = Math.max(0, ref.approxAlive - tr.approxAlive);
        const lossFrac300 = ref.approxAlive > 0 ? loss300 / ref.approxAlive : 0;
        return {loss300, lossFrac300};
    }
}

export class ArmyPerception {
    readonly sides: [FactionPerception, FactionPerception] = [new FactionPerception(0), new FactionPerception(1)];

    reset() {
        this.sides[0].reset();
        this.sides[1].reset();
    }

    update(w: SimWorld, faction: Faction): PerceptionSnapshot {
        return this.sides[faction].update(w);
    }

    get(faction: Faction): PerceptionSnapshot {
        return this.sides[faction].latest();
    }
}
