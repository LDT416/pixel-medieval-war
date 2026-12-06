import type {Faction, Kind, Unit} from '../sim/types';
import type {Motion} from '../sim/poses';
import {banner} from './banners';

const ink='#25282b', boot='#34302d', steel='#adb9bc', glint='#edf0dd', ivory='#e5ddc6';
const hide='#925d42', skin='#e8b384', brass='#bd893e', gilt='#f5ce77', walnut='#70503a';
const flameHot='#fff4c2', flameMid='#f5a338', flameEdge='#d94b2b', smokeCol='#cfd3c8';
const pixelScale=1.25;
const circle=Math.PI*2;
export type BakerAction=Motion|'throw';
type Result={art:HTMLCanvasElement; footX:number; footY:number};
const cache=new Map<string,Result>();
const shades=(f:Faction)=>f?['#68232d','#b93a37','#e36149']:['#203857','#356294','#6287ab'];
export const spritePalette=(_k:Kind,f:Faction)=>[ink,ivory,skin,walnut,brass,steel,shades(f)[1]];

class Pixels {
    constructor(private c:CanvasRenderingContext2D) {}
    box(col:string,x:number,y:number,w=1,h=1) {
        this.c.fillStyle=col; this.c.fillRect(Math.round(x),Math.round(y),w,h);
    }
    line(col:string,x:number,y:number,ex:number,ey:number) {
        const n=Math.max(1,Math.ceil(Math.max(Math.abs(ex-x),Math.abs(ey-y))));
        this.c.fillStyle=col;
        for(let i=0;i<=n;i++)this.c.fillRect(Math.round(x+(ex-x)*i/n),Math.round(y+(ey-y)*i/n),1,1);
    }
    oval(col:string,x:number,y:number,rx:number,ry:number) {
        for(let dy=-ry;dy<=ry;dy++){
            const span=Math.round(rx*Math.sqrt(Math.max(0,1-(dy/(ry+.3))**2)));
            this.box(col,x-span,y+dy,span*2+1);
        }
    }
}

function drawFallenInfantry(p:Pixels,f:Faction,guard:boolean,variant:'die'|'dieForward'|'dieKneel',frame:number){
    const [dark,coat,edge]=shades(f);
    // f=0..1 仍在倒下过渡，f=2..5 依次贴近地面
    const drop=Math.min(5,frame);
    if(variant==='dieKneel' && drop<=2){
        // 捂胸屈膝跪倒
        const slump=drop;
        p.line('#a49e91',-3,-3+slump,-6,0);p.line(ivory,1,-3+slump,3,0);
        p.box(boot,-7,-1,3,2);p.box(boot,3,-1,3,2);
        p.box(ink,-3+slump,-10+slump,7,7);p.box(coat,-2+slump,-10+slump,5,6);p.box(dark,-3+slump,-8+slump,2,5);
        p.box(ivory,-2+slump,-4+slump,5,1);
        p.box(skin,1+slump,-13+slump,3,3);p.box(ink,2+slump,-13+slump,1,1);
        p.box(ink,-1+slump,-17+slump,5,4);p.box(gilt,2+slump,-15+slump,1,1);
        p.box(skin,2+slump,-7+slump,2,2);
        return;
    }
    // f>=2 进入真实平躺/前扑/侧卧贴地（无整图旋转锯齿）
    const forward=variant==='dieForward';
    const dir=forward?1:-1;
    const flat=drop>=3;
    const tilt=flat?0:2;
    // 躯干与双腿平铺地面
    p.box(ink,-11,-4-tilt,20,7);
    if(forward){
        // 向前扑倒：靴子在左，头与散落枪支在右
        p.box(boot,-11,-3-tilt,3,2);p.box(boot,-11,0-tilt,3,2);
        p.box('#a49e91',-8,-3-tilt,5,2);p.box(ivory,-8,0-tilt,5,2);
        p.box(dark,-3,-3-tilt,7,5);p.box(coat,-3,-3-tilt,6,4);p.box(edge,-2,-3-tilt,4,1);
        p.box('#534539',-2,-4-tilt,5,3);p.box('#aaa394',-2,-5-tilt,5,1);
        p.box(hide,4,-2-tilt,3,3);p.box(skin,6,-1-tilt,2,2);
    }else{
        // 向后仰倒或跪后侧躺：头在左，靴子在右
        p.box(skin,-10,-2-tilt,3,3);p.box(hide,-11,-3-tilt,2,2);
        p.box(dark,-7,-3-tilt,7,5);p.box(coat,-7,-3-tilt,6,4);p.box(edge,-6,-3-tilt,4,1);
        p.box(ivory,-7,-1-tilt,6,1);p.box(ivory,-4,-3-tilt,1,4);
        p.box('#a49e91',0,-3-tilt,5,2);p.box(ivory,0,0-tilt,5,2);
        p.box(boot,5,-3-tilt,3,2);p.box(boot,5,0-tilt,3,2);
    }
    // 甩飞军帽 / 熊皮帽
    const hatX=forward?10:-14-Math.min(2,drop-2);
    const hatY=flat?-2:-6;
    p.box(ink,hatX,hatY,guard?5:4,guard?5:4);
    p.box('#464449',hatX+1,hatY,2,2);
    p.box(gilt,hatX+1,hatY+2,1,1);
    // 脱手滑落的火枪
    p.line(walnut,-5+dir*2,4,4+dir*2,3);
    p.line(steel,3+dir*2,3,11+dir*2,2);
    p.line(glint,9+dir*2,2,13+dir*2,2);
}

function drawKnockedInfantry(p:Pixels,f:Faction,guard:boolean,frame:number){
    const [dark,coat,edge]=shades(f);
    const fr=((frame%4)+4)%4;
    const drawHat=(hx:number,hy:number)=>{
        p.box(ink,hx,hy,guard?5:4,guard?5:4);
        p.box('#464449',hx+1,hy,2,2);
        p.box(gilt,hx+1,hy+2,1,1);
    };
    if(fr===0){
        // 第 0 帧：受撞猛然仰身离地，双靴蹬空，军帽向后飞脱，火枪脱手
        p.line('#a49e91',0,-8,5,-4);p.line(ivory,2,-8,9,-7);
        p.box(boot,5,-4,3,2);p.box(boot,9,-8,3,2);
        p.box(ink,-6,-14,8,7);p.box(dark,-6,-12,3,5);p.box(coat,-5,-14,6,5);p.box(edge,-4,-14,3,1);
        p.line(ivory,-5,-13,1,-8);
        p.box(skin,-9,-17,3,3);p.box(hide,-10,-18,2,2);p.box(ink,-8,-16,1,1);
        p.line(coat,-5,-13,-10,-10);p.box(skin,-11,-10,2,2);
        p.line(edge,0,-13,5,-17);p.box(skin,5,-18,2,2);
        drawHat(-16,-23);
        p.line(walnut,2,-22,10,-18);p.line(steel,8,-19,15,-15);p.line(glint,13,-16,17,-14);
    }else if(fr===1){
        // 第 1 帧：腾空仰面水平翻滚，四肢大字张开，帽与枪各自旋飞
        p.box(ink,-7,-17,10,6);p.box(dark,-7,-15,9,4);p.box(coat,-6,-17,8,4);p.box(edge,-5,-17,5,1);
        p.box(ivory,-5,-15,6,1);p.box(ivory,-2,-17,1,5);
        p.box(skin,-11,-16,3,3);p.box(hide,-12,-17,2,2);p.box(ink,-10,-15,1,1);
        p.line('#a49e91',3,-16,10,-22);p.box(boot,10,-23,3,2);
        p.line(ivory,3,-13,11,-9);p.box(boot,11,-9,3,2);
        p.line(coat,-5,-17,-10,-23);p.box(skin,-11,-24,2,2);
        p.line(edge,-1,-12,4,-6);p.box(skin,4,-6,2,2);
        drawHat(-18,-22);
        p.line(walnut,13,-26,14,-16);p.line(steel,14,-18,16,-9);p.line(glint,15,-11,17,-7);
    }else if(fr===2){
        // 第 2 帧：空中倒栽跟头（脚朝天、头朝下），肢体乱舞
        p.line('#a49e91',-3,-18,-9,-25);p.box(boot,-11,-27,3,2);
        p.line(ivory,1,-18,6,-26);p.box(boot,6,-28,3,2);
        p.box(ink,-4,-19,8,7);p.box(dark,-4,-19,3,6);p.box(coat,-3,-18,6,5);p.box(edge,-2,-14,4,1);
        p.line(ivory,-3,-18,3,-13);
        p.box(skin,3,-11,3,3);p.box(hide,5,-12,2,2);p.box(ink,4,-10,1,1);
        p.line(coat,-4,-15,-9,-12);p.box(skin,-10,-12,2,2);
        p.line(edge,4,-16,10,-14);p.box(skin,10,-14,2,2);
        drawHat(-15,-15);
        p.line(walnut,-11,-29,-1,-28);p.line(steel,-3,-28,7,-27);p.line(glint,5,-27,10,-26);
    }else{
        // 第 3 帧：下坠俯冲拍向地面，双手前伸护脸，双腿高甩在后
        p.line('#a49e91',-5,-13,-12,-19);p.box(boot,-14,-21,3,2);
        p.line(ivory,-4,-10,-11,-12);p.box(boot,-13,-13,3,2);
        p.box(ink,-5,-14,10,6);p.box(dark,-5,-12,9,4);p.box(coat,-4,-14,8,4);p.box(edge,-3,-14,5,1);
        p.box('#534539',-3,-15,5,3);p.box('#aaa394',-3,-16,5,1);
        p.box(skin,5,-9,3,3);p.box(hide,6,-10,2,2);
        p.line(coat,3,-8,9,-3);p.box(skin,9,-3,2,2);
        p.line(edge,-1,-9,2,-3);p.box(skin,2,-3,2,2);
        drawHat(-16,-8);
        p.line(walnut,9,-12,15,-6);p.line(steel,13,-8,19,-2);p.line(glint,17,-4,21,0);
    }
}

function drawDownInfantry(p:Pixels,f:Faction,guard:boolean,frame:number){
    const [dark,coat,edge]=shades(f);
    const stir=frame%2===1?1:0;
    // 真实贴地平躺/侧卧挣扎（贴近 y=0，绝非直立下蹲）
    p.box(ink,-11,-4-stir,20,6);
    p.box(skin,-10,-2-stir*2,3,3);p.box(hide,-11,-3-stir*2,2,2);p.box(ink,-8,-2-stir*2,1,1);
    p.box(dark,-7,-3-stir,7,5);p.box(coat,-7,-3-stir,6,4);p.box(edge,-6,-3-stir,4,1);
    p.box(ivory,-7,-1-stir,6,1);p.box(ivory,-4,-3-stir,1,4);
    p.box('#534539',-5,-4-stir,4,2);
    if(stir){
        // 第 1 帧：开始喘息撑肘微动，一膝轻屈
        p.line('#a49e91',0,-3,4,-5);p.line('#a49e91',4,-5,7,-2);
        p.box(ivory,0,0,5,2);
        p.box(boot,6,-2,3,2);p.box(boot,5,0,3,2);
        p.line(coat,-4,-1,-1,2);p.box(skin,-1,1,2,2);
    }else{
        // 第 0 帧：重摔平摊于泥地
        p.box('#a49e91',0,-3,5,2);p.box(ivory,0,0,5,2);
        p.box(boot,5,-3,3,2);p.box(boot,5,0,3,2);
        p.line(coat,-5,0,-9,2);p.box(skin,-10,1,2,2);
        p.line(edge,-2,-3,1,-6);p.box(skin,1,-6,2,1);
    }
    // 掉落在旁的军帽与火枪
    p.box(ink,-16,-2,guard?5:4,guard?5:4);p.box('#464449',-15,-2,2,2);p.box(gilt,-15,0,1,1);
    p.line(walnut,-5,4,4,3);p.line(steel,3,3,11,2);p.line(glint,9,2,14,2);
}

function drawGetupInfantry(p:Pixels,f:Faction,guard:boolean,frame:number){
    const [dark,coat,edge]=shades(f);
    const fr=Math.min(3,Math.max(0,frame%4));
    const hand=(x:number,y:number)=>{p.box(hide,x-1,y,3,2);p.box(skin,x,y,2);};
    if(fr===0){
        // 第 0 帧：翻身伏地，双手撑泥准备推起
        p.box(boot,-12,-2,3,2);p.box(boot,-11,0,3,2);
        p.line('#a49e91',-9,-2,-4,-4);p.line(ivory,-9,0,-3,-3);
        p.box(ink,-6,-7,9,5);p.box(dark,-6,-5,8,3);p.box(coat,-5,-7,7,4);p.box(edge,-4,-7,4,1);
        p.box('#534539',-4,-8,5,2);
        p.box(skin,3,-8,3,3);p.box(hide,2,-9,3,2);p.box(ink,5,-7,1,1);
        p.line(coat,1,-4,4,0);hand(4,-1);
        p.line(edge,-1,-3,1,0);hand(1,-1);
        p.box(ink,-16,-3,guard?5:4,guard?4:4);p.box(gilt,-15,-1,1,1);
        p.line(walnut,5,2,13,1);p.line(steel,11,1,18,0);
    }else if(fr===1){
        // 第 1 帧：双手撑地推起上身至 45°，前脚蹬泥，右手抄枪
        p.line('#a49e91',-4,-5,-8,-1);p.box(boot,-10,-1,3,2);p.box(ink,-10,0,3);
        p.line(ivory,-1,-5,2,-1);p.box(boot,1,-2,3,2);p.box(ink,1,0,4);
        p.box(ink,-5,-11,8,7);p.box(dark,-5,-9,3,5);p.box(coat,-4,-11,6,6);p.box(edge,-3,-11,4,1);
        p.line(ivory,-4,-10,2,-6);
        p.box(skin,2,-13,3,3);p.box(hide,1,-14,4,2);p.box(ink,4,-12,1,1);
        p.line(coat,1,-8,4,-1);hand(4,-1);
        p.line(edge,2,-8,7,-2);hand(7,-2);
        p.line(walnut,5,0,13,-3);p.line(steel,11,-2,18,-5);p.line(glint,16,-4,20,-6);
    }else if(fr===2){
        // 第 2 帧：单膝跪地起身，左手撑膝，右手提起火枪，军帽戴回
        p.line('#a49e91',-2,-4,-6,-1);p.box(boot,-7,-1,3,2);p.box(ink,-7,0,3);
        p.line(ivory,1,-5,4,-5);p.line(ivory,4,-5,4,-1);p.box(boot,3,-2,3,2);p.box(ink,3,0,4);
        p.box(ink,-3,-13,7,8);p.box(dark,-3,-11,2,6);p.box(coat,-2,-13,5,7);p.box(edge,-1,-13,3,1);
        p.box(ivory,-2,-6,6);p.box(brass,1,-6);p.line(ivory,-2,-13,3,-7);
        p.box(skin,0,-16,3,3);p.box(hide,-1,-17,4,2);p.box(ink,2,-16,1,1);
        if(guard){
            p.box(ink,-2,-23,6,7);p.box('#55504a',-1,-22,2,3);p.box(brass,1,-18,2);
        }else{
            p.box(ink,-2,-21,6,5);p.box('#464449',-2,-21,5);p.box(gilt,2,-19);
        }
        p.line(coat,-1,-11,3,-6);hand(3,-6);
        p.line(walnut,-1,-5,9,-14);p.line(steel,6,-11,13,-17);p.line(glint,11,-15,15,-19);
        hand(4,-10);
    }else{
        // 第 3 帧：屈膝发力将近直立，双手回扛火枪归队
        p.line('#a49e91',-2,-5,-4,-1);p.box(boot,-5,-2,3,2);p.box(ink,-5,0,3);
        p.line(ivory,1,-5,3,-1);p.box(boot,2,-2,3,2);p.box(ink,2,0,3);
        p.box(ink,-3,-15,7,8);p.box(dark,-3,-13,2,7);p.box(coat,-2,-15,5,7);p.box(edge,-1,-15,3,1);
        p.box(ivory,-2,-8,6);p.box(brass,1,-8);p.line(ivory,-2,-15,3,-9);
        p.box(skin,1,-18,3,3);p.box(hide,-1,-19,4,2);p.box(ink,2,-18,1,1);
        if(guard){
            p.box(ink,-2,-26,6,8);p.box('#55504a',-1,-25,2,3);p.box(brass,1,-20,3);
        }else{
            p.box(ink,-2,-23,6,5);p.box('#464449',-2,-23,5);p.box(gilt,2,-21);p.box(f?'#f3efdc':'#be493c',-1,-25,2,2);
        }
        p.line(walnut,-1,-6,7,-19);p.line(steel,4,-14,9,-23);p.line(glint,8,-21,10,-25);
        hand(2,-12);hand(5,-16);
    }
}

function infantry(p:Pixels,f:Faction,guard:boolean,a:BakerAction,frame:number,dx:number,dy:number,role=-1) {
    if((a==='die'||a==='dieForward'||a==='dieKneel') && frame>=2){
        drawFallenInfantry(p,f,guard,a,frame);
        return;
    }
    if(a==='knocked'){
        drawKnockedInfantry(p,f,guard,frame);
        return;
    }
    if(a==='down'){
        drawDownInfantry(p,f,guard,frame);
        return;
    }
    if(a==='getup'){
        drawGetupInfantry(p,f,guard,frame);
        return;
    }
    const [dark,coat,edge]=shades(f), steps=[-2,-1,0,1,2,1,0,-1];
    const isKneel=a==='kneel'||a==='kneelAim'||a==='kneelFire'||a==='kneelLoad';
    const isFire=a==='fire'||a==='kneelFire';
    const walking=a==='march'||a==='run'||a==='thrust'||a==='charge'||a==='flee'||a==='retreat';
    const loading=a==='load'||a==='kneelLoad';
    const back=dy<-.37;
    const stepDir=a==='retreat'?-1:1;
    const strideMult=a==='charge'?1.65:a==='run'||a==='flee'||a==='thrust'?1.45:a==='retreat'?0.85:1;
    const stride=walking?steps[((frame*stepDir)%8+8)%8]*strideMult:0;
    const rise=walking&&frame%2===1?-1:a==='stand'&&frame%4>=2?0:0;
    const recoilShift=isFire?(frame===1?-2:frame===2?-1:0):a==='recoil'?(frame===1?-3:-2):a==='die'||a==='dieForward'||a==='dieKneel'?-2:0;
    const lean=a==='charge'?4:a==='thrust'?3:a==='run'||a==='flee'?2:a==='retreat'?-1:recoilShift;
    const crouchY=isKneel?5:a==='charge'?1:0;
    const headX=lean+(loading?1:0)+(a==='flee'&&frame%4>=2?-1:0);
    const headY=rise+crouchY+(loading?1:0)+(a==='aim'||isFire?1:0);

    // 腿部绘制（支持真实单膝跪地、弓步瞄准、大步刺刀冲锋）
    if(isKneel){
        // 前脚踩实，后膝跪地
        p.line('#a49e91',-2,-4+crouchY,-5,-1);p.box(boot,-6,-1,3,2);p.box(ink,-6,0,3);
        p.line(ivory,1,-4+crouchY,4,-4+crouchY);p.line(ivory,4,-4+crouchY,4,-1);
        p.box(boot,3,-2,3,2);p.box(ink,3,0,4);
    }else if(a==='aim'||isFire||a==='present'||a==='parry'){
        p.line('#a49e91',-2,-5,-4,-2);p.line('#a49e91',-1,-5,-3,-2);p.box(boot,-4,-2,2,2);p.box(ink,-4,0,3);
        p.line(ivory,1,-5,3,-2);p.line(ivory,2,-5,4,-2);p.box(boot,3,-2,2,2);p.box(ink,3,0,3);
    }else{
        for(const [hip,foot,color] of [[-2,-2-stride,'#a49e91'],[1,1+stride,ivory]] as const){
            p.line(color,hip,-5+crouchY,foot,-2);p.line(color,hip+1,-5+crouchY,foot+1,-2);
            p.box(boot,foot,-2,2,2);p.box(ink,foot,0,3);
        }
    }

    const ty=rise+crouchY;
    // Shoulder wings, cutaway coat tails, rolled blanket and cartridge pouch.
    p.box(ink,lean-4,ty-14,7,8);p.box(dark,lean-4,ty-12,2,8);
    p.box(coat,lean-3,ty-14,5,7);p.box(edge,lean-2,ty-14,3);
    p.box(coat,lean-3,ty-7,3,3);p.box(dark,lean,ty-7,3,3);
    p.box(ivory,lean-3,ty-7,6);p.box(brass,lean,ty-7);
    p.line(ivory,lean-3,ty-14,lean+2,ty-8);
    if(!back)p.line('#c2bca9',lean+2,ty-14,lean-3,ty-8);
    p.box('#534539',lean-5,ty-13,2,5);p.box('#aaa394',lean-5,ty-14,3,2);
    p.box(boot,lean-4,ty-8,3,2);
    p.box(guard?gilt:ivory,lean-3,ty-14,2);
    if(guard){p.box(brass,lean-4,ty-13,2,2);p.box(gilt,lean+2,ty-14,2,2);}

    p.box(back?walnut:hide,headX-2,headY-18,5,4);
    if(back){
        p.box('#684b39',headX-2,headY-17,4,2);p.box(hide,headX+2,headY-16);
        p.box('#a19a87',lean-3,ty-13,5,2);p.box('#4b4036',lean-3,ty-11,5,4);
        p.box('#87725b',lean-2,ty-11,3);p.box(ivory,lean-1,ty-10,1,3);
    }else if(dy>.6){
        p.box(skin,headX-2,headY-17,5,3);p.box(boot,headX-2,headY-17);p.box(boot,headX+1,headY-17);
        p.box(hide,headX,headY-15);
    }else{
        p.box(skin,headX,headY-17,3,3);p.box(skin,headX+3,headY-16);p.box(ink,headX+1,headY-17);
        if(a==='charge')p.box(ink,headX+2,headY-15,1,1);
    }
    p.box('#9b3330',headX-1,ty-15,3);

    // 军帽（溃逃时无帽，露乱发；其他动作戴完整历史军帽）
    if(a==='flee'){
        p.box('#4c392f',headX-2,headY-20,5,2);p.box('#684f3f',headX-3,headY-19,2,2);
    }else if(guard){
        p.box(ink,headX-3,headY-25,6,8);p.box('#383738',headX-2,headY-26,4,2);
        p.box('#55504a',headX-2,headY-24,2,3);p.box('#454341',headX+1,headY-25,1,2);
        p.box('#b94438',headX-4,headY-24,2,5);p.box(brass,headX,headY-19,3);
    }else{
        p.box(ink,headX-3,headY-22,6,5);p.box('#464449',headX-3,headY-22,5);
        p.box('#674f38',headX-3,headY-19,6);p.box(ink,headX-2,headY-18,7);
        p.box(gilt,headX+1,headY-20);p.box(f?'#f3efdc':'#be493c',headX-2,headY-24,2,2);
    }

    const hand=(x:number,y:number)=>{p.box(hide,x-1,y,3,2);p.box(skin,x,y,2);};
    if(role>=0){
        if(role===0){hand(2,-12+ty);hand(2,-8+ty);}
        if(role===1){
            p.box('#563c32',0,-11+ty,9,8);p.box('#ba7844',1,-10+ty,7,5);
            for(let i=0;i<3;i++)p.line(ivory,i*3,-10+ty,i*3+2,-5+ty);
            p.box(ivory,0,-12+ty,9,2);p.box(brass,0,-5+ty,9,2);
            const beat=[-3,-1,2,3,1,-2][frame%6];p.line(walnut,-3,-13+ty,4,-15+ty+beat);p.line(gilt,7,-14+ty,2,-13+ty-beat);
            hand(-3,-13+ty);hand(6,-14+ty);
        }
        if(role===2){
            p.line('#503c27',1,-16+ty,11,-15+ty);p.box(gilt,10,-15+ty,2);
            hand(4,-15+ty);hand(8,-15+ty);
        }
        return;
    }

    if(a==='present'||a==='lower'){
        // 举枪起势 / 收枪回扛 丝滑过渡角度
        const t=a==='present'?[0.15,0.45,0.78,1.0][frame%4]:[0.75,0.38,0.05][frame%3];
        const bx=-1*(1-t)+(-3)*t, by=(-5+ty)*(1-t)+(-12+ty)*t;
        const mx=6*(1-t)+14*t, my=(-19+ty)*(1-t)+(-12+ty)*t;
        p.line(ink,bx,by+1,mx,my+1);
        p.line(walnut,bx,by,bx+(mx-bx)*0.72,by+(my-by)*0.72);
        p.line(steel,bx+(mx-bx)*0.35,by+(my-by)*0.35-1,mx,my-1);
        p.line(glint,mx,my-1,mx+(mx-bx)*0.2,my+(my-by)*0.2-1);
        hand(bx+(mx-bx)*0.35,by+(my-by)*0.35);
        hand(bx+(mx-bx)*0.65,by+(my-by)*0.65);
    }else if(a==='aim'||a==='kneelAim'||isFire||a==='thrust'||a==='charge'){
        const isChargeOrThrust=a==='thrust'||a==='charge';
        const lunge=a==='thrust'?[-2,1,4,5,2,0][frame%6]:a==='charge'?(frame%2===1?2:0):0;
        const kick=isFire?(frame===1?-2:frame===2?-1:0):0;
        const lift=isFire&&frame===1?-1:0;
        const y=(a==='charge'?-9:a==='thrust'?-10:-12)+ty+lift;
        const x=(Math.abs(dy)>.85?4:0)+(isChargeOrThrust?2:0)+kick;
        const l=(isChargeOrThrust?16+lunge:14);
        p.line(ink,x-3*dx,y+1-3*dy,x+dx*l,y+1+dy*l);
        p.line(walnut,x-3*dx,y-3*dy,x+dx*(l-3),y+dy*(l-3));
        p.line(steel,x+3*dx,y-1+3*dy,x+dx*l,y-1+dy*l);
        p.box(gilt,x+2*dx,y+2*dy);
        if(isChargeOrThrust){
            // 刺刀冲锋 & 突刺：超清晰亮银三棱长刺刀 + 破风闪光
            p.line(coat,lean-1,ty-12,x+2*dx,y+2*dy);
            p.line(edge,lean+1,ty-12,x+7*dx,y+7*dy);
            p.line(ink,x+dx*(l-1),y+dy*(l-1),x+dx*(l+7),y+dy*(l+7));
            p.line(steel,x+dx*(l-1),y-1+dy*(l-1),x+dx*(l+7),y-1+dy*(l+7));
            p.line(glint,x+dx*(l+1),y-1+dy*(l+1),x+dx*(l+8),y-1+dy*(l+8));
            if((a==='thrust'&&(frame===2||frame===3))||(a==='charge'&&frame%2===1)){
                p.box('#ffffff',x+dx*(l+8),y-1+dy*(l+8),2,1);
            }
        }
        if(isFire){
            if(frame===0){
                p.box(flameHot,x+2*dx,y-2+2*dy,2,2);
            }else if(frame===1){
                p.box(flameEdge,x+dx*(l+1),y-3+dy*l,6,5);
                p.box(flameMid,x+dx*(l+1),y-2+dy*l,5,3);
                p.box(flameHot,x+dx*(l+1),y-1+dy*l,3,2);
            }else if(frame===2){
                p.oval(smokeCol,x+dx*(l+3),y-2+dy*l,2,2);
            }
        }
        hand(x+2*dx,y+2*dy);hand(x+7*dx,y+7*dy);
    }else if(a==='parry'){
        // 斜举枪身护胸格挡
        p.line(ink,3,-4+ty,8,-21+ty);
        p.line(walnut,3,-5+ty,6,-15+ty);
        p.line(steel,5,-13+ty,8,-21+ty);
        p.line(glint,7,-19+ty,9,-24+ty);
        if(frame===1){p.box(flameHot,7,-15+ty,2,2);p.box(flameMid,8,-16+ty,2,1);}
        hand(4,-9+ty);hand(6,-16+ty);
    }else if(a==='flee'){
        // 溃逃逃跑：反手倒拖步枪于身后，左手慌乱前摆
        p.line(walnut,2,-9+ty,-9,-2+ty);
        p.line(steel,-4,-5+ty,-11,-1+ty);
        hand(2,-9+ty);
        p.line(coat,lean+1,ty-13,lean+5,ty-11+(frame%3));
        hand(lean+5,ty-11+(frame%3));
    }else if(a==='retreat'){
        // 有序撤退：斜端火枪护身警戒后撤
        p.line(walnut,-2,-7+ty,9,-14+ty);
        p.line(steel,4,-11+ty,11,-16+ty);
        p.line(glint,10,-15+ty,13,-17+ty);
        hand(1,-9+ty);hand(6,-12+ty);
    }else if(a==='recoil'){
        // 受击踉跄：枪口失控上挑
        p.line(walnut,lean-1,-6+ty,lean+7,-20+ty);
        p.line(steel,lean+4,-14+ty,lean+9,-23+ty);
        hand(lean+2,-11+ty);
    }else if(a==='throw'){
        p.line(walnut,-5,-6,-2,-20);p.line(steel,-3,-17,-1,-25);
        const handX=frame<2?-5:2+Math.round(dx*6),handY=frame<2?-21:-15+Math.round(dy*5);
        p.line(coat,1,-14,handX,handY);p.line(edge,1,-13,handX,handY+1);hand(handX,handY);
        if(frame<2){p.oval(ink,handX,handY-2,2,2);p.box('#bd9d6c',handX+1,handY-5);}
    }else if(loading){
        p.box(walnut,5,-18+ty,2,15);p.box(steel,5,-21+ty,1,12);p.box(brass,6,-11+ty);
        const arm=[-16,-17,-21,-23,-19,-14,-12,-15][frame%8];
        p.box(glint,6,arm-5+ty,1,11);p.line(coat,2,-13+ty,4,arm+1+ty);hand(5,arm+ty);
        p.line(edge,-2,-11+ty,4,-10+ty);hand(4,-10+ty);
    }else if(a==='run'){
        // 战术奔跑：双手斜持火枪护胸（枪口高抬）
        p.line(walnut,-3,-6+ty,7,-17+ty);p.line(steel,3,-13+ty,9,-20+ty);
        hand(1,-10+ty);hand(5,-14+ty);
    }else{
        p.line(walnut,-1,-5+ty,6,-19+ty);p.line(steel,3,-14+ty,8,-23+ty);
        p.line(glint,7,-21+ty,9,-25+ty);hand(2,-11+ty);
    }
}

function cavalry(p:Pixels,f:Faction,frame:number,moving:boolean,thrust:boolean,role=0){
    const [dark,coat,edge]=shades(f), g=moving?Math.floor(frame/2)%4:1;
    const frontFoot=moving?[[-3,-1],[3,-4],[7,-2],[1,0]][g]:[1,0];
    const rearFoot=moving?[[5,-2],[-2,0],[-6,-3],[1,-1]][g]:[-1,0];
    const bob=moving?[0,-1,-2,-2,-1,0,1,0][frame%8]:0;
    const pale=role===4 || (f && role===0);
    const hDark=pale?'#716e67':f?'#4a2c1c':'#362218', hMid=pale?'#b5b4a7':f?'#7e4e31':'#5e3d2b', hLit=pale?'#e3e0ce':f?'#ad754c':'#8a6045';

    p.line(ink,-9,-12+bob,-10+rearFoot[0]*.6,-5+bob);
    p.line(hDark,-8,-12+bob,-9+rearFoot[0]*.6,-5+bob);
    p.line(hDark,-9+rearFoot[0]*.6,-5+bob,-8+rearFoot[0],rearFoot[1]);
    p.box(ink,-9+rearFoot[0],rearFoot[1]-1,3,2);
    p.line(ink,8,-12+bob,9+frontFoot[0]*.6,-6+bob);
    p.line(hDark,7,-12+bob,8+frontFoot[0]*.6,-6+bob);
    p.line(hDark,8+frontFoot[0]*.6,-6+bob,9+frontFoot[0],frontFoot[1]);
    p.box(ink,8+frontFoot[0],frontFoot[1]-1,3,2);

    p.line(ink,-11,-15+bob,-19,-10+bob+(g%2?2:-1));
    p.line('#3f3229',-12,-14+bob,-18,-9+bob+(g%2?2:-1));
    p.line(ink,-12,-13+bob,-17,-7+bob+(g%2?2:-1));

    p.oval(ink,0,-13+bob,13,6);
    p.oval(hDark,0,-12+bob,12,5);
    p.oval(hMid,0,-13+bob,11,4);
    p.oval(hLit,2,-15+bob,8,2);
    p.box(hLit,-9,-15+bob,5,2);
    p.line(ink,7,-16+bob,11,-11+bob);
    p.box(gilt,9,-13+bob,2,1);

    p.line(ink,-7,-11+bob,-7-rearFoot[0]*.5,-5+bob);
    p.line(hLit,-6,-11+bob,-6-rearFoot[0]*.5,-5+bob);
    p.line(hMid,-6-rearFoot[0]*.5,-5+bob,-5-rearFoot[0],Math.min(0,rearFoot[1]+1));
    p.box(ink,-6-rearFoot[0],Math.min(0,rearFoot[1]+1)-1,3,2);
    p.line(ink,8,-11+bob,9-frontFoot[0]*.5,-6+bob);
    p.line(hLit,9,-11+bob,10-frontFoot[0]*.5,-6+bob);
    p.line(hMid,10-frontFoot[0]*.5,-6+bob,11-frontFoot[0],Math.min(0,frontFoot[1]+1));
    p.box(ink,10-frontFoot[0],Math.min(0,frontFoot[1]+1)-1,3,2);

    p.oval(ink,10,-18+bob,5,6);
    p.oval(hMid,10,-18+bob,4,5);
    p.line(hLit,11,-21+bob,12,-15+bob);
    p.box(ink,10,-25+bob,8,6);
    p.box(hMid,11,-24+bob,6,4);
    p.box(hLit,14,-23+bob,5,3);
    p.box(ink,18,-22+bob,2,3);
    p.box(ivory,17,-21+bob,2,2);
    p.line(ink,8,-23+bob,9,-15+bob);
    p.box(ink,11,-27+bob,2,3); p.box(hLit,12,-26+bob,1,2);
    p.box(ink,15,-23+bob,1,1);
    p.box(gilt,16,-20+bob,1,1);
    p.line(ink,3,-16+bob,16,-20+bob);

    p.box(ink,-9,-17+bob,14,8);
    p.box(dark,-8,-16+bob,12,6);
    p.box(coat,-7,-15+bob,10,4);
    p.box(edge,-6,-15+bob,4,2);
    p.box(gilt,-8,-10+bob,12,1);
    p.box(gilt,-7,-12+bob,2,1);
    p.box('#563925',-5,-17+bob,8,3);
    p.box(ivory,-2,-15+bob,4,4);
    p.box(ink,-2,-12+bob,5,7);
    p.box(boot,-1,-12+bob,3,5);
    p.box(steel,0,-6+bob,3,1);

    p.line(ink,-4,-24+bob,-13,-19+bob+(g%2?1:-2));
    p.line(dark,-4,-23+bob,-12,-18+bob+(g%2?1:-2));
    p.line(coat,-4,-22+bob,-11,-17+bob+(g%2?1:-2));
    p.line(edge,-5,-21+bob,-10,-16+bob+(g%2?1:-2));

    p.box(ink,-5,-25+bob,10,10);
    p.box(coat,-4,-24+bob,8,8);
    p.box(dark,-4,-22+bob,2,6);
    p.box('#5d6870',-2,-24+bob,6,7);
    p.box(steel,-1,-24+bob,5,6);
    p.box(glint,0,-23+bob,3,3);
    p.box(gilt,-4,-24+bob,2,2);
    p.box(ivory,-3,-17+bob,7,1);
    p.box(brass,0,-17+bob,2,1);

    p.box(hide,-2,-28+bob,5,4);
    p.box(skin,-1,-28+bob,4,3);
    p.box(ink,1,-28+bob,1,1);
    p.box('#9b3330',-1,-25+bob,3,1);
    p.box(ink,-4,-33+bob,9,5);
    p.box('#4e5860',-3,-32+bob,7,3);
    p.box(steel,-2,-32+bob,5,2);
    p.box(glint,-1,-32+bob,3,1);
    p.box(gilt,0,-34+bob,3,2);
    p.box(ink,-2,-29+bob,8,1);
    p.line(ink,-2,-33+bob,-9,-29+bob-(g%2));
    p.line(f?'#cc3930':'#262b30',-2,-32+bob,-8,-28+bob-(g%2));
    p.line(f?'#f0745d':'#4c5258',-3,-31+bob,-7,-27+bob-(g%2));

    p.box(coat,2,-23+bob,3,3);
    p.box(hide,3,-21+bob,3,2);
    p.box(skin,4,-21+bob,2,1);
    p.box(gilt,5,-22+bob,3,2);
    if(thrust){
        p.line(ink,7,-20+bob,21,-18+bob);
        p.line(steel,7,-21+bob,21,-19+bob);
        p.line(glint,10,-22+bob,22,-19+bob);
    }else{
        p.line(ink,7,-22+bob,15,-33+bob);
        p.line(steel,6,-22+bob,14,-33+bob);
        p.line(glint,9,-26+bob,15,-34+bob);
    }
    if(moving){p.box('#b5a97d',-15-g,-1,3,2);p.box('#d4c49a',-19-g,-3,2,2);}
}

function wheel(p:Pixels,x:number,y:number,frame:number){
    for(let i=0;i<8;i++){
        const theta=(i+frame/4)*circle/8;
        p.line('#6c4b2d',x,y,x+Math.cos(theta)*5.5,y+Math.sin(theta)*5.5);
        p.line('#a87948',x,y,x+Math.cos(theta)*4.5,y+Math.sin(theta)*4.5);
    }
    for(let i=0;i<44;i++){
        const theta=i*circle/44;
        p.box(ink,x+Math.cos(theta)*6.5,y+Math.sin(theta)*6.5);
        p.box(Math.sin(theta)<0?'#c99658':'#785134',x+Math.cos(theta)*5.5,y+Math.sin(theta)*5.5);
    }
    p.box(ink,x-2,y-2,5,5);p.box('#564131',x-1,y-1,3,3);p.box(gilt,x,y);
}

function crew(p:Pixels,f:Faction,x:number,y:number,role:number,frame:number,pushing:boolean){
    const [dark,coat,edge]=shades(f);
    const step=pushing?[-1,0,1,0][frame%4]:0, rise=pushing&&frame%2===1?-1:0, lean=pushing?2:0;
    const gx=x+lean, gy=y+rise;
    p.line('#a49e91',x-2,y-5,x-2-step,y-2);p.line('#a49e91',x-1,y-5,x-1-step,y-2);
    p.line(ivory,x+1,y-5,x+1+step,y-2);p.line(ivory,x+2,y-5,x+2+step,y-2);
    p.box(boot,x-2-step,y-2,2,2);p.box(ink,x-2-step,y,3,1);
    p.box(boot,x+1+step,y-2,2,2);p.box(ink,x+1+step,y,3,1);
    p.box(ink,gx-4,gy-14,8,8);
    p.box(dark,gx-4,gy-12,2,7);
    p.box(coat,gx-3,gy-14,6,7);
    p.box(edge,gx-2,gy-14,3,1);
    p.box(coat,gx-3,gy-7,3,2);p.box(dark,gx,gy-7,3,2);
    p.box(ivory,gx-3,gy-7,6,1);p.box(brass,gx,gy-7,1,1);
    p.line(ivory,gx-3,gy-14,gx+2,gy-8);
    p.line('#c2bca9',gx+2,gy-14,gx-3,gy-8);
    p.box(gilt,gx-3,gy-14,2,1);
    p.box(hide,gx-2,gy-18,5,4);
    p.box(skin,gx,gy-17,3,3);p.box(skin,gx+3,gy-16,1,1);p.box(ink,gx+1,gy-17,1,1);
    p.box('#9b3330',gx-1,gy-15,3,1);
    p.box(ink,gx-3,gy-22,6,5);
    p.box('#464449',gx-3,gy-22,5,1);
    p.box('#674f38',gx-3,gy-19,6,1);
    p.box(ink,gx-2,gy-18,7,1);
    p.box(gilt,gx+1,gy-20,1,1);
    p.box('#cf3e34',gx-2,gy-24,2,2);

    const beat=[0,1,2,1][frame%4];
    const hand=(hx:number,hy:number)=>{p.box(hide,hx-1,hy,3,2);p.box(skin,hx,hy,2,1);};
    if(pushing){
        p.line(coat,gx+1,gy-12,gx+6,gy-9);p.line(edge,gx+1,gy-11,gx+5,gy-9);
        hand(gx+5,gy-9);
    }else if(role===0){
        p.line(ink,gx-4,gy-5-beat,gx+10,gy-14-beat);
        p.line(walnut,gx-4,gy-6-beat,gx+10,gy-15-beat);
        p.box(ink,gx+7,gy-17-beat,5,4);
        p.box('#d8cbb0',gx+8,gy-16-beat,3,2);
        hand(gx+3,gy-10-beat);
    }else if(role===1){
        p.oval(ink,gx+5,gy-10+beat,3,3);
        p.oval('#3a4044',gx+5,gy-10+beat,2,2);
        p.box(glint,gx+4,gy-11+beat,1,1);
        hand(gx+2,gy-9+beat);
    }else{
        p.line(ink,gx+2,gy-7,gx+9,gy-13-beat);
        p.line('#8c6642',gx+2,gy-8,gx+9,gy-14-beat);
        p.box('#f27b2b',gx+9,gy-15-beat,2,2);
        p.box('#fff09a',gx+9,gy-15-beat,1,1);
        hand(gx+3,gy-9);
    }
}

function cannon(p:Pixels,f:Faction,a:BakerAction,frame:number,dx:number,dy:number,crewCount:number){
    const marching=a==='march'||a==='run'||a==='retreat'||a==='crewPush';
    const recoil=a==='recoil'||a==='crewFire'?[0,7,7,6,5,4,3,2,1][frame%9]:0;
    const x=-Math.round(recoil*dx),y=-Math.round(recoil*dy),wy=y-6;
    const pushing=marching||((a==='recoil'||a==='crewFire')&&frame>=3);
    if(crewCount>0)crew(p,f,-14,-5,0,frame,pushing);
    if(crewCount>1)crew(p,f,1,-8,1,frame,pushing);
    const rotation=marching?frame:recoil;
    wheel(p,x+2,wy-4,rotation);
    p.line(ink,x-18*dx,y-1-18*dy,x+5*dx,y-7+5*dy);
    p.line(ink,x-18*dx,y-4-18*dy,x+5*dx,y-10+5*dy);
    p.line(walnut,x-17*dx,y-2-17*dy,x+4*dx,y-8+4*dy);
    p.line('#b98c52',x-16*dx,y-3-16*dy,x+3*dx,y-9+3*dy);
    p.box(steel,x-15*dx,y-3-15*dy,2,2);
    const barrel=(from:number,to:number,thickness:number,col:string,offset=0)=>{
        const ax=x+dx*from-dy*offset,ay=y-10+dy*from+dx*offset;
        for(let i=0;i<thickness;i++)p.line(col,ax-dy*i,ay+dx*i,x+dx*to-dy*(offset+i),y-10+dy*to+dx*(offset+i));
    };
    barrel(-6,18,7,ink,-3);
    barrel(-5,17,5,'#573f28',-2);
    barrel(-5,17,3,'#b3833e',-1);
    barrel(-4,17,1,'#f4d88c',-1);
    for(const ring of [-4,2,10,16]){barrel(ring,ring+1,7,'#6e4d26',-3);barrel(ring,ring+1,2,'#f7df94',-3);}
    barrel(18,18,3,ink,-1);
    wheel(p,x-1,wy,rotation);
    if(crewCount>2)crew(p,f,-18,6,2,frame,marching);
    if(!marching){
        p.box(ink,-25,2,10,7);p.box('#563e2c',-24,3,8,5);p.box('#a87e4b',-24,3,8,2);
        p.box(gilt,-22,3,1,5);p.box(gilt,-18,3,1,5);
        p.box(ink,4,2,7,7);p.box('#62533f',5,3,5,5);p.box(steel,5,3,5,1);p.box('#9d9582',5,6,5,1);
    }
}

function heading(dx:number,dy:number){
    return ((Math.round(Math.atan2(dy,dx)*16/circle)%16)+16)%16;
}
export function bake(kind:Kind,f:Faction,a:BakerAction,dir:number,frame:number,role:number,crewCount:number,flash:boolean,flee=false):Result {
    const effAction:BakerAction=flee?'flee':a;
    const key=[kind,f,effAction,dir,frame,role,crewCount,Number(flash)].join('/');
    const known=cache.get(key);if(known)return known;
    const gun=kind==='field_cannon', mounted=kind==='cuirassier',band=kind==='bannerman';
    const art=document.createElement('canvas');
    art.width=gun?68:mounted?50:band?46:54;art.height=gun?58:mounted?44:band?47:44;
    const footX=Math.floor(art.width/2),footY=art.height-(gun?18:mounted?6:band?3:9);
    const c=art.getContext('2d')!;c.imageSmoothingEnabled=false;
    c.translate(footX,footY);
    const angle=dir*circle/16,dx=Math.cos(angle),dy=Math.sin(angle);
    if(dx<-.001){c.scale(-1,1);c.translate(-1,0);}
    const p=new Pixels(c);
    if(gun)cannon(p,f,effAction,frame,Math.abs(dx),dy,crewCount);
    else if(mounted)cavalry(p,f,frame,effAction==='march'||effAction==='run'||effAction==='charge'||effAction==='flee'||effAction==='gallop',effAction==='thrust'||effAction==='charge'||effAction==='slash',role);
    else{
        infantry(p,f,kind==='guard_grenadier',effAction,frame,Math.abs(dx),dy,band?(role===2?0:role):role===3?3:-1);
        if(band && role!==1){
            const flagImg=banner(f,frame);
            c.drawImage(flagImg,2,-36,flagImg.width,flagImg.height);
            if(role===2 && f){p.box('#a45338',10,-31,10,10);p.box(gilt,14,-28,2,4);p.box(gilt,12,-27,6,1);}
        }
    }
    if(mounted && role>0){
        if(role===2){p.line(walnut,3,-15,18,-36);p.line(gilt,4,-15,19,-36);for(let j=0;j<4;j++)p.box(j<2?'#bd4040':ivory,16-j,-33+j,7-j);}
        else if(role===4 || role===5 || role===3){p.box(ink,-5,-33,10,2);p.box(ink,-3,-35,6,3);p.box(gilt,1,-33,2);p.box(role===4?'#535a50':shades(f)[1],-4,-23,7,5);}
        else{p.box(f?'#233549':'#ac8549',-2,-24,6,6);p.box(gilt,-1,-24,3);}
    }else if(!gun && !band && effAction!=='die' && effAction!=='dieForward' && effAction!=='dieKneel' && effAction!=='knocked' && effAction!=='down' && effAction!=='getup'){
        if(role===3){
            c.clearRect(-5,-30,13,12);p.box(ink,-5,-21,11,2);p.box(ink,-2,-24,5,4);p.box(gilt,1,-22,2);
            p.box(gilt,-4,-14,3,2);
            if(effAction==='command'){
                const upCmd=frame===1||frame===2;
                p.line(glint,3,-12,upCmd?8:17,upCmd?-27:-14);p.box(brass,3,-12,3);
                if(upCmd)p.box(flameHot,8,-28,2,2);
            }else{
                p.line(glint,3,-11,effAction==='aim'||effAction==='run'||effAction==='charge'?16:10,effAction==='aim'||effAction==='run'||effAction==='charge'?-14:-23+(frame%3));
                p.box(brass,3,-12,3);
            }
        }else if(role===1 || role===2){
            const plume=f?'#66844d':role===1?'#d74d42':'#c8ba48';
            p.box(plume,-4,-26,2,6);p.box(plume,-3,-14,3,2);
            if(f && role===2){p.box(ink,-4,-23,8,5);p.box('#c9b9a0',-3,-24,3);p.box('#354f40',-4,-8,8,5);p.box('#976550',-2,-8,1,5);p.box('#84916c',-4,-6,8);}
            if(f && kind==='guard_grenadier'){p.box('#304b35',-3,-14,5,7);p.line('#9aa778',-2,-14,1,-9);}
        }
    }else if(gun && role>0){p.box(role===3?gilt:steel,-16,-19,4,2);p.box(ink,-17,-17,6);}
    if(band && role===1 && !f){p.box('#a75738',-3,-14,4,5);p.box(gilt,-3,-14,3);}
    if(flash){c.setTransform(1,0,0,1,0,0);c.globalCompositeOperation='source-atop';p.box('#e5b7a72e',0,0,art.width,art.height);}
    const result={art,footX,footY};cache.set(key,result);return result;
}

export function muzzleOffset(kind:Kind,dx:number,dy:number){
    const angle=heading(dx,dy)*circle/16,gun=kind==='field_cannon';
    const x=Math.cos(angle),y=Math.sin(angle);
    const shoulder=!gun&&Math.abs(y)>.85?(x<-.001?-4:4):0;
    return {x:(shoulder+x*(gun?17:14))*pixelScale,y:((gun?-10:-13)+y*(gun?17:14))*pixelScale};
}

export function drawUnitSprite(c:CanvasRenderingContext2D,u:Unit,tick:number,aimX:number,aimY:number,retreating=false,hitFlash=false,groundX=u.x,groundY=u.y) {
    const dir=heading(aimX||aimY?aimX:u.face,aimY);
    const gun=u.kind==='field_cannon', mounted=u.kind==='cuirassier', band=u.kind==='bannerman';
    const since=tick-(u.firedAt??-10000),throwAge=tick-(u.thrownAt??-10000);
    let action:BakerAction='stand',frame=0;
    if(!retreating&&u.pose==='bayonet'){
        action=u.moving?'charge':'thrust';
        frame=u.moving?Math.floor((u.marchDistance??tick)/3.5)%8:Math.floor(tick/5)%6;
    }else if(retreating||u.moving){
        action=retreating?'flee':'march';
        frame=Math.floor((u.marchDistance??tick)/(gun?2.4:mounted?7:4))%8;
    }else if(u.kind==='guard_grenadier'&&throwAge>=0&&throwAge<8){
        action='throw';frame=Math.min(3,Math.floor(throwAge/2));
    }else if(gun&&since>=0&&since<40){
        action='recoil';frame=since<1?0:Math.min(8,1+Math.floor((since-1)/5));
    }else if(!gun&&since>=0&&since<8){
        action='fire';frame=Math.min(3,Math.floor(since/2));
    }else if(!gun&&u.pose==='aim')action='aim';
    else if(u.pose==='reload'||u.pose==='kneel'||(gun&&u.cooldown>0)){
        action='load';frame=Math.floor((tick+u.id%4)/(gun?7:5))%(gun?4:8);
    }
    if(band&&action!=='flee')frame=Math.floor((tick+u.slot*3)/5)%6;
    const facing=gun||action==='aim'||action==='fire'||action==='charge'||action==='thrust'||action==='throw'?dir:
        Math.abs(Math.sin(dir*circle/16))>.80?(Math.sin(dir*circle/16)>0?4:12):Math.cos(dir*circle/16)>=0?0:8;
    const s=bake(u.kind,u.faction,action,facing,frame,band?u.slot%3:0,gun?(u.crew??3):0,hitFlash);
    c.drawImage(s.art,Math.round(groundX-s.footX*pixelScale),Math.round(groundY-u.z-s.footY*pixelScale),s.art.width*pixelScale,s.art.height*pixelScale);
}

// Shared by recruitment previews and tools that need a standalone frame.
export function sprite(k:Kind,f:Faction,pose:Unit['pose']|'braceNorth'|'braceSouth'|number='march1',flash=false){
    const frame=typeof pose==='number'?pose%4:pose==='march2'?2:0;
    const action:BakerAction=pose==='reload'||pose==='kneel'?'load':pose==='bayonet'?'charge':pose==='aim'||pose==='braceNorth'||pose==='braceSouth'?'aim':'march';
    return bake(k,f,action,pose==='braceNorth'?12:pose==='braceSouth'?4:0,frame,0,3,flash).art;
}
