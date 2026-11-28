// node tests/t20-report.mjs after collecting all 24 seeds for each mode.
// Worst = maximum latency or minimum FPS over all seeds, separately per zoom.
// E7 pooled ratios include every seed. Duration is victory tick / 30.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const dir='docs/shots/T20/';
const seeds=Array.from({length:24},(_,i)=>7919*(i+1));
const rows=name=>fs.readFileSync(dir+name+'.jsonl','utf8').trim().split('\n').map(JSON.parse);
const checkSeeds=data=>assert.deepEqual(data.map(r=>r.seed).sort((a,b)=>a-b),seeds);
function extreme(data,key,lowest=false){
    const best=data.reduce((a,b)=>(lowest?b[key]<a[key]:b[key]>a[key])?b:a);
    return {seed:best.seed,value:best[key]};
}
const sum=(arr,f)=>arr.reduce((total,r)=>total+f(r),0);
function campaign(data){
    checkSeeds(data);
    const deaths=sum(data,r=>r.deaths);
    const duration=sum(data,r=>r.endTick)/(30*data.length);
    const times=data.map(r=>r.endTick/30).sort((a,b)=>a-b);
    const metrics={meanSeconds:duration,medianSeconds:(times[11]+times[12])/2};
    let accounted=0,credited=0;
    for(const key of ['musket','round','scatter']){
        const shots=sum(data,r=>r.stats[key].sent),hits=sum(data,r=>r.stats[key].hits),kills=sum(data,r=>r.stats[key].kills);
        metrics[key+'HitsPerProjectile']=shots?hits/shots:null;
        metrics[key+'FractionOfDeaths']=kills/deaths;
        accounted+=kills;
    }
    metrics.otherFractionOfDeaths=(deaths-accounted)/deaths;
    for(const kind of ['line_infantry','guard_grenadier','cuirassier','field_cannon','bannerman']){
        const kills=sum(data,r=>r.creditedKills[kind]??0);
        metrics[kind+'CreditedShare']=kills/deaths;credited+=kills;
    }
    metrics.uncreditedShare=(deaths-credited)/deaths;
    return metrics;
}
const simulation={};
for(const scale of [4800,8000]){
    const file=fs.existsSync(dir+'perf-'+scale+'.jsonl')?'perf-'+scale:'perf';
    const data=rows(file).slice(1).filter(r=>r.scale===scale);
    checkSeeds(data);
    simulation[scale]={worstP99:extreme(data,'p99'),shortRuns:data.filter(r=>r.ticks!==6000).map(r=>({seed:r.seed,ticks:r.ticks}))};
}
const browser={};
for(const type of ['gpu','integrated','gpu-1x','integrated-1x']){
    const [info,...samples]=rows('browser-'+type);
    assert.match(info.gpu,type.startsWith('gpu')?/RTX 4080 Laptop/i:/Radeon.*610M/i);
    assert.equal(info.speed??4,type.endsWith('-1x')?1:4);
    assert.equal(samples.length,seeds.length*2);
    browser[type]={renderer:info.gpu,version:info.browser,speed:info.speed??4};
    for(const zoom of [110,330]){
        const data=samples.filter(r=>r.zoom===zoom);
        checkSeeds(data);
        for(const r of data){
            assert.equal(r.state.scale,type.startsWith('gpu')?8000:4800);
            assert.equal(r.state.seed,r.seed);
            assert.ok(r.endTick>r.startTick && r.intervals.length>1);
            assert.ok(r.intervals.every(x=>x>0));
            assert.deepEqual(r.errors,[]);
            assert.ok(sum(r.intervals,x=>x)>=30000-1e-6);
        }
        browser[type][zoom]={medianFps:extreme(data,'medianFps',true),lowFps:extreme(data,'lowFps',true),
            maxFrameMs:extreme(data,'longest'),endedDuringSample:data.filter(r=>r.state.ended).map(r=>r.seed),
            minimumActiveTicks:Math.min(...data.map(r=>r.endTick-r.startTick)),
            minimumSeconds:Math.min(...data.map(r=>sum(r.intervals,x=>x)/1000)),
            errors:[...new Set(data.flatMap(r=>r.errors))]};
    }
}
const before=campaign(rows('before').slice(1)),after=campaign(rows('after').slice(1));
const comparison={};
for(const key of Object.keys(before)){
    const a=before[key],b=after[key];
    comparison[key]={before:a,after:b,relativePercent:a===null||b===null?null:a===0?(b===0?0:null):(b/a-1)*100};
}
const layout=JSON.parse(fs.readFileSync(dir+'layout.json')),capacity=rows('browser-capacity').slice(1),determinism=rows('determinism');
[layout,capacity,determinism].forEach(checkSeeds);
const result={simulation,browser,comparison,maxSlope:Math.max(...layout.map(r=>r.maxSlope)),
    minimumFrontage:Math.min(...layout.flatMap(r=>r.frontage)),emptyPlain:layout.every(r=>!r.scenery),
    fullCapacity:capacity.every(r=>r.drawn===8000&&r.drawn===r.alive),deterministic:determinism.every(r=>r.threeRunsMatched),
    ticksCompared:sum(determinism,r=>r.ticks)};
fs.writeFileSync(dir+'summary.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result,null,2));
