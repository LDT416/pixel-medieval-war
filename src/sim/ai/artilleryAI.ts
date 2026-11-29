/**
 * R6-01 第 7.2 节（B2 / D1）：L2 炮兵战术官。
 *
 * 核心机制：
 * - concentrate_fire：优先响应 bombard_square（200 帧内至少 1~2 个炮兵连锁定该方阵为 forced 并开火），
 *   其次响应黑板 artilleryFocus，让 ≥ 2 个可用炮兵连集火同一决定点目标。
 * - bombard_prep：火力准备阶段对决定点最强满员敌营持续压制射击。
 * - cover_battery：炮兵 500px 内无己方步兵且感知 1500px 内有敌骑时，向黑板发布 cover_battery 请求。
 * - 严守 J10 断言：本模块只通过 w.applyAiIntent(c, {forced}) 设目标，不绕过 strategy.ts / combat.ts 的 ±8° 射界与撬炮尾转向。
 * - 100% E1 信息诚实：只读 PerceptionSnapshot，零直接读取敌方单位字段；零直接写 .order/.forced/.homeX/.homeY/.target。
 */
import {artillery as isArtillery, guard as isGuard, lineTroop as isLineTroop} from '../units/abilities';
import type {Company, Faction} from '../arenaTypes';
import {sectorOf} from '../maps';
import {angleDiffRad, dist, gunRange} from '../combat';
import type {SimWorld} from '../world';
import {recordAiLog, type AiLogSink} from './aiLog';
import type {PerceivedEnemyCompany, PerceptionSnapshot} from './perception';
import {activeRequests, postCrossArmRequest, type TheaterIntent} from './blackboard';
import {AI_TIMING} from './personality';

const MAX_TRAVERSE_RAD = (30 * Math.PI) / 180;

export class ArtilleryTactician {
    private lastEvalTick: [number, number] = [-999999, -999999];

    reset() {
        this.lastEvalTick = [-999999, -999999];
    }

    evaluate(w: SimWorld, f: Faction, intent: TheaterIntent, snap: PerceptionSnapshot) {
        if (w.controller[f] !== 'ai') return;
        if (w.tick - this.lastEvalTick[f] < AI_TIMING.l2EvalInterval) return;
        this.lastEvalTick[f] = w.tick;

        const sink = w as unknown as AiLogSink;
        const batteries = w.companies.filter(
            c => c.faction === f && isArtillery(c) && c.alive > 0 &&
                c.status !== 'rout' && c.status !== 'gone' &&
                c.members.some(g => g.hp > 0 && g.crew > 0 && !g.captured)
        );
        if (!batteries.length) return;

        const ownInf = w.companies.filter(
            c => c.faction === f && (isLineTroop(c) || isGuard(c)) && c.alive > 0 && c.status !== 'rout' && c.status !== 'gone'
        );
        const enemyCav = snap.companies.filter(pc => !pc.routing && pc.isMounted && pc.approxAlive >= 5);
        const gRange = gunRange(w);

        // 1. cover_battery：检查各炮兵连是否孤立且面临敌骑威胁
        for (const bat of batteries) {
            const hasInfScreen = ownInf.some(inf => dist(inf, bat) <= 500);
            if (!hasInfScreen) {
                const cavNear = enemyCav.some(ec => dist(ec, bat) <= 1500);
                if (cavNear) {
                    postCrossArmRequest(intent, w.tick, {
                        kind: 'cover_battery',
                        requesterId: bat.id,
                        targetCompanyId: bat.id,
                        targetBattalionId: -1,
                        sector: sectorOf(bat.y, w.layout),
                        x: bat.x,
                        y: bat.y,
                        priority: 88,
                    });
                }
            }
        }

        // 2. 收集优先集火目标：bombard_square 请求 > 黑板 artilleryFocus > 决定点感知敌军
        const squareReqs = activeRequests(intent, w.tick, 'bombard_square');
        const claimedBatteries = new Set<number>();

        // 2a. 最高优先级：轰击被骑兵逼出的方阵（D1 协同链）
        for (const req of squareReqs) {
            const target = snap.byCompanyId.get(req.targetCompanyId);
            if (!target || target.routing || target.formation !== 'square') continue;
            // 选择射程内、偏角最小（优先 ≤ 30° 撬炮尾即可快速转火）的最多 2 个炮兵连集中轰击
            const usable = batteries
                .filter(b => !claimedBatteries.has(b.id) && !b.limbered && dist(b, target) < gRange)
                .map(b => ({bat: b, ang: this.minGunAngleDiff(b, target), d: dist(b, target)}))
                .sort((a, b2) => Number(a.ang > MAX_TRAVERSE_RAD) - Number(b2.ang > MAX_TRAVERSE_RAD) || a.ang - b2.ang || a.d - b2.d);

            for (const item of usable.slice(0, 2)) {
                claimedBatteries.add(item.bat.id);
                if (!req.claimedBy.includes(item.bat.id)) req.claimedBy.push(item.bat.id);
                if (item.bat.forced !== target.id) {
                    w.applyAiIntent(item.bat, {forced: target.id});
                    recordAiLog(sink, {
                        tick: w.tick,
                        faction: f,
                        level: 'L2',
                        unitKind: 'company',
                        unitId: item.bat.id,
                        action: 'concentrate_fire_square',
                        score: 98,
                        top3: [{action: 'concentrate_fire_square', score: 98}],
                        reasonType: 'condition',
                        reason: `响应骑兵 bombard_square 请求，转火集火轰击敌方阵`,
                        data: {targetCompanyId: target.id, targetBattalionId: target.battalionId, dist: Math.round(item.d)},
                    });
                }
            }
        }

        // 2b. 其余炮兵连执行 concentrate_fire / bombard_prep：优先瞄准黑板 artilleryFocus 的首位可及目标
        const focusTargets = intent.artilleryFocus
            .map(af => snap.byCompanyId.get(af.targetCompanyId))
            .filter((pc): pc is PerceivedEnemyCompany => !!pc && !pc.routing && pc.approxAlive > 0);

        for (const bat of batteries) {
            if (claimedBatteries.has(bat.id) || bat.limbered) continue;

            // 先检查黑板焦点中位于射程内的目标（优先主攻决定点）
            let chosen: PerceivedEnemyCompany | null = null;
            for (const ft of focusTargets) {
                if (dist(bat, ft) < gRange) {
                    chosen = ft;
                    break;
                }
            }
            // 若焦点不在射程内，选决定点战区射程内最密集的可见敌步兵连
            if (!chosen) {
                const inRangeMain = snap.companies
                    .filter(pc => !pc.routing && pc.sector === intent.mainEffort && dist(bat, pc) < gRange)
                    .sort((a, b2) => b2.approxAlive - a.approxAlive || dist(bat, a) - dist(bat, b2));
                chosen = inRangeMain[0] ?? null;
            }
            if (!chosen) continue;

            if (bat.forced !== chosen.id) {
                w.applyAiIntent(bat, {forced: chosen.id});
                const action = intent.phase === 'prep_fire' ? 'bombard_prep' : 'concentrate_fire';
                recordAiLog(sink, {
                    tick: w.tick,
                    faction: f,
                    level: 'L2',
                    unitKind: 'company',
                    unitId: bat.id,
                    action,
                    score: 80,
                    top3: [{action, score: 80}],
                    reasonType: 'condition',
                    reason: `${intent.phase === 'prep_fire' ? '火力准备' : '集中火力'}瞄准决定点目标`,
                    data: {targetCompanyId: chosen.id, sector: chosen.sector, dist: Math.round(dist(bat, chosen))},
                });
            }
        }
    }

    private minGunAngleDiff(bat: Company, target: PerceivedEnemyCompany): number {
        let best = Math.PI;
        for (const g of bat.members) {
            if (g.hp <= 0 || g.crew <= 0 || g.captured) continue;
            const ang = Math.atan2(target.y - g.y, target.x - g.x);
            const diff = Math.abs(angleDiffRad(g.aim, ang));
            if (diff < best) best = diff;
        }
        return best;
    }
}
