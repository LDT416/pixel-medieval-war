// node tests/t20-measure.mjs before|after|perf|profile [source directory]
// After both perf runs, verify-worst repeats the worst seed at each scale separately.
// 24 seeds numbered 7919..190056. Timing includes every active step starting at tick 1,
// up to 6000. A short run is a failed sample. Quantile is nearest rank. E7 counts
// projectiles and all deaths through the end of pursuit. Each seed has equal weight.
import {build} from 'esbuild';
import {mkdirSync, appendFileSync, writeFileSync, readFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {cpus} from 'node:os';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
const [mode='perf', root='.']=process.argv.slice(2);
const selectedScale=process.argv[4]?Number(process.argv[4]):null;
if(selectedScale!==null && ![4800,8000].includes(selectedScale))throw Error('Expected 4800 or 8000');
const dir='docs/shots/T20';
function measure(SimWorld, seed, scale, timing) {
    const world=new SimWorld(scale,seed), times=[];
    while(!world.ended && (!timing || world.tick<6000)){
        const t=performance.now();
        world.step();
        if(timing)times.push(performance.now()-t);
    }
    if(timing){
        times.sort((a,b)=>a-b);
        return {seed,scale,ticks:world.tick,p99:times[Math.ceil(.99*times.length)-1],max:times.at(-1)};
    }
    const creditedKills={};
    for(const c of world.companies)creditedKills[c.kind]=(creditedKills[c.kind]??0)+c.kills;
    return {seed,scale,creditedKills,endTick:world.endTick,ticks:world.tick,deaths:world.dead.reduce((a,b)=>a+b),stats:world.ballistics.stats};
}
async function load(code){return (await import('data:text/javascript;base64,'+Buffer.from(code+'\n//# sourceURL=t20-measure-bundle.js').toString('base64'))).SimWorld;}
function profileSeeds(SimWorld,seeds,save){
    let current=null;
    globalThis.__t20Timing=(name,ms)=>{
        if(!current)return;
        const row=current[name]??={ms:0,calls:0};
        row.ms+=ms;row.calls++;
    };
    const fixture=new SimWorld(2400,seeds[0]);
    for(const [component,key,name] of [[fixture.crowd,'step','Crowd.step'],[fixture.hash,'rebuild','SpatialHash.rebuild'],
        [fixture.ballistics,'laneBlocked','laneBlocked']]){
        const proto=Object.getPrototypeOf(component),previous=proto[key];
        proto[key]=function(...args){
            const start=performance.now();
            try{return previous.apply(this,args);}finally{globalThis.__t20Timing(name,performance.now()-start);}
        };
    }
    for(const seed of seeds){
        const w=new SimWorld(2400,seed);
        current={};let elapsed=0;
        while(w.tick<6000 && !w.ended){
            const start=performance.now();w.step();elapsed+=performance.now()-start;
        }
        save({seed,ticks:w.tick,stepMs:elapsed,functions:current});current=null;
    }
}
if(!isMainThread){
    const SimWorld=await load(workerData.code);
    if(workerData.profiling)profileSeeds(SimWorld,workerData.seeds,row=>parentPort.postMessage(row));
    else for(const seed of workerData.seeds)parentPort.postMessage(measure(SimWorld,seed,2400,false));
}else{
    mkdirSync(dir,{recursive:true});
    const profiling=mode.startsWith('profile');
    // The internal free function is referenced lexically. Instrument only the
    // measurement bundle so both versions run exactly the same game rules.
    const traceTimer={name:'trace-timer',setup(builder){
        builder.onLoad({filter:/[\\/]projectiles\.ts$/},({path})=>{
            const source=readFileSync(path,'utf8');
            if(!source.includes('export function traceRay('))throw Error('traceRay not found');
            return {loader:'ts',resolveDir:dirname(path),contents:source.replace('export function traceRay(','function measuredTraceRay(')+`
                export function traceRay(...args:Parameters<typeof measuredTraceRay>){
                    const start=performance.now();
                    try{return measuredTraceRay(...args);}
                    finally{globalThis.__t20Timing('traceRay',performance.now()-start);}
                }`};
        });
    }};
    const code=(await build({entryPoints:[resolve(root,'src/sim/world.ts')],bundle:true,platform:'node',
        format:'esm',plugins:profiling?[traceTimer]:[],write:false})).outputFiles[0].text;
    const seeds=Array.from({length:24},(_,i)=>7919*(i+1)),file=dir+'/'+mode+(selectedScale?'-'+selectedScale:'')+'.jsonl';
    const header={cpu:cpus()[0].model,node:process.version,affinity:process.env.T20_AFFINITY};
    const resume=mode==='perf' && selectedScale && process.argv.includes('--resume');
    let completed=0;
    if(resume){
        const [previous,...records]=readFileSync(file,'utf8').trimEnd().split('\n').map(JSON.parse);
        if(previous.cpu!==header.cpu || previous.node!==header.node || previous.affinity!==header.affinity)
            throw Error('Cannot resume with different hardware, Node version or affinity');
        if(records.some((r,i)=>r.seed!==seeds[i] || r.scale!==selectedScale || !(r.ticks>0 && r.ticks<=6000) || !Number.isFinite(r.p99)))
            throw Error('Invalid seed sequence in performance log');
        completed=records.length;
    }else writeFileSync(file,JSON.stringify(header)+'\n');
    const save=row=>{appendFileSync(file,JSON.stringify(row)+'\n');console.log(row.seed??row.scale);};
    if(mode==='verify-worst'){
        const SimWorld=await load(code);
        for(const scale of [4800,8000]){
            const previous=readFileSync(dir+'/perf-'+scale+'.jsonl','utf8').trim().split('\n').slice(1).map(JSON.parse);
            if(previous.length!==24)throw Error('Collect 24 seeds at both scales before verifying the worst');
            const worst=previous.reduce((a,b)=>a.p99>=b.p99?a:b);
            save({...measure(SimWorld,worst.seed,scale,true),originalP99:worst.p99});
        }
    }else if(mode==='perf'){
        const SimWorld=await load(code);
        for(const scale of selectedScale?[selectedScale]:[8000,4800])for(const seed of seeds.slice(completed))save(measure(SimWorld,seed,scale,true));

    }else{
        const totals={};let totalMs=0;
        const workers=Math.min(seeds.length,Math.max(1,Number(process.env.CAMPAIGN_WORKERS)||(profiling?4:6)));
        await Promise.all(Array.from({length:workers},(_,i)=>new Promise((ok,fail)=>{
            const w=new Worker(new URL(import.meta.url),{workerData:{code,profiling,seeds:seeds.filter((_,j)=>j%workers===i)}});
            w.on('message',row=>{
                if(profiling){
                    totalMs+=row.stepMs;
                    for(const [key,value] of Object.entries(row.functions)){
                        const fn=totals[key]??={ms:0,calls:0};fn.ms+=value.ms;fn.calls+=value.calls;
                    }
                }
                save(row);
            });
            w.on('error',fail);w.on('exit',n=>n?fail(Error('exit '+n)):ok());
        })));
        if(profiling)save({totalMs,totals,percent:Object.fromEntries(Object.entries(totals).map(([key,v])=>[key,100*v.ms/totalMs]))});
    }
}
