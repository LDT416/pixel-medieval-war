import {artillery as isArtillery} from './units/abilities';
import type {Soldier,Company} from './arenaTypes';
import type {SimWorld} from './world';
import {clampToPlayable,isImpassable,type Layout} from './maps';
import {treesFor} from './sceneryLayout';

const CELL=40,MAX_PUSH=1.5;
// Extra columns hold arriving formations outside both map edges.
const ENTRY_COLUMNS=16;
// Every new arrival searches the same spiral. Keep the exact offsets used by the original search.
const anchorX=new Float64Array(500),anchorY=new Float64Array(500);
for(let i=0;i<anchorX.length;i++){
    const radius=3*Math.sqrt(i),angle=i*2.399963;
    anchorX[i]=Math.cos(angle)*radius;anchorY[i]=Math.sin(angle)*radius;
}
/** Sim pixels. Boxes use the same yaw as their rendered X axis (cos yaw, -sin yaw). */
export type VisualObstacle={x:number;y:number;halfX:number;halfY:number;round:boolean;yaw?:number};
type Obstacle=VisualObstacle & {cos?:number;sin?:number;visual?:boolean};
const HORSE_GAP=.75;
const EVICTION_GAP=28;
function isGrandFort(o:Obstacle){return o.visual && o.round && o.halfX>=200;}
function personalGap(u:Soldier,v:Soldier){return u.kind==='cuirassier' && v.kind==='cuirassier'?HORSE_GAP:0;}
const detourAngles=Array.from({length:24},(_,i)=>{
    const angle=i*Math.PI/12;
    return {cos:Math.cos(angle),sin:Math.sin(angle)};
});
import {footprints as shapes} from './units/unitTypes';
function extent(u:Soldier,c:Company,nx:number,ny:number){
    const {a,b}=u.body;
    if(a===b)return a;
    const dot=nx*c.hx+ny*c.hy;
    return a*b/Math.sqrt(a*a+(b*b-a*a)*Math.min(1,dot*dot));
}
function weight(u:Soldier,c:Company){return isArtillery(u)&&!c.limbered?0:1/u.body.mass;}
export class Crowd {
    private scenery:Obstacle[][]=[];
    private nearby:Soldier[]=[];
    private blockers:Soldier[]=[];
    private bodyVersion=new Int32Array(0);private solvedAt=new Int32Array(0);private witnessMask=new Uint8Array(0);
    private rejected=0;
    private nearX=0;private nearY=0;private nearPad=0;
    private bins:Soldier[][]=[];
    private occupied:number[]=[];
    private diagnostics:Soldier[][]=[];
    private columns=1;
    private layout!:Layout;
    private slide=new Int8Array(0);
    private detours:{side:number;tick:number;dx:number;dy:number}[]=[];
    private lastX=new Float64Array(0);private lastY=new Float64Array(0);
    // A stationary solver result remains valid until a body in its neighbourhood changes.
    private changed:Float64Array=new Float64Array();
    private clock=0;
    private fixedAt=new Float64Array(0);private fixedGoalX=new Float64Array(0);private fixedGoalY=new Float64Array(0);
    private fixedLimit=new Float64Array(0);private bodyHeadingX=new Float64Array(0);private bodyHeadingY=new Float64Array(0);
    private occupiedByUnit=new Uint8Array(0);
    private restCheckedAt=new Float64Array(0);
    private ensureUnits(n:number){
        if(n<=this.lastX.length)return;
        const cap=Math.max(n+128,this.lastX.length*2);
        const growF64=(a:Float64Array,fill=0)=>{const b=new Float64Array(cap);if(fill)b.fill(fill);b.set(a);return b;};
        const growI32=(a:Int32Array)=>{const b=new Int32Array(cap);b.set(a);return b;};
        const growU8=(a:Uint8Array)=>{const b=new Uint8Array(cap);b.set(a);return b;};
        const growI8=(a:Int8Array)=>{const b=new Int8Array(cap);b.set(a);return b;};
        this.lastX=growF64(this.lastX);this.lastY=growF64(this.lastY);
        this.fixedAt=growF64(this.fixedAt,-1);this.fixedGoalX=growF64(this.fixedGoalX,NaN);this.fixedGoalY=growF64(this.fixedGoalY,NaN);
        this.fixedLimit=growF64(this.fixedLimit,-1);this.bodyHeadingX=growF64(this.bodyHeadingX,NaN);this.bodyHeadingY=growF64(this.bodyHeadingY,NaN);
        this.restCheckedAt=growF64(this.restCheckedAt,-1);
        this.bodyVersion=growI32(this.bodyVersion);this.solvedAt=growI32(this.solvedAt);
        this.witnessMask=growU8(this.witnessMask);this.occupiedByUnit=growU8(this.occupiedByUnit);
        this.slide=growI8(this.slide);
        if(this.blockers.length<cap*6)this.blockers.length=cap*6;
    }
    private nearWall:Uint8Array=new Uint8Array();
    private bigNear:Int16Array=new Int16Array();
    private hasImpassable=false;
    private hasLandmarksOrWalls=false;
    private hasVisual=false;
    private visual:readonly VisualObstacle[]=[];
    private normalX=0;private normalY=0;
    setVisualObstacles(obs:readonly VisualObstacle[]){
        this.reset(this.layout,obs);
    }
    reset(l:Layout,visual:readonly VisualObstacle[]=l===this.layout?this.visual:[]){
        this.visual=visual;
        this.layout=l;this.columns=Math.ceil(l.width/CELL)+2+2*ENTRY_COLUMNS;
        this.changed=new Float64Array(this.columns*(Math.ceil(l.height/CELL)+2));
        this.nearWall=new Uint8Array(this.changed.length);
        this.bigNear=new Int16Array(this.changed.length);
        this.clock=0;
        this.hasImpassable=false;this.hasLandmarksOrWalls=false;
        this.hasVisual=visual.length>0;
        this.fixedAt=new Float64Array(0);this.fixedGoalX=new Float64Array(0);this.fixedGoalY=new Float64Array(0);this.fixedLimit=new Float64Array(0);this.blockers=[];
        this.bodyVersion=new Int32Array(0);this.solvedAt=new Int32Array(0);this.witnessMask=new Uint8Array(0);
        this.bodyHeadingX=new Float64Array(0);this.bodyHeadingY=new Float64Array(0);this.occupiedByUnit=new Uint8Array(0);this.restCheckedAt=new Float64Array(0);
        this.slide=new Int8Array(0);this.bins=new Array(this.changed.length);this.diagnostics=new Array(this.changed.length);
        this.detours=[];
        this.occupied=[];this.lastX=new Float64Array(0);this.lastY=new Float64Array(0);this.scenery=new Array(this.changed.length);this.nearby.length=0;
        const maxCells=this.changed.length;
        const add=(o:Obstacle)=>{
            const cos=Math.abs(o.cos??1),sin=Math.abs(o.sin??0);
            const pad=isGrandFort(o)?EVICTION_GAP:14;
            const rx=cos*o.halfX+sin*o.halfY+pad,ry=sin*o.halfX+cos*o.halfY+pad;
            for(let j=Math.max(0,Math.floor((o.y-ry)/CELL));j<=Math.min(maxCells/this.columns-1,Math.floor((o.y+ry)/CELL));j++)
                for(let i=Math.max(-ENTRY_COLUMNS,Math.floor((o.x-rx)/CELL));i<=Math.min(this.columns-ENTRY_COLUMNS-1,Math.floor((o.x+rx)/CELL));i++){
                    const key=j*this.columns+i+ENTRY_COLUMNS;
                    if(key<0||key>=maxCells)continue;
                    const list=this.scenery[key];
                    if(list)list.push(o);else this.scenery[key]=[o];
                    for(let dj=-1;dj<=1;dj++)for(let di=-1;di<=1;di++){
                        const nk=key+dj*this.columns+di;
                        if(nk>=0&&nk<maxCells)this.nearWall[nk]=1;
                    }
                }
        };
        for(const t of treesFor(l))add({x:t.x,y:t.y,halfX:6.8*t.size,halfY:6.8*t.size,round:true});
        for(const f of l.farms){
            if(l.landmarks.length&&l.landmarks.some(lm=>lm.blocking&&Math.hypot(lm.x-f.x,lm.y-f.y)<Math.max(120,(lm.radius??68)+32)))continue;
            const s=f.w/9.5,dir=l.ridgeOwner===0?-1:1;
            const rect=(x:number,y:number,w:number,h:number)=>add({x:f.x+x*dir*s,y:f.y+y*dir*s,halfX:w*s/2,halfY:h*s/2,round:false});
            rect(2.85,.95,2.45,2.6);rect(-.1,-2.35,3.05,1.65);
            for(const y of [-3.4,3.4])rect(0,y,9.35,.25);
            rect(4.62,0,.24,6.9);
            for(const y of [-2.18,2.18])rect(-4.62,y,.25,2.55);
        }
        if(l.landmarks.length){
            for(const lm of l.landmarks){
                if(!lm.blocking)continue;
                this.hasLandmarksOrWalls=true;
                const r=lm.radius??68;
                add({x:lm.x,y:lm.y,halfX:r,halfY:r,round:true});
            }
        }
        if(l.walls.length){
            this.hasLandmarksOrWalls=true;
            for(const wall of l.walls){
                const len=Math.hypot(wall.x2-wall.x1,wall.y2-wall.y1);
                const halfT=(wall.thickness??14)*.5;
                const step=Math.max(20,halfT*2);
                const count=Math.max(1,Math.ceil(len/step));
                for(let i=0;i<count;i++){
                    const t=(i+.5)/count;
                    add({x:wall.x1+(wall.x2-wall.x1)*t,y:wall.y1+(wall.y2-wall.y1)*t,halfX:halfT,halfY:halfT,round:true});
                }
            }
        }
        for(const o of visual)add({...o,visual:true,cos:Math.cos(o.yaw??0),sin:Math.sin(o.yaw??0)});
        if(visual.length)this.hasLandmarksOrWalls=true;
        if(l.zones.length){
            const maxRow=Math.ceil(l.height/CELL)+1;
            for(const z of l.zones){
                if(!z.impassable||!z.points.length)continue;
                this.hasImpassable=true;
                let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
                if(z.bbox){({minX,minY,maxX,maxY}=z.bbox);}
                else for(const p of z.points){
                    if(p.x<minX)minX=p.x;if(p.y<minY)minY=p.y;
                    if(p.x>maxX)maxX=p.x;if(p.y>maxY)maxY=p.y;
                }
                const r0=Math.max(0,Math.floor((minY-80)/CELL));
                const r1=Math.min(maxRow,Math.floor((maxY+80)/CELL));
                const c0=Math.max(-ENTRY_COLUMNS,Math.floor((minX-80)/CELL));
                const c1=Math.min(this.columns-ENTRY_COLUMNS-1,Math.floor((maxX+80)/CELL));
                for(let row=r0;row<=r1;row++){
                    const base=row*this.columns+ENTRY_COLUMNS;
                    for(let col=c0;col<=c1;col++){
                        const idx=base+col;
                        if(idx>=0&&idx<maxCells)this.nearWall[idx]=1;
                    }
                }
            }
        }
    }
    private key(x:number,y:number){return Math.floor(y/CELL)*this.columns+Math.floor(x/CELL)+ENTRY_COLUMNS;}
    evictPoint(x:number,y:number,faction:Company['faction']){
        let nx=0,ny=0,moved=false;
        for(;;){
            const nearby=this.scenery[this.key(x,y)];
            let hit:Obstacle|undefined;
            if(nearby)for(const o of nearby){
                if(!o.visual)continue;
                const dx=x-o.x,dy=y-o.y,cs=o.cos!,sn=o.sin!;
                const inside=o.round ? dx*dx+dy*dy<o.halfX*o.halfX :
                    Math.abs(dx*cs-dy*sn)<o.halfX && Math.abs(dx*sn+dy*cs)<o.halfY;
                if(!inside)continue;
                hit=o;
                if(isGrandFort(o))break;
            }
            if(!hit)return moved?{x,y}:undefined;
            const dx=x-hit.x,dy=y-hit.y;
            if(!moved){
                const d=Math.hypot(dx,dy);
                nx=d?dx/d:faction?1:-1;ny=d?dy/d:0;
            }
            // Keep the original ray through overlapping bastions and walls. Each step
            // exits a convex footprint permanently, so two projections cannot oscillate.
            let exit:number;
            if(hit.round){
                const along=dx*nx+dy*ny,across=dx*ny-dy*nx;
                exit=Math.sqrt(Math.max(0,hit.halfX*hit.halfX-across*across))-along;
            }else{
                const cs=hit.cos!,sn=hit.sin!,vx=nx*cs-ny*sn,vy=nx*sn+ny*cs;
                const tx=vx?(Math.sign(vx)*hit.halfX-(dx*cs-dy*sn))/vx:Infinity;
                const ty=vy?(Math.sign(vy)*hit.halfY-(dx*sn+dy*cs))/vy:Infinity;
                exit=Math.min(tx,ty);
            }
            x+=nx*(exit+EVICTION_GAP);y+=ny*(exit+EVICTION_GAP);moved=true;
        }
    }
    private invalidate(key:number){
        const version=++this.clock, cols=this.columns, cells=this.changed;
        for(let start=key-cols-1;start<=key+cols-1;start+=cols){
            cells[start]=version;cells[start+1]=version;cells[start+2]=version;
        }
    }
    private penetration(u:Soldier,c:Company,o:Obstacle){
        let dx=u.x-o.x,dy=u.y-o.y;
        const cs=o.cos??1,sn=o.sin??0;
        if(o.yaw){const localX=dx*cs-dy*sn;dy=dx*sn+dy*cs;dx=localX;}
        let nx=dx,ny=dy,surfaceDistance:number;
        if(!o.round){
            nx=dx-Math.max(-o.halfX,Math.min(o.halfX,dx));ny=dy-Math.max(-o.halfY,Math.min(o.halfY,dy));
            if(nx===0&&ny===0){
                const edgeX=o.halfX-Math.abs(dx),edgeY=o.halfY-Math.abs(dy);
                if(edgeX<edgeY){nx=Math.sign(dx)||1;surfaceDistance=-edgeX;}
                else{ny=Math.sign(dy)||1;surfaceDistance=-edgeY;}
            }else{
                surfaceDistance=Math.hypot(nx,ny);nx/=surfaceDistance;ny/=surfaceDistance;
            }
        }else{
            const d=Math.hypot(nx,ny);
            if(!d){nx=1;ny=0;}else{nx/=d;ny/=d;}
            surfaceDistance=d-o.halfX;
        }
        if(o.yaw){const worldX=nx*cs+ny*sn;ny=ny*cs-nx*sn;nx=worldX;}
        this.normalX=nx;this.normalY=ny;
        const body=extent(u,c,nx,ny);
        return (isGrandFort(o)?Math.max(EVICTION_GAP,body):body)-surfaceDistance;
    }
    private visualClear(u:Soldier,c:Company){
        const walls=this.scenery[this.key(u.x,u.y)];
        if(walls)for(const o of walls)if(o.visual && this.penetration(u,c,o)>1e-7)return false;
        return true;
    }
    private detour(u:Soldier,c:Company,x:number,y:number,tick:number){
        const dx=u.x-x,dy=u.y-y;
        if(!dx && !dy)return;
        let track=this.detours[u.id];
        const following=track && tick-track.tick<=1;
        const clear=this.visualClear(u,c);
        if(clear){
            if(!following)return;
            // Leave the wall once there is room ahead. One clear stride at an
            // inside corner is insufficient and would send the marcher straight back.
            u.x=x+dx*6;u.y=y+dy*6;
            const clearAhead=this.visualClear(u,c);
            u.x=x+dx;u.y=y+dy;
            if(clearAhead){track.tick=-Infinity;return;}
        }
        let bx=dx,by=dy;
        const stride=Math.hypot(dx,dy);
        if(!following){
            const cross=dx*this.normalY-dy*this.normalX;
            const side=Math.abs(cross)>1e-6?Math.sign(cross):(u.id%2?1:-1);
            track=this.detours[u.id]={side,tick,dx:0,dy:0};
        }else{
            // Sweep from the side of the previous stride facing the obstacle.
            // This follows the outside boundary even where two colliders meet.
            bx=track.side*track.dy*stride;by=-track.side*track.dx*stride;
        }
        track.tick=tick;
        for(const angle of detourAngles){
            const sin=angle.sin*track.side;
            u.x=x+bx*angle.cos-by*sin;u.y=y+bx*sin+by*angle.cos;
            if(this.visualClear(u,c)){
                track.dx=(u.x-x)/stride;track.dy=(u.y-y)/stride;
                return;
            }
        }
        u.x=x;u.y=y;
    }
    private resolveScenery(u:Soldier,c:Company){
        const walls=this.scenery[this.key(u.x,u.y)];
        if(!walls)return false;
        let moved=false;
        for(const o of walls){
            const overlap=this.penetration(u,c,o);
            if(overlap>0){
                const nx=this.normalX,ny=this.normalY;
                u.x+=nx*overlap;u.y+=ny*overlap;moved=true;
            }
        }
        return moved;
    }
    private walls(u:Soldier,c:Company){
        const moved=this.resolveScenery(u,c);
        if(this.hasLandmarksOrWalls&&moved)this.resolveScenery(u,c);
        if(this.hasImpassable&&isImpassable(u.x,u.y,this.layout)){
            const safe=clampToPlayable(u.x,u.y,this.layout,24);
            u.x=safe.x;u.y=safe.y;
            if(this.hasLandmarksOrWalls)this.resolveScenery(u,c);
        }
    }
    private fill(w:SimWorld){
        for(const k of this.occupied)this.diagnostics[k].length=0;
        this.occupied.length=0;
        for(const u of w.units)if(u.hp>0){
            const k=this.key(u.x,u.y);let bin=this.diagnostics[k];
            if(!bin){bin=[];this.diagnostics[k]=bin;}
            if(!bin.length)this.occupied.push(k);
            bin.push(u);
        }
    }
    private pairs(visit:(a:Soldier,b:Soldier)=>void){
        for(const k of this.occupied){
            const us=this.diagnostics[k];
            for(let i=0;i<us.length;i++)for(let j=i+1;j<us.length;j++)visit(us[i],us[j]);
            for(const next of [k+1,k+this.columns-1,k+this.columns,k+this.columns+1]){
                const vs=this.diagnostics[next];
                if(vs?.length)for(const u of us)for(const v of vs)visit(u,v);
            }
        }
    }
    private markBig(key:number,delta:number){
        const cols=this.columns, cells=this.bigNear, max=cells.length;
        for(let start=key-cols-1;start<=key+cols-1;start+=cols){
            if(start>=0 && start+2<max){
                cells[start]+=delta;cells[start+1]+=delta;cells[start+2]+=delta;
            }
        }
    }
    private insert(u:Soldier){
        const k=this.key(u.x,u.y);let bin=this.bins[k];
        if(!bin){bin=[];this.bins[k]=bin;}
        bin.push(u);
        if(u.body.a>shapes.foot.a)this.markBig(k,1);
    }
    private removeFromBin(u:Soldier,k:number){
        const bin=this.bins[k];
        bin.splice(bin.indexOf(u),1);
        if(u.body.a>shapes.foot.a)this.markBig(k,-1);
    }
    // A blocked step tests several nearby slide positions while every other unit is frozen.
    // Gather the possible colliders once; a wall projection outside this box uses the full grid.
    private gather(u:Soldier,x:number,y:number,pad:number){
        const near=this.nearby;near.length=0;
        this.nearX=x;this.nearY=y;this.nearPad=pad;
        const ua=u.body.a, uCuir=u.kind==='cuirassier';
        const kTest=this.key(x,y);
        const footOnly=!uCuir && kTest>=0 && kTest<this.bigNear.length && this.bigNear[kTest]===0 && pad<CELL-ua-shapes.foot.a;
        const reach=ua+(footOnly?shapes.foot.a:shapes.gun.a)+pad;
        const left=Math.floor((x-reach)/CELL),right=Math.floor((x+reach)/CELL);
        const top=Math.floor((y-reach)/CELL),bottom=Math.floor((y+reach)/CELL);
        const lx=this.lastX,ly=this.lastY,bins=this.bins,colsN=this.columns;
        for(let row=top;row<=bottom;row++){
            const rowBase=row*colsN+ENTRY_COLUMNS;
            for(let col=left;col<=right;col++){
                const bin=bins[rowBase+col];if(!bin)continue;
                for(let i=0,len=bin.length;i<len;i++){
                    const v=bin[i];
                    if(v===u)continue;
                    const limit=ua+v.body.a+(uCuir&&v.kind==='cuirassier'?HORSE_GAP:0);
                    const dx=Math.max(0,Math.abs(lx[v.id]-x)-pad),dy=Math.max(0,Math.abs(ly[v.id]-y)-pad);
                    if(dx*dx+dy*dy<limit*limit)near.push(v);
                }
            }
        }
    }
    private localClearance(w:SimWorld,u:Soldier,x:number,y:number){
        if(Math.abs(x-this.nearX)>this.nearPad || Math.abs(y-this.nearY)>this.nearPad)
            return this.clearance(w,u,x,y);
        let best=1;
        const near=this.nearby, lx=this.lastX, ly=this.lastY, ua=u.body.a, uCircle=ua===u.body.b, uCuir=u.kind==='cuirassier';
        for(let i=0,len=near.length;i<len;i++){
            const v=near[i];
            const gap=uCuir && v.kind==='cuirassier'?HORSE_GAP:0;
            const dx=x-lx[v.id],dy=y-ly[v.id],limit=ua+v.body.a+gap,d2=dx*dx+dy*dy;
            if(d2>=limit*limit)continue;
            const d=Math.sqrt(d2);
            if(uCircle && v.body.a===v.body.b){const c=d-limit;if(c<best)best=c;continue;}
            const nx=d?dx/d:1,ny=d?dy/d:0;
            const c=d-extent(u,w.companies[u.company],nx,ny)-extent(v,w.companies[v.company],nx,ny)-gap;
            if(c<best)best=c;
        }
        return best;
    }
    // The previous blocker is just a candidate. Retest it at the current position and heading.
    private blocked(w:SimWorld,u:Soldier,x:number,y:number,attempt:number){
        const key=u.id*6+attempt,v=this.blockers[key];
        this.rejected|=1<<attempt;
        if(v && v.hp>0){
            const gap=u.kind==='cuirassier' && v.kind==='cuirassier'?HORSE_GAP:0;
            const dx=x-this.lastX[v.id],dy=y-this.lastY[v.id],d2=dx*dx+dy*dy,limit=u.body.a+v.body.a+gap;
            if(d2<limit*limit){
                if(u.body.a===u.body.b && v.body.a===v.body.b)return true;
                const d=Math.sqrt(d2);
                const nx=d?dx/d:1,ny=d?dy/d:0;
                if(d<extent(u,w.companies[u.company],nx,ny)+extent(v,w.companies[v.company],nx,ny)+gap)return true;
            }
        }
        if(this.clearance(w,u,x,y,true,key)<0)return true;
        this.rejected&=~(1<<attempt);
        return false;
    }
    private witnessesUnchanged(id:number){
        const time=this.solvedAt[id],mask=this.witnessMask[id];
        if(!mask || this.bodyVersion[id]>time)return false;
        for(let i=0;i<6;i++)if(mask & (1<<i)){
            const v=this.blockers[id*6+i];
            if(!v || !v.hp || this.bodyVersion[v.id]>time)return false;
        }
        return true;
    }
    private clearance(w:SimWorld,u:Soldier,x:number,y:number,blockedOnly=false,cacheKey=-1){
        const ua=u.body.a,uCircle=ua===u.body.b;
        const lx=this.lastX,ly=this.lastY,bins=this.bins,colsN=this.columns;
        const kTest=this.key(x,y);
        if(uCircle && kTest>=0 && kTest<this.bigNear.length && this.bigNear[kTest]===0){
            const footA=shapes.foot.a, limit=ua+footA, limit2=limit*limit;
            const row0=Math.floor((y-limit)/CELL),rows=Math.floor((y+limit)/CELL);
            const col0=Math.floor((x-limit)/CELL),cols=Math.floor((x+limit)/CELL);
            let clearance=1;
            for(let j=row0;j<=rows;j++){
                const rowBase=j*colsN+ENTRY_COLUMNS;
                for(let i=col0;i<=cols;i++){
                    const bin=bins[rowBase+i];if(!bin)continue;
                    for(let k=0,len=bin.length;k<len;k++){
                        const v=bin[k];
                        if(v===u)continue;
                        const dx=x-lx[v.id],dy=y-ly[v.id],d2=dx*dx+dy*dy;
                        if(d2>=limit2)continue;
                        if(blockedOnly){
                            if(cacheKey>=0)this.blockers[cacheKey]=v;
                            return -1;
                        }
                        const c=Math.sqrt(d2)-limit;
                        if(c<clearance)clearance=c;
                    }
                }
            }
            return clearance;
        }
        const radius=ua+shapes.gun.a;
        const uCuir=u.kind==='cuirassier';
        let clearance=1;
        const row0=Math.floor((y-radius)/CELL),rows=Math.floor((y+radius)/CELL);
        const col0=Math.floor((x-radius)/CELL),cols=Math.floor((x+radius)/CELL);
        for(let j=row0;j<=rows;j++){
            const rowBase=j*colsN+ENTRY_COLUMNS;
            for(let i=col0;i<=cols;i++){
                const bin=bins[rowBase+i];if(!bin)continue;
                for(let k=0,len=bin.length;k<len;k++){
                    const v=bin[k];
                    if(v===u)continue;
                    const gap=uCuir && v.kind==='cuirassier'?HORSE_GAP:0;
                    const dx=x-lx[v.id],dy=y-ly[v.id],limit=ua+v.body.a+gap,d2=dx*dx+dy*dy;
                    if(d2>=limit*limit)continue;
                    if(uCircle && v.body.a===v.body.b){
                        if(blockedOnly){
                            if(cacheKey>=0)this.blockers[cacheKey]=v;
                            return -1;
                        }
                        const c=Math.sqrt(d2)-limit;
                        if(c<clearance)clearance=c;
                    }else{
                        const d=Math.sqrt(d2);
                        const nx=d?dx/d:1,ny=d?dy/d:0;
                        const c=d-extent(u,w.companies[u.company],nx,ny)-extent(v,w.companies[v.company],nx,ny)-gap;
                        if(c<clearance)clearance=c;
                        if(blockedOnly && clearance<0){
                            if(cacheKey>=0)this.blockers[cacheKey]=v;
                            return -1;
                        }
                    }
                }
            }
        }
        return clearance;
    }
    // Rotating footprints can overlap without either center moving. Split the
    // correction by the pair's relative mobility, including fixed obstacles.
    private separate(w:SimWorld,u:Soldier,c:Company,nearWall:boolean){
        const x=u.x,y=u.y;
        this.gather(u,x,y,MAX_PUSH);
        let deepest=0,otherWeight=0,normalX=0,normalY=0;
        for(const v of this.nearby){
            const dx=x-this.lastX[v.id],dy=y-this.lastY[v.id],d=Math.hypot(dx,dy);
            const gap=personalGap(u,v);
            if(d>=u.body.a+v.body.a+gap)continue;
            const nx=d?dx/d:(u.id<v.id?-1:1),ny=d?dy/d:0,other=w.companies[v.company];
            const depth=extent(u,c,nx,ny)+extent(v,other,nx,ny)+gap-d;
            if(depth<=deepest)continue;
            deepest=depth;otherWeight=weight(v,other);normalX=nx;normalY=ny;
        }
        if(!deepest)return;
        const own=weight(u,c),step=Math.min(MAX_PUSH,deepest*own/(own+otherWeight));
        const kx=this.localClearance(w,u,x+.2,y)-this.localClearance(w,u,x-.2,y);
        const ky=this.localClearance(w,u,x,y+.2)-this.localClearance(w,u,x,y-.2);
        const length=Math.hypot(kx,ky);
        let best=-deepest,bx=x,by=y;
        // In a symmetric pocket the gradient can vanish. The two tangent
        // directions give the center a way out from between its neighbours.
        for(let i=0;i<4;i++){
            const dx=i===0&&length?kx/length:i<2?normalX:i===2?-normalY:normalY;
            const dy=i===0&&length?ky/length:i<2?normalY:i===2?normalX:-normalX;
            u.x=x+step*dx;u.y=y+step*dy;if(nearWall)this.walls(u,c);
            const clearance=this.localClearance(w,u,u.x,u.y);
            if(clearance>best){best=clearance;bx=u.x;by=u.y;if(i===0 || best>=0)break;}
        }
        u.x=bx;u.y=by;
    }
    private anchor(w:SimWorld,u:Soldier){
        const x=u.x,y=u.y,c=w.companies[u.company];
        let found=false;
        // 只在首次入场时为每个精灵分配空位，正常行进始终从上帧实位出发。
        for(let i=0;i<500;i++){
            u.x=x+anchorX[i];u.y=y+anchorY[i];
            // A spawn collision can only push an arriving sprite farther out if the
            // proposed free slot would cross the edge before its first marching tick.
            if(w.tick===0){
                if(x<0 && u.x>-u.body.a)u.x=x-Math.abs(anchorX[i]);
                if(x>w.layout.width && u.x<w.layout.width+u.body.a)u.x=x+Math.abs(anchorX[i]);
            }
            this.walls(u,c);
            if(this.clearance(w,u,u.x,u.y,true)>=0 && (!this.hasVisual || this.visualClear(u,c))){found=true;break;}
        }
        if(this.hasVisual && !found)this.findOpenGround(w,u,c,x,y);
        this.lastX[u.id]=u.x;this.lastY[u.id]=u.y;this.insert(u);
    }
    // Intersecting structures can project a spawn back into the previous wall.
    // Search successively wider rings for a free position on the same side of the entry edge.
    private findOpenGround(w:SimWorld,u:Soldier,c:Company,x:number,y:number){
        const spacing=Math.max(12,u.body.a*2);
        const left=x<0?-Infinity:x>this.layout.width?this.layout.width+u.body.a:2;
        const right=x<0?-u.body.a:x>this.layout.width?Infinity:this.layout.width-2;
        for(let r=spacing;r<=Math.hypot(this.layout.width,this.layout.height);r+=spacing){
            const count=Math.ceil(2*Math.PI*r/spacing);
            for(let i=0;i<count;i++){
                const a=i*2*Math.PI/count+u.id*2.399963;
                u.x=x+r*Math.cos(a);u.y=y+r*Math.sin(a);
                if(u.x<left||u.x>right||u.y<2||u.y>this.layout.height-2)continue;
                if(!this.visualClear(u,c))continue;
                this.walls(u,c);
                if(u.x>=left&&u.x<=right&&u.y>=2&&u.y<=this.layout.height-2&&this.visualClear(u,c)&&this.clearance(w,u,u.x,u.y,true)>=0)return;
            }
        }
        u.x=x;u.y=y;
    }
    step(w:SimWorld){
        // The grid stores accepted positions. Movement and deployment can write new goals
        // to unit.x/y without invalidating neighbour queries made earlier in this tick.
        const units=w.units, uLen=units.length;
        let maxId=uLen;
        for(let idx=0;idx<uLen;idx++){const id=units[idx].id+1;if(id>maxId)maxId=id;}
        this.ensureUnits(maxId);
        for(let idx=0;idx<uLen;idx++){
            const u=units[idx];
            const uid=u.id;
            if(u.hp<=0){
                if(this.occupiedByUnit[uid]){
                    const key=this.key(this.lastX[uid],this.lastY[uid]);
                    this.removeFromBin(u,key);this.invalidate(key);
                    this.occupiedByUnit[uid]=0;
                }
                continue;
            }
            if(!this.occupiedByUnit[uid]){
                const safe=this.hasVisual && this.evictPoint(u.x,u.y,u.faction);
                if(safe){u.px=u.x=safe.x;u.py=u.y=safe.y;}
                const goalX=u.x,goalY=u.y;
                this.anchor(w,u);this.occupiedByUnit[uid]=1;
                this.invalidate(this.key(u.x,u.y));u.x=goalX;u.y=goalY;continue;
            }
            if(u.body.a!==u.body.b){
                const c=w.companies[u.company];
                if(this.bodyHeadingX[uid]!==c.hx || this.bodyHeadingY[uid]!==c.hy){
                    this.bodyHeadingX[uid]=c.hx;this.bodyHeadingY[uid]=c.hy;
                    this.invalidate(this.key(this.lastX[uid],this.lastY[uid]));
                    this.bodyVersion[uid]=this.clock;
                }
            }
        }
        const entry=w.tick<=w.deployEnd;
        const off=w.tick%uLen;
        for(let j=0;j<uLen;j++){
            const u=units[(j+off)%uLen];if(u.hp<=0)continue;
            const uid=u.id;
            const goalX=u.x,goalY=u.y,x=this.lastX[uid],y=this.lastY[uid];
            const k=this.key(x,y),c=w.companies[u.company],dx=goalX-x,dy=goalY-y;
            u.x=x;u.y=y;
            // 部署路径是动画的理想位置；排队时也只能按本地步态追赶。
            const parked=!entry && u.body===shapes.gun && !c.limbered && c.status!=='rout';
            const stamp=this.changed[k];
            // Turning an elongated neighbour can reach into a stationary walker's footprint.
            // Recheck after local geometry changes, even when the walker has reached its slot.
            const resting=!dx && !dy && u.body.a===u.body.b;
            if(parked || (resting && (this.restCheckedAt[uid]===stamp || this.clearance(w,u,x,y,true)>=0))){
                if(resting)this.restCheckedAt[uid]=stamp;
                if(u.moving)u.stride-=Math.sqrt(dx*dx+dy*dy);
                if(parked)u.moving=false;
                u.px=x;u.py=y;u.vx=0;u.vy=0;continue;
            }
            const maxStep=(entry?u.speed:c.sprintUntil>w.tick?235:Math.max(114,u.speed))*1.05/30;
            if(this.fixedGoalX[uid]===goalX && this.fixedGoalY[uid]===goalY &&
                this.fixedLimit[uid]===maxStep && (this.fixedAt[uid]===stamp ||
                (this.witnessesUnchanged(uid) && this.clearance(w,u,x,y,true)>=0))){
                if(u.moving)u.stride-=Math.sqrt(dx*dx+dy*dy);
                u.px=x;u.py=y;u.vx=0;u.vy=0;continue;
            }
            this.rejected=0;
            let clearRest=true;
            const oldSlide=this.slide[uid];
            const distance=Math.sqrt(dx*dx+dy*dy);
            const t=Math.min(1,maxStep/(distance||1));
            const nearWall=this.nearWall[k]!==0 || maxStep+MAX_PUSH>=CELL;
            u.x=x+dx*t;u.y=y+dy*t;
            if(nearWall){
                if(this.hasVisual)this.detour(u,c,x,y,w.tick);
                this.walls(u,c);
            }
            if(this.blocked(w,u,u.x,u.y,0)){
                const sx=u.x-x,sy=u.y-y;
                const rest=this.clearance(w,u,x,y);
                clearRest=rest>=0;
                if(rest<0)this.gather(u,x,y,maxStep+1);
                let bestX=x,bestY=y,best=rest;
                for(let attempt=0;attempt<3;attempt++){
                    u.x=x+(attempt===0?sx:attempt===1?0:sx*.5);
                    u.y=y+(attempt===0?0:attempt===1?sy:sy*.5);if(nearWall)this.walls(u,c);
                    const score=rest<0?this.localClearance(w,u,u.x,u.y):
                        this.blocked(w,u,u.x,u.y,attempt+1)?-1:1;
                    if(score>=0 || score>best){
                        bestX=u.x;bestY=u.y;best=score;
                        if(score>=0){if(bestX!==x || bestY!==y)clearRest=false;break;}
                    }
                }
                u.x=bestX;u.y=bestY;
                const cgx=c.gx-c.x,cgy=c.gy-c.y;
                const companySettled=(cgx*cgx+cgy*cgy)<16 && distance<5;
                if((u.x-x)*(u.x-x)+(u.y-y)*(u.y-y)<.0144 && distance>1 && !companySettled && weight(u,c)){
                    const sign=this.slide[uid]||(uid%2?1:-1);
                    for(let attempt=0;attempt<2;attempt++){
                        const side=attempt===0?sign:-sign;
                        u.x=x-sy*side*.85+sx*.15;u.y=y+sx*side*.85+sy*.15;
                        if(nearWall)this.walls(u,c);
                        if(!this.blocked(w,u,u.x,u.y,attempt+4)){this.slide[uid]=side;best=0;break;}
                        u.x=bestX;u.y=bestY;
                    }
                }
                if(best<0 && weight(u,c))this.separate(w,u,c,nearWall);
            }
            if(entry){
                // An obstacle correction and a stride share the same per-tick movement budget.
                const travel=Math.sqrt((u.x-x)**2+(u.y-y)**2);
                if(travel>maxStep){u.x=x+(u.x-x)*maxStep/travel;u.y=y+(u.y-y)*maxStep/travel;}
            }else u.x=Math.max(2,Math.min(this.layout.width-2,u.x));
            u.y=Math.max(2,Math.min(this.layout.height-2,u.y));
            if(this.hasVisual && nearWall && !this.visualClear(u,c)){
                u.x=x;u.y=y;
                if(!this.visualClear(u,c))this.findOpenGround(w,u,c,x,y);
            }
            if(this.key(u.x,u.y)!==k){this.removeFromBin(u,k);this.insert(u);}
            const moved=Math.sqrt((u.x-x)**2+(u.y-y)**2);
            if(moved){
                // Brief queues between accepted strides should show one walking cycle.
                if(moved>.5 && u.pose==='march')u.marchUntil=Math.max(u.marchUntil,w.tick+18);
                this.invalidate(k);
                const dest=this.key(u.x,u.y);if(dest!==k)this.invalidate(dest);
                this.bodyVersion[uid]=this.clock;
                this.fixedAt[uid]=-1;this.witnessMask[uid]=0;
            }else if(clearRest && !this.nearWall[k] && oldSlide===this.slide[uid] && maxStep*1.1+2*shapes.gun.a+1<CELL && u.body!==shapes.gun){
                this.fixedAt[uid]=stamp;
                this.fixedGoalX[uid]=goalX;this.fixedGoalY[uid]=goalY;this.fixedLimit[uid]=maxStep;
                this.solvedAt[uid]=this.clock;this.witnessMask[uid]=clearRest?this.rejected:0;
            }else{this.fixedAt[uid]=-1;this.witnessMask[uid]=0;}
            if(u.moving)u.stride+=moved-distance;
            u.px=x;u.py=y;u.vx=(u.x-x)*30;u.vy=(u.y-y)*30;
            this.lastX[uid]=u.x;this.lastY[uid]=u.y;
        }
    }
    overlaps(w:SimWorld,inspect?:(a:Soldier,b:Soldier)=>void){
        let count=0;this.fill(w);
        this.pairs((a,b)=>{
            const dx=a.x-b.x,dy=a.y-b.y,d=Math.hypot(dx,dy);
            if(d>=a.body.a+b.body.a)return;
            const nx=d?dx/d:1,ny=d?dy/d:0;
            const x=extent(a,w.companies[a.company],nx,ny),y=extent(b,w.companies[b.company],nx,ny);
            if(x+y-d>.30*Math.min(x,y)){count++;inspect?.(a,b);}
        });
        return count;
    }
}
