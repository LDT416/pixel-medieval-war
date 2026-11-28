/** T16 visual regression on the built game. npm run build, then node tests/command-regression-video.cjs.
 * Each screenshot follows exactly three simulation ticks (10 frames per second of game time).
 * Track an existing unit for each clip. Log the first/last tick, observed phases, and fire events.
 * Requires Chrome, FFmpeg and Playwright (PLAYWRIGHT_MODULE may specify its local installation).
 */
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');

(async () => {
    const out = path.resolve('docs/shots/T16');
    const seed = 31676;
    const {preview} = await import('vite');
    const server = await preview({preview:{host:'127.0.0.1',port:4295,strictPort:true}});
    let browser;
    try {
        await fs.mkdir(out,{recursive:true});
        browser = await chromium.launch({channel:'chrome',args:['--no-proxy-server','--enable-unsafe-swiftshader']});
        const page = await browser.newPage({viewport:{width:1120,height:700}});
        const errors = [];
        page.on('pageerror', err => errors.push(err.message));
        page.on('console', msg => { if (msg.type()==='error') errors.push(msg.text()); });
        await page.goto('http://127.0.0.1:4295/?seed='+seed);
        await page.waitForFunction(() => !!window.__arenaDebug);
        const reset = async () => page.evaluate(seed => {
            const d=window.__arenaDebug;
            if(d.world.scale!==2400) d.setScale(2400);
            d.replay(seed); d.startBattle(); d.setSpeed(0);
            const auto=document.getElementById('auto');
            if(auto?.getAttribute('aria-pressed')==='true')auto.click();
        },seed);
        await reset();
        const clips = await page.evaluate(() => {
            const d=window.__arenaDebug, w=d.world, arrivals=new Map();
            const clips={};
            for(let i=0;i<10500 && !w.ended && Object.keys(clips).length<3;i++){
                d.stepFrames(1);
                if(!clips.line){
                    const bat=w.battalions.find(b=>b.firingSince>=0 && w.battalions[b.target]?.firingSince>=0 &&
                        w.battalions[b.target].target===b.id);
                    if(bat)clips.line={start:w.tick,frames:310,id:bat.id,other:bat.target};
                }
                if(!clips.guns){
                    const shot=w.events.find(e=>e.type==='fire'&&e.explosive);
                    if(shot)clips.guns={start:Math.max(0,w.tick-60),frames:180,id:w.units[shot.unitId].company};
                }
                if(!clips.cavalry)for(const c of w.companies){
                    if(c.kind!=='cuirassier'||c.line===5)continue;
                    const run=arrivals.get(c.id);
                    if(!run && c.order==='charge') arrivals.set(c.id,{start:w.tick,fast:false});
                    if(!run)continue;
                    if(c.chargePhase==='impact' || c.chargePhase==='charge' || c.chargePhase==='gallop')run.fast=true;
                    if(c.chargePhase==='rally'){
                        const start=Math.max(0,run.start-120);
                        if(run.fast && w.tick-start<2400){
                            clips.cavalry={start,frames:Math.max(410,Math.ceil((w.tick-start+240)/3)),id:c.id};
                            break;
                        }
                        arrivals.delete(c.id);
                    }
                }
            }
            return clips;
        });
        assert.deepEqual(Object.keys(clips).sort(),['cavalry','guns','line']);
        for(const [kind,clip] of Object.entries(clips)){
            await reset();
            await page.evaluate(tick=>window.__arenaDebug.stepFrames(tick),clip.start);
            const ff=spawn('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','image2pipe','-framerate','10','-vcodec','mjpeg','-i','-','-c:v','libx264','-threads','2','-preset','fast','-crf','24','-pix_fmt','yuv420p','-movflags','+faststart',path.join(out,kind+'-regression.mp4')],{stdio:['pipe','ignore','inherit']});
            const done=once(ff,'exit'); let shots=0; const phases=new Set();
            try {
                for(let i=0;i<clip.frames;i++){
                    const state=await page.evaluate(({kind,clip})=>{
                        const d=window.__arenaDebug,w=d.world;
                        const u=kind==='line'?w.battalions[clip.id]:w.companies[clip.id];
                        const v=kind==='line'?w.battalions[clip.other]:u;
                        const x=(u.x+v.x)/2, y=(u.y+v.y)/2;
                        d.panTo((x-w.layout.width/2)*.05,(y-w.layout.height/2)*.05);
                        d.zoomTo(kind==='line'?110:88);
                        let shots=0;
                        for(let k=0;k<3;k++){
                            d.stepFrames(1);
                            for(const e of w.events){
                                if(e.type!=='fire')continue;
                                const c=w.companies[w.units[e.unitId].company];
                                if(kind==='line'?(c.battalion===u.id || c.battalion===v.id):c.id===u.id)shots++;
                            }
                        }
                        return {shots,phase:u.chargePhase};
                    },{kind,clip});
                    shots+=state.shots;
                    if(state.phase)phases.add(state.phase);
                    const image=await page.screenshot({type:'jpeg',quality:75,timeout:30000});
                    if(!ff.stdin.write(image))await once(ff.stdin,'drain');
                }
            } finally {ff.stdin.end();}
            assert.equal((await done)[0],0);
            console.log(JSON.stringify({kind,seed,scale:2400,...clip,shots,phases:[...phases],seconds:clip.frames/10}));
            if(kind!=='cavalry')assert.ok(shots>0);
            else assert.ok(phases.has('rally') && (phases.has('charge')||phases.has('impact')||phases.has('gallop')));
        }
        assert.deepEqual(errors,[]);
        console.log(JSON.stringify({errors}));
    }finally{await browser?.close();await server.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
