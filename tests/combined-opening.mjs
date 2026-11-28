import assert from 'node:assert/strict';
import {arrange} from './scenarios/infantry-fixture.mjs';
import {build} from 'esbuild';

const {outputFiles}=await build({stdin:{contents:"export {SimWorld} from './src/sim/world'; export {freshScenario} from './src/sim/scenario'; export {commandIntent} from './src/sim/commands'; export {alignBattalionCompanies} from './src/sim/battalion'; export {formUp,stepSlotRecovery} from './src/sim/strategy'; export {motionFor} from './src/client/renderer3d/motionFor';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false});
// Keep failures readable even when the bundled source appears in a stack trace.
const {SimWorld,freshScenario,commandIntent,formUp,alignBattalionCompanies,stepSlotRecovery,motionFor}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text+'\n//# sourceURL=combined-game.mjs').toString('base64'));

for(const opening of ['historical','deployment','waves']){
    const setup=freshScenario(opening==='deployment'?'sandbox':'command');
    setup.opening=opening;setup.controls=['player','ai'];
    if(setup.mode==='sandbox')setup.placements=[0,1].map(faction=>({kind:'line_infantry',variant:null,faction,x:faction?.56:.44,y:.5}));
    const w=new SimWorld(1200,1815);
    w.reset(1200,1815,setup);
    const replayTicks=opening==='waves'?1300:w.deployEnd+45;
    const unit=w.companies.find(c=>c.faction===0 && c.alive && c.line!==5);
    const before=w.pendingEntry.length;
    assert.equal(before>0,opening==='waves');
    assert.ok(w.issue(0,{kind:'fireMode',unitKind:'company',units:[unit.id],fireMode:'volley'}).ok);
    const checks=new Map();
    for(let tick=1;tick<=replayTicks;tick++){
        w.step();
        assert.equal(w.tick,tick);
        if(tick===1)assert.equal(commandIntent(unit)?.fireMode,'volley');
        if(opening==='waves' && (tick===1 || tick%100===0)){
            assert.ok(w.units.every((u,i)=>u.id===i && u.entryState==='ACTIVE' && w.companies[u.company].entryState==='ACTIVE'));
            assert.ok(w.pendingEntry.every(p=>w.companies[p.route.company].entryState==='RESERVE' && w.companies[p.route.company].members.length===0));
            for(const u of w.units)if(u.gunId!==undefined)assert.ok(w.units[u.gunId].crewIds.includes(u.id));
        }
        if(tick%200===0 || tick===replayTicks)checks.set(tick,w.stateHash());
    }
    assert.equal(w.pendingEntry.length,0);
    const log=JSON.parse(JSON.stringify(w.commandLog));
    assert.equal(log[0].scenario.opening,opening);
    const replay=SimWorld.replay(5,2400,log);
    assert.equal(replay.seed,1815);
    for(let t=1;t<=replayTicks;t++){
        replay.step();
        if(checks.has(t))assert.equal(replay.stateHash(),checks.get(t),opening+' tick '+t);
    }
    assert.deepEqual(JSON.parse(JSON.stringify(replay.commandLog)),log);
    console.log(opening, replayTicks+' ticks',checks.size+' replay checkpoints',before+' reserve companies');
}
const sim=new SimWorld(1200,9),soldier=sim.units.find(u=>u.body.mass===1);
Object.assign(soldier,{x:3000,y:3000,pose:'knocked',face:1,launchAt:0,flightTicks:6,downUntil:16,knockVx:40,knockVy:0,secondary:true});
const phases=new Set();
for(sim.tick=1;sim.tick<150;sim.tick++){
    const x=3020+sim.tick/3,y=3000;
    const owns=stepSlotRecovery(sim,soldier,x,y);
    assert.equal(soldier.theoreticalX,x);
    phases.add(soldier.regrouping?'regroup':soldier.pose);
    if(soldier.downUntil!==undefined){
        const frame=motionFor(soldier,sim.companies[soldier.company],sim.tick,{fallback:true,counts:{die:6,recoil:6,kneel:4,stand:6}});
        assert.equal(frame.roll,soldier.impactRoll);
        assert.ok(owns);
    }
    if(!owns){assert.ok(Math.hypot(soldier.x-x,soldier.y-y)<13);break;}
}
assert.deepEqual([...phases].slice(0,4),['knocked','down','getup','regroup']);
assert.equal(soldier.regrouping,false);
console.log('T19 recovery, moving R4 slot and T23 transform passed');

const drillWorld=new SimWorld(2400,101);
const fixture=arrange(drillWorld,{formUp,alignBattalionCompanies},'S10');
drillWorld.setController(0,'player');
const company=fixture.c;
const other=drillWorld.companies[fixture.enemy.companies[0]];
other.x=company.x+180;other.y=company.y;other.homeX=other.x;other.homeY=other.y;formUp(other);
assert.ok(drillWorld.issue(0,{kind:'fireMode',unitKind:'company',units:[company.id],fireMode:'volley'}).ok);
const poses=new Set();
for(let t=0;t<240;t++){
    drillWorld.step();
    for(const u of company.members)if(u.drillPose)poses.add(u.drillPose);
    if(poses.has('fire') || poses.has('kneelFire'))break;
}
assert.ok(poses.has('present') && (poses.has('aim') || poses.has('kneelAim')) && (poses.has('fire') || poses.has('kneelFire')),JSON.stringify([...poses]));
console.log('Player volley command used T18 poses:',[...poses].join(', '));
