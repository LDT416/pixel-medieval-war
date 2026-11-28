import type {SimWorld} from './world';
import {commandIntent,type UnitKind} from './commands';
import type {Company,Faction,Kind} from './arenaTypes';

export interface UnitView{
    key:string;id:number;unitKind:UnitKind;kind:Kind;faction:Faction;name:string;
    x:number;y:number;heading:number;alive:number;peak:number;morale:number;ammo:number;fatigue:number;status:string;firing:boolean;
}
export function formationSnapshot(w:SimWorld):UnitView[]{
    const views:UnitView[]=[];
    function add(id:number,unitKind:UnitKind,name:string,companies:Company[]){
        const peak=companies.reduce((n,c)=>n+c.peak,0),alive=companies.reduce((n,c)=>n+c.alive,0);
        if(!alive||!companies.length)return;
        const avg=(key:'x'|'y'|'morale'|'fatigue'|'hx'|'hy')=>companies.reduce((n,c)=>n+c[key]*c.alive,0)/alive;
        const c=companies[0];
        const status=c.status==='rout'?'溃逃':c.status==='shaken'?'混乱':c.order==='charge'||c.order==='assault'?'冲锋':c.engaged?'交战':Math.hypot(c.vx,c.vy)>1?'行进':'驻守';
        views.push({key:unitKind+id,id,unitKind,name,kind:c.kind,faction:c.faction,x:avg('x'),y:avg('y'),heading:Math.atan2(avg('hy'),avg('hx')),peak,alive,morale:avg('morale'),fatigue:avg('fatigue'),ammo:companies.reduce((n,c)=>n+c.ammo,0),status,firing:commandIntent(c)?.fireMode!=='holdFire'});
    }
    for(const b of w.battalions)add(b.id,'battalion',b.name,[...b.companies,...b.skirmishers].map(i=>w.companies[i]));
    for(const c of w.companies)if(c.battalion<0)add(c.id,'company',c.name,[c]);
    return views;
}
