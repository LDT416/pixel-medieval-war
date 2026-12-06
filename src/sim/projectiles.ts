import type {Soldier, Company} from './arenaTypes';
import type {SimWorld} from './world';
import {damage, emit, shake, effectiveMusketRange} from './combat';
import {mounted, artillery} from './units/abilities';
import {RANGE} from './scale';

/** 实心弹/爆破榴弹冲击波抛飞：为被命中或近距溅射的士兵（含致命一击）注入抛物线初速度与翻滚角速度。 */
function launchBlastSoldier(w: SimWorld, u: Soldier, dirX: number, dirY: number, scale = 1) {
    if (artillery(u) || u.scaleTier === 'titan' || u.scaleTier === 'monster') return;
    const s = scale * (mounted(u) ? 0.55 : 1);
    const r1 = w.rng.next(), r2 = w.rng.next(), r3 = w.rng.next();
    const dl = Math.hypot(dirX, dirY);
    const bx = dl > 1e-4 ? dirX / dl : 1;
    const by = dl > 1e-4 ? dirY / dl : 0;
    u.air = Math.max(u.air ?? 0, 0.08);
    u.airVz = Math.max(u.airVz ?? 0, (0.24 + r1 * 0.14) * s);
    const launchSp = (160 + r2 * 90) * s;
    u.knockVx = bx * launchSp;
    u.knockVy = by * launchSp;
    const uExt = u as Soldier & { knockSpin?: number; knockBounce?: number; knockStartedAt?: number };
    uExt.knockSpin = (bx >= 0 ? 1 : -1) * (0.28 + r3 * 0.20);
    uExt.knockBounce = 0;
    uExt.knockStartedAt = w.tick;
    u.fireAt = -1;
    u.foe = -1;
}

/**
 * 实体弹道。所有远程杀伤都沿真实路径判定：弹丸飞过谁、在谁的身高范围内，就打中谁，不分敌我。
 * 高度单位：1.0 ≈ 站立步兵身高。跪姿 0.6，骑兵 1.7，火炮 0.8。
 */
export type ShotKind = 'musket' | 'round' | 'scatter' | 'shell';
type Tally = {sent: number; hits: number; friendly: number; kills: number};

export function bodyHeight(w: SimWorld, u: Soldier) {
    if(u.scaleTier==='titan')return 8;
    if(u.scaleTier==='monster')return 2.5;
    if (mounted(u)) return 1.7;
    if (artillery(u)) return .76;
    return u.kneelUntil > w.tick || u.pose === 'kneel' || u.pose === 'kneelAim' || u.pose === 'kneelFire' || u.pose === 'kneelLoad' ? .55 : 1;
}
/** 命中判定用的横截面半径（像素）。骑兵按朝向近似取均值，火炮本体为车架半径（炮手另有独立碰撞体）。 */
export function bodyRadius(u: Soldier) {
    if (artillery(u)) return 10.5;
    return u.body.a === u.body.b ? u.body.a : (u.body.a + u.body.b) * .5;
}

function gauss(w: SimWorld) { return (w.rng.next() + w.rng.next() + w.rng.next() - 1.5) * 1.414; }

export interface RayHit { unit: Soldier; s: number }
/**
 * 沿射线找第一个被弹丸穿过的个体。height(s) 给出距离 s 处的弹丸高度。
 * skip 用于排除射手本人。
 */
export function traceRay(w: SimWorld, x: number, y: number, dx: number, dy: number, range: number,
    height: (s: number) => number, skip: number, filter?: (u: Soldier) => boolean): RayHit | null {
    const found: {best: RayHit | null} = {best: null};
    const step = 56;
    for (let s0 = 0; s0 < range + step; s0 += step) {
        if (found.best && found.best.s < s0 - 28) break;
        const sClamped = Math.min(range, s0);
        // 高度超过所有单位最大身高（骑兵 1.7）且相邻步也在高空时，无需查询空间哈希
        const hMid = height(sClamped);
        if (!w.hasEldritch && hMid > 1.85 && height(Math.max(0, sClamped - step * .5)) > 1.85 && height(Math.min(range, sClamped + step * .5)) > 1.85) continue;
        const cx = x + dx * sClamped, cy = y + dy * sClamped;
        w.hash.visit(cx, cy, w.hasEldritch?56:36, u => {
            if (u.id === skip || (filter && !filter(u))) return;
            const ox = u.x - x, oy = u.y - y, s = ox * dx + oy * dy;
            if (s <= 2 || s > range || (found.best && s >= found.best.s)) return;
            const r = bodyRadius(u), perp = Math.abs(ox * dy - oy * dx);
            if (perp > r) return;
            const h = height(s);
            if (h <= 0 || h > bodyHeight(w, u)) return;
            found.best = {unit: u, s};
        });
    }
    return found.best;
}

export class Ballistics {
    stats: Record<ShotKind, Tally> = {
        musket: {sent: 0, hits: 0, friendly: 0, kills: 0},
        round: {sent: 0, hits: 0, friendly: 0, kills: 0},
        scatter: {sent: 0, hits: 0, friendly: 0, kills: 0},
        shell: {sent: 0, hits: 0, friendly: 0, kills: 0}
    };
    /** 射击纪律检查次数与因火线上有友军而放弃的次数。 */
    discipline = {checks: 0, heldFire: 0, ignored: 0};
    /** 累计瞄准距离，用于统计平均交火距离。 */
    shotRange = 0;
    /** 白刃战阵亡计数。 */
    meleeKills = 0;
    /** 友军误伤诊断：同连 / 他连；命中距离；被击中者是否跪姿；射手连是否在白刃中。 */
    friendlyWhy = {sameCompany: 0, otherCompany: 0, nearSum: 0, victimKneeling: 0, shooterInMelee: 0};

    private record(kind: ShotKind, shooter: Soldier, victim: Soldier, killed: boolean) {
        const t = this.stats[kind]; t.hits++;
        if (victim.faction === shooter.faction) t.friendly++;
        if (killed) t.kills++;
    }

    /** 火线上是否有站立的友军（不含跪姿前排）。用不带散布的瞄准线检查。 */
    /** 目标身边 16px 内有其他己方士兵（真正缠斗贴身中），不向那里开火。 */
    meleeNear(w: SimWorld, u: Soldier, tx: number, ty: number) {
        let n = 0; w.hash.visit(tx, ty, 16, o => { if (o.faction === u.faction && o.id !== u.id) n++; }); return n > 0;
    }
    laneBlocked(w: SimWorld, u: Soldier, tx: number, ty: number, muzzle = 1, spread = 1) {
        const dx = tx - u.x, dy = ty - u.y, d = Math.hypot(dx, dy);
        if (d < 1) return false;
        this.discipline.checks++;
        const ux = dx / d, uy = dy / d, c = w.companies[u.company];
        const own = c.formation === 'column' ? 36 : c.ranks * 15 + 8;
        let blocked = false;
        const closeShot = d <= 180;
        const cone = closeShot ? Math.min(.085, .048 * spread) : Math.min(.15, .088 * spread);
        const pastTarget = closeShot ? Math.min(24, d * 0.22) : 110;
        const sidePad = closeShot ? 3.5 : 6;
        // 火线是一个随距离张开的扇面：步长与局部查询半径成正比，几何无缝覆盖且大幅减少远距哈希次数。
        for (let s0 = 10; s0 < d + pastTarget + 10 && !blocked; ) {
            const rad = 26 + s0 * cone;
            w.hash.visit(u.x + ux * s0, u.y + uy * s0, rad, o => {
                if (blocked || o.faction !== u.faction || o.id === u.id) return;
                const ox = o.x - u.x, oy = o.y - u.y, s = ox * ux + oy * uy;
                if (s <= 1 || s > d + pastTarget) return;
                if (Math.abs(ox * uy - oy * ux) > bodyRadius(o) + sidePad + s * cone) return;
                if (o.company === u.company && s < own && bodyHeight(w, o) < muzzle - .1) return;
                blocked = true;
            });
            s0 += Math.max(30, Math.round(rad * 1.45));
        }
        return blocked;
    }
    /**
     * 一发火枪弹。aim 是瞄准的敌兵；spread 是综合散布系数（训练、硝烟、疲劳、动摇）。
     * 返回弹丸的终点供视觉使用。
     */
    musket(w: SimWorld, u: Soldier, c: Company, aim: Soldier, spread: number) {
        this.stats.musket.sent++;
        const ax = aim.x - u.x, ay = aim.y - u.y, d = Math.max(1, Math.hypot(ax, ay));
        this.shotRange += d;
        const kneeling = u.kneelUntil > w.tick || u.pose === 'kneel' || u.pose === 'kneelAim' || u.pose === 'kneelFire' || u.pose === 'kneelLoad';
        const muzzle = kneeling ? .72 : 1;
        // 横向散布（弧度）与纵向散布（到达目标距离处的高度偏差）：贴脸精准平直，中远距随距离自然衰减。
        const yawScale = d <= 200 ? .014 : .020;
        const yaw = Math.max(-.075, Math.min(.075, gauss(w) * yawScale * spread));
        const cos = Math.cos(yaw), sin = Math.sin(yaw);
        const dx = (ax * cos - ay * sin) / d, dy = (ax * sin + ay * cos) / d;
        const aimH = bodyHeight(w, aim);
        const aimCenter = aimH <= 0.65 ? aimH * 0.68 : aimH >= 1.4 ? 0.92 : 0.58;
        const nearBlend = Math.max(0, Math.min(1, (320 - d) / 160));
        const baseAimH = 0.62 * (1 - nearBlend) + aimCenter * nearBlend;
        const vertDisp = (
            d <= 60 ? (0.06 + d * 0.0025) :
            d <= 200 ? (0.21 + (d - 60) * 0.0048) :
            d <= 400 ? (0.882 + (d - 200) * 0.0110) :
            (3.082 + (d - 400) * 0.0118)
        ) * spread;
        const heightAtTarget = baseAimH + gauss(w) * vertDisp;
        const dev = heightAtTarget - muzzle;
        const maxRange = c.variant === 'rifles' ? Math.round(RANGE.musket * 1.45) : c.variant === 'voltigeur' ? Math.round(RANGE.musket * 1.20) : RANGE.musket;
        // 本连纵深之内弹道保持枪口高度：后排是从前排的列间空隙射出去的（队列操典）。
        const s0 = Math.min(d * .6, c.formation === 'column' ? 36 : c.formation === 'square' ? 12 : c.ranks * 15 + 8);
        const k = (s: number) => s <= s0 ? 0 : (s - s0) / (d - s0);
        const height = (s: number) => muzzle + dev * k(s) * k(s);
        const ground = dev < 0 ? Math.min(maxRange, s0 + (d - s0) * Math.sqrt(muzzle / -dev)) : maxRange;
        // 炮兵阵地的土胸墙挡住低飞的弹丸。
        const wall = w.earthworks.block(u.x, u.y, dx, dy, ground, height);
        const reach = Math.min(ground, wall);
        let hit = traceRay(w, u.x, u.y, dx, dy, reach, height, u.id, o => !(o.company === u.company && Math.hypot(o.x - u.x, o.y - u.y) <= s0 && bodyHeight(w, o) < muzzle - .1));
        const crewHit = w.artillery.traceCrewRay(u.x, u.y, dx, dy, reach, height);
        if (!hit && !crewHit && wall < ground) w.earthworks.absorbed.musket++;
        // 散兵松散队形与地形掩体规避：散兵阵受敌火枪命中率降低 38%（×0.62）
        if (hit && hit.unit.faction !== u.faction && w.companies[hit.unit.company]?.formation === 'skirmish' && w.rng.next() >= 0.62) {
            hit = null;
        }
        const hitCrewFirst = !!(crewHit && (!hit || crewHit.s < hit.s));
        const end = hitCrewFirst ? crewHit!.s : hit ? hit.s : reach;
        const effRange = effectiveMusketRange(c);
        const calcMusketDmg = (hitDist: number) => {
            const distRatio = hitDist / effRange;
            let rangeDmgMult: number;
            if (hitDist <= 160) {
                rangeDmgMult = 2.05;
            } else if (hitDist <= 320) {
                rangeDmgMult = 2.05 - ((hitDist - 160) / 160) * 0.65;
            } else if (distRatio <= 1.0) {
                rangeDmgMult = 1.40 - ((hitDist - 320) / Math.max(1, effRange - 320)) * 0.52;
            } else {
                rangeDmgMult = Math.max(0.50, 0.88 - (distRatio - 1.0) * 0.55);
            }
            return Math.round(w.rng.int(85, 145) * rangeDmgMult);
        };
        if (hitCrewFirst && crewHit) {
            const baseDmg = calcMusketDmg(crewHit.s);
            const killed = w.artillery.damageCrewman(w, crewHit.crewman, baseDmg, dx, dy, false, c);
            const t = this.stats.musket;
            t.hits++;
            if (crewHit.crewman.faction === u.faction) t.friendly++;
            if (killed) t.kills++;
        } else if (hit) {
            if (hit.unit.faction === u.faction) { const f = this.friendlyWhy; if (hit.unit.company === u.company) { f.sameCompany++; if (f.sameCompany <= 12) (globalThis as any).__ffLog?.push({sr: Math.floor(u.slot / Math.max(1, c.files)), vr: Math.floor(hit.unit.slot / Math.max(1, c.files)), sk: kneeling, vh: bodyHeight(w, hit.unit), s: Math.round(hit.s), h: +height(hit.s).toFixed(2), d: Math.round(d), form: c.formation, pose: u.pose, mode: c.fireMode, files: c.files}); } else f.otherCompany++; f.nearSum += hit.s; if (bodyHeight(w, hit.unit) < .8) f.victimKneeling++; if (c.engaged) f.shooterInMelee++; }
            // 火枪动能随距离衰减：铅弹打在厚重橡木炮架/铜炮身上仅造成轻微结构擦伤，独立炮手由上方物理射线单独判定
            const baseDmg = calcMusketDmg(hit.s);
            const titanMult = hit.s <= 200 ? 0.38 : 0.25;
            const finalDmg = hit.unit.scaleTier === 'titan'
                ? Math.round(baseDmg * titanMult)
                : artillery(hit.unit)
                    ? Math.max(4, Math.round(baseDmg * 0.14))
                    : baseDmg;
            const killed = damage(w, hit.unit, finalDmg, dx, dy, false, c);
            if (hit.s <= 300 && hit.unit.faction !== u.faction) {
                const vc = w.companies[hit.unit.company];
                if (vc && vc.alive > 0 && vc.status !== 'gone') shake(vc, hit.s <= 160 ? 0.72 : 0.48);
            }
            this.record('musket', u, hit.unit, killed);
        }
        return {x: u.x + dx * end, y: u.y + dy * end, struck: !!(hit || crewHit), dx, dy};
    }

    /** 霰弹：一炮数十颗弹丸呈锥形散开，逐颗沿射线判定。 */
    canister(w: SimWorld, g: Soldier, c: Company, tx: number, ty: number) {
        const ax = tx - g.x, ay = ty - g.y, d = Math.max(1, Math.hypot(ax, ay));
        const pellets = 16;
        for (let i = 0; i < pellets; i++) {
            this.stats.scatter.sent++;
            const yaw = (w.rng.next() - .5) * .26;
            const cos = Math.cos(yaw), sin = Math.sin(yaw);
            const dx = (ax * cos - ay * sin) / d, dy = (ax * sin + ay * cos) / d;
            const h0 = .75, h1 = .55 + gauss(w) * .35;
            const range = RANGE.scatter * (.75 + w.rng.next() * .35);
            const hf = (s: number) => h0 + (h1 - h0) * s / range;
            const wall = w.earthworks.block(g.x, g.y, dx, dy, range, hf);
            const reach = Math.min(range, wall);
            let hit = traceRay(w, g.x, g.y, dx, dy, reach, hf, g.id);
            const crewHit = w.artillery.traceCrewRay(g.x, g.y, dx, dy, reach, hf, g.faction);
            if (!hit && !crewHit && wall < range) w.earthworks.absorbed.scatter++;
            // 散兵松散队形规避霰弹：命中率降低 38%（×0.62）
            if (hit && hit.unit.faction !== g.faction && w.companies[hit.unit.company]?.formation === 'skirmish' && w.rng.next() >= 0.62) {
                hit = null;
            }
            const hitCrewFirst = !!(crewHit && (!hit || crewHit.s < hit.s));
            if (hitCrewFirst && crewHit) {
                const baseCanister = w.rng.int(45, 130);
                const killed = w.artillery.damageCrewman(w, crewHit.crewman, baseCanister, dx, dy, false, c);
                const t = this.stats.scatter;
                t.hits++;
                if (crewHit.crewman.faction === g.faction) t.friendly++;
                if (killed) t.kills++;
            } else if (hit) {
                const baseCanister = w.rng.int(45, 130);
                const dmg = hit.unit.scaleTier === 'titan'
                    ? Math.round(baseCanister * 0.45)
                    : artillery(hit.unit)
                        ? Math.round(baseCanister * 0.22)
                        : baseCanister;
                const killed = damage(w, hit.unit, dmg, dx, dy, false, c, false, w.hasEldritch?'canister':undefined);
                this.record('scatter', g, hit.unit, killed);
            } else if (i % 6 === 0) {
                w.events.push({type: 'tileImpact', kind: g.kind, unitId: g.id, faction: g.faction, x: g.x + dx * range, y: g.y + dy * range, dx: 0, dy: 0, explosive: false, struck: false});
            }
        }
    }

    /**
     * 实心弹沿一段路径（上一帧位置 → 当前位置）掠过时，打倒高度范围内的所有人。
     * 返回剩余能量。
     */
    sweep(w: SimWorld, r: RoundLike, x0: number, y0: number, x1: number, y1: number, h0: number, h1: number) {
        const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
        if (len < .01 || r.energy <= 0) return;
        const ux = dx / len, uy = dy / len;
        const source = w.companies[r.company], gun = r.gun;
        // 跳弹撞上胸墙：泥土吃掉大部分动能。
        if (w.earthworks.block(x0, y0, ux, uy, len, s => h0 + (h1 - h0) * s / len) < len) { r.energy -= .7; w.earthworks.absorbed.round++; if (r.energy <= 0) return; }
        type SweepEntry = { kind: 'unit'; u: Soldier; s: number } | { kind: 'crew'; m: import('./artillery').ArtilleryCrewman; s: number };
        const hits: SweepEntry[] = [];
        for (let s0 = 0; s0 <= len + 20; s0 += 30) {
            const cx = x0 + ux * Math.min(len, s0), cy = y0 + uy * Math.min(len, s0);
            w.hash.visit(cx, cy, w.hasEldritch?52:30, u => {
                if (r.hit.has(u.id)) return;
                const ox = u.x - x0, oy = u.y - y0, s = ox * ux + oy * uy;
                if (s < 0 || s > len) return;
                if (Math.abs(ox * uy - oy * ux) > bodyRadius(u) + 1.5) return;
                const h = h0 + (h1 - h0) * s / len;
                if (h > bodyHeight(w, u)) return;
                r.hit.add(u.id); hits.push({kind: 'unit', u, s});
            });
        }
        for (const ch of w.artillery.gatherCrewOnSegment(x0, y0, ux, uy, len, h0, h1, r.hit)) {
            if (ch.crewman.gunId === gun.id) continue;
            r.hit.add(ch.crewman.id);
            hits.push({kind: 'crew', m: ch.crewman, s: ch.s});
        }
        hits.sort((a, b) => a.s - b.s);
        for (const entry of hits) {
            if (r.energy <= 0) break;
            if (entry.kind === 'crew') {
                const killed = w.artillery.damageCrewman(w, entry.m, r.energy > .35 ? 190 : 90, ux, uy, true, source);
                const t = this.stats.round;
                t.hits++;
                if (entry.m.faction === gun.faction) t.friendly++;
                if (killed) t.kills++;
                r.energy -= .16;
                const hc = w.companies[entry.m.company];
                if (hc && !r.touched.includes(hc.id)) { r.touched.push(hc.id); hc.morale = Math.max(0, hc.morale - 3.5); }
            } else {
                const u = entry.u;
                const hc = w.companies[u.company];
                const skirmBlastMult = hc?.formation === 'skirmish' ? 0.55 : 1;
                const roundDmg = Math.round((r.energy > .35 ? 190 : 90) * skirmBlastMult);
                const killed = damage(w, u, roundDmg, ux, uy, true, source, false, w.hasEldritch?'kinetic':undefined);
                // 实心弹动能抛飞（含致命一击与侧向溅飞，呈现真实炮弹犁阵的抛物线效果）
                const sideKick = (w.rng.next() - 0.5) * 0.7;
                launchBlastSoldier(w, u, ux - uy * sideKick, uy + ux * sideKick, r.energy > .35 ? 1.05 : 0.8);
                this.record('round', gun, u, killed);
                r.energy -= mounted(u) ? .35 : artillery(u) ? .6 : .16;
                if (!r.touched.includes(hc.id)) { r.touched.push(hc.id); hc.morale = Math.max(0, hc.morale - 3.5); }
            }
        }
    }
    /** 统计口径：实心弹/榴弹“发射数”按炮弹计。 */
    countRound() { this.stats.round.sent++; }
    countShell() { this.stats.shell.sent++; }
    /** 榴弹爆炸：在半径 80px 内用 16～24 条实体射线判定破片，不分敌我。 */
    shellBurst(w: SimWorld, r: RoundLike, bx: number, by: number) {
        const fragments = w.rng.int(16, 24);
        const source = w.companies[r.company], gun = r.gun;
        const touched = new Set<number>();
        if(w.hasEldritch){
            // A burst inside a large body can miss every outgoing fragment ray at its origin.
            w.hash.visit(bx,by,85,u=>{
                if(u.scaleTier!=='titan' && u.scaleTier!=='monster')return;
                const d=Math.hypot(u.x-bx,u.y-by);
                if(d>bodyRadius(u)+28)return;
                const base=150*(1-d/100);
                const killed=damage(w,u,base,(u.x-bx)/Math.max(1,d),(u.y-by)/Math.max(1,d),true,source);
                this.record('shell',gun,u,killed);
            });
        }
        const launchedIds = new Set<number>();
        for (let i = 0; i < fragments; i++) {
            const ang = (i / fragments) * Math.PI * 2 + (w.rng.next() - 0.5) * 0.25;
            const dx = Math.cos(ang), dy = Math.sin(ang);
            const reach = 80 * (0.65 + w.rng.next() * 0.35);
            const hf = (s: number) => 0.35 + (s / Math.max(1, reach)) * 0.45;
            const hit = traceRay(w, bx, by, dx, dy, reach, hf, -1);
            const crewHit = w.artillery.traceCrewRay(bx, by, dx, dy, reach, hf);
            const hitCrewFirst = !!(crewHit && (!hit || crewHit.s < hit.s));
            if (hitCrewFirst && crewHit) {
                const fragDmg = w.rng.int(22, 48);
                const killed = w.artillery.damageCrewman(w, crewHit.crewman, fragDmg, dx, dy, true, source);
                const t = this.stats.shell;
                t.hits++;
                if (crewHit.crewman.faction === gun.faction) t.friendly++;
                if (killed) t.kills++;
                const hc = w.companies[crewHit.crewman.company];
                if (hc && !touched.has(hc.id)) { touched.add(hc.id); hc.morale = Math.max(0, hc.morale - 2.2); }
            } else if (hit) {
                const hc = w.companies[hit.unit.company];
                const skirmBlastMult = hc?.formation === 'skirmish' ? 0.55 : 1;
                const fragDmg = Math.round(w.rng.int(22, 48) * skirmBlastMult);
                const killed = damage(w, hit.unit, fragDmg, dx, dy, true, source);
                if (!launchedIds.has(hit.unit.id)) {
                    launchedIds.add(hit.unit.id);
                    launchBlastSoldier(w, hit.unit, dx, dy, 1.0);
                }
                this.record('shell', gun, hit.unit, killed);
                if (hc && !touched.has(hc.id)) { touched.add(hc.id); hc.morale = Math.max(0, hc.morale - 2.2); }
            }
        }
        // 爆心 42px 冲击波掀飞附近士兵与独立炮手
        w.hash.visit(bx, by, 42, u => {
            if (u.hp <= 0 || u.escaped || launchedIds.has(u.id)) return;
            const ox = u.x - bx, oy = u.y - by;
            const d2 = ox * ox + oy * oy;
            if (d2 > 42 * 42) return;
            const d = Math.sqrt(d2);
            const bdx = d > 1 ? ox / d : 1, bdy = d > 1 ? oy / d : 0;
            launchedIds.add(u.id);
            launchBlastSoldier(w, u, bdx, bdy, 0.78 + 0.32 * (1 - d / 42));
        });
        for (let i = 0; i < w.artillery.crew.length; i++) {
            const m = w.artillery.crew[i];
            if (!m.alive || m.escaped) continue;
            const ox = m.x - bx, oy = m.y - by;
            const d2 = ox * ox + oy * oy;
            if (d2 > 46 * 46) continue;
            const d = Math.max(1, Math.sqrt(d2));
            m.knockVx = (ox / d) * 44;
            m.knockVy = (oy / d) * 44;
            m.airVz = Math.max(m.airVz, 0.20);
        }
    }
}
export interface RoundLike { gun: Soldier; company: number; energy: number; hit: Set<number>; touched: number[] }
export function emitImpact(w: SimWorld, g: Soldier, x: number, y: number, struck: boolean) {
    const e = emit(w, 'tileImpact', g, 0, 0, false, x, y); e.struck = struck; return e;
}
