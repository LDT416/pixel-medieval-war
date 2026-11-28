import type { Formation, Faction } from './types';
export function slotOffset(slot:number,count:number,form:Formation,f:Faction,gap=16){
    const direction=f?-1:1;
    if(form==='square' && count>=8){
        const side=Math.floor(slot*4/count), first=Math.ceil(side*count/4), size=Math.ceil((side+1)*count/4)-first;
        const half=Math.ceil(count/4)*gap/2, tangent=((slot-first)/size*2-1)*half;
        return {x:[half,-tangent,-half,tangent][side]*direction,y:[tangent,half,-tangent,-half][side]};
    }
    const ranks=Math.min(count,form==='melee'?7:3), files=Math.ceil(count/ranks);
    const row=Math.floor(slot/files), file=slot%files, offset=(file-(files-1)/2)*gap;
    const bow=form==='crescent'?(1-Math.sqrt(Math.max(0,1-(file/Math.max(1,files-1)*2-1)**2)))*files*gap*.38:0;
    return {x:((ranks/2-.5-row)*gap+bow)*direction,y:offset};
}

import type {Company} from './arenaTypes';
import {formationSlot} from './strategy';
import type {SimWorld} from './world';
import {WIDTH,HEIGHT} from './maps';

interface Point2 {x:number;y:number}
export interface Footprint {x:number;y:number;hx:number;hy:number;depth:number;width:number}
const boundsCache=new WeakMap<Company,{key:string;front:number;back:number;left:number;right:number}>();

/** Slot envelope in the local frame. Include half a grid cell at the outside edges. */
export function footprint(c:Company,x=c.x,y=c.y):Footprint {
    const key=c.formation+'/'+c.files+'/'+c.capacity+'/'+c.margin;
    let bounds=boundsCache.get(c);
    if(bounds?.key!==key) {
        let left=Infinity,right=-Infinity,front=Infinity,back=-Infinity;
        for(let i=0;i<Math.max(1,c.capacity);i++) {
            if(c.margin>0 && c.formation!=='square' && (i%c.files<c.margin || i%c.files>=c.files-c.margin)) continue;
            const [side,depth]=formationSlot(c,i);
            left=Math.min(left,side);right=Math.max(right,side);front=Math.min(front,depth);back=Math.max(back,depth);
        }
        bounds={key,left:left-6.5,right:right+6.5,front:front-7,back:back+7};
        boundsCache.set(c,bounds);
    }
    const side=(bounds.left+bounds.right)/2,depth=(bounds.front+bounds.back)/2;
    return {x:x-depth*c.hx-side*c.hy,y:y-depth*c.hy+side*c.hx,hx:c.hx,hy:c.hy,
        depth:(bounds.back-bounds.front)/2,width:(bounds.right-bounds.left)/2};
}

export function intersects(a:Footprint,b:Footprint,clearance=0) {
    const x=b.x-a.x,y=b.y-a.y;
    const cos=Math.abs(a.hx*b.hx+a.hy*b.hy),sin=Math.abs(a.hx*b.hy-a.hy*b.hx);
    return Math.abs(x*a.hx+y*a.hy)<a.depth+b.depth*cos+b.width*sin+clearance &&
        Math.abs(y*a.hx-x*a.hy)<a.width+b.width*cos+b.depth*sin+clearance &&
        Math.abs(x*b.hx+y*b.hy)<b.depth+a.depth*cos+a.width*sin+clearance &&
        Math.abs(y*b.hx-x*b.hy)<b.width+a.width*cos+a.depth*sin+clearance;
}

/** Clip the four corners of A in B's coordinate frame; return the intersection in pixel². */
export function overlapArea(a:Footprint,b:Footprint) {
    if(!intersects(a,b)) return 0;
    let points:Point2[]=[];
    for(const [d,t] of [[-a.depth,-a.width],[a.depth,-a.width],[a.depth,a.width],[-a.depth,a.width]]) {
        const x=a.x-b.x+d*a.hx-t*a.hy,y=a.y-b.y+d*a.hy+t*a.hx;
        points.push({x:x*b.hx+y*b.hy,y:y*b.hx-x*b.hy});
    }
    for(const [nx,ny,limit] of [[1,0,b.depth],[-1,0,b.depth],[0,1,b.width],[0,-1,b.width]]) {
        const out:Point2[]=[];
        for(let i=0;i<points.length;i++) {
            const p=points[i],q=points[(i+1)%points.length];
            const u=p.x*nx+p.y*ny-limit,v=q.x*nx+q.y*ny-limit;
            if(u<=0) out.push(p);
            if((u<0 && v>0)||(u>0 && v<0)) out.push({x:p.x+(q.x-p.x)*u/(u-v),y:p.y+(q.y-p.y)*u/(u-v)});
        }
        points=out;
    }
    return Math.abs(points.reduce((sum,p,i)=>{const q=points[(i+1)%points.length];return sum+p.x*q.y-p.y*q.x;},0))/2;
}

export function reserveDestination(w:SimWorld,c:Company,gx:number,gy:number) {
    const own=c.reserved;
    if(own && own.until>w.tick && Math.hypot(gx-own.goalX,gy-own.goalY)<22) return own;
    const nearby: {box:Footprint;gap:number}[]=[];
    for(const other of w.companies) {
        if(other===c || !other.alive || other.faction!==c.faction) continue;
        const gap=other.battalion>=0 && c.battalion>=0 && other.battalion!==c.battalion ? 60 : 0;
        for(const pos of [other,other.reserved]) {
            if(!pos || ('until' in pos && pos.until<=w.tick)) continue;
            if(Math.abs(pos.x-gx)>1300 || Math.abs(pos.y-gy)>1300) continue;
            nearby.push({box:footprint(other,pos.x,pos.y),gap});
        }
    }
    const open=(x:number,y:number)=>{
        if(x<=40 || y<=40 || x>=WIDTH-40 || y>=HEIGHT-40) return false;
        const candidate=footprint(c,x,y);
        return !nearby.some(({box,gap})=>intersects(candidate,box,gap));
    };
    let x=gx,y=gy;
    if(!open(x,y)) {
        c.waitingSince??=w.tick;
        let found=false;
        const limit=w.tick-c.waitingSince<60?200:520;
        for(let delta=13;delta<=limit && !found;delta+=13) for(const sign of [1,-1]) {
            const tx=gx-c.hy*delta*sign,ty=gy+c.hx*delta*sign;
            if(open(tx,ty)){x=tx;y=ty;found=true;break;}
        }
        if(!found){x=c.x;y=c.y;}
    } else c.waitingSince=undefined;
    return c.reserved={x,y,goalX:gx,goalY:gy,until:w.tick+30};
}
