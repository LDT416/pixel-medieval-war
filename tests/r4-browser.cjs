const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const {preview}=await import('vite'),server=await preview({preview:{host:'127.0.0.1',port:0}});
 const browser=await chromium.launch({channel:'chrome',args:['--no-proxy-server','--enable-unsafe-swiftshader']});
 try{
 const page=await browser.newPage({viewport:{width:1920,height:1080}}),errors=[],shots=[];page.setDefaultTimeout(90000);
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 const read=()=>page.evaluate(()=>{const d=window.__arenaDebug,w=d.world;return {tick:w.tick,mode:w.scenario.mode,end:w.deployEnd,formation:w.companies.reduce((t,c)=>(t[c.formation]=(t[c.formation]||0)+1,t),{}),inside:w.units.filter(u=>u.x>=0&&u.x<=w.layout.width).length,units:w.units.length,speed:document.querySelector('[data-speed][aria-pressed="true"]')?.textContent,commander:w.controller};});
 const shot=async name=>{const state=await read();await page.screenshot({path:'docs/shots/R4/'+name+'.png',timeout:90000});shots.push({name,...state});console.log(name,JSON.stringify(state));};
 const spot=async(f,kind)=>page.evaluate(([f,kind])=>{const d=window.__arenaDebug,units=d.world.formations.filter(u=>u.faction===f&&!u.staff&&(!kind||u.kind===kind));
   for(const u of units){for(const b of u.footprints){const p=d.project(b.x,b.y,.12),x=(1+p.x)*innerWidth/2,y=(1-p.y)*innerHeight/2;if(x>45&&x<innerWidth-45&&y>110&&y<innerHeight-195)return {x,y,key:u.key};}}return null;},[f,kind]);
 await page.goto(server.resolvedUrls.local[0]+'?seed=7919');await page.waitForSelector('.mode-options');await shot('01-main-menu');
 await page.click('button[data-mode=command]');await page.selectOption('#scale','1200');await page.selectOption('#weather','clear');await page.click('#begin');
 // Let requestAnimationFrame run the actual 1x opening; freeze near the requested ticks for a consistent frame.
 async function at(tick){await page.evaluate(t=>new Promise(resolve=>{const d=window.__arenaDebug;const clock=()=>{if(d.world.tick>=t){d.setSpeed(0);resolve();}else requestAnimationFrame(clock);};requestAnimationFrame(clock);}),tick);}
 await at(60);await shot('02-left-road-entry-early');await page.keyboard.press('Space');await at(450);await shot('03-left-road-entry-unfold');
 let p=await spot(0,'line_infantry')??await spot(0);assert.ok(p);const before=await page.evaluate(()=>window.__arenaDebug.getState().camera);await page.mouse.click(p.x,p.y);
 await page.waitForSelector('.unit-detail:not([hidden])');assert.ok(await page.locator('.unit-card[aria-pressed=true]').count());const after=await page.evaluate(()=>window.__arenaDebug.getState().camera);assert.ok(Math.hypot(after.x-before.x,after.y-before.y)<2);
 await shot('04-click-select-and-bottom-dock');
 const cards=page.locator('.unit-card');await cards.nth(0).click();await page.keyboard.down('Shift');await cards.nth(1).click();await page.keyboard.up('Shift');assert.equal(await page.locator('.unit-card[aria-pressed=true]').count(),2);
 await page.mouse.move(580,550);await page.mouse.down({button:'right'});await page.mouse.move(1240,485,{steps:6});await shot('05-right-drag-ghost-formation');await page.mouse.up({button:'right'});
 await page.evaluate(()=>window.__arenaDebug.stepFrames(1));assert.ok(await page.evaluate(()=>window.__arenaDebug.commandLog().some(c=>c.kind==='move'&&c.width>0)));
 await page.locator('#hud nav.controls').getByText('模式',{exact:true}).click();await page.click('button[data-mode=sandbox]');await page.selectOption('#c0','player');await page.selectOption('#c1','none');await page.selectOption('#weather','clear');await page.click('#preset');await page.click('#save');await page.click('#clear');await page.click('#load');
 const board=await page.locator('#board').boundingBox();await page.mouse.move(board.x+board.width*.44,board.y+board.height*.55);await shot('07-sandbox-deploy');
 const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('1815-sandbox-layout-v1')).scenario);
 await page.click('#begin');await page.evaluate(()=>{const d=window.__arenaDebug;d.setSpeed(0);d.stepFrames(d.world.deployEnd-d.world.tick);d.focus(8000,4000,185);});await page.waitForTimeout(3000);
 p=await spot(0);assert.ok(p);await page.mouse.click(p.x,p.y);await page.waitForSelector('.unit-detail:not([hidden])');
 await page.mouse.click(920,590,{button:'right'});await page.evaluate(()=>window.__arenaDebug.stepFrames(1));await shot('08-sandbox-battle');
 await page.locator('.unit-card').first().click();await page.keyboard.press('Control+1');await page.keyboard.press('1');assert.equal(await page.locator('.unit-card sup').first().textContent(),'1');
 const enemy=await spot(1);assert.ok(enemy);await page.mouse.move(enemy.x,enemy.y);await page.mouse.click(enemy.x,enemy.y,{button:'right'});await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>r())));await shot('06-right-click-attack-and-group');
 await page.evaluate(()=>window.__arenaDebug.stepFrames(1));assert.ok(await page.evaluate(()=>window.__arenaDebug.commandLog().some(c=>c.kind==='attack'&&c.source==='player')));
 await page.click('#restart');assert.equal(await page.locator('#board i').count(),saved.placements.length);await page.click('#begin');assert.deepEqual(await page.evaluate(()=>window.__arenaDebug.world.scenario.placements),saved.placements);
 await page.locator('#hud nav.controls').getByText('模式',{exact:true}).click();await page.click('button[data-mode=command]');await page.selectOption('#side','1');await page.selectOption('#weather','clear');await page.click('#begin');
 await page.evaluate(()=>{const d=window.__arenaDebug;d.setSpeed(0);d.stepFrames(60);});await page.waitForTimeout(450);
 const orientation=await page.evaluate(()=>{const d=window.__arenaDebug,w=d.world,y=w.layout.height/2;return {edge:d.project(w.layout.width,y).x,inside:d.project(w.layout.width-500,y).x};});
 assert.ok(orientation.edge<orientation.inside,'coalition enters from screen left');
 await page.locator('#hud nav.controls').getByText('模式',{exact:true}).click();await page.click('button[data-mode=sandbox]');await page.selectOption('#c0','player');await page.selectOption('#c1','player');await page.click('#preset');await page.click('#begin');await page.locator('.side-switch').click();assert.equal(await page.locator('.unit-card').first().getAttribute('data-faction'),'1');
 await page.locator('#hud nav.controls').getByText('模式',{exact:true}).click();await page.click('button[data-mode=spectator]');await page.click('[data-side="-1"]');await page.locator('.side-switch').click();assert.equal(await page.locator('.unit-card').first().getAttribute('data-faction'),'1');
 assert.deepEqual(errors,[]);fs.writeFileSync('docs/tests/R4/browser.json',JSON.stringify({viewport:[1920,1080],shots,errors,resetVerified:true,coalitionOrientation:orientation,spectatorAndDualControlSwitch:true},null,2));
 }finally{await browser.close();await server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
