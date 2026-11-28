// node tests/t20-determinism.mjs. For each of 24 seeds, compare every tick
// through the final pursuit tick at 2400 units. Compare two direct simulations
// and the production Worker handler running in a separate JS isolate. Hash
// full-precision soldier x/y/HP plus stride, pose, facing, company morale and
// position, RNG state, victory/tick and troop totals (no render rounding).
import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {Worker,workerData,isMainThread,parentPort} from 'node:worker_threads';
import {writeFileSync,appendFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const decoder=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
if(!isMainThread){
    let observed;
    globalThis.self={postMessage:({result,error})=>{if(error)throw Error(error);observed=result;}};
    const {SimWorld}=await decoder(workerData.code);
    const original=SimWorld.prototype.step;
    let hashes=[],state=new Float64Array(),tags=new Map();
    function tag(value){if(!tags.has(value))tags.set(value,tags.size+1);return tags.get(value);}
    SimWorld.prototype.step=function(){
        original.call(this);
        const size=this.units.length*6+this.companies.length*4+10;
        if(state.length!==size)state=new Float64Array(size);
        let n=0;
        for(const u of this.units){
            state[n++]=u.x;state[n++]=u.y;state[n++]=u.hp;
            state[n++]=u.stride;state[n++]=tag(u.pose);state[n++]=u.face;
        }
        for(const c of this.companies){
            state[n++]=c.x;state[n++]=c.y;state[n++]=c.morale;state[n++]=tag(c.status);
        }
        state.set([this.tick,this.rng.state,this.winner??-1,this.endTick,...this.alive,...this.dead,...this.fled],n);
        hashes.push(createHash('sha256').update(Buffer.from(state.buffer)).digest('hex'));
    };
    for(const seed of workerData.seeds){
        function direct(){
            tags.clear();hashes=[];
            const w=new SimWorld(2400,seed);
            while(!w.ended)w.step();
            return hashes;
        }
        if(workerData.role==='direct'){
            const reference=direct();
            assert.deepEqual(direct(),reference);
        }else{
            hashes=[];tags.clear();
            const send=request=>self.onmessage({data:{id:1,request}});
            send({kind:'reset',scale:2400,seed,map:'plain'});
            while(!observed.world.ended)send({kind:'step',count:4,buffer:observed.data.buffer});
        }
        parentPort.postMessage({seed,hashes,role:workerData.role});
    }
}else{
    const {outputFiles}=await build({stdin:{contents:"import './src/client/arenaWorker';export {SimWorld} from './src/sim/world';",resolveDir:process.cwd()},
        bundle:true,platform:'node',format:'esm',write:false});
    const file='docs/shots/T20/determinism.jsonl';
    writeFileSync(file,'');
    const seeds=Array.from({length:24},(_,i)=>7919*(i+1));
    const pending=new Map();
    function compare({seed,hashes,role}){
        const previous=pending.get(seed);
        if(!previous){pending.set(seed,{role,hashes});return;}
        assert.notEqual(previous.role,role);
        assert.deepEqual(hashes,previous.hashes);
        pending.delete(seed);
        const row={seed,ticks:hashes.length,threeRunsMatched:true,last:hashes.at(-1),
            chain:createHash('sha256').update(hashes.join('')).digest('hex')};
        appendFileSync(file,JSON.stringify(row)+'\n');console.log(seed,row.ticks);
    }
    const jobs=[];
    for(const role of ['direct','worker'])for(let i=0;i<3;i++){
        jobs.push(new Promise((ok,fail)=>{
            const w=new Worker(new URL(import.meta.url),{workerData:{role,code:outputFiles[0].text,
                seeds:seeds.filter((_,j)=>j%3===i)}});
            w.on('message',compare);w.on('error',fail);w.on('exit',c=>c?fail(Error('exit '+c)):ok());
        }));
    }
    await Promise.all(jobs);assert.equal(pending.size,0);
}
