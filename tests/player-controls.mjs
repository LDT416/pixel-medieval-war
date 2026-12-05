// R4 baseline precision + R5-02 full verification suite for player controls, sandbox presets,
// battalion shared doctrine, left-road entry interruption, artillery ammo/loop, and wind determinism.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {writeFileSync} from 'node:fs';

const code=(await build({
    stdin:{
        contents:"export * from './src/sim/world';export * from './src/sim/scenario';export * from './src/sim/formationSnapshot';export * from './src/sim/rng'",
        resolveDir:process.cwd()
    },
    bundle:true,platform:'node',format:'esm',write:false
})).outputFiles[0].text;
const {SimWorld,freshScenario,createSandboxPreset,formationSnapshot,getSelectableUnits,Rng}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));

// ============================================================================
// 1. R4 Baseline: 100 Player Commands Precision + Reference API
// ============================================================================
const results=[],seeds=[];
const s=freshScenario('sandbox');s.controls=['player','none'];
s.placements=[{kind:'line_infantry',faction:0,variant:null,x:.25,y:.5},{kind:'cuirassier',faction:1,variant:null,x:.8,y:.5}];
for(let seed=1;seed<=24;seed++){
    const w=new SimWorld(1200,seed);w.reset(1200,seed,s);while(w.tick<w.deployEnd)w.step();
    const rng=new Rng(seed*7919),station=w.units.filter(u=>u.faction===1).map(u=>[u.x,u.y]);
    for(let i=0;i<(seed<=4?5:4);i++){
        const heading=(rng.next()*2-1)*Math.PI,width=530+rng.int(0,140),x=4000+rng.int(-120,120),y=4000+rng.int(-120,120);
        assert.ok(w.issue(0,{kind:'move',unitKind:'battalion',units:[0],x,y,facing:heading,width}).ok);
        for(let t=0;t<690;t++){
            const before=w.companies.map(c=>[c.x,c.y]);
            w.step();
            for(const c of w.companies)assert.ok(Math.hypot(c.x-before[c.id][0],c.y-before[c.id][1])<=c.speed*1.1/30+.001,'speed bound');
        }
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
writeFileSync('docs/tests/R4/player-controls.json',JSON.stringify(summary,null,2));
console.log('[R4 Precision]',summary.commands,summary.maxCenterError.toFixed(3),summary.maxAngleError.toFixed(6),summary.maxFrontageError.toFixed(4));
assert.ok(results.every(r=>r.centerError<=30 && r.angleError<=8 && r.frontageError<=.15));

const adapterWorld=new SimWorld(1200,7919);
adapterWorld.reset(1200,7919,s);
const player=getSelectableUnits(adapterWorld,0)[0];
assert.equal(player.kind,'battalion');assert.equal(player.unitType,'line_infantry');
assert.ok(player.peak>0&&Number.isFinite(player.hx)&&player.maxAmmo>=player.ammo);
const refs=[{kind:player.kind,id:player.id}];
const order=JSON.parse(JSON.stringify({kind:'move',units:refs,x:4100,y:3900,frontWidth:580,keepFormation:true,run:true}));
assert.ok(adapterWorld.issue(0,order).ok);assert.equal(adapterWorld.commandLog.filter(c=>c.source==='player').length,0);
adapterWorld.step();const logged=adapterWorld.commandLog.find(c=>c.source==='player');
assert.equal(logged.tick,1);assert.equal(logged.width,580);assert.equal(logged.keepSpacing,true);

// ============================================================================
// 2. R5-02: Sandbox Defaults, deployEnd === 0, Tick-0 Placements, Preset Gaps
// ============================================================================
const sbDefault=freshScenario('sandbox');
assert.deepEqual(sbDefault.controls,['player','ai'],'sandbox defaults to ["player","ai"]');
assert.equal(sbDefault.historicalEntry,false,'sandbox historicalEntry defaults to false');

const presetSummary={};
for(const kind of ['combined','line_duel','cavalry_clash','artillery_duel']){
    const sc=freshScenario('sandbox');
    sc.placements=createSandboxPreset(kind);
    const w=new SimWorld(1200,1815);
    w.reset(1200,1815,sc);
    assert.equal(w.deployEnd,0,`${kind}: deployEnd must be 0 in sandbox`);
    assert.ok(w.companies.every(c=>!c.entering),`${kind}: no entering units in sandbox`);
    assert.equal(w.crowd.overlaps(w),0,`${kind}: zero overlaps at tick 0`);

    // Check opposing initial distance in [1400, 2200]
    const side0=w.companies.filter(c=>c.faction===0 && c.line!==5);
    const side1=w.companies.filter(c=>c.faction===1 && c.line!==5);
    const cx0=side0.reduce((n,c)=>n+c.x,0)/side0.length;
    const cx1=side1.reduce((n,c)=>n+c.x,0)/side1.length;
    const armyDist=Math.abs(cx1-cx0);
    assert.ok(armyDist>=1400 && armyDist<=2200,`${kind}: opposing army dist ${armyDist} must be in [1400,2200]`);

    // Check every unit at tick 0 matches its placement coords (bat companies within battalion footprint)
    const views=formationSnapshot(w).filter(v=>!v.staff);
    assert.equal(views.length,sc.placements.length,`${kind}: placement view count matches`);
    for(const v of views){
        const matched=sc.placements.some(p=>{
            const px=p.x*w.layout.width,py=p.y*w.layout.height;
            return p.faction===v.faction && p.kind===v.unitType && Math.hypot(v.x-px,v.y-py)<=25;
        });
        assert.ok(matched,`${kind}: view ${v.name} at (${v.x.toFixed(1)},${v.y.toFixed(1)}) matches placement`);
    }

    // Verify clear lateral/edge gap >= 220px between same-faction non-staff units
    let minGap=Infinity;
    for(const f of [0,1]){
        const fv=views.filter(v=>v.faction===f);
        for(let i=0;i<fv.length;i++)for(let j=i+1;j<fv.length;j++){
            const a=fv[i],b=fv[j];
            const dx=Math.max(0,Math.abs(a.x-b.x)-(a.depth+b.depth)/2);
            const dy=Math.max(0,Math.abs(a.y-b.y)-(a.width+b.width)/2);
            minGap=Math.min(minGap,Math.hypot(dx,dy));
        }
    }
    assert.ok(minGap>=220,`${kind}: min clear gap ${minGap.toFixed(1)}px must be >= 220px`);
    presetSummary[kind]={deployEnd:w.deployEnd,armyDist:Math.round(armyDist),minGap:Math.round(minGap),overlaps:w.crowd.overlaps(w)};
}
console.log('[R5-02 Sandbox Presets]',JSON.stringify(presetSummary));

// ============================================================================
// 3. R5-02: Player Battalion Cohesion, Skirmisher Cover & fireBattalion Volleys
// ============================================================================
{
    const sc=freshScenario('sandbox');
    sc.controls=['player','none'];
    sc.weather='clear';
    sc.placements=[
        {kind:'line_infantry',faction:0,variant:null,x:0.42,y:0.50,facing:0},
        {kind:'line_infantry',faction:1,variant:null,x:0.54,y:0.50,facing:Math.PI}
    ];
    const w=new SimWorld(1200,2026);
    w.reset(1200,2026,sc);
    const bat0=w.battalions.find(b=>b.faction===0);
    assert.ok(bat0,'player battalion exists');

    const beforeView=formationSnapshot(w,0).find(v=>v.unitKind==='battalion'&&v.id===bat0.id);
    assert.match(beforeView.ammoDisplay,/^\d+ 轮$/,'infantry ammoDisplay format "N 轮"');
    const beforeAmmo=beforeView.ammo;

    // Move closer (to ~880px within musket effective range 1000px) and verify alignment + volley fire
    assert.ok(w.issue(0,{kind:'move',unitKind:'battalion',units:[bat0.id],x:7760,y:4000,facing:0,width:580}).ok);
    for(let t=0;t<690;t++)w.step();

    // Verify unified battalion without falling apart
    const lineComps=bat0.companies.map(id=>w.companies[id]).filter(c=>c&&c.alive>0);
    assert.ok(lineComps.length>=1,'unified infantry main company in battalion');
    assert.ok(lineComps.reduce((s,c)=>s+c.alive,0)>=80,'battalion has full infantry strength');
    let maxGap=0;
    for(let i=0;i<lineComps.length-1;i++){
        const a=lineComps[i],b=lineComps[i+1];
        const centerDist=Math.hypot(b.x-a.x,b.y-a.y);
        const edgeGap=Math.max(0,centerDist-(a.frontage??140)/2-(b.frontage??140)/2);
        maxGap=Math.max(maxGap,edgeGap);
    }
    assert.ok(bat0.aligned,`player battalion aligned after move (aligned=${bat0.aligned})`);
    assert.ok(maxGap<=30,`player battalion inter-company edge gap ${maxGap.toFixed(1)}px <= 30px`);

    // Hold in range: verify default first battalion volley + rank rolling fire, then explicit fireMode='volley' (>= 3 full volleys)
    for(let t=0;t<420;t++)w.step();
    assert.ok(bat0.firstVolleyCount>=1,`player battalion auto-triggered initial volley (firstVolleyCount=${bat0.firstVolleyCount})`);
    const midVolleys=lineComps.reduce((n,c)=>n+c.volleys,0);
    assert.ok(midVolleys>=2,`rolling rank/platoon fire increased company volleys (${midVolleys} >= 2)`);
    assert.ok(w.issue(0,{kind:'fireMode',unitKind:'battalion',units:[bat0.id],fireMode:'volley'}).ok);
    // 全面战争长装弹（~10.3s ≈ 310 tick + 22 tick 瞄准）：打出第 2、第 3 轮全营齐射需约 780 tick
    for(let t=0;t<780;t++)w.step();
    const afterView=formationSnapshot(w,0).find(v=>v.unitKind==='battalion'&&v.id===bat0.id);
    const totalVolleys=lineComps.reduce((n,c)=>n+c.volleys,0);
    assert.ok(bat0.firstVolleyCount>=3,`player battalion firstVolleyCount=${bat0.firstVolleyCount} >= 3`);
    assert.ok(totalVolleys>=4,`player battalion total company volleys=${totalVolleys} >= 4`);
    assert.ok(afterView.ammo<beforeAmmo,`player infantry ammo decremented (${beforeAmmo} -> ${afterView.ammo})`);
    assert.match(afterView.ammoDisplay,/^\d+ 轮$/,'updated infantry ammoDisplay keeps format');
    assert.equal(w.commandLog.filter(c=>c.source==='ai'&&c.faction===0).length,0,'0 AI commands for player faction');
    console.log('[R5-02 Player Battalion]',{maxGap:+maxGap.toFixed(1),firstVolleyCount:bat0.firstVolleyCount,totalVolleys,ammoBefore:beforeView.ammoDisplay,ammoAfter:afterView.ammoDisplay});
}

// ============================================================================
// 4. R5-02: Command Historical Left-Road Entry, 0 Swallowed Orders & skipDeployment
// ============================================================================
{
    const cmdSc=freshScenario('command');
    assert.deepEqual(cmdSc.controls,['player','ai'],'command mode defaults to ["player","ai"]');
    assert.equal(cmdSc.historicalEntry,true,'command mode historicalEntry defaults to true');

    const wClean=new SimWorld(1200,1815);wClean.reset(1200,1815,cmdSc);
    const wTest=new SimWorld(1200,1815);wTest.reset(1200,1815,cmdSc);
    const wSkip=new SimWorld(1200,1815);wSkip.reset(1200,1815,cmdSc);
    assert.ok(wTest.deployEnd>0,'command mode has historical deployEnd > 0');

    // Deployed battle lines spacing in [2200, 2800] (skip to deployed front positions to measure cleanly)
    wSkip.skipDeployment();
    assert.equal(wSkip.deployEnd,0,'skipDeployment at tick 0 updates deployEnd to current tick');
    assert.ok(wSkip.companies.every(c=>!c.entering),'skipDeployment clears all entering flags');
    const front0=wSkip.battalions.filter(b=>b.faction===0&&b.line===0);
    const front1=wSkip.battalions.filter(b=>b.faction===1&&b.line===0);
    const fx0=front0.reduce((n,b)=>n+b.x,0)/front0.length;
    const fx1=front1.reduce((n,b)=>n+b.x,0)/front1.length;
    const deployedSpan=Math.abs(fx1-fx0);
    assert.ok(deployedSpan>=2200 && deployedSpan<=2800,`deployed battle front gap ${deployedSpan.toFixed(1)}px in [2200,2800]`);

    // Verify queued entry columns cross left border in 20..30s (<= 900 ticks) without overlap
    let overlapTicks=0,cross75Tick=-1;
    const f0Combat=wClean.companies.filter(c=>c.faction===0&&c.line!==5);
    for(let t=1;t<=950;t++){
        wClean.step();
        if(t%30===0 && t<=wClean.deployEnd && wClean.crowd.overlaps(wClean)>0)overlapTicks++;
        const entered=f0Combat.filter(c=>c.x>0).length;
        if(cross75Tick<0 && entered>=Math.ceil(f0Combat.length*0.75))cross75Tick=t;
    }
    assert.equal(overlapTicks,0,`zero crowd overlap during historical entry (saw ${overlapTicks})`);
    assert.ok(cross75Tick>0 && cross75Tick<=900,`75%+ of main column enters border within <=30s (${cross75Tick} ticks / ${(cross75Tick/30).toFixed(1)}s)`);

    // Mid-entry player command interruption at tick = 90
    for(let t=0;t<90;t++)wTest.step();
    const enteredAt90=wTest.companies.find(c=>
        c.faction===0 && c.entering && c.x>40 && c.x<wTest.layout.width-40 &&
        c.members.every(m=>m.hp<=0||(m.x>=4&&m.x<=wTest.layout.width-4))
    );
    assert.ok(enteredAt90,'at tick=90 there is an entered faction-0 vanguard company inside map bounds');

    // Measure deviation against baseline un-ordered wClean at tick 150
    const wRef=new SimWorld(1200,1815);wRef.reset(1200,1815,cmdSc);
    for(let t=0;t<150;t++)wRef.step();
    const refCo=wRef.companies[enteredAt90.id];

    const startX=enteredAt90.x,startY=enteredAt90.y;
    const targetY=Math.min(wTest.layout.height-300,startY+900);
    assert.ok(wTest.issue(0,{kind:'move',unitKind:'company',units:[enteredAt90.id],x:startX+100,y:targetY,facing:Math.PI/2,run:true}).ok);
    wTest.step(); // tick 91: command drains & clears entering
    assert.equal(enteredAt90.entering,false,'player command immediately ends entering flag (0 swallowed)');
    for(let t=1;t<60;t++)wTest.step(); // up to tick 150
    const dev=Math.hypot(enteredAt90.x-refCo.x,enteredAt90.y-refCo.y);
    assert.ok(enteredAt90.y>startY+100,`unit moved toward player Y target (${startY.toFixed(1)} -> ${enteredAt90.y.toFixed(1)})`);
    assert.ok(dev>=120,`deviated ${dev.toFixed(1)}px from entry route within 60 ticks`);

    // Also test mid-entry skipDeployment() snap from tick = 60
    const wMidSkip=new SimWorld(1200,1815);wMidSkip.reset(1200,1815,cmdSc);
    for(let t=0;t<60;t++)wMidSkip.step();
    wMidSkip.skipDeployment();
    assert.equal(wMidSkip.deployEnd,60,'skipDeployment updates deployEnd to current tick 60');
    assert.ok(wMidSkip.companies.every(c=>!c.entering && Math.hypot(c.x-c.homeX,c.y-c.homeY)<=2),'every company snapped cleanly to homeX/homeY');
    console.log('[R5-02 Historical Entry]',{deployedSpan:Math.round(deployedSpan),cross75Tick,cross75Sec:+(cross75Tick/30).toFixed(1),interruptedCompany:enteredAt90.name,deviation60Ticks:+dev.toFixed(1)});
}

// ============================================================================
// 5. R5-02: Artillery Ammo/MaxAmmo, ammoDisplay, World Wind, Closed-Loop Attack
// ============================================================================
{
    const sc=freshScenario('sandbox');
    sc.controls=['player','none'];
    sc.weather='fog';
    sc.placements=[
        {kind:'field_cannon',faction:0,variant:null,x:0.40,y:0.50,facing:0},
        {kind:'cuirassier',faction:0,variant:null,x:0.40,y:0.65,facing:0},
        {kind:'line_infantry',faction:1,variant:null,x:0.54,y:0.50,facing:Math.PI}
    ];
    const wA=new SimWorld(1200,4242);wA.reset(1200,4242,sc);
    const wB=new SimWorld(1200,4242);wB.reset(1200,4242,sc);
    assert.deepEqual(wA.wind,wB.wind,'SimWorld.wind is deterministic across identical seed resets');
    assert.ok(Number.isFinite(wA.wind.dirX)&&Number.isFinite(wA.wind.dirY)&&wA.wind.speed>0,'wind initialized cleanly');

    const snap0=formationSnapshot(wA,0);
    const gunView0=snap0.find(v=>v.unitType==='field_cannon');
    const cavView0=snap0.find(v=>v.unitType==='cuirassier');
    const wStaff=new SimWorld(1200,4242);wStaff.reset(1200,4242,freshScenario('command'));
    const staffView0=formationSnapshot(wStaff,0).find(v=>v.staff);
    assert.ok(gunView0 && gunView0.maxAmmo>0 && gunView0.ammo===gunView0.maxAmmo,`cannon ammo/maxAmmo initialized (${gunView0?.ammo}/${gunView0?.maxAmmo})`);
    assert.equal(gunView0.ammoDisplay,`${gunView0.ammo} 发`,'cannon ammoDisplay renders as "N 发"');
    assert.equal(cavView0.ammoDisplay,'','cavalry ammoDisplay is empty string');
    assert.ok(staffView0,'staff unit exists in command scenario');
    assert.equal(staffView0.ammoDisplay,'','staff ammoDisplay is empty string');

    // Out-of-range fog attack (~2240px > fog gunRange 1350px): auto-limber -> march -> auto-unlimber -> fire!
    const cannonCo=wA.companies[gunView0.id];
    const enemyInfCo=wA.companies.find(c=>c.faction===1&&c.kind==='line_infantry');
    const startCannonAmmo=gunView0.ammo;
    assert.ok(wA.issue(0,{kind:'attack',unitKind:'company',units:[cannonCo.id],target:enemyInfCo.id,targetKind:'company'}).ok);

    let sawLimber=false,sawUnlimberAfterMove=false,sawCannonFire=false;
    for(let t=0;t<1400;t++){
        wA.step();
        if(cannonCo.limbered)sawLimber=true;
        if(sawLimber && !cannonCo.limbered)sawUnlimberAfterMove=true;
        if(wA.events.some(e=>e.type==='fire'&&e.explosive&&e.faction===0))sawCannonFire=true;
        if(sawCannonFire)break;
    }
    assert.ok(sawLimber,'out-of-range player cannon attack auto-limbered');
    assert.ok(sawUnlimberAfterMove,'after reaching range, player cannon auto-unlimbered');
    assert.ok(sawCannonFire,'after auto-unlimbering, player cannon fired');
    const gunViewAfter=formationSnapshot(wA,0).find(v=>v.unitType==='field_cannon');
    assert.ok(gunViewAfter.ammo<startCannonAmmo,`cannon ammo decremented (${startCannonAmmo} -> ${gunViewAfter.ammo})`);

    // In-range flank attack (>30 deg angle, clear weather): no manual limber/unlimber needed
    const scFlank=freshScenario('sandbox');
    scFlank.controls=['player','none'];
    scFlank.weather='clear';
    scFlank.placements=[
        {kind:'field_cannon',faction:0,variant:null,x:0.45,y:0.55,facing:0},
        {kind:'line_infantry',faction:1,variant:null,x:0.45,y:0.42,facing:Math.PI/2}
    ];
    const wFlank=new SimWorld(1200,9001);wFlank.reset(1200,9001,scFlank);
    const fCannon=wFlank.companies.find(c=>c.faction===0&&c.kind==='field_cannon');
    const fEnemy=wFlank.companies.find(c=>c.faction===1&&c.kind==='line_infantry');
    assert.ok(wFlank.issue(0,{kind:'attack',unitKind:'company',units:[fCannon.id],target:fEnemy.id,targetKind:'company'}).ok);
    let flankFired=false;
    for(let t=0;t<450;t++){
        wFlank.step();
        if(wFlank.events.some(e=>e.type==='fire'&&e.explosive&&e.faction===0)){flankFired=true;break;}
    }
    assert.ok(flankFired,'in-range 90° flank attack auto-traversed/turned and fired without manual unlimber');
    console.log('[R5-02 Artillery & Wind]',{wind:wA.wind,ammoBefore:`${startCannonAmmo} 发`,ammoAfter:gunViewAfter.ammoDisplay,outOfRangeLoopPassed:sawCannonFire,flankAutoTurnFired:flankFired});
}

console.log('ALL R4 + R5-02 PLAYER-CONTROLS VERIFICATIONS PASSED!');
