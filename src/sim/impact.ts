import {damage,strike} from './combat';
import type {Company, Soldier} from './arenaTypes';
import type {SimWorld} from './world';
import {unitTypes} from './units/unitTypes';
import {WIDTH,HEIGHT} from './maps';
import {impactDirectionMult} from './cavalry';

const clamp=(value:number,low:number,high:number)=>Math.min(high,Math.max(low,value));

function knock(w:SimWorld,horse:Soldier,u:Soldier,dx:number,dy:number,speed:number,impulse:number,secondary:boolean){
    const strength=clamp(speed/235,0,1);
    u.launchAt=w.tick; u.flightTicks=Math.round(6+8*strength);
    u.knockVx=dx*impulse; u.knockVy=dy*impulse;
    u.impactRoll=0; u.regrouping=false; u.drillPose=undefined; u.air=.04; u.impactSource=horse.id; u.secondary=secondary; u.pose='knocked'; u.foe=-1; u.fireAt=-1;
    // A board-game HP cost. A collision has no separate death roll.
    if(!secondary && speed>=140)damage(w,u,95*strength*strength*(.96+.05*(w.companies[horse.company].horseStamina??1)),dx,dy,false,w.companies[horse.company]);
    const baseHp=u.gunId===undefined ? unitTypes[u.kind].hp : unitTypes.line_infantry.hp;
    const lostHp=clamp(1-u.hp/baseHp,0,1);
    u.downUntil=w.tick+u.flightTicks+Math.round(45+75*strength*lostHp);
    const target=w.companies[u.company];
    const displaced=1/Math.max(1,target.alive);
    target.morale=Math.max(0,target.morale-32*displaced*impactDirectionMult(horse,target).mult);
    w.events.push({type:'trample',unitId:horse.id,targetId:u.id,kind:horse.kind,faction:horse.faction,
        x:u.x,y:u.y,dx,dy,explosive:false,strength,impactSpeed:speed});
}

export function recoverKnock(w:SimWorld,u:Soldier){
    if(u.downUntil===undefined)return false;
    const age=w.tick-u.launchAt!, span=u.flightTicks!;
    if(age<span){
        const t=(age+.5)/span;
        u.air=4*t*(1-t)*Math.min(.8,Math.hypot(u.knockVx!,u.knockVy!)/185);
        // The impulse is shared at contact. Ease the visual travel to rest within the board's 60 px limit.
        const launch=Math.hypot(u.knockVx!,u.knockVy!);
        const progress=(2*(span-age)-1)/(span*span);
        const step=progress*Math.min(60,launch*span/60)/Math.max(1,launch);
        u.x=clamp(u.x+u.knockVx!*step,2,WIDTH-2); u.y=clamp(u.y+u.knockVy!*step,2,HEIGHT-2);
        if(!u.secondary){
            const speed=Math.hypot(u.knockVx!,u.knockVy!);
            if(speed>30)w.hash.visit(u.x,u.y,10,v=>{
                if(u.secondary || v===u || v.faction!==u.faction || v.body.mass!==1 || v.downUntil!==undefined)return;
                const dx=u.knockVx!/speed,dy=u.knockVy!/speed;
                if((v.x-u.x)*dx+(v.y-u.y)*dy<=0)return;
                u.secondary=true;
                knock(w,w.units[u.impactSource!],v,dx,dy,speed*.5,speed*.5,true);
            },u.faction);
        }
        u.impactRoll=Math.min(1,age/span)*u.face*1.37;
        u.pose='knocked';
    }else{
        u.air=0;u.knockVx=u.knockVy=0;
        if(w.tick>=u.downUntil+15){u.downUntil=undefined;u.launchAt=undefined;u.impactRoll=undefined;u.regrouping=true;return false;}
        u.pose=w.tick<u.downUntil?'down':'getup';
        u.impactRoll=(u.pose==='down'?1:Math.max(0,1-(w.tick-u.downUntil)/15))*u.face*1.37;
    }
    u.vx=u.vy=0;u.moving=false;return true;
}

// A rider only refuses a square where living defenders still close the approaching edge.
export function guardedSquare(c:Company,tick:number){
    return c.formation==='square' && c.formUntil<=tick && !c.disordered && c.status!=='rout';
}

// A moving formation can close the gap even when the rider has already stopped.
export function yieldToSquare(w:SimWorld,horse:Soldier,c:Company) {
    const square=w.companies[c.forced>=0 ? c.forced : c.chargeOpponent];
    if (!square || !guardedSquare(square,w.tick)) return false;
    const half=Math.ceil(square.capacity/4)*6.5;
    const rx=horse.x-square.x, ry=horse.y-square.y;
    if (Math.abs(rx)>half*1.415+42 || Math.abs(ry)>half*1.415+42) return false;
    const f=rx*square.hx+ry*square.hy, s=ry*square.hx-rx*square.hy;
    let ef=clamp(f,-half,half), es=clamp(s,-half,half);
    if (ef===f && es===s) {
        if (half-Math.abs(f)<half-Math.abs(s)) ef=f<0?-half:half;
        else es=s<0?-half:half;
    }
    const ex=square.x+ef*square.hx-es*square.hy, ey=square.y+ef*square.hy+es*square.hx;
    const vx=horse.x-ex, vy=horse.y-ey, distance=Math.hypot(vx,vy);
    const inside=Math.abs(f)<=half && Math.abs(s)<=half;
    if (!inside && distance>=40) return false;
    let closed=false;
    w.hash.visit(ex,ey,13*Math.SQRT2,u=>{
        if (u.company===square.id && u.downUntil===undefined) closed=true;
    },square.faction);
    if (!closed) return false;
    const side=inside?-1:1;
    const nx=distance>0?vx/distance*side:(Math.abs(ef)===half?Math.sign(ef)*square.hx:-Math.sign(es)*square.hy);
    const ny=distance>0?vy/distance*side:(Math.abs(ef)===half?Math.sign(ef)*square.hy:Math.sign(es)*square.hx);
    const step=Math.min(70/30,inside?40+distance:40-distance);
    horse.x=clamp(horse.x+nx*step,2,WIDTH-2);
    horse.y=clamp(horse.y+ny*step,2,HEIGHT-2);
    horse.vx=nx*step*30; horse.vy=ny*step*30; horse.moving=true;
    horse.rearUntil=w.tick+18; horse.pose='rear';
    return true;
}

export function rideContact(w:SimWorld,horse:Soldier,c:Company){
    if(c.line===5 || (c.order!=='charge' && c.order!=='rally' && horse.rearUntil===undefined))return;
    const stepX=horse.x-horse.px,stepY=horse.y-horse.py,travel=Math.hypot(stepX,stepY);
    if(travel<.01)return;
    const dx=stepX/travel,dy=stepY/travel;
    let pace=Math.min(c.cavSpeed,travel*30,horse.collisionPace??Infinity);
    const incoming=pace;
    let refused=false;
    // Test the approaching perimeter locally. No standing defender within two
    // file spacings at the nearest point leaves an opening for the rider.
    w.hash.visit(horse.x,horse.y,63,v=>{
        if(refused || v.faction===horse.faction || v.downUntil!==undefined)return;
        const square=w.companies[v.company];
        if(!guardedSquare(square,w.tick))return;
        const half=Math.ceil(square.capacity/4)*6.5;
        const rx=horse.x-square.x,ry=horse.y-square.y;
        const front=rx*square.hx+ry*square.hy, side=ry*square.hx-rx*square.hy;
        const edgeF=clamp(front,-half,half),edgeS=clamp(side,-half,half);
        const ex=square.x+edgeF*square.hx-edgeS*square.hy,ey=square.y+edgeF*square.hy+edgeS*square.hx;
        if(Math.hypot(horse.x-ex,horse.y-ey)>40+travel || Math.hypot(v.x-ex,v.y-ey)>Math.hypot(13,13))return;
        if((ex-horse.px)*dx+(ey-horse.py)*dy<=0)return;
        horse.x=horse.px;horse.y=horse.py;horse.vx=horse.vy=0;horse.rearUntil=w.tick+18;horse.pose='rear';refused=true;
        if(c.variant==='lancer' && horse.cooldown===0 && Math.hypot(v.x-horse.x,v.y-horse.y)<=42)strike(w,horse,v);
    },1-horse.faction);
    if(refused || c.order!=='charge' || c.status==='rout' || pace<65)return;
    const reach=horse.body.a+5;
    w.hash.visit(horse.x,horse.y,reach+travel,v=>{
        if(v.faction===horse.faction || v.body.mass!==1 || v.downUntil!==undefined || pace<65)return;
        const rx=v.x-horse.px,ry=v.y-horse.py,along=rx*dx+ry*dy;
        const beyond=along-clamp(along,0,travel),side=rx*dy-ry*dx;
        if((beyond/reach)**2+(side/(horse.body.b+v.body.b))**2>1)return;
        const relative=clamp(pace-v.vx*dx-v.vy*dy,0,235);
        if(relative<55)return;
        const impulse=1.45*relative/(1/horse.body.mass+1/v.body.mass);
        knock(w,horse,v,dx,dy,relative,impulse/v.body.mass,false);
        pace=Math.max(0,pace-impulse/horse.body.mass);
        horse.collisionPace=pace;
    },1-horse.faction);
    if (pace<incoming) {
        const retained=pace/incoming;
        horse.x=horse.px+stepX*retained;
        horse.y=horse.py+stepY*retained;
    }
}

export function updateDisorder(c:Company,tick:number,fraction:number){
    c.displacedFraction=fraction;
    if(fraction>=.3)c.disordered=true;
    if(!c.disordered)return;
    if(fraction>=.1)c.alignedSince=undefined;
    else c.alignedSince??=tick;
    if(c.alignedSince!==undefined && tick-c.alignedSince>=60)c.disordered=false;
    else c.morale=Math.max(0,c.morale-.16);
}
