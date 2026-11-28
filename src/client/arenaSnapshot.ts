import {kinds, type Action, type BattleEvent, type Round, type Soldier} from '../sim/arenaTypes';
import {setLayout} from '../sim/maps';
import {SimWorld} from '../sim/world';

const motions:Action[]=['stand','march','run','aim','load','thrust','recoil','kneel','kneelLoad'];
const stride=17;
const identityStride=4;
export class SnapshotWriter {
    private knownUnits=0;
    private poses=[...motions];
    private poseIndex=new Map(motions.map((pose,i)=>[pose,i]));
    private knownCompanies=0;
    private newsCount=0;
    private samples=0;
    private works=0;
    private readonly rounds=new WeakMap<Round,number>();
    private nextRound=1;
    capture(w:SimWorld,events:BattleEvent[],buffer?:ArrayBuffer){
        const initial=this.knownUnits===0;
        const length=w.units.length*stride;
        const data=buffer?.byteLength===length*4?new Float32Array(buffer):new Float32Array(length);
        for(let i=0;i<w.units.length;i++){
            const u=w.units[i],k=i*stride;
            data[k]=u.x;data[k+1]=u.y;data[k+2]=u.px;data[k+3]=u.py;
            data[k+4]=u.vx;data[k+5]=u.vy;data[k+6]=u.stride;data[k+7]=u.hp;
            let pose=this.poseIndex.get(u.pose);
            if(pose===undefined){pose=this.poses.length;this.poses.push(u.pose);this.poseIndex.set(u.pose,pose);}
            data[k+8]=u.face;data[k+9]=pose;data[k+10]=u.hitAt;
            data[k+11]=u.firedAt;data[k+12]=u.diedAt;data[k+13]=Number(u.moving);
            data[k+14]=Number(u.escaped);data[k+15]=(u as Soldier & {air?:number}).air??0;data[k+16]=u.aimTarget;
        }
        const identities=new Uint32Array((w.units.length-this.knownUnits)*identityStride);
        for(let i=this.knownUnits;i<w.units.length;i++){
            const u=w.units[i],k=(i-this.knownUnits)*identityStride;
            identities[k]=u.faction;identities[k+1]=kinds.indexOf(u.kind);identities[k+2]=u.company;
            identities[k+3]=Number(u.staff)|Number(u.officer)<<1|Number(u.general)<<2;
        }
        const addedCompanies=w.companies.slice(this.knownCompanies).map(c=>({...c,members:c.members.map(u=>u.id)}));
        const addedNews=w.news.slice(this.newsCount),timeline=w.timeline.slice(this.samples);
        this.knownUnits=w.units.length;this.knownCompanies=w.companies.length;
        this.newsCount=w.news.length;this.samples=w.timeline.length;
        const earthworks=w.earthworks.list.slice(this.works);this.works=w.earthworks.list.length;
        const companies=w.companies.map(c=>({
            x:c.x,y:c.y,hx:c.hx,hy:c.hy,gx:c.gx,gy:c.gy,vx:c.vx,vy:c.vy,alive:c.alive,
            status:c.status,order:c.order,formation:c.formation,engaged:c.engaged,line:c.line,
            morale:c.morale,kills:c.kills,losses:c.losses,chargeAt:c.chargeAt,target:c.target,
            routs:c.routs,rallies:c.rallies,volleys:c.volleys,captures:c.captures,charges:c.charges
        }));
        const rounds=w.rounds.map(r=>{
            let id=this.rounds.get(r);
            if(id===undefined){id=this.nextRound++;this.rounds.set(r,id);}
            return {id,...r,gun:r.gun.id};
        });
        const logistics=w.logistics;
        return {data,identities,poses:this.poses,addedCompanies,companies,rounds,events,addedNews,timeline,earthworks,
            layout:initial?w.layout:null,objectives:w.layout.objectives,claims:w.layout.objectives.map(p=>w.objectives.claim(p.id)),
            reports:[w.sight.latest(w,0),w.sight.latest(w,1)],plans:initial||w.ended?w.plans:null,
            logistics:{wagons:logistics.wagons,couriers:logistics.couriers,brigades:logistics.brigades,
                corps:logistics.corps,support:logistics.support},
            generals:w.generals.map(g=>({...g,unit:g.unit?.id??null})),
            world:{tick:w.tick,seed:w.seed,scale:w.scale,weather:w.weather,deployEnd:w.deployEnd,
                posture:w.posture,openingOdds:w.openingOdds,ended:w.ended,endTick:w.endTick,winner:w.winner,
                reason:w.reason,alive:w.alive,dead:w.dead,fled:w.fled,reinforcement:w.reinforcement,
                stationaryFrames:w.stationaryFrames,toggles:w.toggles,flips:w.flips,slotMoves:w.slotMoves,
                turningPoints:w.turningPoints}};
    }
}
export type Snapshot=ReturnType<SnapshotWriter['capture']>;
/** A persistent render view. Only the worker owns and advances simulation state. */
export class SnapshotReader {
    readonly view:SimWorld=Object.create(SimWorld.prototype);
    private rounds=new Map<number,Round>();
    apply(s:Snapshot){
        const w=this.view;
        if(s.layout){
            this.rounds.clear();
            Object.assign(w,{layout:s.layout,units:[],companies:[],news:[],timeline:[],earthworks:{list:[]}});
            setLayout(s.layout);
        }
        Object.assign(w,s.world);
        if(s.plans)w.plans=s.plans;
        for(let k=0;k<s.identities.length;k+=identityStride){
            const a=s.identities,flags=a[k+3];
            // Only display metadata lives here. Authoritative soldiers stay in SimWorld in the worker.
            w.units.push({id:w.units.length,faction:a[k],kind:kinds[a[k+1]],company:a[k+2],
                staff:!!(flags&1),officer:!!(flags&2),general:!!(flags&4)} as Soldier);
        }
        for(const c of s.addedCompanies)w.companies.push({...c,members:c.members.map(i=>w.units[i])});
        const d=s.data;
        for(let i=0;i<w.units.length;i++){
            const u=w.units[i],k=i*stride;
            u.x=d[k];u.y=d[k+1];u.px=d[k+2];u.py=d[k+3];u.vx=d[k+4];u.vy=d[k+5];
            u.stride=d[k+6];u.hp=d[k+7];u.face=d[k+8];u.pose=s.poses[d[k+9]];u.hitAt=d[k+10];
            u.firedAt=d[k+11];u.diedAt=d[k+12];u.moving=!!d[k+13];u.escaped=!!d[k+14];
            (u as Soldier & {air:number}).air=d[k+15];u.aimTarget=d[k+16];
        }
        for(let i=0;i<s.companies.length;i++)Object.assign(w.companies[i],s.companies[i]);
        w.generals=s.generals.map(g=>({...g,unit:g.unit===null?null:w.units[g.unit]}));
        const active=new Map<number,Round>();
        w.rounds=s.rounds.map(r=>{
            const value=Object.assign(this.rounds.get(r.id)??{},r,{gun:w.units[r.gun]});
            active.set(r.id,value);return value;
        });
        this.rounds=active;
        w.events=s.events;w.news.push(...s.addedNews);w.timeline.push(...s.timeline);
        w.earthworks.list.push(...s.earthworks);w.layout.objectives=s.objectives;
        Object.assign(w,{logistics:s.logistics,sight:{latest:(_:unknown,f:number)=>s.reports[f]},
            objectives:{claim:(id:number)=>s.claims[id]}});
    }
}
