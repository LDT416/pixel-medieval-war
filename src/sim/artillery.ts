import {commandIntent} from './commands';
import type { Company, Round, Soldier } from './arenaTypes';
import type { SimWorld } from './world';
import { WIDTH, HEIGHT, behindCrest } from './maps';
import { RANGE, PACE } from './scale';
import { dist, emit } from './combat';

export const CANISTER=RANGE.scatter;
export const gunRange = (w: SimWorld) => w.weather === 'fog' ? 1350 : RANGE.round;

// Six game-board stations, in local coordinates relative to the axle.
export function crewOffset(station:number, aim:number): [number,number] {
    const along=10-Math.floor(station/2)*14, side=station%2 ? 20 : -20;
    const x=Math.cos(aim), y=Math.sin(aim);
    return [along*x-side*y,along*y+side*x];
}

export function stationedCrew(w:SimWorld,gun:Soldier) {
    let present=0;
    for(const id of gun.crewIds ?? []) {
        const u=w.units[id];
        if(u.hp<=0 || u.crewStation===undefined)continue;
        const [dx,dy]=crewOffset(u.crewStation,gun.aim);
        if(Math.hypot(u.x-gun.x-dx,u.y-gun.y-dy)<=12)present++;
    }
    return present;
}

// Six inventory tokens correspond to the six rounds shown at a game emplacement.
const readyRack=6;
function replenishRack(w:SimWorld,g:Soldier,c:Company) {
    if (g.readyRounds!==0) return;
    const wagon=w.logistics.wagons.find(v=>v.faction===c.faction && v.sector===c.sector && !v.destroyed && v.stock>0);
    if (!wagon) { g.supplyRun=undefined; return; }
    if (!g.supplyRun || g.supplyRun.wagon!==wagon.id) {
        // A board wagon services one round trip at a time.
        if ((wagon.deliveryUntil??0)>w.tick) return;
        const transit=Math.ceil(60*dist(g,wagon)/PACE.wagon);
        wagon.deliveryUntil=w.tick+Math.max(30,transit);
        g.supplyRun={wagon:wagon.id,arrival:wagon.deliveryUntil};
    }
    if (w.tick<g.supplyRun.arrival) return;
    g.readyRounds=Math.min(readyRack,wagon.stock);
    wagon.stock-=g.readyRounds;
    g.supplyRun=undefined;
}

export function refreshBattery(w:SimWorld,c:Company){
        // H3：哑火炮（crew === 0）被敌军接触后视为缴获
        for (const gun of c.members) {
            if(!gun.crewIds || gun.hp<=0)continue;
            gun.crew=stationedCrew(w,gun);
            if (!gun.captured) replenishRack(w,gun,c);
            if (gun.crew === 0 && !gun.captured && gun.crewIds?.every(id=>w.units[id].hp<=0)) {
                let capturedBy: Company | null = null;
                w.hash.visit(gun.x, gun.y, 75, o => {
                    if (!capturedBy && o.faction !== c.faction && o.hp > 0 && o.crewIds===undefined) capturedBy = w.companies[o.company];
                });
                if (capturedBy) {
                    gun.captured = true;
                    (capturedBy as Company).captures++;
                    w.say(`${(capturedBy as Company).name}缴获了一门哑火的敌炮`, (capturedBy as Company).faction, gun.x, gun.y, 1);
                }
            }
        }
}

/** 实心弹飞行顶点高度：远射吊得高，近射几乎平射。 */
const apexOf=(d:number)=>Math.min(6,.4+d*.0024);
/** 弹道上某点的高度（0=地面，1=人高）。飞行段：炮口 1.0 → 落点 0；滚跳段：一跳一跳逐渐变低。 */
function flightHeight(t:number,apex:number){return 1*(1-t)+4*apex*t*(1-t);}
function bounceHeight(s:number,roll:number,energy:number){return Math.abs(Math.sin(s*Math.PI/140))*1.35*Math.max(.25,energy)*(1-s/Math.max(1,roll));}
/**
 * 预测这一炮的低空段（会撞人的部分）是否经过己方部队。用于炮兵的射击纪律。
 * riskTolerance 越大越敢冒险（激进统帅）。
 */
function endangersFriends(w:SimWorld,g:Soldier,tx:number,ty:number,roll:number,dx:number,dy:number,risk:number){
    const d=Math.hypot(tx-g.x,ty-g.y),apex=apexOf(d);
    let near=0;
    const probe=(x:number,y:number)=>w.hash.visit(x,y,26,u=>{if(u.faction===g.faction && u.company!==g.company)near++;});
    for(let s=60;s<d;s+=40){const t=s/d;if(flightHeight(t,apex)<1.3)probe(g.x+(tx-g.x)*t,g.y+(ty-g.y)*t);}
    for(let s=0;s<=roll;s+=30)if(bounceHeight(s,roll,1)<1.3)probe(tx+dx*s,ty+dy*s);
    return near>risk*20;
}
const MAX_GUN_ARC = (8 * Math.PI) / 180;
export function angleDiffRad(a: number, b: number) {
    let d = b - a;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return d;
}
export function gunFire(w: SimWorld, g: Soldier, c: Company, t: Company) {
    // H3 / H4：炮组全灭哑火或炮连溃散，停止射击
    if (!w.autoFire || commandIntent(c)?.fireMode === 'holdFire') return false;
    if (g.gunId !== undefined || g.hp <= 0 || g.readyRounds===0) return false;
    if (g.crewIds) g.crew = stationedCrew(w,g);
    if (g.crew <= 0 || c.status === 'rout' || g.captured) return false;
    // 射界外的请求计数并返回。
    const targetAng = Math.atan2(t.y - g.y, t.x - g.x);
    const diff = Math.abs(angleDiffRad(g.aim, targetAng));
    if (diff > MAX_GUN_ARC + 1e-5) {
        w.artilleryStats.arcViolations++;
        return false;
    }
    const crewScale = 6 / Math.max(1, g.crew);
    if (g.crew < 6) w.artilleryStats.slowedReloads++;
    const risk=w.generals[c.faction]?.trait==='aggressive'?.15:w.generals[c.faction]?.trait==='cautious'?0:.05;
    const d = dist(g, t);
    if (d < CANISTER) {
        const dx=(t.x-g.x)/Math.max(1,d),dy=(t.y-g.y)/Math.max(1,d);
        // 霰弹锥里有友军就不打。
        let friends=0;
        for(let s=30;s<d+40;s+=30)w.hash.visit(g.x+dx*s,g.y+dy*s,18+s*.13,u=>{if(u.faction===g.faction&&u.company!==g.company)friends++;});
        if(friends>risk*10){w.ballistics.discipline.heldFire++;g.cooldown=20;return false;}
        g.pose='recoil';g.firedAt=w.tick;emit(w,'fire',g,dx,dy,true);
        w.ballistics.canister(w,g,c,t.x,t.y);
        g.cooldown=Math.round(w.rng.int(150,190)*crewScale);
        g.reloadWork=g.cooldown*g.crew; g.readyRounds=(g.readyRounds??readyRack)-1;
        return true;
    }
    if(g.aimTarget!==t.id || Math.hypot(t.x-g.aimX,t.y-g.aimY)>150){
        g.aimTarget=t.id;g.aimX=t.x;g.aimY=t.y;g.shotsOnTarget=0;
        const baseErr = Math.max(120, Math.round(d * 0.08));
        g.rangeError=(w.rng.next()<.5?-1:1)*w.rng.int(baseErr, Math.round(baseErr * 1.9))*(w.weather==='fog'?2:1);
    }
    for(const o of c.members)if(o.hp>0 && o.shotsOnTarget>0 && o.aimTarget===t.id && Math.hypot(t.x-o.aimX,t.y-o.aimY)<=150 && Math.abs(o.rangeError)<Math.abs(g.rangeError))g.rangeError=o.rangeError;
    const lx=(t.x-g.x)/d, ly=(t.y-g.y)/d;
    const lateral=(w.rng.next()+w.rng.next()-1)*(15+d*.032)*(g.shotsOnTarget<2?1.8:1);
    const ax=t.x+lx*g.rangeError-ly*lateral, ay=t.y+ly*g.rangeError+lx*lateral;
    const dd=Math.max(1,Math.hypot(ax-g.x,ay-g.y)),dx=(ax-g.x)/dd,dy=(ay-g.y)/dd;

    // I1：榴弹炮（howitzer）高抛物线越过友军，只检查落点 150px 内有无友军
    if (c.variant === 'howitzer') {
        const hAx = t.x + lx * g.rangeError * 1.35 - ly * lateral * 1.35;
        const hAy = t.y + ly * g.rangeError * 1.35 + lx * lateral * 1.35;
        const hDd = Math.max(1, Math.hypot(hAx - g.x, hAy - g.y)), hDx = (hAx - g.x) / hDd, hDy = (hAy - g.y) / hDd;
        let nearFriend = 0;
        w.hash.visit(hAx, hAy, 150, u => { if (u.faction === g.faction && u.company !== g.company) nearFriend++; });
        if (nearFriend > 0) { w.ballistics.discipline.heldFire++; g.cooldown = 25; return false; }
        g.pose = 'recoil'; g.firedAt = w.tick; g.rangeError *= w.weather === 'fog' ? .7 : .55; g.shotsOnTarget++;
        w.ballistics.countShell();
        w.rounds.push({
            x: g.x, y: g.y, tx: hAx, ty: hAy, dx: hDx, dy: hDy, age: 0, duration: Math.max(12, Math.ceil(hDd / 45)),
            roll: 0, rolled: 0, speed: 0, gun: g, faction: g.faction, company: c.id,
            apex: Math.min(9, 2.2 + hDd * 0.004), energy: 1, hit: new Set([g.id]), touched: [], lastH: 1,
            shell: true, fuse: w.rng.int(30, 60), landed: false
        });
        emit(w, 'fire', g, hDx, hDy, true);
        g.cooldown = Math.round(w.rng.int(365, 435) * crewScale);
        g.reloadWork=g.cooldown*g.crew; g.readyRounds=(g.readyRounds??readyRack)-1;
        return true;
    }

    let roll=(w.weather==='rain'?140:420);
    if (behindCrest(ax, ay, t.faction)) roll*=.3;
    // 射击纪律：低空段或弹跳走廊经过己方部队，就不开这一炮，交给炮兵连换目标。
    if(endangersFriends(w,g,ax,ay,roll,dx,dy,risk)){w.ballistics.discipline.heldFire++;g.cooldown=25;return false;}
    g.pose='recoil';g.firedAt=w.tick;g.rangeError*=w.weather==='fog'?.7:.55;g.shotsOnTarget++;
    if (behindCrest(ax, ay, t.faction) && w.tick-([...w.news].reverse().find(n=>n.text.includes('炮弹砸在山脊'))?.tick??-1000)>900)
        w.say('炮弹砸在山脊上，没能弹过去',g.faction,ax,ay,1);
    w.ballistics.countRound();
    w.rounds.push({ x: g.x, y: g.y, tx: ax, ty: ay, dx, dy, age: 0, duration: Math.max(6, Math.ceil(dd / 60)), roll, rolled: 0, speed: 24,
        gun: g, faction: g.faction, company: c.id, apex: apexOf(dd), energy: 1, hit: new Set([g.id]), touched: [], lastH: 1 });
    emit(w, 'fire', g, dx, dy, true);
    g.cooldown = Math.round(w.rng.int(335,405)*crewScale);
    g.reloadWork=g.cooldown*g.crew; g.readyRounds=(g.readyRounds??readyRack)-1;
    return true;
}
export function roundPosition(r: Round, alpha = 0) {
    if (r.age + alpha < r.duration) {
        const t = Math.min(1, (r.age + alpha) / r.duration);
        return { x: r.x + (r.tx - r.x) * t, y: r.y + (r.ty - r.y) * t, h: flightHeight(t, r.apex) * 1.6 + .15 };
    }
    if (r.shell) return { x: r.tx, y: r.ty, h: 0.15 };
    const s = Math.min(r.roll, r.rolled + r.speed * alpha);
    return { x: r.tx + r.dx * s, y: r.ty + r.dy * s, h: .2 + bounceHeight(s, r.roll, r.energy) * 1.6 };
}
/** 推进所有实心弹与榴弹：实心弹低空段与跳弹掠过人群；榴弹落地冒烟后经 30～60 tick 引信爆炸飞散破片。 */
export function resolveRounds(w: SimWorld) {
    for (let i = w.rounds.length - 1; i >= 0; i--) {
        const r = w.rounds[i];
        r.age++;
        if (r.shell) {
            if (r.age < r.duration) continue;
            if (!r.landed) {
                r.landed = true;
                emit(w, 'shell', r.gun, r.dx, r.dy, true, r.tx, r.ty);
                continue;
            }
            r.fuse = (r.fuse ?? 0) - 1;
            if (r.fuse <= 0) {
                emit(w, 'burst', r.gun, 0, 0, true, r.tx, r.ty);
                w.artilleryStats.shellExplosions++;
                w.ballistics.shellBurst(w, r, r.tx, r.ty);
                w.rounds.splice(i, 1);
            }
            continue;
        }
        if (r.age <= r.duration) {
            const t0=(r.age-1)/r.duration,t1=Math.min(1,r.age/r.duration);
            const h0=flightHeight(t0,r.apex),h1=flightHeight(t1,r.apex);
            if(Math.min(h0,h1)<1.8)w.ballistics.sweep(w,r,r.x+(r.tx-r.x)*t0,r.y+(r.ty-r.y)*t0,r.x+(r.tx-r.x)*t1,r.y+(r.ty-r.y)*t1,h0,h1);
            if (r.age === r.duration) emit(w, 'impact', r.gun, r.dx, r.dy, true, r.tx, r.ty);
            continue;
        }
        const s0 = r.rolled, step = Math.min(r.speed, r.roll - r.rolled);
        r.rolled += step; r.speed *= .985;
        const ha=bounceHeight(s0,r.roll,r.energy),hb=bounceHeight(r.rolled,r.roll,r.energy);
        w.ballistics.sweep(w,r,r.tx+r.dx*s0,r.ty+r.dy*s0,r.tx+r.dx*r.rolled,r.ty+r.dy*r.rolled,Math.min(ha,hb),Math.min(ha,hb));
        const px = r.tx + r.dx * r.rolled, py = r.ty + r.dy * r.rolled;
        if(Math.floor(r.rolled/140)>Math.floor(s0/140))emit(w,'bounce',r.gun,r.dx,r.dy,true,px,py);
        if (r.rolled >= r.roll || r.speed < 5 || r.energy <= 0 || px < 0 || py < 0 || px >= WIDTH || py >= HEIGHT) w.rounds.splice(i, 1);
    }
}
