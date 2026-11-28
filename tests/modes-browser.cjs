// Build first; set PLAYWRIGHT_MODULE if Playwright is installed outside this checkout.
// Uses real browser pointer/keyboard or CDP touch input. The simulator clock is read for assertions.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
async function record(page,destination){
 const pipe=spawn('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','image2pipe','-framerate','8','-vcodec','mjpeg','-i','pipe:0','-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2','-c:v','libx264','-preset','veryfast','-crf','24','-pix_fmt','yuv420p',destination],{stdio:['pipe','ignore','inherit']});
 const finished=once(pipe,'close');let stop=false;
 const capturing=(async()=>{let count=0;const start=Date.now();
    while(!stop){const frame=await page.screenshot({type:'jpeg',quality:72});
      const target=Math.max(1,Math.round((Date.now()-start)*8/1000));
      while(count<target){if(!pipe.stdin.write(frame))await once(pipe.stdin,'drain');count++;}
      await new Promise(r=>setTimeout(r,90));
    }
    pipe.stdin.end();const [code]=await finished;assert.equal(code,0);
 })();
 return async()=>{stop=true;await capturing;};
}
(async()=>{
 const out=path.resolve('docs/shots/T21'),{preview}=await import('vite');
 const server=await preview({preview:{host:'127.0.0.1',port:0}}),url=server.resolvedUrls.local[0];
 const browser=await chromium.launch({channel:'chrome',args:['--no-proxy-server','--enable-unsafe-swiftshader']});
 try{
 const jobs=[['sandbox',1100,720],['command',1200,780],['iphone-portrait',390,844],['iphone-landscape',844,390],['pixel-portrait',412,915],['pixel-landscape',915,412],['spectator',1100,720]];
 for(const [name,width,height] of jobs.filter(j=>!process.env.ENTRY_CASE||new RegExp(process.env.ENTRY_CASE).test(j[0]))){
   const mobile=/iphone|pixel/.test(name),mode=name==='spectator'?'spectator':name==='command'?'command':'sandbox';
   const ctx=await browser.newContext({viewport:{width,height},isMobile:mobile,hasTouch:mobile,deviceScaleFactor:1});
   const page=await ctx.newPage(),errors=[];page.setDefaultTimeout(30000);
   page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
   const press=async l=>{if(mobile){await l.tap();await page.waitForTimeout(120);}else await l.click();};
   let stopRecording;try{
   await page.goto(url+'?seed=7919');await page.waitForFunction(()=>!!window.__arenaDebug);
   stopRecording=await record(page,path.join(out,name+'.mp4'));const started=Date.now();
   if(mode==='spectator'){await press(page.locator('button[data-mode=spectator]'));await press(page.locator('[data-side="-1"]'));}
   else{
       await press(page.locator('button[data-mode='+mode+']'));
       if(mode==='sandbox'){
           await page.selectOption('#c0','player');await page.selectOption('#c1','none');
           const place=async(x,y)=>{const b=page.locator('#board');await b.scrollIntoViewIfNeeded();
               const r=await b.boundingBox();await (mobile?page.touchscreen.tap(r.x+r.width*x,r.y+r.height*y):page.mouse.click(r.x+r.width*x,r.y+r.height*y));};
           await page.selectOption('#kind','line_infantry');await place(.34,.42);await place(.34,.61);
           await page.selectOption('#side','1');await page.selectOption('#kind','cuirassier');await place(.66,.51);
           assert.equal(await page.locator('#board i').count(),3);
           await press(page.locator('#save'));await press(page.locator('#clear'));assert.equal(await page.locator('#board i').count(),0);
           await press(page.locator('#load'));assert.equal(await page.locator('#board i').count(),3);
       }
       await press(page.locator('#begin'));
   }
   await page.waitForFunction(()=>window.__arenaDebug.world.tick>=8);
   const initial=await page.evaluate(()=>{const w=window.__arenaDebug.world;return {tick:w.tick,deployEnd:w.deployEnd,mode:w.scenario.mode,controls:w.controller,units:w.units.length};});assert.equal(initial.mode,mode);
   await page.waitForTimeout(3500);
   if(mode!=='spectator'){
       // Land both armies before issuing orders. Only the march is fast-forwarded.
       await page.evaluate(()=>{const d=window.__arenaDebug;d.setSpeed(0);while(d.world.tick<d.world.deployEnd)d.world.step();});
       const cards=page.locator('.command-bar section button');await press(cards.first());
       if(!mobile && await cards.count()>1){await page.keyboard.down('Shift');await cards.nth(1).click();await page.keyboard.up('Shift');}
       const chooseEnemy=async()=>{
          const enemy=await page.evaluate(()=>{
              const d=window.__arenaDebug,w=d.world;
              const c=w.companies.find(c=>c.faction===1 && c.battalion<0 && c.line!==5)??w.companies.find(c=>c.faction===1);
              const group=c.battalion<0?[c]:w.companies.filter(m=>m.battalion===c.battalion);
              const n=group.reduce((s,m)=>s+m.alive,0),x=group.reduce((s,m)=>s+m.x*m.alive,0)/n,y=group.reduce((s,m)=>s+m.y*m.alive,0)/n;
              d.panTo((x-w.layout.width/2)*.05,(y-w.layout.height/2)*.05);d.zoomTo(190);
              return {x,y};
          });
          await page.waitForTimeout(1000);
          const spot=await page.evaluate(e=>{const p=window.__arenaDebug.project(e.x,e.y);return {x:(1+p.x)*innerWidth/2,y:(1-p.y)*innerHeight/2};},enemy);
          if(mobile)await page.touchscreen.tap(spot.x,spot.y);else await page.mouse.click(spot.x,spot.y,{button:'right'});
       };
       if(!mobile){await page.keyboard.press('Control+1');await page.keyboard.press('1');}
       const x=width*.46,y=height*.39,ex=width*.63;
       if(mobile){
         const client=await ctx.newCDPSession(page);
         const touch=(type,p)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:p});
         await touch('touchStart',[{x,y}]);await page.waitForTimeout(360);
         for(let i=1;i<=8;i++)await touch('touchMove',[{x:x+(ex-x)*i/8,y}]);
         await touch('touchEnd',[]);
       }else{
         await page.mouse.move(x,y);await page.mouse.down({button:'right'});await page.mouse.move(ex,y,{steps:10});await page.mouse.up({button:'right'});await page.keyboard.press('r');
       }
       await page.evaluate(()=>window.__arenaDebug.stepFrames(1));
       await press(page.locator('.command-bar [data-action=halt]'));await page.evaluate(()=>window.__arenaDebug.stepFrames(1));
       await chooseEnemy();await page.evaluate(()=>window.__arenaDebug.stepFrames(1));
       if(mobile)await press(page.locator('.command-bar [data-action=charge]'));else await page.keyboard.press('c');
       await page.evaluate(()=>window.__arenaDebug.stepFrames(1));
       const log=await page.evaluate(()=>window.__arenaDebug.world.commandLog.filter(c=>c.source==='player'));
       assert.ok(log.some(c=>c.kind==='move'&&c.width>0),name+' drag order');
       for(const kind of ['halt','attack','charge'])assert.ok(log.some(c=>c.kind===kind),name+' '+kind+' journal '+JSON.stringify(log.map(o=>o.kind)));
       await page.evaluate(()=>window.__arenaDebug.setSpeed(1));
   }
   await page.screenshot({path:path.join(out,name+'.png')});
   // Capture at least 30 seconds of visible gameplay and deployment UI.
   await page.waitForTimeout(Math.max(1000,33000-(Date.now()-started)));
   assert.deepEqual(errors,[]);console.log(JSON.stringify({name,...initial,errors}));
   }finally{
      if(stopRecording)await stopRecording();await ctx.close();
   }
 }
 }finally{await browser.close();await server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
