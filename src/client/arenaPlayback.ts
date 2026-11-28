/// <reference types="vite/client" />
import ArenaWorker from './arenaWorker?worker&inline';
import type {ArenaRequest} from './arenaWorker';
import {SnapshotReader,type Snapshot} from './arenaSnapshot';
import type {Scale} from '../sim/arenaTypes';
import type {BattleMap} from '../sim/maps';

export class ArenaPlayback {
    private worker=new ArenaWorker();
    private reader=new SnapshotReader();
    readonly view=this.reader.view;
    private pending=new Map<number,{resolve:(value:unknown)=>void;reject:(e:Error)=>void}>();
    private id=0;
    private generation=0;
    private busy=false;
    private buffer?:ArrayBuffer;
    constructor(){
        // UI commands belong to the authoritative world, even when issued on its render view.
        Object.assign(this.view,{issue:(command:unknown)=>this.issue(command)});
        this.worker.onmessage=({data})=>{
            const p=this.pending.get(data.id);
            if(!p)return;
            this.pending.delete(data.id);
            if(data.error)p.reject(Error(data.error));else p.resolve(data.result);
        };
        this.worker.onerror=e=>{
            for(const p of this.pending.values())p.reject(Error(e.message));
            this.pending.clear();
        };
    }
    private send<T>(request:ArenaRequest,transfer:Transferable[]=[]):Promise<T>{
        return new Promise((resolve,reject)=>{
            const id=++this.id;
            this.pending.set(id,{resolve:value=>resolve(value as T),reject});
            this.worker.postMessage({id,request},transfer);
        });
    }
    async reset(scale:Scale,seed:number,map:BattleMap){
        const generation=++this.generation;
        this.busy=true;
        try{
            const frame=await this.send<Snapshot>({kind:'reset',scale,seed,map});
            if(generation!==this.generation)return false;
            this.reader.apply(frame);this.buffer=frame.data.buffer;
            return true;
        }finally{if(generation===this.generation)this.busy=false;}
    }
    advance(count:number,ready:()=>void,fail:(e:Error)=>void){
        if(this.busy || count<1)return false;
        this.busy=true;
        const generation=this.generation,buffer=this.buffer;
        this.buffer=undefined;
        void this.send<Snapshot>({kind:'step',count,buffer},buffer?[buffer]:[]).then(frame=>{
            if(generation!==this.generation)return;
            this.reader.apply(frame);this.buffer=frame.data.buffer;
            ready();
        }).catch(fail).finally(()=>{if(generation===this.generation)this.busy=false;});
        return true;
    }
    issue(command:unknown){return this.send<unknown>({kind:'issue',command});}
}
