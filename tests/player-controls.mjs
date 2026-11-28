// node tests/mode-commands.mjs. For each unblocked move sample the body center and heading after settling.
// Frontage is the distance between the outer soldier centers projected on the ordered front.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {writeFileSync} from 'node:fs';
const code=(await build({stdin:{contents:"export * from './src/sim/world';export * from './src/sim/scenario';export * from './src/sim/formationSnapshot';export * from './src/sim/rng'",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false})).outputFiles[0].text;
const {SimWorld,freshScenario,formationSnapshot,Rng}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const results=[],seeds=[];
const s=freshScenario('sandbox');s.controls=['player','none'];
s.placements=[{kind:'line_infantry',faction:0,variant:null,x:.25,y:.5},{kind:'cuirassier',faction:1,variant:null,x:.8,y:.5}];
for(let seed=1;seed<=24;seed++){
 const w=new SimWorld(1200,seed);w.reset(1200,seed,s);while(w.tick<w.deployEnd)w.step();
 const rng=new Rng(seed*7919),station=w.units.filter(u=>u.faction===1).map(u=>[u.x,u.y]);
 for(let i=0;i<(seed<=4?5:4);i++){
    const heading=(rng.next()*2-1)*Math.PI,width=530+rng.int(0,140),x=4000+rng.int(-120,120),y=4000+rng.int(-120,120);
    assert.ok(w.issue(0,{kind:'move',unitKind:'battalion',units:[0],x,y,facing:heading,width}).ok);
    for(let t=0;t<690;t++){const before=w.companies.map(c=>[c.x,c.y]);w.step();for(const c of w.companies)assert.ok(Math.hypot(c.x-before[c.id][0],c.y-before[c.id][1])<=c.speed*1.1/30+.001,'speed bound');}
    const view=formationSnapshot(w).find(u=>u.unitKind==='battalion');
    const co=w.companies.filter(c=>c.faction===0);
    const dots=co.flatMap(c=>c.members.map(u=>-u.x*Math.sin(heading)+u.y*Math.cos(heading)));
    const frontage=Math.max(...dots)-Math.min(...dots);
    results.push({seed,x,y,width,centerError:Math.hypot(view.x-x,view.y-y),angleError:Math.abs(Math.atan2(Math.sin(view.heading-heading),Math.cos(view.heading-heading)))*180/Math.PI,frontage,frontageError:Math.abs(frontage-width)/width});
 }
 const fixed=w.units.filter(u=>u.faction===1);
 const drift=Math.max(...fixed.map((u,i)=>Math.hypot(u.x-station[i][0],u.y-station[i][1])));
 assert.equal(drift,0);assert.equal(w.commandLog.filter(c=>c.source==='ai'&&c.faction===0).length,0);
 seeds.push({seed,stationarySideDrift:drift,aiOrdersForPlayer:w.commandLog.filter(c=>c.source==='ai'&&c.faction===0).length});
}
const worst=key=>Math.max(...results.map(r=>r[key]));
const summary={commands:results.length,maxCenterError:worst('centerError'),maxAngleError:worst('angleError'),maxFrontageError:worst('frontageError'),seeds,results};
writeFileSync('docs/tests/R4/player-controls.json',JSON.stringify(summary,null,2));console.log(summary.commands,summary.maxCenterError,summary.maxAngleError,summary.maxFrontageError);
assert.ok(results.every(r=>r.centerError<=30 && r.angleError<=8 && r.frontageError<=.15));
const adapterWorld=new SimWorld(1200,7919);
adapterWorld.reset(1200,7919,s);
const {getSelectableUnits}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const player=getSelectableUnits(adapterWorld,0)[0];
assert.equal(player.kind,'battalion');assert.equal(player.unitType,'line_infantry');
assert.ok(player.peak>0&&Number.isFinite(player.hx)&&player.maxAmmo>=player.ammo);
const refs=[{kind:player.kind,id:player.id}];
const order=JSON.parse(JSON.stringify({kind:'move',units:refs,x:4100,y:3900,frontWidth:580,keepFormation:true,run:true}));
assert.ok(adapterWorld.issue(0,order).ok);assert.equal(adapterWorld.commandLog.filter(c=>c.source==='player').length,0);
adapterWorld.step();const logged=adapterWorld.commandLog.find(c=>c.source==='player');
assert.equal(logged.tick,1);assert.equal(logged.width,580);assert.equal(logged.keepSpacing,true);
console.log('Reference-based API snapshot, serialized order and next-tick delivery passed.');
