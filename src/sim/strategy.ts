import {artillery as isArtillery, guard as isGuard, lineTroop as isLineTroop, mounted as isMounted, standard as isStandard} from './units/abilities';
import type { Soldier, Company, Formation } from './arenaTypes';
import {commandIntent,deployOrderedFront} from './commands';
import type { SimWorld } from './world';
import { WIDTH, HEIGHT, movementAt, behindCrest, inWoods, inRect, layout } from './maps';
import { MUSKET, CANISTER, gunRange, dist, shake, emit, volley, skirmishFire, shoot, strike, gunFire, angleDiffRad, BASE_RELOAD_CYCLE } from './combat';
import { diamondSlotOffset, stepCavalryCompany, cavalrySpeedMult, applyHorseTrample } from './cavalry';
import { stepCompanyReflexes } from './ai/reflex';
import { stepSoldierAI, updateCompanyIntruders } from './ai/soldierAI';
import { SOLDIER_AI } from './ai/reflexConfig';
import { activeCompanies } from './battalion';

import {formationTicks,setupTicks} from './units/roster';
import {unitTypes} from './units/unitTypes';
import {PACE} from './scale';
import {parkingAtHome} from './objectivePassage';

const SPACING: Record<Formation, [number, number]> = {
    line: [13, 15], column: [13, 14], square: [13, 13], battery: [62, 0], wedge: [25, 32], staff: [22, 18], skirmish: [34, 34], diamond: [22, 26]
};
export function filesFor(c: Company, n: number) {
    switch (c.formation) {
        case 'line': return Math.max(1, Math.ceil(n / c.ranks));
        case 'column': return Math.min(n, 9);
        case 'wedge': return Math.max(1, Math.ceil(n / 2));
        case 'diamond': return Math.max(1, Math.min(7, Math.ceil(n / 3)));
        case 'skirmish': return Math.max(1, Math.ceil(n / 2));
        case 'battery': return n;
        default: return Math.max(1, Math.ceil(n / 2));
    }
}
/** 连内第 i 个士兵相对连中心的（横向, 纵深）偏移。 */
function slotOffset(c: Company, i: number): [number, number] {
    if (c.formation === 'diamond') {const [lat,dep]=diamondSlotOffset(c.capacity,i);return [c.frontage?lat*c.frontage/(22*Math.max(1,c.files-1)):lat,dep];}
    const [sp, dp] = SPACING[c.formation];
    if (c.formation === 'square') {
        if(c.capacity<4)return [(i-(c.capacity-1)/2)*sp,0];
        // Each edge owns its starting corner. Its final slot stops one spacing before the next corner.
        const side=Math.ceil(c.capacity/4),half=side*sp/2;
        const edge = Math.floor(i / side) % 4, j = i % side, t = j * sp - half;
        return edge === 0 ? [t, -half] : edge === 1 ? [half, t] : edge === 2 ? [-t, half] : [-half, -t];
    }
    const files = Math.max(1, c.files), rank = Math.floor(i / files), file = i % files;
    const spacing=c.frontage && (c.formation==='battery'||c.formation==='column'||c.formation==='line')?c.frontage/Math.max(1,files-1):sp;
    return [(file - (files - 1) / 2) * spacing, rank * dp];
}

/** 农庄守军在两栋建筑之间列队，进驻时随连中心平滑走入院内。 */
function courtyard(c:Company,slot:number){
    const f=layout.farm!;
    const cols=7, rows=Math.max(1,Math.ceil(c.capacity/cols));
    const facing=layout.ridgeOwner===0 || layout.ridgeOwner===-1 && c.homeX<WIDTH/2?-1:1;
    return [c.x+((Math.floor(slot/cols)-(rows-1)/2)*9-10)*facing,
        c.y+((slot%cols-3)*9+8)*facing];
}
/** 按当前队形把全连士兵直接摆到位（开局与援军入场时使用）。 */
export function formUp(c: Company, parkingAllowed = true) {
    c.files = filesFor(c, c.members.length);
    c.capacity=c.members.length;
    const parking=parkingAllowed ? parkingAtHome(c) : undefined;
    c.members.forEach((u, i) => {
        u.slot = i;
        const [lat, dep] = parking?.offsets[i] ?? slotOffset(c,i);
        u.x = Math.min(WIDTH - 3, Math.max(3, c.x - lat * c.hy - dep * c.hx + u.jx));
        u.y = Math.min(HEIGHT - 3, Math.max(3, c.y + lat * c.hx - dep * c.hy + u.jy));
        if(!parking && c.line===6 && layout.farm)[u.x,u.y]=courtyard(c,i);
        u.px=u.x; u.py=u.y;
    });
}
function moveToward(w: SimWorld, u: Soldier, tx: number, ty: number, speed: number) {
    const dx = tx - u.x, dy = ty - u.y, d = Math.hypot(dx, dy);
    let sp = speed;
    if (inWoods(u.x, u.y)) sp *= isMounted(u) ? .45 : .75;
    if (w.weather === 'rain') sp *= .88;
    const step = Math.min(d, sp / 30);
    if (d < (u.moving ? 1 : 3)) { u.vx = u.vy = 0; u.moving = false; return false; }
    u.vx = dx / d * step * 30; u.vy = dy / d * step * 30;
    u.x = Math.min(WIDTH - 2, Math.max(2, u.x + u.vx / 30));
    u.y = Math.min(HEIGHT - 2, Math.max(2, u.y + u.vy / 30));
    u.moving = true; u.stride += step;
    return true;
}
function faceToward(u:Soldier, dx:number){
    const dir=Math.sign(dx);
    if(dir===u.face || dir===0){u.turnFrames=0;return;}
    if(++u.turnFrames>=10){u.face=dir;u.turnFrames=0;}
}
const turnStates = new WeakMap<Soldier, { backTicks: number; backDist: number; turningAround: boolean }>();
function getTurnState(u: Soldier) {
    let st = turnStates.get(u);
    if (!st) { st = { backTicks: 0, backDist: 0, turningAround: false }; turnStates.set(u, st); }
    return st;
}
function smoothAim(u: Soldier, targetAng: number, maxTurn: number, immediateFace = false) {
    const delta = angleDiffRad(u.aim, targetAng);
    const step = Math.max(-maxTurn, Math.min(maxTurn, delta));
    let next = u.aim + step;
    while (next > Math.PI) next -= 2 * Math.PI;
    while (next < -Math.PI) next += 2 * Math.PI;
    u.aim = next;
    const fx = Math.cos(u.aim);
    if (Math.abs(fx) > 0.15) {
        if (immediateFace) { u.face = fx >= 0 ? 1 : -1; u.turnFrames = 0; }
        else faceToward(u, fx);
    }
}
const fleeDirCache = new WeakMap<Company, { tick: number; ax: number; ay: number }>();
function fleeAwayVec(w: SimWorld, c: Company, fallbackDir: number): { ax: number; ay: number } {
    const cached = fleeDirCache.get(c);
    if (cached && cached.tick === w.tick) return cached;
    let bestEnemy: Company | null = null, bestD2 = Infinity;
    for (const o of w.companies) {
        if (o.faction === c.faction || o.alive <= 0 || o.status === 'gone' || o.status === 'rout') continue;
        const d2 = (o.x - c.x) ** 2 + (o.y - c.y) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestEnemy = o; }
    }
    if (!bestEnemy) {
        for (const o of w.companies) {
            if (o.faction === c.faction || o.alive <= 0 || o.status === 'gone') continue;
            const d2 = (o.x - c.x) ** 2 + (o.y - c.y) ** 2;
            if (d2 < bestD2) { bestD2 = d2; bestEnemy = o; }
        }
    }
    let ax = fallbackDir, ay = 0;
    if (bestEnemy) {
        const dx = c.x - bestEnemy.x, dy = c.y - bestEnemy.y, d = Math.hypot(dx, dy);
        if (d > 1) { ax = dx / d; ay = dy / d; }
    } else if (Math.hypot(c.hx, c.hy) > 0.1) {
        ax = -c.hx; ay = -c.hy;
    }
    const res = { tick: w.tick, ax, ay };
    fleeDirCache.set(c, res);
    return res;
}
function flee(w: SimWorld, u: Soldier, c: Company) {
    const away = u.faction ? 1 : -1;
    const { ax, ay } = fleeAwayVec(w, c, away);
    const ok = moveToward(w, u, u.x + ax * 200, u.y + ay * 200 + u.jy * 3 + Math.sin((w.tick + u.id * 37) * .02) * 60, isMounted(u)?PACE.horseTrot:PACE.footFlee);
    const st = getTurnState(u);
    st.backTicks = 0; st.backDist = 0; st.turningAround = false;
    const fleeAng = Math.hypot(u.vx, u.vy) > 1 ? Math.atan2(u.vy, u.vx) : Math.atan2(ay, ax);
    u.aim = fleeAng;
    u.face = Math.cos(fleeAng) >= 0 ? 1 : -1;
    u.turnFrames = 0;
    u.pose = 'flee';
    if (ok && (u.x <= 4 || u.x >= WIDTH - 4 || u.y <= 4 || u.y >= HEIGHT - 4)) {
        c.ammo-=u.ammo;u.escaped=true;u.hp = 0; u.moving = false;
        w.alive[u.faction]--; w.fled[u.faction]++; c.alive--;
    }
}
function meleeStep(w: SimWorld, u: Soldier, c: Company, slotX: number, slotY: number) {
    const moveIntent = commandIntent(c)?.movement;
    if (isArtillery(u) || c.order==='rally' || (isMounted(u) && (moveIntent === 'move' || moveIntent === 'retreat'))) return false;
    // B4：骑兵面对已成型方阵时在 60px 外绕行承受射击，不钻进方阵中心肉搏
    if (isMounted(u) && c.chargeOpponent >= 0) {
        const opp = w.companies[c.chargeOpponent];
        if (opp && opp.formation === 'square' && opp.formUntil <= w.tick && opp.status !== 'rout') return false;
    }
    const fixed=c.formation==='square' && c.formUntil<=w.tick;
    const activeMelee = c.engaged || c.assaultStage === 'melee' || c.assaultStage === 'rush';
    const closing=c.contactId>=0 && w.tick-c.contactAt<=45;
    const intruderId = u.intruderFoe !== undefined && u.intruderFoe >= 0 ? u.intruderFoe : -1;
    let foe = u.foe >= 0 ? w.units[u.foe] : undefined;
    if (intruderId >= 0 && (!foe || foe.hp <= 0)) {
        const cand = w.units[intruderId];
        if (cand && cand.hp > 0 && !cand.escaped) { foe = cand; u.foe = cand.id; }
    }
    if ((w.tick + u.id) % 6 === 0 || !foe || foe.hp <= 0) {
        let best = Infinity, found: Soldier | undefined;
        const scanRadius = intruderId >= 0 ? 48 : fixed ? 16 : (c.engaged || closing || c.assaultStage === 'melee') ? 80 : (isMounted(u) ? 32 : 20);
        for(const o of w.hash.factionNear(u.x,u.y,scanRadius,1-u.faction)){
            const isAssignedIntruder = intruderId >= 0 && o.id === intruderId;
            if ((closing || activeMelee) && o.company!==c.contactId && o.foe!==u.id && !isAssignedIntruder)continue;
            // 仅对 I1 混入之敌 / I3 协助同伴 / 或贴身 <= 18px 肉搏距离的正面之敌接战
            const d2 = (o.x - u.x) ** 2 + (o.y - u.y) ** 2;
            if (!fixed && !closing && !activeMelee && o.foe!==u.id && !isAssignedIntruder && d2 > 18 * 18)continue;
            if (d2 < best) { best = d2; found = o; }
        }
        foe = found as Soldier | undefined; u.foe = foe ? foe.id : -1;
    }
    if (!foe) return false;
    const isIntruderFight = intruderId >= 0 && foe.id === intruderId;
    const reach = isMounted(u) ? (isMounted(foe) ? 30 : 25) : 16;
    const d = Math.hypot(foe.x - u.x, foe.y - u.y);
    // I1 严格约束：处理混入敌兵的士兵离开自己槽位不得超过 40px
    if (isIntruderFight && d > reach) {
        const distFromSlot = Math.hypot(u.x - slotX, u.y - slotY);
        const targetDistFromSlot = Math.hypot(foe.x - slotX, foe.y - slotY);
        if (targetDistFromSlot > SOLDIER_AI.maxSlotLeaveDist + reach || distFromSlot > SOLDIER_AI.maxSlotLeaveDist - 2) {
            u.foe = -1;
            return false;
        }
    }
    // 禁止单兵脱离本连队形超过 95px 孤身追击敌骑/溃兵（防止单兵脱队乱跑再折返踱步）
    if (d > reach && Math.hypot(foe.x - c.x, foe.y - c.y) > Math.max(95, c.files * 7 + 65)) { u.foe = -1; return false; }
    if((fixed && d>16) || (!fixed && !closing && !activeMelee && !isIntruderFight && d>reach && foe.foe!==u.id)){u.foe=-1;return false;}
    smoothAim(u, Math.atan2(foe.y - u.y, foe.x - u.x), 0.36);
    if (d <= reach) {
        u.moving = false; u.vx = u.vy = 0;
        const canParry = !isMounted(u) && !isArtillery(u) && !isStandard(u) && u.cooldown > 54 && (foe.pose === 'thrust' || foe.pose === 'slash') && ((w.tick + u.id) & 15) < 8;
        u.pose = canParry ? 'parry' : isMounted(u) || u.officer ? 'slash' : 'thrust';
        if(w.companies[foe.company].status!=='rout' && w.tick-u.firedAt<30 && w.tick-foe.firedAt<30 && (foe.pose==='thrust' || foe.pose==='slash' || foe.pose==='parry')){
            if(foe.foe===u.id && dist(c,w.companies[foe.company])<=120){
                c.lastMelee=w.tick;c.contactId=foe.company;
                const other=w.companies[foe.company];other.lastMelee=w.tick;other.contactId=c.id;
            }
        }
        if (!u.cooldown) strike(w, u, foe);
        return true;
    }
    if ((!closing && !activeMelee && !isIntruderFight && d > 36) || fixed) { u.foe = -1; return false; }
    let moveX = foe.x - (foe.x - u.x) / d * reach * .8;
    let moveY = foe.y - (foe.y - u.y) / d * reach * .8;
    if (isIntruderFight) {
        // 钳制移动目标在槽位 <= 38px 圆内，保证离槽位严格 <= 40px
        const sx = moveX - slotX, sy = moveY - slotY, sd = Math.hypot(sx, sy);
        const cap = SOLDIER_AI.maxSlotLeaveDist - 3;
        if (sd > cap) { moveX = slotX + (sx / sd) * cap; moveY = slotY + (sy / sd) * cap; }
    }
    moveToward(w, u, moveX, moveY, u.speed * 1.15);
    u.pose = isMounted(u) ? 'gallop' : !isArtillery(u) ? 'charge' : 'run';
    return true;
}

export function advance(w: SimWorld, u: Soldier) {
    const c = w.companies[u.company];
    if (c.entering) return;
    if (u.cooldown > 0) u.cooldown--;
    // 撞飞滞空抛物线与倒地起身状态机（联动 3D knocked / down / getup 表现与破阵效果）
    if ((u.air ?? 0) > 0.005 || (u.airVz ?? 0) > 0) {
        u.fireAt = -1; u.foe = -1;
        const kvx = u.knockVx ?? 0, kvy = u.knockVy ?? 0;
        u.x = Math.max(8, Math.min(WIDTH - 8, u.x + kvx / 30));
        u.y = Math.max(8, Math.min(HEIGHT - 8, u.y + kvy / 30));
        u.vx = kvx; u.vy = kvy;
        u.knockVx = kvx * 0.90;
        u.knockVy = kvy * 0.90;
        const nextAir = (u.air ?? 0) + (u.airVz ?? 0);
        u.airVz = (u.airVz ?? 0) - 0.036;
        if (nextAir <= 0) {
            u.air = 0; u.airVz = 0;
            u.knockVx = 0; u.knockVy = 0;
            u.vx = 0; u.vy = 0;
            if ((u.downUntil ?? 0) <= w.tick) u.downUntil = w.tick + 24;
        } else {
            u.air = nextAir;
        }
        u.moving = false;
        return;
    }
    if (u.downUntil !== undefined && u.downUntil > w.tick) {
        u.fireAt = -1; u.foe = -1;
        u.vx = 0; u.vy = 0; u.moving = false;
        return;
    }
    if (isMounted(u) && c.line !== 5 && (c.order === 'charge' || c.chargePhase === 'impact')) {
        applyHorseTrample(w, u, c);
    }
    if (u.fireAt === w.tick) shoot(w, u, c);
    if (c.status === 'rout') { flee(w, u, c); return; }
    let geometry=c.slotGeometry;
    if(!geometry || geometry.formation!==c.formation || geometry.files!==c.files || geometry.capacity!==c.capacity){
        geometry=c.slotGeometry={formation:c.formation,files:c.files,capacity:c.capacity,offsets:[]};
    }
    const parking=c.objectiveParking && parkingAtHome(c);
    const offset=parking?.offsets[u.slot] ?? geometry.offsets[u.slot] ?? (geometry.offsets[u.slot]=slotOffset(c,u.slot));
    const lat=offset[0],dep=offset[1];
    let tx=c.x-lat*c.hy-dep*c.hx+u.jx, ty=c.y+lat*c.hx-dep*c.hy+u.jy;
    if(!parking && c.line===6 && layout.farm)[tx,ty]=courtyard(c,u.slot);

    // R6-02 个体决策（I1/I2/I4，严格按 (w.tick + u.id) % 6 分帧轮询，单独计入 profile.soldierAI）
    if ((w.tick + u.id) % SOLDIER_AI.pollMod === 0) {
        const sAiStart = w.profile ? performance.now() : 0;
        stepSoldierAI(w, u, c, tx, ty);
        if (w.profile) w.profile.soldierAI = (w.profile.soldierAI ?? 0) + (performance.now() - sAiStart);
    }

    if ((c.engaged || c.assaultStage === 'melee' || u.foe >= 0 || (u.intruderFoe !== undefined && u.intruderFoe >= 0) || (w.tick + u.id) % 6 === 0) && meleeStep(w, u, c, tx, ty)) return;

    // I5 掉队归队：离自己槽位超过 120px 且不在白刃中的士兵跑步归队，途中不开火
    const slotDist = Math.hypot(tx - u.x, ty - u.y);
    if (!c.engaged && u.foe < 0 && !isMounted(u) && !isArtillery(u) && slotDist > SOLDIER_AI.stragglerDist) {
        u.fireAt = -1;
        moveToward(w, u, tx, ty, Math.max(u.speed * 1.4, PACE.footRush) * (1 - PACE.maxFatiguePenalty * c.fatigue));
        smoothAim(u, Math.atan2(ty - u.y, tx - u.x), 0.28);
        u.pose = 'run';
        return;
    }

    // 真实“先举枪瞄准再齐射”机制：已在阵位内且接到指挥员举枪口令（u.fireAt > w.tick）的步兵原地定步端枪瞄准；
    // 若连队停稳，放宽 crowd 挤偏容忍至 55px，避免被轻微推挤的静止连反复取消齐射导致被动挨打。
    if (u.fireAt > w.tick && !isMounted(u) && !isArtillery(u)) {
        const k1Active = c.reflexPending?.kind === 'k1_active';
        const companyMovingAway = Math.hypot(c.gx - c.x, c.gy - c.y) > (k1Active ? 75 : 34);
        const companyHalted = !companyMovingAway && Math.hypot(c.vx, c.vy) < (k1Active ? 35 : 8);
        const outOfSlot = Math.hypot(tx - u.x, ty - u.y) > (k1Active ? 55 : companyHalted ? 48 : 20);
        if (companyMovingAway || outOfSlot || (c.assaultStage === 'rush' && !companyHalted) || commandIntent(c)?.fireMode === 'holdFire') {
            u.fireAt = -1;
        } else {
            u.moving = false;
            u.vx = 0;
            u.vy = 0;
            const aimTarget = w.companies[u.shotTarget];
            const aimDx = aimTarget ? aimTarget.x - u.x : c.hx;
            const aimDy = aimTarget ? aimTarget.y - u.y : c.hy;
            smoothAim(u, Math.atan2(aimDy, aimDx), 0.30);
            if (u.kneelUntil > w.tick) {
                u.pose = 'kneelAim';
            } else if (u.presentUntil !== undefined && u.presentUntil > w.tick) {
                u.pose = 'present';
            } else {
                u.pose = 'aim';
            }
            return;
        }
    }
    
    const inBatLine = c.battalion >= 0 && c.battalionSlot >= 0 && !w.logistics.isCommitted(c);
    const batClosing = inBatLine && !!w.battalions[c.battalion]?.closing;
    const charging = c.order === 'charge' || (c.order === 'assault' && c.target>=0 && w.sight.canSee(w,c,w.companies[c.target]) && dist(c,w.companies[c.target]) < 320);
    const horseMult = cavalrySpeedMult(c);
    const cavRegroup = w.tick >= c.restUntil && c.order !== 'charge' && c.chargePhase === 'idle' && c.cavTask !== 'threaten';
    const horseGait = isMounted(u) && c.line !== 5 ? Math.max((cavRegroup ? PACE.horseTrot : PACE.horseWalk) * horseMult, c.cavSpeed * 1.06) : u.speed;
    const isSkirm = c.formation === 'skirmish' && c.battalion >= 0;
    const gait = isMounted(u) && c.line !== 5 ? horseGait : c.assaultStage === 'rush' ? PACE.footRush : isSkirm ? PACE.footRush * 1.12 : batClosing ? u.speed * 1.25 : u.speed;
    const moved=moveToward(w,u,tx,ty,gait*(commandIntent(c)?.run?1.35:1)*(1-PACE.maxFatiguePenalty*c.fatigue));
    const compFaceAng = Math.atan2(c.hy, c.hx);
    const turnSt = getTurnState(u);
    if (moved) {
        u.marchUntil=w.tick+12;
        const intent = commandIntent(c);
        const isFoot = !isMounted(u) && !isArtillery(u);
        const bayonetCharge = isFoot && (c.assaultStage === 'rush' || charging);
        const moveSp = Math.hypot(u.vx, u.vy);
        const velDot = moveSp > 1 ? (u.vx * c.hx + u.vy * c.hy) / moveSp : 1;
        const movingBackward = velDot < -0.25;
        const movingOffAxis = velDot < 0.35;
        const bat = c.battalion >= 0 && c.battalionSlot >= 0 ? w.battalions[c.battalion] : undefined;
        const compRemDist = bat
            ? Math.max(Math.hypot(bat.gx - bat.x, bat.gy - bat.y), Math.hypot(bat.homeX - bat.x, bat.homeY - bat.y), slotDist)
            : Math.max(Math.hypot(c.gx - c.x, c.gy - c.y), Math.hypot(c.homeX - c.x, c.homeY - c.y), slotDist);
        if (movingOffAxis && !bayonetCharge) {
            turnSt.backTicks++;
            turnSt.backDist += moveSp / 30;
            if (compRemDist >= 120 || turnSt.backDist >= 115 || turnSt.backTicks >= 55) turnSt.turningAround = true;
        } else {
            turnSt.backTicks = 0;
            turnSt.backDist = 0;
            turnSt.turningAround = false;
        }
        const moveAng = moveSp > 1 ? Math.atan2(u.vy, u.vx) : compFaceAng;
        if (!isArtillery(u)) {
            if (isMounted(u)) {
                const cavTurn = moveSp > 10 && (compRemDist >= 24 || velDot < 0.4);
                smoothAim(u, cavTurn ? moveAng : compFaceAng, 0.25);
            } else if (turnSt.turningAround && movingOffAxis && !bayonetCharge) {
                smoothAim(u, moveAng, 0.26);
            } else {
                smoothAim(u, compFaceAng, 0.22);
            }
        }
        const turnedForward = turnSt.turningAround && Math.cos(angleDiffRad(u.aim, moveAng)) > 0.2;
        const shortBackstep = isFoot && !bayonetCharge && !turnedForward && (movingBackward || (c.order === 'rally' && !turnSt.turningAround));
        if (bayonetCharge) {
            u.pose = 'charge';
            if (u.officer && (u.commandUntil === undefined || u.commandUntil < w.tick - 90)) u.commandUntil = w.tick + 18;
        } else if (shortBackstep) {
            u.pose = 'retreat';
        } else if (isMounted(u)) {
            const fastCharge =
                c.chargePhase === 'gallop' ||
                c.chargePhase === 'charge' ||
                c.chargePhase === 'pursue' ||
                intent?.run ||
                moveSp >= 165;
            u.pose = fastCharge ? 'gallop' : 'march';
        } else if (isArtillery(u)) {
            u.pose = intent?.run ? 'run' : 'crewPush';
        } else if (intent?.run) {
            u.pose = 'run';
        } else {
            u.pose = 'march';
        }

        return;
    }
    turnSt.backTicks = 0;
    turnSt.backDist = 0;
    turnSt.turningAround = false;
    if (!isArtillery(u)) smoothAim(u, compFaceAng, 0.26);
    if ((u.pose === 'march' || (isMounted(u) && u.pose === 'gallop') || (isArtillery(u) && u.pose === 'crewPush')) && w.tick < u.marchUntil && u.loadedAt <= w.tick && w.tick - u.firedAt > 70 && u.fireAt < w.tick) return;
    const since = w.tick - u.firedAt;
    if (u.ammo >= 0 && (isLineTroop(u) || isGuard(u)) && u.kneelUntil > w.tick) {
        if (since >= 0 && since < 8) u.pose = 'kneelFire';
        else if (u.loadedAt > w.tick) u.pose = 'kneelLoad';
        else if (u.fireAt > w.tick && u.fireAt - w.tick <= 30) u.pose = 'kneelAim';
        else u.pose = 'kneel';
        return;
    }
    if (isArtillery(u)) u.pose = since < 14 ? 'crewFire' : u.cooldown > 30 ? 'crewLoad' : 'crewLay';
    else if (u.fireAt > w.tick && u.fireAt - w.tick <= 30) u.pose = (u.presentUntil !== undefined && u.presentUntil > w.tick) ? 'present' : 'aim';
    else if (!isMounted(u) && !isStandard(u) && u.ammo >= 0 && u.loadedAt > w.tick) u.pose = since >= 0 && since < 8 ? 'fire' : 'load';
    else if (since >= 0 && since < 70 && !isMounted(u) && !isStandard(u)) u.pose = since < 8 ? 'fire' : 'load';
    else u.pose = 'stand';
}

function nearestEnemy(w: SimWorld, c: Company, filter?: (o: Company) => boolean) {
    let best: Company | undefined, bd = Infinity;
    for (const o of w.companies) {
        if (o.faction === c.faction || o.status === 'gone' || o.alive <= 0 || o.line === 5 || !w.sight.canSee(w,c,o) || (filter && !filter(o))) continue;
        const d = dist(c, o);
        if (d < bd) { bd = d; best = o; }
    }
    return { c: best, d: bd };
}
function pickTarget(w: SimWorld, c: Company) {
    const visible=(o:Company)=>{
        if(!w.sight.canSee(w,c,o))return false;
        if(isArtillery(c)){
            const dx=o.x-c.x,dy=o.y-c.y,d2=dx*dx+dy*dy||1;
            for(const g of layout.woods){
                const a=Math.max(0,Math.min(1,((g.x-c.x)*dx+(g.y-c.y)*dy)/d2));
                if((c.x+a*dx-g.x)**2+(c.y+a*dy-g.y)**2<g.r*g.r)return false;
            }
        }else if(!isMounted(c) && dist(c,o)>260 && behindCrest(o.x,o.y,o.faction))return false;
        return true;
    };
    const forced = w.companies[c.forced];
    if (forced && forced.status !== 'gone' && forced.alive > 0 && (forced.line!==5 || isMounted(c) && c.order==='charge') && visible(forced)) return forced;
    const lockedOrder = commandIntent(c)?.movement === 'attack' || commandIntent(c)?.movement === 'charge';
    if (!lockedOrder || !forced || forced.status === 'gone' || forced.alive <= 0) c.forced = -1;
    const reach = isArtillery(c) ? gunRange(w) : w.weather === 'fog' ? 1400 : 7500;
    // R6-02 K1：处于 hold 的独立非散兵步兵连默认关注正面 ±60° 内的敌军；侧后敌军须由 K1 反射（含反应时间）触发转向还击
    const footHoldArc = c.battalion < 0 && (isLineTroop(c) || isGuard(c)) && c.formation !== 'skirmish' && c.formation !== 'square' && c.order === 'hold';
    let best: Company | undefined, score = Infinity;
    for (const o of w.companies) {
        if (o.faction === c.faction || o.status === 'gone' || o.alive <= 0 || o.line === 5) continue;
        const d = dist(c, o);
        if (d > reach || !visible(o)) continue;
        if (footHoldArc && d > 150) {
            const dot = ((o.x - c.x) * c.hx + (o.y - c.y) * c.hy) / Math.max(1, d);
            if (dot < 0.5) continue;
        }
        let s = d + Math.abs(o.homeY-c.homeY)*.48 + Math.abs(o.y - c.y) * (isArtillery(c) ? .2 : .9) - (o.id === c.target ? 120 : 0);
        if (isMounted(c)) {
            s *= o.status === 'rout' ? .45 : o.formation === 'square' ? 3 : isArtillery(o) ? .55 : o.status === 'shaken' ? .6 : o.formUntil > w.tick && w.tick-o.leftSquare>300 ? .5 : 1;
            if (inWoods(o.x, o.y) || inRect(layout.farm, o.x, o.y, 30)) s *= 5;
        } else if (isArtillery(c)) {
            s *= o.formation === 'square' || o.formation === 'column' ? .6 : isArtillery(o) ? .85 : 1;
            if (o.status === 'rout') s *= 2.5;
        } else if (o.status === 'rout') s *= 1.8;
        if (s < score) { score = s; best = o; }
    }
    return best;
}
export function setFormation(w: SimWorld, c: Company, f: Formation) {
    if (c.formation === f || !unitTypes[c.kind].formation.allowed.includes(f)) return;
    if(f==='square' && w.tick-c.leftSquare<120)return;
    c.capacity=c.members.length; c.margin=0; c.lastShrink=w.tick;
    const squareChange=c.formation==='square' || f==='square';
    if(c.formation==='square')c.leftSquare=w.tick;
    if(f==='square')c.formedSquareAt=w.tick;
    c.formation = f;
    c.formUntil = w.tick + formationTicks(c,f,c.status==='shaken');
    c.files = filesFor(c, c.members.length);
    if(!squareChange){c.members.forEach((u,i)=>u.slot=i);return;}
    const free=c.members.map((_,i)=>{
        const [lat,dep]=slotOffset(c,i);
        return {i,x:c.x-lat*c.hy-dep*c.hx,y:c.y+lat*c.hx-dep*c.hy};
    });
    for(const u of c.members){
        let best=0,min=Infinity;
        for(let i=0;i<free.length;i++){
            const p=free[i],d=(p.x-u.x)**2+(p.y-u.y)**2;
            if(d<min){min=d;best=i;}
        }
        u.slot=free[best].i;free.splice(best,1);
    }
}
function compact(w:SimWorld,c:Company){
    const lost=c.members.length!==c.alive;
    if(lost)c.members=c.members.filter(u=>u.hp>0);
    if(!c.alive || c.status==='rout' || isArtillery(c))return;
    const width=c.files, rows=Math.ceil(c.capacity/width);
    const shrink=c.formation!=='square' && width-2*c.margin>2 && w.tick-c.lastShrink>=90
        && (c.alive<=(width-2*c.margin)*rows*.7 || (lost && rows>1 && !c.members.some(u=>u.slot>=width*(rows-1))));
    if(!lost && !shrink)return;
    const occupied=new Map(c.members.map(u=>[u.slot,u]));
    function move(u:Soldier,slot:number){occupied.delete(u.slot);u.slot=slot;occupied.set(slot,u);w.slotMoves++;}
    if(c.formation==='square'){
        // 前边缺员，只由后边同列补上，其余三边保持原位。
        const side=Math.ceil(c.capacity/4);
        for(let j=0;j<side;j++){
            if(occupied.has(j))continue;
            const rear=occupied.get(3*side-j);
            if(rear)move(rear,j);
        }
        return;
    }
    if(lost)for(const u of c.members.slice().sort((a,b)=>a.slot-b.slot)){
        if(u.slot>=width && !occupied.has(u.slot-width))move(u,u.slot-width);
    }
    if(!shrink)return;
    const edge=c.margin, holes:number[]=[];
    for(let row=0;row<rows;row++)for(let file=edge+1;file<width-edge-1;file++){
        const slot=row*width+file;
        if(!occupied.has(slot))holes.push(slot);
    }
    const wings=c.members.filter(u=>u.slot%width===edge || u.slot%width===width-edge-1);
    if(holes.length<wings.length)return;
    for(const u of wings){
        holes.sort((a,b)=>Math.abs(b-u.slot)-Math.abs(a-u.slot));
        move(u,holes.pop()!);
    }
    c.margin++; c.lastShrink=w.tick;
}
export function rout(w: SimWorld, c: Company, quiet = false) {
    if (c.status === 'rout' || c.status === 'gone') return;
    c.contactId=-1;c.lastMelee=-9999; c.routs++; c.status = 'rout'; c.engaged = false; c.order = 'rally'; c.forced = -1;
    for (const u of c.members) { u.foe = -1; u.fireAt = -1; }
    if(!w.broken[c.faction] && c.line!==5){
        w.recentRouts=w.recentRouts.filter(r=>r.tick>=w.tick-300 && r.c!==c);
        w.recentRouts.push({tick:w.tick,c,x:c.x,y:c.y});
        const near=w.recentRouts.filter(r=>r.c.faction===c.faction && Math.hypot(r.x-c.x,r.y-c.y)<=500);
        if(near.length>=3){
            const x=near.reduce((a,r)=>a+r.x,0)/near.length,y=near.reduce((a,r)=>a+r.y,0)/near.length;
            w.say((c.faction?'联军':'法军')+(y<HEIGHT/3?'左翼':y>HEIGHT*2/3?'右翼':'中央')+'全面崩溃！',c.faction,x,y,3);
            w.recentRouts=w.recentRouts.filter(r=>!near.includes(r));
        }
    }
    if (quiet) return;
    if (isGuard(c)) {
        w.say(c.faction ? '近卫军退却了！整条战线为之一震' : '“近卫军退却了！”（La Garde recule!）恐慌在法军中蔓延', c.faction, c.x, c.y, 3);
        for (const o of w.companies) if (o.faction === c.faction) shake(o, 10);
    } else if (c.peak >= 8 && w.rng.next() < (isMounted(c) ? .5 : .7)) {
        w.say(`${c.name}${isMounted(c) ? '掉转马头逃离战场' : '丢下火枪，四散溃逃！'}`, c.faction, c.x, c.y, 1);
    }
    for (const o of w.companies) if (o !== c && o.faction === c.faction && o.status !== 'gone' && dist(o, c) < 380) shake(o, 3);
}

/** 连队大脑，每 6 帧轮询一次：士气、目标、队形、移动、开火。 */
export function updateCompany(w: SimWorld, c: Company) {
    if (c.status === 'gone' || c.entering) return;
    const reserved=c.objectiveParking;
    if(reserved && (c.order!=='hold' && c.order!=='reserve' || c.homeX!==reserved.x || c.homeY!==reserved.y))c.objectiveParking=undefined;
    c.smoke=Math.max(0,c.smoke-(w.weather==="fog"?.012:.024));
    c.vx=c.vy=0; compact(w,c);
    if (c.alive <= 0) { c.status = 'gone'; c.engaged = false; return; }
    if(c.status==='rout'){
        // Keep the group marker attached to its surviving walkers during withdrawal.
        let x=0,y=0;for(const u of c.members){x+=u.x;y+=u.y;}
        c.x=x/c.members.length;c.y=y/c.members.length;
    }
    if(c.formation==='column' && c.formUntil<=w.tick && c.engaged)c.morale=Math.max(0,c.morale-.02);
    const wooded=inWoods(c.x,c.y);
    if(wooded && !c.wooded && w.tick>30)w.say(c.name+'退入树林',c.faction,c.x,c.y,1);
    c.wooded=wooded;
    const cavPullOut = isMounted(c) && (commandIntent(c)?.movement === 'move' || commandIntent(c)?.movement === 'retreat');
    c.engaged = !cavPullOut && (w.tick - c.lastMelee < 30);
    const g = w.generals[c.faction];
    const near = nearestEnemy(w, c);
    // ---- 士气 ----
    const calm = w.tick > c.underFire && !c.engaged && near.d > 950;
    let regen = calm ? .55 : .08;
    if (g.alive && g.unit && dist(g.unit, c) < 750) regen += .35;
    if (c.colors > 0) regen += .12;
    if (g.trait === 'cautious') regen *= 1.3;
    if (c.status === 'rout') regen = near.d > 600 ? .9 : 0;
    c.morale = Math.min(c.base, c.morale + regen);
    const breakAt = (isGuard(c) ? 12 : 18) - (g.trait === 'steadfast' && !isMounted(c) ? 5 : 0);
    if (c.status === 'rout') {
        if (w.broken[c.faction]) return;
        if (c.morale > 42 && near.d > 650 && c.alive >= Math.max(3, c.peak * .25) && c.rallied < 2) {
            c.status = 'shaken'; c.rallied++;c.rallies++; c.order = isMounted(c) ? 'rally' : 'hold';
            let mx = 0, my = 0; for (const u of c.members) { mx += u.x; my += u.y; }
            c.x = c.homeX = mx / c.members.length; c.y = c.homeY = my / c.members.length;
            c.hx = c.faction ? -1 : 1; c.hy = 0; if(isMounted(c)){c.chargePhase='idle';c.cavTask='none';} if(c.formation!=='square')setFormation(w,c,isMounted(c)?'diamond':'line');
            if (c.peak >= 10) w.say(`${c.name}在${g.alive ? g.title + g.name + '的' : '军官的'}喝令下重整旗鼓`, c.faction, c.x, c.y, 1);
        }
        return;
    }
    if (c.morale < breakAt) { rout(w, c); return; }
    c.status = c.morale < 40 ? 'shaken' : 'steady';
    const player = w.controller[c.faction] === 'player';
    const intent = commandIntent(c);deployOrderedFront(c);
    if (c.line === 5) return updateStaff(w, c, near.d, player);

    // ---- R6-02 连级生存反射（K6/K7/K8/K1）与 I1/I3 混入敌兵检测 ----
    const reflexStart = w.profile ? performance.now() : 0;
    updateCompanyIntruders(w, c);
    const reflex = stepCompanyReflexes(w, c);
    if (w.profile) w.profile.reflex = (w.profile.reflex ?? 0) + (performance.now() - reflexStart);

    // ---- 目标 ----
    let t = pickTarget(w, c);
    if (reflex.overrideTargetId >= 0) {
        const ot = w.companies[reflex.overrideTargetId];
        if (ot && ot.alive > 0 && ot.status !== 'gone') t = ot;
    }
    c.target = t ? t.id : -1;
    const d = t ? dist(c, t) : Infinity;
    const forcedAlive = c.forced >= 0 && (intent?.movement === 'attack' || intent?.movement === 'charge') ? w.companies[c.forced] : undefined;
    const approachTarget = t ?? (forcedAlive && forcedAlive.alive > 0 && forcedAlive.status !== 'gone' ? forcedAlive : undefined);
    const approachDist = approachTarget ? dist(c, approachTarget) : Infinity;
    // ---- 队形 ----
    if (isLineTroop(c) || isGuard(c)) {
        const sheltered = inRect(layout.farm, c.x, c.y, 20) || inWoods(c.x, c.y);
        let threat=false;
        if(w.autoSquare && w.tick - c.leftSquare >= 120){
            // 仅当敌骑兵威胁足够大时才结方阵（单一小股骑兵正面接近不结阵，保持横队齐射迎击）：
            // 1) >= 2 支编制齐整的敌骑兵中队（合计 >= 28 骑）在 480px 内逼近/冲锋；
            // 2) 己方正面无近距敌步兵压制时，满编重骑（>= 18 骑）在 360px 内直冲暴露侧后；
            // 3) 己方已动摇（shaken）且满编敌骑（>= 18 骑）在 320px 内正面发起冲锋。
            const enemyFireLineClose = w.companies.some(o => o.faction !== c.faction && !isMounted(o) && o.line !== 5 && o.alive >= 12 && o.status !== 'rout' && o.status !== 'gone' && dist(c, o) < 540);
            let threatSquadrons = 0, threatRiders = 0, flankRearCharge = false;
            for(const horse of w.companies){
                if(horse.faction===c.faction || !isMounted(horse) || horse.scaleTier==='monster' || horse.scaleTier==='titan' || horse.line===5 || horse.alive<12 || horse.status==='rout' || horse.status==='gone' || !w.sight.canSee(w,c,horse))continue;
                const distance=dist(c,horse),previous=c.cavalryDistances.get(horse.id)??distance;
                c.cavalryDistances.set(horse.id,distance);
                if (distance > 500) continue;
                const sp = Math.hypot(horse.vx, horse.vy);
                const toCx = (c.x - horse.x) / Math.max(1, distance), toCy = (c.y - horse.y) / Math.max(1, distance);
                const closingDot = sp > 1 ? (horse.vx * toCx + horse.vy * toCy) / sp : 0;
                const targetingUs = horse.order === 'charge' && (horse.forced === c.id || (c.battalion >= 0 && horse.forced >= 0 && w.companies[horse.forced]?.battalion === c.battalion));
                const fastClosing = (sp > 75 && closingDot > 0.52) || (previous - distance > 16);
                if (!targetingUs && !fastClosing) continue;
                threatSquadrons++;
                threatRiders += horse.alive;
                if (horse.order === 'charge' && horse.alive >= 18 && distance <= 360) {
                    const fromDirDot = ((horse.x - c.x) * c.hx + (horse.y - c.y) * c.hy) / Math.max(1, distance);
                    if (fromDirDot < 0.35) flankRearCharge = true;
                }
            }
            if (
                (threatSquadrons >= 2 && threatRiders >= 28) ||
                (!enemyFireLineClose && flankRearCharge) ||
                (!enemyFireLineClose && c.status === 'shaken' && threatSquadrons >= 1 && threatRiders >= 18)
            ) {
                c.lastHorse = w.tick;
                threat = true;
            }
        }
        if(!reflex.suppressSquare && (threat || (w.autoSquare && !player && w.director.plan.wantsSquare(c,w.tick) && w.tick-c.leftSquare>=120)) && !sheltered)setFormation(w,c,'square');
        else if(c.formation==='square' && intent?.formation!=='square' && w.tick-c.lastHorse>=150 && w.tick-c.formedSquareAt>=360)setFormation(w,c,intent?.formation ?? (c.variant==='voltigeur'||c.variant==='rifles'?'skirmish':'line'));
        else if (intent?.formation && c.formation !== 'square') setFormation(w, c, intent.formation);
        else if (!player && c.formation !== 'square' && c.battalion < 0 && !c.yieldState?.active) {
            const want: Formation = (c.variant==='voltigeur'||c.variant==='rifles') ? 'skirmish' : (!sheltered && c.order==='advance' && d>2100 ? 'column' : 'line');
            setFormation(w, c, want);
        }
    }
    // ---- 移动目标 ----
    if(!player && c.order==='assault' && w.noAssault[c.faction]){c.order='hold';c.assaultStage='idle';}
    if(c.order==='assault' && t && !isMounted(c) && c.formation!=='square'){
        if(c.assaultStage==='idle'){
            c.assaultStage='approach';c.freshAtStart=t.alive===t.peak && t.morale>60;
        }
        if(c.assaultStage==='approach' && d<=150){
            c.assaultStage='signal';c.assaultUntil=w.tick+24;
            const drummer=c.members.find(u=>u.hp>0&&!u.escaped);
            if(drummer)emit(w,'drum',drummer,0,0,false,c.x,c.y);
            w.say(c.name+'响起冲锋鼓',c.faction,c.x,c.y,1);
        }
        if(c.assaultStage==='signal' && w.tick===c.assaultUntil-12 && w.tick>=c.reloadAt)volley(w,c,t);
        if(c.assaultStage==='signal' && w.tick>=c.assaultUntil)c.assaultStage='rush';
    }else c.assaultStage='idle';
    if(isArtillery(c)){
        if(!player && !intent?.movement)c.order='hold';
        // H3：哑火炮（crew === 0）被敌军接触后视为缴获
        for (const gun of c.members) {
            if (gun.hp > 0 && gun.crew === 0 && !gun.captured) {
                let capturedBy: Company | null = null;
                w.hash.visit(gun.x, gun.y, 75, o => {
                    if (!capturedBy && o.faction !== c.faction && o.hp > 0 && !isArtillery(o)) capturedBy = w.companies[o.company];
                });
                if (capturedBy) {
                    gun.captured = true;
                    (capturedBy as Company).captures++;
                    w.say(`${(capturedBy as Company).name}缴获了一门哑火的敌炮`, (capturedBy as Company).faction, gun.x, gun.y, 1);
                }
            }
        }
        // I2：骑炮兵在炮火准备结束后可跟随友方骑兵机动部署；普通炮兵随一线推进前移
        if (!player && !intent?.movement && !c.limbered && w.tick >= c.deployUntil) {
            const face = c.faction ? -1 : 1;
            const hasInRange = w.companies.some(o => o.faction !== c.faction && o.alive > 0 && o.status !== 'gone' && o.line !== 5 && w.sight.canSee(w, c, o) && dist(c, o) < gunRange(w));
            const fogWait = w.weather === 'fog' ? 60 : 900;
            const readyMove = w.weather === 'fog' && !hasInRange
                ? w.tick > w.deployEnd + fogWait && (w.director.advanced[c.faction] || w.tick > w.deployEnd + 600)
                : w.tick > Math.max(w.deployEnd + fogWait, w.director.cannonadeEnd[c.faction] + fogWait);
            if (c.variant === 'horse_battery' && w.weather !== 'fog' && readyMove && c.members.some(g => g.hp > 0 && g.crew > 2)) {
                const friendCav = w.companies.find(p => p.faction === c.faction && isMounted(p) && p.line !== 5 && p.alive >= 6 && p.status !== 'rout' && p.status !== 'gone' && (p.order === 'charge' || p.order === 'advance'));
                if (friendCav && Math.hypot(friendCav.x - c.x, friendCav.y - c.y) > 1800 && (friendCav.x - c.x) * face > 0) {
                    const tx = Math.max(220, Math.min(WIDTH - 220, friendCav.x - face * 720));
                    const ty = Math.max(220, Math.min(HEIGHT - 220, friendCav.y));
                    if (Math.hypot(tx - c.x, ty - c.y) > 550) {
                        c.homeX = tx; c.homeY = ty; c.limbered = true; c.deployUntil = w.tick + setupTicks(c);
                    }
                }
            } else if ((!c.relocated || (w.weather === 'fog' && !hasInRange && w.tick >= c.deployUntil + 120)) && w.posture[c.faction] === 'attack' && readyMove && c.members.some(g => g.hp > 0 && g.crew > 2)) {
                const anchorAll = w.companies.filter(p => p.faction === c.faction && p.line === 0 && p.alive > 0 && p.status !== 'rout');
                const sectorAnchors = w.weather === 'fog' ? anchorAll.filter(p => p.sector === c.sector || Math.abs(p.y - c.y) < 1500) : anchorAll;
                const anchors = sectorAnchors.length ? sectorAnchors : anchorAll;
                let sumX = 0, leadX = -Infinity * face, leadY = c.y;
                for (const p of anchors) {
                    sumX += p.x;
                    if ((p.x - leadX) * face > 0) { leadX = p.x; leadY = p.y; }
                }
                if (anchors.length) {
                    const frontX = sumX / anchors.length;
                    const forwardGain = (leadX - c.initialFront) * face;
                    const fogStepAhead = w.weather === 'fog' && !hasInRange && (leadX - c.x) * face > 220;
                    const tx = Math.max(220, Math.min(WIDTH - 220, w.weather === 'fog' ? leadX + face * 40 : frontX - face * 220));
                    const ty = w.weather === 'fog' ? Math.max(220, Math.min(HEIGHT - 220, c.homeY * 0.45 + leadY * 0.55 + (c.id % 2 ? 140 : -140))) : c.homeY;
                    if ((forwardGain > (w.weather === 'fog' ? 220 : 750) || fogStepAhead) && Math.hypot(tx - c.x, ty - c.y) > 200) {
                        c.homeX = tx; c.homeY = ty;
                        c.limbered = true; c.relocated = true; c.deployUntil = w.tick + setupTicks(c);
                    }
                }
            }
        } else if (c.limbered && !intent?.limbered) {
            const wantUnlimber = intent?.movement === 'attack'
                ? (!approachTarget || dist(c, approachTarget) <= gunRange(w) * 0.85)
                : Math.hypot(c.x - c.homeX, c.y - c.homeY) < 12;
            if (wantUnlimber) {
                c.limbered = false; c.deployUntil = w.tick + setupTicks(c);
                c.homeX = c.x; c.homeY = c.y; c.vx = 0; c.vy = 0;
                const face = c.faction ? -1 : 1;
                const aimAng = intent?.movement === 'attack' && approachTarget
                    ? Math.atan2(approachTarget.y - c.y, approachTarget.x - c.x)
                    : (intent?.facing ?? (face > 0 ? 0 : Math.PI));
                c.hx = Math.cos(aimAng); c.hy = Math.sin(aimAng);
                for (const g of c.members) if (g.hp > 0) { g.aim = aimAng; g.reaimTargetAim = aimAng; g.reaimKind = 'none'; g.shotsOnTarget = 0; }
                w.earthworks.dig(w, c.id);
            }
        } else if (player && !c.limbered && intent?.movement === 'attack' && approachTarget && approachDist > gunRange(w) * 0.85) {
            c.limbered = true; c.deployUntil = w.tick + setupTicks(c);
        }
    }
    let gx = c.homeX, gy = c.homeY;
    const contact=(isMounted(c)?75:55)+(t?.formation==='square'?40:0);
    const range = isArtillery(c) ? gunRange(w) * .8 : MUSKET * .78;
    const cavStep = stepCavalryCompany(w, c, t, d);
    const inBatLine = c.battalion >= 0 && c.battalionSlot >= 0 && !w.logistics.isCommitted(c);
    const fixedGoal = intent?.movement === 'move' || intent?.movement === 'hold' || intent?.movement === 'retreat';
    if (fixedGoal || (isArtillery(c) && !c.limbered)) {
        gx = fixedGoal ? c.homeX : c.x; gy = fixedGoal ? c.homeY : c.y;
    } else if (reflex.evadeGoal) {
        gx = reflex.evadeGoal.x; gy = reflex.evadeGoal.y;
    } else if (cavStep) {
        gx = cavStep.gx; gy = cavStep.gy;
    } else if (inBatLine && c.order !== 'assault' && c.order !== 'rally') {
        gx = c.homeX; gy = c.homeY;
    } else if (approachTarget && c.order === 'advance') {
        if (approachDist > range) { const k = (approachDist - range) / approachDist; gx = c.x + (approachTarget.x - c.x) * k; gy = c.y + (approachTarget.y - c.y) * k; }
        else { gx = c.x; gy = c.y; }

    } else if (t && c.order === 'assault') {
        if (c.assaultStage === 'approach' && d <= 135) {
            gx = c.x; gy = c.y;
        } else {
            const separation=c.assaultStage==='approach'?130:c.assaultStage==='signal'?d:15;
            gx=t.x-(t.x-c.x)/Math.max(1,d)*separation;
            gy=t.y-(t.y-c.y)/Math.max(1,d)*separation;
        }
    } else if (!t && (c.order === 'advance' || c.order === 'assault')) {
        // 雾中看不见敌人：朝敌方阵地方向摸索前进。
        const e = nearestEnemy(w, c).c;
        gx = c.x + (e ? Math.sign(e.x - c.x) : c.faction ? -1 : 1) * 160; gy = e ? c.y + Math.sign(e.y - c.y) * 40 : c.y;
    } else if (c.order === 'rally' && dist(c, { x: c.homeX, y: c.homeY }) < 40 && c.morale > 55) c.order = 'hold';
    const parking=c.objectiveParking && parkingAtHome(c);
    if ((c.battalion < 0 || parking) && !c.engaged && !cavStep && !isArtillery(c) &&
        (c.order === 'hold' || c.order === 'reserve' || c.order === 'rally') && Math.hypot(gx-c.x,gy-c.y)>2) {
        const next=w.marchRoutes.waypoint(~c.id,c.x,c.y,gx,gy,w.tick,w.companies,c.faction);
        if (next) { gx=next.x; gy=next.y; }
    }
    const goalDist = Math.hypot(gx - c.x, gy - c.y);
    const skipFriendlyShove = player && fixedGoal && goalDist <= 420;
    if(!skipFriendlyShove && c.order!=='charge' && c.assaultStage!=='rush' && c.formation!=='skirmish' && goalDist > (inBatLine ? 140 : (isArtillery(c) && c.limbered ? 55 : 80))){
        const dx=(gx-c.x)/goalDist,dy=(gy-c.y)/goalDist;
        for(const other of w.companies){
            if(other===c || other.faction!==c.faction || !other.alive || other.status==='rout')continue;
            if(!parking && c.battalion>=0 && other.battalion===c.battalion)continue;
            // 若对方已经在主动让路（yieldState.active），仅轻偏避让避免双方互相绕大弯
            const rx=other.x-c.x,ry=other.y-c.y,ahead=rx*dx+ry*dy,side=rx*dy-ry*dx;
            const width=other.yieldState?.active ? Math.min(70,(c.files+other.files)*2.5+10) : Math.min(115,(c.files+other.files)*4+18);
            if(ahead<4 || ahead>120 || Math.abs(side)>=width)continue;
            const dir = Math.abs(side) < 20 ? (c.y < 500 ? 1 : c.y > HEIGHT - 500 ? -1 : c.id < other.id ? 1 : -1) : (side > 0 ? 1 : -1);
            const offset=(width-Math.abs(side)+(other.yieldState?.active ? 10 : isArtillery(c) ? 45 : 18))*dir;
            gx=Math.max(120,Math.min(WIDTH-120,c.x+dx*45-dy*offset));gy=Math.max(120,Math.min(HEIGHT-120,c.y+dy*45+dx*offset));break;
        }
    }
    c.gx = gx; c.gy = gy;
    // ---- 行进：阵形中心不能跑得比士兵快太多 ----
    let lag = 0, mx = 0, my = 0;
    for (const u of c.members) { mx += u.x; my += u.y; }
    mx /= c.members.length; my /= c.members.length;
    // The anchor is at the front rank. Compare the group with its expected centroid.
    let sx=0,sy=0;
    for(const u of c.members){
        const [lat,depth]=parking?.offsets[u.slot] ?? slotOffset(c,u.slot);
        sx-=lat*c.hy+depth*c.hx;sy+=lat*c.hx-depth*c.hy;
    }
    lag = Math.hypot(mx-c.x-sx/c.members.length,my-c.y-sy/c.members.length);
    const batClosingSp = inBatLine && !!w.battalions[c.battalion]?.closing;
    const isSkirm = c.formation === 'skirmish' && c.battalion >= 0;
    let speed = cavStep && !reflex.evadeGoal ? cavStep.speed : reflex.evadeGoal ? PACE.horseTrot * cavalrySpeedMult(c) : c.assaultStage === 'rush' ? PACE.footRush : isSkirm ? PACE.footRush * 1.12 : batClosingSp ? c.speed * 1.25 : c.yieldState?.active ? c.speed * 1.25 : c.speed;
    if(intent?.run && fixedGoal)speed*=1.35;
    if(c.formation==='square')speed*=.55;
    speed*=movementAt(c.x,c.y)*(1-PACE.maxFatiguePenalty*c.fatigue);
    if(c.limbered && w.tick<c.deployUntil)speed=0;
    if (c.formUntil > w.tick && c.formation !== 'column' && !cavStep) speed *= .3;
    const gd = Math.hypot(gx - c.x, gy - c.y);
    const maxLagAllowed = (isSkirm || (player && fixedGoal)) ? 260 : 95;
    if (gd > 1 && (cavStep || lag < maxLagAllowed)) {
        const lagFactor = (cavStep || isSkirm || (player && fixedGoal)) ? 1 : Math.min(1, (95 - lag) / 28);
        const step = Math.min(gd, speed * lagFactor * 6 / 30);
        c.vx=(gx-c.x)/gd*step*5; c.vy=(gy-c.y)/gd*step*5;
    }
    // 朝向：营内连统一遵循营朝向；玩家显式拖拽朝向优先；骑兵朝移动方向或目标方向；其他连转向目标。
    const face = c.faction ? -1 : 1;
    let ax = t ? t.x - c.x : face, ay = t ? t.y - c.y : 0;
    let turnRate = 0.1;
    if (reflex.overrideFacing !== undefined && !(player && fixedGoal) && (!inBatLine || c.order === 'assault' || c.order === 'rally')) {
        ax = Math.cos(reflex.overrideFacing); ay = Math.sin(reflex.overrideFacing);
        if (reflex.emergencyOverride) turnRate = 0.28;
    } else if (inBatLine && c.order !== 'assault' && c.order !== 'rally') {
        const b = w.battalions[c.battalion];
        if (b) {
            const ang = Math.atan2(b.hy, b.hx) + c.refuseAngle;
            ax = Math.cos(ang); ay = Math.sin(ang);
            if (Math.abs(c.refuseAngle) > 0.1 || !player) turnRate = 0.25;
            else turnRate = 0.34;
        }
    } else if (intent?.facing !== undefined && (!fixedGoal || gd <= 60)) {
        ax = Math.cos(intent.facing); ay = Math.sin(intent.facing); turnRate = 0.34;
    } else if ((cavStep||fixedGoal) && gd > 10) {
        ax = gx - c.x; ay = gy - c.y; turnRate = 0.28;
    } else if (c.order === 'rally' || c.order === 'reserve' || (c.order === 'hold' && (!t || d > 1200))) { ax = face; ay = 0; }
    const al = Math.hypot(ax, ay) || 1; ax /= al; ay /= al;
    const cur = Math.atan2(c.hy, c.hx), want = Math.atan2(ay, ax);
    let delta = want - cur; while (delta > Math.PI) delta -= 2 * Math.PI; while (delta < -Math.PI) delta += 2 * Math.PI;
    const stationaryDeadzone = (c.vx === 0 && c.vy === 0 && gd <= 4 && !reflex.overrideFacing && intent?.facing === undefined) ? 0.05 : 0;
    const turn = Math.abs(delta) < stationaryDeadzone ? cur : cur + Math.max(-turnRate, Math.min(turnRate, delta));
    c.hx = Math.cos(turn); c.hy = Math.sin(turn);
    if(c.order!=='charge' && c.order!=='assault')c.chargeOpponent=-1;
    if (!t && !isArtillery(c)) return;
    // ---- 接敌 ----
    if (t) {
        if(c.assaultStage==='rush' && d<=62){
            c.assaultStage='melee';
            c.contactId=t.id;c.contactAt=w.tick;t.contactId=c.id;t.contactAt=w.tick;
            w.charges.push({tick:w.tick,company:c.id,target:t.id,fresh:c.freshAtStart,outcome:'melee'});
        }
        if(c.assaultStage==='melee' && (t.status==='rout'||t.status==='gone'||d>150)){
            // 若敌营附近仍有正在肉搏/未溃散的相邻敌连，直接转火继续突击而非突然停步折返
            const nextFoe = nearestEnemy(w, c, o => o.status !== 'rout' && dist(c, o) <= 200).c;
            if (nextFoe && c.order === 'assault') {
                c.forced = nextFoe.id;
                c.assaultStage = 'rush';
            } else {
                c.assaultStage='idle';c.assaultReady=w.tick+1200;
                c.homeX=c.x;c.homeY=c.y;c.order='hold';c.forced=-1;
            }
        }
        if (c.order === 'assault' && d < contact && t.status !== 'rout' && c.chargeOpponent!==t.id) {
            c.chargeOpponent=t.id;c.contactId=t.id;c.contactAt=w.tick;t.contactId=c.id;t.contactAt=w.tick;c.chargeAt=w.tick;
            if(isArtillery(t) && (t.morale<18 || t.members.every(g=>g.hp<=0||g.crew<=0)) && t.status!=='gone' && t.alive>0){
                c.captures++;rout(w,t,true);w.say(c.name+'夺取了敌军炮位',c.faction,t.x,t.y,2);
            }
        }
        const contactCompany=w.companies[c.chargeOpponent>=0?c.chargeOpponent:c.contactId];
        const opponent=contactCompany && w.sight.canSee(w,c,contactCompany)?contactCompany:undefined;
        if(c.engaged && opponent && (w.tick-c.chargeAt)%18<6)meleePressure(w,c,opponent);
        if (!c.engaged && c.order === 'assault' && t.status === 'rout' && d < 220 && !isMounted(c)) {
            c.order = 'hold'; c.homeX = c.x; c.homeY = c.y;
        }
    }
    // ---- 开火 ----
    if (!w.autoFire || intent?.fireMode === 'holdFire') return;
    if (isArtillery(c)) {
        const MAX_ARC = (8 * Math.PI) / 180;
        const MAX_TRAVERSE = (30 * Math.PI) / 180;
        if (!c.limbered && w.tick >= c.deployUntil && Math.hypot(c.vx, c.vy) < 6 && gd < 20) {
            const gRange = gunRange(w);
            const visibleEnemies = w.companies.filter(o => o.faction !== c.faction && o.alive > 0 && o.status !== 'gone' && o.line !== 5 && w.sight.canSee(w, c, o));
            const activeEnemies = visibleEnemies.filter(o => o.status !== 'rout');
            const directedPlayer = (intent?.movement === 'attack' || intent?.movement === 'charge') && t?.id === c.forced;
            const aiForcedTarget = !player && c.forced >= 0 ? activeEnemies.find(o => o.id === c.forced && dist(c, o) < gRange) : undefined;
            const hasCloseCanisterThreat = activeEnemies.some(o => dist(c, o) <= CANISTER);
            const pool = directedPlayer && t ? [t] : (aiForcedTarget && !hasCloseCanisterThreat ? [aiForcedTarget] : (activeEnemies.length ? activeEnemies : visibleEnemies));
            for (const gun of c.members) {
                if (gun.hp <= 0 || gun.crew <= 0 || gun.captured || gun.moving || gun.ammo <= 0) continue;
                // 完成正在进行的撬炮尾/挂车转向
                if (gun.reaimKind !== 'none') {
                    if (w.tick < gun.reaimUntil) continue;
                    gun.aim = gun.reaimTargetAim;
                    gun.reaimKind = 'none';
                }
                if (gun.cooldown > 0) continue;
                const inRange = pool.filter(o => dist(gun, o) < gRange);
                if (!inRange.length) continue;
                // G5：优先选择射界（±8°）内的目标；若近距(<=1400px)出现侧翼威胁且射界内无近距目标，转向迎击近距威胁
                const inArc = inRange.filter(o => Math.abs(angleDiffRad(gun.aim, Math.atan2(o.y - gun.y, o.x - gun.x))) <= MAX_ARC);
                const closeThreatOutOfArc = inRange.find(o => dist(gun, o) <= 1400 && Math.abs(angleDiffRad(gun.aim, Math.atan2(o.y - gun.y, o.x - gun.x))) > MAX_ARC);
                const hasCloseInArc = inArc.some(o => dist(gun, o) <= 1400);
                if (inArc.length && (!closeThreatOutOfArc || hasCloseInArc)) {
                    inArc.sort((a, b) => {
                        const da = dist(gun, a), db = dist(gun, b);
                        const sa = (da < CANISTER ? da * 0.35 : da) * (a.formation === 'square' || a.formation === 'column' ? 0.65 : isArtillery(a) ? 0.72 : a.status === 'rout' ? 2.5 : 1);
                        const sb = (db < CANISTER ? db * 0.35 : db) * (b.formation === 'square' || b.formation === 'column' ? 0.65 : isArtillery(b) ? 0.72 : b.status === 'rout' ? 2.5 : 1);
                        return sa - sb;
                    });
                    let fired = false;
                    for (const o of inArc.slice(0, 4)) {
                        if (gunFire(w, gun, c, o)) {
                            if (gun.ammo > 0) { gun.ammo--; c.ammo = Math.max(0, c.ammo - 1); }
                            fired = true; break;
                        }
                    }
                    if (fired) continue;
                }
                // G3 / G4：射界内无有效目标（或近距侧翼有更紧急威胁），且炮组人数 > 2 时转向
                if (gun.crew <= 2) continue;
                inRange.sort((a, b) => {
                    const da = dist(gun, a), db = dist(gun, b);
                    const angA = Math.abs(angleDiffRad(gun.aim, Math.atan2(a.y - gun.y, a.x - gun.x)));
                    const angB = Math.abs(angleDiffRad(gun.aim, Math.atan2(b.y - gun.y, b.x - gun.x)));
                    return (da / 2200 + angA * 0.5) - (db / 2200 + angB * 0.5);
                });
                const best = inRange[0];
                const wantAim = Math.atan2(best.y - gun.y, best.x - gun.x);
                const absDiff = Math.abs(angleDiffRad(gun.aim, wantAim));
                if (absDiff > MAX_ARC) {
                    gun.shotsOnTarget = 0; gun.rangeError = 0; gun.aimTarget = -1;
                    gun.reaimTargetAim = wantAim;
                    if (absDiff <= MAX_TRAVERSE) {
                        // G3：撬动炮尾重新瞄准，耗时 60～90 tick
                        gun.reaimKind = 'traverse';
                        gun.reaimUntil = w.tick + w.rng.int(60, 90);
                        w.artilleryStats.reaims++;
                    } else {
                        // G4：偏出 ±30°，挂车转向再展开，耗时 >= 150 tick
                        gun.reaimKind = 'limber';
                        gun.reaimUntil = w.tick + (c.variant === 'horse_battery' ? 150 : w.rng.int(155, 185));
                        w.artilleryStats.limberTurns++;
                    }
                }
            }
        }
    } else if (c.formation === 'skirmish' && (player || c.battalion < 0 || !w.battalions[c.battalion] || activeCompanies(w, w.battalions[c.battalion]).length === 0) && w.tick >= c.reloadAt) {
        skirmishFire(w, c);
    } else if (t && !reflex.holdForCloseVolley && !isMounted(c) && c.formation !== 'skirmish') {
        const bat = inBatLine && c.battalion >= 0 ? w.battalions[c.battalion] : undefined;
        const batNormalReloading = !!(bat && bat.lastFiredTick !== undefined && w.tick - bat.lastFiredTick < BASE_RELOAD_CYCLE + 60);
        const effectiveSelfDefense = reflex.selfDefenseFire && !batNormalReloading;
        if ((!inBatLine || c.formation === 'square' || Math.abs(c.refuseAngle) > 0.1 || c.reflexPending?.kind === 'k1_active' || effectiveSelfDefense) && (c.assaultStage !== 'rush' || (Math.hypot(c.vx, c.vy) < 12 && (c.reflexPending?.kind === 'k1_active' || effectiveSelfDefense))) && c.assaultStage!=='melee' && !c.engaged && d < MUSKET && w.tick >= c.reloadAt && c.order !== 'charge') {
            // K1 侧后转向中的独立连/端连：待朝向基本转正（夹角 <= 63°）再开火
            const fireDot = reflex.overrideFacing !== undefined ? ((t.x - c.x) * c.hx + (t.y - c.y) * c.hy) / Math.max(1, d) : 1;
            if (fireDot >= 0.45) volley(w, c, t);
        }
    }
}
/** 混战中的意志较量：吃亏的一方士气持续下滑。 */
function meleePressure(w: SimWorld, a: Company, b: Company) {
    const square = (c: Company) => c.formation === 'square' && c.formUntil <= w.tick;
    const power = (c: Company, o: Company) => c.alive * (isMounted(c) ? (square(o) ? .5 : 1.6) : isGuard(c) ? 1.4 : 1)
        * (.4 + c.morale / 100) * (square(c) ? 1.6 : 1) * (inRect(layout.farm, c.x, c.y, 20) ? 1.8 : 1);
    const pa = power(a, b), pb = power(b, a), loser = pa < pb ? a : b, ratio = Math.max(pa, pb) / Math.max(.1, Math.min(pa, pb));
    shake(loser, Math.min(9.5, 2.4 * ratio));
}
function updateStaff(w: SimWorld, c: Company, threat: number, player: boolean) {
    const g = w.generals[c.faction], face = c.faction ? -1 : 1;
    // 将军目标位由 generalAI.ts 按 150 帧评分更新；参谋部只平滑机动并做近距避险。
    if (!player && threat < 300) { c.homeX -= face * 18; c.homeX = Math.min(WIDTH - 80, Math.max(80, c.homeX)); }
    const gd = Math.hypot(c.homeX - c.x, c.homeY - c.y);
    if (gd > 1) { const s = Math.min(gd, c.speed * 6 / 30); c.vx=(c.homeX-c.x)/gd*s*5; c.vy=(c.homeY-c.y)/gd*s*5; }
    else { c.vx=0;c.vy=0; }
    const facing = commandIntent(c)?.facing;
    c.hx = facing === undefined ? face : Math.cos(facing); c.hy = facing === undefined ? 0 : Math.sin(facing);
    if (!g.alive && c.alive > 0 && threat > 900) c.order = 'hold';
}
