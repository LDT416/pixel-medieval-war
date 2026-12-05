import {artillery as isArtillery, guard as isGuard, lineTroop as isLineTroop, mounted as isMounted} from './units/abilities';
import type {Company,Faction,Formation,Order} from './arenaTypes';
import {clampToPlayable,isImpassable,sectorOf,type Layout,type Objective,type Sector} from './maps';
import {PACE} from './scale';
import {Rng} from './rng';
import {formUp} from './strategy';
import {battalionOffsets, companyHalfWidth} from './battalion';
import type {Point} from './types';
import {blocksObjectivePassage,reserveObjectiveStop} from './objectivePassage';
import {commandIntent} from './commands';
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
    const legacy=w.legacySide===f,slow=trait==='cautious'?1.23:trait==='aggressive'?.77:1;
    const scored=intel.map(s=>{
        const jitter=r.next();
        const sc=attacking
            ?(legacy
                ?.58*(1-s.enemyEstimate/total)+s.openness*(trait==='aggressive'?.21:.12)+s.passage*.14+(trait==='cunning'&&s.sector!==1?.16:0)+jitter*.22
                :s.openness*(trait==='aggressive'?.21:.12)+s.passage*.06+(s.sector!==1?.07:0)-l.farms.filter(p=>sectorOf(p.y,l)===s.sector).length*.09+jitter*.005)
            :s.enemyEstimate/total+s.cover*.2+s.passage*.1+jitter*.10;
        return {sector:s.sector,score:sc};
    }).sort((a,b)=>b.score-a.score);
    const mainEffort=scored[0].sector;
    // 牵制战区紧邻主攻战区，确保将军可在 3200px 指挥半径内同步协调主攻与牵制（B3 + R6-02）
    const feint:Sector=(!legacy && attacking) ? (mainEffort===1 ? scored[1].sector : 1) : scored[1].sector;
    const other:Sector=([0,1,2] as const).find(s=>s!==mainEffort && s!==feint) ?? scored[2].sector;
    const plan:BattlePlan={faction:f,role:attacking?'attack':'defend',legacy,mainEffort,feint,intel,reserve:[],destinations:[],breakthrough:null,reserveAt:null,
        phases:[{name:'炮火准备',trigger:0,orders:'hold'},{name:'散兵接近',trigger:Math.round(490*slow),orders:'advance'},
            {name:'主攻部队展开',trigger:Math.round(1120*slow),orders:'advance'},{name:'骑兵扩张战果',trigger:Math.round(3500*slow),orders:'charge'},
            {name:'投入预备队',trigger:Math.round(6500*slow),orders:'advance'}]};
    const frontX=(y:number)=>{
        if(attacking)return l.width/2-face*l.lineGap;
        const slopeOff=trait==='cautious'?190:trait==='steadfast'?120:trait==='cunning'?-5:-25;
        return l.ridgeX+Math.sin(y*.0016+l.seed)*80-face*slopeOff;
    };
    function add(c:Company,x:number,y:number,role:Role,formation:Formation,objective?:Objective){
        x=clamp(x,150,l.width-150);y=clamp(y,160,l.height-160);
        if(l.zones.length>0){
            const safe=clampToPlayable(x,y,l,110);
            x=safe.x;y=safe.y;
        }
        if (!legacy && foot(c) && formation==='line') {
            const files=Math.ceil(c.members.length/c.ranks);
            const clearance=Math.hypot((files-1)*6.5,(c.ranks-1)*15)+11;
            const site=objective ?? l.objectives.find(p=>blocksObjectivePassage(l,p,{x,y},clearance));
            if(site){
                const stop=reserveObjectiveStop(w,c,site,{x:f?l.width:0,y});
                x=stop?.x??c.x; y=stop?.y??c.y;
                if(l.zones.length>0){
                    const safe=clampToPlayable(x,y,l,110);
                    x=safe.x;y=safe.y;
                }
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
        let safeY=clamp(by, 180 + batWidth*0.5, l.height - 180 - batWidth*0.5);
        let safeX=clamp(bx, 220, l.width - 220);
        if(l.zones.length>0){
            const safe=clampToPlayable(safeX,safeY,l,110);
            safeX=safe.x;safeY=safe.y;
        }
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
            // 攻方按拿破仑原则偏向决定点集中优势兵力，同时保证牵制与掩护各至少有 1 营防空虚；守方均衡覆盖三战区
            const perSector:[typeof ownBats,typeof ownBats,typeof ownBats]=[[],[],[]];
            const order:[Sector,Sector,Sector]=[mainEffort,feint,other];
            if(attacking && role==='front'){
                // 攻方按拿破仑决定点集中原则（B1）：主攻战区配最多一线营，同时保证牵制与掩护各至少 1 营防空虚
                const pattern:[Sector,Sector,Sector,Sector,Sector]=[mainEffort,feint,other,mainEffort,mainEffort];
                bats.forEach((b,i)=>perSector[pattern[i%pattern.length]].push(b));
            }else if(attacking && role==='reserve'){
                // 二线预备营优先配置在决定点后方，支撑主攻集中（B1）与梯次投入
                const pattern:[Sector,Sector,Sector]=[mainEffort,mainEffort,feint];
                bats.forEach((b,i)=>perSector[pattern[i%pattern.length]].push(b));
            }else{
                bats.forEach((b,i)=>perSector[order[(i+sectorOffset)%3]].push(b));
            }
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
    // 攻方近卫预备队配置在决定点后方 720px 待命（既保留为 reserve，又随时在决定点给予最后一击，支撑 B1）
    layoutLine(guardBats, frontX, attacking ? 720 : (trait==='steadfast'||trait==='cautious'?780:560), 'reserve', attacking, 0);

    // 未编入营的独立步兵连（农庄守军 + 独立轻步/来复枪散兵连）
    if(looseFoot.length){
        const farmObj=l.objectives.find(p=>p.kind==='farm');
        const looseSkirms=looseFoot.filter(c=>c.variant==='voltigeur'||c.variant==='rifles');
        const looseOthers=looseFoot.filter(c=>c.variant!=='voltigeur'&&c.variant!=='rifles');
        looseOthers.forEach((c,i)=>{
            if(!attacking && c.line===6 && farmObj){
                add(c, farmObj.x, farmObj.y, 'garrison', 'line', farmObj);
            }else{
                const y=center(feint,l)+(i-(looseOthers.length-1)*0.5)*180;
                add(c, frontX(y)-face*200, y, 'front', 'line');
            }
        });
        looseSkirms.forEach((c,i)=>{
            const y=l.height*0.16+(i+0.5)*(l.height*0.68/Math.max(1,looseSkirms.length));
            add(c, frontX(y)+face*240, y, 'front', 'skirmish');
        });
    }
    if(attacking){
        // R6-01 B2 大炮群：开局即把 >=50%（单连 100%，多连 >=60%）可用火炮集中在决定点战区
        let assigned=0;
        const totalGuns=guns.reduce((s,c)=>s+c.alive,0);
        // 2. 其余炮兵：不把孤立炮连放在无步兵掩护的空战区（防 1200 规模因单炮连受损丢失整战区）
        const activeInfSectorsPre = new Set(ownBats.map(b => b.sector));
        guns.forEach((c,i)=>{
            let sector:Sector=guns.length===1?mainEffort:assigned<totalGuns*.60?mainEffort:feint;assigned+=c.alive;
            if(!legacy && activeInfSectorsPre.size>0 && !activeInfSectorsPre.has(sector)) sector=mainEffort;
            const y=center(sector,l)+(i-(guns.length-1)/2)*160;add(c,frontX(y)-face*60,y,'battery','battery');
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
    const activeInfSectors=new Set(ownBats.map(b=>b.sector));
    horses.forEach((c,i)=>{
        let sector:Sector=attacking?(mainEffort!==1?mainEffort:wing):(i%2?2:0);
        // 避免在无步兵驻守的空战区孤零零放 1 队骑兵导致损失十几骑即触发失守该战区（1200 规模尤甚）
        if(!legacy && activeInfSectors.size>0 && !activeInfSectors.has(sector)){
            sector=activeInfSectors.has(mainEffort)?mainEffort:feint;
        }
        const y=center(sector,l)+(i-(horses.length-1)/2)*140;
        add(c,frontX(y)-face*(attacking?470:660),y,'horse','diamond');
    });
    const staff=own.find(c=>c.line===5);
    if(staff){
        // 攻方总司令靠前配置在主攻与牵制战区结合部后方 950px，确保主攻与牵制营均在 3200px 指挥半径内
        const y=(!legacy && attacking) ? (center(mainEffort,l)+center(feint,l))*0.5 : center(1,l);
        const staffBack=(!legacy && attacking) ? 950 : 1290;
        add(staff,frontX(y)-face*staffBack,y,'staff','staff');
    }
    return plan;
}

type MarchTraffic=Pick<Company,'id'|'faction'|'alive'|'status'|'x'|'y'> & {wave:number;setback?:number};
function playableEdgeY(l:Layout,x:number,fallbackY:number):number{
    const x0=clamp(x,80,l.width-80);
    const xIn=x0<l.width*.5?Math.min(l.width-80,x0+420):Math.max(80,x0-420);
    let bestLen=0,bestStart=240,bestEnd=l.height-240;
    let curStart=-1;
    for(let y=240;y<=l.height-240;y+=80){
        const ok=!isImpassable(x0,y,l)&&!isImpassable(xIn,y,l);
        if(ok){
            if(curStart<0)curStart=y;
            const len=y-curStart;
            if(len>bestLen){bestLen=len;bestStart=curStart;bestEnd=y;}
        }else{
            curStart=-1;
        }
    }
    if(bestLen<=0)return clampToPlayable(x0,fallbackY,l,180).y;
    return (bestStart+bestEnd)*.5;
}
function openingStart(w:DeploymentWorld,d:Destination,i:number,count:number):MarchTraffic {
    const c=w.companies[d.company];
    // Give each column a separate gate, in the same lateral order as its destination.
    const gates=Math.min(count,Math.max(1,Math.floor((w.layout.height-320)/120)));
    const gate=Math.floor(i*gates/count),wave=i-Math.ceil(gate*count/gates);
    let x=c.faction?w.layout.width-80:80;
    let y=160+(w.layout.height-320)*(gate+.5)/gates;
    if(w.layout.zones.length>0&&isImpassable(x,y,w.layout)){
        const safe=clampToPlayable(x,y,w.layout,140);
        x=safe.x;y=safe.y;
    }
    return {wave,x,y,id:c.id,faction:c.faction,alive:c.alive,status:c.status};
}
function setupRoute(w:DeploymentWorld,d:Destination,i:number,legacy:boolean,start:MarchTraffic,traffic:MarchTraffic[]):Route{
    const c=w.companies[d.company],f=c.faction,face=f?-1:1;
    const historic=!!w.scenario.historicalEntry;
    const pace=historic?(isMounted(c)?Math.min(c.speed,PACE.horseTrot):d.formation==='skirmish'?Math.min(c.speed,Math.round(PACE.footMarch*1.15)):Math.min(c.speed,PACE.footMarch)):c.speed;
    let points:Point[], delay:number, arrival:number, stop:number;
    if(historic){
        delay=0;
        let fork={x:f?w.layout.width-480:480,y:start.y};
        if(w.layout.zones.length>0&&isImpassable(fork.x,fork.y,w.layout)){
            fork=clampToPlayable(fork.x,fork.y,w.layout,110);
        }
        const path=w.marchRoutes.path(fork.x,fork.y,d.x,d.y,traffic,f,c.id);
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
        points=[{x:f?w.layout.width+setback:-setback,y:start.y},start,fork,...path];
    }else{
        delay=(i%4)*6;
        const maxLead=Math.max(180,(PACE.deploymentTicks-delay-24)*pace/30*.92);
        let startX=clamp(d.x-face*maxLead,60,w.layout.width-60);
        let startY=d.y;
        if(w.layout.zones.length>0&&isImpassable(startX,startY,w.layout)){
            const safe=clampToPlayable(startX,startY,w.layout,90);
            startX=safe.x;startY=safe.y;
        }
        const path=w.marchRoutes.path(startX,startY,d.x,d.y,traffic,f,c.id);
        points=[{x:startX,y:startY},...(path.length?path:[{x:d.x,y:d.y}])];
    }
    const cumulative=[0];for(let j=1;j<points.length;j++)cumulative[j]=cumulative[j-1]+dist(points[j],points[j-1]);
    arrival=historic?delay+Math.ceil(30*cumulative[cumulative.length-1]/pace):PACE.deploymentTicks-24;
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
    if(historic){
        const colFiles=isArtillery(c)?1:isMounted(c)?2:(c.members.length>=60?6:3);
        const rowGap=isArtillery(c)?44:isMounted(c)?26:13;
        const latGap=isArtillery(c)?0:isMounted(c)?15:11;
        for(let k=0;k<c.members.length;k++){march[2*k]=-Math.floor(k/colFiles)*rowGap;march[2*k+1]=(k%colFiles-(colFiles-1)/2)*latGap;}
    }
    let unfoldTicks=0;
    if(historic)for(const [k,u] of c.members.entries()){
        const travel=Math.hypot(march[2*k]*face-station[2*k],march[2*k+1]*face-station[2*k+1]);
        unfoldTicks=Math.max(unfoldTicks,Math.ceil(45*travel/u.speed));
    }
    stop=historic?arrival+unfoldTicks:PACE.deploymentTicks;
    c.entering=true;
    return {c,d,points,cumulative,length:cumulative[cumulative.length-1],delay,arrival,stop,march,station,angle,files,finished:false};
}
/** 保持炮兵连 4～6 门炮编制完整，不拆成 1 门孤炮。 */
function detachBridgeGuns(_w:DeploymentWorld){
    return new Map<number,Objective>();
}
export function isInsideEntryBounds(w:DeploymentWorld,c:Company):boolean{
    return c.x>40 && c.x<w.layout.width-40 && c.members.every(u=>u.hp<=0||(u.x>=4&&u.x<=w.layout.width-4));
}
export function exitDeployment(w:DeploymentWorld,c:Company,convertToLine=true){
    if(!c.entering)return;
    c.entering=false;
    c.vx=0;c.vy=0;
    const active=routes.get(w);
    const route=active?.find(r=>r.c===c);
    if(route)route.finished=true;
    if(convertToLine && c.line!==5){
        const targetForm=route?.d.formation ?? (isArtillery(c)?'battery':isMounted(c)?'diamond':'line');
        if(c.formation!==targetForm){
            c.formation=targetForm;
            c.files=Math.max(1,Math.ceil(c.members.length/Math.max(1,c.ranks)));
            c.formUntil=w.tick+25;
        }
    }
    if(isArtillery(c)){
        const a=Math.atan2(c.hy,c.hx);
        for(const g of c.members){g.aim=a;g.reaimTargetAim=a;g.reaimKind='none';}
    }
    for(const u of c.members)if(u.hp>0){u.vx=0;u.vy=0;u.moving=false;}
}
export function finishAllDeployments(w:DeploymentWorld){
    const active=routes.get(w);
    if(active){
        for(const route of active){
            if(route.finished && !route.c.entering)continue;
            const {c,d}=route;
            c.x=c.homeX=c.gx=d.x;c.y=c.homeY=c.gy=d.y;
            c.hx=Math.cos(route.angle);c.hy=Math.sin(route.angle);
            c.formation=d.formation;c.files=route.files;
            c.vx=0;c.vy=0;c.entering=false;route.finished=true;
            formUp(c);
            const face=c.faction?-1:1;
            for(const u of c.members)if(u.hp>0){
                u.px=u.x;u.py=u.y;u.vx=0;u.vy=0;u.moving=false;u.pose='stand';u.face=face;
                if(isArtillery(c)){u.aim=route.angle;u.reaimTargetAim=route.angle;u.reaimKind='none';}
            }
        }
    }
    for(const c of w.companies)c.entering=false;
    for(const b of w.battalions){
        const comps=b.companies.map(id=>w.companies[id]).filter(c=>c&&c.alive>0&&c.status!=='gone');
        if(comps.length){
            b.x=b.homeX=b.gx=comps.reduce((s,c)=>s+c.x,0)/comps.length;
            b.y=b.homeY=b.gy=comps.reduce((s,c)=>s+c.y,0)/comps.length;
            b.hx=comps[0].hx;b.hy=comps[0].hy;
        }
        b.stoppedAt=w.tick;b.aligned=true;
    }
    w.deployEnd=w.tick;
    w.crowd.reset(w.layout);w.crowd.step(w);w.hash.rebuild(w.units);
}
export function prepareDeployment(w:DeploymentWorld):[BattlePlan,BattlePlan]{
    const bridgeGuns=detachBridgeGuns(w);
    const plans=([0,1] as const).map(f=>planSide(w,f,new Rng(w.seed^(f?0x61726368:0x706c616e)),bridgeGuns)) as [BattlePlan,BattlePlan];
    const sandboxInstant=(w.scenario.mode==='sandbox'||w.scenario.mode==='command'||w.hasEldritch) && !w.scenario.historicalEntry;
    if(sandboxInstant){
        for(const p of plans){
            for(const c of w.companies.filter(c=>c.faction===p.faction)){
                if(!p.destinations.some(d=>d.company===c.id))p.destinations.push({company:c.id,x:c.x,y:c.y,sector:c.sector,role:'front',formation:c.formation});
            }
            for(const d of p.destinations){
                const target=w.stations.get(d.company);
                if(target){d.x=target.x;d.y=target.y;d.sector=sectorOf(d.y,w.layout);delete d.objectiveId;}
                const c=w.companies[d.company];
                const edit=w.scenario.orders.find(o=>o.company===c.id)??w.stations.get(c.id);
                const angle=edit?.facing??(c.faction?Math.PI:0);
                c.entering=false;
                c.x=c.homeX=c.gx=d.x;c.y=c.homeY=c.gy=d.y;
                c.hx=Math.cos(angle);c.hy=Math.sin(angle);
                c.sector=d.sector;c.initialFront=c.homeX+(c.faction?-1:1)*170;
                if(edit?.width){c.frontage=edit.width;c.ranks=clamp(Math.round(c.capacity/(1+edit.width/13)),2,4);}
                c.formation=d.formation;c.vx=0;c.vy=0;
                formUp(c);
                const face=c.faction?-1:1;
                for(const u of c.members){
                    if(w.layout.zones.length>0&&isImpassable(u.x,u.y,w.layout)){
                        const safe=clampToPlayable(u.x,u.y,w.layout,24);
                        u.x=safe.x;u.y=safe.y;
                    }
                    u.px=u.x;u.py=u.y;u.vx=0;u.vy=0;u.moving=false;u.pose='stand';u.face=face;
                    if(isArtillery(c)){u.aim=angle;u.reaimTargetAim=angle;u.reaimKind='none';}
                }
            }
            for(const b of w.battalions.filter(b=>b.faction===p.faction)){
                const comps=b.companies.map(id=>w.companies[id]).filter(Boolean);
                if(comps.length){
                    b.x=b.homeX=b.gx=comps.reduce((n,c)=>n+c.x,0)/comps.length;
                    b.y=b.homeY=b.gy=comps.reduce((n,c)=>n+c.y,0)/comps.length;
                    b.hx=comps[0].hx;b.hy=comps[0].hy;
                    b.sector=sectorOf(b.y,w.layout);
                }
                b.stoppedAt=0;b.aligned=true;
            }
        }
        routes.set(w,[]);
        w.deployEnd=0;
        return plans;
    }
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
        const vanguardHorses = new Set(p.destinations.filter(d => d.role === 'horse').slice(0, 1).map(d => d.company));
        const priority=(d:Destination)=>d.role==='staff'?5:d.role==='horse'?(vanguardHorses.has(d.company)?0:3):d.formation==='skirmish'?1:d.role==='front'?2:d.role==='battery'?4:4;
        const sorted=[...p.destinations].sort((a,b)=>{
            if(w.scenario.historicalEntry){
                const pr=priority(a)-priority(b);
                if(pr!==0)return pr;
                const ca=w.companies[a.company],cb=w.companies[b.company];
                if(ca.battalion!==cb.battalion)return ca.battalion-cb.battalion;
                if(ca.battalion>=0&&ca.battalionSlot!==cb.battalionSlot)return ca.battalionSlot-cb.battalionSlot;
            }
            return a.y-b.y||a.company-b.company;
        });
        const lanes=w.scenario.historicalEntry?(sorted.length>=6?3:Math.max(1,sorted.length)):1;
        const queueDepth=new Array(lanes).fill(24);
        const traffic=sorted.map((d,i)=>{
            const start=openingStart(w,d,i,sorted.length);
            if(!w.scenario.historicalEntry)return start;
            const lane=i%lanes,c=w.companies[d.company],horse=isMounted(c),gun=isArtillery(c);
            const setback=queueDepth[lane];
            const colFiles=gun?1:horse?2:(c.members.length>=60?6:3);
            const colLen=gun?(c.members.length-1)*44+28:horse?(Math.ceil(c.members.length/2)-1)*26+22:(Math.ceil(c.members.length/colFiles)-1)*13+12;
            queueDepth[lane]+=colLen+108;
            let entryY=w.layout.height/2+(lane-(lanes-1)/2)*40;
            if(w.layout.zones.length>0){
                const edgeX=c.faction?w.layout.width-80:80;
                const centerY=playableEdgeY(w.layout,edgeX,w.layout.height/2);
                entryY=centerY+(lane-(lanes-1)/2)*40;
            }
            return {...start,wave:Math.floor(i/lanes),setback,y:entryY};
        });
        return sorted.map((d,i)=>setupRoute(w,d,i,p.legacy,traffic[i],traffic));
    }));
    w.deployEnd=Math.max(1,...routes.get(w)!.map(r=>r.stop));
    marchDeployment(w);
    for(const p of plans){
        const guns=p.destinations.filter(d=>d.role==='battery'&&d.sector===p.mainEffort).reduce((s,d)=>s+w.companies[d.company].alive,0);
        const y=center(p.mainEffort,w.layout),g=w.generals[p.faction];
        w.say(g.name+(p.legacy?'采用原有阵位':p.role==='attack'?'将主攻放在'+zoneNames[p.mainEffort]+'，集结'+guns+'门炮':'决定据守要点，重点防守'+zoneNames[p.mainEffort]),p.faction,w.layout.width/2,y,2);
    }
    return plans;
}
export function marchDeployment(w:DeploymentWorld){
    const active=routes.get(w);if(!active)return;
    for(const route of active){
        const {c,d,points,march,station}=route;
        if(!c.entering)continue;
        if(route.finished && !c.members.some(u=>u.x<0||u.x>w.layout.width)){c.entering=false;continue;}
        // 入场期间一旦进入地图边界内且收到玩家指令、遭受炮火或近距接敌，立即脱离入场轨响应模拟
        if(w.tick>0 && isInsideEntryBounds(w,c)){
            const bat=c.battalion>=0?w.battalions[c.battalion]:undefined;
            const playerOrdered=w.controller[c.faction]==='player' && (!!commandIntent(c) || !!(bat && commandIntent(bat)));
            if(playerOrdered){
                exitDeployment(w,c,!commandIntent(c)?.formation && !(bat && commandIntent(bat)?.formation));
                continue;
            }
            let underThreat=c.underFire>w.tick || c.losses>0;
            if(!underThreat && (w.tick+c.id)%6===0){
                for(const o of w.companies){
                    if(o.faction===c.faction||o.alive<=0||o.status==='gone'||o.status==='rout'||o.line===5)continue;
                    if(Math.hypot(o.x-c.x,o.y-c.y)<=900){underThreat=true;break;}
                }
            }
            if(underThreat){
                exitDeployment(w,c,true);
                c.homeX=c.x;c.homeY=c.y;
                continue;
            }
        }
        const t=route.length===0?1:clamp((w.tick-route.delay)/(route.stop-route.delay),0,1);
        const travel=clamp((w.tick-route.delay)/Math.max(1,route.arrival-route.delay),0,1);
        const s=travel*route.length;let j=1;
        while(j<points.length-1&&route.cumulative[j]<s)j++;
        const a=points[j-1],b=points[j],length=Math.max(.001,route.cumulative[j]-route.cumulative[j-1]);
        const u=clamp((s-route.cumulative[j-1])/length,0,1),dx=(b.x-a.x)/length,dy=(b.y-a.y)/length;
        const x=a.x+(b.x-a.x)*u,y=a.y+(b.y-a.y)*u,unfold=route.arrival<route.stop?clamp((w.tick-route.arrival)/(route.stop-route.arrival),0,1):clamp((t-.82)/.18,0,1);
        const blend=unfold*unfold*(3-2*unfold),face=c.faction?-1:1;
        c.vx=w.tick?(x-c.x)*30:0;c.vy=w.tick?(y-c.y)*30:0;c.x=x;c.y=y;c.hx=dx;c.hy=dy;
        if(t===1){c.formation=d.formation;c.hx=Math.cos(route.angle);c.hy=Math.sin(route.angle);c.files=route.files;c.vx=c.vy=0;route.finished=true;c.entering=false;if(isArtillery(c)){const a=Math.atan2(c.hy,c.hx);for(const g of c.members){g.aim=a;g.reaimTargetAim=a;g.reaimKind='none';}}}
        for(let k=0;k<c.members.length;k++){
            const unit=c.members[k],front=march[2*k],lateral=march[2*k+1];
            const offX=front*face*(1-blend)+station[2*k]*blend;
            const offY=lateral*face*(1-blend)+station[2*k+1]*blend;
            const px=unit.x,py=unit.y;unit.x=x+offX;unit.y=clamp(y+offY,3,w.layout.height-3);
            if(w.layout.zones.length>0&&unit.x>=0&&unit.x<=w.layout.width&&isImpassable(unit.x,unit.y,w.layout)){
                const safe=clampToPlayable(unit.x,unit.y,w.layout,24);
                unit.x=safe.x;unit.y=safe.y;
            }
            unit.px=w.tick?px:unit.x;unit.py=w.tick?py:unit.y;unit.vx=t>0&&t<1?(unit.x-px)*30:0;unit.vy=t>0&&t<1?(unit.y-py)*30:0;
            if(w.tick && t>0 && t<1)unit.stride+=Math.hypot(unit.x-px,unit.y-py);
            unit.face=t===1?face:dx<0?-1:1;unit.moving=t>0&&t<1;unit.pose=unit.moving?'march':'stand';
        }
    }
}
