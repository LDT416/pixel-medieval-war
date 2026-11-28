// node tests/summarize-infantry.mjs [evidence directory]. Read-only aggregation of the complete 24-seed reports.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
const dir=process.argv[2]||'docs/shots/T18';
const read=name=>JSON.parse(readFileSync(join(dir,name),'utf8').replace(/^\uFEFF/,''));
const rows=read('verified-infantry.json').rows, paired=read('paired-perf.json').rows;
const old=read('final-firefight.json'),scenes=read('final-scenes.json');
const first=read('final-infantry.json').rows;
const signature=r=>({seed:r.seed,ticks:r.ticks,counts:r.counts,musket:r.musket,charges:r.charges,close:r.close,
    promotions:r.promotions.map(({tick,previous,successor})=>[tick,previous,successor])});
assert.deepEqual(rows.map(signature),first.map(signature),'Telemetry correction changed gameplay counts or succession timing');
const expected=Array.from({length:24},(_,i)=>(i+1)*7919);
for(const set of [rows,paired,old.perSeed])assert.deepEqual(set.map(s=>s.seed),expected);
const sum=f=>rows.reduce((s,r)=>s+f(r),0);
const fraction=(n,d)=>({n,d,pct:100*n/d});
const count=(a,b)=>fraction(sum(r=>r.counts[a]),sum(r=>r.counts[b]));
const metric=(observed,pass)=>({observed,pass});
const upper=(v,limit)=>metric(v,v.pct<=limit),lower=(v,limit)=>metric(v,v.pct>=limit);
const deaths=rows.flatMap(r=>r.promotions.filter(p=>p.reason==='death'));
const delays=deaths.map(p=>p.delay);
const games=rows.filter(r=>r.promotions.some(p=>p.reason==='death')).length;
const charges=rows.map(r=>r.charges);
const previous=old.summary;
const F=Object.fromEntries([
 ['F1','F1_shotDistMedian',700,1050],['F2','F2_duelDistMedian',750,1100],['F3','F3_volleyConcentrationPct',80,100],
 ['F4','F4_lineContinuityPct',80,100],['F5','F5_preChargeDurationMedian',900,Infinity],['F6','F6_closeChargePct',90,100],
 ['F7','F7_musketKillSharePct',50,100],['F8','F8_meleeKillSharePct',8,25],['F9','F9_musketHitRatePct',3,10],
 ['F10','F10_musketFriendlyPct',0,3]].map(([id,key,min,max])=>[id,metric(previous[key],previous[key]>=min&&previous[key]<=max)]));
const ratios=paired.map(r=>r.after/r.before-1);
const referenceWorst=Math.max(...paired.map(r=>r.before)),newWorst=Math.max(...paired.map(r=>r.after));
const durations=Object.fromEntries(['S9','S11','S12'].map(name=>{
    const r=read(name+'-record.json');assert.equal(r.scale,2400);return [name,{seconds:Number(r.details.format.duration),distance:r.camera.distance,shots:r.shots,peakDuels:r.peak}];
}));
const G={
 G1:upper(count('square','eligible'),12),G2:lower(count('mutual','eligible'),35),G3:upper(count('idle','eligible'),5),
 G4:upper(count('overlap','pairs'),1),G5:upper(count('crowded','live'),2),G6:lower(count('ordered','batches'),100),
 G7:{observed:null,pass:null},G8:(v=>metric(v,v.pct>=4&&v.pct<=12))(fraction(sum(r=>r.musket.hits),sum(r=>r.musket.sent))),
 G9:{observed:null,pass:null},G10:upper(fraction(sum(r=>r.musket.friendly),sum(r=>r.musket.hits)),3),
 G11:metric({mean:sum(r=>r.charges)/24,min:Math.min(...charges),max:Math.max(...charges),passing:charges.filter(n=>n>=15).length},Math.min(...charges)>=15),
 G12:lower(fraction(sum(r=>r.close),sum(r=>r.charges)),90),
 G13:metric({games,records:deaths.length,min:Math.min(...delays),max:Math.max(...delays),departures:sum(r=>r.promotions.filter(p=>p.reason==='departure').length)},games===24&&delays.every(v=>v>=60&&v<=90)),
 G14:metric(F,Object.values(F).every(v=>v.pass)),
 G15:metric({referenceWorst,newWorst,worstChangePct:100*(newWorst/referenceWorst-1),maxPairedChangePct:100*Math.max(...ratios),pairsOver15:ratios.filter(v=>v>.15).length},newWorst/referenceWorst<=1.15&&ratios.every(v=>v<=.15)),
 G16:metric(durations,Object.values(durations).every(v=>v.seconds>=30&&Math.abs(v.distance-110)<1))
};
console.log(JSON.stringify({seeds:24,scale:2400,sameCountsAndSuccessorsAfterLogFix:true,G,scenarios:Object.fromEntries(Object.entries(scenes).map(([k,v])=>[k,v.pass]))},null,2));
