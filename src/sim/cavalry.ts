import {applyIntent} from './commands';
import {artillery as isArtillery, guard as isGuard, lineTroop as isLineTroop, mounted as isMounted} from './units/abilities';
import type {CavalryTask, Company, Faction, Formation, Soldier} from './arenaTypes';
import type {SimWorld} from './world';
import {WIDTH, HEIGHT, inRect, inWoods, layout} from './maps';
import {PACE} from './scale';
import {dist, shake, damage} from './combat';
import {activeCompanies} from './battalion';
import {setFormation} from './strategy';

/**
 * 计算菱形队形每行的骑兵人数：1, 3, 5, 7, ..., 7, 5, 3, 1。
 * 22 人精确为 [1, 3, 5, 7, 5, 1]，连长位于最前方尖端（slot 0）。
 */
export function diamondRowCounts(n: number): number[] {
    if (n <= 0) return [];
    if (n === 1) return [1];
    if (n <= 4) return [1, n - 1];
    // 构建递增前半段与递减后半段，保证首行永远为 1
    let maxW = 3;
    while (maxW * maxW < n * 2 - 1) maxW += 2;
    // 先构建完整对称菱形 [1, 3, ..., maxW, maxW-2, ..., 1]
    const rows: number[] = [];
    for (let w = 1; w <= maxW; w += 2) rows.push(w);
    for (let w = maxW - 2; w >= 1; w -= 2) rows.push(w);
    let sum = rows.reduce((a, b) => a + b, 0);
    // 若超出 n，先从后半段倒数第二行往中间缩减，尽量保留前后尖端 1
    while (sum > n) {
        let reduced = false;
        for (let i = rows.length - 2; i >= 1 && sum > n; i--) {
            if (rows[i] > 1) {
                const take = Math.min(rows[i] - 1, sum - n);
                rows[i] -= take;
                sum -= take;
                reduced = true;
            }
        }
        if (!reduced) {
            // 去掉多余尾部行
            const last = rows.pop()!;
            sum -= last;
            if (sum < n) {
                rows.push(n - sum);
                sum = n;
            }
        }
    }
    return rows.filter(r => r > 0);
}

/** 返回菱形队形中第 i 个骑兵相对连中心的 (横向, 纵深) 偏移：横向 22px，纵深 26px。 */
export function diamondSlotOffset(n: number, i: number): [number, number] {
    const rows = diamondRowCounts(Math.max(1, n));
    let rem = i;
    for (let r = 0; r < rows.length; r++) {
        const cnt = rows[r];
        if (rem < cnt) {
            const lat = (rem - (cnt - 1) * 0.5) * 22;
            const dep = r * 26;
            return [lat, dep];
        }
        rem -= cnt;
    }
    return [0, rows.length * 26];
}

/** 骑兵变体速度倍率：胸甲 ×0.95、骠骑 ×1.08、枪骑 ×1.0。 */
export function cavalrySpeedMult(c: Company): number {
    if (c.variant === 'hussar') return 1.08;
    if (c.variant === 'lancer') return 1.0;
    return 0.95; // 胸甲骑兵（默认无变体）
}

/** 骑兵变体与队形冲击伤害倍率：胸甲 ×1.3、骠骑 ×0.85、枪骑 ×1.0（对骑兵 ×0.9）；双排横队（line）享标准 1.0× 宽正面冲击，手动选择楔形阵（wedge）对步兵线列享 1.12× 锥尖突破加成。 */
export function cavalryImpactMult(c: Company, targetIsMounted: boolean, targetFormation?: Formation): number {
    let mult = 1.3; // 胸甲骑兵
    if (c.variant === 'hussar') mult = 0.85;
    else if (c.variant === 'lancer') mult = targetIsMounted ? 0.9 : 1.0;
    if (c.formation === 'wedge' && !targetIsMounted && (!targetFormation || targetFormation === 'line')) {
        mult *= 1.12;
    }
    return mult;
}

/** 冲锋撞击方向倍率：正面 ×1.0，侧面(60°~120°) ×1.8，后背(>120°) ×2.5。 */
export function impactDirectionMult(attacker: {x: number; y: number}, target: {x: number; y: number; hx: number; hy: number}): {mult: number; arc: 'front'|'flank'|'rear'} {
    const dx = attacker.x - target.x, dy = attacker.y - target.y;
    const d = Math.hypot(dx, dy);
    if (d < 1) return {mult: 1.0, arc: 'front'};
    const dot = (dx * target.hx + dy * target.hy) / d;
    if (dot >= 0.5) return {mult: 1.0, arc: 'front'};
    if (dot <= -0.5) return {mult: 2.5, arc: 'rear'};
    return {mult: 1.8, arc: 'flank'};
}

/** 动态计算己方战线后方 600～900px 的重整集结点（C3）。 */
export function computeRallyPoint(w: SimWorld, c: Company): {x: number; y: number} {
    const face = c.faction ? -1 : 1;
    let sumX = 0, sumY = 0, cnt = 0;
    for (const o of w.companies) {
        if (o.faction === c.faction && (o.line === 0 || o.line === 1) && o.alive > 0 && o.status !== 'rout' && o.status !== 'gone') {
            sumX += o.x; sumY += o.y; cnt++;
        }
    }
    const baseX = cnt ? sumX / cnt : c.x;
    const baseY = cnt ? sumY / cnt : c.y;
    const backDist = 660 + (c.id % 4) * 70; // 660 ~ 870px，位于 600~900px 内
    const wingSign = c.y < baseY ? -1 : 1;
    const rx = Math.max(160, Math.min(WIDTH - 160, baseX - face * backDist));
    const ry = Math.max(200, Math.min(HEIGHT - 200, baseY + wingSign * (320 + (c.id % 3) * 140)));
    return {x: rx, y: ry};
}

/** 启动骑兵脱离进入 rally 重整阶段（B5 + C3）。 */
export function enterCavalryRally(w: SimWorld, c: Company, countAsCharge = true) {
    if (countAsCharge) {
        c.chargeCount++;
        if (c.chargeCount >= 3) {
            c.restUntil = w.tick + 1800; // B5：连续冲锋 3 次后必须休息 >= 1800 tick
            c.chargeCount = 0;
        }
    }
    const pt = computeRallyPoint(w, c);
    applyIntent(c, {homeX: pt.x, homeY: pt.y});
    c.chargePhase = 'rally';
    c.cavTask = 'none';
    c.rallyStartAt = w.tick;
    applyIntent(c, {order: 'rally', forced: -1});
    c.chargeOpponent = -1;
    c.contactId = -1;
    c.engaged = false;
    c.lastMelee = -9999;
    c.flankWaypoint = null;
    c.threatenTarget = -1;
    for (const u of c.members) u.foe = -1;
    const playerControlled = w.controller[c.faction] === 'player';
    if (c.formation !== 'line' && !(playerControlled && (c.formation === 'wedge' || c.formation === 'diamond'))) {
        setFormation(w, c, 'line');
    }
}

/**
 * 骑兵高速冲锋物理撞飞与阵型破坏：
 * - 非方阵步兵被战马正面撞击时会沿冲锋方向+侧向被抛飞滞空（联动 3D knocked/down/getup 动画），并打断瞄准与队列整齐度；
 * - 已成型的刺刀方阵（square）稳如磐石，免疫撞飞。
 */
export function applyHorseTrample(w: SimWorld, horse: Soldier, c: Company) {
    if (c.line === 5 || !isMounted(horse)) return;
    const speed = Math.max(c.cavSpeed, Math.hypot(horse.vx, horse.vy));
    if (speed < 115) return;
    if (c.order !== 'charge' && c.chargePhase !== 'impact' && c.chargePhase !== 'gallop' && c.chargePhase !== 'charge') return;

    const spRatio = Math.min(1.25, Math.max(0.65, speed / 215));
    const massMult = c.variant === 'hussar' ? 0.95 : c.variant === 'lancer' ? 1.12 : 1.28;
    const vLen = Math.hypot(horse.vx, horse.vy);
    const fx = vLen > 12 ? horse.vx / vLen : c.hx;
    const fy = vLen > 12 ? horse.vy / vLen : c.hy;

    for (const o of w.hash.factionNear(horse.x, horse.y, 26, 1 - horse.faction)) {
        if (o.hp <= 0 || o.escaped || isArtillery(o) || o.scaleTier === 'titan' || o.scaleTier === 'monster') continue;
        if ((o.air ?? 0) > 0.01 || (o.downUntil !== undefined && o.downUntil > w.tick - 12)) continue;
        const oc = w.companies[o.company];
        if (!oc || oc.status === 'gone') continue;
        // 已成型的步兵方阵免疫撞飞
        if (oc.formation === 'square' && oc.formUntil <= w.tick && oc.status !== 'rout') continue;

        const ox = o.x - horse.x, oy = o.y - horse.y;
        const od = Math.max(1, Math.hypot(ox, oy));
        // 冲锋前冲方向 + 侧向分开（像保龄球一样把步兵线劈开缺口）
        let dx = fx * 0.72 + (ox / od) * 0.58;
        let dy = fy * 0.72 + (oy / od) * 0.58;
        const dl = Math.max(0.01, Math.hypot(dx, dy));
        dx /= dl; dy /= dl;

        const targetRes = isMounted(o) ? 0.42 : 1.0;
        const launchSp = (260 + w.rng.next() * 155) * massMult * spRatio * targetRes;
        o.air = Math.max(o.air ?? 0, 0.08);
        o.airVz = (0.25 + w.rng.next() * 0.18) * massMult * spRatio * targetRes;
        o.knockVx = dx * launchSp;
        o.knockVy = dy * launchSp;
        o.knockSpin = (dx >= 0 ? 1 : -1) * (0.30 + w.rng.next() * 0.20);
        o.knockBounce = 0;
        o.knockStartedAt = w.tick;
        o.downUntil = w.tick + Math.round((36 + w.rng.int(0, 26)) * targetRes);
        o.fireAt = -1;
        o.foe = -1;

        const trampleDmg = Math.round((48 + w.rng.next() * 44) * massMult * spRatio * (isMounted(o) ? 0.55 : 1.0));
        damage(w, o, trampleDmg, dx, dy, false, c, true);
        if (o.hp <= 0) {
            o.vx = o.knockVx;
            o.vy = o.knockVy;
        }

        // 破坏敌军阵型：延长队列散乱时间并打断整营齐射对齐
        if (oc.alive > 0) {
            oc.formUntil = Math.max(oc.formUntil, w.tick + 75);
            if (oc.battalion >= 0) {
                const ob = w.battalions[oc.battalion];
                if (ob) ob.aligned = false;
            }
            shake(oc, 1.05 * massMult);
        }
    }

    // 骑兵高速冲入炮阵时，战马直接撞飞并踩踏独立炮兵实体（火炮车架本身仍稳立原地）
    for (let i = 0; i < w.artillery.crew.length; i++) {
        const m = w.artillery.crew[i];
        if (!m.alive || m.escaped || m.faction === horse.faction || m.air > 0.01) continue;
        const ox = m.x - horse.x, oy = m.y - horse.y;
        const od2 = ox * ox + oy * oy;
        if (od2 > 28 * 28) continue;
        const od = Math.max(1, Math.sqrt(od2));
        let dx = fx * 0.72 + (ox / od) * 0.58;
        let dy = fy * 0.72 + (oy / od) * 0.58;
        const dl = Math.max(0.01, Math.hypot(dx, dy));
        dx /= dl; dy /= dl;
        const launchSp = (220 + w.rng.next() * 140) * massMult * spRatio;
        m.air = 0.08;
        m.airVz = (0.24 + w.rng.next() * 0.16) * massMult * spRatio;
        m.knockVx = dx * launchSp;
        m.knockVy = dy * launchSp;
        const trampleDmg = Math.round((46 + w.rng.next() * 42) * massMult * spRatio);
        w.artillery.damageCrewman(w, m, trampleDmg, dx, dy, false, c, true);
    }
}

/** 骑兵状态机推进：负责阶段转换、B1 平滑加速、B4 绕行方阵、C1 追击、C2 脱离与 C3 重整。 */
export function stepCavalryCompany(w: SimWorld, c: Company, t: Company | undefined, d: number): {gx: number; gy: number; speed: number} | null {
    if (!isMounted(c) || c.line === 5) return null;
    const mult = cavalrySpeedMult(c);
    const resting = w.tick < c.restUntil;

    const smoothToward = (want: number) => {
        const cap = resting ? PACE.horseWalk * mult : want;
        const maxDelta = 30; // 每 6 tick 最多变化 30 px/s，保证连续平滑加速不跳变
        if (c.cavSpeed < cap) c.cavSpeed = Math.min(cap, c.cavSpeed + maxDelta);
        else if (c.cavSpeed > cap) c.cavSpeed = Math.max(cap, c.cavSpeed - maxDelta);
        return c.cavSpeed;
    };

    // 1. 重整阶段（C3）：回集结点、恢复士气 ≥ 55 后在 300~450 tick 内恢复可用（尊重玩家手动选择的阵型）
    const playerControlled = w.controller[c.faction] === 'player';
    if (c.chargePhase === 'rally' || c.order === 'rally') {
        c.chargePhase = 'rally';
        applyIntent(c, {order: 'rally'});
        const rd = Math.hypot(c.homeX - c.x, c.homeY - c.y);
        if (!playerControlled && c.formation !== 'line') setFormation(w, c, 'line');
        if (rd < 90) {
            // 在集结点快速整队恢复士气
            c.morale = Math.min(c.base, c.morale + 1.1);
            c.cavSpeed = smoothToward(0);
            const elapsed = w.tick - c.rallyStartAt;
            if (c.morale >= 55 && c.formUntil <= w.tick && elapsed >= 340) {
                c.chargePhase = 'idle';
                applyIntent(c, {order: 'hold'});
                c.cavTask = 'none';
            }
            return {gx: c.homeX, gy: c.homeY, speed: c.cavSpeed};
        }
        // 即使还在路上，最多 420 tick 后如果已远离敌人且士气达标也能完成重整
        if (w.tick - c.rallyStartAt >= 360 && c.morale >= 55 && c.formUntil <= w.tick) {
            applyIntent(c, {homeX: c.x, homeY: c.y});
            c.chargePhase = 'idle';
            applyIntent(c, {order: 'hold'});
            c.cavTask = 'none';
            return {gx: c.x, gy: c.y, speed: smoothToward(0)};
        }
        return {gx: c.homeX, gy: c.homeY, speed: smoothToward(PACE.horseTrot * mult)};
    }

    // 2. 威慑任务（D4）：推进到敌步兵营前 500px 迫其结方阵，不撞上去，停留 200~400 tick 后撤
    if (c.cavTask === 'threaten' && c.order === 'hold') {
        const tgt = c.threatenTarget >= 0 ? w.companies[c.threatenTarget] : undefined;
        if (!tgt || tgt.alive <= 0 || tgt.status === 'gone' || tgt.status === 'rout') {
            c.cavTask = 'none'; c.threatenTarget = -1;
            return {gx: c.x, gy: c.y, speed: smoothToward(PACE.horseWalk * mult)};
        }
        const td = dist(c, tgt);
        if (c.formation !== 'line' && !(playerControlled && (c.formation === 'wedge' || c.formation === 'diamond'))) {
            setFormation(w, c, 'line');
        }
        if (td > 540) {
            // 前出到 480px 处威慑
            const gx = tgt.x + (c.x - tgt.x) / Math.max(1, td) * 460;
            const gy = tgt.y + (c.y - tgt.y) / Math.max(1, td) * 460;
            return {gx, gy, speed: smoothToward(PACE.horseTrot * mult)};
        }
        // 已抵达 460~540px 威慑区，沿切线慢步盘旋保持威胁但不撞上去
        if (c.threatenUntil <= 0) c.threatenUntil = w.tick + 240 + (c.id % 5) * 35; // 240~380 tick
        if (w.tick >= c.threatenUntil) {
            c.cavTask = 'none'; c.threatenTarget = -1; c.threatenUntil = 0;
            c.assaultReady = w.tick + 1200;
            enterCavalryRally(w, c, false);
            return {gx: c.homeX, gy: c.homeY, speed: smoothToward(PACE.horseTrot * mult)};
        }
        const nx = (c.x - tgt.x) / Math.max(1, td), ny = (c.y - tgt.y) / Math.max(1, td);
        const dir = (c.id % 2 ? 1 : -1);
        const gx = Math.max(120, Math.min(WIDTH - 120, tgt.x + nx * 470 - ny * 110 * dir));
        const gy = Math.max(120, Math.min(HEIGHT - 120, tgt.y + ny * 470 + nx * 110 * dir));
        return {gx, gy, speed: smoothToward(PACE.horseWalk * 1.15 * mult)};
    }

    // 3. 追击阶段（C1 / R6-01 D3）：目标溃散后追击至多 2000px、入林或 360 tick 即返回重整
    if (c.chargePhase === 'pursue') {
        const maxDist = 2000;
        const traveled = Math.hypot(c.x - c.pursueStartX, c.y - c.pursueStartY);
        const elapsed = w.tick - c.pursueStartTick;
        if (!t || t.alive <= 0 || t.status === 'gone' || inWoods(t.x, t.y, 15) || traveled >= maxDist || elapsed >= 360) {
            enterCavalryRally(w, c, true);
            return {gx: c.homeX, gy: c.homeY, speed: smoothToward(PACE.horseTrot * mult)};
        }
        return {gx: t.x, gy: t.y, speed: smoothToward(200 * mult)};
    }

    // 4. 冲锋状态机（form -> walk -> trot -> gallop -> charge -> impact）
    if (c.order === 'charge' && t && t.alive > 0 && t.status !== 'gone') {
        if (resting) {
            applyIntent(c, {order: 'hold'}); c.chargePhase = 'idle'; c.cavTask = 'none';
            return {gx: c.homeX, gy: c.homeY, speed: smoothToward(PACE.horseWalk * mult)};
        }
        // A2：拿破仑骑兵默认以双排线列横队（en bataille -> line）冲锋，仅保留玩家手动选择的楔形/菱形突击阵
        if (c.formation !== 'line' && !(playerControlled && (c.formation === 'wedge' || c.formation === 'diamond'))) {
            setFormation(w, c, 'line');
            c.chargePhase = 'form';
        }
        if (c.chargePhase === 'form') {
            if (c.formUntil > w.tick) {
                return {gx: c.x, gy: c.y, speed: smoothToward(0)};
            }
            c.chargePhase = d > 1200 ? 'walk' : d > 500 ? 'trot' : 'gallop';
        }

        // 若有侧翼迂回航路点（D2），先绕到侧翼点再折向目标冲锋
        if (c.flankWaypoint) {
            const wd = Math.hypot(c.flankWaypoint.x - c.x, c.flankWaypoint.y - c.y);
            if (wd < 180 || d < 520) {
                c.flankWaypoint = null;
            } else {
                c.chargePhase = wd > 1200 ? 'walk' : 'trot';
                return {gx: c.flankWaypoint.x, gy: c.flankWaypoint.y, speed: smoothToward((c.chargePhase === 'walk' ? PACE.horseWalk : PACE.horseTrot) * mult)};
            }
        }

        // 已经进入接触/冲击阶段
        const isSquare = t.formation === 'square' && t.formUntil <= w.tick && t.status !== 'rout';
        const contact = 75 + (isSquare ? 45 : 0);

        if (c.chargePhase === 'impact') {
            // 目标溃散 → 进入追击 C1
            if (t.status === 'rout') {
                c.chargePhase = 'pursue';
                c.pursueStartX = c.x; c.pursueStartY = c.y; c.pursueStartTick = w.tick;
                return {gx: t.x, gy: t.y, speed: smoothToward(200 * mult)};
            }
            // B4：撞方阵则在方阵前 60px 绕行 72 tick 承受射击后脱离
            if (isSquare) {
                if (w.tick - c.chargeAt >= 72) {
                    enterCavalryRally(w, c, true);
                    return {gx: c.homeX, gy: c.homeY, speed: smoothToward(PACE.horseTrot * mult)};
                }
                const nx = (c.x - t.x) / Math.max(1, d), ny = (c.y - t.y) / Math.max(1, d);
                const gx = t.x + nx * 85 - ny * 75, gy = t.y + ny * 85 + nx * 75;
                return {gx, gy, speed: smoothToward(PACE.horseTrot * mult)};
            }
            // C2：混战 >= 200 tick 仍未分胜负则脱离
            if (w.tick - c.chargeAt >= 200) {
                enterCavalryRally(w, c, true);
                return {gx: c.homeX, gy: c.homeY, speed: smoothToward(PACE.horseTrot * mult)};
            }
            // 保持骑兵贴身接敌窗口活跃；冲锋破阵前 30 tick 保持动量凿穿前排而非提前刹车
            if (d <= 120) {
                c.contactId = t.id; c.contactAt = w.tick;
                t.contactId = c.id; t.contactAt = w.tick;
            }
            const plowThrough = !isSquare && (w.tick - c.chargeAt <= 30);
            const pushX = plowThrough ? t.x + c.hx * 36 : t.x - (t.x - c.x) / Math.max(1, d) * 24;
            const pushY = plowThrough ? t.y + c.hy * 36 : t.y - (t.y - c.y) / Math.max(1, d) * 24;
            return {gx: pushX, gy: pushY, speed: smoothToward((plowThrough ? 195 : PACE.horseTrot) * mult)};
        }

        // 根据距离转换加速阶段：walk(>1200) -> trot(<=1200) -> gallop(<=500) -> charge(<=200)
        const prevPhase = c.chargePhase;
        if (d <= contact) {
            c.chargePhase = 'impact';
            c.impactSpeed = Math.max(c.cavSpeed, 100);
            c.chargeOpponent = t.id;
            c.contactId = t.id;
            c.contactAt = w.tick;
            t.contactId = c.id;
            t.contactAt = w.tick;
            c.chargeAt = w.tick;
            // B2 + B3：接触瞬间结算动量与方向士气冲击，并对非方阵目标触发撞飞破阵冲击波
            const speedFactor = (c.impactSpeed / 235) * (c.impactSpeed < 140 ? 0.5 : 1.0);
            const dirInfo = impactDirectionMult(c, t);
            const squareDamp = isSquare ? 0.12 : 1.0;
            const moraleHit = 18 * speedFactor * dirInfo.mult * squareDamp * cavalryImpactMult(c, isMounted(t), t.formation);
            shake(t, moraleHit);
            if (!isSquare && !isArtillery(t) && c.impactSpeed >= 130) {
                t.formUntil = Math.max(t.formUntil, w.tick + 95);
                if (t.battalion >= 0 && w.battalions[t.battalion]) w.battalions[t.battalion].aligned = false;
                const fx = c.hx, fy = c.hy;
                const massMult = c.variant === 'hussar' ? 0.95 : c.variant === 'lancer' ? 1.12 : 1.28;
                let launched = 0;
                for (const o of t.members) {
                    if (launched >= 22) break;
                    if (o.hp <= 0 || o.escaped || (o.air ?? 0) > 0.01) continue;
                    const distFromCav = Math.hypot(o.x - c.x, o.y - c.y);
                    if (distFromCav > 96) continue;
                    const ox = o.x - c.x, oy = o.y - c.y, od = Math.max(1, distFromCav);
                    let dx = fx * 0.72 + (ox / od) * 0.58, dy = fy * 0.72 + (oy / od) * 0.58;
                    const dl = Math.max(0.01, Math.hypot(dx, dy));
                    dx /= dl; dy /= dl;
                    const launchSp = (275 + w.rng.next() * 155) * massMult * Math.min(1.25, c.impactSpeed / 205);
                    o.air = Math.max(o.air ?? 0, 0.10);
                    o.airVz = (0.28 + w.rng.next() * 0.18) * massMult;
                    o.knockVx = dx * launchSp;
                    o.knockVy = dy * launchSp;
                    o.knockSpin = (dx >= 0 ? 1 : -1) * (0.30 + w.rng.next() * 0.20);
                    o.knockBounce = 0;
                    o.knockStartedAt = w.tick;
                    o.downUntil = w.tick + 38 + w.rng.int(0, 26);
                    o.fireAt = -1; o.foe = -1;
                    damage(w, o, Math.round((58 + w.rng.next() * 48) * massMult * speedFactor), dx, dy, false, c, true);
                    if (o.hp <= 0) {
                        o.vx = o.knockVx;
                        o.vy = o.knockVy;
                    }
                    launched++;
                }
            }
            // 同步冲击目标所在营的邻近连（如果是侧翼或后背重击）
            if (!isSquare && dirInfo.arc !== 'front' && t.battalion >= 0) {
                const tb = w.battalions[t.battalion];
                if (tb) {
                    for (const cid of tb.companies) {
                        const oc = w.companies[cid];
                        if (oc && oc !== t && oc.alive > 0 && dist(c, oc) < 260) shake(oc, moraleHit * 0.45);
                    }
                }
            }
            w.cavalryImpacts.push({
                tick: w.tick, company: c.id, target: t.id,
                formation: c.formation, speed: c.impactSpeed,
                arc: dirInfo.arc, vsSquare: isSquare,
                targetMoraleAfter: t.morale, targetRoutedWithin300: false
            });
            // 夺炮判定：炮兵士气低或炮组全灭直接缴获
            if (isArtillery(t) && (t.morale < 28 || t.members.every(g => g.hp <= 0 || g.crew <= 0))) {
                c.captures++;
                w.say(c.name + '冲入敌炮阵，夺取炮位！', c.faction, t.x, t.y, 2);
                shake(t, 40);
            }
            if (isSquare) {
                const nx = (c.x - t.x) / Math.max(1, d), ny = (c.y - t.y) / Math.max(1, d);
                return {gx: t.x + nx * 85 - ny * 75, gy: t.y + ny * 85 + nx * 75, speed: smoothToward(PACE.horseTrot * mult)};
            }
            return {gx: t.x - (t.x - c.x) / Math.max(1, d) * 26, gy: t.y - (t.y - c.y) / Math.max(1, d) * 26, speed: smoothToward(PACE.horseTrot * mult)};
        }

        if (d <= 200) {
            c.chargePhase = 'charge';
            c.fatigue = Math.min(1, c.fatigue + 0.008);
            c.sprintUntil = w.tick + 12;
        } else if (d <= 500) {
            c.chargePhase = 'gallop';
            c.fatigue = Math.min(1, c.fatigue + 0.004);
            c.sprintUntil = w.tick + 12;
        } else if (d <= 1200) {
            c.chargePhase = 'trot';
        } else {
            c.chargePhase = 'walk';
        }
        // J2 口径：每次进入 gallop 阶段（从非 gallop/charge 进入）计为一次冲锋
        if ((c.chargePhase === 'gallop' || c.chargePhase === 'charge') && prevPhase !== 'gallop' && prevPhase !== 'charge') {
            c.charges++;
            w.cavalryChargeEvents.push({tick: w.tick, company: c.id, task: c.cavTask, target: t.id});
        }
        const wantSp = c.chargePhase === 'charge' ? 235 : c.chargePhase === 'gallop' ? 200 : c.chargePhase === 'trot' ? 140 : 70;
        const sep = isSquare ? 68 : 22;
        return {
            gx: t.x - (t.x - c.x) / Math.max(1, d) * sep,
            gy: t.y - (t.y - c.y) / Math.max(1, d) * sep,
            speed: smoothToward(wantSp * mult)
        };
    }

    // 5. 掩护侧翼巡逻（D6）或常规移动：精准跑到目标点 10px 内再停步，确保朝向切换触发
    c.chargePhase = 'idle';
    const gd = Math.hypot(c.homeX - c.x, c.homeY - c.y);
    if (gd > 10) {
        return {gx: c.homeX, gy: c.homeY, speed: smoothToward((resting ? PACE.horseWalk : PACE.horseTrot) * mult)};
    }
    return {gx: c.homeX, gy: c.homeY, speed: smoothToward(0)};
}

/**
 * 骑兵 AI 已迁移至 src/sim/ai/cavalryAI.ts（R6-01 第 7.1 节统一分配）。
 * 此处保留薄壳转发，冻结基线副本位于 src/sim/ai/baselineDirector.ts。
 */
export function evaluateCavalryAI(w: SimWorld, f: Faction, _own?: Company[], _seen?: Company[]) {
    w.director.evaluateCavalry(w, f);
}
