// SEEDS=24 SCALE=2400 node tests/infantry-probe.mjs [--perf] [sourceRoot]
// Seeds are 7919 * (1..N). Each worker runs a complete game through pursuit.
// Performance mode times w.step only, nearest-rank p99 per game, and writes the raw distribution by seed.
import {build} from 'esbuild';
import assert from 'node:assert/strict';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {cpus} from 'node:os';
import {resolve} from 'node:path';
import {writeFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';

if (isMainThread) {
    const paired=process.argv[2]==='--paired',perf=paired || process.argv[2]==='--perf';
    const root=resolve(!paired && process.argv[3] || '.');
    const count = Number(process.env.SEEDS || 24), scale = Number(process.env.SCALE || 2400);
    const workers = Math.min(count, Number(process.env.WORKERS || 8));
    const bundle = (await build({stdin:{contents:"export * from './src/sim/world'"+(perf?"":";export {footprint,overlapArea} from './src/sim/formation'"),resolveDir:root},
        bundle:true,write:false,platform:'node',format:'esm'})).outputFiles[0].text;
    const reference=paired?(await build({stdin:{contents:"export * from './src/sim/world'",resolveDir:resolve(process.argv[3])},
        bundle:true,write:false,platform:'node',format:'esm'})).outputFiles[0].text:null;
    const rows = [];
    await Promise.all(Array.from({length:workers},(_,i) => new Promise((ok,fail) => {
        const seeds = Array.from({length:count},(_,j)=>j+1).filter(j=>(j-1)%workers===i).map(j=>j*7919);
        const w = new Worker(new URL(import.meta.url),{workerData:{seeds,scale,bundle,perf,reference}});
        w.on('message',row=>{rows.push(row); console.log(JSON.stringify(row));});
        w.on('error',fail);
        w.on('exit',code=>code ? fail(Error('worker exit '+code)) : ok());
    })));
    rows.sort((a,b)=>a.seed-b.seed);
    if (rows.length !== count) throw Error('Incomplete seed set');
    const report={scale,workers,count,cpu:cpus()[0].model,node:process.version,rows};
    if (process.env.REPORT) writeFileSync(process.env.REPORT,JSON.stringify(report,null,2));
    if(!perf) for(const row of rows) assert.equal(row.counts.ordered,row.counts.batches,'G6 sequence, seed '+row.seed);
} else {
    const api=await import('data:text/javascript;base64,'+Buffer.from(workerData.bundle).toString('base64'));
    const ref=workerData.reference?await import('data:text/javascript;base64,'+Buffer.from(workerData.reference).toString('base64')):null;
    for (const seed of workerData.seeds) {
        const w=new api.SimWorld(workerData.scale,seed), times=[];
        const observer=workerData.perf ? null : new (await import('./infantry-samples.mjs')).Samples(w,api);
        if(ref) {
            // Interleave the two versions in one worker, alternating which gets the first step.
            const before=new ref.SimWorld(workerData.scale,seed), samples=[[],[]],worlds=[before,w];
            let turn=seed%2;
            while(!before.ended || !w.ended) {
                for(let j=0;j<2;j++){
                    const k=(turn+j)%2;
                    if(worlds[k].ended)continue;
                    const t=performance.now();worlds[k].step();samples[k].push(performance.now()-t);
                }
                turn=1-turn;
            }
            const p99=samples.map(v=>v.sort((a,b)=>a-b)[Math.ceil(v.length*.99)-1]);
            parentPort.postMessage({seed,before:p99[0],after:p99[1],beforeTicks:before.tick,afterTicks:w.tick});
            continue;
        }
        while(!w.ended) {
            const start=performance.now(); w.step(); times.push(performance.now()-start);
            if (observer && w.winner===null && w.tick>w.deployEnd) observer.step();
        }
        times.sort((a,b)=>a-b);
        parentPort.postMessage({seed,ticks:w.tick,p99:times[Math.ceil(times.length*.99)-1],...observer?.finish()});
    }
}
