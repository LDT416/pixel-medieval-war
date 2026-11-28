import {artillery as isArtillery, guard as isGuard, lineTroop as isLineTroop, mounted as isMounted} from './units/abilities';
import type {Company,Faction,Formation,Order} from './arenaTypes';
import {sectorOf,type Layout,type Objective,type Sector} from './maps';
import {PACE} from './scale';
import {Rng} from './rng';
import {formUp,stepSlotRecovery} from './strategy';
import {battalionOffsets, companyHalfWidth} from './battalion';
import type {Point} from './types';
import {blocksObjectivePassage,reserveObjectiveStop} from './objectivePassage';
import type {SimWorld} from './world';

type Role='front'|'reserve'|'battery'|'horse'|'staff'|'garrison'|'woods';
export interface Destination extends Point {company:number;sector:Sector;role:Role;formation:Formation;objectiveId?:number}
export interface SectorIntel {sector:Sector;cover:number;openness:number;passage:number;elevation:number;enemyEstimate:number}
export interface BattlePlan{
    faction:Faction;role:'attack'|'defend';legacy:boolean;mainEffort:Sector;feint:Sector;reserve:number[];
    destinations:Destination[];phases:{name:string;trigger:number;orders:Order}[];intel:SectorIntel[];breakthrough:Sector|null;reserveAt:number|null;
}
type DeploymentWorld=SimWorld & {legacySide?:Faction|null;deployEnd?:number};
type Route={c:Company;d:Destination;points:Point[];cumulative:number[];length:number;delay:number;stop:number;arrival:number;
    march:Float32Array;station:Float32Array;finished:boolean;angle:number;files:number};
const routes=new WeakMap<SimWorld,Route[]>();
const zones=[0,1,2] as const,zoneNames=['左翼','中央','右翼'];
const dist=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y);
const clamp=(v:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,v));
const foot=(c:Company)=>isLineTroop(c)||isGuard(c);
const center=(s:Sector,l:Layout)=>(s+.5)*l.height/3;

function evaluate(w:SimWorld,r:Rng):SectorIntel[]{
    const l=w.layout,error=w.weather==='fog'?.25:w.weather==='rain'?.20:.14;
    return zones.map(sector=>{
        const count=(pts:Point[])=>pts.filter(p=>sectorOf(p.y,l)===sector).length;
        const woods=count(l.woods),farms=count(l.farms),high=count(l.ridges),cross=count(l.bridges);
        const cover=Math.min(1,(woods*.20+farms*.22+high*.18));
        const roadLinks=l.roads.filter(road=>road.points.some(p=>sectorOf(p.y,l)===sector)).length;
        const sectorBudget=w.scale/6;
        return {sector,cover,openness:1-cover,passage:Math.min(1,.20+cross*.28+roadLinks*.11),elevation:Math.min(1,high*.55),
            enemyEstimate:Math.round(sectorBudget*(1+(r.next()*2-1)*error))};
    });
}
function planSide(w:DeploymentWorld,f:Faction,r:Rng,bridgeGuns:Map<number,Objective>):BattlePlan{
    const l=w.layout,face=f?-1:1,trait=w.generals[f].trait,attacking=w.posture[f]==='attack',own=w.companies.filter(c=>c.faction===f);
    const intel=evaluate(w,r),total=Math.max(1,intel.reduce((s,p)=>s+p.enemyEstimate,0));
    const scored=intel.map(s=>({sector:s.sector,score:attacking?
        .58*(1-s.enemyEstimate/total)+s.openness*(trait==='aggressive'?.21:.12)+s.passage*.14+(trait==='cunning'&&s.sector!==1?.16:0)+r.next()*.22:
        s.enemyEstimate/total+s.cover*.2+s.passage*.1+r.next()*.10})).sort((a,b)=>b.score-a.score);
    const mainEffort=scored[0].sector,feint=scored[1].sector,other=scored[2].sector;
    const legacy=w.legacySide===f,slow=trait==='cautious'?1.23:trait==='aggressive'?.77:1;
    const plan:BattlePlan={faction:f,role:attacking?'attack':'defend',legacy,mainEffort,feint,intel,reserve:[],destinations:[],breakthrough:null,reserveAt:null,
        phases:[{name:'炮火准备',trigger:0,orders:'hold'},{name:'散兵接近',trigger:Math.round(490*slow),orders:'advance'},
            {name:'主攻部队展开',trigger:Math.round(1120*slow),orders:'advance'},{name:'骑兵扩张战果',trigger:Math.round(3500*slow),orders:'charge'},
            {name:'投入预备队',trigger:Math.round(6500*slow),orders:'advance'}]};
    const frontX=(y:number)=>attacking?l.width/2-face*l.lineGap:l.ridgeX+Math.sin(y*.0016+l.seed)*80-face*112;
    function add(c:Company,x:number,y:number,role:Role,formation:Formation,objective?:Objective){
        x=clamp(x,150,l.width-150);y=clamp(y,160,l.height-160);
        if (!legacy && foot(c) && formation==='line') {
            const files=Math.ceil(c.members.length/c.ranks);
            const clearance=Math.hypot((files-1)*6.5,(c.ranks-1)*15)+11;
            const site=objective ?? l.objectives.find(p=>blocksObjectivePassage(l,p,{x,y},clearance));
            if(site){
                const stop=reserveObjectiveStop(w,c,site,{x:f?l.width:0,y});
                x=stop?.x??c.x; y=stop?.y??c.y;
            }
        }
        plan.destinations.push({company:c.id,x,y,sector:sectorOf(y,l),role,formation,...(objective?{objectiveId:objective.id}:{})});
        if(role==='reserve')plan.reserve.push(c.id);
    }
    if(legacy){
        for(const c of own)add(c,c.homeX,c.homeY,c.line===5?'staff':c.line===4?'battery':c.line===3?'horse':c.line===6?'garrison':c.line===1||c.line===2?'reserve':'front',c.formation);
        return plan;
    }
    const companies=own.filter(foot),guns=own.filter(c=>isArtillery(c)),horses=own.filter(c=>isMounted(c)&&c.line!==5);
    const ownBats=w.battalions.filter(b=>b.faction===f);
    // 按营整体布阵：确保营内各连紧挨（间隙 ≤ 30px、错位 0），营与营留 60～120px 间隔，二线在后方 400～600px。
    const placeBattalion=(b:typeof ownBats[number],bx:number,by:number,role:Role)=>{
        const comps=b.companies.map(id=>w.companies[id]).filter(Boolean);
        const batWidth=comps.reduce((s,c)=>s+companyHalfWidth(c)*2,0)+16*Math.max(0,comps.length-1);
        const safeY=clamp(by, 180 + batWidth*0.5, l.height - 180 - batWidth*0.5);
        const safeX=clamp(bx, 220, l.width - 220);
        b.x=b.homeX=b.gx=safeX; b.y=b.homeY=b.gy=safeY;
        b.hx=face; b.hy=0; b.sector=sectorOf(safeY,l);
        const offsets=battalionOffsets(comps);
        const tx=0, ty=face; // tx=-hy=0, ty=hx=face
        comps.forEach((c,i)=>{
            const cx=safeX+tx*offsets[i], cy=safeY+ty*offsets[i];
            add(c, cx, cy, role, 'line');
        });
        const skirms=b.skirmishers.map(id=>w.companies[id]).filter(Boolean);
        skirms.forEach((sc,i)=>{
            const lat=(i-(skirms.length-1)*0.5)*240;
            add(sc, safeX+face*400, safeY+ty*lat, 'front', 'skirmish');
        });
        return batWidth;
    };
    const batHalfWidth=(b:typeof ownBats[number])=>{
        const comps=b.companies.map(id=>w.companies[id]).filter(Boolean);
        return (comps.reduce((s,c)=>s+companyHalfWidth(c)*2,0)+16*Math.max(0,comps.length-1))*0.5;
    };
    const layoutLine=(bats:typeof ownBats, baseX:(y:number)=>number, depthOffset:number, role:Role, spreadSectors=false, sectorOffset=0)=>{
        if(!bats.length)return;
        const widths=bats.map(b=>batHalfWidth(b)*2);
        const gap=90;
        if(spreadSectors && bats.length>=2){
            // 多营跨战区覆盖左翼、中央、右翼，杜绝空战区被骑兵速推；同战区内营间留 90px（60～120px）间隔
            const perSector:[typeof ownBats,typeof ownBats,typeof ownBats]=[[],[],[]];
            const order:[Sector,Sector,Sector]=[mainEffort,feint,other];
            bats.forEach((b,i)=>perSector[order[(i+sectorOffset)%3]].push(b));
            for(const sec of [0,1,2] as const){
                const group=perSector[sec];
                if(!group.length)continue;
                const gw=group.map(b=>batHalfWidth(b)*2);
                const tw=gw.reduce((s,v)=>s+v,0)+gap*Math.max(0,group.length-1);
                let curY=clamp(center(sec,l)-tw*0.5, 220, Math.max(220, l.height-220-tw));
                for(let i=0;i<group.length;i++){
                    const by=curY+gw[i]*0.5;
                    placeBattalion(group[i], baseX(by)-face*depthOffset, by, role);
                    curY+=gw[i]+gap;
                }
            }
            return;
        }
        const totalW=widths.reduce((s,v)=>s+v,0)+gap*Math.max(0,bats.length-1);
        const centerY=spreadSectors?center([mainEffort,feint,other][sectorOffset%3],l):l.height*0.5;
        let curY=clamp(centerY-totalW*0.5, 220, Math.max(220, l.height-220-totalW));
        for(let i=0;i<bats.length;i++){
            const by=curY+widths[i]*0.5;
            const bx=baseX(by)-face*depthOffset;
            placeBattalion(bats[i], bx, by, role);
            curY+=widths[i]+gap;
        }
    };
    const lineBats=ownBats.filter(b=>b.kind==='line_infantry');
    const guardBats=ownBats.filter(b=>b.kind==='guard_grenadier');
    const frontBats=lineBats.filter(b=>b.line===0);
    const secondBats=lineBats.filter(b=>b.line!==0);
    const batCompIds=new Set(ownBats.flatMap(b=>[...b.companies,...b.skirmishers]));
    const looseFoot=companies.filter(c=>!batCompIds.has(c.id));

    layoutLine(frontBats, frontX, 0, 'front', true, 0);
    layoutLine(secondBats, frontX, 500, 'reserve', true, frontBats.length);
    layoutLine(guardBats, frontX, attacking ? 720 : (trait==='steadfast'||trait==='cautious'?780:560), 'reserve', false, 0);

    // 未编入营的独立步兵连（例如农庄守军）
    if(looseFoot.length){
        const farmObj=l.objectives.find(p=>p.kind==='farm');
        looseFoot.forEach((c,i)=>{
            if(!attacking && c.line===6 && farmObj){
                add(c, farmObj.x, farmObj.y, 'garrison', 'line', farmObj);
            }else{
                const y=center(feint,l)+(i-(looseFoot.length-1)*0.5)*180;
                add(c, frontX(y)-face*200, y, 'front', c.variant==='voltigeur'||c.variant==='rifles'?'skirmish':'line');
            }
        });
    }
    if(attacking){
        let assigned=0;
        const totalGuns=guns.reduce((s,c)=>s+c.alive,0);
        guns.forEach((c,i)=>{
            const sector=assigned<totalGuns*.60?mainEffort:feint;assigned+=c.alive;
            const y=center(sector,l)+(i-(guns.length-1)/2)*160;add(c,frontX(y)-face*180,y,'battery','battery');
        });
    }else{
        const ridgeGuns=guns.filter(c=>!bridgeGuns.has(c.id));
        guns.forEach(c=>{
            const bridge=bridgeGuns.get(c.id);
            const y=bridge?.y??center(mainEffort,l)+(ridgeGuns.indexOf(c)-(ridgeGuns.length-1)/2)*160;
            add(c,bridge?bridge.x-face*130:l.ridgeX+Math.sin(y*.0016+l.seed)*80,y,'battery','battery',bridge);
        });
    }
    const wing=[...intel].filter(p=>p.sector!==1).sort((a,b)=>b.openness-a.openness)[0].sector;
    horses.forEach((c,i)=>{
        const sector=attacking?wing:i%2?2:0;
        const y=center(sector,l)+(i-(horses.length-1)/2)*140;
        add(c,frontX(y)-face*(attacking?470:660),y,'horse','diamond');
    });
    const staff=own.find(c=>c.line===5);
    if(staff){const y=center(1,l);add(staff,frontX(y)-face*1290,y,'staff','staff');}
    return plan;
}

type MarchTraffic=Pick<Company,'id'|'faction'|'alive'|'status'|'x'|'y'> & {wave:number;setback?:number};
function openingStart(w:DeploymentWorld,d:Destination,i:number,count:number):MarchTraffic {
    const c=w.companies[d.company];
    // Give each column a separate gate, in the same lateral order as its destination.
    const gates=Math.min(count,Math.max(1,Math.floor((w.layout.height-320)/120)));
    const gate=Math.floor(i*gates/count),wave=i-Math.ceil(gate*count/gates);
    const y=160+(w.layout.height-320)*(gate+.5)/gates;
    return {wave,x:c.faction?w.layout.width-80:80,y,id:c.id,faction:c.faction,alive:c.alive,status:c.status};
}
function setupRoute(w:DeploymentWorld,d:Destination,i:number,legacy:boolean,start:MarchTraffic,traffic:MarchTraffic[]):Route{
    const c=w.companies[d.company],f=c.faction,face=f?-1:1;
    const historic=!!w.scenario.historicalEntry;
    const delay=historic?Math.floor(i/3)*5:(i%5)*6;
    const fork=historic?{x:f?w.layout.width-410:410,y:start.y}:start;
    const path=w.marchRoutes.path(fork.x,fork.y,d.x,d.y,traffic,f,c.id);
    // If a custom destination is enclosed, stop at the last reachable approach.
    if(!path.length){
        const dx=d.x-start.x,dy=d.y-start.y;
        for(let portion=.95;portion>0;portion-=.05){
            const x=start.x+dx*portion,y=start.y+dy*portion;
            const approach=w.marchRoutes.path(start.x,start.y,x,y,traffic,f,c.id);
            if(approach.length){path.push(...approach);break;}
        }
        const end=path.at(-1)??start;
        d.x=end.x;d.y=end.y;
    }
    const setback=start.setback??(24+start.wave*96);
    const points=[{x:f?w.layout.width+setback:-setback,y:start.y},start,...(historic?[fork]:[]),...path];
    const cumulative=[0];for(let j=1;j<points.length;j++)cumulative[j]=cumulative[j-1]+dist(points[j],points[j-1]);
    const pace=historic?Math.min(c.speed,PACE.footMarch):c.speed;
    const stop=delay+Math.ceil(30*cumulative[cumulative.length-1]/pace);
    c.homeX=c.x=d.x;c.homeY=c.y=d.y;c.hx=face;c.hy=0;c.sector=d.sector;c.initialFront=c.homeX+face*170;
    if(!legacy){
        if(d.role==='garrison'){
            if(c.line!==6&&d.objectiveId!==undefined&&w.layout.objectives[d.objectiveId].kind==='farm'){c.base+=8;c.morale+=8;}
            c.line=6;c.order='hold';
        }else if(foot(c)){
            c.line=d.role==='reserve'?(isGuard(c)?2:1):0;c.order=d.role==='reserve'?'reserve':'hold';
            c.name=c.name.replace('（农庄守军）','');
            if(c.battalion>=0 && c.battalionSlot>=0 && w.battalions[c.battalion]){
                w.battalions[c.battalion].line=c.line;
                w.battalions[c.battalion].order=c.order;
            }
        }
    }
    const edit=w.scenario.orders.find(o=>o.company===c.id)??w.stations.get(c.id);
    const angle=edit?.facing??(f?Math.PI:0);
    c.hx=Math.cos(angle);c.hy=Math.sin(angle);
    if(edit?.width){c.frontage=edit.width;c.ranks=clamp(Math.round(c.capacity/(1+edit.width/13)),2,4);}
    c.formation=d.formation;formUp(c);
    const station=new Float32Array(c.members.length*2),march=new Float32Array(station.length);
    for(const [k,u] of c.members.entries()){station[2*k]=u.x-d.x;station[2*k+1]=u.y-d.y;}
    c.hx=face;c.hy=0;
    const files=c.files;
    const finalLine=c.line;c.line=0;c.formation=isArtillery(c)?'battery':finalLine===5?'staff':'column';formUp(c,false);c.line=finalLine;
    for(const [k,u] of c.members.entries()){march[2*k]=(u.x-d.x)*face;march[2*k+1]=(u.y-d.y)*face;}
    if(historic){const files=isMounted(c)?2:3;const gap=isMounted(c)?16:10;
        for(let k=0;k<c.members.length;k++){march[2*k]=-Math.floor(k/files)*gap;march[2*k+1]=(k%files-(files-1)/2)*(isMounted(c)?13:9);}
    }
    let unfoldTicks=0;
    if(historic)for(const [k,u] of c.members.entries()){
        const travel=Math.hypot(march[2*k]*face-station[2*k],march[2*k+1]*face-station[2*k+1]);
        unfoldTicks=Math.max(unfoldTicks,Math.ceil(45*travel/u.speed));
    }
    return {c,d,points,cumulative,length:cumulative[cumulative.length-1],delay,arrival:stop,stop:stop+unfoldTicks,march,station,angle,files,finished:false};
}
/** 保持炮兵连 4～6 门炮编制完整，不拆成 1 门孤炮。 */
function detachBridgeGuns(_w:DeploymentWorld){
    return new Map<number,Objective>();
}
export function prepareDeployment(w:DeploymentWorld):[BattlePlan,BattlePlan]{
    const bridgeGuns=detachBridgeGuns(w);
    const plans=([0,1] as const).map(f=>planSide(w,f,new Rng(w.seed^(f?0x61726368:0x706c616e)),bridgeGuns)) as [BattlePlan,BattlePlan];
    routes.set(w,plans.flatMap(p=>{
        for(const c of w.companies.filter(c=>c.faction===p.faction)){
            if(!p.destinations.some(d=>d.company===c.id))p.destinations.push({company:c.id,x:c.x,y:c.y,sector:c.sector,role:'front',formation:c.formation});
        }
        for(const d of p.destinations){
            const target=w.stations.get(d.company);
            if(target){d.x=target.x;d.y=target.y;d.sector=sectorOf(d.y,w.layout);delete d.objectiveId;}
        }
        for(const b of w.battalions.filter(b=>b.faction===p.faction)){
            const group=p.destinations.filter(d=>b.companies.includes(d.company));
            if(group.some(d=>w.stations.has(d.company))){
                b.x=b.homeX=b.gx=group.reduce((n,d)=>n+d.x,0)/group.length;
                b.y=b.homeY=b.gy=group.reduce((n,d)=>n+d.y,0)/group.length;
                b.sector=sectorOf(b.y,w.layout);
            }
        }
        if(w.scenario.historicalEntry && w.scenario.mode==='command'){
            const groups=new Map<string,Destination[]>();
            for(const d of p.destinations){
                if(w.stations.has(d.company))continue;
                const c=w.companies[d.company],key=c.battalion<0?'c'+c.id:'b'+c.battalion;
                const group=groups.get(key)??[];group.push(d);groups.set(key,group);
            }
            let index=0;
            for(const group of groups.values()){
                const lead=w.companies[group[0].company],lane=index%5-2;
                const distance=lead.line===5?600:isMounted(lead)?630:950+Math.floor(index/5)*185;
                group.forEach((d,j)=>{d.x=p.faction?w.layout.width-distance:distance;
                    d.y=clamp(w.layout.height/2+lane*210+(j-(group.length-1)/2)*120,180,w.layout.height-180);
                    d.sector=sectorOf(d.y,w.layout);delete d.objectiveId;});
                index++;
            }
            for(const b of w.battalions.filter(b=>b.faction===p.faction)){
                const ds=p.destinations.filter(d=>b.companies.includes(d.company));
                if(ds.length){b.x=b.homeX=b.gx=ds.reduce((n,d)=>n+d.x,0)/ds.length;b.y=b.homeY=b.gy=ds.reduce((n,d)=>n+d.y,0)/ds.length;}
            }
        }
        if(w.scenario.opening==='waves')return [];
        const priority=(d:Destination)=>d.role==='staff'?4:d.role==='horse'||d.formation==='skirmish'?0:d.role==='front'?1:d.role==='battery'?2:3;
        const sorted=[...p.destinations].sort((a,b)=>(w.scenario.historicalEntry?priority(a)-priority(b):0)||a.y-b.y||a.company-b.company);
        const queueDepth=[24,24,24];
        const traffic=sorted.map((d,i)=>{
            const start=openingStart(w,d,i,sorted.length);
            if(!w.scenario.historicalEntry)return start;
            const lane=i%3,c=w.companies[d.company],horse=isMounted(c),setback=queueDepth[lane];
            queueDepth[lane]+=(Math.ceil(c.members.length/(horse?2:3))-1)*(horse?16:10)+32;
            return {...start,wave:Math.floor(i/3),setback,y:w.layout.height/2+(lane-1)*38};
        });
        return sorted.map((d,i)=>setupRoute(w,d,i,p.legacy,traffic[i],traffic));

    }));
    w.deployEnd=w.scenario.opening==='waves'?0:Math.max(1,...routes.get(w)!.map(r=>r.stop));
    marchDeployment(w);
    for(const p of plans){
        const guns=p.destinations.filter(d=>d.role==='battery'&&d.sector===p.mainEffort).reduce((s,d)=>s+(w.companies[d.company].gunCount??0),0);
        const y=center(p.mainEffort,w.layout),g=w.generals[p.faction];
        w.say(g.name+(p.legacy?'采用原有阵位':p.role==='attack'?'将主攻放在'+zoneNames[p.mainEffort]+'，集结'+guns+'门炮':'决定据守要点，重点防守'+zoneNames[p.mainEffort]),p.faction,w.layout.width/2,y,2);
    }
    return plans;
}
export function marchDeployment(w:DeploymentWorld){
    const active=routes.get(w);if(!active)return;
    for(const route of active){
        if(route.finished && !route.c.members.some(u=>u.x<0||u.x>w.layout.width))continue;
        const {c,d,points,march,station}=route;
        const t=route.length===0?1:clamp((w.tick-route.delay)/(route.stop-route.delay),0,1);
        const travel=clamp((w.tick-route.delay)/Math.max(1,route.arrival-route.delay),0,1);
        const s=travel*route.length;let j=1;
        while(j<points.length-1&&route.cumulative[j]<s)j++;
        const a=points[j-1],b=points[j],length=Math.max(.001,route.cumulative[j]-route.cumulative[j-1]);
        const u=clamp((s-route.cumulative[j-1])/length,0,1),dx=(b.x-a.x)/length,dy=(b.y-a.y)/length;
        const x=a.x+(b.x-a.x)*u,y=a.y+(b.y-a.y)*u,unfold=route.arrival<route.stop?clamp((w.tick-route.arrival)/(route.stop-route.arrival),0,1):clamp((t-.82)/.18,0,1);
        const blend=unfold*unfold*(3-2*unfold),face=c.faction?-1:1;
        c.vx=w.tick?(x-c.x)*30:0;c.vy=w.tick?(y-c.y)*30:0;c.x=x;c.y=y;c.hx=dx;c.hy=dy;
        if(t===1){c.formation=d.formation;c.hx=Math.cos(route.angle);c.hy=Math.sin(route.angle);c.files=route.files;c.vx=c.vy=0;route.finished=true;if(isArtillery(c)){const a=Math.atan2(c.hy,c.hx);for(const g of c.members){g.aim=a;g.reaimTargetAim=a;g.reaimKind='none';}}}
        for(let k=0;k<c.members.length;k++){
            const unit=c.members[k],front=march[2*k],lateral=march[2*k+1];
            const offX=front*face*(1-blend)+station[2*k]*blend;
            const offY=lateral*face*(1-blend)+station[2*k+1]*blend;
            const targetX=x+offX,targetY=clamp(y+offY,3,w.layout.height-3);
            if(stepSlotRecovery(w,unit,targetX,targetY))continue;
            const px=unit.x,py=unit.y;unit.x=targetX;unit.y=targetY;
            unit.px=w.tick?px:unit.x;unit.py=w.tick?py:unit.y;unit.vx=t>0&&t<1?(unit.x-px)*30:0;unit.vy=t>0&&t<1?(unit.y-py)*30:0;
            if(w.tick && t>0 && t<1)unit.stride+=Math.hypot(unit.x-px,unit.y-py);
            unit.face=t===1?face:dx<0?-1:1;unit.moving=t>0&&t<1;unit.pose=unit.moving?'march':'stand';
        }
    }
}
