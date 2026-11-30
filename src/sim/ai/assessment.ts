/**
 * R6-01 第 4、5 节：态势评估模块。
 *
 * 严格信息诚实（E1）：本模块【绝不】直接读取任何敌方 Company / Battalion 字段，
 * 所有敌情数据全部来自 PerceptionSnapshot（perception.ts）。
 * 己方数据来自己方存活单位（只读自己的状态）。
 *
 * 敌方动摇指数 waver(pb) ∈ [0, 1] 的纯可观测权重设计：
 *   1. 近期 300 帧可见减员比例（visibleLossFrac300）：权重 0.45（30% 减员即贡献满 0.45）
 *   2. 累计可见减员比例（totalVisibleLossFrac）：权重 0.25（50% 累计减员贡献满 0.25）
 *   3. 营内有连溃散（routingCompanyCount / companyIds.length）：权重 0.35（有一半连溃散贡献满 0.35）
 *   4. 火力变稀（fireThinned，相比 600 帧前明显下降）：权重 0.15
 *   5. 观测到正在后退（retreating）：权重 0.20
 *   6. 已结方阵（squareCompanyCount > 0，机动受限且易挨炮）：权重 0.12
 *   总和 clamp 到 [0, 1]。
 */
import {artillery as isArtillery, guard as isGuard, lineTroop as isLineTroop, mounted as isMounted} from '../units/abilities';
import type {Company, Faction} from '../arenaTypes';
import {inRect, inWoods, riverAt, sectorOf, type Sector} from '../maps';
import type {SimWorld} from '../world';
import type {PerceivedEnemyBattalion, PerceivedEnemyCompany, PerceptionSnapshot} from './perception';
import {AI_TIMING, getPersonality} from './personality';

export const SECTORS: readonly Sector[] = [0, 1, 2];

export interface SectorAssessment {
    readonly sector: Sector;
    readonly ownStrength: number;
    readonly enemyStrength: number;
    /** 估计局部兵力比 R = ownStrength / max(1, enemyStrength) */
    readonly ratio: number;
    readonly ownArtillery: number;
    readonly enemyArtillery: number;
    readonly ownInfantryBattalions: number;
    readonly enemyInfantryBattalions: number;
    /** 己方该战区近期（300 帧）伤亡速率（人数/300帧） */
    readonly ownLossRate: number;
    /** 敌方该战区近期（300 帧）可见减员速率（估计人数/300帧） */
    readonly enemyLossRate: number;
    /** 己方该战区有效兵力占初始峰值比例 */
    readonly ownEffectiveFrac: number;
    /** 敌方该战区平均可见动摇指数（0~1） */
    readonly enemyAvgWaver: number;
    /** 敌方该战区平均累计可见减员比例（0~1） */
    readonly enemyVisibleLossFrac: number;
    /** 敌方该战区是否有溃散连 */
    readonly enemyHasRout: boolean;
    /** 该战区敌方端头是否无依托（0~1，越高越易包抄） */
    readonly unanchoredFlankScore: number;
    /** 地形开阔度（0~1） */
    readonly openness: number;
    /** 通道/桥梁便利度（0~1） */
    readonly passage: number;
    /** 作为主攻方向的综合评分 */
    readonly attackScore: number;
}

export interface BattleAssessment {
    readonly faction: Faction;
    readonly tick: number;
    readonly sectors: readonly [SectorAssessment, SectorAssessment, SectorAssessment];
    /** 战区结合部弱点评分：index 0 表示 0-1 结合部，index 1 表示 1-2 结合部 */
    readonly seamScores: readonly [number, number];
    /** 全局观测到敌方营总数与溃散/后退营数 */
    readonly perceivedEnemyBattalions: number;
    readonly perceivedBrokenOrRetreatingBattalions: number;
    /** 敌军可见总体平均动摇指数 */
    readonly overallEnemyWaver: number;
    /** 己方可见可用火炮总数 */
    readonly ownAvailableGuns: number;
    /** 己方近卫可见兵力值 */
    readonly ownGuardStrength: number;
    /** 观测到的敌方可见预备/后方兵力值估计 */
    readonly perceivedEnemyReserveStrength: number;
    /** 己方任一战区是否失守 */
    readonly anyOwnSectorLost: boolean;
    /** 敌方任一战区是否已失守（由战区状态或敌全线撤退反映） */
    readonly anyEnemySectorLost: boolean;
}

/** 计算单个感知敌营的纯可观测动摇指数 waver ∈ [0, 1]。 */
export function computeBattalionWaver(pb: PerceivedEnemyBattalion): number {
    const loss300Term = Math.min(1, pb.visibleLossFrac300 / 0.30) * 0.45;
    const totalLossTerm = Math.min(1, pb.totalVisibleLossFrac / 0.50) * 0.25;
    const routRatio = pb.companyIds.length > 0 ? pb.routingCompanyCount / pb.companyIds.length : 0;
    const routTerm = Math.min(1, routRatio / 0.5) * 0.35;
    const thinTerm = pb.fireThinned ? 0.15 : 0;
    const retreatTerm = pb.retreating ? 0.20 : 0;
    const squareTerm = pb.squareCompanyCount > 0 ? 0.12 : 0;
    return Math.min(1, loss300Term + totalLossTerm + routTerm + thinTerm + retreatTerm + squareTerm);
}

/** 计算单个感知敌连的纯可观测动摇指数 waver ∈ [0, 1]。 */
export function computeCompanyWaver(pc: PerceivedEnemyCompany): number {
    if (pc.routing) return 1;
    const loss300Term = Math.min(1, pc.visibleLossFrac300 / 0.30) * 0.45;
    const totalLossTerm = Math.min(1, pc.totalVisibleLossFrac / 0.50) * 0.25;
    const thinTerm = pc.fireThinned ? 0.15 : 0;
    const retreatTerm = pc.retreating ? 0.20 : 0;
    const squareTerm = pc.formation === 'square' ? 0.12 : 0;
    return Math.min(1, loss300Term + totalLossTerm + thinTerm + retreatTerm + squareTerm);
}

function ownCompanyStrength(c: Company): number {
    if (c.alive <= 0 || c.status === 'rout' || c.status === 'gone' || c.line === 5) return 0;
    if (isArtillery(c)) return c.alive * 10;
    if (isMounted(c)) return c.alive * 1.5;
    return c.alive;
}

function enemyCompanyStrength(pc: PerceivedEnemyCompany): number {
    if (pc.routing || pc.approxAlive <= 0) return 0;
    if (pc.isArtillery) return pc.approxAlive * 10;
    if (pc.isMounted) return pc.approxAlive * 1.5;
    return pc.approxAlive;
}

/** 判断某位置是否有地形依托（树林、农庄、河流、地图边缘）。 */
function hasTerrainAnchor(w: SimWorld, x: number, y: number): boolean {
    const l = w.layout;
    if (y < 420 || y > l.height - 420) return true;
    if (inWoods(x, y, 220)) return true;
    for (const farm of l.farms) {
        if (inRect(farm, x, y, 220)) return true;
    }
    const rx = riverAt(y, l);
    if (Number.isFinite(rx) && Math.abs(x - rx) < l.river.width * 0.5 + 200) return true;
    return false;
}

export function assessBattlefield(w: SimWorld, faction: Faction, snap: PerceptionSnapshot): BattleAssessment {
    const l = w.layout;
    const face = faction ? -1 : 1;
    const personality = getPersonality(w.generals[faction].trait);

    // 1. 己方各战区兵力、炮兵、近期伤亡速率（只读己方单位）
    const ownStr = [0, 0, 0];
    const ownArt = [0, 0, 0];
    const ownLossRate = [0, 0, 0];
    const ownEff = [0, 0, 0];
    const ownPeak = [0, 0, 0];
    let ownAvailableGuns = 0;
    let ownGuardStrength = 0;

    for (const c of w.companies) {
        if (c.faction !== faction || c.line === 5) continue;
        const sec = sectorOf(c.y, l);
        ownPeak[sec] += c.peak;
        if (c.alive > 0 && c.status !== 'rout' && c.status !== 'gone') {
            ownEff[sec] += c.alive;
            const st = ownCompanyStrength(c);
            ownStr[sec] += st;
            if (isGuard(c) && (c.line === 2 || c.order === 'reserve')) {
                ownGuardStrength += st;
            }
            if (isArtillery(c)) {
                const liveGuns = c.members.filter(g => g.hp > 0 && g.crew > 0 && !g.captured).length;
                ownArt[sec] += liveGuns;
                ownAvailableGuns += liveGuns;
            }
        }
        // 统计己方近一个感知窗口内的伤亡
        const cutoff = w.tick - AI_TIMING.perceptionWindowTicks;
        let recent = 0;
        for (let i = c.recentLosses.length - 1; i >= 0; i--) {
            if (c.recentLosses[i] >= cutoff) recent++;
            else break;
        }
        ownLossRate[sec] += recent;
    }

    const ownBatsPerSec = [0, 0, 0];
    for (const b of w.battalions) {
        if (b.faction !== faction) continue;
        const active = b.companies.some(id => {
            const c = w.companies[id];
            return c && c.alive > 0 && c.status !== 'rout' && c.status !== 'gone';
        });
        if (active) ownBatsPerSec[sectorOf(b.y, l)]++;
    }

    // 2. 敌方各战区态势（100% 来自 PerceptionSnapshot）
    const enemyStr = [0, 0, 0];
    const enemyArt = [0, 0, 0];
    const enemyLossRate = [0, 0, 0];
    const enemyHasRout = [false, false, false];
    const enemyWaverSum = [0, 0, 0];
    const enemyWaverCnt = [0, 0, 0];
    const enemyLossFracSum = [0, 0, 0];
    const enemyBatsPerSec = [0, 0, 0];

    // 用于判断敌战线端头是否无依托
    let minEnemyY = Infinity, maxEnemyY = -Infinity;
    let topFlankPt: {x: number; y: number} | null = null;
    let botFlankPt: {x: number; y: number} | null = null;

    // 用于估计敌方在后方可见预备兵力（相对敌主力营前沿更靠后的步兵；排除散兵避免前出散兵把一线主力误判为预备队）
    let enemyFrontX = face > 0 ? Infinity : -Infinity;
    for (const pb of snap.battalions) {
        if (pb.activeCompanyIds.length === 0) continue;
        if (face > 0 ? pb.x < enemyFrontX : pb.x > enemyFrontX) enemyFrontX = pb.x;
    }
    if (!Number.isFinite(enemyFrontX)) {
        for (const pc of snap.companies) {
            if (pc.routing || pc.approxAlive <= 0 || !pc.isInfantry || pc.formation === 'skirmish') continue;
            if (face > 0 ? pc.x < enemyFrontX : pc.x > enemyFrontX) enemyFrontX = pc.x;
        }
    }
    let perceivedEnemyReserveStrength = 0;
    const frontEnemyStr = [0, 0, 0];
    let rearReserveEnemyStr = 0;

    for (const pc of snap.companies) {
        const sec = pc.sector;
        if (pc.routing) enemyHasRout[sec] = true;
        enemyLossRate[sec] += pc.visibleLoss300;
        const st = enemyCompanyStrength(pc);
        enemyStr[sec] += st;
        if (pc.isArtillery && !pc.routing) enemyArt[sec] += Math.max(1, Math.round(pc.approxAlive / 5) * 5);
        const isRearInf = pc.isInfantry && pc.formation !== 'skirmish' && !pc.routing &&
            Number.isFinite(enemyFrontX) && (pc.x - enemyFrontX) * face > 450;
        if (isRearInf) {
            rearReserveEnemyStr += st;
            perceivedEnemyReserveStrength += st;
        } else {
            frontEnemyStr[sec] += st;
        }
        if (pc.isInfantry && !pc.routing) {
            if (pc.y < minEnemyY) { minEnemyY = pc.y; topFlankPt = {x: pc.x, y: pc.y}; }
            if (pc.y > maxEnemyY) { maxEnemyY = pc.y; botFlankPt = {x: pc.x, y: pc.y}; }
        }
    }

    let perceivedBrokenOrRetreatingBattalions = 0;
    let totalWaverSum = 0;
    for (const pb of snap.battalions) {
        const sec = pb.sector;
        enemyBatsPerSec[sec]++;
        const wv = computeBattalionWaver(pb);
        enemyWaverSum[sec] += wv;
        enemyWaverCnt[sec]++;
        enemyLossFracSum[sec] += pb.totalVisibleLossFrac;
        totalWaverSum += wv;
        if (pb.routingCompanyCount >= Math.ceil(pb.companyIds.length * 0.5) || pb.retreating) {
            perceivedBrokenOrRetreatingBattalions++;
        }
    }

    // 3. 战区结合部评分（两战区交界处敌军空隙大说明结合部脆弱）
    const seamY = [l.height / 3, (l.height * 2) / 3];
    const seamScores: [number, number] = [0, 0];
    for (let si = 0; si < 2; si++) {
        const sy = seamY[si];
        let minDistToSeam = Infinity;
        for (const pb of snap.battalions) {
            if (pb.activeCompanyIds.length === 0) continue;
            const dy = Math.abs(pb.y - sy);
            if (dy < minDistToSeam) minDistToSeam = dy;
        }
        seamScores[si] = Number.isFinite(minDistToSeam) ? Math.min(1, minDistToSeam / 900) : 0.4;
    }

    // 4. 综合计算各战区评估与主攻评分
    const totalEnemyStr = Math.max(1, enemyStr[0] + enemyStr[1] + enemyStr[2]);
    const hasPerceivedEnemy = snap.companies.length > 0;

    const sectorResults = SECTORS.map((sector): SectorAssessment => {
        const woods = l.woods.filter(p => sectorOf(p.y, l) === sector).length;
        const farms = l.farms.filter(p => sectorOf(p.y, l) === sector).length;
        const ridges = l.ridges.filter(p => sectorOf(p.y, l) === sector).length;
        const bridges = l.bridges.filter(p => sectorOf(p.y, l) === sector).length;
        const roads = l.roads.filter(r => r.points.some(p => sectorOf(p.y, l) === sector)).length;
        const cover = Math.min(1, woods * 0.22 + farms * 0.22 + ridges * 0.18);
        const openness = Math.max(0, 1 - cover);
        const passage = Math.min(1, 0.20 + bridges * 0.28 + roads * 0.10);

        // 无依托端头评分
        let unanchored = 0;
        if (sector === 0 && topFlankPt && !hasTerrainAnchor(w, topFlankPt.x, topFlankPt.y)) {
            unanchored = 0.85;
        } else if (sector === 2 && botFlankPt && !hasTerrainAnchor(w, botFlankPt.x, botFlankPt.y)) {
            unanchored = 0.85;
        } else if (sector === 1) {
            unanchored = Math.max(seamScores[0], seamScores[1]) * 0.65;
        }

        // 敌后方总预备队可驰援任意战区，按 1/3 均摊，避免敌中央近卫预备队掩盖中央前沿实际薄弱（A2）
        const sectorFrontEnemy = frontEnemyStr[sector] + rearReserveEnemyStr / 3;
        const enemyShare = hasPerceivedEnemy ? sectorFrontEnemy / totalEnemyStr : 1 / 3;
        const weaknessScore = 1 - enemyShare;
        const avgWaver = enemyWaverCnt[sector] > 0 ? enemyWaverSum[sector] / enemyWaverCnt[sector] : 0;
        const avgVisLoss = enemyWaverCnt[sector] > 0 ? enemyLossFracSum[sector] / enemyWaverCnt[sector] : 0;

        const totalOwnArt = Math.max(1, ownArt[0] + ownArt[1] + ownArt[2]);
        const ownDeployAffinity = (ownArt[sector] / totalOwnArt) * 0.045 + (ownStr[sector] / Math.max(1, ownStr[0] + ownStr[1] + ownStr[2])) * 0.025;
        const attackScore =
            weaknessScore * (2.2 + personality.weaknessWeight * 0.5) +
            openness * (personality.opennessWeight * 0.22) +
            passage * 0.03 +
            unanchored * (personality.flankWeaknessWeight * 0.16) +
            avgWaver * 0.30 +
            ownDeployAffinity;

        return {
            sector,
            ownStrength: ownStr[sector],
            enemyStrength: enemyStr[sector],
            ratio: ownStr[sector] / Math.max(1, enemyStr[sector]),
            ownArtillery: ownArt[sector],
            enemyArtillery: enemyArt[sector],
            ownInfantryBattalions: ownBatsPerSec[sector],
            enemyInfantryBattalions: enemyBatsPerSec[sector],
            ownLossRate: ownLossRate[sector],
            enemyLossRate: enemyLossRate[sector],
            ownEffectiveFrac: ownPeak[sector] > 0 ? ownEff[sector] / ownPeak[sector] : 1,
            enemyAvgWaver: avgWaver,
            enemyVisibleLossFrac: avgVisLoss,
            enemyHasRout: enemyHasRout[sector],
            unanchoredFlankScore: unanchored,
            openness,
            passage,
            attackScore,
        };
    }) as [SectorAssessment, SectorAssessment, SectorAssessment];

    return {
        faction,
        tick: w.tick,
        sectors: sectorResults,
        seamScores,
        perceivedEnemyBattalions: snap.battalions.length,
        perceivedBrokenOrRetreatingBattalions,
        overallEnemyWaver: snap.battalions.length > 0 ? totalWaverSum / snap.battalions.length : 0,
        ownAvailableGuns,
        ownGuardStrength,
        perceivedEnemyReserveStrength,
        anyOwnSectorLost: w.lostSectors[faction].some(Boolean),
        anyEnemySectorLost: w.lostSectors[1 - faction].some(Boolean),
    };
}
