import {artillery as isArtillery, guard as isGuard, mounted as isMounted, standard as isStandard} from './units/abilities';
import type { Soldier, BattleEvent, Company } from './arenaTypes';
import {commandIntent} from './commands';
import type { SimWorld } from './world';
import { behindCrest } from './maps';
import { cavalryImpactMult } from './cavalry';

export { CANISTER, gunRange, angleDiffRad, gunFire, roundPosition, resolveRounds } from './artillery';

import {RANGE} from './scale';
export const MUSKET=RANGE.effective;
export const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

export function emit(w: SimWorld, type: BattleEvent['type'], u: Soldier, dx: number, dy: number, explosive: boolean, x = u.x, y = u.y) {
    const e:BattleEvent={type,x,y,dx,dy,explosive,unitId:u.id,kind:u.kind,faction:u.faction};
    w.events.push(e);return e;
}
/** 士气打击。士气是这场斗蛐蛐的核心：大部分连队不是被杀光，而是被吓跑。 */
export function shake(c: Company, amount: number) {
    if (c.status === 'gone') return;
    c.morale = Math.max(0, c.morale - amount);
}
export function damage(w: SimWorld, u: Soldier, amount: number, dx: number, dy: number, explosive: boolean, by: Company | null, fromMelee = false) {
    if (u.hp <= 0) return false;

    u.hp = Math.max(0, u.hp - amount); u.hitAt = w.tick;
    emit(w, 'hit', u, dx, dy, explosive);
    if (u.hp > 0) return false;
    if(u.gunId!==undefined && w.units[u.gunId].crewIds?.every(id=>w.units[id].hp<=0))
        w.artilleryStats.silencedGuns++;
    u.diedAt=w.tick;u.moving = false; u.vx = 0; u.vy = 0;
    w.alive[u.faction]--; w.dead[u.faction]++;
    emit(w, 'death', u, dx, dy, explosive);
    const c = w.companies[u.company];
    c.ammo-=u.ammo;c.alive--;c.losses++;c.recentLosses.push(w.tick);if(!c.alive){c.order='hold';c.forced=-1;}
    const lost = 1 - c.alive / c.peak;
    shake(c, (isArtillery(c) ? 42 : isGuard(c) ? 32 : 40) / Math.max(6, c.peak) * (1 + lost * 1.05));
    if (isStandard(u) && --c.colors === 0 && c.alive > 3) {
        shake(c, 12);
        if (isGuard(c) || (w.tick > 900 && w.rng.next() < .2)) w.say(`${c.name}的军旗倒下了`, c.faction, u.x, u.y, 1);
    }
    if (by && by.faction!==u.faction) by.kills++;
    if (u.general) w.generalDown(u,explosive?'炮弹':'骑兵');
    return true;
}
/** 营级齐射窗口：同一批射手严格落在同一个 3 tick 窗口内开火（无随机延迟）。 */
export function battalionFireWindow(w: SimWorld, c: Company, t: Company, shooters: Soldier[], mode: Company['fireMode'], battalionId: number, guardFirstVolley: boolean) {
    if (!w.autoFire || commandIntent(c)?.fireMode === 'holdFire') return;
    if(c.disordered){
        shooters=shooters.filter(u=>u.downUntil===undefined).slice(0,1);
        mode='free';
    }
    if (!shooters.length || c.ammo <= 0 || c.status === 'rout') return;
    c.fireMode = mode;
    c.target = t.id;
    c.volleys++;
    if (c.firingSince < 0) { c.firingSince = w.tick; c.firstVolleyAt = w.tick; }
    for (const u of shooters) {
        u.fireAt = mode === 'free' ? w.tick + 1 : w.tick + 1 + (u.slot % 3);
        u.shotTarget = t.id;
    }
    t.underFire = w.tick + 90;
    const losing = c.losses > Math.max(1, c.kills) * 1.3;
    shake(c, 0.06 * (losing ? 1.5 : 1));
    shake(t, (guardFirstVolley ? 0.30 : 0.16) * (t.formation === 'column' ? 0.7 : 1) * (t.losses > Math.max(1, t.kills) * 1.3 ? 1.5 : 1));
    if (battalionId >= 0) {
        const b = w.battalions[battalionId];
        if (b) c.smoke = Math.max(c.smoke, b.smoke);
    }
}
/** 散兵线自由射击（轻步兵 / 来复枪兵）：各自瞄准、自由开火。 */
export function skirmishFire(w: SimWorld, c: Company) {
    const intent = commandIntent(c);
    if (!w.autoFire || intent?.fireMode === 'holdFire' || c.ammo <= 0 || c.status === 'rout' || c.formation !== 'skirmish') return;
    const isRifle = c.variant === 'rifles';
    const effRange = isRifle ? RANGE.effective * 1.5 : RANGE.effective;
    // 选最近且可见的敌连；来复枪兵优先炮兵和军官在场的连
    let best: Company | null = null, bestScore = Infinity;
    for (const o of w.companies) {
        if (o.faction === c.faction || o.alive <= 0 || o.status === 'gone' || o.line === 5) continue;
        const d = dist(c, o);
        if (d > effRange || !w.sight.canSee(w, c, o)) continue;
        if (d > 260 && behindCrest(o.x, o.y, o.faction)) continue;
        if (o.id === c.forced && intent?.movement === 'attack') { best = o; break; }
        let s = d;
        if (isRifle && isArtillery(o)) s *= 0.65;
        if (o.status === 'rout') s *= 1.6;
        if (s < bestScore) { bestScore = s; best = o; }
    }
    if (!best) { c.reloadAt = w.tick + 12; return; }
    if (intent?.fireMode && intent.fireMode !== 'free') { volley(w,c,best); return; }
    const ready = c.members.filter(u => u.hp > 0 && u.ammo > 0 && !u.moving && u.loadedAt <= w.tick && u.fireAt <= w.tick);
    if (!ready.length) { c.reloadAt = w.tick + 6; return; }
    c.fireMode = 'free'; c.target = best.id;
    if (c.firingSince < 0) { c.firingSince = w.tick; c.firstVolleyAt = w.tick; }
    for (const u of ready) {
        u.fireAt = w.tick + 1;
        u.shotTarget = best.id;
    }
    for (const u of c.members) {
        if (Math.floor(u.slot / Math.max(1, c.files)) === 0) u.kneelUntil = w.tick + 10;
    }
    best.underFire = w.tick + 60;
    c.reloadAt = w.tick + 10;
}
/** 首轮齐射后切换到排或列射击。删除 2700 帧自动转自由射击与 rng(0,35) 随机延迟。 */
export function volley(w:SimWorld,c:Company,t:Company,close=false){
    const order=commandIntent(c)?.fireMode;
    if(!w.autoFire || order==='holdFire' || c.localDrill || c.ammo<=0 || c.status==='rout' || w.battalions[c.battalion]?.fireAtWill===false || w.battalions[c.battalion]?.wheeling)return;
    if(c.disordered){
        const ready=c.members.find(u=>u.hp>0 && !u.downUntil && u.ammo>0 && !u.moving && u.loadedAt<=w.tick && u.fireAt<w.tick);
        if(ready)battalionFireWindow(w,c,t,[ready],'free',c.battalion,false);
        return;
    }
    // 近卫掷弹兵沉着射击：首轮齐射前 > 600px 不开火（非近距冲锋齐射）
    if(isGuard(c) && !close && c.firingSince<0 && dist(c,t)>600)return;
    // 射击纪律：目标连里混着己方士兵（正在白刃或骑兵冲进去了），整连不向它开火。
    let mixed=false;const reach=Math.max(40,t.files*7+20);
    w.hash.visit(t.x,t.y,reach,o=>{if(!mixed&&o.faction===c.faction)mixed=true;});
    if(mixed){w.ballistics.discipline.heldFire++;c.reloadAt=w.tick+15;return;}
    const first=c.firingSince<0;
    const lowAmmo=c.ammo < Math.max(1, c.peak * 40) * 0.25;
    const officer=w.units[c.officerId??-1];
    const mode=!officer || officer.hp<=0 ? 'free' : order==='volley'?'first':order ?? (first?'first':(c.status==='shaken'||lowAmmo||c.formation==='square'||c.formation==='skirmish')?'free':c.faction===1?'platoon':'rank');
    const groups=mode==='platoon'?2:c.ranks;
    const dx=t.x-c.x,dy=t.y-c.y,side=-dx*c.hy+dy*c.hx;
    const facing=(dx*c.hx+dy*c.hy)/Math.max(1,Math.hypot(dx,dy));
    // 方阵只有朝向敌人的那几面开火，不能隔着方阵内部打到对面的自己人。
    const faceToward=(u:Soldier)=>c.formation!=='square' || ((u.x-c.x)*dx+(u.y-c.y)*dy)/Math.max(1,Math.hypot(u.x-c.x,u.y-c.y)*Math.hypot(dx,dy))>.45;
    const canTurn=(u:Soldier)=>!close || facing>=.5 || (facing<-.707 ? u.slot>=Math.max(0,c.capacity-c.files) : (side>0 ? u.slot%c.files>=c.files/2 : u.slot%c.files<c.files/2));
    const shooters=c.members.filter(u=>u.hp>0 && !u.duel && !u.drillPose && u.ammo>0 && !u.moving && u.loadedAt<=w.tick && u.fireAt<=w.tick &&
        (c.formation!=='column' || u.slot<c.files*2) && canTurn(u) && faceToward(u));
    const groupOf=(u:Soldier)=>mode==='platoon'?Math.min(1,Math.floor(u.slot%c.files*2/c.files)):Math.floor(u.slot/c.files)%c.ranks;
    let group=c.nextGroup%groups;
    if(shooters.length && !shooters.some(u=>groupOf(u)===group))group=groupOf(shooters[0]);
    const ready=shooters.filter(u=>first || mode==='free' || groupOf(u)===group);
    if(!ready.length){c.reloadAt=w.tick+6;return;}
    if(!close && !first && mode==='rank' && !shooters.some(u=>groupOf(u)!==group) && c.members.some(u=>u.hp>0 && u.ammo>0 && groupOf(u)!==group && (c.formation!=='column'||u.slot<c.files*2)) && w.tick-c.firstVolleyAt>110){
        c.reloadAt=w.tick+6;return;
    }
    c.fireMode=mode;c.target=t.id;
    if(first){c.firingSince=w.tick;c.firstVolleyAt=w.tick;}
    const cycle=Math.round(86*(isGuard(c)?.9:1)*(1+.15*c.fatigue+(w.weather==='rain'?.15:0)));
    if(mode==='free'){
        c.volleys++;
        for(const u of ready){u.fireAt=w.tick+1;u.shotTarget=t.id;}
    } else if(ready.length) {
        const aimAt=w.tick+15, releaseAt=aimAt+(isGuard(c)?15:24);
        c.localDrill={aimAt,releaseAt,target:t.id,officer:officer.id,shooters:ready.map(u=>u.id),mode};
        for(const u of ready)u.drillPose='present';
        companyCue(w,c,officer,'present');
    }
    for(const u of c.members){
        const rank=Math.floor(u.slot/c.files)%c.ranks;
        if((first && rank===0)||(!first && rank<group))u.kneelUntil=w.tick+12;
    }
    c.nextGroup=(group+1)%groups;c.reloadAt=w.tick+(first?cycle:mode==='free'?12:Math.max(12,Math.round(cycle/groups)));
    t.underFire=w.tick+90;
    const losing=c.losses>Math.max(1,c.kills)*1.3;
    shake(c,.06*(losing?1.5:1));shake(t,.18*(t.formation==='column'?.7:1)*(t.losses>Math.max(1,t.kills)*1.3?1.5:1));
}
function companyCue(w:SimWorld,c:Company,officer:Soldier,order:'present'|'fire'){
    officer.commandUntil=w.tick+5;
    Object.assign(emit(w,'order',officer,c.hx,c.hy,false),{order,battalion:c.battalion,company:c.id});
}

export function progressCompanyDrill(w:SimWorld,c:Company){
    const p=c.localDrill!;
    if(w.tick!==p.aimAt && w.tick<p.releaseAt)return;
    if(p.seen===w.tick)return;
    p.seen=w.tick;
    const officer=w.units[p.officer],b=w.battalions[c.battalion];
    const valid=w.autoFire && commandIntent(c)?.fireMode!=='holdFire' && officer.hp>0 && c.status!=='rout' && !c.engaged && !b?.wheeling && b?.fireAtWill!==false;
    let released=0;
    for(const id of p.shooters){
        const u=w.units[id];
        if(!valid || u.hp<=0 || u.moving || u.ammo<=0 || u.duel){u.drillPose=undefined;continue;}
        if(w.tick===p.aimAt){
            if(u.drillPose==='present')u.drillPose=u.slot<c.files?'kneelAim':'aim';
        }else if(u.drillPose==='aim' || u.drillPose==='kneelAim'){
            u.kneelUntil=u.drillPose==='kneelAim'?w.tick+5:0;
            u.fireAt=w.tick+1+u.slot%3;u.shotTarget=p.target;released++;
        }else u.drillPose=undefined;
    }
    if(w.tick<p.releaseAt && valid)return;
    if(released){c.volleys++;c.fireMode=p.mode;companyCue(w,c,officer,'fire');}
    c.localDrill=undefined;
}

/** 选一名瞄准对象：来复枪兵优先瞄准军官和炮手，其他优先前两排近处敌兵。 */
function pickAim(w:SimWorld,u:Soldier,c:Company,t:Company){
    if(c.variant==='rifles'){
        const prio=t.members.find(v=>v.hp>0 && (v.officer || isArtillery(v)));
        if(prio)return prio;
    }
    const front=t.formation==='line'?t.files*2:t.members.length;
    let best:Soldier|null=null,bd=Infinity;
    for(let i=0;i<4;i++){
        const v=t.members[w.rng.int(0,Math.max(0,Math.min(t.members.length,front)-1))];
        if(!v||v.hp<=0)continue;
        const d=(v.x-u.x)**2+(v.y-u.y)**2;
        if(d<bd){bd=d;best=v;}
    }
    if(!best)for(const v of t.members)if(v.hp>0){best=v;break;}
    return best;
}
/** 综合散布系数：硝烟、疲劳、动摇、射击模式、天气与兵种训练。越大越散。 */
function spreadOf(w:SimWorld,c:Company,t:Company){
    const ownSmoke=c.battalion>=0?Math.max(c.smoke,w.battalions[c.battalion]?.smoke??0):c.smoke;
    const enemySmoke=t.battalion>=0?Math.max(t.smoke,w.battalions[t.battalion]?.smoke??0):t.smoke;
    const guardFirst=isGuard(c) && c.fireMode==='first';
    const rifleMult=c.variant==='rifles'?.6:1;
    return (1+.8*ownSmoke+.35*enemySmoke)*(1+.4*c.fatigue)*(c.status==='shaken'?1.5:1)
        *(guardFirst?.75:c.fireMode==='first'?.82:c.fireMode==='free'?1.25:1)
        *(isGuard(c)?.85:1)*rifleMult*(w.weather==='rain'?1.12:1);
}
export function shoot(w:SimWorld,u:Soldier,c:Company){
    const t=w.companies[u.shotTarget];
    if(!w.autoFire || commandIntent(c)?.fireMode==='holdFire' || !t || !w.sight.canSee(w,c,t) || t.status==='gone' || c.status==='rout' || u.moving || u.ammo<=0 || c.assaultStage==='rush')return;
    const aim=pickAim(w,u,c,t);if(!aim)return;
    // 射击纪律：火线上有站立的友军就不开火（新兵偶尔会失误照开）。
    const kneeling=u.kneelUntil>w.tick;
    if(w.ballistics.meleeNear(w,u,aim.x,aim.y)){w.ballistics.discipline.heldFire++;u.fireAt=-1;return;}
    const spread=spreadOf(w,c,t);
    if(w.ballistics.laneBlocked(w,u,aim.x,aim.y,kneeling?.72:1,spread)){
        if(w.rng.next()>(c.status==='shaken'?.001:.0002)){w.ballistics.discipline.heldFire++;u.fireAt=-1;return;}
        w.ballistics.discipline.ignored++;
    }
    c.idleSince=undefined;
    u.ammo--;c.ammo--;u.shotsFired++;
    const rifleReload=c.variant==='rifles'?1.6:1;
    u.loadedAt=w.tick+Math.round(w.rng.int(156,176)*rifleReload*(isGuard(c)?.9:1)*(1+.15*c.fatigue+(w.weather==='rain'?.15:0)+(u.shotsFired>15?.15:0)));
    c.smoke=Math.min(1,c.smoke+.04);
    const dx=aim.x-u.x,dy=aim.y-u.y,d=Math.max(1,Math.hypot(dx,dy));
    u.firedAt=w.tick;u.pose='aim';
    if(w.weather==='rain' && w.rng.next()<.3)return;
    const fire=emit(w,'fire',u,dx/d,dy/d,false);
    if(c.battalion>=0)fire.battalion=c.battalion;
    fire.shotDist=d; fire.formation=c.formation;
    const shot=w.ballistics.musket(w,u,c,aim,spread);
    fire.endX=shot.x;fire.endY=shot.y;fire.struck=shot.struck;
    w.events.push({type:'tileImpact',kind:u.kind,unitId:u.id,faction:u.faction,x:shot.x,y:shot.y,dx:0,dy:0,explosive:false,struck:shot.struck});
}
/** 白刃战一击。骑兵砍阵线如切菜，撞方阵则寸步难行。 */
export function strike(w: SimWorld, u: Soldier, foe: Soldier) {
    const c = w.companies[u.company], fc = w.companies[foe.company];
    const dx = foe.x - u.x, dy = foe.y - u.y, d = Math.max(1, Math.hypot(dx, dy));
    emit(w, 'slash', u, dx / d, dy / d, false);
    let dmg = isMounted(u) ? w.rng.int(3, 9) : w.rng.int(4, 10);
    if (isMounted(u)) {
        // B2 动量冲击伤害 & E1/E2/E3 骑兵变体差异
        if (w.tick - c.chargeAt <= 50 && c.impactSpeed > 0) {
            dmg *= 1.35 * (c.impactSpeed / 235) * (c.impactSpeed < 140 ? 0.5 : 1.0);
        } else {
            dmg *= 0.65;
        }
        dmg *= cavalryImpactMult(c, isMounted(foe));
    }
    if (fc.status === 'rout') dmg *= 1.15;
    if (isGuard(u)) dmg *= 1.2;
    if (c.status === 'shaken') dmg *= .75;
    const killed = damage(w, foe, dmg, dx / d, dy / d, false, c, true);
    if (killed) w.ballistics.meleeKills++;
    u.cooldown = w.rng.int(92, 126);
    u.firedAt = w.tick;
}
