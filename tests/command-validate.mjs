// Run node tests/command-validate.mjs. Each listed malformed command must return a reason
// and leave the world and queue untouched. Positive cases use the public world API and game ticks.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {outputFiles} = await build({stdin:{contents:"export {SimWorld} from './src/sim/world'; export {commandIntent} from './src/sim/commands';",resolveDir:process.cwd()},bundle:true,format:'esm',platform:'node',write:false});
const {SimWorld, commandIntent} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const w = new SimWorld(1200,42);
w.setController(0,'player');
const own = kind => w.companies.find(c=>c.faction === 0 && c.kind === kind);
const unit = own('line_infantry'), gun = own('field_cannon'), opponent = w.companies.find(c=>c.faction===1);
const b = w.battalions.find(b=>b.faction === 0), enemyBattalion = w.battalions.find(b=>b.faction === 1);
const cmd = {tick:1,faction:0,unitKind:'company',units:[unit.id],kind:'hold'};
const rejected = [
    ['null input', null], ['empty object', {}], ['wrong faction', {...cmd,faction:2}],
    ['source typo',{...cmd,source:'computer'}], ['wrong controller',{...cmd,source:'ai'}],
    ['past tick',{...cmd,tick:-1}], ['current tick',{...cmd,tick:0}], ['fractional tick',{...cmd,tick:1.5}],
    ['unbounded tick',{...cmd,tick:Infinity}], ['unknown kind',{...cmd,kind:'fly'}],
    ['malformed scope',{...cmd,unitKind:'brigade'}], ['no units',{...cmd,units:[]}],
    ['no units array',{...cmd,units:3}], ['repeated ID',{...cmd,units:[unit.id,unit.id]}],
    ['missing unit',{...cmd,units:[90000]}], ['enemy unit',{...cmd,units:[opponent.id]}],
    ['partly invalid selection',{...cmd,units:[unit.id,opponent.id]}], ['string ID',{...cmd,units:[String(unit.id)]}],
    ['missing destination',{...cmd,kind:'move',x:100}], ['negative coordinate',{...cmd,kind:'retreat',x:-1,y:200}],
    ['outside map',{...cmd,kind:'move',x:w.layout.width,y:0}], ['NaN coordinate',{...cmd,kind:'move',x:0,y:NaN}],
    ['missing target',{...cmd,kind:'attack'}], ['unknown target',{...cmd,kind:'charge',target:999999}],
    ['own target',{...cmd,kind:'attack',target:unit.id}], ['unknown target scope',{...cmd,kind:'attack',targetKind:'unsupported',target:1}],
    ['infinite facing',{...cmd,kind:'face',facing:Infinity}], ['unknown fire mode',{...cmd,kind:'fireMode',fireMode:'burst'}],
    ['missing formation',{...cmd,kind:'formation'}], ['invalid artillery formation',{...cmd,units:[gun.id],kind:'formation',formation:'square'}],
    ['limber on foot',{...cmd,kind:'limber'}], ['artillery charge',{...cmd,kind:'charge',units:[gun.id],target:opponent.id}],
    ['internal intent submitted',{...cmd,kind:'intent',patch:{homeX:13}}]
];
function reject(label, input) { const result=w.issue(input); assert.equal(result.ok,false,label);assert.ok(result.reason,label); }
for(const [label,input] of rejected) reject(label,input);
const previousStatus=unit.status, previousAlive=unit.alive;
unit.status='rout'; reject('routed',cmd); unit.status='gone'; reject('gone',cmd); unit.status=previousStatus;
unit.alive=0; reject('no survivors',cmd); unit.alive=previousAlive;
const previousTargetAlive=opponent.alive; opponent.alive=0;
reject('eliminated target',{...cmd,kind:'attack',target:opponent.id}); opponent.alive=previousTargetAlive;
assert.equal(w.commandLog.filter(c=>c.source==='player').length,0);
const submit = extra => {const input={...cmd,...extra}; assert.deepEqual(w.issue(input),{ok:true}); return input;};
const ignored={}; ignored.self=ignored;
const mutable = submit({kind:'move', x:3400,y:2000, tick:2, units:[unit.id],uiContext:ignored});
mutable.x=999; mutable.units.length=0;
const inputKinds = ['hold','halt','formation','face','fireMode','limber','unlimber','attack','charge','retreat'];
submit({kind:'hold'});submit({kind:'halt'});submit({kind:'formation',formation:'column'});submit({kind:'face',facing:0.33});
submit({kind:'fireMode',fireMode:'holdFire'});submit({kind:'limber',units:[gun.id]});submit({kind:'unlimber',units:[gun.id]});
submit({kind:'attack',units:[b.id],unitKind:'battalion',targetKind:'battalion',target:enemyBattalion.id});
submit({kind:'charge',target:opponent.id});submit({kind:'retreat',x:200,y:200});w.step();
const playerLog = ()=>w.commandLog.filter(c=>c.source==='player');
assert.deepEqual(playerLog().map(c=>c.kind),inputKinds);
assert.deepEqual(commandIntent(unit), {movement:'retreat',x:200,y:200,facing:undefined,formation:'column',fireMode:'holdFire'});
assert.equal(commandIntent(gun).limbered,false);
assert.equal(commandIntent(b).movement,'attack');
w.step();
assert.equal(playerLog().at(-1).kind,'move');assert.equal(commandIntent(unit).x,3400);
assert.doesNotThrow(()=>JSON.stringify(w.commandLog));assert.ok(!('uiContext' in playerLog().at(-1)));
submit({kind:'hold',tick:3}); unit.status='rout'; w.step();
assert.equal(playerLog().length,11,'a unit lost before execution cannot consume an order');
const switching = new SimWorld(1200,43);
const actor = switching.companies.find(c => c.faction===0 && c.kind==='line_infantry');
switching.setController(0,'player');
const order = {tick:1,faction:0,unitKind:'company',units:[actor.id],kind:'fireMode',fireMode:'holdFire'};
assert.deepEqual(switching.issue(order),{ok:true});
switching.step();
assert.equal(commandIntent(actor).fireMode,'holdFire');
assert.deepEqual(switching.issue({...order,tick:3}),{ok:true});
switching.setController(0,'ai'); switching.setController(0,'player');
assert.equal(commandIntent(actor),undefined);
assert.deepEqual(switching.issue({...order,tick:4,fireMode:'rank'}),{ok:true});
while (switching.tick<4) switching.step();
assert.deepEqual(switching.commandLog.filter(c=>c.kind==='fireMode').map(c=>c.tick),[1,4]);
const replay=SimWorld.replay(43,1200,JSON.parse(JSON.stringify(switching.commandLog)));
while (replay.tick<4) replay.step();
assert.equal(replay.stateHash(),switching.stateHash()); assert.equal(commandIntent(replay.companies[actor.id]).fireMode,'rank');
assert.equal(JSON.stringify(replay.commandLog),JSON.stringify(switching.commandLog));
console.log(JSON.stringify({rejected:rejected.length+4, reasons:'all nonempty',exceptions:0,publicKindsExecuted:new Set(playerLog().map(c=>c.kind)).size,sameTickFIFO:true,ownedInputs:true,revalidatedAtDispatch:true,sameTickControllerTransferReplay:true}));
