/**
 * Run node tests/scripted-player.mjs. Each seed is a complete 2400-unit game with side
 * zero under scripted control. Count completed games, accepted player commands, and
 * executed AI commands for that side. SEEDS selects a shorter development run.
 * The separate square scenario measures ticks from a moving enemy starting outside
 * 900 game units until a player company's square formation finishes forming.
 */
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const result = await build({
    stdin: {contents: "export * from './src/sim/world'; export {formUp} from './src/sim/strategy';", resolveDir:process.cwd()},
    bundle:true, platform:'node', format:'esm', write:false
});
const {SimWorld, TIMEOUT, PURSUIT, formUp} =
    await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));

function issue(world, side, unitKind, id, fields) {
    const command={tick:world.tick+1,faction:side,source:'player',unitKind,units:[id],...fields};
    const reply=world.issue(command);
    assert.equal(reply.ok,true,JSON.stringify({command,reply}));
}

function squareScenario(enabled) {
    const world=new SimWorld(1200,42);
    world.tick=world.deployEnd;
    world.weather='clear';
    world.layout.woods=[];
    world.layout.farm=null;
    world.setController(0,'player');
    world.setController(1,'player');
    world.autoSquare=enabled;
    const foot=world.companies.find(c=>c.faction===0 && c.kind==='line_infantry' && c.battalionSlot>=0 && !c.variant);
    const horse=world.companies.find(c=>c.faction===1 && c.kind==='cuirassier' && c.line===3);
    assert.ok(foot && horse);
    for(const company of world.companies) {
        company.x=company.gx=company.homeX=company===foot?7400:company===horse?8310:company.faction?15500:500;
        company.y=company.gy=company.homeY=company===foot || company===horse?4000:600;
        company.order='hold'; company.forced=-1;
        if(company===foot)company.formation='line';
        if(company===horse)company.formation='diamond';
        formUp(company);
    }
    world.crowd.reset(world.layout);
    world.hash.rebuild(world.units);
    world.sight.scan(world);
    issue(world,1,'company',horse.id,{kind:'charge',target:foot.id});
    const start=world.tick, distanceAtStart=Math.hypot(horse.x-foot.x,horse.y-foot.y);
    let began=null, finished=null;
    assert.ok(distanceAtStart>900);
    while(world.tick<start+90) {
        world.step();
        if(foot.formation==='square') {
            began??=world.tick-start;
            if(foot.formUntil<=world.tick){finished=world.tick-start;break;}
        }
    }
    assert.ok(horse.x<8310);
    if(enabled) assert.ok(finished!==null && finished<=90,JSON.stringify({began,finished}));
    else assert.equal(began,null);
    console.log('E4',JSON.stringify({autoSquare:enabled,distanceAtStart,began,finished}));
}

// The script uses the same public issue() API as a player. Actors only use targets
// visible to at least one living member company; no enemy state is modified.
function scenario(world, previous) {
    const field=world.companies;
    let issued=0;
    function send(unit,id,command) {
        const key=unit+id, signature=JSON.stringify(command);
        if(previous.get(key)===signature)return;
        issue(world,0,unit,id,command);
        previous.set(key,signature);issued++;
    }
    for(const b of world.battalions) {
        if(b.faction!==0)continue;
        const members=b.companies.map(id=>field[id]).filter(c=>c.alive && c.status!=='gone' && c.status!=='rout');
        if(!members.length)continue;
        let enemy, distance=Infinity;
        for(const other of field) {
            if(other.line===5 || other.faction===0 || other.status==='gone' || other.status==='rout' || !other.alive)continue;
            if(!members.some(c=>world.sight.canSee(world,c,other)))continue;
            const d=Math.hypot(other.x-b.x,other.y-b.y);
            if(d<distance){enemy=other;distance=d;}
        }
        if(enemy && enemy.status==='shaken' && distance<=900)send('battalion',b.id,{kind:'charge',target:enemy.id});
        else if(enemy && distance<=900)send('battalion',b.id,{kind:'hold'});
        else if(enemy){
            const k=1-900/distance;
            send('battalion',b.id,{kind:'move',x:Math.round(b.x+(enemy.x-b.x)*k),y:Math.round(b.y+(enemy.y-b.y)*k)});
        }else send('battalion',b.id,{kind:'move',x:8000,y:Math.round(b.homeY)});
    }
    for(const c of field) {
        if(c.faction!==0 || c.kind!=='cuirassier' || c.line!==3 || c.status==='gone' || c.status==='rout' || !c.alive)continue;
        send('company',c.id,{kind:'move',x:8200,y:c.sector===0?1600:6400});
    }
    return issued;
}

function campaign(seed){
    const world=new SimWorld(2400,seed);
    world.setController(0,'player');
    const previous=new Map();
    let issued=0;
    while(!world.ended && world.tick<TIMEOUT+PURSUIT+2){
        if(world.tick>=world.deployEnd && world.tick%90===0 && world.winner===null)issued+=scenario(world,previous);
        world.step();
    }
    assert.ok(world.ended && (world.winner===0 || world.winner===1));
    const ourCommands=world.commandLog.filter(cmd=>cmd.faction===0);
    const fromAI=ourCommands.filter(cmd=>cmd.source==='ai').length;
    const fromPlayer=ourCommands.filter(cmd=>cmd.source==='player').length;
    assert.equal(fromAI,0);
    assert.ok(fromPlayer>0 && fromPlayer<=issued);
    console.log('E2/E3',JSON.stringify({seed,tick:world.tick,winner:world.winner,issued,fromPlayer,fromAI}));
}

function fireAndControlScenario() {
    const world=new SimWorld(1200,96);
    world.tick=world.deployEnd;
    world.weather='clear';
    world.layout.woods=[]; world.layout.farm=null; world.layout.ridges=[];
    world.setController(0,'player'); world.setController(1,'player');
    const foot=world.companies.find(c=>c.faction===0 && c.kind==='line_infantry' && c.battalionSlot>=0);
    const other=world.companies.find(c=>c.faction===1 && c.kind==='line_infantry' && c.battalionSlot>=0);
    for(const c of world.companies){
        c.x=c.gx=c.homeX=c===foot?7500:c===other?8000:c.faction===0?400:15400;
        c.y=c.gy=c.homeY=c===foot || c===other?4000:500;
        c.order='hold';c.forced=-1;
        if(c===foot || c===other)c.formation='line';
        formUp(c);
    }
    world.crowd.reset(world.layout);
    world.hash.rebuild(world.units);
    world.sight.scan(world);
    issue(world,1,'company',other.id,{kind:'fireMode',fireMode:'holdFire'});
    const shots=()=>foot.members.reduce((n,u)=>n+u.shotsFired,0);
    const step=n=>{for(let i=0;i<n;i++)world.step();};
    world.autoFire=false; step(90);
    assert.equal(shots(),0);
    issue(world,0,'company',foot.id,{kind:'fireMode',fireMode:'holdFire'});
    world.autoFire=true; step(90);
    assert.equal(shots(),0);
    issue(world,0,'company',foot.id,{kind:'fireMode',fireMode:'rank'});
    step(180);
    assert.ok(shots()>0,'rank fire should resume after releasing holdFire');
    assert.equal(foot.fireMode,'rank');
    const initialX=foot.x;
    issue(world,0,'company',foot.id,{kind:'move',x:initialX-220,y:foot.y,facing:Math.PI/2});
    step(60);
    assert.ok(foot.x<initialX-2,'explicit destination takes precedence over a nearby target');
    const stoppedX=foot.x;
    issue(world,0,'company',foot.id,{kind:'halt',facing:Math.PI/2});
    step(60);
    assert.ok(Math.abs(foot.x-stoppedX)<4,'halt remains active across later company updates');
    assert.ok(Math.abs(foot.hx)<0.05 && foot.hy>0.95,'commanded facing persists');
    console.log('Player controls',JSON.stringify({shots:shots(),distanceMoved:initialX-foot.x}));
}

squareScenario(true);
squareScenario(false);
fireAndControlScenario();
if(!process.argv.includes('--square-only')){
    const seeds=Number(process.env.SEEDS ?? 12);
    assert.ok(Number.isSafeInteger(seeds) && seeds>0);
    const start=Number(process.env.SEED_START ?? 1);
    assert.ok(Number.isSafeInteger(start) && start>0);
    for(let i=start;i<start+seeds;i++)campaign(i*7919);
}
