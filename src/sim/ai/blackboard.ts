/**
 * R6-01 第 3、8 节：黑板 TheaterIntent 与跨兵种协同请求队列。
 *
 * 单向指挥流：
 *   L1 总司令写入 TheaterIntent（阶段、主攻/牵制/掩护战区、大炮群焦点、预备队计划）；
 *   L2 步/骑/炮战术官读取黑板，并通过跨兵种请求表沟通：
 *     - bombard_square：骑兵逼出敌方方阵 → 请求炮兵 200 帧内集火轰击
 *     - flank_pinned：步兵营正面钉住敌营 ≥ 600 帧 → 请求二线营/骑兵侧翼包抄
 *     - prep_fire：L1 火力准备阶段 → 请求大炮群轰击决定点目标
 *     - cover_battery：炮兵孤立且附近有敌骑 → 请求附近步兵营派连掩护
 */
import type {Faction} from '../arenaTypes';
import type {Sector} from '../maps';
import {AI_TIMING} from './personality';

export type TheaterPhase =
    | 'deploy'
    | 'prep_fire'
    | 'main_assault'
    | 'decisive'
    | 'exploit_pursuit'
    | 'defend_active'
    | 'counterattack';

export type CrossArmRequestKind =
    | 'bombard_square'
    | 'flank_pinned'
    | 'prep_fire'
    | 'cover_battery';

export interface CrossArmRequest {
    readonly id: number;
    readonly kind: CrossArmRequestKind;
    readonly faction: Faction;
    readonly createdAt: number;
    readonly expiresAt: number;
    /** 发起方单位（连或营 id） */
    readonly requesterId: number;
    /** 目标敌方单位（连或营 id，cover_battery 时为需要掩护的己方炮兵连 id） */
    readonly targetCompanyId: number;
    readonly targetBattalionId: number;
    readonly sector: Sector;
    readonly x: number;
    readonly y: number;
    readonly priority: number;
    /** 已被响应的己方单位 id（例如某炮兵连已锁定该方阵） */
    claimedBy: number[];
}

export interface ArtilleryFocus {
    readonly priority: 'square' | 'main_battalion' | 'objective_garrison' | 'counter_battery';
    readonly targetCompanyId: number;
    readonly targetBattalionId: number;
    readonly sector: Sector;
    readonly x: number;
    readonly y: number;
}

export interface ReserveDirective {
    readonly kind: 'hold' | 'exploit' | 'plug';
    readonly targetSector: Sector;
    readonly reason: string;
    readonly updatedAt: number;
}

export interface TheaterIntent {
    faction: Faction;
    role: 'attack' | 'defend';
    phase: TheaterPhase;
    phaseEnteredAt: number;
    mainEffort: Sector;
    feint: Sector;
    screen: Sector;
    /** 主攻方向锁定期截止帧（改向后锁定 1800 帧，防止反复横跳） */
    mainEffortLockUntil: number;
    /** 火力准备开始帧（用于仅允许在此阶段使用的 patience 兜底） */
    prepStartedAt: number;
    /** 主攻阶段开始帧（T_main） */
    mainAssaultStartedAt: number;
    /** 决战阶段开始帧 */
    decisiveStartedAt: number;
    /** 炮兵焦点列表（按优先级排序） */
    artilleryFocus: ArtilleryFocus[];
    /** 预备队指导方针 */
    reservePlan: ReserveDirective;
    /** 守方是否处于反斜面躲炮态势 */
    reverseSlopeActive: boolean;
    /** 是否已经记录过首次敌方炮击 */
    enemyCannonadeStarted: boolean;
    /** 跨兵种协同请求 */
    requests: CrossArmRequest[];
    privateNextReqId: number;
}

export function createTheaterIntent(
    faction: Faction,
    role: 'attack' | 'defend',
    mainEffort: Sector,
    feint: Sector,
    screen: Sector
): TheaterIntent {
    return {
        faction,
        role,
        phase: role === 'attack' ? 'deploy' : 'defend_active',
        phaseEnteredAt: 0,
        mainEffort,
        feint,
        screen,
        mainEffortLockUntil: 0,
        prepStartedAt: -1,
        mainAssaultStartedAt: -1,
        decisiveStartedAt: -1,
        artilleryFocus: [],
        reservePlan: {
            kind: 'hold',
            targetSector: mainEffort,
            reason: '开局保留总预备队',
            updatedAt: 0,
        },
        reverseSlopeActive: false,
        enemyCannonadeStarted: false,
        requests: [],
        privateNextReqId: 1,
    };
}

export function ttlForRequest(kind: CrossArmRequestKind): number {
    switch (kind) {
        case 'bombard_square': return AI_TIMING.bombardSquareTtl;
        case 'flank_pinned': return AI_TIMING.flankPinnedTtl;
        case 'prep_fire': return AI_TIMING.prepFireTtl;
        case 'cover_battery': return AI_TIMING.coverBatteryTtl;
    }
}

export function pruneRequests(intent: TheaterIntent, now: number) {
    if (!intent.requests.length) return;
    intent.requests = intent.requests.filter(r => r.expiresAt > now);
}

export function postCrossArmRequest(
    intent: TheaterIntent,
    now: number,
    req: Omit<CrossArmRequest, 'id' | 'createdAt' | 'expiresAt' | 'claimedBy' | 'faction'>
): CrossArmRequest {
    pruneRequests(intent, now);
    // 去重：同类同目标未过期请求直接续期，不重复堆叠
    const existing = intent.requests.find(
        r => r.kind === req.kind &&
            r.targetCompanyId === req.targetCompanyId &&
            r.targetBattalionId === req.targetBattalionId
    );
    const ttl = ttlForRequest(req.kind);
    if (existing) {
        (existing as {expiresAt: number}).expiresAt = now + ttl;
        (existing as {x: number}).x = req.x;
        (existing as {y: number}).y = req.y;
        return existing;
    }
    const created: CrossArmRequest = {
        ...req,
        id: intent.privateNextReqId++,
        faction: intent.faction,
        createdAt: now,
        expiresAt: now + ttl,
        claimedBy: [],
    };
    intent.requests.push(created);
    return created;
}

export function activeRequests(
    intent: TheaterIntent,
    now: number,
    kind?: CrossArmRequestKind
): CrossArmRequest[] {
    return intent.requests
        .filter(r => r.expiresAt > now && (kind === undefined || r.kind === kind))
        .sort((a, b) => b.priority - a.priority || a.createdAt - b.createdAt);
}
