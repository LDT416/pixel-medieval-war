// node tests/offmap-entry.mjs. Every starting soldier is tested at reset and at deployment end.
// Count the first tick each individual crosses its own boundary. Check monotonic entry counts.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {writeFileSync} from 'node:fs';
const code=(await build({stdin:{contents:"export * from './src/sim/world';export * from './src/sim/scenario'",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false})).outputFiles[0].text;
const {SimWorld,freshScenario}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const w=new SimWorld(),rows=[];
for(let seed=1;seed<=24;seed++){
 for(const mode of ['spectator','command','sandbox']){
    const s=freshScenario(mode);
    if(mode==='sandbox'){
        s.controls=['player','none'];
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
 writeFileSync('docs/shots/T21/offmap-entry.json',JSON.stringify(rows,null,2));
}
