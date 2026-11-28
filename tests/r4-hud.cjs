const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const fs=require('node:fs'),assert=require('node:assert/strict');
(async()=>{
    const {preview}=await import('vite'),server=await preview({preview:{host:'127.0.0.1',port:0}});
    const browser=await chromium.launch({channel:'chrome',args:['--no-proxy-server','--enable-unsafe-swiftshader']});
    try{
        const page=await browser.newPage({viewport:{width:1920,height:1080}});
        await page.goto(server.resolvedUrls.local[0]+'?seed=7919');
        await page.click('button[data-mode=command]');await page.selectOption('#scale','1200');await page.click('#begin');
        await page.locator('.unit-card').first().click();await page.keyboard.press('Space');
        const result=await page.evaluate(()=>{
            const screen=innerWidth*innerHeight;
            const selectors='#hud>*,.command-bar,.unit-detail,.command-bar small,.ledger';
            const rects=Array.from(document.querySelectorAll(selectors)).filter(el=>{
                const css=getComputedStyle(el);return !el.hidden&&css.display!=='none'&&css.visibility!=='hidden'&&Number(css.opacity)>0&&el.id!=='labels';
            }).map(el=>el.getBoundingClientRect()).filter(r=>r.width>0&&r.height>0);
            const edges=[...new Set([0,innerWidth,...rects.flatMap(r=>[r.left,r.right]).filter(x=>x>0&&x<innerWidth)])].sort((a,b)=>a-b);
            let occupied=0;
            for(let i=1;i<edges.length;i++){
                const mid=(edges[i]+edges[i-1])/2,intervals=rects.filter(r=>r.left<=mid&&r.right>=mid).map(r=>[Math.max(0,r.top),Math.min(innerHeight,r.bottom)]).sort((a,b)=>a[0]-b[0]);
                let end=0,height=0;for(const [a,b] of intervals){height+=Math.max(0,b-Math.max(a,end));end=Math.max(end,b);}
                occupied+=height*(edges[i]-edges[i-1]);
            }
            const header=document.querySelector('.strength').getBoundingClientRect();
            return {width:innerWidth,height:innerHeight,availablePercent:100*(1-occupied/screen),headerHeight:header.height,headerPercent:100*header.height/innerHeight};
        });
        fs.writeFileSync('docs/tests/R4/hud-area.json',JSON.stringify(result,null,2));console.log(result);
        assert.ok(result.availablePercent>=82);assert.ok(result.headerPercent<=6);
    }finally{await browser.close();await server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
