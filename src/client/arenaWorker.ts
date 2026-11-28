import {SimWorld} from '../sim/world';
import {withBattleMap,type BattleMap} from '../sim/maps';
import type {Scale,BattleEvent} from '../sim/arenaTypes';
import {SnapshotWriter} from './arenaSnapshot';

export type ArenaRequest=
    | {kind:'reset';seed:number;scale:Scale;map:BattleMap}
    | {kind:'step';count:number;buffer?:ArrayBuffer}
    | {kind:'issue';command:unknown};
let world:SimWorld,writer:SnapshotWriter;
self.onmessage=({data}:{data:{id:number;request:ArenaRequest}})=>{
    const {id,request}=data;
    try{
        if(request.kind==='issue'){
            const target=world as SimWorld & {issue?:(command:unknown)=>unknown};
            if(!target.issue)throw Error('当前模拟版本尚未提供 w.issue 命令接口');
            self.postMessage({id,result:target.issue(request.command)});return;
        }
        const events:BattleEvent[]=[];
        if(request.kind==='reset'){
            world=withBattleMap(request.map,()=>new SimWorld(request.scale,request.seed));
            writer=new SnapshotWriter();
        }else{
            for(let i=0;i<Math.min(4,request.count)&&!world.ended;i++){
                world.step();
                events.push(...world.events);
                if(world.tick===world.deployEnd)break;
            }
        }
        const snapshot=writer.capture(world,events,request.kind==='step'?request.buffer:undefined);
        self.postMessage({id,result:snapshot},{transfer:[snapshot.data.buffer,snapshot.identities.buffer]});
    }catch(error){self.postMessage({id,error:error instanceof Error?error.message:String(error)});}
};
