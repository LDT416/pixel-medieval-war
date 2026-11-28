/**
 * 任务书 23 第 0 步：动作接口单元测试（不需要浏览器）。
 * 用法：node tests/poses.mjs
 *
 * 检查项：
 *  1. arenaTypes.ts 的 Action 与 poses.ts 的 ACTIONS 一致（编译期已双向校验，这里再核对总则 6.1 的 27 个取值）。
 *  2. POSE_FALLBACK 与总则 6.1 表的"后备"列逐项一致。
 *  3. 对两套现有图集（旧像素回退图集、W5 烘焙图集 public/art/soldiers/regiments.json）的动作表，
 *     把每一种 Action 设到士兵上（再加上 hp<=0、连溃逃两种状态），motionFor 给出的动作必须在图集里、帧号在 [0, 帧数) 内、
 *     对应的图集格子存在。
 *  4. down → die 第 0 帧；knocked + air 有抬高和倾斜；air 为 0 或未设时不抬高。
 */
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';

const code=(await build({stdin:{contents:"export * from './src/sim/poses'; export * from './src/client/renderer3d/motionFor';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false})).outputFiles[0].text;
const {ACTIONS,POSE_FALLBACK,LEGACY_MOTIONS,motionFor}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));

const spec={stand:null,march:null,run:null,present:'aim',aim:null,fire:'recoil',load:null,kneel:null,kneelLoad:null,kneelAim:'kneel',kneelFire:'kneel',
    charge:'run',thrust:null,parry:'thrust',recoil:null,flee:null,knocked:'recoil',down:'die',getup:'kneel',command:'aim',
    gallop:'run',slash:'thrust',rear:'stand',crewLoad:'load',crewLay:'aim',crewFire:'recoil',crewPush:'march'};
assert.deepEqual([...ACTIONS].sort(),Object.keys(spec).sort(),'ACTIONS 与总则 6.1 表一致');
for(const [a,f] of Object.entries(spec)){
    if(f===null)assert.ok(LEGACY_MOTIONS.includes(a),a+' 是现有图集动作');
    else assert.equal(POSE_FALLBACK[a],f,a+' 的后备动作');
}
// 回退目标本身必须能落到现有图集里（不会出现环或悬空）。
for(const a of Object.keys(POSE_FALLBACK)){let m=a;for(let i=0;i<8&&!LEGACY_MOTIONS.includes(m);i++)m=POSE_FALLBACK[m];assert.ok(LEGACY_MOTIONS.includes(m),a+' 回退可终止');}

const baked=JSON.parse(readFileSync('public/art/soldiers/regiments.json','utf8'));
const sheets={
    'fallback':{fallback:true,motions:[...LEGACY_MOTIONS],counts:[6,8,8,6,8,6,8,6,8,4,4]},
    'baked':{fallback:false,motions:baked.motions,counts:baked.counts},
};
let checked=0;
for(const [name,s] of Object.entries(sheets)){
    const counts=Object.fromEntries(s.motions.map((m,i)=>[m,s.counts[i]]));
    const sheet={fallback:s.fallback,counts};
    let id=0;
    for(const status of ['steady','rout'])for(const hp of [1,0])for(const pose of ACTIONS)for(const tick of [0,1,7,33,400]){
        const u={id:id++,hp,pose,stride:tick*1.7,firedAt:tick-5,diedAt:tick-3,air:0};
        const r=motionFor(u,{status},tick,sheet);
        assert.ok(counts[r.motion]>0,`${name}: ${pose} → ${r.motion} 不在图集里`);
        assert.ok(Number.isInteger(r.fr)&&r.fr>=0&&r.fr<counts[r.motion],`${name}: ${pose} 帧号 ${r.fr} 越界`);
        if(hp<=0)assert.equal(r.motion,'die');else if(status==='rout')assert.equal(r.motion,'flee');
        else if(LEGACY_MOTIONS.includes(pose))assert.equal(r.motion,pose,'现有动作不回退');
        assert.ok(Number.isFinite(r.lift+r.roll)&&r.lift===0&&r.roll===0,'在地上不抬高');
        checked++;
    }
    const down=motionFor({id:1,hp:1,pose:'down',stride:0,firedAt:0,diedAt:0},{status:'steady'},90,sheet);
    assert.deepEqual([down.motion,down.fr],['die',0],name+': down 用 die 第一帧');
    const knocked=motionFor({id:2,hp:1,pose:'knocked',stride:0,firedAt:0,diedAt:0,air:.6,knockVx:300,knockVy:-40},{status:'steady'},12,sheet);
    assert.ok(knocked.lift>0&&knocked.roll<0&&Math.abs(knocked.roll)<=.35,name+': 撞飞抬高并向运动方向倾斜');
    const left=motionFor({id:3,hp:1,pose:'knocked',stride:0,firedAt:0,diedAt:0,air:.6,knockVx:-300,knockVy:0},{status:'steady'},12,sheet);
    assert.ok(left.roll>0,name+': 向左飞时反向倾斜');
}
console.log(`poses ok: ${ACTIONS.length} actions, ${checked} motionFor cases on fallback+baked atlases`);
