// Build first. Verify remaining desktop shortcuts and mobile camera gestures against a running 3D scene.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const {preview}=await import('vite'),server=await preview({preview:{host:'127.0.0.1',port:0}});
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader','--no-proxy-server']});
 const rows=[];
 try{for(const touch of [false,true]){
    const width=touch?412:1200,height=touch?915:780,page=await browser.newPage({viewport:{width,height},hasTouch:touch,isMobile:touch});
    await page.goto(server.resolvedUrls.local[0]+'?seed=7919');await page.waitForFunction(()=>!!window.__arenaDebug);
    await page.locator('.mode-links').getByText('沙盒',{exact:true}).click();await page.selectOption('#c0','player');
    const r=await page.locator('#board').boundingBox();
    for(const y of [.45,.54])await page.mouse.click(r.x+.40*r.width,r.y+y*r.height);
    await page.selectOption('#side','1');await page.mouse.click(r.x+.6*r.width,r.y+.5*r.height);await page.locator('#begin').click();
    await page.evaluate(()=>{const d=window.__arenaDebug;d.setSpeed(0);while(d.world.tick<d.world.deployEnd)d.world.step();});
    const cards=page.locator('.command-bar section button'),chosen=page.locator('.command-bar section [aria-pressed=true]');
    const snapshot=()=>page.evaluate(()=>{const d=window.__arenaDebug;return {cam:d.getState().camera,p:d.project(5900,4200)};});
    const step=()=>page.evaluate(()=>window.__arenaDebug.stepFrames(6));
    if(!touch){
        await cards.first().click();await cards.nth(1).click({modifiers:['Shift']});assert.equal(await chosen.count(),2);
        await cards.nth(1).click({modifiers:['Control']});assert.equal(await chosen.count(),1);
        await page.keyboard.press('Control+a');assert.equal(await chosen.count(),2);await page.keyboard.press('Control+2');await page.keyboard.press('Tab');assert.equal(await chosen.count(),1);await page.keyboard.press('2');assert.equal(await chosen.count(),2);
        for(const key of ['Alt+1','Alt+2','Alt+3','Alt+4','f','Backspace']){await page.keyboard.press(key);await step();}
        const log=await page.evaluate(()=>window.__arenaDebug.commandLog().filter(c=>c.source==='player'));
        assert.deepEqual([...new Set(log.filter(c=>c.kind==='formation').map(c=>c.formation))],['line','column','square','skirmish']);
        assert.ok(log.some(c=>c.kind==='fireMode'));assert.ok(log.some(c=>c.kind==='retreat'));
        await cards.first().dblclick();await page.waitForTimeout(800);
        const before=await snapshot();await page.keyboard.down('d');await page.waitForTimeout(500);await page.keyboard.up('d');
        const pan=await snapshot();assert.ok(Math.abs(before.cam.x-pan.cam.x)>10);
        await page.keyboard.down('q');await page.waitForTimeout(360);await page.keyboard.up('q');const turn=await snapshot();assert.ok(Math.abs(turn.p.x-pan.p.x)>.01);
        await page.mouse.move(width/2,height/2);await page.mouse.wheel(0,350);await page.waitForTimeout(350);assert.ok((await snapshot()).cam.desired>turn.cam.desired);
        const tick=await page.evaluate(()=>window.__arenaDebug.world.tick);await page.keyboard.press('Space');await page.waitForFunction(t=>window.__arenaDebug.world.tick>t,tick);await page.keyboard.press('Space');
        rows.push({platform:'desktop',selection:true,groups:true,formations:4,fire:true,withdraw:true,pan:true,turn:true,zoom:true,pause:true});
    }else{
        const cdp=await page.context().newCDPSession(page),send=(type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points});
        const before=await snapshot();await send('touchStart',[{x:160,y:450}]);await send('touchMove',[{x:190,y:460}]);await send('touchEnd',[]);await page.waitForTimeout(350);const pan=await snapshot();
        assert.ok(Math.hypot(before.cam.x-pan.cam.x,before.cam.y-pan.cam.y)>1);
        await send('touchStart',[{id:1,x:140,y:400},{id:2,x:250,y:400}]);
        await send('touchMove',[{id:1,x:100,y:375},{id:2,x:290,y:425}]);await send('touchEnd',[]);await page.waitForTimeout(350);
        const pinch=await snapshot();assert.ok(pinch.cam.desired<pan.cam.desired);
        await cards.first().tap();const buttons=page.locator('.command-bar nav button');for(const b of await buttons.all()){const box=await b.boundingBox();assert.ok(box.width>=44&&box.height>=44);}
        rows.push({platform:'touch',pan:true,pinch:true,actionButtons44:true});
    }
    await page.close();fs.writeFileSync('docs/shots/T21/inputs.json',JSON.stringify(rows,null,2));console.log(rows.at(-1));
 }}finally{await browser.close();await server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
