// Fixed T18 fixtures shared by the node scenarios and the in-game recording. All 2400 entities remain in the world.
export function arrange(w,api,name) {
    w.tick=w.deployEnd; w.weather='clear'; w.reinforcement=null;
    Object.assign(w.layout,{woods:[],farms:[],farm:null,ridges:[],ridgeOwner:-1});
    w.crowd.reset(w.layout);
    w.director.update=()=>{}; w.noAssault=[true,true];
    for(const c of w.companies) {
        c.x=c.homeX=c.gx=(c.faction?13500:600)+(c.id%5)*130;
        c.y=c.homeY=c.gy=350+Math.floor(c.id/5)*245;
        c.order='hold'; api.formUp(c);
    }
    function place(b,x,y,hx,hy,order='hold') {
        Object.assign(b,{x,y,homeX:x,homeY:y,gx:x,gy:y,hx,hy,order,skirmishers:[],
            stoppedAt:-1,aligned:false,closing:false});
        for(const id of b.companies) {
            Object.assign(w.companies[id],{formation:'line',order,forced:-1,formUntil:0,refuseAngle:0});
            api.formUp(w.companies[id]);
        }
        api.alignBattalionCompanies(w,b,true);
        for(const id of b.companies) api.formUp(w.companies[id]);
    }
    for(const b of w.battalions) place(b,(b.faction?13000:500)+(b.id%4)*480,900+1000*Math.floor(b.id/4),b.faction?-1:1,0);
    const [b,a]=w.battalions.filter(b=>b.faction===0 && b.kind==='line_infantry');
    const enemy=w.battalions.find(b=>b.faction===1 && b.kind==='line_infantry');
    if(name==='S9') {place(b,6500,4000,1,0,'advance');place(enemy,9500,4000,-1,0,'advance');}
    else if(name==='S11') {
        place(b,7100,4000,1,0);place(a,7100,4600,1,0);place(enemy,7750,4600,-1,0,'advance');
        for(const id of enemy.companies){const c=w.companies[id];c.formation='column';api.formUp(c);}
    } else if(name==='S13'){
        place(b,7400,4000,1,0);place(a,6750,4000,1,0);a.homeX=b.x;a.homeY=b.y;
    } else {
        place(b,7100,4000,1,0);
        if(name!=='S14')place(enemy,7970,4000,-1,0);
    }
    const c=w.companies[b.companies[0]];
    const visitors=[];
    if(name==='S12') {
        const sk=w.companies.find(t=>t.faction===1 && (t.variant==='voltigeur'||t.variant==='rifles'));
        // A real three-person detachment needs its own slot origin. Reassign the other
        // members to a distant company before formUp so the normal crowd leash remains active.
        const host=w.companies.find(t=>t!==sk && t.faction===sk.faction && t.kind===sk.kind && t.id!==enemy.companies[0] && !enemy.companies.includes(t.id));
        for(const u of sk.members.splice(3)){u.company=host.id;host.members.push(u);}
        for(const company of [host,sk]) {
            company.peak=company.alive=company.members.length;
            company.ammo=company.members.reduce((n,u)=>n+u.ammo,0);
            api.formUp(company);
        }
        sk.battalion=enemy.id;sk.battalionSlot=-1;sk.order='hold';sk.formation='skirmish';
        const rear=c.members.toSorted((p,q)=>q.slot-p.slot)[2];
        sk.x=sk.homeX=sk.gx=rear.x-125;sk.y=sk.homeY=sk.gy=rear.y;
        sk.hx=-1;sk.hy=0;api.formUp(sk);
        for(const u of sk.members.slice(0,3)) visitors.push(u.id);
    }
    const horse=w.companies.find(t=>t.faction===1 && t.kind==='cuirassier');
    w.hash.rebuild(w.units);w.sight.scan(w);
    return {name,b,a,c,enemy,visitors,horse,start:w.tick};
}

export function driveFixture(w,s,api) {
    const age=w.tick-s.start;
    if(s.name==='S10' && age===100) {
        const officer=w.units[s.c.officerId];
        s.prior=officer.id; s.died=w.tick;
        api.damage(w,officer,officer.hp,0,0,false,null);
    }
    if(s.name==='S12' && age===80) {
        const rear=s.c.members.filter(u=>u.hp>0).sort((p,q)=>q.slot-p.slot)[2];
        const sk=w.companies[w.units[s.visitors[0]].company];
        sk.homeX=rear.x-40;sk.homeY=rear.y;
    }
    if(s.name==='S12' && age===240) {
        const sk=w.companies[w.units[s.visitors[0]].company];sk.homeX=sk.x-380;
    }
    if(s.name==='S14') {
        const h=s.horse;
        h.x=s.b.x+(age<90?500:380); h.y=s.b.y;
        h.vx=age<90?0:-60;h.vy=age<90?35:0;h.chargePhase=age<90?'walk':'trot';
    }
}
