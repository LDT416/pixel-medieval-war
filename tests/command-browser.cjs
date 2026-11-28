// Build with npm run build, then run node tests/command-browser.cjs.
// Measure one 2400-unit browser battle from tick zero to its natural end.
// Fail on a JS exception, console error, invalid debug API result or timeout.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
(async()=>{
    const out=path.resolve('docs/shots/T16');
    await fs.mkdir(out,{recursive:true});
    const {preview}=await import('vite');
    const server=await preview({preview:{host:'127.0.0.1',port:4292,strictPort:true}});
    let browser;
    try{
        browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader','--no-proxy-server']});
        const page=await browser.newPage({viewport:{width:1280,height:800}});
        const errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
        await page.goto('http://127.0.0.1:4292/?seed=15838');
        await page.waitForFunction(()=>window.__arenaDebug?.world.scale===2400);
        const ok=await page.evaluate(()=>{
            const d=window.__arenaDebug;
            return d.setController(0,'ai') && !d.issue({}).ok && Array.isArray(d.commandLog());
        });
        assert.ok(ok);
        await page.locator('[data-side="-1"]').click();
        await page.evaluate(()=>window.__arenaDebug.setSpeed(0));
        let state;
        do {
            state=await page.evaluate(()=>{
                const d=window.__arenaDebug; d.stepFrames(240);
                return {tick:d.world.tick,winner:d.world.winner,ended:d.world.ended,commands:d.world.commandLog.length};
            });
        } while(!state.ended && state.tick<=36210);
        assert.ok(state.ended);
        assert.deepEqual(errors,[]);
        await page.screenshot({path:path.join(out,'victory-2400.png')});
        console.log(JSON.stringify({seed:15838,scale:2400,errors,...state}));
    } finally {await browser?.close();await server.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
