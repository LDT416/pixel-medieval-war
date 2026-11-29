/**
 * R6-01 第 6.1 节（C1 / C5）：唯一的 AI 刺刀冲锋决策模块。
 *
 * 硬约束：
 * - 100% 信息诚实（E1）：所有敌情信息只读 PerceptionSnapshot，绝不直接读取敌方 Company/Battalion 字段。
 * - 零直接写单位状态：只通过 w.applyAiIntent(...) 下发冲锋/压近指令。
 * - 所有时间/系数常数来自 personality.ts。
 */
import {mounted as isMounted} from '../units/abilities';
import type {Battalion, Company, Faction} from '../arenaTypes';
import {dist} from '../combat';
import {activeCompanies, isFlankOrRear} from '../battalion';
import type {SimWorld} from '../world';
import type {PerceivedEnemyBattalion, PerceivedEnemyCompany, PerceptionSnapshot} from './perception';
import {computeBattalionWaver, computeCompanyWaver} from './assessment';
import {getPersonality} from './personality';

export interface AssaultEvaluation {
    readonly decision: 'charge' | 'close' | 'hold';
    readonly score: number;
    readonly vetoReason: string | null;
    readonly targetCompanyId: number;
    readonly targetBattalionId: number;
    readonly distance: number;
    readonly waver: number;
    readonly strengthRatio: number;
    readonly isFlankOrRear: boolean;
}

const CANISTER_ARC_COS = Math.cos((15 * Math.PI) / 180); // ±15° 霰弹射界

function isEnemyCannonFacingAttacker(
    attacker: {x: number; y: number},
    target: {x: number; y: number},
    cannon: PerceivedEnemyCompany
): boolean {
    if (!cannon.isArtillery || cannon.routing || cannon.approxAlive <= 0) return false;
    // 检查敌炮是否在攻击方或冲锋路径 400px 内，且炮口正对攻击方（±15°）
    const midX = (attacker.x + target.x) * 0.5;
    const midY = (attacker.y + target.y) * 0.5;
    const dAtt = Math.hypot(attacker.x - cannon.x, attacker.y - cannon.y);
    const dMid = Math.hypot(midX - cannon.x, midY - cannon.y);
    if (Math.min(dAtt, dMid) > 400) return false;
    const dx = attacker.x - cannon.x;
    const dy = attacker.y - cannon.y;
    const len = Math.hypot(dx, dy);
    if (len < 1) return true;
    const dot = (dx * cannon.hx + dy * cannon.hy) / len;
    return dot >= CANISTER_ARC_COS;
}

/** 评估己方步兵营对感知敌目标发起刺刀冲锋的得分与否决项。 */
export function evaluateBattalionAssault(
    w: SimWorld,
    b: Battalion,
    snap: PerceptionSnapshot,
    options?: {isPinSector?: boolean; isLocalCounter?: boolean}
): AssaultEvaluation {
    const f = b.faction;
    const hold = (vetoReason: string, score = -100): AssaultEvaluation => ({
        decision: 'hold',
        score,
        vetoReason,
        targetCompanyId: -1,
        targetBattalionId: -1,
        distance: Infinity,
        waver: 0,
        strengthRatio: 0,
        isFlankOrRear: false,
    });

    if (w.noAssault[f] || w.lostSectors[f][b.sector] || b.line === 6) {
        return hold('sector_or_assault_disabled');
    }
    const comps = activeCompanies(w, b);
    if (!comps.length) return hold('no_active_companies');
    if (b.order === 'assault' || b.order === 'rally' || b.order === 'reserve') {
        return hold('order_ineligible');
    }
    if (comps.some(c => c.engaged || c.formation === 'square' || w.tick < c.assaultReady)) {
        return hold('engaged_square_or_cooldown');
    }

    const ownAlive = comps.reduce((s, c) => s + c.alive, 0);
    const ownMorale = comps.reduce((s, c) => s + c.morale * c.alive, 0) / Math.max(1, ownAlive);
    if (ownMorale < 42) return hold('own_morale_low');

    // 从感知表中解析当前目标（若营当前目标不在感知表内，从感知表中挑最近可冲步兵/炮兵）
    let tBat: PerceivedEnemyBattalion | null = b.target >= 0 ? (snap.byBattalionId.get(b.target) ?? null) : null;
    let tComp: PerceivedEnemyCompany | null = b.targetCompany >= 0 ? (snap.byCompanyId.get(b.targetCompany) ?? null) : null;

    if (!tComp && tBat && tBat.activeCompanyIds.length > 0) {
        tComp = snap.byCompanyId.get(tBat.activeCompanyIds[0]) ?? null;
    }
    if (!tComp || tComp.routing || tComp.isMounted || !tComp.visibleNow) {
        let bestD = 1250;
        tComp = null;
        tBat = null;
        for (const pc of snap.companies) {
            if (!pc.visibleNow || pc.routing || pc.isMounted || pc.approxAlive <= 0) continue;
            const d = dist(b, pc);
            if (d < bestD) {
                bestD = d;
                tComp = pc;
                tBat = pc.battalionId >= 0 ? (snap.byBattalionId.get(pc.battalionId) ?? null) : null;
            }
        }
    }
    if (!tComp) return hold('no_visible_target');

    const tPos = tBat && tBat.activeCompanyIds.length > 0 ? tBat : tComp;
    const d = dist(b, tPos);
    if (d > 1250) return hold('out_of_close_range');

    const targetAlive = Math.max(5, tBat && tBat.activeCompanyIds.length > 0 ? tBat.approxAlive : tComp.approxAlive);
    const strengthRatio = ownAlive / targetAlive;
    const waver = tBat && tBat.activeCompanyIds.length > 0 ? computeBattalionWaver(tBat) : computeCompanyWaver(tComp);
    const flankOrRear = isFlankOrRear(b, tPos);
    const firstVolleyDone = b.firstVolleyCount >= 1;

    // 规则 1：兵力比 < 0.7 且目标 waver < 0.4 且不在侧背 → 坚决否决（杜绝自杀冲锋）
    if (strengthRatio < 0.7 && waver < 0.4 && !flankOrRear) {
        return {
            decision: 'hold',
            score: -80,
            vetoReason: 'veto_outnumbered_steady_frontal',
            targetCompanyId: tComp.id,
            targetBattalionId: tBat?.id ?? -1,
            distance: d,
            waver,
            strengthRatio,
            isFlankOrRear: flankOrRear,
        };
    }

    // 规则 2：600px 内有未溃散感知敌骑（≥ 12 骑）且 800px 内无己方未溃散骑兵掩护 → 否决
    let enemyCavNear = 0;
    for (const pc of snap.companies) {
        if (!pc.isMounted || pc.routing || pc.approxAlive <= 0) continue;
        if (dist(b, pc) <= 600) enemyCavNear += pc.approxAlive;
    }
    if (enemyCavNear >= 12) {
        const ownCavScreen = w.companies.some(
            c => c.faction === f && isMounted(c) && c.line !== 5 &&
                c.alive > 0 && c.status !== 'rout' && c.status !== 'gone' &&
                dist(b, c) <= 800
        );
        if (!ownCavScreen) {
            return {
                decision: 'hold',
                score: -90,
                vetoReason: 'veto_unscreened_enemy_cavalry',
                targetCompanyId: tComp.id,
                targetBattalionId: tBat?.id ?? -1,
                distance: d,
                waver,
                strengthRatio,
                isFlankOrRear: flankOrRear,
            };
        }
    }

    // 规则 3：目标身后 500px 内是否有未交战的敌营支援（重罚）
    let rearSupportPenalty = 0;
    const tId = tBat?.id ?? -1;
    for (const ob of snap.battalions) {
        if (ob.id === tId || ob.activeCompanyIds.length === 0) continue;
        const dd = dist(tPos, ob);
        if (dd > 500) continue;
        // 位于目标后方：从目标指向 ob 的方向与目标朝向相反
        const dotRear = ((ob.x - tPos.x) * tPos.hx + (ob.y - tPos.y) * tPos.hy) / Math.max(1, dd);
        if (dotRear < -0.2 && !ob.firedRecently && computeBattalionWaver(ob) < 0.25) {
            rearSupportPenalty = 45;
            break;
        }
    }

    // 规则 4：冲锋路线 400px 内有敌炮正对己方（霰弹射界 ±15°）→ 否决
    for (const pc of snap.companies) {
        if (isEnemyCannonFacingAttacker(b, tPos, pc)) {
            return {
                decision: 'hold',
                score: -85,
                vetoReason: 'veto_canister_fire_arc',
                targetCompanyId: tComp.id,
                targetBattalionId: tBat?.id ?? -1,
                distance: d,
                waver,
                strengthRatio,
                isFlankOrRear: flankOrRear,
            };
        }
    }

    // 未打过首轮齐射、非近距贴脸（<= 220px）且非侧背突袭时，先完成首轮齐射再评估冲锋
    const readyToCharge = firstVolleyDone || d <= 220 || flankOrRear || !!options?.isLocalCounter;
    if (!readyToCharge) {
        return {
            decision: 'hold',
            score: 10,
            vetoReason: 'await_first_volley',
            targetCompanyId: tComp.id,
            targetBattalionId: tBat?.id ?? -1,
            distance: d,
            waver,
            strengthRatio,
            isFlankOrRear: flankOrRear,
        };
    }

    // 综合加分计算
    const personality = getPersonality(w.generals[f].trait);
    let rawScore = 0;
    rawScore += waver * 58; // 目标动摇加分（0 ~ +58）
    rawScore += flankOrRear ? 34 : 0; // 侧背突袭加分
    rawScore += Math.max(-25, Math.min(35, (strengthRatio - 1.0) * 32)); // 兵力比加分
    rawScore += Math.max(-15, Math.min(20, (ownMorale - 55) * 0.6)); // 己方士气加分
    rawScore += firstVolleyDone ? 10 : 0; // 已完成首轮齐射加分
    rawScore += tComp.isArtillery ? 18 : 0; // 突袭敌炮加分
    rawScore += b.kind === 'guard_grenadier' ? 12 : 0; // 近卫突击加分
    rawScore += options?.isLocalCounter ? 20 : 0; // 守方局部反击窗口加分
    rawScore -= rearSupportPenalty;
    if (options?.isPinSector) rawScore -= 28; // 牵制方向大幅提高冲锋门槛

    const score = rawScore * personality.chargeScoreMult;
    const chargeThreshold = 42;
    const closeThreshold = 46;

    if (d <= 400 && score >= chargeThreshold) {
        return {
            decision: 'charge',
            score,
            vetoReason: null,
            targetCompanyId: tComp.id,
            targetBattalionId: tBat?.id ?? -1,
            distance: d,
            waver,
            strengthRatio,
            isFlankOrRear: flankOrRear,
        };
    }

    if (d > 400 && d <= 1250 && (b.firingSince >= 0 || b.order === 'advance') && (score >= closeThreshold || (b.closing && ownMorale >= 44 && score >= 32))) {
        return {
            decision: 'close',
            score,
            vetoReason: null,
            targetCompanyId: tComp.id,
            targetBattalionId: tBat?.id ?? -1,
            distance: d,
            waver,
            strengthRatio,
            isFlankOrRear: flankOrRear,
        };
    }

    return {
        decision: 'hold',
        score,
        vetoReason: score < chargeThreshold ? 'score_below_threshold' : 'distance_not_ready',
        targetCompanyId: tComp.id,
        targetBattalionId: tBat?.id ?? -1,
        distance: d,
        waver,
        strengthRatio,
        isFlankOrRear: flankOrRear,
    };
}

/** 唯一执行 AI 步兵营冲锋/压近命令的入口（严禁直接写 .order/.forced）。 */
export function executeBattalionAssault(w: SimWorld, b: Battalion, evalRes: AssaultEvaluation): boolean {
    const comps = activeCompanies(w, b);
    if (!comps.length) return false;

    if (evalRes.decision === 'charge' && evalRes.targetCompanyId >= 0) {
        w.applyAiIntent(b, {order: 'assault', targetCompany: evalRes.targetCompanyId});
        b.closing = false;
        if (b.firstChargeAt < 0) b.firstChargeAt = w.tick;
        w.assaultOrders.push({
            tick: w.tick,
            battalion: b.id,
            company: comps[0].id,
            dist: evalRes.distance,
            sinceFirstFire: b.firingSince >= 0 ? w.tick - b.firingSince : 0,
        });
        for (const c of comps) {
            w.applyAiIntent(c, {order: 'assault', forced: evalRes.targetCompanyId});
            c.charges++;
        }
        if (b.kind === 'guard_grenadier' || w.rng.next() < 0.35) {
            w.say(`${b.name}上刺刀，全营冲锋！`, b.faction, b.x, b.y, b.kind === 'guard_grenadier' ? 2 : 1);
        }
        return true;
    }

    if (evalRes.decision === 'close') {
        b.closing = true;
        if (b.order === 'hold') {
            w.applyAiIntent(b, {order: 'advance'});
            for (const c of comps) w.applyAiIntent(c, {order: 'advance'});
        }
        return true;
    }

    b.closing = false;
    return false;
}

/** 评估独立步兵连（未编入营、非农庄守军、非散兵）冲锋。 */
export function evaluateCompanyAssault(
    w: SimWorld,
    c: Company,
    snap: PerceptionSnapshot,
    isPinSector = false
): AssaultEvaluation {
    const f: Faction = c.faction;
    const hold = (vetoReason: string): AssaultEvaluation => ({
        decision: 'hold',
        score: -100,
        vetoReason,
        targetCompanyId: -1,
        targetBattalionId: -1,
        distance: Infinity,
        waver: 0,
        strengthRatio: 0,
        isFlankOrRear: false,
    });
    if (w.noAssault[f] || c.battalion >= 0 || c.status !== 'steady' || c.line === 6 || c.formation === 'skirmish' || c.formation === 'square') {
        return hold('company_ineligible');
    }
    if (w.tick < c.assaultReady || c.engaged || (c.order !== 'advance' && c.order !== 'hold')) {
        return hold('company_busy');
    }
    let tComp: PerceivedEnemyCompany | null = c.target >= 0 ? (snap.byCompanyId.get(c.target) ?? null) : null;
    if (!tComp || !tComp.visibleNow || tComp.routing || tComp.isMounted) return hold('no_visible_target');
    const d = dist(c, tComp);
    if (d > 400) return hold('too_far');

    const waver = computeCompanyWaver(tComp);
    const strengthRatio = c.alive / Math.max(5, tComp.approxAlive);
    const flankOrRear = isFlankOrRear(c, tComp);
    if (strengthRatio < 0.7 && waver < 0.4 && !flankOrRear) return hold('veto_outnumbered');

    let enemyCavNear = 0;
    for (const pc of snap.companies) {
        if (pc.isMounted && !pc.routing && dist(c, pc) <= 600) enemyCavNear += pc.approxAlive;
    }
    if (enemyCavNear >= 12) {
        const ownCav = w.companies.some(p => p.faction === f && isMounted(p) && p.line !== 5 && p.alive > 0 && p.status !== 'rout' && p.status !== 'gone' && dist(c, p) <= 800);
        if (!ownCav) return hold('veto_unscreened_enemy_cavalry');
    }
    for (const pc of snap.companies) {
        if (isEnemyCannonFacingAttacker(c, tComp, pc)) return hold('veto_canister_fire_arc');
    }

    const personality = getPersonality(w.generals[f].trait);
    const raw = waver * 58 + (flankOrRear ? 34 : 0) + Math.max(-25, Math.min(35, (strengthRatio - 1) * 32)) + (c.morale - 55) * 0.6 - (isPinSector ? 28 : 0);
    const score = raw * personality.chargeScoreMult;
    if (score >= 42) {
        return {
            decision: 'charge',
            score,
            vetoReason: null,
            targetCompanyId: tComp.id,
            targetBattalionId: tComp.battalionId,
            distance: d,
            waver,
            strengthRatio,
            isFlankOrRear: flankOrRear,
        };
    }
    return hold('score_below_threshold');
}

export function executeCompanyAssault(w: SimWorld, c: Company, evalRes: AssaultEvaluation): boolean {
    if (evalRes.decision !== 'charge' || evalRes.targetCompanyId < 0) return false;
    w.applyAiIntent(c, {order: 'assault', forced: evalRes.targetCompanyId});
    c.charges++;
    w.assaultOrders.push({
        tick: w.tick,
        battalion: -1,
        company: c.id,
        dist: evalRes.distance,
        sinceFirstFire: c.firingSince >= 0 ? w.tick - c.firingSince : 0,
    });
    if (c.kind === 'guard_grenadier' || w.rng.next() < 0.22) {
        w.say(`${c.name}上刺刀，冲锋！`, c.faction, c.x, c.y, c.kind === 'guard_grenadier' ? 2 : 1);
    }
    return true;
}
