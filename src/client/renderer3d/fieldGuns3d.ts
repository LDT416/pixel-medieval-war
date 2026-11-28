import {gunMaterials} from './ordnanceMaterials';
import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import type {SimWorld} from '../../sim/world';
import {toX,toZ,terrainHeight,normalAt} from './terrain3d';

// Original low-poly silhouettes after the Musée de l’Armée Gribeauval collection.
// https://www.musee-armee.fr/collections/explorer-les-collections/portofolios/le-systeme-gribeauval.html
const bronze=0xa88148, brass=0xcfac65, iron=0x363733, dark=0x282b26;
const axis=new T.Vector3(0,1,0);
type Point=[number,number,number];

class Parts {
    pieces:T.BufferGeometry[][]=[[],[],[]];
    constructor(private woodColors:readonly number[]){}
    add(g:T.BufferGeometry,color:number){
        const geo=g.index?g.toNonIndexed():g;

        const rgb=new T.Color(color), count=geo.getAttribute('position').count;
        const colors=new Float32Array(count*3);
        for(let i=0;i<colors.length;i+=3)rgb.toArray(colors,i);
        if(!geo.hasAttribute('color'))geo.setAttribute('color',new T.BufferAttribute(colors,3));
        const index=this.woodColors.includes(color)?0:color===bronze || color===brass?1:2;
        this.pieces[index].push(geo);
        if(geo!==g)g.dispose();
    }
    rod(a:Point,b:Point,r:number,color:number,r2=r,segments=8){
        const start=new T.Vector3(...a),end=new T.Vector3(...b),dir=end.clone().sub(start);
        const g=new T.CylinderGeometry(r2,r,dir.length(),segments);
        g.applyQuaternion(new T.Quaternion().setFromUnitVectors(axis,dir.normalize()));
        const mid=start.lerp(end,.5);g.translate(mid.x,mid.y,mid.z);this.add(g,color);
    }
    block(x:number,y:number,z:number,w:number,h:number,d:number,color:number){
        this.add(new T.BoxGeometry(w,h,d).translate(x,y,z),color);
    }
    finish(){
        const surfaces=this.pieces.map(parts=>mergeGeometries(parts)!);
        const g=mergeGeometries(surfaces,true)!;
        for(const p of [...surfaces,...this.pieces.flat()])p.dispose();
        return g;
    }
}

function carriage(faction:number,short:boolean){
    const wood=faction?0x71818a:0x626d43, spoke=faction?0x89949a:0x828652;
    const s=new Parts([wood,spoke,0x8c6845]);
    const radius=.70, axle=.06, height=radius;
    // Two shaped cheeks taper into a low, narrow trail.
    for(const side of [-1,1]){
        const shape=new T.Shape();shape.moveTo(-1.78,.05);shape.lineTo(-1.75,.22);
        shape.lineTo(-.55,.72);shape.lineTo(-.28,.92);shape.lineTo(.34,.91);
        shape.lineTo(.40,.69);shape.lineTo(-.60,.47);shape.closePath();
        const cheek=new T.ExtrudeGeometry(shape,{depth:.11,bevelEnabled:false});
        cheek.translate(0,0,side*.23-.055);s.add(cheek,wood);
        // Iron straps on the cheeks, visible through the spokes from either side.
        for(const [x,y] of [[.19,.77],[-.51,.63],[-1.39,.24]]){
            s.block(x,y,side*.294,.073,.15,.024,iron);
            s.rod([x,y,side*.30],[x,y,side*.319],.029,brass,.029,6);
        }
        const z=side*.68;
        // A flat iron tyre encloses six fitted wooden segments. The hub is dished outward.
        const ring=(inner:number,outer:number,width:number,offset:number,col:number)=>{
            const wall=new T.LatheGeometry([[inner,-width/2],[outer,-width/2],[outer,width/2],[inner,width/2],[inner,-width/2]]
                .map(([r,h])=>new T.Vector2(r,h)),36);
            wall.rotateX(Math.PI/2);wall.translate(axle,height,z+offset);s.add(wall,col);
        };
        ring(radius-.031,radius,.135,0,iron);ring(radius-.12,radius-.03,.122,0,wood);
        for(let j=0;j<12;j++){
            const angle=j*Math.PI/6,dx=Math.cos(angle),dy=Math.sin(angle);
            const at=(r:number,offset:number):Point=>[axle+dx*r,height+dy*r,z+offset*side];
            s.rod(at(.09,.055),at(.29,.034),.050,spoke,.040,8);
            s.rod(at(.29,.034),at(.61,0),.040,spoke,.034,8);
            if(j%2===0){
                const seam=new T.BoxGeometry(.086,.012,.127);seam.rotateZ(angle);
                seam.translate(axle+dx*.62,height+dy*.62,z);s.add(seam,iron);
            }
            s.rod(at(.632,.061),at(.632,.073),.012,iron,.012,8);
        }
        s.rod([axle,height,z-.11],[axle,height,z+.11],.14,wood);
        ring(.11,.149,.037,side*.073,iron);
        s.rod([axle,height,z+side*.11],[axle,height,z+side*.17],.102,iron,.087,12);
        s.rod([axle-.038,height-.071,z+side*.17],[axle+.038,height+.071,z+side*.17],.016,brass);
    }
    s.rod([axle,height,-.71],[axle,height,.71],.085,iron);
    s.block(-1.60,.14,0,.28,.12,.60,iron); s.block(-.79,.43,0,.18,.14,.48,wood);
    // A turned exterior and a recessed, dark muzzle. Local +X points forward.
    const nose=short?.79:1.33, base=short?.235:.183, end=short?.235:.14;
    const profile=[[-.55,.015],[-.49,.09],[-.41,.09],[-.36,base],[-.27,base*1.14],[-.21,base],
        [.02,base],[.05,base*1.08],[.10,base],[nose*.68,end],[nose*.88,end],[nose*.95,end*1.24],
        [nose,end*1.24],[nose,end*.72],[nose-.16,end*.65],[nose-.17,.001]];
    const barrel=new T.LatheGeometry(profile.map(([x,r])=>new T.Vector2(r,x)),36);
    // The last two profile spans form the shadowed interior of the visible muzzle.
    const colors=new Float32Array(barrel.getAttribute('position').count*3);
    const uv=barrel.getAttribute('uv');
    const exterior=new T.Color(bronze), soot=new T.Color(0x201d17);
    for(let i=0;i<colors.length/3;i++){
        const ring=i%profile.length;
        uv.setXY(i,uv.getX(i)*1.5,(profile[ring][0]+.55)*2.2);
        (ring>=profile.length-3?soot:exterior).toArray(colors,i*3);
    }
    barrel.setAttribute('color',new T.BufferAttribute(colors,3));
    barrel.rotateZ(-Math.PI/2+(short?.24:.045));barrel.translate(axle,.98,0);s.add(barrel,bronze);
    const tilt=short?.24:.045;
    const pt=(x:number):Point=>[axle+Math.cos(tilt)*x,.98+Math.sin(tilt)*x,0];
    s.rod(pt(nose-.145),pt(nose-.141),end*.69,dark);
    for(const x of [-.26,.065])s.rod(pt(x),pt(x+.027),base*1.09,brass);
    const muzzleCollar=short?end*1.16:end*1.19;
    s.rod(pt(nose*.965),pt(nose*.975),muzzleCollar,brass,muzzleCollar,32);
    s.rod(pt(-.53),pt(-.49),.067,bronze,.085,18);
    s.rod([axle,.91,-.32],[axle,.91,.32],.083,bronze);
    // Raised carrying handles and collars frame the breech.
    for(const side of [-1,1]){
        const z=side*.087,handle=new T.CatmullRomCurve3([
            new T.Vector3(-.20,1.12,z),new T.Vector3(-.19,1.23,z),new T.Vector3(-.12,1.27,z),
            new T.Vector3(-.047,1.25,z),new T.Vector3(.015,1.16,z)]);
        s.add(new T.TubeGeometry(handle,14,.028,8,false),brass);
        const strap=new T.TorusGeometry(.092,.019,7,18,Math.PI);
        strap.translate(axle,.915,side*.245);s.add(strap,iron);
    }
    for(const [x,r] of [[-.31,base*1.08],[-.19,base*1.02],[nose*.75,end*1.055]]){
        s.rod(pt(x),pt(x+.013),r,brass,r,24);
    }
    // Trail fittings and the stowed wooden staff are visible between and behind the wheels.
    s.block(-.97,.355,0,.14,.145,.48,wood);
    const eye=new T.TorusGeometry(.068,.019,7,18);eye.rotateX(Math.PI/2);
    eye.translate(-1.82,.11,0);s.add(eye,iron);
    s.rod([-1.61,.26,-.35],[.28,.75,-.35],.025,0x8c6845,.025);
    for(const x of [-1.31,-.70]){
        const y=.26+(x+1.61)*.26;s.block(x,y,-.35,.046,.082,.077,iron);
    }
    return s.finish();
}

// A batch per silhouette. All wheels and fittings of a gun share a single draw.
export class FieldGuns3d{
    private batches=new Map<string,T.InstancedMesh>();
    private o=new T.Object3D();
    private normal=new T.Vector3();
    private tilt=new T.Quaternion();
    private yaw=new T.Quaternion();
    private materials=gunMaterials();
    constructor(private scene:T.Scene){}
    private put(key:string,geometry:()=>T.BufferGeometry,x:number,z:number,aim:number){
        let mesh=this.batches.get(key);
        if(!mesh || mesh.count===mesh.instanceMatrix.count){
            const old=mesh;
            mesh=new T.InstancedMesh(old?.geometry??geometry(),this.materials,old?old.count*2:32);
            mesh.count=old?.count??0;mesh.name=key;
            mesh.castShadow=mesh.receiveShadow=true;mesh.frustumCulled=false;
            mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
            if(old){mesh.instanceMatrix.array.set(old.instanceMatrix.array);this.scene.remove(old);old.dispose();}
            this.scene.add(mesh);this.batches.set(key,mesh);
        }
        const o=this.o;o.position.set(x,terrainHeight(x,z),z);
        this.tilt.setFromUnitVectors(axis,normalAt(x,z,this.normal));
        this.yaw.setFromAxisAngle(axis,-aim);
        o.quaternion.copy(this.tilt).multiply(this.yaw);o.updateMatrix();
        mesh.setMatrixAt(mesh.count++,o.matrix);
    }
    draw(w:SimWorld,alpha:number,opacity:number){
        for(const b of this.batches.values())b.count=0;
        if(opacity<=.005)return;
        for(const m of this.materials){m.opacity=opacity;m.transparent=opacity<.995;}
        for(const c of w.companies){
            if(!c.gunCount)continue;
            for(const u of c.members){
                if(u.hp<=0 || u.gunId!==undefined)continue;
                let x=toX(u.px+(u.x-u.px)*alpha),z=toZ(u.py+(u.y-u.py)*alpha);
                const age=w.tick+alpha-u.firedAt;
                const kick=age>=0 && age<14?.16*Math.sin(Math.PI*Math.min(age/2,1)/2)*Math.max(0,1-age/14):0;
                x-=Math.cos(u.aim)*kick;z-=Math.sin(u.aim)*kick;
                const short=c.variant==='howitzer';
                this.put('gun-'+u.faction+'-'+short,()=>carriage(u.faction,short),x,z,u.aim);
            }
        }
        for(const b of this.batches.values())if(b.count)b.instanceMatrix.needsUpdate=true;
    }
}
