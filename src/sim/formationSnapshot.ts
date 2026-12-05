import type {SimWorld} from './world';
import {commandIntent,type UnitKind} from './commands';
import type {AmmoMode,Company,Faction,Kind,Status,Formation,Order} from './arenaTypes';
import type {Variant} from './units/roster';
import {BASE_RELOAD_CYCLE,angleDiffRad} from './combat';
import {coverAt,elevationAt,inRect,ridge} from './maps';

export interface Footprint {x:number;y:number;heading:number;width:number;depth:number}
export interface TacticalTag {label:string;tone:'good'|'warn'|'bad'}
export interface UnitView extends Footprint {
    key:string;id:number;unitKind:UnitKind;kind:Kind;unitType:Kind;variant:Variant|null;faction:Faction;name:string;
    sanityRatio?:number;
    alive:number;peak:number;morale:number;maxMorale:number;maxAmmo:number;ammo:number;ammoDisplay:string;fatigue:number;status:string;firing:boolean;
    condition:Status;actionLabel:string;kills:number;underFire:boolean;running:boolean;fireAtWill:boolean;
    formation:Formation;order:Order;footprints:Footprint[];staff:boolean;limbered:boolean;
    reloadProgress:number;fireMode:string;ammoMode?:AmmoMode;tacticalTags:TacticalTag[];
}
function footprint(c:Company):Footprint{
    let left=Infinity,right=-Infinity,front=-Infinity,back=Infinity;
    for(const u of c.members){
        if(u.hp<=0)continue;
        const x=u.x-c.x,y=u.y-c.y,l=-x*c.hy+y*c.hx,d=x*c.hx+y*c.hy;
        left=Math.min(left,l);right=Math.max(right,l);front=Math.max(front,d);back=Math.min(back,d);
    }
    if(!Number.isFinite(left))return {x:c.x,y:c.y,heading:Math.atan2(c.hy,c.hx),width:18,depth:18};
    const lat=(left+right)/2,dep=(back+front)/2;
    return {x:c.x-c.hy*lat+c.hx*dep,y:c.y+c.hx*lat+c.hy*dep,heading:Math.atan2(c.hy,c.hx),width:right-left+12,depth:front-back+12};
}
export function formationSnapshot(w:SimWorld,faction?:Faction):UnitView[]{
    const views:UnitView[]=[];
    function add(id:number,unitKind:UnitKind,name:string,companies:Company[]){
        if(!companies.length||(faction!==undefined&&companies[0].faction!==faction))return;
        const peak=companies.reduce((n,c)=>n+c.peak,0),alive=companies.reduce((n,c)=>n+c.alive,0);
        const c=companies.find(c=>c.alive&&c.status!=='gone')??companies[0];
        const avg=(key:'x'|'y'|'morale'|'base'|'fatigue'|'hx'|'hy')=>alive?companies.reduce((n,c)=>n+c[key]*c.alive,0)/alive:c[key];
        const condition=!alive||companies.every(c=>c.status==='gone')?'gone':c.status;
        const intent=commandIntent(c);
        const status=condition==='gone'?'离场':condition==='rout'?'溃逃':condition==='shaken'?'动摇':c.order==='charge'||c.order==='assault'?'冲锋':c.engaged?'交战':c.members.some(s=>s.pose==='load'||s.pose==='kneelLoad')?'装填':Math.hypot(c.vx,c.vy)>1?(intent?.run?'急行军':'行军'):c.formation==='square'?'方阵':'驻守';
        const footprints=companies.filter(c=>c.alive&&c.status!=='gone').map(footprint);
        const heading=Math.atan2(avg('hy'),avg('hx')),x=avg('x'),y=avg('y');
        let hw=0,hd=0;
        for(const p of footprints){
            const dx=p.x-x,dy=p.y-y,a=p.heading-heading,cos=Math.abs(Math.cos(a)),sin=Math.abs(Math.sin(a));
            hw=Math.max(hw,Math.abs(-dx*Math.sin(heading)+dy*Math.cos(heading))+(p.width*cos+p.depth*sin)/2);
            hd=Math.max(hd,Math.abs(dx*Math.cos(heading)+dy*Math.sin(heading))+(p.depth*cos+p.width*sin)/2);
        }
        const firing=intent?.fireMode!=='holdFire';
        const ammo=companies.reduce((n,co)=>n+co.ammo,0);
        const maxAmmo=companies.reduce((n,co)=>n+co.members.reduce((a,u)=>{
            if(u.kind==='line_infantry'||u.kind==='guard_grenadier')return a+40;
            if(u.kind==='field_cannon')return a+60;
            return a;
        },0),0);
        const shooters=companies.reduce((n,co)=>n+co.members.filter(u=>u.hp>0&&(u.kind==='line_infantry'||u.kind==='guard_grenadier')).length,0);
        const ammoDisplay=c.line===5||c.kind==='cuirassier'?'':c.kind==='field_cannon'?`${ammo} 发`:`${ammo<=0?0:Math.max(1,Math.round(ammo/Math.max(1,shooters)))} 轮`;

        // 实时装弹进度 (0..1)
        let reloadProgress = 1;
        if (c.kind === 'field_cannon') {
            const activeGuns = companies.flatMap(co => co.members).filter(u => u.hp > 0 && u.crew > 0 && !u.captured);
            if (!activeGuns.length || ammo <= 0) {
                reloadProgress = 0;
            } else {
                let sum = 0;
                for (const g of activeGuns) {
                    const maxCd = Math.max(1, g.cooldownMax ?? 420);
                    sum += g.cooldown <= 0 ? 1 : Math.max(0, Math.min(1, 1 - g.cooldown / maxCd));
                }
                reloadProgress = sum / activeGuns.length;
            }
        } else if (maxAmmo > 0) {
            const loadedShooters = companies.flatMap(co => co.members).filter(u => u.hp > 0 && (u.kind === 'line_infantry' || u.kind === 'guard_grenadier') && u.ammo > 0);
            if (!loadedShooters.length || ammo <= 0) {
                reloadProgress = 0;
            } else {
                let sum = 0;
                for (const u of loadedShooters) {
                    if (u.loadedAt <= w.tick) {
                        sum += 1;
                    } else {
                        const dur = Math.max(1, u.reloadDuration ?? BASE_RELOAD_CYCLE);
                        sum += Math.max(0, Math.min(1, 1 - (u.loadedAt - w.tick) / dur));
                    }
                }
                reloadProgress = sum / loadedShooters.length;
            }
        }

        // 当前射击操典与弹种
        const fireMode = intent?.fireMode === 'holdFire'
            ? 'holdFire'
            : intent?.fireMode
                ? intent.fireMode
                : (c.fireMode === 'first' ? 'volley' : c.fireMode);
        const ammoMode: AmmoMode | undefined = c.kind === 'field_cannon' ? (intent?.ammoMode ?? c.ammoMode ?? 'auto') : undefined;

        // 战术状态词条检测
        const tacticalTags: TacticalTag[] = [];
        if (ridge(x, y) > 0.35 || elevationAt(x, y, w.layout) >= 12) {
            tacticalTags.push({ label: '高地优势', tone: 'good' });
        }
        const inFarm = c.line === 6 || w.layout.farms.some(f => inRect(f, x, y, 16));
        if (inFarm) {
            tacticalTags.push({ label: '农庄防护', tone: 'good' });
        } else if (coverAt(x, y) < 0.75 || companies.some(co => co.wooded)) {
            tacticalTags.push({ label: '掩体防护', tone: 'good' });
        }
        const gen = w.generals[c.faction];
        if (gen?.alive && gen.unit && c.line !== 5 && Math.hypot(gen.unit.x - x, gen.unit.y - y) < 750) {
            tacticalTags.push({ label: '鹰旗光环', tone: 'good' });
        }
        if (companies.some(co => (co.steadfastTicks ?? 0) > 0)) {
            tacticalTags.push({ label: '鹰旗鼓舞', tone: 'good' });
        }
        if (c.kind === 'field_cannon' && w.isCommanderOrderActive(c.faction, 'grand_battery')) {
            tacticalTags.push({ label: '大炮兵集群', tone: 'good' });
        }
        if (c.kind !== 'field_cannon' && c.line !== 5 && w.isCommanderOrderActive(c.faction, 'grand_charge')) {
            tacticalTags.push({ label: '总攻鼓点', tone: 'good' });
        }
        const flankHit = companies.some(co => {
            const coFace = Math.atan2(co.hy, co.hx);
            return co.hitLog.some(h => w.tick - h.tick <= 120 && Math.abs(angleDiffRad(coFace, h.angle)) > Math.PI * 0.42);
        });
        if (flankHit) {
            tacticalTags.push({ label: '侧背受袭', tone: 'bad' });
        }
        if (maxAmmo > 0) {
            if (ammo <= 0) tacticalTags.push({ label: '弹药耗尽', tone: 'bad' });
            else if (ammo / maxAmmo < 0.25) tacticalTags.push({ label: '弹药告急', tone: 'warn' });
        }
        if (companies.some(co => co.engaged || co.assaultStage === 'melee')) {
            tacticalTags.push({ label: '白刃鏖战', tone: 'warn' });
        }
        if (condition === 'rout') {
            tacticalTags.push({ label: '溃逃中', tone: 'bad' });
        } else if (c.order === 'rally' || condition === 'shaken' || companies.some(co => co.chargePhase === 'rally')) {
            tacticalTags.push({ label: '重整中', tone: 'warn' });
        }

        views.push({key:unitKind+id,id,unitKind,name,kind:c.kind,unitType:c.kind,variant:c.variant,faction:c.faction,x,y,heading,width:hw*2,depth:hd*2,
            ...(w.hasEldritch && c.maxSanity?{sanityRatio:companies.reduce((n,h)=>n+(h.sanity??0)/(h.maxSanity??1)*h.alive,0)/Math.max(1,alive)}:{}),
            peak,alive,maxAmmo,morale:avg('morale'),maxMorale:avg('base'),fatigue:avg('fatigue'),ammo,ammoDisplay,status,condition,firing,fireAtWill:firing,
            actionLabel:status,kills:companies.reduce((n,c)=>n+c.kills,0),underFire:companies.some(c=>c.underFire>w.tick),formation:c.formation,order:c.order,
            running:!!intent?.run,staff:c.line===5,limbered:c.limbered,footprints,reloadProgress,fireMode,ammoMode,tacticalTags});
    }
    for(const b of w.battalions)add(b.id,'battalion',b.name,[...b.companies,...b.skirmishers].map(i=>w.companies[i]));
    for(const c of w.companies)if(c.battalion<0)add(c.id,'company',c.name,[c]);
    return views;
}
export function getSelectableUnits(w:SimWorld,faction?:Faction){return formationSnapshot(w,faction).map(u=>({...u,kind:u.unitKind,status:u.condition,hx:Math.cos(u.heading),hy:Math.sin(u.heading)}));}
