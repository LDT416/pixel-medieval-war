import {applyDamageChannelMultiplier} from './eldritch/eldritchUnits';
import type {DamageChannel} from './arenaTypes';
import {artillery as isArtillery, guard as isGuard, mounted as isMounted, standard as isStandard} from './units/abilities';
import type { AmmoMode, Soldier, BattleEvent, Company, Round } from './arenaTypes';
import {commandIntent} from './commands';
import type { SimWorld } from './world';
import { WIDTH, HEIGHT, behindCrest } from './maps';
import { cavalryImpactMult } from './cavalry';
import { BAYONET } from './ai/reflexConfig';
import { recordCompanyHit, notifyArtilleryLanding } from './ai/reflex';
import { DEFAULT_CREW_PER_GUN } from './artillery';

import {RANGE} from './scale';
export const MUSKET=RANGE.effective,CANISTER=RANGE.scatter;
export const gunRange = (w: SimWorld) => w.weather === 'fog' ? 1350 : RANGE.round;
export const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

/** 兵种有效火枪射程：来复枪 ×1.45，轻步兵 ×1.20，线列/近卫 1.0×。 */
export function effectiveMusketRange(c: Pick<Company, 'variant'>): number {
    if (c.variant === 'rifles') return Math.round(RANGE.effective * 1.45);
    if (c.variant === 'voltigeur') return Math.round(RANGE.effective * 1.20);
    return RANGE.effective;
}
function halfWidthApprox(c: Company): number {
    const effFiles = Math.max(1, c.files - 2 * c.margin);
    if (c.frontage && (c.formation === 'line' || c.formation === 'column' || c.formation === 'battery')) {
        const denom = Math.max(1, c.files - 1);
        return Math.max(12, c.frontage * 0.5 * Math.max(1, effFiles - 1) / denom);
    }
    return Math.max(12, (effFiles - 1) * 13 * 0.5);
}
/** 连队前缘/翼端到目标连最近边缘的有效射击距离（宽正面大横队进入射界即可停步开火）。 */
export function edgeDistanceToTarget(c: Company, t: Company): number {
    const centerDist = Math.hypot(t.x - c.x, t.y - c.y);
    return Math.max(0, centerDist - (halfWidthApprox(c) + halfWidthApprox(t)) * 0.45);
}
/** 统一解析当前连队的生效开火模式：优先尊重玩家显式命令，否则散兵默认自由开火，线列保持齐射/排射/列射。 */
export function effectiveFireMode(c: Company): 'free' | 'holdFire' | 'volley' | 'platoon' | 'rank' {
    const fm = commandIntent(c)?.fireMode;
    if (fm === 'holdFire') return 'holdFire';
    if (fm === 'free') return 'free';
    if (fm === 'volley' || fm === 'platoon' || fm === 'rank') return fm;
    if (c.fireMode === 'free' || c.formation === 'skirmish') return 'free';
    if (c.fireMode === 'platoon' || c.fireMode === 'rank') return c.fireMode;
    return 'volley';
}

export function emit(w: SimWorld, type: BattleEvent['type'], u: Soldier, dx: number, dy: number, explosive: boolean, x = u.x, y = u.y) {
    const e:BattleEvent={type,x,y,dx,dy,explosive,unitId:u.id,kind:u.kind,faction:u.faction};
    w.events.push(e);return e;
}
/** 士气打击。士气是这场斗蛐蛐的核心：大部分连队不是被杀光，而是被吓跑。 */
export function effectiveMoraleCap(c: Company): number {
    if (c.sanityProfile?.sanityLinkedToMorale === false) return c.base;
    const ratio = Math.max(0, Math.min(1, c.alive / Math.max(1, c.peak)));
    return c.base * (0.28 + 0.72 * Math.pow(ratio, 0.85));
}
export function shake(c: Company, amount: number, normalized = false) {
    if (c.status === 'gone') return;
    const sizeScale = !normalized && amount > 0 && amount <= 1.0 && c.peak > 36 ? 36 / c.peak : 1;
    const shieldMult = c.steadfastTicks && c.steadfastTicks > 0 ? 0.25 : 1;
    c.morale = Math.max(0, c.morale - amount * sizeScale * shieldMult * (c.sanityProfile?.sanityLinkedToMorale === false ? .08 : 1));
}
export function damage(w: SimWorld, u: Soldier, amount: number, dx: number, dy: number, explosive: boolean, by: Company | null, fromMelee = false, channel?: DamageChannel) {
    if (u.hp <= 0) return false;
    if (w.hasEldritch) {
        const target = w.companies[u.company];
        channel ??= fromMelee ? 'melee' : by?.damageChannel ?? (explosive ? 'explosive' : 'kinetic');
        amount = applyDamageChannelMultiplier(target, amount, channel, explosive);
        if (channel === 'silver_blessed' && target.sanityProfile?.fearAuraRadius) target.suppressedUntil = w.tick + 90;
        if (target.scaleTier === 'titan') {
            if (amount >= u.hp) w.say('黑泥塌陷，千眼同时熄灭。修格斯已被击杀！', u.faction, u.x, u.y, 3);
            else if (u.hp > 2100 && u.hp - amount <= 2100) w.say('修格斯裂开了第二张巨口。旧日巨兽陷入狂暴！', u.faction, u.x, u.y, 3);
        }
    }
    // R6-02 K1 & K5：记录攻击来源连与来向角；炮弹/爆炸命中时标记炮击威胁时间戳
    if (by && by.faction !== u.faction) {
        recordCompanyHit(w, w.companies[u.company], by);
    }
    if (!fromMelee && (!by || by.faction !== u.faction)) {
        const hitCo = w.companies[u.company];
        hitCo.underFire = Math.max(hitCo.underFire, w.tick + 240);
    }
    if (explosive && (!by || by.faction !== u.faction)) {
        w.companies[u.company].artilleryThreatAt = w.tick;
    }
    // 物理火炮实体与独立炮兵个体彻底解耦：此处只扣除火炮本体结构耐久，炮手独立受弹道与白刃判定

    u.hp = Math.max(0, u.hp - amount); u.hitAt = w.tick;
    const hit = emit(w, 'hit', u, dx, dy, explosive);
    if (channel) hit.damageChannel = channel;
    if (u.hp > 0) return false;
    u.diedAt=w.tick;u.moving = false; u.vx = 0; u.vy = 0;
    w.alive[u.faction]--; w.dead[u.faction]++;
    emit(w, 'death', u, dx, dy, explosive);
    if (isArtillery(u)) {
        w.artillery.onCannonWrecked(w, u, dx, dy, by);
    }
    const c = w.companies[u.company];
    c.ammo-=u.ammo;c.alive--;c.losses++;c.recentLosses.push(w.tick);if(!c.alive){c.order='hold';c.forced=-1;}
    const lost = 1 - c.alive / Math.max(1, c.peak);
    const lossShockMult = lost > 0.80 ? 3.0 : lost > 0.65 ? 2.1 : lost > 0.45 ? 1.45 : 1;
    const grandChargeShock = fromMelee && by && w.isCommanderOrderActive(by.faction, 'grand_charge') ? 1.25 : 1;
    shake(c, (isArtillery(c) ? 42 : isGuard(c) ? 32 : 40) / Math.max(6, c.peak) * (1 + lost * 1.05) * lossShockMult * grandChargeShock, true);
    if (isStandard(u) && --c.colors === 0 && c.alive > 3) {
        shake(c, 12);
        if (isGuard(c) || (w.tick > 900 && w.rng.next() < .2)) w.say(`${c.name}的军旗倒下了`, c.faction, u.x, u.y, 1);
    }
    if (by && by.faction!==u.faction) by.kills++;
    if (u.general) w.generalDown(u,explosive?'炮弹':'骑兵');
    return true;
}
/** 指挥员口令“举枪—瞄准—放！”真实前置瞄准时长（tick）：全列停步端枪瞄准后再齐射出膛。 */
export const VOLLEY_AIM_TICKS = 22;
export const FREE_AIM_TICKS = 10;
/** 全面战争滑膛枪装弹基础周期（30 TPS：普通线列 9.5~11.17s，近卫 ×0.80 约 7.6~8.9s，来复枪 ×1.16 约 11.0~13.0s）。 */
export const MUSKET_RELOAD_MIN = 285;
export const MUSKET_RELOAD_MAX = 335;
export const BASE_RELOAD_CYCLE = 310;
export const GUARD_RELOAD_MULT = 0.80;
export const RIFLE_RELOAD_MULT = 1.16;

/** 营级齐射窗口：指挥员下令先举枪瞄准（VOLLEY_AIM_TICKS），随后同一批射手严格落在同一个 3 tick 窗口内齐射。 */
export function battalionFireWindow(w: SimWorld, c: Company, t: Company, shooters: Soldier[], mode: Company['fireMode'], battalionId: number, guardFirstVolley: boolean) {
    if (!w.autoFire || commandIntent(c)?.fireMode === 'holdFire') return;
    if (!shooters.length || c.ammo <= 0 || c.status === 'rout') return;
    c.fireMode = mode;
    c.target = t.id;
    c.volleys++;
    if (c.firingSince < 0) { c.firingSince = w.tick; c.firstVolleyAt = w.tick; }
    const aimLead = mode === 'free' ? FREE_AIM_TICKS : VOLLEY_AIM_TICKS;
    if (mode !== 'free') {
        const officer = c.members.find(u => u.hp > 0 && u.officer) ?? shooters[0];
        if (officer) {
            if (officer.officer && officer.loadedAt <= w.tick) officer.commandUntil = w.tick + 18;
            emit(w, 'drum', officer, 0, 0, false, c.x, c.y);
        }
    }
    for (const u of shooters) {
        u.fireAt = w.tick + aimLead + (mode === 'free' ? (u.slot % 4) : (u.slot % 3));
        u.shotTarget = t.id;
        u.moving = false;
        u.vx = 0;
        u.vy = 0;
        u.presentUntil = w.tick + Math.min(8, Math.max(4, Math.floor(aimLead * 0.4)));
        u.pose = 'present';
    }
    t.underFire = Math.max(t.underFire, w.tick + aimLead + 240);
    const losing = c.losses > Math.max(1, c.kills) * 1.3;
    const volleyFrac = Math.min(1, shooters.length / Math.max(1, c.alive));
    shake(c, 0.06 * volleyFrac * (losing ? 1.5 : 1), true);
    shake(t, (guardFirstVolley ? 0.30 : 0.16) * volleyFrac * (t.formation === 'column' ? 0.7 : 1) * (t.losses > Math.max(1, t.kills) * 1.3 ? 1.5 : 1), true);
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
    const effRange = effectiveMusketRange(c);
    // 选最近且可见的敌连；来复枪兵优先炮兵和军官在场的连
    let best: Company | null = null, bestScore = Infinity;
    for (const o of w.companies) {
        if (o.faction === c.faction || o.alive <= 0 || o.status === 'gone' || o.line === 5) continue;
        const d = edgeDistanceToTarget(c, o);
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
    // 自由开火由 stepSoldierAI 按个体扇区即时调度；此处仅兜底尚未排期的空闲散兵
    const ready = c.members.filter(u => u.hp > 0 && u.ammo > 0 && !u.moving && u.loadedAt <= w.tick && u.fireAt <= w.tick);
    if (!ready.length) { c.reloadAt = w.tick + 6; return; }
    c.fireMode = 'free'; c.target = best.id;
    if (c.firingSince < 0) { c.firingSince = w.tick; c.firstVolleyAt = w.tick; }
    for (const u of ready) {
        u.fireAt = w.tick + 1;
        u.shotTarget = best.id;
    }
    for (const u of c.members) {
        if (Math.floor(u.slot / Math.max(1, c.files)) === 0) {
            u.kneelUntil = Math.max(u.kneelUntil, w.tick + 14, u.loadedAt > w.tick ? u.loadedAt : 0);
        }
    }
    best.underFire = Math.max(best.underFire, w.tick + 180);
    c.reloadAt = w.tick + 10;
}
/** 首轮齐射后切换到排或列射击。删除 2700 帧自动转自由射击与 rng(0,35) 随机延迟。 */
export function volley(w:SimWorld,c:Company,t:Company,close=false,forceEmergency=false){
    const fireOrder=commandIntent(c)?.fireMode;
    if(!w.autoFire || (!forceEmergency && fireOrder==='holdFire') || c.ammo<=0 || c.status==='rout')return;
    // 近卫掷弹兵沉着射击：首轮齐射前 > 600px 不开火（非近距冲锋齐射、非玩家主动进攻、且未被敌火力命中）
    if(isGuard(c) && !close && c.firingSince<0 && dist(c,t)>600 && c.hitLog.length<3 && commandIntent(c)?.movement!=='attack')return;
    // 射击纪律：目标连内部确实混入我方白刃/冲阵士兵时才整连停火，避免营内相邻横队连因间距近而误判禁射。
    const dTarget = dist(c, t);
    const reach = close ? Math.min(Math.max(24, t.ranks * 16 + 10), Math.max(18, dTarget - 36)) : Math.min(Math.max(28, t.ranks * 18 + 12), Math.max(20, dTarget - 36));
    const mixedFriends = w.hash.factionNear(t.x, t.y, reach, c.faction, true);
    if (mixedFriends.some(o => o.company !== c.id || c.engaged)) { w.ballistics.discipline.heldFire++; c.reloadAt = w.tick + 15; return; }
    const first=c.firingSince<0;
    const lowAmmo=c.ammo < Math.max(1, c.alive * 40) * 0.25;
    const effFireOrder = fireOrder === 'holdFire' ? undefined : fireOrder;
    const mode=effFireOrder==='volley'?'first':effFireOrder ?? (first?'first':(c.status==='shaken'||lowAmmo||c.formation==='square'||c.formation==='skirmish')?'free':c.faction===1?'platoon':'rank');
    const groups=mode==='platoon'?2:c.ranks;
    const dx=t.x-c.x,dy=t.y-c.y,side=-dx*c.hy+dy*c.hx;
    const facing=(dx*c.hx+dy*c.hy)/Math.max(1,Math.hypot(dx,dy));
    // 方阵只有朝向敌人的那几面开火，不能隔着方阵内部打到对面的自己人。
    const shooters=w.volleyShooters;
    shooters.length=0;
    let group=c.nextGroup%groups;
    let wantedReady=false,firstGroup=-1,multipleReady=false;
    const targetDistance=Math.hypot(dx,dy);
    const companyHalted = Math.hypot(c.vx, c.vy) < 12 && Math.hypot(c.gx - c.x, c.gy - c.y) <= 42;
    for(const u of c.members){
        if(u.hp<=0 || u.ammo<=0 || (!close && (!companyHalted || Math.hypot(u.vx, u.vy) >= 8) && u.moving) || u.loadedAt>w.tick || u.fireAt>w.tick ||
            (c.formation==='column' && u.slot>=c.files*2))continue;
        const uRank = Math.floor(u.slot / Math.max(1, c.files)) % Math.max(1, c.ranks);
        if ((mode === 'first' || mode === 'platoon' || mode === 'free') && c.ranks >= 4 && uRank >= 3) continue;
        if(close && facing<.5){
            const canTurn=facing<-.707 ? u.slot>=Math.max(0,c.capacity-c.files) :
                side>0 ? u.slot%c.files>=c.files/2 : u.slot%c.files<c.files/2;
            if(!canTurn)continue;
        }
        if(c.formation==='square' && ((u.x-c.x)*dx+(u.y-c.y)*dy) /
            Math.max(1,Math.hypot(u.x-c.x,u.y-c.y)*targetDistance)<=.45)continue;
        const g=mode==='platoon'?Math.min(1,Math.floor(u.slot%c.files*2/c.files)):Math.floor(u.slot/c.files)%c.ranks;
        if(firstGroup<0)firstGroup=g;
        if(g!==firstGroup)multipleReady=true;
        if(g===group)wantedReady=true;
        shooters.push(u);
    }
    if(!shooters.length){c.reloadAt=w.tick+6;return;}
    if(!wantedReady)group=firstGroup;
    c.fireMode=mode;c.target=t.id;c.volleys++;
    if(first){c.firingSince=w.tick;c.firstVolleyAt=w.tick;}
    const cycle=Math.round(BASE_RELOAD_CYCLE*(isGuard(c)?GUARD_RELOAD_MULT:1)*(1+.15*c.fatigue+(w.weather==='rain'?.15:0))*w.getVeteranReloadMult(c.faction));
    const aimLead = close ? 0 : mode === 'free' ? FREE_AIM_TICKS : VOLLEY_AIM_TICKS;
    if (!close && mode !== 'free') {
        const officer = c.members.find(u => u.hp > 0 && u.officer);
        if (officer && officer.loadedAt <= w.tick) officer.commandUntil = w.tick + 18;
    }
    const maxFiringRank = shooters.reduce((mx, s) => {
        const sg = mode === 'platoon' ? Math.min(1, Math.floor(s.slot % c.files * 2 / c.files)) : Math.floor(s.slot / c.files) % c.ranks;
        if (mode !== 'first' && mode !== 'free' && sg !== group) return mx;
        return Math.max(mx, Math.floor(s.slot / Math.max(1, c.files)) % Math.max(1, c.ranks));
    }, 0);
    for(const u of c.members){
        const rank=Math.floor(u.slot/c.files)%c.ranks;
        const uGroup=mode==='platoon'?Math.min(1,Math.floor(u.slot%c.files*2/c.files)):rank;
        const shouldKneel=mode==='first'||mode==='free'?rank<Math.min(2,maxFiringRank):mode==='platoon'?(uGroup===group && rank<Math.min(2,maxFiringRank)):(rank<group || (c.ranks>=3 && rank===0));
        if(shouldKneel){
            const minKneel=w.tick+aimLead+24;
            u.kneelUntil=Math.max(u.kneelUntil,minKneel,u.loadedAt>w.tick?u.loadedAt:0);
        }
    }
    let firedCount=0;
    for(const u of shooters){
        const g=mode==='platoon'?Math.min(1,Math.floor(u.slot%c.files*2/c.files)):Math.floor(u.slot/c.files)%c.ranks;
        if(mode!=='first' && mode!=='free' && g!==group)continue;
        firedCount++;
        u.fireAt=w.tick+aimLead+(mode==='free'?(u.slot%4):(u.slot%3));
        u.shotTarget=t.id;
        if(close){u.fireAt=-1;shoot(w,u,c,forceEmergency);}
        else{
            u.moving=false;u.vx=0;u.vy=0;
            u.presentUntil=w.tick+Math.min(8,Math.max(4,Math.floor(aimLead*0.4)));
            u.pose='present';
        }
    }
    c.nextGroup=(group+1)%groups;c.reloadAt=w.tick+(mode==='first'?VOLLEY_AIM_TICKS+cycle+16:mode==='free'?FREE_AIM_TICKS+8:Math.max(VOLLEY_AIM_TICKS+8,Math.round(cycle/groups)));
    t.underFire=Math.max(t.underFire,w.tick+aimLead+240);
    const losing=c.losses>Math.max(1,c.kills)*1.3;
    const volleyFrac=Math.min(1,firedCount/Math.max(1,c.alive));
    shake(c,.06*volleyFrac*(losing?1.5:1),true);shake(t,.18*volleyFrac*(t.formation==='column'?.7:1)*(t.losses>Math.max(1,t.kills)*1.3?1.5:1),true);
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
    const variantSpreadMult=c.variant==='rifles'?.58:c.variant==='voltigeur'?.78:1;
    return (1+.8*ownSmoke+.35*enemySmoke)*(1+.4*c.fatigue)*(c.status==='shaken'?1.5:1)
        *(guardFirst?.75:c.fireMode==='first'?.82:c.fireMode==='free'?1.25:1)
        *(isGuard(c)?.85:1)*variantSpreadMult*(w.weather==='rain'?1.12:1);
}
export function shoot(w:SimWorld,u:Soldier,c:Company,forceEmergency=false){
    // I2 / I1：自由开火（由 soldierAI 分帧轮询写入 u.freeAimId）或混入处理时优先瞄准士兵个体挑出的目标单兵
    let aim: Soldier | null = null;
    let t = w.companies[u.shotTarget];
    if (u.freeAimId !== undefined && u.freeAimId >= 0) {
        const chosen = w.units[u.freeAimId];
        u.freeAimId = -1;
        if (chosen && chosen.hp > 0 && !chosen.escaped && chosen.faction !== u.faction) {
            const chosenComp = w.companies[chosen.company];
            const dChosen = Math.hypot(chosen.x - u.x, chosen.y - u.y);
            if (chosenComp && dChosen <= effectiveMusketRange(c) + 40) {
                aim = chosen;
                t = chosenComp;
                u.shotTarget = chosen.company;
            }
        }
    }
    if(!w.autoFire || (!forceEmergency && commandIntent(c)?.fireMode==='holdFire') || !t || !w.sight.canSee(w,c,t) || t.status==='gone' || c.status==='rout' || u.moving || u.ammo<=0 || (c.assaultStage==='rush' && Math.hypot(c.vx,c.vy)>12))return;
    if (!aim) aim = pickAim(w,u,c,t);
    if(!aim)return;
    // 射击纪律：火线上有站立的友军就不开火（新兵偶尔会失误照开）。
    // I1 混入敌兵点射时，目标本身在我方队列内，放开 meleeNear 但仍严格受 laneBlocked 保护不误伤友军。
    const kneeling=u.kneelUntil>w.tick;
    const isIntruderShot = u.intruderFoe !== undefined && u.intruderFoe === aim.id;
    if(!isIntruderShot && w.ballistics.meleeNear(w,u,aim.x,aim.y)){w.ballistics.discipline.heldFire++;u.fireAt=-1;return;}
    const spread=spreadOf(w,c,t);
    const laneSpread = isIntruderShot ? 0.5 : spread;
    if(w.ballistics.laneBlocked(w,u,aim.x,aim.y,kneeling?.72:1,laneSpread)){
        if(isIntruderShot || w.rng.next()>(c.status==='shaken'?.001:.0002)){w.ballistics.discipline.heldFire++;u.fireAt=-1;return;}
        w.ballistics.discipline.ignored++;
    }
    u.ammo--;c.ammo--;u.shotsFired++;
    const rifleReload=c.variant==='rifles'?RIFLE_RELOAD_MULT:1;
    const reloadTicks=Math.round(w.rng.int(MUSKET_RELOAD_MIN,MUSKET_RELOAD_MAX)*rifleReload*(isGuard(c)?GUARD_RELOAD_MULT:1)*(1+.15*c.fatigue+(w.weather==='rain'?.15:0)+(u.shotsFired>15?.15:0))*w.getVeteranReloadMult(c.faction));
    u.loadedAt=w.tick+reloadTicks;
    u.reloadDuration=reloadTicks;
    if(kneeling && (u.kind==='line_infantry' || u.kind==='guard_grenadier')){
        // 跪射士兵保持单膝跪姿完成全程装弹，杜绝装弹中途闪起抽搐（kneelPopUpWhileLoading = 0）
        u.kneelUntil=Math.max(u.kneelUntil,u.loadedAt);
    }
    c.smoke=Math.min(1,c.smoke+.04);
    // 瞄准炮兵连时直接瞄准炮组内存活的真实独立炮手坐标（弹道射线会同时真实判定炮手与炮架）
    let aimX = aim.x, aimY = aim.y;
    if (isArtillery(aim)) {
        const aliveCrew = w.artillery.getCrew(aim.id).filter(m => m.alive && !m.escaped);
        if (aliveCrew.length > 0) {
            const pick = aliveCrew[w.rng.int(0, aliveCrew.length - 1)];
            aimX = pick.x;
            aimY = pick.y;
        }
    }
    const dx=aimX-u.x,dy=aimY-u.y,d=Math.max(1,Math.hypot(dx,dy));
    u.firedAt=w.tick;u.pose=kneeling?'kneelFire':'fire';
    if(w.weather==='rain' && w.rng.next()<.3)return;
    const fire=emit(w,'fire',u,dx/d,dy/d,false);
    if(c.battalion>=0)fire.battalion=c.battalion;
    fire.shotDist=d; fire.formation=c.formation;
    const aimPoint = (aimX === aim.x && aimY === aim.y) ? aim : { ...aim, x: aimX, y: aimY };
    const shot=w.ballistics.musket(w,u,c,aimPoint,spread);
    fire.endX=shot.x;fire.endY=shot.y;fire.struck=shot.struck;
    w.events.push({type:'tileImpact',kind:u.kind,unitId:u.id,faction:u.faction,x:shot.x,y:shot.y,dx:0,dy:0,explosive:false,struck:shot.struck});
}
/** 白刃战一击。骑兵砍阵线如切菜，撞方阵则寸步难行。 */
export function strike(w: SimWorld, u: Soldier, foe: Soldier) {
    const c = w.companies[u.company], fc = w.companies[foe.company];
    const dx = foe.x - u.x, dy = foe.y - u.y, d = Math.max(1, Math.hypot(dx, dy));
    emit(w, 'slash', u, dx / d, dy / d, false);
    // R6-02 K8：未上刺刀步兵用枪托格斗，命中与伤害均乘以 BAYONET.unfixedMeleeMult (0.6)
    const unfixedFoot = !isMounted(u) && !isArtillery(u) && c.bayonet !== 'fixed';
    if (unfixedFoot && w.rng.next() > BAYONET.unfixedMeleeMult) {
        u.cooldown = w.rng.int(62, 86);
        u.firedAt = w.tick;
        return;
    }
    let dmg = isMounted(u) ? w.rng.int(30, 50) : w.rng.int(36, 58);
    if (unfixedFoot) dmg *= BAYONET.unfixedMeleeMult;
    if (isMounted(u)) {
        // B2 动量冲击伤害 & E1/E2/E3 骑兵变体差异
        if (w.tick - c.chargeAt <= 50 && c.impactSpeed > 0) {
            dmg *= 1.35 * (c.impactSpeed / 235) * (c.impactSpeed < 140 ? 0.5 : 1.0);
        } else {
            dmg *= 0.65;
        }
        dmg *= cavalryImpactMult(c, isMounted(foe));
        if (fc.formation === 'square' && fc.formUntil <= w.tick && fc.status !== 'rout') {
            dmg *= c.variant === 'lancer' ? 0.45 : 0.28;
        }
    }
    if (c.variant === 'deep_one_pack') {
        dmg = w.rng.int(17, 27) * (w.tick - c.chargeAt < 50 ? 1.25 : 1);
    }
    if (fc.status === 'rout') dmg *= 1.25;
    if (isGuard(u)) dmg *= 1.25;
    if (c.status === 'shaken') dmg *= .75;
    const grandCharge = w.isCommanderOrderActive(c.faction, 'grand_charge');
    if (grandCharge) dmg *= 1.25;
    const vetMelee = w.getVeteranMeleeMult(c.faction);
    if (vetMelee !== 1) dmg *= vetMelee;
    // I3：记录近战受击来源，便于非白刃状态时附近 1 名同伴协助；孤立混入敌兵遭围刺时士气受创
    foe.meleeHitBy = u.id;
    foe.meleeHitAt = w.tick;
    if (fc.status !== 'rout' && (c.order === 'assault' || c.order === 'charge' || c.engaged || fc.order === 'assault')) {
        c.lastMelee = w.tick; c.contactId = fc.id;
        fc.lastMelee = w.tick; fc.contactId = c.id;
    }
    let killed = false;
    if (isArtillery(foe)) {
        // 冲入炮阵的白刃攻击直接砍杀离自己最近的独立炮手，而非拿刺刀/马刀去砍橡木车轮！
        const crewList = w.artillery.getCrew(foe.id);
        let targetCrew = null;
        let bestD = 72;
        for (const m of crewList) {
            if (!m.alive || m.escaped) continue;
            const md = Math.hypot(m.x - u.x, m.y - u.y);
            if (md < bestD) { bestD = md; targetCrew = m; }
        }
        if (targetCrew) {
            const cdx = targetCrew.x - u.x, cdy = targetCrew.y - u.y, cd = Math.max(1, Math.hypot(cdx, cdy));
            killed = w.artillery.damageCrewman(w, targetCrew, dmg, cdx / cd, cdy / cd, false, c, true);
        } else {
            killed = damage(w, foe, Math.round(dmg * 0.25), dx / d, dy / d, false, c, true);
        }
    } else {
        killed = damage(w, foe, dmg, dx / d, dy / d, false, c, true);
    }
    if (grandCharge && fc.status !== 'gone') shake(fc, 0.55);
    if (u.intruderFoe === foe.id && fc.alive <= 6) shake(fc, 14);
    if (killed) w.ballistics.meleeKills++;
    else if (!isMounted(foe) && !isArtillery(foe)) foe.recoilUntil = w.tick + 6;
    u.cooldown = w.rng.int(62, 86);
    u.firedAt = w.tick;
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
    if (!w.autoFire || commandIntent(c)?.fireMode === 'holdFire' || g.crew <= 0 || c.status === 'rout' || g.captured) return false;
    // G2 / G6 / J10：硬断言只能射击炮口方向 ±8° 以内的目标
    const targetAng = Math.atan2(t.y - g.y, t.x - g.x);
    const diff = Math.abs(angleDiffRad(g.aim, targetAng));
    if (diff > MAX_GUN_ARC + 1e-5) {
        throw new Error(`Artillery fired outside ±8° arc: ${(diff * 180 / Math.PI).toFixed(2)}°`);
    }
    const piece = w.artillery.getPiece(g.id);
    const nominalCrew = piece?.initialCrewCount ?? DEFAULT_CREW_PER_GUN;
    const crewScale = nominalCrew / Math.max(1, g.crew);
    if (g.crew < nominalCrew) w.artilleryStats.slowedReloads++;
    const risk=w.generals[c.faction]?.trait==='aggressive'?.15:w.generals[c.faction]?.trait==='cautious'?0:.05;
    const d = dist(g, t);
    const ammoMode: AmmoMode = commandIntent(c)?.ammoMode ?? c.ammoMode ?? 'auto';
    const grandBattery = w.isCommanderOrderActive(c.faction, 'grand_battery');
    const cdMult = (grandBattery ? 0.65 : 1) * w.getVeteranReloadMult(c.faction);
    const spreadMult = grandBattery ? 0.8 : 1;

    const wantScatter = ammoMode === 'scatter' || (ammoMode === 'auto' && d < CANISTER);
    if (wantScatter) {
        if (ammoMode === 'scatter' && d > CANISTER * 1.15) return false;
        const dx=(t.x-g.x)/Math.max(1,d),dy=(t.y-g.y)/Math.max(1,d);
        // 霰弹锥里有友军就不打。
        let friends=0;
        for(let s=30;s<d+40;s+=30)w.hash.visit(g.x+dx*s,g.y+dy*s,18+s*.13,u=>{if(u.faction===g.faction&&u.company!==g.company)friends++;});
        if(friends>risk*10){w.ballistics.discipline.heldFire++;g.cooldown=20;return false;}
        g.pose='recoil';g.firedAt=w.tick;emit(w,'fire',g,dx,dy,true);
        w.artillery.onCannonFired(w, g, c, 'cartridge_canister');
        w.ballistics.canister(w,g,c,t.x,t.y);
        const cd=Math.round(w.rng.int(180,220)*crewScale*cdMult);
        g.cooldown=cd;g.cooldownMax=cd;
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
    const effErr = g.rangeError * spreadMult;
    const effLat = lateral * spreadMult;
    const ax=t.x+lx*effErr-ly*effLat, ay=t.y+ly*effErr+lx*effLat;
    const dd=Math.max(1,Math.hypot(ax-g.x,ay-g.y)),dx=(ax-g.x)/dd,dy=(ay-g.y)/dd;

    // I1：榴弹炮（howitzer）或玩家手动切换爆破榴弹：高抛物线越过友军，只检查落点 150px 内有无友军
    const wantShell = ammoMode === 'shell' || (ammoMode === 'auto' && c.variant === 'howitzer');
    if (wantShell) {
        const isHowitzer = c.variant === 'howitzer';
        if (ammoMode === 'shell' && (d < 160 || (!isHowitzer && d > Math.min(gunRange(w), 3800)))) return false;
        const errFactor = isHowitzer ? 1.35 : 1.55;
        const hAx = t.x + lx * effErr * errFactor - ly * effLat * errFactor;
        const hAy = t.y + ly * effErr * errFactor + lx * effLat * errFactor;
        const hDd = Math.max(1, Math.hypot(hAx - g.x, hAy - g.y)), hDx = (hAx - g.x) / hDd, hDy = (hAy - g.y) / hDd;
        let nearFriend = 0;
        w.hash.visit(hAx, hAy, 150, u => { if (u.faction === g.faction && u.company !== g.company) nearFriend++; });
        if (nearFriend > 0) { w.ballistics.discipline.heldFire++; g.cooldown = 25; return false; }
        g.pose = 'recoil'; g.firedAt = w.tick; g.rangeError *= w.weather === 'fog' ? .7 : .55; g.shotsOnTarget++;
        w.artillery.onCannonFired(w, g, c, 'cartridge_shell');
        w.ballistics.countShell();
        w.rounds.push({
            x: g.x, y: g.y, tx: hAx, ty: hAy, dx: hDx, dy: hDy, age: 0, duration: Math.max(12, Math.ceil(hDd / 45)),
            roll: 0, rolled: 0, speed: 0, gun: g, faction: g.faction, company: c.id,
            apex: Math.min(9, 2.2 + hDd * 0.004), energy: 1, hit: new Set([g.id]), touched: [], lastH: 1,
            shell: true, fuse: w.rng.int(30, 60), landed: false
        });
        emit(w, 'fire', g, hDx, hDy, true);
        const cd = Math.round(w.rng.int(isHowitzer ? 420 : 450, isHowitzer ? 480 : 520) * crewScale * cdMult);
        g.cooldown = cd; g.cooldownMax = cd;
        return true;
    }

    let roll=(w.weather==='rain'?140:420);
    if (behindCrest(ax, ay, t.faction)) roll*=.3;
    // 射击纪律：低空段或弹跳走廊经过己方部队，就不开这一炮，交给炮兵连换目标。
    if(endangersFriends(w,g,ax,ay,roll,dx,dy,risk)){w.ballistics.discipline.heldFire++;g.cooldown=25;return false;}
    g.pose='recoil';g.firedAt=w.tick;g.rangeError*=w.weather==='fog'?.7:.55;g.shotsOnTarget++;
    w.artillery.onCannonFired(w, g, c, 'cartridge_ball');
    if (behindCrest(ax, ay, t.faction) && w.tick-([...w.news].reverse().find(n=>n.text.includes('炮弹砸在山脊'))?.tick??-1000)>900)
        w.say('炮弹砸在山脊上，没能弹过去',g.faction,ax,ay,1);
    w.ballistics.countRound();
    w.rounds.push({ x: g.x, y: g.y, tx: ax, ty: ay, dx, dy, age: 0, duration: Math.max(6, Math.ceil(dd / 60)), roll, rolled: 0, speed: 24,
        gun: g, faction: g.faction, company: c.id, apex: apexOf(dd), energy: 1, hit: new Set([g.id]), touched: [], lastH: 1 });
    emit(w, 'fire', g, dx, dy, true);
    const cd = Math.round(w.rng.int(390,450)*crewScale*cdMult);
    g.cooldown = cd; g.cooldownMax = cd;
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
                notifyArtilleryLanding(w, r.faction, r.tx, r.ty);
                continue;
            }
            r.fuse = (r.fuse ?? 0) - 1;
            if (r.fuse <= 0) {
                emit(w, 'burst', r.gun, 0, 0, true, r.tx, r.ty);
                notifyArtilleryLanding(w, r.faction, r.tx, r.ty);
                w.artilleryStats.shellExplosions++;
                w.ballistics.shellBurst(w, r, r.tx, r.ty);
                w.rounds.splice(i, 1);
            }
            continue;
        }
        if (r.age <= r.duration) {
            const t0=(r.age-1)/r.duration,t1=Math.min(1,r.age/r.duration);
            const h0=flightHeight(t0,r.apex),h1=flightHeight(t1,r.apex);
            if(Math.min(h0,h1)<(w.hasEldritch?8:1.8))w.ballistics.sweep(w,r,r.x+(r.tx-r.x)*t0,r.y+(r.ty-r.y)*t0,r.x+(r.tx-r.x)*t1,r.y+(r.ty-r.y)*t1,h0,h1);
            if (r.age === r.duration) {
                emit(w, 'impact', r.gun, r.dx, r.dy, true, r.tx, r.ty);
                notifyArtilleryLanding(w, r.faction, r.tx, r.ty);
            }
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
