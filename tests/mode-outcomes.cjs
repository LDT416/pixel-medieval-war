// Build first. Run the normal mode launch, pause, sandbox reset and victory replay in Chrome.
// Fast-forward the deterministic clock in bounded batches after recording the visible opening.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const {preview}=await import('vite'),server=await preview({preview:{host:'127.0.0.1',port:0}});
 const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader','--no-proxy-server']});
 const rows=[];
 try{for(const mode of ['sandbox','command','spectator']){
    const page=await browser.newPage({viewport:{width:1100,height:720}}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    await page.goto(server.resolvedUrls.local[0]+'?seed=15838');await page.waitForFunction(()=>!!window.__arenaDebug);
    await page.evaluate(()=>window.__arenaDebug.setScale(1200));
    if(mode==='spectator'){await page.click('button[data-mode=spectator]');await page.locator('[data-side="-1"]').click();}
    else{
        await page.locator('button[data-mode='+mode+']').click();
        if(mode==='command')await page.selectOption('#scale','1200');
        if(mode==='sandbox'){
            await page.selectOption('#c1','none');const r=await page.locator('#board').boundingBox();
            await page.mouse.click(r.x+r.width*.46,r.y+r.height*.5);await page.selectOption('#side','1');
            await page.mouse.click(r.x+r.width*.54,r.y+r.height*.5);
        }
        await page.locator('#begin').click();
    }
    if(mode==='sandbox'){
        await page.locator('#restart').click();assert.equal(await page.locator('#board i').count(),2);
        await page.locator('#begin').click();
        await page.locator('#pause').click();const tick=await page.evaluate(()=>window.__arenaDebug.world.tick);await page.waitForTimeout(300);
        assert.equal(await page.evaluate(()=>window.__arenaDebug.world.tick),tick);await page.locator('#pause').click();
    }
    async function finish(){
        await page.evaluate(()=>window.__arenaDebug.setSpeed(0));let state;
        do{state=await page.evaluate(()=>{
            const w=window.__arenaDebug.world;for(let i=0;i<600&&!w.ended;i++)w.step();
            return {done:w.ended,tick:w.tick,winner:w.winner,hash:w.ended?w.stateHash():null,deaths:[...w.dead],log:w.commandLog.length};
        });}while(!state.done);
        await page.locator('#victory').waitFor({state:'visible'});return state;
    }
    const final=await finish();assert.ok(final.done);
    if(mode==='sandbox'){assert.ok(final.deaths[1]>0,'active side engages the stationary army');}
    const replay=page.locator('#victory button').filter({hasText:/重演|重播|重放/}).first();
    await replay.click();const repeated=await finish();assert.deepEqual(repeated,final);assert.deepEqual(errors,[]);
    rows.push({mode,...final,replay:true,errors});console.log(rows.at(-1));fs.writeFileSync('docs/tests/R4/terminal.json',JSON.stringify(rows,null,2));await page.close();
 }}finally{await browser.close();await server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
