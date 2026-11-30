import type { Battalion, Company, Faction, Order, AiLogEntry } from '../arenaTypes';
import type { Point } from '../types';
import type { SimWorld } from '../world';
import type { Command } from '../commands';
import { applyCommand } from '../commands';
import { sectorOf } from '../maps';
import { COMMAND_RADIUS } from './reflexConfig';

const SECTOR_NAMES = ['左翼', '中央', '右翼'] as const;

export interface GeneralOrderOptions {
    target?: number;
    point?: Point;
    holdPosition?: boolean;
    reason?: string;
    playerCommand?: Command;
}

export interface QueuedOrder {
    id: number;
    faction: Faction;
    unitKind: 'battalion' | 'company';
    unitId: number;
    order: Order;
    target: number;
    point?: Point;
    holdPosition?: boolean;
    reason: string;
    queuedTick: number;
    playerCommand?: Command;
}

export interface VerbalOrder {
    id: number;
    faction: Faction;
    unitKind: 'battalion' | 'company';
    unitId: number;
    order: Order;
    target: number;
    point?: Point;
    holdPosition?: boolean;
    issuedTick: number;
    deliverAt: number;
    playerCommand?: Command;
}

export interface BattalionRelay {
    faction: Faction;
    battalionId: number;
    leaderCompanyId: number;
    order: Order;
    target: number;
    point?: Point;
    holdPosition?: boolean;
    deliverAt: number;
    playerCommand?: Command;
}

export interface CommandChainState {
    /** 将军 L1 命令未经传令兵/口头指挥就生效的次数，必须恒为 0。 */
    bypassed: number;
    nextId: number;
    queued: QueuedOrder[];
    verbal: VerbalOrder[];
    battalionRelays: BattalionRelay[];
    deliveryDelays: number[];
    queueWaits: number[];
    stats: {
        verbalDelivered: number;
        courierDelivered: number;
        queuedTotal: number;
        battalionRelayed: number;
    };
}

export function createCommandChainState(): CommandChainState {
    return {
        bypassed: 0,
        nextId: 1,
        queued: [],
        verbal: [],
        battalionRelays: [],
        deliveryDelays: [],
        queueWaits: [],
        stats: {
            verbalDelivered: 0,
            courierDelivered: 0,
            queuedTotal: 0,
            battalionRelayed: 0,
        },
    };
}

export function logAiEvent(w: SimWorld, entry: AiLogEntry) {
    w.aiLog.push(entry);
}

/** 营长所在的连：优先营内带存活 officer 的第一个存活连，否则第一个存活连。 */
export function battalionLeaderCompany(w: SimWorld, b: Battalion): Company | null {
    let firstAlive: Company | null = null;
    for (const id of b.companies) {
        const c = w.companies[id];
        if (!c || c.alive <= 0 || c.status === 'rout' || c.status === 'gone') continue;
        if (!firstAlive) firstAlive = c;
        if (c.members.some(u => u.hp > 0 && u.officer)) return c;
    }
    return firstAlive;
}

/** 获取本方当前有效指挥官位置。将军阵亡后 300 帧空窗期返回 active=false；满 300 帧后代理指挥官接任。 */
export function getCommanderPos(w: SimWorld, faction: Faction): { x: number; y: number; active: boolean } | null {
    const g = w.generals[faction];
    if (!g) return null;
    const staff = w.companies[g.company];
    if (g.alive && g.unit && g.unit.hp > 0) {
        return { x: g.unit.x, y: g.unit.y, active: true };
    }
    // 将军已阵亡：检查 300 帧空窗期
    if (g.downAt < 0) g.downAt = w.tick;
    if (w.tick - g.downAt < COMMAND_RADIUS.generalDeadVacancyTicks) {
        const px = staff ? staff.x : (g.unit?.x ?? w.layout.width * (faction ? 0.8 : 0.2));
        const py = staff ? staff.y : (g.unit?.y ?? w.layout.height * 0.5);
        return { x: px, y: py, active: false };
    }
    // 满 300 帧：代理指挥官接任（位置在参谋部残部或最近的存活军长处）
    if (!g.actingCommander) {
        g.actingCommander = true;
        if (staff && staff.alive > 0 && staff.status !== 'gone' && staff.status !== 'rout') {
            const survivor = staff.members.find(u => u.hp > 0);
            g.actingUnitId = survivor ? survivor.id : -1;
        } else {
            const refX = staff?.x ?? (g.unit?.x ?? w.layout.width * 0.5);
            const refY = staff?.y ?? (g.unit?.y ?? w.layout.height * 0.5);
            let bestId = -1, bestD = Infinity;
            for (const corps of w.logistics.corps) {
                if (corps.faction !== faction) continue;
                const u = w.units[corps.commanderId];
                if (!u || u.hp <= 0) continue;
                const d = Math.hypot(u.x - refX, u.y - refY);
                if (d < bestD) { bestD = d; bestId = u.id; }
            }
            if (bestId < 0) {
                for (const c of w.companies) {
                    if (c.faction !== faction || c.alive <= 0 || c.status === 'rout' || c.status === 'gone') continue;
                    const u = c.members.find(m => m.hp > 0 && m.officer) ?? c.members.find(m => m.hp > 0);
                    if (!u) continue;
                    const d = Math.hypot(u.x - refX, u.y - refY);
                    if (d < bestD) { bestD = d; bestId = u.id; }
                }
            }
            g.actingUnitId = bestId;
        }
        const pos = resolveActingPos(w, faction);
        w.say('代理指挥官接掌全军指挥！', faction, pos.x, pos.y, 2);
        logAiEvent(w, {
            tick: w.tick,
            faction,
            level: 'L1',
            unitKind: 'general',
            unitId: faction,
            action: 'acting_commander_assumed',
            score: 1,
            top3: [],
            reasonType: 'emergency',
            reason: `将军阵亡满 ${COMMAND_RADIUS.generalDeadVacancyTicks} 帧，代理指挥官接任指挥`,
            data: { x: Math.round(pos.x), y: Math.round(pos.y), unitId: g.actingUnitId },
        });
    }
    const pos = resolveActingPos(w, faction);
    return { x: pos.x, y: pos.y, active: true };
}

function resolveActingPos(w: SimWorld, faction: Faction): Point {
    const g = w.generals[faction];
    const staff = w.companies[g.company];
    if (staff && staff.alive > 0 && staff.status !== 'gone' && staff.status !== 'rout') {
        return { x: staff.x, y: staff.y };
    }
    if (g.actingUnitId >= 0) {
        const u = w.units[g.actingUnitId];
        if (u && u.hp > 0) return { x: u.x, y: u.y };
    }
    // 代理指挥官也阵亡则回退到最近存活军长
    for (const corps of w.logistics.corps) {
        if (corps.faction !== faction) continue;
        const u = w.units[corps.commanderId];
        if (u && u.hp > 0) {
            g.actingUnitId = u.id;
            return { x: u.x, y: u.y };
        }
    }
    return { x: staff?.x ?? w.layout.width * (faction ? 0.8 : 0.2), y: staff?.y ?? w.layout.height * 0.5 };
}

/** 查询目标点相对本方指挥官所处的指挥半径区域。 */
export function isInCommandRadius(
    w: SimWorld,
    faction: Faction,
    target: Point
): 'verbal' | 'courier' | 'out_of_range' | 'inactive' {
    const cmd = getCommanderPos(w, faction);
    if (!cmd || !cmd.active) return 'inactive';
    const d = Math.hypot(target.x - cmd.x, target.y - cmd.y);
    if (d <= COMMAND_RADIUS.verbal) return 'verbal';
    if (d <= COMMAND_RADIUS.courierMax) return 'courier';
    return 'out_of_range';
}

function samePoint(a?: Point, b?: Point): boolean {
    if (!a && !b) return true;
    if (!a || !b) return false;
    return Math.hypot(a.x - b.x, a.y - b.y) < 10;
}

/** 作废同一单位在口头队列、待下达队列和营内传达队列里的旧令。 */
function cancelUnitPendingInChain(w: SimWorld, unitKind: 'battalion' | 'company', unitId: number) {
    const cc = w.commandChain;
    for (let i = cc.queued.length - 1; i >= 0; i--) {
        if (cc.queued[i].unitKind === unitKind && cc.queued[i].unitId === unitId) cc.queued.splice(i, 1);
    }
    for (let i = cc.verbal.length - 1; i >= 0; i--) {
        if (cc.verbal[i].unitKind === unitKind && cc.verbal[i].unitId === unitId) cc.verbal.splice(i, 1);
    }
}

/** L1 将军向营下达命令：口头(<=350px, 20t) / 传令兵(<=3200px) / 待下达队列(>3200px)。严禁直接生效！ */
export function issueGeneralBattalionOrder(
    w: SimWorld,
    b: Battalion,
    order: Order,
    opts: GeneralOrderOptions = {}
): 'verbal' | 'courier' | 'queued' | 'skipped' {
    const f = b.faction;
    if (w.winner !== null || w.broken[f] || w.lostSectors[f][b.sector]) return 'skipped';
    if (!opts.playerCommand && w.controller[f] !== 'ai') return 'skipped';
    const leader = battalionLeaderCompany(w, b);
    if (!leader) return 'skipped';
    const cmd = getCommanderPos(w, f);
    if (!cmd || !cmd.active) return 'skipped';

    const target = opts.target ?? -1;
    const point = opts.point ? { x: opts.point.x, y: opts.point.y } : undefined;

    // 如果已经在执行相同任务且没有在途新令，跳过重复下令
    const existingQueued = w.commandChain.queued.find(q => q.unitKind === 'battalion' && q.unitId === b.id);
    if (existingQueued && existingQueued.order === order && existingQueued.target === target && samePoint(existingQueued.point, point)) {
        return 'queued';
    }
    const existingVerbal = w.commandChain.verbal.find(v => v.unitKind === 'battalion' && v.unitId === b.id);
    if (existingVerbal && existingVerbal.order === order && existingVerbal.target === target && samePoint(existingVerbal.point, point)) {
        return 'verbal';
    }
    const existingCourier = w.logistics.couriers.find(m => m.battalionId === b.id);
    if (existingCourier && existingCourier.order === order && existingCourier.target === target && samePoint(existingCourier.point, point)) {
        return 'courier';
    }
    const existingRelay = w.commandChain.battalionRelays.find(r => r.battalionId === b.id);
    if (existingRelay && existingRelay.order === order && existingRelay.target === target && samePoint(existingRelay.point, point)) {
        return 'courier';
    }
    if (!existingQueued && !existingVerbal && !existingCourier && !existingRelay && !opts.playerCommand) {
        if (b.order === order && (!point || Math.hypot(b.homeX - point.x, b.homeY - point.y) < 40)) {
            return 'skipped';
        }
    }

    const d = Math.max(Math.hypot(leader.x - cmd.x, leader.y - cmd.y), Math.hypot(b.x - cmd.x, b.y - cmd.y));
    cancelUnitPendingInChain(w, 'battalion', b.id);

    if (d <= COMMAND_RADIUS.verbal) {
        // 作废指向该营的在途旧传令兵
        w.logistics.cancelBattalionCourier(b.id);
        w.commandChain.verbal.push({
            id: w.commandChain.nextId++,
            faction: f,
            unitKind: 'battalion',
            unitId: b.id,
            order,
            target,
            point,
            holdPosition: opts.holdPosition,
            issuedTick: w.tick,
            deliverAt: w.tick + COMMAND_RADIUS.verbalDelayTicks,
            playerCommand: opts.playerCommand,
        });
        return 'verbal';
    }

    if (d <= COMMAND_RADIUS.courierMax - 25) {
        const cid = w.logistics.dispatchBattalion(w, b, leader, order, target, point, {
            issuedTick: w.tick,
            holdPosition: opts.holdPosition,
            playerCommand: opts.playerCommand,
        });
        return cid >= 0 ? 'courier' : 'skipped';
    }

    // 超出 3200px：进入待下达队列，不得直接派传令兵
    w.logistics.cancelBattalionCourier(b.id);
    const sec = sectorOf(leader.y, w.layout);
    const reasonText = opts.reason ?? `超出传令范围 ${Math.round(d)}px，将军前往${SECTOR_NAMES[sec]}`;
    w.commandChain.queued.push({
        id: w.commandChain.nextId++,
        faction: f,
        unitKind: 'battalion',
        unitId: b.id,
        order,
        target,
        point,
        holdPosition: opts.holdPosition,
        reason: reasonText,
        queuedTick: w.tick,
        playerCommand: opts.playerCommand,
    });
    w.commandChain.stats.queuedTotal++;
    logAiEvent(w, {
        tick: w.tick,
        faction: f,
        level: 'L1',
        unitKind: 'battalion',
        unitId: b.id,
        action: 'order_queued',
        score: 0,
        top3: [],
        reasonType: 'condition',
        reason: reasonText,
        data: { dist: Math.round(d), order, sector: sec, targetX: Math.round(leader.x), targetY: Math.round(leader.y) },
    });
    return 'queued';
}

/** L1 将军向独立连（或特定连）下达命令：口头 / 传令兵 / 待下达队列。 */
export function issueGeneralCompanyOrder(
    w: SimWorld,
    c: Company,
    order: Order,
    opts: GeneralOrderOptions = {}
): 'verbal' | 'courier' | 'queued' | 'skipped' {
    const f = c.faction;
    if (w.winner !== null || w.broken[f] || w.lostSectors[f][c.sector]) return 'skipped';
    if (!opts.playerCommand && w.controller[f] !== 'ai') return 'skipped';
    if (c.alive <= 0 || c.status === 'rout' || c.status === 'gone') return 'skipped';
    const cmd = getCommanderPos(w, f);
    if (!cmd || !cmd.active) return 'skipped';

    const target = opts.target ?? -1;
    const point = opts.point ? { x: opts.point.x, y: opts.point.y } : undefined;

    const existingQueued = w.commandChain.queued.find(q => q.unitKind === 'company' && q.unitId === c.id);
    if (existingQueued && existingQueued.order === order && existingQueued.target === target && samePoint(existingQueued.point, point)) {
        return 'queued';
    }
    const existingVerbal = w.commandChain.verbal.find(v => v.unitKind === 'company' && v.unitId === c.id);
    if (existingVerbal && existingVerbal.order === order && existingVerbal.target === target && samePoint(existingVerbal.point, point)) {
        return 'verbal';
    }
    const existingCourier = w.logistics.couriers.find(m => m.company === c.id && m.battalionId === undefined);
    if (existingCourier && existingCourier.order === order && existingCourier.target === target && samePoint(existingCourier.point, point)) {
        return 'courier';
    }

    const d = Math.hypot(c.x - cmd.x, c.y - cmd.y);
    cancelUnitPendingInChain(w, 'company', c.id);

    if (d <= COMMAND_RADIUS.verbal) {
        w.logistics.cancelCompanyCourier(c.id);
        w.commandChain.verbal.push({
            id: w.commandChain.nextId++,
            faction: f,
            unitKind: 'company',
            unitId: c.id,
            order,
            target,
            point,
            holdPosition: opts.holdPosition,
            issuedTick: w.tick,
            deliverAt: w.tick + COMMAND_RADIUS.verbalDelayTicks,
            playerCommand: opts.playerCommand,
        });
        return 'verbal';
    }

    if (d <= COMMAND_RADIUS.courierMax - 25) {
        const cid = w.logistics.dispatch(w, c, order, target, point, {
            issuedTick: w.tick,
            holdPosition: opts.holdPosition,
            playerCommand: opts.playerCommand,
        });
        return cid >= 0 ? 'courier' : 'skipped';
    }

    w.logistics.cancelCompanyCourier(c.id);
    const sec = sectorOf(c.y, w.layout);
    const reasonText = opts.reason ?? `超出传令范围 ${Math.round(d)}px，将军前往${SECTOR_NAMES[sec]}`;
    w.commandChain.queued.push({
        id: w.commandChain.nextId++,
        faction: f,
        unitKind: 'company',
        unitId: c.id,
        order,
        target,
        point,
        holdPosition: opts.holdPosition,
        reason: reasonText,
        queuedTick: w.tick,
        playerCommand: opts.playerCommand,
    });
    w.commandChain.stats.queuedTotal++;
    logAiEvent(w, {
        tick: w.tick,
        faction: f,
        level: 'L1',
        unitKind: 'company',
        unitId: c.id,
        action: 'order_queued',
        score: 0,
        top3: [],
        reasonType: 'condition',
        reason: reasonText,
        data: { dist: Math.round(d), order, sector: sec, targetX: Math.round(c.x), targetY: Math.round(c.y) },
    });
    return 'queued';
}

/** 营级命令到达营长所在连时调用：营本身生效，并排定 12 帧后营内各连同步。 */
export function onBattalionOrderDelivered(
    w: SimWorld,
    b: Battalion,
    leader: Company,
    order: Order,
    target: number,
    point: Point | undefined,
    issuedTick: number,
    via: 'courier' | 'verbal',
    holdPosition?: boolean,
    playerCommand?: Command
) {
    const delay = Math.max(0, w.tick - issuedTick);
    w.commandChain.deliveryDelays.push(delay);
    if (via === 'verbal') w.commandChain.stats.verbalDelivered++;
    else w.commandChain.stats.courierDelivered++;

    if (playerCommand) {
        applyCommand(w, playerCommand);
        b.lastOrderTick = w.tick;
        leader.lastOrderTick = w.tick;
        return;
    }

    // 若营正在执行 K4 有序后撤且本令早于撤退触发前发出，忽略过期令避免把重整中的营立刻拉回火线
    if (b.withdrawState?.active && b.withdrawCooldownUntil !== undefined && issuedTick < b.withdrawCooldownUntil - 600) {
        return;
    }
    if (b.withdrawState?.active && (order === 'hold' || order === 'rally')) {
        b.withdrawState = undefined;
    }

    const patch: { order: Order; homeX?: number; homeY?: number } = { order };
    if (point) {
        patch.homeX = point.x;
        patch.homeY = point.y;
        b.stoppedAt = -1;
        b.aligned = false;
    }
    if (order === 'advance') b.closing = false;
    if (holdPosition !== undefined) b.holdPosition = holdPosition;
    b.lastOrderTick = w.tick;
    w.applyAiIntent(b, patch, via);

    // 营长所在连立刻收到命令
    const leaderPatch: { order: Order; forced: number; homeX?: number; homeY?: number } = { order, forced: target };
    if (point) { leaderPatch.homeX = point.x; leaderPatch.homeY = point.y; }
    if (holdPosition !== undefined) leader.holdPosition = holdPosition;
    leader.lastOrderTick = w.tick;
    w.applyAiIntent(leader, leaderPatch, via);

    // 营内其余连在 12 帧后传遍（覆盖旧的同营传达）
    for (let i = w.commandChain.battalionRelays.length - 1; i >= 0; i--) {
        if (w.commandChain.battalionRelays[i].battalionId === b.id) {
            w.commandChain.battalionRelays.splice(i, 1);
        }
    }
    w.commandChain.battalionRelays.push({
        faction: b.faction,
        battalionId: b.id,
        leaderCompanyId: leader.id,
        order,
        target,
        point: point ? { ...point } : undefined,
        holdPosition,
        deliverAt: w.tick + COMMAND_RADIUS.battalionRelayTicks,
    });
}

/** 独立连命令到达时调用（由口头指挥或传令兵送达）。 */
export function onCompanyOrderDelivered(
    w: SimWorld,
    c: Company,
    order: Order,
    target: number,
    point: Point | undefined,
    issuedTick: number,
    via: 'courier' | 'verbal',
    holdPosition?: boolean,
    playerCommand?: Command
) {
    const delay = Math.max(0, w.tick - issuedTick);
    w.commandChain.deliveryDelays.push(delay);
    if (via === 'verbal') w.commandChain.stats.verbalDelivered++;
    else w.commandChain.stats.courierDelivered++;

    if (playerCommand) {
        applyCommand(w, playerCommand);
        c.lastOrderTick = w.tick;
        return;
    }

    if (holdPosition !== undefined) c.holdPosition = holdPosition;
    c.lastOrderTick = w.tick;
    const patch: { order: Order; forced: number; homeX?: number; homeY?: number } = { order, forced: target };
    if (point) { patch.homeX = point.x; patch.homeY = point.y; }
    w.applyAiIntent(c, patch, via);
}

/** 每帧推进指挥链：代理指挥官接任、口头指挥送达、营内 12 帧传达、待下达队列检查。 */
export function stepCommandChain(w: SimWorld) {
    if (w.winner !== null) return;
    const cc = w.commandChain;

    // 1. 触发将军阵亡 300 帧后的代理指挥官接任检查
    for (const f of [0, 1] as const) {
        if (!w.generals[f].alive && !w.generals[f].actingCommander) {
            getCommanderPos(w, f);
        }
    }

    // 2. 口头指挥到期生效（不会被截杀）
    for (let i = cc.verbal.length - 1; i >= 0; i--) {
        const v = cc.verbal[i];
        if (w.tick < v.deliverAt) continue;
        cc.verbal.splice(i, 1);
        if (w.broken[v.faction]) continue;
        if (!v.playerCommand && w.controller[v.faction] !== 'ai') continue;
        if (v.unitKind === 'battalion') {
            const b = w.battalions[v.unitId];
            if (!b || w.lostSectors[b.faction][b.sector]) continue;
            const leader = battalionLeaderCompany(w, b);
            if (!leader) continue;
            onBattalionOrderDelivered(w, b, leader, v.order, v.target, v.point, v.issuedTick, 'verbal', v.holdPosition, v.playerCommand);
        } else {
            const c = w.companies[v.unitId];
            if (!c || c.alive <= 0 || c.status === 'rout' || c.status === 'gone' || w.lostSectors[c.faction][c.sector]) continue;
            onCompanyOrderDelivered(w, c, v.order, v.target, v.point, v.issuedTick, 'verbal', v.holdPosition, v.playerCommand);
        }
    }

    // 3. 营级命令 12 帧营内传达
    for (let i = cc.battalionRelays.length - 1; i >= 0; i--) {
        const r = cc.battalionRelays[i];
        if (w.tick < r.deliverAt) continue;
        cc.battalionRelays.splice(i, 1);
        if (w.broken[r.faction]) continue;
        if (!r.playerCommand && w.controller[r.faction] !== 'ai') continue;
        const b = w.battalions[r.battalionId];
        if (!b || w.lostSectors[b.faction][b.sector]) continue;
        for (const id of b.companies) {
            if (id === r.leaderCompanyId) continue;
            const c = w.companies[id];
            if (!c || c.alive <= 0 || c.status === 'rout' || c.status === 'gone') continue;
            if (r.holdPosition !== undefined) c.holdPosition = r.holdPosition;
            c.lastOrderTick = w.tick;
            const patch: { order: Order; forced: number } = { order: r.order, forced: r.target };
            w.applyAiIntent(c, patch, 'relay');
        }
        cc.stats.battalionRelayed++;
    }

    // 4. 待下达队列：每 6 帧检查将军是否已移入 3200px 指挥半径内
    if (w.tick % 6 === 0 && cc.queued.length > 0) {
        for (let i = cc.queued.length - 1; i >= 0; i--) {
            const q = cc.queued[i];
            if (w.broken[q.faction]) { cc.queued.splice(i, 1); continue; }
            if (!q.playerCommand && w.controller[q.faction] !== 'ai') { cc.queued.splice(i, 1); continue; }
            const cmd = getCommanderPos(w, q.faction);
            if (!cmd || !cmd.active) continue; // 将军阵亡空窗期不派新传令

            if (q.unitKind === 'battalion') {
                const b = w.battalions[q.unitId];
                const leader = b ? battalionLeaderCompany(w, b) : null;
                if (!b || !leader || w.lostSectors[b.faction][b.sector]) {
                    cc.queued.splice(i, 1);
                    continue;
                }
                const d = Math.max(Math.hypot(leader.x - cmd.x, leader.y - cmd.y), Math.hypot(b.x - cmd.x, b.y - cmd.y));
                if (d <= COMMAND_RADIUS.courierMax - 25) {
                    cc.queued.splice(i, 1);
                    cc.queueWaits.push(w.tick - q.queuedTick);
                    if (d <= COMMAND_RADIUS.verbal) {
                        cc.verbal.push({
                            id: cc.nextId++,
                            faction: q.faction,
                            unitKind: 'battalion',
                            unitId: b.id,
                            order: q.order,
                            target: q.target,
                            point: q.point,
                            holdPosition: q.holdPosition,
                            issuedTick: q.queuedTick,
                            deliverAt: w.tick + COMMAND_RADIUS.verbalDelayTicks,
                            playerCommand: q.playerCommand,
                        });
                    } else {
                        w.logistics.dispatchBattalion(w, b, leader, q.order, q.target, q.point, {
                            issuedTick: q.queuedTick,
                            holdPosition: q.holdPosition,
                            playerCommand: q.playerCommand,
                        });
                    }
                }
            } else {
                const c = w.companies[q.unitId];
                if (!c || c.alive <= 0 || c.status === 'rout' || c.status === 'gone' || w.lostSectors[c.faction][c.sector]) {
                    cc.queued.splice(i, 1);
                    continue;
                }
                const d = Math.hypot(c.x - cmd.x, c.y - cmd.y);
                if (d <= COMMAND_RADIUS.courierMax - 25) {
                    cc.queued.splice(i, 1);
                    cc.queueWaits.push(w.tick - q.queuedTick);
                    if (d <= COMMAND_RADIUS.verbal) {
                        cc.verbal.push({
                            id: cc.nextId++,
                            faction: q.faction,
                            unitKind: 'company',
                            unitId: c.id,
                            order: q.order,
                            target: q.target,
                            point: q.point,
                            holdPosition: q.holdPosition,
                            issuedTick: q.queuedTick,
                            deliverAt: w.tick + COMMAND_RADIUS.verbalDelayTicks,
                            playerCommand: q.playerCommand,
                        });
                    } else {
                        w.logistics.dispatch(w, c, q.order, q.target, q.point, {
                            issuedTick: q.queuedTick,
                            holdPosition: q.holdPosition,
                            playerCommand: q.playerCommand,
                        });
                    }
                }
            }
        }
    }
}

/** 玩家在 commandModel.player === 'courier' 模式下的命令路由。返回 true 表示已交由传令链处理。 */
export function routePlayerCommandViaCourier(w: SimWorld, cmd: Command): boolean {
    if (cmd.source !== 'player' || w.commandModel.player !== 'courier') return false;
    const f = cmd.faction;
    const pos = getCommanderPos(w, f);
    if (!pos || !pos.active) return true; // 阵亡空窗期命令无法发出

    const order: Order =
        cmd.kind === 'charge' ? 'charge' :
        cmd.kind === 'attack' ? 'advance' :
        cmd.kind === 'retreat' ? 'rally' : 'hold';
    const point = cmd.x !== undefined && cmd.y !== undefined ? { x: cmd.x, y: cmd.y } : undefined;

    if (cmd.unitKind === 'battalion') {
        for (const id of cmd.units) {
            const b = w.battalions[id];
            if (!b || b.faction !== f) continue;
            issueGeneralBattalionOrder(w, b, order, {
                target: cmd.target ?? -1,
                point,
                playerCommand: { ...cmd, units: [id] },
            });
        }
        return true;
    }
    for (const id of cmd.units) {
        const c = w.companies[id];
        if (!c || c.faction !== f) continue;
        // 参谋部本人直接移动，不给自己派传令兵
        if (c.line === 5) {
            applyCommand(w, { ...cmd, units: [id] });
            continue;
        }
        issueGeneralCompanyOrder(w, c, order, {
            target: cmd.target ?? -1,
            point,
            playerCommand: { ...cmd, units: [id] },
        });
    }
    return true;
}

/** 释放某方指挥权时清理其待下达/口头/传达队列。 */
export function releaseCommandChainFaction(w: SimWorld, faction: Faction) {
    const cc = w.commandChain;
    cc.queued = cc.queued.filter(q => q.faction !== faction);
    cc.verbal = cc.verbal.filter(v => v.faction !== faction);
    cc.battalionRelays = cc.battalionRelays.filter(r => r.faction !== faction);
}
