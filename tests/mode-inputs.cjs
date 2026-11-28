// Build first. Verify remaining desktop shortcuts and mobile camera gestures against a running 3D scene.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const {preview}=await import('vite'),server=await preview({preview:{host:'127.0.0.1',port:0}});
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader','--no-proxy-server']});
 const rows=[];
 try{for(const [width,height] of [[1200,780],[390,844],[844,390],[412,915],[915,412]]){
    const touch=width!==1200,page=await browser.newPage({viewport:{width,height},hasTouch:touch,isMobile:touch});
    await page.goto(server.resolvedUrls.local[0]+'?seed=7919');await page.waitForFunction(()=>!!window.__arenaDebug);
    await page.locator('button[data-mode=sandbox]').click();await page.selectOption('#c0','player');await page.locator('#board').scrollIntoViewIfNeeded();
    const r=await page.locator('#board').boundingBox();
    for(const y of [.45,.54])await page.mouse.click(r.x+.40*r.width,r.y+y*r.height);
    await page.selectOption('#side','1');await page.mouse.click(r.x+.6*r.width,r.y+.5*r.height);await page.locator('#begin').click();
    await page.evaluate(()=>{const d=window.__arenaDebug;d.setSpeed(0);while(d.world.tick<d.world.deployEnd)d.world.step();});
    const cards=page.locator('.command-bar section button'),chosen=page.locator('.command-bar section [aria-pressed=true]');
    const snapshot=()=>page.evaluate(()=>{const d=window.__arenaDebug;return {cam:d.getState().camera,p:d.project(5900,4200)};});
    const step=()=>page.evaluate(()=>window.__arenaDebug.stepFrames(6));
    if(!touch){
        // Put both formations inside the same unobstructed viewport, then select on the canvas.
        await page.evaluate(()=>{const d=window.__arenaDebug;d.panTo(-80,0);d.zoomTo(325);});await page.waitForTimeout(900);
        const positions=await page.evaluate(()=>window.__arenaDebug.world.formations.filter(u=>u.faction===0).map(u=>{
            const p=window.__arenaDebug.project(u.x,u.y,.12);return {x:(1+p.x)*innerWidth/2,y:(1-p.y)*innerHeight/2};
        }));
        const [a,b]=positions;
        await page.mouse.click(a.x,a.y);await page.waitForFunction(()=>document.querySelector('.unit-card[aria-pressed=true]'));assert.equal(await chosen.count(),1);
        await page.mouse.dblclick(a.x,a.y);assert.equal(await chosen.count(),2);
        await page.mouse.move(Math.min(a.x,b.x)-15,Math.min(a.y,b.y)-15);await page.mouse.down();
        await page.mouse.move(Math.max(a.x,b.x)+15,Math.max(a.y,b.y)+15,{steps:12});await page.mouse.up();assert.equal(await chosen.count(),2);
        await page.mouse.click(width*.48,height*.48,{button:'right'});await step();
        await page.mouse.dblclick(width*.47,height*.47,{button:'right'});await step();
        const moves=await page.evaluate(()=>window.__arenaDebug.commandLog().filter(c=>c.kind==='move'&&c.source==='player'));
        assert.ok(moves.length>=4 && moves.some(c=>c.run));
        await page.locator('#hud nav.controls').getByText('模式',{exact:true}).click();
        await page.locator('dialog').getByText('设置',{exact:true}).click();await page.locator('#edge').check();await page.locator('#close').click();
        const edgeBefore=await snapshot();await page.mouse.move(2,height*.47);await page.waitForTimeout(500);await page.mouse.move(width*.45,height*.47);
        assert.ok(Math.abs((await snapshot()).cam.x-edgeBefore.cam.x)>5);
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
        rows.push({platform:'desktop',selection:true,mapClick:true,doubleClickType:true,box:true,groundMove:true,doubleRightRun:true,edgePan:true,groups:true,formations:4,fire:true,withdraw:true,pan:true,turn:true,zoom:true,pause:true});
    }else{
        const cdp=await page.context().newCDPSession(page),send=(type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points});
        const before=await snapshot();await send('touchStart',[{x:width*.4,y:height*.45}]);await send('touchMove',[{x:width*.48,y:height*.48}]);await send('touchEnd',[]);await page.waitForTimeout(350);const pan=await snapshot();
        assert.ok(Math.hypot(before.cam.x-pan.cam.x,before.cam.y-pan.cam.y)>1);
        await send('touchStart',[{id:1,x:width*.35,y:height*.45},{id:2,x:width*.65,y:height*.45}]);
        await send('touchMove',[{id:1,x:width*.25,y:height*.42},{id:2,x:width*.75,y:height*.48}]);await send('touchEnd',[]);await page.waitForTimeout(350);
        const pinch=await snapshot();assert.ok(pinch.cam.desired<pan.cam.desired);
        await cards.first().tap();const buttons=page.locator(' .command-bar nav button:visible');for(const b of await buttons.all()){const box=await b.boundingBox();assert.ok(box.width>=44&&box.height>=44);}
        await page.evaluate(()=>window.__arenaDebug.focus(8000,1800,120));await page.waitForFunction(()=>Math.abs(window.__arenaDebug.getState().camera.y-1800)<3);assert.ok(await page.evaluate(([x,y])=>document.elementFromPoint(x,y)?.id==='battlefield',[width*.35,height*.42]));
        await send('touchStart',[{x:width*.35,y:height*.42}]);await page.waitForTimeout(400);await send('touchMove',[{x:width*.65,y:height*.42}]);await send('touchEnd',[]);await step();
        assert.ok(await page.evaluate(()=>window.__arenaDebug.commandLog().some(o=>o.source==='player'&&o.kind==='move'&&o.width>0)),'long press drag');
        rows.push({platform:'touch',width,height,pan:true,pinch:true,longPressOrder:true,actionButtons44:true});
    }
    await page.close();fs.writeFileSync('docs/tests/R4/inputs.json',JSON.stringify(rows,null,2));console.log(rows.at(-1));
 }}finally{await browser.close();await server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
