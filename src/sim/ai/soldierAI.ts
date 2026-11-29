import type { Company, Soldier } from '../arenaTypes';
import type { SimWorld } from '../world';
import { artillery as isArtillery, guard as isGuard, lineTroop as isLineTroop, mounted as isMounted } from '../units/abilities';
import { companyHalfWidth } from '../battalion';
import { RANGE } from '../scale';
import { SOLDIER_AI } from './reflexConfig';
import { requestBayonetFix } from './reflex';
import { commandIntent } from '../commands';
import { shoot } from '../combat';

/** 计算士兵 u 在连队 c 中的理想槽位坐标（近似局部坐标系，不分配新数组）。 */
export function isWithinCompanyFootprint(c: Company, ex: number, ey: number): boolean {
    const hw = companyHalfWidth(c) + SOLDIER_AI.intruderPad;
    const depth = Math.max(24, c.ranks * 16) + SOLDIER_AI.intruderPad;
    const dx = ex - c.x, dy = ey - c.y;
    const lat = -dx * c.hy + dy * c.hx;
    const dep = -(dx * c.hx + dy * c.hy);
    if (c.formation === 'square') {
        const half = Math.max(hw, Math.ceil(c.capacity / 4) * 13 * 0.5) + SOLDIER_AI.intruderPad;
        return Math.abs(dx) <= half && Math.abs(dy) <= half;
    }
    return Math.abs(lat) <= hw && dep >= -SOLDIER_AI.intruderPad && dep <= depth;
}

/**
 * 清理并维护连队级 I1 混入敌兵处理指派表（最多每名混入敌兵 3 名处理者，且处理者离槽位 <= 40px）。
 * 仅用 w.hash 查询连队局部范围，O(局部敌兵数) 零 O(N²)。
 */
export function updateCompanyIntruders(w: SimWorld, c: Company) {
    if (c.alive <= 0 || c.status === 'rout' || c.status === 'gone' || c.line === 5 || isArtillery(c) || isMounted(c)) {
        if (c.intruderHandlers) c.intruderHandlers.clear();
        return;
    }
    if (c.engaged) {
        // 已整体陷入白刃交战时由常规白刃逻辑接管
        if (c.intruderHandlers?.size) {
            c.intruderHandlers.clear();
            for (const u of c.members) if (u.intruderFoe !== undefined && u.intruderFoe >= 0) u.intruderFoe = -1;
        }
        return;
    }

    const radius = Math.max(companyHalfWidth(c), c.ranks * 16) + SOLDIER_AI.intruderPad + 16;
    // 快速距离剪枝：若 320px 内无敌连且无近战受击记录，无需扫空间哈希
    let nearEnemy = false;
    const quickR = radius + 160;
    const quickR2 = quickR * quickR;
    for (const o of w.companies) {
        if (o.faction === c.faction || o.alive <= 0 || o.status === 'gone' || o.line === 5) continue;
        const dx = o.x - c.x, dy = o.y - c.y;
        if (dx * dx + dy * dy <= quickR2) { nearEnemy = true; break; }
    }
    if (!nearEnemy && !c.intruderHandlers?.size) return;

    const intruders: Soldier[] = [];
    const byEnemyComp = new Map<number, Soldier[]>();
    w.hash.visit(c.x, c.y, radius, o => {
        if (o.faction === c.faction || o.hp <= 0 || o.escaped || o.staff) return;
        if (c.contactId >= 0 && o.company === c.contactId && w.tick - c.contactAt <= 45) return;
        const oc = w.companies[o.company];
        if (!oc || oc.status === 'gone') return;
        if (isWithinCompanyFootprint(c, o.x, o.y)) {
            let arr = byEnemyComp.get(o.company);
            if (!arr) { arr = []; byEnemyComp.set(o.company, arr); }
            arr.push(o);
        }
    });
    // I1 仅针对零星混入敌兵（单敌连混入 <= 5 人且非大队成建制冲锋），成建制接敌交由常规白刃与 K6/K7 处理
    for (const [ocId, arr] of byEnemyComp) {
        const oc = w.companies[ocId];
        const massCharge = oc && oc.alive >= 10 && (oc.order === 'assault' || oc.order === 'charge' || arr.length > 5);
        if (massCharge) continue;
        for (const o of arr) intruders.push(o);
    }

    // I3：把 30 帧内刺中过本连士兵的近距敌兵也纳入处理列表（遵循 3 人上限）
    for (const u of c.members) {
        if (u.hp <= 0 || u.meleeHitAt === undefined || w.tick - u.meleeHitAt > 30 || u.meleeHitBy === undefined || u.meleeHitBy < 0) continue;
        const att = w.units[u.meleeHitBy];
        if (att && att.hp > 0 && !att.escaped && Math.hypot(att.x - u.x, att.y - u.y) <= 45 && !intruders.includes(att)) {
            intruders.push(att);
        }
    }

    if (!intruders.length) {
        if (c.intruderHandlers?.size) {
            c.intruderHandlers.clear();
            for (const u of c.members) {
                if (u.intruderFoe !== undefined && u.intruderFoe >= 0) {
                    if (u.foe === u.intruderFoe) u.foe = -1;
                    u.intruderFoe = -1;
                }
            }
        }
        return;
    }

    // K8：敌兵混入触发上刺刀
    requestBayonetFix(w, c);

    if (!c.intruderHandlers) c.intruderHandlers = new Map();
    const activeEnemyIds = new Set(intruders.map(e => e.id));
    for (const eid of [...c.intruderHandlers.keys()]) {
        if (!activeEnemyIds.has(eid)) c.intruderHandlers.delete(eid);
    }

    // 记录已被分配处理某混入敌兵的己方士兵，避免同一人被重复分配
    const busy = new Set<number>();
    for (const [eid, handlers] of c.intruderHandlers) {
        const e = w.units[eid];
        const kept: number[] = [];
        for (const sid of handlers) {
            const s = w.units[sid];
            if (!s || s.hp <= 0 || s.company !== c.id || !e || e.hp <= 0) continue;
            if (Math.hypot(e.x - s.x, e.y - s.y) > SOLDIER_AI.maxSlotLeaveDist + 36) continue;
            kept.push(sid);
            busy.add(sid);
        }
        c.intruderHandlers.set(eid, kept);
    }

    // 为每名混入敌兵选出最近的最多 3 名本连士兵处理
    for (const e of intruders) {
        let handlers = c.intruderHandlers.get(e.id);
        if (!handlers) { handlers = []; c.intruderHandlers.set(e.id, handlers); }
        const maxNeeded = SOLDIER_AI.maxHandlersPerIntruder;
        while (handlers.length < maxNeeded) {
            let best: Soldier | null = null, bestD2 = (SOLDIER_AI.maxSlotLeaveDist + 28) ** 2;
            for (const u of c.members) {
                if (u.hp <= 0 || u.escaped || busy.has(u.id)) continue;
                const d2 = (u.x - e.x) ** 2 + (u.y - e.y) ** 2;
                if (d2 < bestD2) { bestD2 = d2; best = u; }
            }
            if (!best) break;
            handlers.push(best.id);
            busy.add(best.id);
        }
    }

    // 同步到各士兵字段：未在指派表里的立刻清掉 intruderFoe 归位
    const assignedMap = new Map<number, number>();
    for (const [eid, handlers] of c.intruderHandlers) {
        for (const sid of handlers) assignedMap.set(sid, eid);
    }
    for (const u of c.members) {
        const eid = assignedMap.get(u.id) ?? -1;
        if (eid >= 0) {
            u.intruderFoe = eid;
        } else if (u.intruderFoe !== undefined && u.intruderFoe >= 0) {
            if (u.foe === u.intruderFoe) u.foe = -1;
            u.intruderFoe = -1;
        }
    }
}

/**
 * 个体决策主入口：按 (w.tick + u.id) % 6 分帧轮询，只用 w.hash 查询。
 * 覆盖 I1（敌兵混入：火线畅通开枪否则近战）、I2（自由开火个体选目标）、I4（躲炮跪姿）。
 */
export function stepSoldierAI(w: SimWorld, u: Soldier, c: Company, slotX: number, slotY: number) {
    if (c.status === 'rout' || c.status === 'gone' || c.line === 5 || isArtillery(u) || isMounted(u)) return;

    // I4：躲炮跪姿由 K5 在连级一次性设定 u.kneelUntil = c.artilleryDuckUntil；此处仅同步掉队新归位成员
    if (c.artilleryDuckUntil > w.tick && !c.engaged && (isLineTroop(u) || isGuard(u)) && u.kneelUntil < c.artilleryDuckUntil) {
        u.kneelUntil = c.artilleryDuckUntil;
    }

    // 分 6 帧轮询
    if ((w.tick + u.id) % SOLDIER_AI.pollMod !== 0) return;

    // I1：处理混入敌兵（最多 3 人，离槽位 <= 40px；已装填且火线无己方则开枪，否则近战刺杀）
    if (u.intruderFoe !== undefined && u.intruderFoe >= 0) {
        const foe = w.units[u.intruderFoe];
        if (!foe || foe.hp <= 0 || foe.escaped) {
            if (u.foe === u.intruderFoe) u.foe = -1;
            u.intruderFoe = -1;
        } else {
            const dFoe = Math.hypot(foe.x - u.x, foe.y - u.y);
            const canShoot =
                u.ammo > 0 &&
                u.loadedAt <= w.tick &&
                dFoe >= 3 &&
                dFoe <= 65 &&
                w.autoFire &&
                commandIntent(c)?.fireMode !== 'holdFire' &&
                !w.ballistics.laneBlocked(w, u, foe.x, foe.y, u.kneelUntil > w.tick ? 0.72 : 1, 0.5);
            if (canShoot) {
                u.moving = false; u.vx = 0; u.vy = 0;
                u.shotTarget = foe.company;
                u.freeAimId = foe.id;
                shoot(w, u, c);
                u.freeAimId = -1;
                return;
            }
            // 否则上前刺杀（在 meleeStep 里受离槽 <= 40px 约束）
            if (Math.hypot(foe.x - slotX, foe.y - slotY) <= SOLDIER_AI.maxSlotLeaveDist + 18) {
                u.foe = foe.id;
            }
            return;
        }
    }

    // I2：自由开火模式下的个体选目标（仅在装填好且未移动/准备开火时查询 w.hash）
    if (
        c.fireMode === 'free' &&
        !c.engaged &&
        u.ammo > 0 &&
        u.loadedAt <= w.tick &&
        w.autoFire &&
        commandIntent(c)?.fireMode !== 'holdFire' &&
        (isLineTroop(u) || isGuard(u))
    ) {
        const picked = pickFreeFireTarget(w, u, c);
        if (picked) {
            u.freeAimId = picked.id;
            u.shotTarget = picked.company;
        } else {
            u.freeAimId = -1;
        }
    } else if (u.freeAimId !== undefined && u.freeAimId >= 0 && c.fireMode !== 'free') {
        u.freeAimId = -1;
    }
}

/**
 * I2 自由开火个体选目标（只用 w.hash）：
 * 扇区：横队 ±35°；方阵所在面朝外 ±60°；散兵 360°。
 * 优先级：1) 150px 内朝自己冲来的敌兵；2) 200px 内最近敌兵；3) 来复枪兵优先军官/炮手；4) 连目标。
 */
export function pickFreeFireTarget(w: SimWorld, u: Soldier, c: Company): Soldier | null {
    const isSkirm = c.formation === 'skirmish';
    const isSquare = c.formation === 'square';
    let fx = c.hx, fy = c.hy;
    let minCos = SOLDIER_AI.freeLineCos;
    if (isSquare) {
        const ox = u.x - c.x, oy = u.y - c.y, ol = Math.hypot(ox, oy);
        if (ol > 1) { fx = ox / ol; fy = oy / ol; }
        minCos = SOLDIER_AI.freeSquareCos;
    }

    const inSector = (o: Soldier, dx: number, dy: number, d: number) => {
        if (isSkirm) return true;
        return (dx * fx + dy * fy) / Math.max(1, d) >= minCos;
    };

    // 快速剪枝：若本连周围 360px 内无任何敌连且非来复枪兵，200px 局部哈希必为空，直接 O(1) 返回
    if (c.variant !== 'rifles') {
        let anyClose = false;
        for (const oc of w.companies) {
            if (oc.faction === c.faction || oc.alive <= 0 || oc.status === 'gone' || oc.line === 5) continue;
            const dx = oc.x - c.x, dy = oc.y - c.y;
            if (dx * dx + dy * dy <= 360 * 360) { anyClose = true; break; }
        }
        if (!anyClose) return null;
    }

    let prio1: Soldier | null = null, prio1D: number = SOLDIER_AI.priorityChargeDist;
    let prio2: Soldier | null = null, prio2D: number = SOLDIER_AI.priorityCloseDist;
    let prio3: Soldier | null = null, prio3D: number = c.variant === 'rifles' ? RANGE.effective * 1.4 : RANGE.effective;

    // 第一步：200px 局部空间哈希查询（快速覆盖优先级 1 和 2，极低成本）
    w.hash.visit(u.x, u.y, SOLDIER_AI.priorityCloseDist, o => {
        if (o.faction === u.faction || o.hp <= 0 || o.escaped || o.staff) return;
        const dx = o.x - u.x, dy = o.y - u.y;
        const d = Math.hypot(dx, dy);
        if (d > SOLDIER_AI.priorityCloseDist || d < 2) return;
        if (!inSector(o, dx, dy, d)) return;
        const oc = w.companies[o.company];
        if (!oc || oc.status === 'gone' || !w.sight.canSee(w, c, oc)) return;
        const closing =
            oc.order === 'assault' || oc.order === 'charge' || oc.assaultStage === 'rush' ||
            (Math.hypot(o.vx, o.vy) > 40 && (o.vx * (-dx) + o.vy * (-dy)) / (Math.hypot(o.vx, o.vy) * d) > 0.5);
        if (closing && d < prio1D) {
            prio1D = d; prio1 = o;
        }
        if (d < prio2D) {
            prio2D = d; prio2 = o;
        }
    });

    if (prio1) return prio1;
    if (prio2) return prio2;

    // 优先级 3：来复枪兵优先瞄准可见射程内的敌军官或炮手
    if (c.variant === 'rifles') {
        for (const oc of w.companies) {
            if (oc.faction === c.faction || oc.alive <= 0 || oc.status === 'gone' || oc.line === 5) continue;
            const dComp = Math.hypot(oc.x - u.x, oc.y - u.y);
            if (dComp > prio3D || !w.sight.canSee(w, c, oc)) continue;
            for (const o of oc.members) {
                if (o.hp <= 0 || (!o.officer && !isArtillery(o))) continue;
                const dx = o.x - u.x, dy = o.y - u.y, d = Math.hypot(dx, dy);
                if (d < prio3D && inSector(o, dx, dy, d)) { prio3D = d; prio3 = o; }
            }
        }
        if (prio3) return prio3;
    }

    // 优先级 4：回退连目标（由 combat.ts:pickAim 处理）
    return null;
}
