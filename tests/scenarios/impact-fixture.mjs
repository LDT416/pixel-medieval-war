/** Shared fixture for the Node scenarios and the recorded game renderer. */
export function impactFixture(w,api,scene){
    const square=scene==='S16', slow=scene==='S17', battery=scene==='battery';
    const horse=w.companies.find(c=>c.kind==='cuirassier' && c.line===3 && !c.faction);
    const foot=w.companies.find(c=>c.kind==='line_infantry' && c.faction && c.battalionSlot>=0);
    const guns=w.companies.find(c=>c.gunCount && !c.faction);
    const active=battery?[guns,foot]:[horse,foot];
    // S15–S17 prescribe the approach speed on an open field.
    w.layout.woods=[];w.reinforcement=null;w.weather='clear';w.tick=w.deployEnd+20;
    const x=8000, y=4200;
    for(const c of w.companies){
        if(active.includes(c))continue;
        c.x=500;c.y=500;c.status='gone';c.alive=0;
        for(const u of c.members){u.hp=0;u.diedAt=-99999;}
    }
    function place(c,cx,cy,hx,hy,shape){
        Object.assign(c,{x:cx,homeX:cx,gx:cx,y:cy,homeY:cy,gy:cy,hx,hy,formation:shape,formUntil:0,order:'hold',engaged:false,status:'steady'});
        api.formUp(c);
    }
    foot.ranks=3; place(foot,battery?x+600:x,y,square||battery?-1:0,square||battery?0:1,square?'square':'line');
    if(!battery)place(horse,x-(square?140:125),y,1,0,'diamond');
    if(battery)place(guns,x,y,1,0,'battery');
    horse.order='charge';horse.forced=foot.id;horse.chargePhase='charge';horse.cavSpeed=slow?100:235;
    const gun=guns.members.find(u=>u.crewIds);
    gun.aim=Math.atan2(foot.y-gun.y,foot.x-gun.x);gun.cooldown=35;
    let elapsed=0,maxAir=0,minPace=Infinity,reared=false,disorder=false,down=false,gotUp=false,shots=0,minimumSquareDistance=Infinity;
    let scheduledDuringDisorder=null;
    const hit=new Set(), poses=new Set(),returned=new Set();
    const advance=()=>{
        elapsed++;w.tick++;w.events.length=0;w.hash.rebuild(w.units);
        if(battery){
            if(gun.cooldown===0 && api.gunFire(w,gun,guns,foot))shots++;
            for(const u of guns.members)if(u.hp>0){
                u.px=u.x;u.py=u.y;api.advance(w,u);if(u.gunId===gun.id)poses.add(u.pose);
            }
            api.resolveRounds(w);
        }else{
            if(square && elapsed<=70){
                // Use the company controller for approach and diversion at the square.
                if(elapsed%6===1){
                    const plan=api.stepCavalryCompany(w,horse,foot,Math.hypot(horse.x-foot.x,horse.y-foot.y));
                    const dx=plan.gx-horse.x,dy=plan.gy-horse.y,len=Math.max(1,Math.hypot(dx,dy));
                    horse.vx=dx/len*plan.speed;horse.vy=dy/len*plan.speed;
                }
                horse.x+=horse.vx/30;horse.y+=horse.vy/30;
            }else if(!square && elapsed<=(slow?60:44))horse.x+=horse.cavSpeed/30;
            else {horse.order='rally';horse.x=Math.max(x-180,horse.x-2);horse.cavSpeed=70;}
            for(const c of [horse,foot])for(const u of c.members){
                u.px=u.x;u.py=u.y;if(u.hp>0)api.advance(w,u);
                if(c===horse){
                    reared ||= u.pose==='rear';minPace=Math.min(minPace,u.collisionPace??Infinity);
                    if(square){
                        const half=Math.ceil(foot.capacity/4)*6.5;
                        minimumSquareDistance=Math.min(minimumSquareDistance,Math.hypot(Math.max(0,Math.abs(u.x-x)-half),Math.max(0,Math.abs(u.y-y)-half)));
                    }
                }else{
                    if(u.downUntil!==undefined)hit.add(u.id);
                    maxAir=Math.max(maxAir,u.air??0);down ||= u.pose==='down';gotUp ||= u.pose==='getup';
                    if(hit.has(u.id) && u.downUntil===undefined && u.hp>0) {
                        const [l,d]=api.slotOffset(foot,u.slot);
                        if(Math.hypot(u.x-x+l*foot.hy+d*foot.hx-u.jx,u.y-y-l*foot.hx+d*foot.hy-u.jy)<26)returned.add(u.id);
                    }
                }
            }
            if(elapsed%6===0){
                const away=foot.members.filter(u=>{
                    const [l,d]=api.slotOffset(foot,u.slot);
                    return u.downUntil!==undefined || Math.hypot(u.x-x+l*foot.hy+d*foot.hx-u.jx,u.y-y-l*foot.hx+d*foot.hy-u.jy)>26;
                }).length;
                api.updateDisorder(foot,w.tick,away/foot.alive);disorder ||= !!foot.disordered;
                if(foot.disordered && scheduledDuringDisorder===null){
                    const ready=foot.members.filter(u=>u.hp>0 && !u.downUntil && u.ammo>0);
                    if(ready.length>1){
                        api.battalionFireWindow(w,foot,horse,ready,'first',-1,false);
                        scheduledDuringDisorder=ready.filter(u=>u.fireAt>w.tick).length;
                    }
                }
            }
        }
    };
    return {advance,x:battery?gun.x:x,y:battery?gun.y:y,report:()=>({scene,elapsed,knocks:hit.size,knockDeaths:[...hit].filter(id=>w.units[id].hp<=0).length,scheduledDuringDisorder,maxAir,down,gotUp,returned:returned.size,disorder,reared,minimumSquareDistance,minPace,shots,poses:[...poses]})};
}
