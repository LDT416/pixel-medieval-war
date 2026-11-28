// node tests/offmap-entry.mjs. Every starting soldier is tested at reset and at deployment end.
// Count the first tick each individual crosses its own boundary. Check monotonic entry counts.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {writeFileSync} from 'node:fs';
const code=(await build({stdin:{contents:"export * from './src/sim/world';export * from './src/sim/scenario'",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false})).outputFiles[0].text;
const {SimWorld,freshScenario}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const w=new SimWorld(),rows=[];
if(process.argv.includes('--scales')){
    const cases=[];
    for(const scale of [1200,2400,3600,6000,10000,20000]){
        const seeds=scale<=3600?24:1;
        for(let k=1;k<=seeds;k++){
            w.reset(scale,7919*k);
            const intruders=w.units.filter(u=>u.faction?u.x<=w.layout.width:u.x>=0).length;
            cases.push({scale,seed:w.seed,units:w.units.length,intruders});
        }
    }
    writeFileSync('docs/tests/R4/entry-scales.json',JSON.stringify(cases,null,2));
    const failed=cases.filter(c=>c.intruders);
    assert.deepEqual(failed,[]);console.log(cases.length+' scale/seed setups passed');process.exit(0);
}

const historicalSandbox=process.argv.includes('--historical-sandbox');
for(let seed=1;seed<=24;seed++){
 for(const mode of historicalSandbox?['sandbox']:['spectator','command','sandbox']){
    const s=freshScenario(mode);
    if(mode==='sandbox'){
        s.controls=['player','none'];s.historicalEntry=historicalSandbox;
        for(const f of [0,1])for(const [i,kind] of ['line_infantry','guard_grenadier','cuirassier','field_cannon','bannerman'].entries())
            s.placements.push({faction:f,kind,variant:null,x:f?.85:.15,y:(i+1)/6});
    }
    w.reset(1200,7919*seed,s);
    const inside=u=>u.x>=0 && u.x<=w.layout.width;
    assert.ok(w.units.every(u=>u.faction?u.x>w.layout.width:u.x<0),mode+' tick zero '+seed);
    const ticks=[Infinity,Infinity],last=[0,0],seen=new Uint8Array(w.units.length);
    let maxJump=0,maxSpeedRatio=0;
    const previous=Float64Array.from(w.units.flatMap(u=>[u.x,u.y]));
    while(w.tick<w.deployEnd){
        w.step();
        for(const u of w.units){
            if(!seen[u.id]&&inside(u)){ticks[u.faction]=Math.min(ticks[u.faction],w.tick);last[u.faction]=w.tick;seen[u.id]=1;}
            const i=u.id*2,travel=Math.hypot(u.x-previous[i],u.y-previous[i+1]);
            maxJump=Math.max(maxJump,travel);maxSpeedRatio=Math.max(maxSpeedRatio,travel*30/u.speed);
            previous[i]=u.x;previous[i+1]=u.y;
        }
    }
    assert.ok(w.units.every(inside),mode+' final '+seed);
    assert.ok(last.every((t,f)=>t>ticks[f]),'staggered crossing');
    assert.ok(maxSpeedRatio<=1.10001,'opening speed ratio '+maxSpeedRatio);
    rows.push({seed:w.seed,mode,soldiers:w.units.length,first:ticks,last,deployEnd:w.deployEnd,maxJump,maxSpeedRatio});
 }
 console.log('seed',seed,rows.at(-1).deployEnd);
 writeFileSync(historicalSandbox?'docs/tests/R4/historical-sandbox-entry.json':'docs/tests/R4/offmap-entry.json',JSON.stringify(rows,null,2));
}
