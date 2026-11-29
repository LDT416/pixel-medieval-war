import assert from 'node:assert/strict';
import {build} from 'esbuild';

const entry=["world","scenario","combat","eldritch/eldritchUnits","eldritch/sanitySystem"]
    .map(path=>"export * from './src/sim/"+path+"'").join('\n');
const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false});
const {SimWorld,createEldritchInvasionScenario,createSandboxPreset,validSandbox,freshScenario,damage,
    stepEldritchSystems,isEldritchCompany,applyDamageChannelMultiplier}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));

const seed=1815, scale=1200, scenario=createEldritchInvasionScenario();
const world=new SimWorld(scale,seed);
assert.ok(!world.hasEldritch && world.companies.every(c=>c.sanity===undefined && !isEldritchCompany(c)));
world.reset(scale,seed,scenario);
assert.equal(world.deployEnd,0);
assert.deepEqual(world.controller,['player','ai']);
assert.equal(world.battalions.length,2);
assert.deepEqual(createSandboxPreset('eldritch_invasion'),scenario.placements);
assert.ok(validSandbox({...scenario,mode:'sandbox'}));
assert.ok(!validSandbox({...scenario,mode:'sandbox',placements:[{...scenario.placements[0],variant:'shoggoth_titan'}]}));
const boss=world.companies.find(c=>c.scaleTier==='titan');
const individual=boss.members[0];
const battery=world.companies.find(c=>c.kind==='field_cannon');
assert.ok(world.issue(0,{kind:'attack',unitKind:'company',units:[battery.id],targetKind:'company',target:boss.id}).ok);
assert.deepEqual([boss.capacity,individual.hp],[1,4200]);
for(const c of world.companies.filter(c=>c.variant==='abyssal_tentacle'))assert.deepEqual([c.peak,c.members[0].hp],[4,680]);
for(const c of world.companies.filter(c=>c.variant==='deep_one_pack'))assert.equal(c.members[0].hp,190);
function finiteFields(records){
    for(const record of records)for(const [key,value] of Object.entries(record)){
        if(typeof value==='number')assert.ok(Number.isFinite(value),'non-finite '+key+' on '+(record.id??record.type??'round'));
    }
}
const hashes=[],hits={},casts=[];
let minSanity=100,acidHits=0,psychicHits=0;
for(let i=0;i<600;i++){
    world.step();
    assert.equal(world.tick,i+1);
    finiteFields(world.units);finiteFields(world.companies);finiteFields(world.battalions);finiteFields(world.rounds);finiteFields(world.events);
    for(const c of world.companies){
        if(isEldritchCompany(c))continue;
        assert.ok(c.sanity>=0 && c.sanity<=c.maxSanity);
        minSanity=Math.min(minSanity,c.sanity/c.maxSanity*100);
    }
    assert.ok(world.eldritchDread>=0 && world.eldritchDread<=1);
    for(const e of world.events){
        if(e.type==='eldritchWave' && e.damageChannel==='acid'){
            assert.equal(world.tick%120,0);
            assert.ok(Math.hypot(e.endX-e.x,e.endY-e.y)<=560);
            casts.push(world.tick);
        }
        if(e.type!=='hit')continue;
        if(e.damageChannel==='acid')acidHits++;
        if(e.damageChannel==='eldritch_psychic')psychicHits++;
        if(e.unitId===individual.id){
            assert.equal(individual.hitAt,world.tick);
            hits[e.damageChannel]=(hits[e.damageChannel]??0)+1;
        }
    }
    hashes.push(world.stateHash());
}
assert.ok(minSanity<95);
assert.ok(casts.length && acidHits && psychicHits,'area attacks must hit soldiers');
assert.ok(hits.canister>0 && hits.silver_blessed>0 && hits.kinetic>0,'cannon and volley hits on boss');
const copy=SimWorld.replay(seed,scale,JSON.parse(JSON.stringify(world.commandLog)),structuredClone(scenario));
for(const hash of hashes){copy.step();assert.equal(copy.stateHash(),hash,'replay tick '+copy.tick);}

// Isolate aura contributions at the boundary, then exercise damage and breakdown through their real entry points.
const s=freshScenario('sandbox');
s.controls=['player','none'];
s.placements=[
    {faction:0,kind:'guard_grenadier',variant:'silver_guard',x:.45,y:.5},
    {faction:0,kind:'line_infantry',variant:'rifles',x:.46,y:.5},
    {faction:1,kind:'cuirassier',variant:'shoggoth_titan',x:.65,y:.5}
];
const lab=new SimWorld(scale,seed);lab.reset(scale,seed,s);
const [lamp,line,titan]=lab.companies;
assert.equal(lamp.maxSanity,150);
line.sanity=50;line.morale=40;line.x=lamp.x+260;
for(let t=1;t<=30;t++){lab.tick=t;stepEldritchSystems(lab);}
assert.ok(Math.abs(line.sanity-55.5)<1e-8 && line.morale>40);
line.x=lamp.x+261;const previous=line.sanity;
stepEldritchSystems(lab);assert.equal(line.sanity,previous);
const target=titan.members[0];
damage(lab,target,100,1,0,false,lamp);
assert.equal(target.hp,4040);assert.equal(titan.suppressedUntil,lab.tick+90);
assert.equal(applyDamageChannelMultiplier(line,100,'silver_blessed',false),100);
assert.equal(applyDamageChannelMultiplier(titan,100,undefined,true),125);
titan.x=line.x;titan.y=line.y;line.sanity=60;
stepEldritchSystems(lab);const suppressed=60-line.sanity;
titan.suppressedUntil=0;line.sanity=60;stepEldritchSystems(lab);
assert.ok(60-line.sanity>suppressed*2);
line.sanity=7;stepEldritchSystems(lab);
assert.equal(line.status,'rout');const news=lab.news.length;
stepEldritchSystems(lab);assert.equal(lab.news.length,news);
// Real projectile sweeps and a howitzer burst centred on the titan must register even above cavalry height.
const artillery=world.companies.find(c=>c.kind==='field_cannon');
const heavy=world.companies.find(c=>c.variant==='howitzer');
assert.ok(individual.hp>0);
world.hash.rebuild(world.units);
const round={gun:artillery.members[0],company:artillery.id,energy:1,hit:new Set(),touched:[]};
const beforeRound=individual.hp;
world.ballistics.sweep(world,round,individual.x-20,individual.y,individual.x+20,individual.y,4,4);
assert.ok(individual.hp<beforeRound && round.hit.has(individual.id));
const beforeShell=individual.hp;
world.ballistics.shellBurst(world,{...round,company:heavy.id,gun:heavy.members[0]},individual.x,individual.y);
assert.ok(beforeShell-individual.hp>=150*1.25);
damage(lab,target,2200,1,0,true,line);
assert.ok(lab.news.some(n=>n.text.includes('狂暴')));
damage(lab,target,9999,1,0,false,line);
assert.ok(lab.news.some(n=>n.text.includes('修格斯已被击杀')));
lab.reset(scale,seed);
assert.equal(lab.hasEldritch,false);assert.equal(lab.eldritchDread,0);
console.log(JSON.stringify({ticks:600,replayHashes:hashes.length,finalHash:hashes.at(-1),bossHits:hits,
    acidTicks:casts,acidHits,psychicHits,minimumSanityPercent:+minSanity.toFixed(2),sanityRecoveryPerSecond:5.5}));
