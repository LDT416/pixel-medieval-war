export async function capture(name) {
    const d=window.__arenaDebug;
    d.setScale(2400);d.replay(101);d.startBattle();d.setSpeed(0);
    if(document.getElementById('auto')?.getAttribute('aria-pressed')==='true')document.getElementById('auto').click();
    const w=d.world;
    const fixture=await import('/tests/scenarios/infantry-fixture.mjs');
    const api={...await import('/src/sim/battalion.ts'),...await import('/src/sim/strategy.ts'),...await import('/src/sim/combat.ts')};
    const s=fixture.arrange(w,api,name),src=document.querySelector('#battlefield');
    const stream=src.captureStream(20),chunks=[];
    const mimeType='video/webm;codecs=vp8';
    const rec=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:3000000});
    rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
    const done=new Promise(r=>rec.onstop=r);
    let shotCount=0,peak=0,frame=0;
    const changes=[];let last='';
    function focus(){
        const unit=name==='S12'?s.c:s.b;
        d.panTo((unit.x-w.layout.width/2)*.05,(unit.y-w.layout.height/2)*.05);d.zoomTo(110);
    }
    focus();await new Promise(r=>setTimeout(r,1300));
    const render=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const total={S9:1350,S11:930,S12:930}[name],frames=330;
    // Advance consecutive simulation ticks, then let the game renderer present each frame.
    const original=w.step.bind(w);
    w.step=()=>{fixture.driveFixture(w,s,api);original();
        for(const e of w.events)if(e.type==='fire' && e.shotDist!==undefined && e.battalion===s.b.id)shotCount++;
        const n=s.b.companies.flatMap(id=>w.companies[id].members).filter(u=>u.duel && s.visitors.includes(u.duel.target)).length;
        peak=Math.max(peak,n);
        const phase=s.b.drillPhase??'march';
        const val=phase+'/'+!!s.b.wheeling+'/'+n;
        if(val!==last)changes.push({seconds:(performance.now()-clock)/1000,tick:w.tick,phase,wheel:!!s.b.wheeling,duels:n,shots:shotCount});last=val;
    };
    const clock=performance.now();
    rec.start(1000);
    try{
        for(frame=0;frame<frames;frame++) {
            const begin=performance.now();
            d.stepFrames(s.start+Math.round(total*(frame+1)/frames)-w.tick);focus();
            await render();
            await new Promise(r=>setTimeout(r,Math.max(0,100-(performance.now()-begin))));
        }
    }finally{rec.stop();w.step=original;}
    await done;stream.getTracks().forEach(t=>t.stop());
    const blob=new Blob(chunks,{type:mimeType});
    const bytes=await new Promise(r=>{const f=new FileReader;f.onload=()=>r(f.result.split(',')[1]);f.readAsDataURL(blob);});
    return {bytes,seed:101,scale:w.scale,start:s.start,end:w.tick,shots:shotCount,peak,changes,camera:d.getState().camera};
}