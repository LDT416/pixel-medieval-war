import {TICKS,type Company,type Soldier} from '../arenaTypes';
import {damage,dist,effectiveMoraleCap,shake} from '../combat';
import {rout} from '../strategy';
import type {SimWorld} from '../world';
import {acidWave,isEldritchCompany,lanternRadius,lanternWardRadius} from './eldritchUnits';

function wave(w:SimWorld,c:Company,origin:Soldier,x:number,y:number,acid:boolean,radius:number) {
    const channel=acid?'acid':'eldritch_psychic';
    w.events.push({type:'eldritchWave',damageChannel:channel,x:origin.x,y:origin.y,endX:x,endY:y,
        dx:x-origin.x,dy:y-origin.y,unitId:origin.id,faction:c.faction,kind:c.kind,explosive:false});
    const struck=new Set<Company>();
    w.hash.visit(x,y,radius,u=>{
        if(u.faction===c.faction)return;
        const dx=u.x-origin.x,dy=u.y-origin.y,d=Math.max(1,Math.hypot(dx,dy));
        const amount=acid?Math.round(w.rng.int(acidWave.damageMin,acidWave.damageMax)*0.62):w.rng.int(11,18);
        damage(w,u,amount,dx/d,dy/d,false,c,false,channel);
        if(!acid && u.hp>0){
            u.x=Math.max(1,Math.min(w.width-1,u.x+22*dx/d));
            u.y=Math.max(1,Math.min(w.layout.height-1,u.y+22*dy/d));
        }
        struck.add(w.companies[u.company]);
    });
    for(const target of struck)shake(target,acid?1.8:2.5);
}
function monsterTurn(w:SimWorld,c:Company,humans:Company[]){
    if(!c.alive || w.controller[c.faction]==='none'||c.entering||c.status==='rout'||w.broken[c.faction])return;
    const live=c.members.filter(u=>u.hp>0);
    const origin=c.variant==='abyssal_tentacle'?live[Math.floor(w.tick/60)%live.length]:live[0];
    let nearest:Company|undefined, fallbackNearest:Company|undefined, dense:Company|undefined, distance=Infinity, fallbackDist=Infinity, best=-Infinity;
    const acid=c.variant==='shoggoth_titan' && w.tick%acidWave.reloadTicksMin===0;
    for(const h of humans){
        if(h.faction===c.faction||h.alive===0)continue;
        const d=dist(origin,h);
        if(h.status!=='rout' && d<distance){nearest=h;distance=d;}
        if(d<fallbackDist){fallbackNearest=h;fallbackDist=d;}
        if(acid && d<=acidWave.range){
            const density=w.hash.factionNear(h.x,h.y,acidWave.blastRadius!,h.faction).length;
            if(density>best){best=density;dense=h;}
        }
    }
    nearest ??= fallbackNearest;
    if(!nearest)return;
    // AI closes directly. Player-controlled monsters retain the normal command movement.
    if(w.controller[c.faction]==='ai'){
        const dx=nearest.x-c.x,dy=nearest.y-c.y,len=Math.max(1,Math.hypot(dx,dy));
        const surge=c.variant==='deep_one_pack' && len>75 && len<420;
        const speed=len<22?0:c.speed*(surge?1.18:1);
        c.hx=dx/len;c.hy=dy/len;c.vx=speed*c.hx;c.vy=speed*c.hy;c.target=nearest.id;
        c.homeX=nearest.x;c.homeY=nearest.y;c.gx=nearest.x;c.gy=nearest.y;
    }
    if(acid && dense && best>0){
        wave(w,c,origin,dense.x,dense.y,true,acidWave.blastRadius!);
        w.say('修格斯强酸潮汐淹没了'+dense.name,c.faction,dense.x,dense.y,2);
    }
    if(c.variant==='abyssal_tentacle' && w.tick%60===0 || c.scaleTier==='titan' && w.tick%(origin.hp<=2100?30:48)===0){
        const reach=c.scaleTier==='titan'?65:180;
        const victim=w.hash.factionNear(origin.x,origin.y,reach,1-c.faction)[0];
        if(victim)wave(w,c,origin,victim.x,victim.y,false,c.scaleTier==='titan'?65:78);
    }
}
export function stepEldritchSystems(w:SimWorld){
    const live=w.companies.filter(c=>c.alive>0 && c.status!=='gone' && !c.entering);
    const horrors=live.filter(isEldritchCompany);
    const humans=live.filter(c=>!isEldritchCompany(c));
    for(const c of horrors)monsterTurn(w,c,humans);
    let strength=0,sanity=0;
    for(const c of humans){
        const max=c.maxSanity!, profile=c.sanityProfile!;
        let erosion=0,recovery=0,warded=false,inSilverLantern=false;
        for(const h of horrors){
            if(h.faction===c.faction||h.status==='rout'||!h.alive)continue;
            const fear=h.sanityProfile!;
            erosion+=Math.max(0,1-dist(c,h)/fear.fearAuraRadius!)*fear.fearDps!*0.52*
                ((h.suppressedUntil??0)>w.tick?.36:1);
        }
        for(const ally of humans){
            if(!ally.alive||ally.faction!==c.faction||ally.status==='rout')continue;
            if(ally.variant==='silver_guard'){
                const da=dist(c,ally);
                if(da<=lanternRadius){recovery+=5.5;inSilverLantern=true;}
                if(da<=lanternWardRadius)warded=true;
            }
            if(ally.colors>0 && dist(c,ally)<=180)recovery+=1.25;
        }
        if(erosion>0){
            if(warded)erosion*=0.68;
            if(inSilverLantern)recovery+=1.8;
        }
        c.sanity=Math.max(0,Math.min(max,c.sanity!+(recovery-erosion*(1-profile.horrorResist))/TICKS));
        const inCombat=c.underFire>w.tick||c.engaged||c.assaultStage==='melee';
        if(recovery && !inCombat){
            const cap=effectiveMoraleCap(c);
            if(c.morale<cap)c.morale=Math.min(cap,c.morale+recovery*.12/TICKS);
        }
        if(c.sanity<45)shake(c,.45/TICKS,true);
        if(c.sanity<=8 && w.tick>=(c.madnessReady??0) && c.status!=='rout'){
            c.madnessReady=w.tick+600;
            shake(c,c.morale,true);rout(w,c,true);
            w.say(c.name+'听见了海底的钟声。士兵丢下军旗，向无人的远方溃逃。',c.faction,c.x,c.y,3);
        }
        strength+=c.alive;sanity+=c.alive*c.sanity/max;
    }
    w.defenseSanity=strength?sanity/strength:0;
    const peak=w.companies.reduce((n,c)=>n+(isEldritchCompany(c)?c.peak:0),0);
    const surviving=horrors.reduce((n,c)=>n+c.alive,0)/Math.max(1,peak);
    w.eldritchDread=Math.min(1,.35*surviving+.65*(1-w.defenseSanity));
}
