/**
 * 由士兵状态决定画哪个动作、哪一帧（任务书 23 第 0 步，原 spriteAtlas.ts:75～79）。
 *
 * 规则：死亡 → `die`；所在连溃逃 → `flee`；否则取 `u.pose`。
 * 图集里没有的动作按 `POSE_FALLBACK`（src/sim/poses.ts）回退，`down` 回退到 `die` 第一帧。
 * 另外给出撞飞（总则 6.2）的抬高量 `lift`（世界单位）和平面内旋转 `roll`（弧度）。
 *
 * 只读 sim 状态，不改 sim；不使用随机数。
 */
import {PACE} from '../../sim/scale';
import type {Company,Soldier} from '../../sim/arenaTypes';
import {resolveMotion,type Motion} from '../../sim/poses';

/** motionFor 需要的图集信息（soldierSheets.ts 的 Sheet 满足这个结构）。 */
export interface MotionSheet {counts:Partial<Record<Motion,number>>|Record<string,number>;fallback:boolean}
export interface MotionFrame {motion:Motion;fr:number;lift:number;roll:number}

/** 每个士兵上一次画的（回退后的）动作和开始的 tick，用于"从动作开始算帧"。 */
interface Track {motion:Motion;since:number}
const tracks=new WeakMap<Soldier,Track>();

/** 立绘上一个站立身高对应的世界单位（用于把 `air` 的身高单位换成抬高量）。 */
export const bodyHeight=(fallback:boolean)=>fallback?.055*46:.074*44;

const has=(sheet:MotionSheet)=>(m:Motion)=>((sheet.counts as Record<string,number>)[m]??0)>0;

export function motionFor(u:Soldier,c:Company,tick:number,sheet:MotionSheet):MotionFrame{
    const counts=sheet.counts as Record<string,number>;
    const wanted:Motion=u.hp<=0?'die':u.downUntil!==undefined?u.pose:c.status==='rout'?'flee':u.pose;
    const {motion,pin}=resolveMotion(wanted,has(sheet));
    let t=tracks.get(u);
    if(!t){t={motion,since:tick};tracks.set(u,t);}
    else if(t.motion!==motion){t.motion=motion;t.since=tick;}
    const n=counts[motion];
    let phase:number;
    if(pin>=0)phase=pin;
    else if(motion==='kneel')phase=Math.min(3,(tick-t.since)/2);
    else if(motion==='die')phase=(tick-u.diedAt)/2;
    else if(motion==='march'||motion==='run'||motion==='flee')phase=u.stride*n/PACE.strideLength;
    else if(motion==='load'||motion==='kneelLoad')phase=(tick-u.firedAt)/8;
    else if(motion==='recoil')phase=wanted==='knocked'?(tick-t.since)/2:(tick-u.firedAt)/2;
    else phase=(tick+u.id)/5;
    const fr=Math.max(0,Math.floor(phase))%n;
    // 撞飞：按离地高度抬起立绘，沿水平速度方向（画面左右）轻微倾斜，离地越高越斜。
    const air=Math.max(0,u.air??0);
    let lift=0,roll=0;
    if(air>0){
        lift=air*bodyHeight(sheet.fallback);
        const vx=u.knockVx??0,vy=u.knockVy??0,speed=Math.hypot(vx,vy);
        if(speed>1e-3)roll=-(vx/speed)*.35*Math.min(1,air/.3);
    }
    return {motion,fr,lift,roll:u.impactRoll ?? (u.pose==='rear' && u.rearUntil!==undefined?u.face*.35:roll)};
}
