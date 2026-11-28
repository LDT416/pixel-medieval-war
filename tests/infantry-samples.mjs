// G1/G2/G3: company-ticks every 30 ticks after deployment and strictly before victory.
// Denominator: all live non-routed line/guard companies outside skirmish formation.
// G2 requires reciprocal battalion targets and both emitting a musket fire event within 180 ticks.
// G3 requires >90 consecutive idle ticks per company. Reset on a shot or an ineligible tick.
// G4: all live allied company pairs <1000px; overlap >10% of smaller slot-envelope area.
// G5: unique living soldiers with at least one living ally <7px / all living soldiers.
// G6: trace all ordered battalion release cues. Verify the actual prepared batch saw present then aim.
// G13: unique successor records across all companies and their individual delays.
export class Samples {
    constructor(w,api) {
        this.w=w;this.api=api;this.last=[];this.idle=[];this.near=[];this.volleys=[];this.local=[];this.phases=[];this.promotionKeys=new Set();
        this.counts={eligible:0,square:0,mutual:0,idle:0,pairs:0,overlap:0,live:0,crowded:0,batches:0,ordered:0};
        this.promotions=[];
    }
    step() {
        const w=this.w,k=this.counts,shots=new Set();
        for(const e of w.events) if(e.type==='fire' && e.shotDist!==undefined) {
            if(e.battalion!==undefined) this.last[e.battalion]=w.tick;
            shots.add(w.units[e.unitId].company);
        }
        for(const b of w.battalions) {
            const p=b.pendingDrill;
            if(p && b.drillPhase==='present') this.phases[b.id]={p,aim:false};
            if(p && b.drillPhase==='aim' && this.phases[b.id]?.p===p) this.phases[b.id].aim=true;
        }
        const accounted=new Set();
        for(const e of w.events) if(e.type==='order' && e.order==='fire') {
            k.batches++;
            const standalone=e.company!==undefined;
            const trace=standalone?this.local[e.company]:this.phases[e.battalion];
            if(trace?.aim && trace.p.releaseAt===w.tick) k.ordered++;
            if(standalone) {accounted.add(e.company);this.local[e.company]=undefined;}
            else {
                for(const g of trace?.p.groups??[])accounted.add(g.company);
                this.phases[e.battalion]=undefined;
            }
        }
        for(const c of w.companies) {
            if(c.kind!=='line_infantry' && c.kind!=='guard_grenadier')continue;
            const p=c.localDrill;
            if(p && this.local[c.id]?.p!==p)this.local[c.id]={p,aim:false};
            if(p && w.tick===p.aimAt && p.shooters.some(id=>['aim','kneelAim'].includes(w.units[id].drillPose))) this.local[c.id].aim=true;
            const delta=c.volleys-(this.volleys[c.id]??0);
            if(delta>0 && c.fireMode!=='free' && !accounted.has(c.id))k.batches+=delta;
            this.volleys[c.id]=c.volleys;
            // Evaluate the entire predicate every tick. A cached enemy is only a candidate and is revalidated.
            const b=w.battalions[c.battalion];
            let available=c.alive>0 && c.status!=='rout' && c.status!=='gone' && c.formation!=='skirmish' &&
                c.ammo>0 && b?.fireAtWill!==false && !shots.has(c.id) && !c.members.some(u=>u.duel) &&
                c.members.some(u=>u.hp>0 && u.ammo>0 && u.loadedAt<=w.tick);
            if(available) {
                const visible=t=>t && t.alive>0 && t.faction!==c.faction && (t.x-c.x)**2+(t.y-c.y)**2<=1e6 && w.sight.canSee(w,c,t);
                if(!visible(this.near[c.id])) this.near[c.id]=w.companies.find(visible);
                available=!!this.near[c.id];
            }
            this.idle[c.id]=available?(this.idle[c.id]??0)+1:0;
            if(c.lastPromotion && !this.promotionKeys.has(c.lastPromotion.successor)) {
                this.promotionKeys.add(c.lastPromotion.successor); this.promotions.push(c.lastPromotion);
            }
        }
        if(w.tick%30) return;
        const live=w.companies.filter(c=>c.alive>0);
        for(const c of live) {
            if(c.status==='rout' || c.status==='gone' || c.formation==='skirmish' || !['line_infantry','guard_grenadier'].includes(c.kind)) continue;
            k.eligible++; if(c.formation==='square') k.square++;
            const b=w.battalions[c.battalion],t=b&&w.battalions[b.target];
            if(t && t.target===b.id && w.tick-(this.last[b.id]??-Infinity)<=180 && w.tick-(this.last[t.id]??-Infinity)<=180) k.mutual++;
            if(this.idle[c.id]>90) k.idle++;
        }
        const boxes=live.map(c=>this.api.footprint(c));
        for(let i=0;i<live.length;i++) for(let j=0;j<i;j++) {
            const a=live[i],b=live[j];
            if(a.faction!==b.faction || (a.x-b.x)**2+(a.y-b.y)**2>=1e6) continue;
            k.pairs++;
            if(this.api.overlapArea(boxes[i],boxes[j])>.4*Math.min(boxes[i].width*boxes[i].depth,boxes[j].width*boxes[j].depth)) k.overlap++;
        }
        const bins=[new Map(),new Map()], marked=new Set();
        for(const u of w.units) if(u.hp>0) {
            k.live++;
            const grid=bins[u.faction],x=Math.floor(u.x/7),y=Math.floor(u.y/7);
            for(let i=-1;i<=1;i++) for(let j=-1;j<=1;j++) {
                const bucket=grid.get((x+i)*65536+y+j);
                if(bucket) for(const v of bucket) if((v.x-u.x)**2+(v.y-u.y)**2<49) {marked.add(u.id);marked.add(v.id);}
            }
            const key=x*65536+y;
            if(!grid.has(key)) grid.set(key,[]);
            grid.get(key).push(u);
        }
        k.crowded+=marked.size;
    }
    finish() {
        const w=this.w;
        return {counts:this.counts,promotions:this.promotions,charges:w.assaultOrders.length,
            close:w.assaultOrders.filter(a=>a.dist<=400).length,musket:w.ballistics.stats.musket};
    }
}
