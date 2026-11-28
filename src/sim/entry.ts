import type {Company, Faction, Soldier} from './arenaTypes';
import type {Destination} from './deployment';
import type {Point} from './types';
import type {SimWorld} from './world';
import {artillery, mounted} from './units/abilities';
import {formUp} from './strategy';
import {commandIntent} from './commands';

export interface EntryRoute {
    company:number; entryTick:number; activatedAt:number; exitedAt:number;
    gate:Point; branch:Point; destination:Destination;
    phase:'pending'|'road'|'deploy'|'ready';
    completion?:'arrived'|'transferred'|'lost';
}
interface Pending {route:EntryRoute; members:Soldier[];}
function lanes(w:SimWorld,f:Faction): Point[][] {
    const roads=w.layout.roads.filter(r=>r.points.length>1 && r.points[0].x===0 && r.points.at(-1)!.x===w.width)
        .map(r=>f?[...r.points].reverse():[...r.points]).sort((a,b)=>a[0].y-b[0].y);
    if (!roads.length) roads.push([{x:f?w.width:0,y:w.layout.height/2},{x:w.width/2,y:w.layout.height/2}]);
    if (roads.length===1) {
        const p=roads[0], shift=p[0].y+260<w.layout.height-140?260:-260;
        const companion=p.map(q=>({x:q.x,y:Math.max(140,Math.min(w.layout.height-140,q.y+shift))}));
        roads.push(companion);
        if(!f)w.layout.roads.push({width:36,points:companion});
    }
    return roads;
}
function roadPoint(path:Point[], x:number):Point {
    for(let i=1;i<path.length;i++){
        const a=path[i-1], b=path[i];
        if((x-a.x)*(x-b.x)<=0 && a.x!==b.x)return {x,y:a.y+(b.y-a.y)*(x-a.x)/(b.x-a.x)};
    }
    return {x,y:path[0].y};
}
function band(c:Company, firstHorse:number){
    if(c.id===firstHorse || c.variant==='voltigeur' || c.variant==='rifles')return 0;
    if(artillery(c))return 2;
    if(c.line===0 || c.line===6)return 1;
    return 3;
}

export class EntryQueue {
    readonly routes=new Map<number,EntryRoute>();
    readonly pending:Pending[]=[];
    private remaining=new Set<EntryRoute>();
    prepare(w:SimWorld){
        for(const f of [0,1] as const){
            const ways=lanes(w,f), groups:Destination[][]=[[],[],[],[]];
            const firstHorse=w.companies.find(c=>c.faction===f && mounted(c) && c.line!==5)?.id??-1;
            for(const d of w.plans[f].destinations)groups[band(w.companies[d.company],firstHorse)].push(d);
            const starts=[0,150,480,780], ends=[120,540,840,1200];
            groups.forEach((destinations,g)=>{
                // Keep units of the same roster adjacent while spacing companies on each entry lane.
                destinations.sort((a,b)=>w.companies[a.company].battalion-w.companies[b.company].battalion || a.company-b.company);
                // Match entry roads to destinations. Share gates in time, so units
                // that take the same road avoid filing through one another on entry.
                const assigned=destinations.map(d=>ways.reduce((best,path)=>
                    Math.abs(path[0].y-d.y)<Math.abs(best[0].y-d.y)?path:best));
                const load=ways.map(path=>assigned.filter(p=>p===path).length), used=ways.map(()=>0);
                destinations.forEach((d,i)=>{
                    const lane=assigned[i], face=f?-1:1, laneIndex=ways.indexOf(lane);
                    const wave=used[laneIndex]++, waves=load[laneIndex];
                    const entryTick=starts[g]+Math.round((ends[g]-starts[g])*wave/Math.max(1,waves-1));
                    const gate=roadPoint(lane,f?w.width-100:100);
                    const branch=roadPoint(lane,gate.x+face*Math.min(2300,Math.abs(d.x-gate.x)*.48));
                    const r:EntryRoute={company:d.company,entryTick,activatedAt:-1,exitedAt:-1,gate,branch,destination:d,phase:'pending'};
                    this.routes.set(d.company,r);this.remaining.add(r);this.pending.push({route:r,members:w.companies[d.company].members});
                });
            });
        }
        this.pending.sort((a,b)=>a.route.entryTick-b.route.entryTick || a.route.company-b.route.company);
        // Reserve final IDs before logistics captures officer IDs, then expose only active soldiers.
        const ids=new Map<number,number>();
        for(const p of this.pending)for(const u of p.members)ids.set(u.id,ids.size);
        for(const p of this.pending)for(const u of p.members){
            u.entryState='RESERVE';
            u.id=ids.get(u.id)!;
            if(u.gunId!==undefined)u.gunId=ids.get(u.gunId)!;
            if(u.crewIds)u.crewIds=u.crewIds.map(id=>ids.get(id)!);
        }
    }
    stage(w:SimWorld) {
        w.units.length=0;
        for(const p of this.pending){
            const c=w.companies[p.route.company];
            c.entryState='RESERVE';c.alive=0;c.members=[];c.x=p.route.gate.x;c.y=p.route.gate.y;
            if(c.line===5)w.generals[c.faction].unit=null;
        }
        this.update(w);
    }
    update(w:SimWorld){
        while(this.pending.length && this.pending[0].route.entryTick<=w.tick){
            const p=this.pending.shift()!, r=p.route, c=w.companies[r.company];
            c.entryState='ACTIVE';c.members=p.members;c.alive=c.members.length;
            c.x=r.gate.x;c.y=r.gate.y;c.gx=c.homeX=r.branch.x;c.gy=c.homeY=r.branch.y;
            c.vx=c.vy=0;c.hx=c.faction?-1:1;c.hy=0;
            c.formation='column';c.limbered=artillery(c);c.deployUntil=0;
            formUp(c);
            for(const u of p.members){u.entryState='ACTIVE';w.units.push(u);}
            if(c.line===5)w.generals[c.faction].unit=c.members.find(u=>u.general)??null;
            r.phase='road';r.activatedAt=w.tick;
            if(w.controller[c.faction]==='ai')w.issue({tick:w.tick+1,faction:c.faction,source:'ai',unitKind:'company',units:[c.id],kind:'move',...r.branch,formation:'column'});
        }
        for(const r of this.remaining){
            if(r.phase==='pending')continue;
            const c=w.companies[r.company];
            if(r.exitedAt<0 && Math.min(c.x,w.width-c.x)>300)r.exitedAt=w.tick;
            if(!c.alive || c.status==='rout' || c.status==='gone'){r.phase='ready';r.completion='lost';}
            if(r.phase==='ready'){
                r.completion??='transferred';
                this.remaining.delete(r);continue;
            }
            if(w.tick%6!==1)continue;
            const goal=r.phase==='road'?r.branch:r.destination;
            const alreadyOrdered=commandIntent(c);
            if(w.controller[c.faction]==='player' && alreadyOrdered?.movement){r.phase='ready';continue;}
            if(Math.hypot(c.x-goal.x,c.y-goal.y)>115)continue;
            // The neutral ingress motion stops at the first branch for an unscripted player.
            if(w.controller[c.faction]==='player'){r.phase='ready';continue;}
            if(r.phase==='road'){
                r.phase='deploy';
                w.issue({tick:w.tick+1,faction:c.faction,source:'ai',unitKind:'company',units:[c.id],kind:'move',x:r.destination.x,y:r.destination.y,formation:'column'});
            }else{
                r.phase='ready';r.completion='arrived';
                w.issue({tick:w.tick+1,faction:c.faction,source:'ai',unitKind:'company',units:[c.id],kind:'formation',formation:r.destination.formation});
                if(artillery(c))w.issue({tick:w.tick+1,faction:c.faction,source:'ai',unitKind:'company',units:[c.id],kind:'unlimber'});
            }
        }
    }
}
