import * as T from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type {SimWorld} from '../../sim/world';
import {toX,toZ,terrainHeight} from './terrain3d';

function sculpt(kind:'rider'|'wagon'|'brigade'|'corps',f:number){
    const parts:T.BufferGeometry[]=[],coat=f?'#954538':'#385a81',gold='#dfbd71';
    function part(g:T.BufferGeometry,col:string,x:number,y:number,z:number,sx:number,sy:number,sz:number,rx=0,rz=0){
        const shape=g.index?g.toNonIndexed():g;shape.deleteAttribute('uv');shape.scale(sx,sy,sz);shape.rotateX(rx);shape.rotateZ(rz);shape.translate(x,y,z);
        shape.computeVertexNormals();const colors=new Float32Array(shape.attributes.position.count*3),c=new T.Color(col);
        for(let i=0;i<colors.length;i+=3){colors[i]=c.r;colors[i+1]=c.g;colors[i+2]=c.b;}
        shape.setAttribute('color',new T.BufferAttribute(colors,3));parts.push(shape);
    }
    const box=(col:string,x:number,y:number,z:number,sx:number,sy:number,sz:number,rz=0)=>part(new T.BoxGeometry(),col,x,y,z,sx,sy,sz,0,rz);
    if(kind==='rider'){
        const horse='#79523d';box(horse,0,.95,0,1.55,.64,.55);
        box(horse,.69,1.25,0,.37,.81,.40,-.35);box(horse,.92,1.58,0,.60,.30,.35);
        for(const x of [-.52,.54])for(const z of [-.20,.20])box('#503c32',x,.43,z,.16,.83,.14,(x+z)*.17);
        box('#40362d',-.87,.91,0,.16,.66,.17,-.32);box('#593f30',-.03,1.31,0,.69,.15,.62);
        box(coat,-.06,1.62,0,.41,.55,.4);box('#f2d1a7',-.03,2.02,0,.30,.30,.29);
        box('#35363a',-.04,2.25,0,.36,.23,.32);box(gold,.08,1.57,.21,.07,.42,.035,-.4);
        box('#b68c58',-.27,1.44,.28,.31,.23,.14);box('#f5e3bf',-.27,1.54,.30,.23,.035,.08);
    }else if(kind==='wagon'){
        // 19 世纪复古木质双轮篷布弹药车（Caisson）：深胡桃木车厢 + 暗铁木辐双轮 + 亚麻旧帆布拱顶篷 + 极克制细窄阵营饰条
        const walnut='#4a3525',walnutLight='#5d432e',oakDark='#3b2a1d',iron='#2b2a28',rimWood='#6c5036';
        const linenTop='#c7bca0',linenSide='#b2a588',linenShade='#877c66';
        const trim=f?'#7a3a31':'#364d68';

        // 底盘纵梁、车轴与前后木围板
        box(oakDark,-0.12,.58,0,2.10,.14,1.08);
        box(iron,-0.15,.56,0,.12,.12,1.50); // 贯通铁木车轴
        box(walnut,-0.12,.84,0,1.94,.42,1.04); // 深胡桃木车厢主箱体
        box(walnutLight,-0.12,.90,-0.53,1.96,.09,.04); // 侧面木加强板条
        box(walnutLight,-0.12,.90,0.53,1.96,.09,.04);
        // 极克制的细窄阵营色饰条（仅沿两侧车厢下沿细线点缀，告别纯红纯蓝乐高方块）
        box(trim,-0.12,.76,-0.535,1.72,.055,.025);
        box(trim,-0.12,.76,0.535,1.72,.055,.025);
        // 车厢四角锻铁加固包边与底框护条
        for(const x of [-1.07,.83]){
            box(iron,x,.84,-.52,.07,.44,.07);
            box(iron,x,.84,.52,.07,.44,.07);
        }
        // 车内阴影衬底（从前后篷口微露深沉木箱感）
        box('#2d2219',-0.12,1.09,0,1.88,.10,.92);

        // 亚麻旧帆布拱顶篷（半圆柱拱顶沿 X 轴延展，前后带收口垂帘与深木篷骨）
        part(new T.CylinderGeometry(.53,.55,1.96,10,1,false,0,Math.PI),linenTop,-0.12,1.05,0,1,1,1,0,Math.PI/2);
        // 篷布下沿翻边与前后阴影布帘
        box(linenSide,-0.12,1.06,-.535,1.98,.11,.04);
        box(linenSide,-0.12,1.06,.535,1.98,.11,.04);
        part(new T.CylinderGeometry(.49,.49,.06,10,1,false,0,Math.PI),linenShade,-1.08,1.05,0,1,1,1,0,Math.PI/2);
        part(new T.CylinderGeometry(.49,.49,.06,10,1,false,0,Math.PI),linenShade,.84,1.05,0,1,1,1,0,Math.PI/2);
        // 3 道暗胡桃木篷布支撑箍骨
        for(const rx of [-0.74,-0.12,0.50]){
            part(new T.CylinderGeometry(.56,.56,.055,10,1,true,0,Math.PI),oakDark,rx,1.05,0,1,1,1,0,Math.PI/2);
        }

        // 左右两只大号 19 世纪暗铁木辐双轮（锻铁轮箍 + 风化橡木轮辋 + 8 根径向木辐条 + 铁包轮毂）
        for(const z of [-.66,.66]){
            part(new T.TorusGeometry(.54,.052,6,14),iron,-0.15,.58,z,1,1,1);
            part(new T.TorusGeometry(.47,.044,6,14),rimWood,-0.15,.58,z,1,1,1);
            part(new T.CylinderGeometry(.11,.11,.18,8),oakDark,-0.15,.58,z,1,1,1,Math.PI/2);
            part(new T.CylinderGeometry(.065,.065,.22,8),iron,-0.15,.58,z,1,1,1,Math.PI/2);
            for(let s=0;s<4;s++){
                box(rimWood,-0.15,.58,z,.94,.042,.042,(s*Math.PI)/4);
            }
        }

        // 前伸双辕杆、横牵引木与驻车支撑脚
        box(walnut,1.38,.56,-.32,1.05,.075,.075,-.06);
        box(walnut,1.38,.56,.32,1.05,.075,.075,-.06);
        box(oakDark,1.26,.57,0,.08,.07,.74);
        box(oakDark,1.02,.30,0,.065,.54,.065,.08);
    }else{
        box('#87754c',0,1.65,0,.05,3.3,.05);
        const n=kind==='corps'?2:1;
        for(let i=0;i<n;i++){
            const y=3.06-i*.36;
            const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,0,-.36,0,.8,-.16,0],3));
            part(g,i===0?gold:coat,0,y,0,1,1,1);
        }
    }
    return mergeGeometries(parts);
}
export class LogisticsView{
    private group=new T.Group();
    private batches=new Map<string,T.InstancedMesh>();
    private o=new T.Object3D();private material=new T.MeshStandardMaterial({vertexColors:true,roughness:0.9,metalness:0.08,side:T.DoubleSide});
    constructor(scene:T.Scene){scene.add(this.group);}
    private put(kind:'rider'|'wagon'|'brigade'|'corps',f:number,x:number,y:number,angle:number,scale:number){
        const key=kind+f;let b=this.batches.get(key);
        if(!b){b=new T.InstancedMesh(sculpt(kind,f),this.material,256);b.count=0;b.castShadow=true;b.receiveShadow=true;b.frustumCulled=false;this.group.add(b);this.batches.set(key,b);}
        if(b.count>=b.instanceMatrix.count)return;
        const px=toX(x),pz=toZ(y);this.o.position.set(px,terrainHeight(px,pz)+.03,pz);this.o.rotation.y=angle;this.o.scale.setScalar(scale);
        this.o.updateMatrix();b.setMatrixAt(b.count++,this.o.matrix);
    }
    update(w:SimWorld,opacity:number){
        const log=w.logistics;this.group.visible=opacity>.01;if(!this.group.visible)return;
        for(const b of this.batches.values())b.count=0;
        const combatCompanies=w.companies.filter(c=>c.line!==5).length;
        const hideMinimalSandboxWagons=w.scenario.mode==='sandbox'&&combatCompanies<=6;
        for(const c of log.couriers)this.put('rider',c.faction,c.x,c.y,-Math.atan2(c.dy,c.dx),1.15);
        if(!hideMinimalSandboxWagons){
            for(const v of log.wagons)if(!v.destroyed&&!(w.hasEldritch&&v.faction===1))this.put('wagon',v.faction,v.x,v.y,v.faction?Math.PI:0,.82);
        }
        for(const [kind,leaders] of [['brigade',log.brigades],['corps',log.corps]] as const)for(const c of leaders){
            const u=w.units[c.commanderId];if(u&&u.hp>0)this.put(kind,c.faction,u.x-4,u.y,0,kind==='corps'?1.22:1);
        }
        if(this.material.transparent!==(opacity<.99)){this.material.transparent=opacity<.99;this.material.needsUpdate=true;}
        this.material.opacity=opacity;
        for(const b of this.batches.values()){b.instanceMatrix.needsUpdate=true;b.visible=b.count>0;}
    }
}
