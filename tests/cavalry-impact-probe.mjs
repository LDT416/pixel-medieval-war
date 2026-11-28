/**
 * SEEDS=24 SCALE=2400 node tests/cavalry-impact-probe.mjs
 * One row per full campaign. E1/E4 include flank/rear company contacts with zero knocks.
 * E2 uses each knock at speed >=200 and the following 30 ticks. E8 follows survivors
 * until they regain their assigned slot (within 26 px). E6 uses company-minutes in play.
 * E7 counts news naming a cavalry formation or explicitly about cavalry.
 * F6 pools all deaths. F7/F9/F10 count whole games, F8 counts rejected requests.
 */
import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {mkdirSync,writeFileSync,readFileSync,existsSync} from 'node:fs';
const bundle=isMainThread?(await build({stdin:{contents:"export * from './src/sim/world'; export {RANGE} from './src/sim/scale'; export {slotOffset} from './src/sim/strategy';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false})).outputFiles[0].text:workerData.bundle;
const {SimWorld,slotOffset,TIMEOUT,PURSUIT,RANGE}=await import('data:text/javascript;base64,'+Buffer.from(bundle).toString('base64'));
function run(seed,scale){
    const availability={unmanned:0,unavailable:0,moving:0,turning:0,loading:0,noVisibleOpponentInRange:0,ready:0};
    const w=new SimWorld(scale,seed), contacts=[], knocks=[], pending=new Set(), entered=new Set(), crossing=new Map(), slowdowns=[];
    let index=0,horseTicks=0,squareEntries=0;
    let horses=[], companyCount=0;
    while(!w.ended && w.tick<TIMEOUT+PURSUIT+60){
        w.step();
        if(w.tick>w.deployEnd && w.tick%30===0){
            for(const c of w.companies)if(c.gunCount){
                const range=w.weather==='fog'?1350:RANGE.round;
                const seen=w.companies.filter(o=>o.faction!==c.faction && o.alive>0 && o.line!==5 && o.status!=='gone' && w.sight.canSee(w,c,o));
                for(const g of c.members)if(g.crewIds){
                    if(g.hp<=0 || g.captured || c.status==='rout')availability.unavailable++;
                    else if(!g.crew)availability.unmanned++;
                    else if(c.limbered || g.moving)availability.moving++;
                    else if(g.reaimKind!=='none')availability.turning++;
                    else if(g.cooldown>0)availability.loading++;
                    else if(!seen.some(o=>Math.hypot(o.x-g.x,o.y-g.y)<range))availability.noVisibleOpponentInRange++;
                    else availability.ready++;
                }
            }
        }
        for(;index<w.cavalryImpacts.length;index++)contacts.push({...w.cavalryImpacts[index],knocks:0,disordered:false});
        if(companyCount!==w.companies.length){
            horses=w.companies.filter(c=>c.kind==='cuirassier'&&c.line!==5);companyCount=w.companies.length;
        }
        for(const h of horses){
            if(h.alive<=0 || h.status==='gone')continue;
            horseTicks++;
            const t=w.companies[h.forced>=0?h.forced:h.chargeOpponent];
            if(!t || h.order!=='charge')continue;
            const formed=(h.x-t.x)*t.hx+(h.y-t.y)*t.hy>=.5*Math.hypot(h.x-t.x,h.y-t.y) && t.formation==='square' && !t.disordered && t.formUntil<=w.tick && t.status!=='rout';
            const three=t.formation==='line' && t.ranks===3;
            if(!(formed || three) || Math.hypot(h.x-t.x,h.y-t.y)>550)continue;
            for(const u of h.members){
                if(u.hp<=0)continue;
                const dx=u.x-t.x,dy=u.y-t.y,along=dx*t.hx+dy*t.hy,lat=-dx*t.hy+dy*t.hx;
                const key=h.id+'/'+u.id+'/'+t.id;
                if(formed){
                    const half=Math.ceil(t.capacity/4)*6.5;
                    const near=Math.hypot(Math.max(0,Math.abs(along)-half),Math.max(0,Math.abs(lat)-half))<20;
                    if(near && !entered.has(key))squareEntries++;
                    if(near)entered.add(key);else entered.delete(key);
                }else if(Math.abs(lat)<t.files*6.5){
                    // Cross all three rank planes in either direction; compare actual movement speeds.
                    const prev=(u.px-t.x)*t.hx+(u.py-t.y)*t.hy, speed=Math.hypot(u.vx,u.vy);
                    if(prev>0 && along<=0)crossing.set(key,{sign:-1,speed});
                    if(prev< -30 && along>=-30)crossing.set(key,{sign:1,speed});
                    const start=crossing.get(key);
                    if(start && (start.sign<0?along<=-30:along>=0)){
                        if(start.speed>0)slowdowns.push(1-speed/start.speed);
                        crossing.delete(key);
                    }
                }
            }
        }
        for(const e of w.events)if(e.type==='trample'){
            const u=w.units[e.targetId],horse=w.units[e.unitId];
            const k={tick:w.tick,target:u.id,company:u.company,source:horse.company,speed:e.impactSpeed,returned:false,dead30:false};
            knocks.push(k);pending.add(k);
        }
        for(const k of pending){
            const u=w.units[k.target],c=w.companies[k.company];
            if(u.hp<=0){k.dead30=!u.escaped && u.diedAt>=k.tick && u.diedAt<=k.tick+30;pending.delete(k);continue;}
            if(u.downUntil!==undefined)continue;
            const [l,d]=slotOffset(c,u.slot);
            if(Math.hypot(u.x-c.x+l*c.hy+d*c.hx-u.jx,u.y-c.y-l*c.hx+d*c.hy-u.jy)<=26){k.returned=true;pending.delete(k);}
        }
        for(let i=contacts.length-1;i>=0 && w.tick-contacts[i].tick<=200;i--){
            const e=contacts[i];if(w.companies[e.target].disordered)e.disordered=true;
        }
    }
    if(!w.ended)throw Error('unfinished seed '+seed);
    for(const k of knocks){
        const e=contacts.filter(e=>e.company===k.source && e.target===k.company && k.tick>=e.tick-45 && k.tick<=e.tick+200)
            .sort((a,b)=>Math.abs(a.tick-k.tick)-Math.abs(b.tick-k.tick))[0];
        if(e)e.knocks++;
    }
    const flank=contacts.filter(e=>e.arc!=='front');
    const st=w.ballistics.stats, guns=w.units.filter(u=>u.crewIds);
    const cavNews=w.news.filter(n=>/骑兵|敌骑|骑军|龙骑|骠骑|胸甲|枪骑|反冲锋/.test(n.text)||horses.some(c=>n.text.includes(c.name))).length;
    return {seed,availability,heldFire:w.ballistics.discipline.heldFire,ticks:w.endTick,flanks:flank.length,flankKnocks:flank.reduce((s,e)=>s+e.knocks,0),disorders:flank.filter(e=>e.disordered).length,
        fast:knocks.filter(k=>k.speed>=200).length,dead30:knocks.filter(k=>k.speed>=200&&k.dead30).length,
        knocks:knocks.length,survivors:knocks.filter(k=>!k.dead30).length,returned:knocks.filter(k=>k.returned).length,slowdowns,squareEntries,
        charges:w.cavalryChargeEvents.length,horseTicks,news:w.news.length,cavNews,dead:w.dead[0]+w.dead[1],gunKills:st.round.kills+st.scatter.kills+st.shell.kills,
        arc:w.artilleryStats.arcViolations,crewDeaths:w.ballistics.crewDeaths,captured:guns.filter(g=>g.captured&&g.crewIds.every(id=>w.units[id].hp<=0 && !w.units[id].escaped)).length};
}
if(!isMainThread){
    for(const seed of workerData.seeds)parentPort.postMessage(run(seed,workerData.scale));
}else{
    const N=Number(process.env.SEEDS??24),scale=Number(process.env.SCALE??2400),rows=[], workers=Math.min(N,Number(process.env.WORKERS??8));
    const dir='docs/shots/T19';mkdirSync(dir,{recursive:true});
    const code=createHash('sha256').update(bundle).update(readFileSync(new URL(import.meta.url))).digest('hex');
    const raw=dir+'/seeds';mkdirSync(raw,{recursive:true});
    await Promise.all(Array.from({length:workers},(_,i)=>new Promise((resolve,reject)=>{
        const seeds=Array.from({length:N},(_,j)=>(j+1)*7919).filter((_,j)=>j%workers===i);
        const todo=seeds.filter(seed=>{
            const path=raw+'/'+scale+'-'+seed+'.json';
            if(!existsSync(path))return true;
            const saved=JSON.parse(readFileSync(path,'utf8'));
            if(saved.code!==code)return true;
            rows.push(saved.row);return false;
        });
        if(!todo.length){resolve();return;}
        const worker=new Worker(new URL(import.meta.url),{workerData:{bundle,seeds:todo,scale}});
        worker.on('message',r=>{writeFileSync(raw+'/'+scale+'-'+r.seed+'.json',JSON.stringify({code,row:r})+'\n');rows.push(r);console.log(r.seed,r.ticks,r.knocks,r.crewDeaths);});
        worker.on('error',reject);worker.on('exit',code=>code?reject(Error('worker '+code)):resolve());
    })));
    rows.sort((a,b)=>a.seed-b.seed);
    const sum=k=>rows.reduce((s,r)=>s+r[k],0),ratio=(a,b)=>b?a/b:null;
    const speeds=rows.flatMap(r=>r.slowdowns).sort((a,b)=>a-b),m=Math.floor(speeds.length/2);
    const summary={E1:ratio(sum('flankKnocks'),sum('flanks')),E2:ratio(sum('dead30'),sum('fast')),E3:speeds.length?(speeds[m]+speeds[(speeds.length-1)>>1])/2:null,
        E4:ratio(sum('disorders'),sum('flanks')),E5:sum('squareEntries'),E6:ratio(18000*sum('charges'),sum('horseTicks')),E7:ratio(sum('cavNews'),sum('news')),
        E8:ratio(sum('returned'),sum('survivors')),F6:ratio(sum('gunKills'),sum('dead')),F7:rows.filter(r=>r.gunKills>=.06*r.dead&&r.gunKills<=.35*r.dead).length,
        F8:sum('arc'),F9:rows.filter(r=>r.crewDeaths>0).length,F10:rows.filter(r=>r.captured>0).length};
    writeFileSync(dir+'/campaign.json',JSON.stringify({scale,seeds:N,summary,rows},null,2)+'\n');console.log(summary);
}
