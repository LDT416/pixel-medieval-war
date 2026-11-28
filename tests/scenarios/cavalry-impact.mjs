/** Controlled S15–S17 and battery animation cycle at 2400 strength for all 24 deterministic seeds. */
import {build} from 'esbuild';
import {mkdirSync,writeFileSync} from 'node:fs';
import {impactFixture} from './impact-fixture.mjs';
const bundle=await build({stdin:{contents:"export * from './src/sim/world'; export * from './src/sim/strategy'; export * from './src/sim/impact'; export * from './src/sim/cavalry'; export * from './src/sim/artillery'; export {battalionFireWindow} from './src/sim/combat';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false});
const api=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const rows=[];
for(let n=1;n<=24;n++)for(const scene of ['S15','S16','S17','battery']){
    const w=new api.SimWorld(2400,n*7919),fixture=impactFixture(w,api,scene);
    for(let i=0;i<360;i++)fixture.advance();
    rows.push({seed:w.seed,...fixture.report()});
}
mkdirSync('docs/shots/T19',{recursive:true});writeFileSync('docs/shots/T19/scenarios.json',JSON.stringify(rows,null,2)+'\n');
const checks={
    S15:r=>r.knocks>0 && r.maxAir>0 && r.maxAir<=.8 && r.down && r.gotUp && r.returned>0 && r.disorder && r.scheduledDuringDisorder===1,
    S16:r=>r.reared && r.knocks===0 && r.minimumSquareDistance>=40,
    S17:r=>r.knocks>0 && r.knockDeaths/r.knocks<.05 && r.minPace<70,
    battery:r=>r.shots>0 && ['crewLoad','crewLay','crewFire'].every(p=>r.poses.includes(p))
};
for(const [scene,check] of Object.entries(checks)){
    const subset=rows.filter(r=>r.scene===scene);
    const failed=subset.filter(r=>!check(r));
    console.log(scene,subset.length-failed.length,'/',subset.length,'failed seeds',failed.map(r=>r.seed));
    if(failed.length)process.exitCode=1;
}
