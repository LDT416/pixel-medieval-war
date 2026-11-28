// Run npm run build, then node tests/t20-browser.cjs film|gpu|integrated [1|4].
// Set PLAYWRIGHT_MODULE and optionally CHROMIUM_PATH. Local dist files are served
// through Playwright routing. At 1920x1080 DPR=1, warm up 3s then sample every
// RAF delta for >=30s per seed and zoom at the chosen speed (default 4x).
// FPS = 1000 / median interval, 1% low = 1000 /
// mean of slowest ceil(1% of intervals). Longest frame = max interval.
const fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const mode=process.argv[2]||'film',dir='docs/shots/T20',root=path.resolve('dist');
const speed=Number(process.argv[3]||4);
if(![1,4].includes(speed))throw Error('Benchmark speed must be 1 or 4');
async function main(){
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,
        args:['--no-proxy-server','--enable-gpu','--enable-unsafe-swiftshader',
            mode==='integrated'?'--force_low_power_gpu':'--force_high_performance_gpu']});
    try{
        const page=await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1});
        const errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,500));});
        await page.route('http://game.test/**',async route=>{
            const name=decodeURIComponent(new URL(route.request().url()).pathname).slice(1)||'index.html';
            const file=path.resolve(root,name);
            if(!file.startsWith(root+path.sep))return route.abort();
            try{await route.fulfill({path:file});}catch{await route.fulfill({status:404,body:''});}
        });
        await page.goto('http://game.test/?seed=7919');
        try{await page.waitForFunction(()=>!!window.__arenaDebug,{},{timeout:90000});}
        catch(e){throw Error((await page.locator('#notice').textContent())+' '+errors.join(' | ')+' '+e.message);}
        const info=await page.evaluate(()=>{
            const gl=document.querySelector('#battlefield').getContext('webgl2'),ext=gl.getExtension('WEBGL_debug_renderer_info');
            return {gpu:ext&&gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
                scales:[...document.querySelectorAll('[data-scale]')].map(e=>Number(e.dataset.scale)),
                speeds:[...document.querySelectorAll('[data-speed]')].map(e=>Number(e.dataset.speed)),
                initial:__arenaDebug.getState()};
        });
        Object.assign(info,{browser:browser.version(),cpu:require('node:os').cpus()[0].model,node:process.version,affinity:process.env.T20_AFFINITY});
        info.speed=speed;
        const file=dir+'/browser-'+mode+(speed===1?'-1x':'')+'.jsonl';
        await fs.writeFile(file,JSON.stringify(info)+'\n');
        console.log(info.gpu,browser.version());
        if(mode==='smoke'){
            const assert=require('node:assert/strict');
            const startup=info.initial;
            assert.equal(startup.simulation,'worker');assert.equal(startup.scale,4800);
            await page.click('[data-scale="8000"]');
            await page.waitForFunction(()=>__arenaDebug.world.scale===8000);
            await page.click('[data-side="-1"]');
            await page.waitForFunction(()=>__arenaDebug.world.tick>=8);
            const worker=await page.evaluate(async()=>{
                const d=__arenaDebug;
                d.setSpeed(0);
                const previous=d.world.tick;
                await Promise.all([d.replay(19),d.replay(25)]);
                let unavailable=false;
                try{await d.issue({kind:'halt'});}catch(e){unavailable=e.message.includes('w.issue');}
                return {previous,resetTick:d.world.tick,seed:d.world.seed,unavailable};
            });
            assert.equal(worker.seed,25);assert.equal(worker.resetTick,0);assert.ok(worker.unavailable);
            await page.goto('http://game.test/?sim=main&map=village&seed=42');
            await page.waitForFunction(()=>!!window.__arenaDebug);
            const debug=await page.evaluate(()=>{
                const d=__arenaDebug;d.stepFrames(2);
                return {simulation:d.getState().simulation,tick:d.world.tick,farms:d.world.layout.farms.length};
            });
            assert.equal(debug.simulation,'main');assert.equal(debug.tick,2);assert.ok(debug.farms>0);
            const mobile=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
            await mobile.route('http://game.test/**',async route=>{
                const file=path.resolve(root,decodeURIComponent(new URL(route.request().url()).pathname).slice(1)||'index.html');
                if(!file.startsWith(root+path.sep))return route.abort();
                await route.fulfill({path:file});
            });
            await mobile.goto('http://game.test/?seed=17');
            await mobile.waitForFunction(()=>!!window.__arenaDebug);
            const mobileScale=await mobile.evaluate(()=>__arenaDebug.world.scale);
            assert.equal(mobileScale,2400);
            await fs.appendFile(file,JSON.stringify({worker,debug,mobileScale,errors})+'\n');
            assert.deepEqual(errors,[]);return;
        }
        if(mode==='capacity'){
            // Isolate the sprite batch from strategic LOD with one full-map camera.
            // Count actual WebGL triangles submitted for soldier quads, excluding AO.
            const {build}=require('esbuild');
            const {outputFiles}=await build({stdin:{contents:`
                import * as T from 'three';
                import {Standees} from './src/client/renderer3d/spriteAtlas';
                import {setLayout} from './src/sim/maps';
                export async function prepare(){
                    const scene=new T.Scene(),camera=new T.OrthographicCamera(-480,480,260,-260,.1,2000);
                    camera.position.set(0,800,1);camera.lookAt(0,0,0);
                    const renderer=new T.WebGLRenderer();renderer.setSize(480,260);
                    const batch=new Standees(scene);await batch.ready;
                    return w=>{
                        setLayout(w.layout);batch.draw(w.units,w.companies,w.tick,1);batch.ao.visible=false;
                        renderer.render(scene,camera);
                        return {tick:w.tick,alive:w.alive[0]+w.alive[1],drawn:renderer.info.render.triangles/2,
                            instances:batch.mesh.count,capacity:batch.mesh.instanceMatrix.count};
                    };
                }`,resolveDir:process.cwd()},bundle:true,format:'iife',globalName:'CapacityCheck',write:false});
            await page.addScriptTag({content:outputFiles[0].text});
            await page.evaluate(async()=>{window.drawCapacity=await CapacityCheck.prepare();await __arenaDebug.setScale(8000);});
            for(let i=1;i<=24;i++){
                const row=await page.evaluate(async seed=>{await __arenaDebug.replay(seed);
                    return {seed,...drawCapacity(__arenaDebug.world)};},i*7919);
                await fs.appendFile(file,JSON.stringify(row)+'\n');
                if(row.drawn!==row.alive||row.instances!==8000)throw Error('Sprite batch lost units');
            }
            if(errors.length)throw Error(errors.join('\n'));return;
        }
        const scale=mode==='integrated'?4800:8000;
        async function begin(seed,zoom){
            await page.evaluate(async ({scale,seed,zoom,speed})=>{
                const d=window.__arenaDebug;
                if(d.world.scale!==scale)await d.setScale(scale);
                await d.replay(seed);d.startBattle();d.setSpeed(speed);
                if(document.getElementById('auto').getAttribute('aria-pressed')==='true')document.getElementById('auto').click();
                const c=d.world.companies.find(c=>c.faction===0 && c.line===0);
                d.panTo((c.x-d.world.layout.width/2)*.05,(c.y-d.world.layout.height/2)*.05);
                d.zoomTo(zoom);
            },{scale,seed,zoom,speed});
        }
        for(let i=1;i<=(mode==='film'?1:24);i++){
            if(mode==='film'){
                await begin(i*7919,110);
                const result=await page.evaluate(async ()=>{
                    const d=window.__arenaDebug,source=document.querySelector('#battlefield');
                    const c=d.world.companies.find(c=>c.faction===0&&c.line===0);
                    d.panTo(0,0);d.zoomTo(2400);await new Promise(r=>setTimeout(r,2800));
                    const overview=d.getState().camera.distance;
                    const canvas=document.createElement('canvas');canvas.width=1920;canvas.height=1080;
                    const ctx=canvas.getContext('2d'),stream=canvas.captureStream(30);
                    const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8',videoBitsPerSecond:3800000});
                    const chunks=[];recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
                    const done=new Promise(r=>recorder.onstop=r);
                    const start=performance.now(),firstTick=d.world.tick;
                    recorder.start();
                    await new Promise(resolve=>{
                        function draw(now){
                            const elapsed=now-start;
                            const t=Math.min(1,elapsed/34500),blend=t*t*(3-2*t);
                            d.zoomTo(overview*Math.pow(75/overview,blend));
                            d.panTo((c.x-d.world.layout.width/2)*.05*blend,(c.y-d.world.layout.height/2)*.05*blend);
                            ctx.drawImage(source,0,0,1920,1080);
                            ctx.fillStyle='#111c';ctx.fillRect(12,12,226,45);
                            ctx.fillStyle='white';ctx.font='25px monospace';ctx.fillText('FPS '+d.getState().fps+'  |  8000',22,43);
                            if(elapsed<38000)requestAnimationFrame(draw);else resolve();
                        }
                        requestAnimationFrame(draw);
                    });
                    recorder.stop();await done;stream.getTracks().forEach(track=>track.stop());
                    const url=await new Promise(r=>{const reader=new FileReader();reader.onload=()=>r(reader.result);reader.readAsDataURL(new Blob(chunks));});
                    return {firstTick,lastTick:d.world.tick,elapsedMs:performance.now()-start,video:url.split(',')[1],state:d.getState()};
                });
                await fs.writeFile(dir+'/8000-plain.webm',Buffer.from(result.video,'base64'));delete result.video;
                await fs.appendFile(file,JSON.stringify({result,errors})+'\n');break;
            }
            const measuredGPU=mode==='integrated'?/610M|AMD Radeon\(TM\) Graphics/i:/RTX 4080 Laptop/i;
            if(!measuredGPU.test(info.gpu||'')){console.log('Requested adapter unavailable');break;}
            for(const zoom of [110,330]){
                await begin(i*7919,zoom);await page.waitForTimeout(3000);
                const row=await page.evaluate(async ()=>{
                    const startTick=__arenaDebug.world.tick,intervals=[];
                    await new Promise(done=>{
                        let first,last;
                        function frame(t){if(first===undefined)first=t;else intervals.push(t-last);last=t;
                            if(t-first<30000)requestAnimationFrame(frame);else done();}
                        requestAnimationFrame(frame);
                    });
                    const sorted=[...intervals].sort((a,b)=>a-b),slow=sorted.slice(-Math.ceil(sorted.length*.01));
                    return {startTick,endTick:__arenaDebug.world.tick,intervals,medianFps:1000/sorted[Math.floor(sorted.length/2)],
                        lowFps:1000*slow.length/slow.reduce((a,b)=>a+b),longest:sorted.at(-1),state:__arenaDebug.getState()};
                });
                await fs.appendFile(file,JSON.stringify({seed:i*7919,zoom,...row,errors})+'\n');
            }
        }
        if(errors.length)throw Error(errors.join('\n'));
    }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
