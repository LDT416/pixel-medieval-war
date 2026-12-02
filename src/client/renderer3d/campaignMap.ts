import type {SimWorld} from '../../sim/world';
import type {BiomeId, LandmarkProp, Layout, PolygonZone} from '../../sim/maps';
import type {Point} from '../../sim/types';
import {FONT_DISPLAY, FONT_UI} from '../ui/fonts';

export const armyInk=['#4f80bd','#c44e4a','#8c826e'];
const frontSamples=13;

const BIOME_PARCHMENT: Partial<Record<BiomeId, [string, string]>> & { meadow: [string, string] } = {
    winter: ['#263038', '#161c24'],
    coastal: ['#332b20', '#1d1914'],
    marsh: ['#222b23', '#151b17'],
    autumn: ['#31261e', '#1c1613'],
    scorched: ['#262220', '#161414'],
    highland: ['#3c362a', '#212228'],
    meadow: ['#2e2a23', '#191b22'],
};

const BIOME_WOOD_FILL: Partial<Record<BiomeId, string>> = {
    winter: '#233238',
    coastal: '#293b2a',
    marsh: '#1f3528',
    autumn: '#443220',
    scorched: '#272320',
    highland: '#24382f',
    meadow: '#24382f',
};

/** 取各纬度附近双方最前沿部队的中线。没有部队的区域延续初始分界。 */
export function frontLine(w:SimWorld){
    const {width,height}=w.layout,front:number[]=[];
    const live=w.companies.filter(c=>c.alive && c.line!==5 && c.status!=='rout' && c.status!=='gone');
    for(let i=0;i<frontSamples;i++){
        const y=i*height/(frontSamples-1);let west=-Infinity,east=Infinity;
        for(const c of live){
            const weight=Math.abs(c.y-y)*.6;
            if(c.faction===0)west=Math.max(west,c.x-weight);else east=Math.min(east,c.x+weight);
        }
        front.push(Number.isFinite(west+east)?Math.max(0,Math.min(width,(west+east)/2)):width/2);
    }
    return front;
}

function path(ctx:CanvasRenderingContext2D,points:Point[]){
    ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));
}

function zoneBounds(z:PolygonZone){
    if(z.bbox)return z.bbox;
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for(const p of z.points){
        if(p.x<minX)minX=p.x;
        if(p.y<minY)minY=p.y;
        if(p.x>maxX)maxX=p.x;
        if(p.y>maxY)maxY=p.y;
    }
    return {minX,minY,maxX,maxY};
}

function zoneCentroid(points:Point[]):Point{
    let x=0,y=0;
    for(const p of points){x+=p.x;y+=p.y;}
    return {x:x/points.length,y:y/points.length};
}

function scaledPolygon(points:Point[],center:Point,scale:number):Point[]{
    return points.map(p=>({x:center.x+(p.x-center.x)*scale,y:center.y+(p.y-center.y)*scale}));
}

function drawHatchLines(
    ctx:CanvasRenderingContext2D,
    bbox:{minX:number;minY:number;maxX:number;maxY:number},
    step:number,
    slope:number,
    strokeStyle:string,
    lineWidth:number,
){
    const h=bbox.maxY-bbox.minY;
    const spanX=Math.abs(slope*h);
    ctx.beginPath();
    for(let x=bbox.minX-spanX;x<=bbox.maxX+spanX;x+=step){
        ctx.moveTo(x,bbox.minY);
        ctx.lineTo(x+slope*h,bbox.maxY);
    }
    ctx.strokeStyle=strokeStyle;
    ctx.lineWidth=lineWidth;
    ctx.stroke();
}

function drawZone(ctx:CanvasRenderingContext2D,z:PolygonZone,k:number,labels:boolean){
    if(z.points.length<3)return;
    const bbox=zoneBounds(z);
    const center=zoneCentroid(z.points);

    ctx.save();
    path(ctx,z.points);
    ctx.closePath();

    switch(z.kind){
        case 'plateau':{
            ctx.fillStyle='rgba(176, 146, 92, 0.16)';
            ctx.fill();
            ctx.strokeStyle='rgba(209, 174, 102, 0.62)';
            ctx.lineWidth=1.1/k;
            ctx.stroke();
            for(const ring of [0.76,0.52]){
                path(ctx,scaledPolygon(z.points,center,ring));
                ctx.closePath();
                ctx.strokeStyle=ring>0.6?'rgba(209, 174, 102, 0.42)':'rgba(224, 194, 126, 0.30)';
                ctx.lineWidth=0.85/k;
                ctx.stroke();
            }
            break;
        }
        case 'town':{
            ctx.fillStyle='rgba(154, 124, 82, 0.44)';
            ctx.fill();
            ctx.save();
            ctx.clip();
            const step=(labels?11:8)/k;
            drawHatchLines(ctx,bbox,step,0,'rgba(220, 194, 142, 0.16)',0.6/k);
            ctx.beginPath();
            for(let y=bbox.minY;y<=bbox.maxY;y+=step){
                ctx.moveTo(bbox.minX,y);
                ctx.lineTo(bbox.maxX,y);
            }
            ctx.strokeStyle='rgba(70, 52, 34, 0.28)';
            ctx.lineWidth=0.65/k;
            ctx.stroke();
            ctx.restore();
            path(ctx,z.points);
            ctx.closePath();
            ctx.strokeStyle='rgba(218, 192, 138, 0.72)';
            ctx.lineWidth=1.2/k;
            ctx.stroke();
            break;
        }
        case 'marsh':{
            ctx.fillStyle='rgba(34, 58, 45, 0.62)';
            ctx.fill();
            ctx.save();
            ctx.clip();
            drawHatchLines(ctx,bbox,(labels?8:5.5)/k,0.65,'rgba(116, 152, 118, 0.34)',0.7/k);
            ctx.restore();
            path(ctx,z.points);
            ctx.closePath();
            ctx.strokeStyle='rgba(98, 134, 104, 0.50)';
            ctx.lineWidth=0.95/k;
            ctx.stroke();
            break;
        }
        case 'ice_lake':{
            ctx.fillStyle='rgba(155, 210, 228, 0.42)';
            ctx.fill();
            ctx.save();
            ctx.clip();
            // 冰面裂纹与反光脉络
            const w=bbox.maxX-bbox.minX,h=bbox.maxY-bbox.minY;
            ctx.beginPath();
            for(let i=1;i<=4;i++){
                const sx=bbox.minX+w*(i*0.2);
                const sy=bbox.minY+h*((i%2)*0.18+0.12);
                ctx.moveTo(sx,sy);
                ctx.lineTo(sx+w*0.09,sy+h*0.36);
                ctx.lineTo(sx-w*0.04,sy+h*0.72);
            }
            ctx.strokeStyle='rgba(228, 246, 255, 0.54)';
            ctx.lineWidth=0.85/k;
            ctx.stroke();
            ctx.restore();
            path(ctx,z.points);
            ctx.closePath();
            ctx.strokeStyle='rgba(202, 236, 248, 0.72)';
            ctx.lineWidth=1.25/k;
            ctx.stroke();
            break;
        }
        case 'sea':{
            ctx.fillStyle='#173549';
            ctx.fill();
            ctx.save();
            ctx.clip();
            // 海面水平波纹细线
            const step=(labels?10:7)/k;
            ctx.beginPath();
            for(let y=bbox.minY+step*0.5;y<=bbox.maxY;y+=step){
                ctx.moveTo(bbox.minX,y);
                ctx.lineTo(bbox.maxX,y);
            }
            ctx.strokeStyle='rgba(94, 156, 186, 0.16)';
            ctx.lineWidth=0.65/k;
            ctx.stroke();
            // 内层浅滩等深线
            path(ctx,z.points);
            ctx.closePath();
            ctx.strokeStyle='rgba(104, 170, 198, 0.34)';
            ctx.lineWidth=4.2/k;
            ctx.stroke();
            ctx.restore();
            // 海岸浪花轮廓线
            path(ctx,z.points);
            ctx.closePath();
            ctx.strokeStyle='rgba(190, 224, 232, 0.55)';
            ctx.lineWidth=1.45/k;
            ctx.stroke();
            break;
        }
        case 'cliff':
        case 'scorched_bog':{
            const isBog=z.kind==='scorched_bog';
            ctx.fillStyle=isBog?'#151211':'#121315';
            ctx.fill();
            ctx.save();
            ctx.clip();
            drawHatchLines(
                ctx,
                bbox,
                (labels?8.5:6)/k,
                isBog?-0.75:0.85,
                isBog?'rgba(96, 72, 58, 0.38)':'rgba(108, 104, 96, 0.36)',
                0.75/k,
            );
            ctx.restore();
            path(ctx,z.points);
            ctx.closePath();
            ctx.strokeStyle=isBog?'rgba(116, 86, 68, 0.62)':'rgba(118, 114, 104, 0.65)';
            ctx.lineWidth=1.2/k;
            ctx.stroke();
            break;
        }
    }
    ctx.restore();
}

function drawLandmark(ctx:CanvasRenderingContext2D,lm:LandmarkProp,k:number,labels:boolean){
    const s=(labels?1.25:0.9)*(lm.scale??1);
    const r=(4.8*s)/k;
    ctx.save();
    ctx.translate(lm.x,lm.y);

    switch(lm.kind){
        case 'starfort':{
            // 六芒沃邦星堡（精雕黄铜）
            const outer=r*1.55,inner=r*0.76,spikes=6;
            ctx.beginPath();
            for(let i=0;i<spikes*2;i++){
                const ang=(i*Math.PI)/spikes-Math.PI/2;
                const rad=i%2===0?outer:inner;
                const px=Math.cos(ang)*rad,py=Math.sin(ang)*rad;
                if(i===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);
            }
            ctx.closePath();
            ctx.fillStyle='#c9a65b';
            ctx.fill();
            ctx.strokeStyle='#f2dca4';
            ctx.lineWidth=1.1/k;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(0,0,inner*0.48,0,Math.PI*2);
            ctx.fillStyle='#2a241b';
            ctx.fill();
            break;
        }
        case 'redoubt':{
            // 菱形土垒棱堡
            const d=r*1.15;
            ctx.beginPath();
            ctx.moveTo(0,-d);ctx.lineTo(d,0);ctx.lineTo(0,d);ctx.lineTo(-d,0);ctx.closePath();
            ctx.fillStyle='#5c4a32';
            ctx.fill();
            ctx.strokeStyle='#d4b168';
            ctx.lineWidth=1.15/k;
            ctx.stroke();
            break;
        }
        case 'church':{
            // 教堂十字尖顶符号
            const arm=r*1.05;
            ctx.strokeStyle='#151820';
            ctx.lineWidth=2.6/k;
            ctx.beginPath();
            ctx.moveTo(0,-arm);ctx.lineTo(0,arm);
            ctx.moveTo(-arm*0.78,-arm*0.18);ctx.lineTo(arm*0.78,-arm*0.18);
            ctx.stroke();
            ctx.strokeStyle='#ebe0c6';
            ctx.lineWidth=1.25/k;
            ctx.beginPath();
            ctx.moveTo(0,-arm);ctx.lineTo(0,arm);
            ctx.moveTo(-arm*0.78,-arm*0.18);ctx.lineTo(arm*0.78,-arm*0.18);
            ctx.stroke();
            break;
        }
        case 'windmill':{
            // 风车圆塔与交叉风叶
            const w=r*0.95;
            ctx.fillStyle='#b89d72';
            ctx.beginPath();ctx.arc(0,0,w*0.52,0,Math.PI*2);ctx.fill();
            ctx.strokeStyle='#e8d5ac';
            ctx.lineWidth=1.0/k;
            ctx.beginPath();
            ctx.moveTo(-w,-w);ctx.lineTo(w,w);
            ctx.moveTo(w,-w);ctx.lineTo(-w,w);
            ctx.stroke();
            break;
        }
        case 'ruins':{
            // 残垣断壁虚线方框
            const w=r*0.9;
            ctx.fillStyle='rgba(116, 102, 86, 0.55)';
            ctx.fillRect(-w,-w*0.75,w*2,w*1.5);
            ctx.strokeStyle='#c7b89c';
            ctx.lineWidth=0.95/k;
            ctx.setLineDash([2.2/k,1.6/k]);
            ctx.strokeRect(-w,-w*0.75,w*2,w*1.5);
            ctx.setLineDash([]);
            break;
        }
        case 'barracks':{
            // 军营/大粮仓双框矩形
            const w=r*1.1,h=r*0.72;
            ctx.fillStyle='#786349';
            ctx.fillRect(-w,-h,w*2,h*2);
            ctx.strokeStyle='#dfd0b0';
            ctx.lineWidth=1.05/k;
            ctx.strokeRect(-w,-h,w*2,h*2);
            break;
        }
        case 'tents':{
            // 行营双帐三角符号
            const w=r*0.65;
            ctx.fillStyle='#d9ccb0';
            for(const ox of [-w*0.65,w*0.65]){
                ctx.beginPath();
                ctx.moveTo(ox,-w*0.75);ctx.lineTo(ox+w*0.65,w*0.55);ctx.lineTo(ox-w*0.65,w*0.55);ctx.closePath();
                ctx.fill();
            }
            break;
        }
        case 'pond':{
            ctx.fillStyle='rgba(49, 98, 118, 0.65)';
            ctx.strokeStyle='rgba(164, 210, 224, 0.55)';
            ctx.lineWidth=0.9/k;
            ctx.beginPath();ctx.ellipse(0,0,r*1.2,r*0.78,0.2,0,Math.PI*2);ctx.fill();ctx.stroke();
            break;
        }
        case 'farmhouse':{
            const w=r*0.72;
            ctx.fillStyle='#967850';
            ctx.fillRect(-w,-w*0.72,w*2,w*1.44);
            ctx.strokeStyle='rgba(232, 210, 162, 0.65)';
            ctx.lineWidth=0.8/k;
            ctx.strokeRect(-w,-w*0.72,w*2,w*1.44);
            break;
        }
    }
    ctx.restore();
}

export function paintMap(canvas:HTMLCanvasElement,l:Layout,front:number[],labels:boolean){
    const ctx=canvas.getContext('2d')!,k=canvas.width/l.width,H=l.height,W=l.width;
    ctx.setTransform(canvas.width/W,0,0,canvas.height/H,0,0);

    // 1. 生态感知暗黑羊皮纸战区底色
    const [innerBg,outerBg]=BIOME_PARCHMENT[l.biome]??BIOME_PARCHMENT.meadow;
    const grad=ctx.createRadialGradient(W*.5,H*.5,H*.12,W*.5,H*.5,W*.65);
    grad.addColorStop(0,innerBg);
    grad.addColorStop(1,outerBg);
    ctx.fillStyle=grad;ctx.fillRect(0,0,W,H);

    // 2. 战线控制区着色
    const points=front.map((x,i)=>({x,y:i*H/(front.length-1)}));
    for(const [edge,color] of [[0,'rgba(48, 84, 134, .26)'],[W,'rgba(146, 48, 52, .25)']] as const){
        path(ctx,[{x:edge,y:0},...points,{x:edge,y:H}]);ctx.closePath();ctx.fillStyle=color;ctx.fill();
    }

    if(labels){
        ctx.lineWidth=.75/k;ctx.strokeStyle='rgba(201, 166, 91, .16)';
        for(let x=0;x<W;x+=1000){path(ctx,[{x,y:0},{x,y:H}]);ctx.stroke();}
        for(let y=0;y<H;y+=1000){path(ctx,[{x:0,y},{x:W,y}]);ctx.stroke();}
    }

    // 3. 多边形地形分区（在道路/据点前绘制，非矩形海域与峭壁清晰雕刻战区轮廓）
    const zones=l.zones??[];
    for(const z of zones)if(!z.impassable)drawZone(ctx,z,k,labels);
    for(const z of zones)if(z.impassable)drawZone(ctx,z,k,labels);

    // 4. 山脊等高线与林地
    ctx.strokeStyle='rgba(176, 146, 92, .34)';ctx.lineWidth=1/k;
    for(const r of l.ridges)for(let i=1;i<=3;i++){
        ctx.beginPath();ctx.ellipse(r.x,r.y,r.width*(.5+i*.4),r.length*(.18+i*.14),0,0,2*Math.PI);ctx.stroke();
    }
    ctx.fillStyle=BIOME_WOOD_FILL[l.biome]??'#24382f';
    for(const g of l.woods){ctx.beginPath();ctx.ellipse(g.x,g.y,g.r,g.r*.87,-.18,0,Math.PI*2);ctx.fill();}

    // 5. 河流、桥梁、道路与农庄
    if(l.river.points.length>=2){
        ctx.strokeStyle='#2f5564';ctx.lineWidth=Math.max(2/k,l.river.width);path(ctx,l.river.points);ctx.stroke();
    }
    for(const road of l.roads){ctx.lineWidth=Math.max(1/k,road.width*.65);ctx.strokeStyle='#6d5a40';path(ctx,road.points);ctx.stroke();}
    for(const b of l.bridges){
        ctx.fillStyle=b.kind==='ford'?'#7c6c52':'#b89b6a';
        ctx.fillRect(b.x-b.w*.5,b.y-b.h*.5,b.w,b.h);
    }
    for(const f of l.farms){ctx.fillStyle='#8c704c';ctx.fillRect(f.x-f.w*.5,f.y-f.h*.5,f.w,f.h);}

    // 6. 石墙防线
    const walls=l.walls??[];
    if(walls.length){
        ctx.lineCap='round';
        for(const w of walls){
            const lw=Math.max(2.1/k,(w.thickness??14)*1.3);
            ctx.strokeStyle='rgba(16, 18, 22, 0.72)';
            ctx.lineWidth=lw+1.1/k;
            ctx.beginPath();ctx.moveTo(w.x1,w.y1);ctx.lineTo(w.x2,w.y2);ctx.stroke();
            ctx.strokeStyle='#c7bba0';
            ctx.lineWidth=lw;
            ctx.beginPath();ctx.moveTo(w.x1,w.y1);ctx.lineTo(w.x2,w.y2);ctx.stroke();
        }
        ctx.lineCap='butt';
    }

    // 7. 军事地标制图符号
    for(const lm of l.landmarks??[])drawLandmark(ctx,lm,k,labels);

    // 8. 战线虚线与战略要点
    ctx.strokeStyle='#c9a65b';ctx.lineWidth=1.7/k;ctx.setLineDash([6/k,4/k]);path(ctx,points);ctx.stroke();ctx.setLineDash([]);
    ctx.textAlign='left';ctx.textBaseline='middle';ctx.font=`500 ${15/k}px ${FONT_UI}`;
    for(const p of l.objectives){
        const r=(labels?4:2.4)/k;ctx.fillStyle=armyInk[p.owner]??'#a89674';ctx.strokeStyle='#ead093';ctx.lineWidth=1.2/k;
        ctx.beginPath();ctx.moveTo(p.x,p.y-r);ctx.lineTo(p.x+r,p.y);ctx.lineTo(p.x,p.y+r);ctx.lineTo(p.x-r,p.y);ctx.closePath();ctx.fill();ctx.stroke();
        if(labels){ctx.fillStyle='#dfd3bc';ctx.fillText(p.name,p.x+r*1.8,p.y);}
    }

    if(labels){
        ctx.font=`600 ${20/k}px ${FONT_DISPLAY}`;ctx.fillStyle='rgba(223, 211, 188, .55)';
        ['左翼','中央','右翼'].forEach((n,i)=>ctx.fillText(n,W*.034,H*(i+.45)/3));
        ctx.strokeStyle='rgba(201, 166, 91, .52)';ctx.lineWidth=3/k;ctx.strokeRect(1.5/k,1.5/k,W-3/k,H-3/k);

        // 左上角黄铜战区图标题铭牌（Cartouche）
        if(l.title){
            ctx.save();
            ctx.setTransform(1,0,0,1,0,0);
            ctx.font=`600 13px ${FONT_DISPLAY}`;
            const text=l.title;
            const metrics=ctx.measureText(text);
            const padX=10,boxH=24,boxW=Math.ceil(metrics.width)+padX*2;
            const bx=10,by=9;
            ctx.fillStyle='rgba(15, 18, 25, 0.84)';
            ctx.fillRect(bx,by,boxW,boxH);
            ctx.strokeStyle='rgba(201, 166, 91, 0.78)';
            ctx.lineWidth=1;
            ctx.strokeRect(bx+0.5,by+0.5,boxW-1,boxH-1);
            ctx.strokeStyle='rgba(201, 166, 91, 0.28)';
            ctx.strokeRect(bx+3,by+3,boxW-6,boxH-6);
            ctx.fillStyle='#ead093';
            ctx.textAlign='left';
            ctx.textBaseline='middle';
            ctx.fillText(text,bx+padX,by+boxH/2+0.5);
            ctx.restore();
        }
    }
    ctx.setTransform(1,0,0,1,0,0);
}
