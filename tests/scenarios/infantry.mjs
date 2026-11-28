// node tests/scenarios/infantry.mjs [S9 ... S14]. Fixed 2400-scale scenarios; logs failures without skipping subsequent scenes.
import {build} from 'esbuild';
import {arrange,driveFixture} from './infantry-fixture.mjs';
import {writeFileSync} from 'node:fs';
const source="export * from './src/sim/world';export {formUp,formationSlot} from './src/sim/strategy';export {alignBattalionCompanies} from './src/sim/battalion';export {damage} from './src/sim/combat';export {footprint,overlapArea} from './src/sim/formation'";
const code=(await build({stdin:{contents:source,resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'esm'})).outputFiles[0].text;
const api=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const tests=process.argv.slice(2),result={};
for(const name of tests.length?tests:['S9','S10','S11','S12','S13','S14']){
    const w=new api.SimWorld(2400,101),s=arrange(w,api,name),phases=[],cues=[],duels=new Map();
    const m={phases,cues,shots:0,afterWheelShots:0,targetHits:0,afterWheelTargetHits:0,intersections:0,allOverlapPairs:0,allNearPairs:0,sideOrWait:false,
        prematureSquare:false,wholeSquare:false,duelPeak:0,actions:0,returning:0,shotsDuringDuels:0,unauthorized:0};
    for(let i=0;i<({S9:1700,S10:440,S11:1000,S12:800,S13:500,S14:160}[name]);i++){
        driveFixture(w,s,api);w.step();
        if(s.b.drillPhase && phases.at(-1)?.phase!==s.b.drillPhase) phases.push({tick:w.tick,phase:s.b.drillPhase});
        if(s.b.wheeling && m.wheelTick===undefined) m.wheelTick=w.tick-s.start;
        const all=s.b.companies.flatMap(id=>w.companies[id].members);
        const dueling=all.filter(u=>u.duel && s.visitors.includes(u.duel.target));
        m.duelPeak=Math.max(m.duelPeak,dueling.length);
        for(const u of dueling) if(!duels.has(u.id))duels.set(u.id,false);
        for(const u of all) if(duels.get(u.id)===false && !u.duel && u.hp>0){
            const c=w.companies[u.company],[lat,dep]=api.formationSlot(c,u.slot);
            if(Math.hypot(u.x-(c.x-c.hy*lat-c.hx*dep+u.jx),u.y-(c.y+c.hx*lat-c.hy*dep+u.jy))<7)duels.set(u.id,true);
        }
        let source;
        for(const e of w.events) {
            if(e.type==='fire') {
                source=e.shotDist!==undefined?e.battalion:undefined;
                if(source===s.b.id) {
                    m.shots++;if(m.wheelTick!==undefined && !s.b.wheeling) m.afterWheelShots++;
                    if(dueling.length)m.shotsDuringDuels++;
                    if(name==='S10' && s.died && w.units[e.unitId].company===s.c.id && !s.c.lastPromotion && s.c.fireMode!=='free')m.unauthorized++;
                }
            } else if(e.type==='hit' && source===s.b.id && s.enemy.companies.includes(w.units[e.unitId].company)){
                m.targetHits++;
                if(m.wheelTick!==undefined && !s.b.wheeling)m.afterWheelTargetHits++;
            }
            else if(e.type==='tileImpact') source=undefined;
            if(e.type==='order' && e.battalion===s.b.id) cues.push({tick:w.tick,cue:e.order});
            if(e.type==='slash' && dueling.some(u=>u.id===e.unitId))m.actions++;
        }
        if(name==='S13'){
            const alive=w.companies.filter(c=>c.alive>0),boxes=alive.map(c=>api.footprint(c));
            for(let j=0;j<alive.length;j++) for(let h=0;h<j;h++){
                const c=alive[j],o=alive[h];
                if(c.faction!==o.faction || (c.x-o.x)**2+(c.y-o.y)**2>=1e6)continue;
                m.allNearPairs++;
                if(api.overlapArea(boxes[j],boxes[h])>.4*Math.min(boxes[j].width*boxes[j].depth,boxes[h].width*boxes[h].depth))m.allOverlapPairs++;
            }
            for(const id of s.a.companies) {
                const c=w.companies[id],r=c.reserved;
                if(r && Math.hypot(r.x-r.goalX,r.y-r.goalY)>2)m.sideOrWait=true;
                for(const bid of s.b.companies) if(api.overlapArea(api.footprint(c),api.footprint(w.companies[bid]))>0.001)m.intersections++;
            }
        }
        if(name==='S14'){
            const forms=s.b.companies.map(id=>w.companies[id].formation);
            if(i<90 && forms.includes('square'))m.prematureSquare=true;
            if(i>=90 && forms.every(f=>f==='square'))m.wholeSquare=true;
        }
    }
    m.returning=[...duels.values()].filter(Boolean).length; m.responders=duels.size;
    if(s.c.lastPromotion)m.promotion=s.c.lastPromotion;
    const sequence=phases.map(p=>p.phase).join(' ');
    const pass={S9:sequence.includes('halt dress present aim fire') && m.shots>0,
        S10:m.promotion?.previous===s.prior && m.promotion?.delay>=60 && m.promotion?.delay<=90 && !m.unauthorized,
        S11:m.wheelTick<=150 && m.afterWheelShots>0 && m.afterWheelTargetHits>0,
        S12:m.duelPeak>=1 && m.duelPeak<=3 && m.actions>0 && m.returning===m.responders && m.shotsDuringDuels>0,
        S13:m.intersections===0 && m.allOverlapPairs===0 && m.sideOrWait,S14:!m.prematureSquare && m.wholeSquare}[name];
    result[name]={pass:Boolean(pass),...m};console.log(name,pass,JSON.stringify(m));
}
if(process.env.REPORT)writeFileSync(process.env.REPORT,JSON.stringify(result,null,2));
if(Object.values(result).some(s=>!s.pass))process.exitCode=1;
