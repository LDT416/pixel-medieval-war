// node tests/replay.mjs. Per seed submit 200 deterministic player orders after entry,
// finish the battle naturally, JSON-round-trip its setup and log, and compare every completed tick.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {writeFileSync} from 'node:fs';
const source=(await build({stdin:{contents:"export * from './src/sim/world';export * from './src/sim/scenario';export * from './src/sim/rng'",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false})).outputFiles[0].text;
const {SimWorld,freshScenario,Rng}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const rows=[];
for(let k=1;k<=24;k++){
 const seed=k*7919,r=new Rng(seed),s=freshScenario('sandbox');s.controls=['player','ai'];
 for(const f of [0,1])for(const [i,kind] of ['cuirassier','field_cannon'].entries())
    s.placements.push({kind,faction:f,variant:null,x:f?.57:.43,y:.46+i*.08});
 const w=new SimWorld(1200,seed);w.reset(1200,seed,s);
 const hashes=[];
 for(let i=0;i<200;i++){
    const unit=w.companies.filter(c=>!c.faction)[i%2];
    const cmd={unitKind:'company',units:[unit.id],faction:0,tick:w.deployEnd+1+i};
    const kind=r.int(0,3);
    assert.ok(w.issue(kind===0?{...cmd,kind:'halt'}:kind===1?{...cmd,kind:'fireMode',fireMode:i%2?'free':'holdFire'}:
        {...cmd,kind:'move',x:6350+r.int(0,450),y:3600+r.int(0,700),facing:r.next()*Math.PI*2,run:i%3===0}).ok);
 }
 while(!w.ended){w.step();hashes.push(w.stateHash());}
 assert.equal(w.commandLog.filter(c=>c.source==='player').length,200);
 assert.equal(w.commandLog.filter(c=>c.source==='ai'&&c.faction===0).length,0);
 const copy=SimWorld.replay(seed,1200,JSON.parse(JSON.stringify(w.commandLog)),JSON.parse(JSON.stringify(s)));
 while(!copy.ended){copy.step();assert.equal(copy.stateHash(),hashes[copy.tick-1],'seed '+seed+' tick '+copy.tick);}
 assert.equal(copy.tick,w.tick);assert.equal(copy.winner,w.winner);
 rows.push({seed,commands:200,ticks:w.tick,winner:w.winner,hash:hashes.at(-1)});console.log(seed,w.tick);
 writeFileSync('docs/shots/T21/replay.json',JSON.stringify(rows,null,2));
}
