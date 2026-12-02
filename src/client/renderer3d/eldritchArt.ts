import type {EldritchKey} from '../../sim/eldritch/eldritchUnits';

type Ink = readonly string[];
const hide=['#0e131f','#1d2334','#2b3442','#354953','#496465','#658780','#92a99a'];
const teal=['#102029','#163238','#1a484d','#246165','#427b70','#6c9886','#adbe98'];
const violet=['#191426','#30223d','#49324f','#654364','#806381','#a08497','#c1a7a0'];
const brass=['#201c26','#3c2b2a','#674837','#916a49','#b99155','#dfba72','#ffe8a3'];
const bone=['#241c31','#453044','#714a61','#a87a83','#bda69a','#ded0aa','#eee7c0'];
const eye=['#131923','#183f45','#21675d','#39b59b','#69e2b3','#a6f2ce','#e2ffe9'];

// Paint at native resolution. Integer scanlines and a shared silhouette mask keep the ink one pixel wide.
function bake(key:EldritchKey) {
    const size=key==='shoggoth_titan'?160:128;
    const canvas=document.createElement('canvas'); canvas.width=canvas.height=size;
    const ctx=canvas.getContext('2d')!;
    const salt=(x:number,y:number)=>{const n=Math.imul(x+117,374761393)^Math.imul(y+91,668265263);return ((n^(n>>>13))>>>0)/4294967296;};
    function oval(x:number,y:number,rx:number,ry:number,p:Ink,angle=0,rough=.15){
        const cs=Math.cos(angle),sn=Math.sin(angle),bound=Math.ceil(Math.max(rx,ry))+1;
        for(let j=Math.max(0,Math.floor(y-bound));j<=Math.min(size-1,y+bound);j++)for(let i=Math.max(0,Math.floor(x-bound));i<=Math.min(size-1,x+bound);i++){
            const dx=(i-x)*cs+(j-y)*sn,dy=-(i-x)*sn+(j-y)*cs;
            const a=dx/rx,b=dy/ry,q=a*a+b*b;
            if(q>1)continue;
            const light=.48*Math.sqrt(1-q)-.27*a-.38*b+.20+rough*(salt(i,j)-.5)+.035*Math.sin(dx*.8+dy*.6);
            ctx.fillStyle=p[Math.max(0,Math.min(p.length-1,Math.floor(light*p.length)))];
            ctx.fillRect(i,j,1,1);
        }
    }
    function line(x:number,y:number,ex:number,ey:number,r:number,p:Ink){
        const steps=Math.ceil(Math.hypot(ex-x,ey-y));
        for(let i=0;i<=steps;i++){const f=i/steps;oval(x+(ex-x)*f,y+(ey-y)*f,r,r,p);}
    }
    function pupil(x:number,y:number,r:number){
        oval(x,y,r*1.42,r*1.1,hide,-.18);oval(x,y,r*1.12,r*.73,eye,-.18);
        ctx.fillStyle='#09141e';ctx.fillRect(Math.round(x),Math.round(y-r*.56),Math.max(1,r*.38),r*1.1);
        ctx.fillStyle='#b6ffdf';ctx.fillRect(Math.floor(x-r*.55),Math.floor(y-r*.38),2,1);
    }
    function tendril(x:number,y:number,height:number,curl:number,width:number,p:Ink,suckers:boolean){
        for(let j=0;j<=height;j++){
            const f=j/height,r=width*Math.pow(1-f,.78)+1;
            const px=x+curl*Math.sin(f*4.4)*f+f*curl*.6,py=y-j;
            oval(px,py,r,r*.58+1,p);
            if(suckers && j%6===2){oval(px+r*.48,py,r*.30+1,r*.18+1,bone,-.45);oval(px+r*.54,py,Math.max(1,r*.16),1,violet);}
        }
    }
    if(key==='shoggoth_titan'){
        for(let i=0;i<9;i++)tendril(17+i*15,145,25+Math.round(62*salt(i,7)),22*Math.cos(i*1.4),8,hide,false);
        oval(80,115,63,31,hide);oval(78,88,49,47,hide,-.18);
        for(let i=0;i<112;i++){
            const x=20+salt(i,1)*120,y=42+salt(i,4)*98;
            if(((x-80)/62)**2+((y-96)/60)**2>1)continue;
            const r=4+salt(i,9)*12;oval(x,y,r,r*.78, i%5===0?teal:hide,-.45,.32);
            if(i%4===0)pupil(x,y,r*.44);
        }
        oval(83,100,30,13,violet,-.16);oval(83,101,27,10,['#080c15'],-.16);
        for(let i=0;i<13;i++){const x=60+i*3.6,y=94-(x-83)*.16;
            line(x,y,x+1,y+2+salt(i,8)*5,1.1,bone);
            line(x+1,y+14,x+1,y+11-salt(i,3)*3,1,bone);}
        for(const [x,y,r] of [[83,64,7],[57,80,5],[110,79,5],[38,110,4],[105,119,4]])pupil(x,y,r);
        const wx=43,wy=124;
        for(let i=0;i<7;i++){const a=i*.898;line(wx,wy,wx+13*Math.cos(a),wy+11*Math.sin(a),1,brass);}
        for(let i=0;i<67;i++){const a=i*.08;oval(wx+13*Math.cos(a),wy+11*Math.sin(a),2,2,brass);}
        oval(wx,wy,3,3,hide);tendril(119,145,48,-18,9,teal,true);
    }else if(key==='abyssal_tentacle'){
        for(let i=0;i<11;i++)oval(24+i*8,118-salt(i,8)*4,10,3+salt(i,4)*6,hide);
        tendril(41,117,61,-23,9,teal,true);tendril(84,119,68,23,8,teal,true);
        tendril(62,119,109,-31,17,violet,true);tendril(65,118,43,28,8,violet,true);
    }else if(key==='deep_one_pack'){
        oval(43,99,11,20,teal,.45);oval(70,99,9,19,teal,-.30);
        oval(36,117,13,5,teal);oval(77,117,13,5,teal);
        oval(57,73,18,29,teal,-.28);oval(56,79,12,18,hide,-.24);
        for(let j=0;j<4;j++)for(let i=0;i<5;i++)oval(42+i*6+(j%2)*2,59+j*6,4,3,teal,-.4);
        oval(40,72,8,17,teal,.48);oval(34,83,7,5,teal);
        oval(74,68,8,15,teal,-.65);oval(84,75,10,5,teal,-.44);
        line(78,108,103,24,2,brass);line(101,34,104,14,1.6,hide);
        line(101,35,98,23,1.5,brass);line(101,35,111,24,1.4,brass);
        oval(56,46,22,16,teal,-.14);oval(72,49,13,8,teal,-.16);
        oval(48,36,9,8,teal);oval(67,35,9,8,teal);
        pupil(50,36,5);pupil(69,35,5);line(58,54,79,50,1,hide);
        for(let i=0;i<4;i++)line(38+i,49+i*2,46+i,54+i*2,1,hide);
    }else{
        oval(52,97,6,17,hide);oval(67,97,6,17,hide);
        oval(51,114,8,4,hide);oval(69,114,8,4,hide);
        oval(59,73,17,23,hide);line(47,57,70,87,2.6,bone);
        oval(58,46,10,12,brass);oval(56,32,13,18,hide);line(45,42,68,40,2,brass);
        oval(44,26,3,8,violet);oval(44,72,5,15,hide,.24);
        line(71,64,82,72,4,hide);line(82,72,87,67,3,brass);
        line(85,68,88,76,1,brass);oval(88,83,6,8,brass);oval(88,83,3,5,['#ffe59a']);
        line(38,99,38,47,2,brass);line(38,48,38,29,1,bone);
    }
    const pixels=ctx.getImageData(0,0,size,size),src=pixels.data.slice(),out=pixels.data;
    for(let y=1;y<size-1;y++)for(let x=1;x<size-1;x++){
        const i=4*(y*size+x);
        if(!src[i+3] && [i-4,i+4,i-4*size,i+4*size].some(j=>src[j+3])){
            out.set([11,14,24,255],i);
        }
    }
    ctx.putImageData(pixels,0,0);
    return canvas;
}
interface Art {canvas:HTMLCanvasElement;portrait:string;external?:HTMLImageElement;loading:boolean;retryAt:number;revision:number}
const cache=new Map<EldritchKey,Art>();
interface OverrideManifest {
    overrideList: Set<string>;
    aliases: Partial<Record<EldritchKey,string>>;
}
let manifestRequest: Promise<OverrideManifest> | undefined;
const bundledAliases: Record<EldritchKey,string> = {
    silver_guard:'silver_guard', deep_one_pack:'rose_proliferator',
    shoggoth_titan:'reliquary_colossus', abyssal_tentacle:'ossuary_tendril',
};
async function readOverrideManifest():Promise<OverrideManifest>{
    const manifest:OverrideManifest={overrideList:new Set(Object.values(bundledAliases)),aliases:bundledAliases};
    if(typeof fetch==='undefined'||(typeof location!=='undefined'&&location.protocol==='file:'))return manifest;
    try{
        const res=await fetch(new URL('art/eldritch/manifest.json',document.baseURI).href);
        if(res.ok){
            const data=await res.json() as {overrides?:string[];aliases?:OverrideManifest['aliases']};
            manifest.overrideList=new Set((data.overrides??[]).map(x=>x.replace(/\.png$/i,'')));
            manifest.aliases=data.aliases??{};
        }
    }catch{
        /* The bundled PNGs also work when the manifest cannot be fetched. */
    }
    return manifest;
}
async function probe(key:EldritchKey,art:Art){
    if(art.loading)return;
    art.loading=true;
    try{
        const {overrideList,aliases}=await (manifestRequest??=readOverrideManifest());
        const candidates=new Set([aliases[key]??key,key]);
        art.retryAt=Infinity;
        for(const name of candidates){
            if(!overrideList.has(name))continue;
            const url=new URL('art/eldritch/'+name+'.png',document.baseURI);
            if(art.revision)url.searchParams.set('rev',String(art.revision));
            const image=new Image();
            image.src=url.href;
            try{
                await image.decode();
                art.external=image;
                break;
            }catch{
                // A listed legacy slot PNG can still load if its alias is missing.
            }finally{
                art.retryAt=performance.now()+30000;
            }
        }
        if(art.retryAt!==Infinity)art.revision++;
        if(!art.external){
            // Preserve the legacy fallback for deliberately empty or broken override packs.
            const fallback=new Image();
            fallback.src=bake(key).toDataURL();
            await fallback.decode();
            art.external=fallback;
        }
    }finally{
        art.loading=false;
    }
}
export function eldritchArt(key:EldritchKey):Art {
    let art=cache.get(key);
    if(!art){
        const canvas=document.createElement('canvas');
        canvas.width=canvas.height=1;
        art={canvas,portrait:'./art/portrait_'+key+'.webp',loading:false,retryAt:0,revision:0};
        if(!cache.size)window.addEventListener('focus',()=>{
            for(const [id,entry] of cache)if(entry.retryAt<Infinity)probe(id,entry);
        });
        cache.set(key,art);
    }
    if(!art.loading && performance.now()>=art.retryAt && (!art.external || art.external.src.startsWith('data:')))probe(key,art);
    return art;
}
