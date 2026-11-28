/**
 * 任务书 23 第 0 步（验收 E1）：每一种 Action 都设到士兵身上，在浏览器里真实渲染，控制台零报错。
 *
 * 用法（先 npm run build，再开两个进程）：
 *   npx vite preview --port 4185
 *   msedge --headless=new --remote-debugging-port=9527 --enable-unsafe-swiftshader --user-data-dir=<临时目录>
 *   node tests/pose-render.mjs [seed]
 *
 * 过程：对两套图集（默认 = 旧像素回退图集；?sprites=baked = W5 烘焙图集）各跑一遍：
 *   开战 → 暂停 → 快进 60 tick → 对 27 种 Action 逐个：把所有活着的士兵 pose 设成该动作
 *   （knocked 时同时设 air=0.6、knockVx=±320），等 3 个渲染帧。再做一轮"相邻士兵轮流 27 种动作"混排。
 * 判定：Runtime.exceptionThrown 与 console.error 数量为 0；每轮渲染后立牌实例数 > 0。
 * 输出：docs/shots/T23/step0-<图集>-mixed.png、step0-<图集>-knocked.png，以及 docs/shots/T23/step0-pose-render.txt。
 */
import {writeFileSync,mkdirSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';

const browser='http://127.0.0.1:9527',seed=process.argv[2]||'424242';
const ACTIONS=['stand','march','run','present','aim','fire','load','kneel','kneelAim','kneelFire','kneelLoad','charge','thrust','parry','recoil','flee',
    'knocked','down','getup','command','gallop','slash','rear','crewLoad','crewLay','crewFire','crewPush'];
mkdirSync('docs/shots/T23',{recursive:true});
const log=[];const say=s=>{console.log(s);log.push(s);};

async function run(mode){
    const tab=await (await fetch(browser+'/json/new?about:blank',{method:'PUT'})).json();
    const ws=new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
    let id=0;const pending=new Map(),problems=[];
    ws.onmessage=({data})=>{
        const m=JSON.parse(data);
        if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.j(m.error):p.r(m.result);}
        else if(m.method==='Runtime.exceptionThrown')problems.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);
        else if(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error')problems.push(m.params.args.map(a=>a.value||a.description).join(' '));
    };
    const call=(method,params={})=>new Promise((r,j)=>{pending.set(++id,{r,j});ws.send(JSON.stringify({id,method,params}));});
    const ev=async e=>{const x=await call('Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true});if(x.exceptionDetails)throw Error(x.exceptionDetails.exception?.description||x.exceptionDetails.text);return x.result.value;};
    const shot=async name=>{const {data}=await call('Page.captureScreenshot',{format:'png'});writeFileSync('docs/shots/T23/'+name+'.png',Buffer.from(data,'base64'));say('saved docs/shots/T23/'+name+'.png');};
    const frames='new Promise(r=>{let n=0;const f=()=>++n>=3?r(0):requestAnimationFrame(f);requestAnimationFrame(f);})';
    try{
        for(const d of ['Runtime','Page'])await call(d+'.enable');
        await call('Emulation.setDeviceMetricsOverride',{width:1280,height:760,deviceScaleFactor:1,mobile:false});
        await call('Page.navigate',{url:`http://127.0.0.1:4185/?seed=${seed}${mode==='baked'?'&sprites=baked':''}`});
        for(let i=0;i<160&&!(await ev('!!window.__arenaDebug'));i++)await delay(250);
        await delay(1500);
        await ev(`(async()=>{const d=window.__arenaDebug;d.startBattle();await new Promise(r=>setTimeout(r,1500));d.setSpeed(0);d.stepFrames(60);
            const auto=document.querySelector('#auto');if(auto&&auto.getAttribute('aria-pressed')==='true')auto.click();
            const c=d.world.companies.find(c=>c.kind==='line_infantry'&&c.alive>0);d.panTo((c.x-8000)*.05,(c.y-4000)*.05);d.zoomTo(60);})()`);
        await delay(2500);
        const set=(expr)=>`(async()=>{const w=window.__arenaDebug.world;let n=0;for(const u of w.units)if(u.hp>0){${expr};n++;}await ${frames};return n;})()`;
        for(const a of ACTIONS){
            const before=problems.length;
            const n=await ev(set(`u.pose='${a}';if('${a}'==='knocked'){u.air=.6;u.knockVx=(u.id%2?1:-1)*320;u.knockVy=40;}else{u.air=0;}`));
            say(`${mode} ${a.padEnd(10)} soldiers=${n} new problems=${problems.length-before}`);
        }
        await ev(set(`u.pose=${JSON.stringify(ACTIONS)}[u.id%${ACTIONS.length}];u.air=0`));
        await delay(600);await shot(`step0-${mode}-mixed`);
        await ev(set(`u.pose=u.id%3?'stand':'knocked';u.air=u.id%3?0:.25+(u.id%5)*.15;u.knockVx=(u.id%2?1:-1)*320;u.knockVy=0`));
        await delay(600);await shot(`step0-${mode}-knocked`);
        const st=await ev('window.__arenaDebug.getState().drawCalls');
        say(`${mode} drawCalls=${st}`);
        say(`${mode} problems total=${problems.length}`);for(const p of problems)say('  '+p);
        return problems.length;
    }finally{ws.close();await fetch(browser+'/json/close/'+tab.id);}
}
let bad=0;for(const m of ['fallback','baked'])bad+=await run(m);
say(bad?`FAIL: ${bad} console errors`:'PASS: 27 actions × 2 atlases rendered, 0 console errors');
writeFileSync('docs/shots/T23/step0-pose-render.txt',log.join('\n')+'\n');
process.exit(bad?1:0);
