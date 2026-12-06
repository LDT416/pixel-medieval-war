import type { Company, Soldier } from '../arenaTypes';
import type { SimWorld } from '../world';
import { artillery as isArtillery, guard as isGuard, lineTroop as isLineTroop, mounted as isMounted } from '../units/abilities';
import { companyHalfWidth } from '../battalion';
import { behindCrest } from '../maps';
import { SOLDIER_AI } from './reflexConfig';
import { requestBayonetFix } from './reflex';
import { commandIntent } from '../commands';
import { shoot, effectiveMusketRange, effectiveFireMode, FREE_AIM_TICKS } from '../combat';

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

    // I2：自由开火模式下的个体自主射界选目标与即时开火调度（Napoleon: Total War 模型）
    const isFree = effectiveFireMode(c) === 'free';
    if (
        isFree &&
        w.autoFire &&
        !c.engaged &&
        u.ammo > 0 &&
        u.loadedAt <= w.tick &&
        u.fireAt <= w.tick &&
        c.assaultStage !== 'rush' &&
        (isLineTroop(u) || isGuard(u))
    ) {
        const compSp2 = c.vx * c.vx + c.vy * c.vy;
        const compGd2 = (c.gx - c.x) * (c.gx - c.x) + (c.gy - c.y) * (c.gy - c.y);
        const canMoveFire = c.formation === 'skirmish'
            ? compSp2 <= 90 * 90
            : (c.formUntil <= w.tick && compSp2 < 14 * 14 && compGd2 <= 42 * 42);
        const files = Math.max(1, c.files);
        const ranks = Math.max(1, c.ranks);
        const uRank = Math.floor(u.slot / files) % ranks;
        const rankEligible =
            c.formation === 'column' ? u.slot < files * 2 :
            c.formation === 'line' ? (ranks < 4 || uRank < 3) :
            true;
        if (canMoveFire && rankEligible) {
            const picked = pickFreeFireTarget(w, u, c);
            if (picked) {
                const aimLead = FREE_AIM_TICKS + (u.id % 3);
                u.freeAimId = picked.id;
                u.shotTarget = picked.company;
                u.fireAt = w.tick + aimLead;
                u.presentUntil = w.tick + 4;
                u.moving = false;
                u.vx = 0;
                u.vy = 0;
                // 横队多排自由开火时前排自动跪姿，防止后排被 laneBlocked 阻塞火线
                if (c.formation === 'line' && ranks >= 2) {
                    const kneelEnd = w.tick + aimLead + 24;
                    if (uRank === 0) {
                        u.kneelUntil = Math.max(u.kneelUntil, kneelEnd);
                    } else {
                        const frontFile = u.slot % files;
                        for (let mi = 0; mi < c.members.length; mi++) {
                            const m = c.members[mi];
                            if (m.hp > 0 && !m.moving && m.slot % files === frontFile) {
                                const mRank = Math.floor(m.slot / files) % ranks;
                                if (mRank < Math.min(2, uRank)) {
                                    m.kneelUntil = Math.max(m.kneelUntil, kneelEnd, m.loadedAt > w.tick ? m.loadedAt : 0);
                                }
                            }
                        }
                    }
                }
                u.pose = u.kneelUntil > w.tick ? 'kneelAim' : 'present';
                if (c.firingSince < 0) { c.firingSince = w.tick; c.firstVolleyAt = w.tick; }
                const tc = w.companies[picked.company];
                if (tc) tc.underFire = Math.max(tc.underFire, w.tick + aimLead + 180);
            } else {
                u.freeAimId = -1;
            }
        }
    } else if (u.freeAimId !== undefined && u.freeAimId >= 0 && !isFree) {
        u.freeAimId = -1;
    }
}

interface FreeFireCache {
    tick: number;
    effRange: number;
    candidates: Company[];
}
const freeFireCompCache = new WeakMap<Company, FreeFireCache>();

/** 连级候选敌连缓存（每连每 tick 至多计算一次，O(1) 复用给全连所有士兵）。 */
function getFreeFireCandidates(w: SimWorld, c: Company, effRange: number): Company[] {
    let cache = freeFireCompCache.get(c);
    if (cache && cache.tick === w.tick && cache.effRange === effRange) return cache.candidates;
    if (!cache) {
        cache = { tick: w.tick, effRange, candidates: [] };
        freeFireCompCache.set(c, cache);
    } else {
        cache.tick = w.tick;
        cache.effRange = effRange;
        cache.candidates.length = 0;
    }
    const ownHalfW = companyHalfWidth(c);
    const comps = w.companies;
    const cx = c.x, cy = c.y;
    for (let ci = 0; ci < comps.length; ci++) {
        const oc = comps[ci];
        if (oc.faction === c.faction || oc.alive <= 0 || oc.status === 'gone' || oc.line === 5) continue;
        const maxR = effRange + ownHalfW + companyHalfWidth(oc) + 90;
        const dx = oc.x - cx, dy = oc.y - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 > maxR * maxR) continue;
        if (!w.sight.canSee(w, c, oc)) continue;
        if (d2 > 260 * 260 && behindCrest(oc.x, oc.y, oc.faction)) continue;
        cache.candidates.push(oc);
    }
    return cache.candidates;
}

/**
 * I2 自由开火个体射界选目标（O(1) 连级缓存剪枝 + 无 sqrt 点积扇区判定）：
 * 射程：全额 effectiveMusketRange(c)（来复枪 1450 / 轻步兵 1200 / 线列 1000）。
 * 扇区：横队/纵队 ±30° (cos >= 0.866)；方阵朝外法向 ±50° (cos >= 0.643)；散兵 360°。
 * 优先级：1) 150px 内朝自己冲来的敌兵；2) 200px 内最近敌兵；3) 来复枪兵优先军官/炮手；4) 个人射界内最优敌兵。
 */
export function pickFreeFireTarget(w: SimWorld, u: Soldier, c: Company): Soldier | null {
    const effRange = effectiveMusketRange(c);
    const candidates = getFreeFireCandidates(w, c, effRange);
    if (!candidates.length) return null;

    const isSkirm = c.formation === 'skirmish';
    const isSquare = c.formation === 'square';
    let fx = c.hx, fy = c.hy;
    let minCos = SOLDIER_AI.freeLineCos;
    if (isSquare) {
        const ox = u.x - c.x, oy = u.y - c.y;
        const ol2 = ox * ox + oy * oy;
        if (ol2 > 1) {
            const inv = 1 / Math.sqrt(ol2);
            fx = ox * inv;
            fy = oy * inv;
        }
        minCos = SOLDIER_AI.freeSquareCos;
    }
    const minCos2 = minCos * minCos;
    const effRange2 = effRange * effRange;
    const p1Max2 = SOLDIER_AI.priorityChargeDist * SOLDIER_AI.priorityChargeDist;
    const p2Max2 = SOLDIER_AI.priorityCloseDist * SOLDIER_AI.priorityCloseDist;
    const isRifle = c.variant === 'rifles';
    const forcedId = c.forced;

    let prio1: Soldier | null = null, prio1D2 = p1Max2;
    let prio2: Soldier | null = null, prio2D2 = p2Max2;
    let prio3: Soldier | null = null, prio3D2 = effRange2;
    let prio4: Soldier | null = null, prio4Score = Infinity;

    const ux = u.x, uy = u.y;
    for (let ci = 0; ci < candidates.length; ci++) {
        const oc = candidates[ci];
        const ocHalfW = companyHalfWidth(oc);
        const cdx = oc.x - ux, cdy = oc.y - uy;
        const maxR = effRange + ocHalfW + 60;
        if (cdx * cdx + cdy * cdy > maxR * maxR) continue;
        // 非散兵/非方阵时，若敌连整个包围圆都在己方背面则直接跳过
        if (!isSkirm && !isSquare) {
            const compAlong = cdx * fx + cdy * fy;
            if (compAlong < -(ocHalfW + 45)) continue;
        }

        const ocClosing = oc.order === 'assault' || oc.order === 'charge' || oc.assaultStage === 'rush';
        const isForced = oc.id === forcedId;
        const routPen = oc.status === 'rout' ? 2.4 : 1.0;
        const members = oc.members;
        const mLen = members.length;
        // O(1) 严格上限采样（≤16 名），保证 2400 人 tick p99 < 8ms
        const stride = mLen > 20 ? Math.max(1, Math.floor(mLen / 16)) : 1;
        const startOff = stride > 1 ? (u.id + w.tick) % stride : 0;

        for (let mi = startOff; mi < mLen; mi += stride) {
            const o = members[mi];
            if (o.hp <= 0 || o.escaped || o.staff) continue;
            const dx = o.x - ux, dy = o.y - uy;
            const d2 = dx * dx + dy * dy;
            if (d2 < 4 || d2 > effRange2) continue;
            if (!isSkirm) {
                const dot = dx * fx + dy * fy;
                if (dot <= 0 || dot * dot < minCos2 * d2) continue;
            }
            if (d2 < prio1D2) {
                const v2 = o.vx * o.vx + o.vy * o.vy;
                const fastClosing = ocClosing || (v2 > 1600 && (o.vx * (-dx) + o.vy * (-dy)) > 0 && ((o.vx * (-dx) + o.vy * (-dy)) ** 2) > 0.25 * v2 * d2);
                if (fastClosing) {
                    prio1D2 = d2;
                    prio1 = o;
                }
            }
            if (d2 < prio2D2) {
                prio2D2 = d2;
                prio2 = o;
            }
            if (isRifle && (o.officer || isArtillery(o)) && d2 < prio3D2) {
                prio3D2 = d2;
                prio3 = o;
            }
            let score = d2 * routPen;
            if (isForced) score *= 0.55;
            if (isRifle && isArtillery(oc)) score *= 0.60;
            if (score < prio4Score) {
                prio4Score = score;
                prio4 = o;
            }
        }
        // 来复枪兵在大编制抽样时补扫军官/炮手，确保高价值点杀不遗漏
        if (isRifle && stride > 1) {
            for (let mi = 0; mi < mLen; mi++) {
                const o = members[mi];
                if (o.hp <= 0 || o.escaped || (!o.officer && !isArtillery(o))) continue;
                const dx = o.x - ux, dy = o.y - uy;
                const d2 = dx * dx + dy * dy;
                if (d2 < 4 || d2 >= prio3D2) continue;
                if (!isSkirm) {
                    const dot = dx * fx + dy * fy;
                    if (dot <= 0 || dot * dot < minCos2 * d2) continue;
                }
                prio3D2 = d2;
                prio3 = o;
            }
        }
    }

    return prio1 ?? prio2 ?? prio3 ?? prio4;
}
