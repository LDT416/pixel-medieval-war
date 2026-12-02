import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import { sheet } from './campaignMap3dTerrain';
import { canvasTexture } from './campaignMap3dTextures';

export const finish=(color: string,metalness=.08,roughness=.76)=>new T.MeshStandardMaterial({color,metalness,roughness});
export function part(parent: T.Object3D, geo: T.BufferGeometry, mat: T.Material, x=0,y=0,z=0) {
  const item=new T.Mesh(geo,mat);
  item.position.set(x,y,z);
  item.castShadow=item.receiveShadow=true;
  parent.add(item);
  return item;
}
export function box(g: T.Object3D,m: T.Material,w: number,h: number,d: number,x=0,y=0,z=0) {
  return part(g,new T.BoxGeometry(w,h,d),m,x,y,z);
}
export function turned(g: T.Object3D, m: T.Material, profile: number[][], x=0,y=0,z=0) {
  return part(g,new T.LatheGeometry(profile.map(([r,h])=>new T.Vector2(r,h)),24),m,x,y,z);
}
export function rod(g: T.Object3D,m: T.Material,a: number[],b: number[],r: number,rTip=r,sides=10) {
  const p=new T.Vector3(...a),q=new T.Vector3(...b),dir=q.clone().sub(p);
  const mesh=part(g,new T.CylinderGeometry(rTip,r,dir.length(),sides),m);
  mesh.position.copy(p).lerp(q,.5);
  mesh.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),dir.normalize());
  return mesh;
}

// Bake a stationary collection into one draw per finish. Source meshes never reach a GL context.
export function batch(group: T.Group) {
  const batches=new Map<T.Material,T.BufferGeometry[]>();
  group.updateMatrixWorld(true);
  const inverse=group.matrixWorld.clone().invert();
  group.traverse(obj=>{
    if (!(obj instanceof T.Mesh)) return;
    const geometry=obj.geometry.index ? obj.geometry.toNonIndexed() : obj.geometry.clone();
    geometry.applyMatrix4(inverse.clone().multiply(obj.matrixWorld));
    const list=batches.get(obj.material) ?? [];
    list.push(geometry);
    batches.set(obj.material,list);
    obj.geometry.dispose();
  });
  group.clear();
  for (const [material,geometries] of batches) {
    const merged=mergeGeometries(geometries)!;
    part(group,merged,material);
    geometries.forEach(g=>g.dispose());
  }
  return group;
}

// Immutable vertex data only. Restoring a batch allocates new GL-facing geometry
// and attributes, so closing one scene never invalidates another scene's cache.
type CastMesh = { finish: number; attributes: [string, T.TypedArray, number][]; sphere: T.Sphere };
const castings = new Map<string, CastMesh[]>();
export function castBatch(key: string, group: T.Group, finishes: T.Material[], sculpt: () => void) {
  const stored = castings.get(key);
  if (stored) {
    for (const cast of stored) {
      const geometry = new T.BufferGeometry();
      for (const [name, data, size] of cast.attributes) geometry.setAttribute(name, new T.BufferAttribute(data, size));
      geometry.boundingSphere = cast.sphere.clone();
      part(group, geometry, finishes[cast.finish]);
    }
    return;
  }
  sculpt();
  batch(group);
  castings.set(key, group.children.map(obj => {
    const mesh = obj as T.Mesh<T.BufferGeometry,T.Material>;
    mesh.geometry.computeBoundingSphere();
    return {finish: finishes.indexOf(mesh.material), sphere: mesh.geometry.boundingSphere!,
      attributes: Object.entries(mesh.geometry.attributes).map(([name, a]) => [name, a.array, a.itemSize])};
  }));
}

let woodPixels: {grain: HTMLCanvasElement; relief: HTMLCanvasElement} | undefined;
function walnut() {
  if (!woodPixels) {
    const w=1024,h=256,grain=sheet(w,h),relief=sheet(w,h);
    const ctx=grain.getContext('2d')!,rc=relief.getContext('2d')!;
    const a=ctx.createImageData(w,h),b=rc.createImageData(w,h);
    for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
      const u=x/w*Math.PI*2, v=y/h*Math.PI*2;
      const knot=Math.sin(v+u+Math.sin(u)*.7);
      const growth=y*.25+3.2*Math.sin(u+knot)+1.5*Math.sin(2*u-v)+.75*Math.sin(v*3+u);
      const fiber=Math.sin(growth*4+.4*Math.sin(u*7))*.09+Math.sin(growth)*.27;
      const grainValue=.49+fiber;
      const i=(y*w+x)*4;
      a.data.set([41+grainValue*37,25+grainValue*23,17+grainValue*16,255],i);
      const value=105+grainValue*94;
      b.data.set([value,value,value,255],i);
    }
    ctx.putImageData(a,0,0); rc.putImageData(b,0,0);
    woodPixels={grain,relief};
  }
  const map=canvasTexture(woodPixels.grain), bump=canvasTexture(woodPixels.relief,false);
  for (const t of [map,bump]) t.wrapS=t.wrapT=T.RepeatWrapping;
  return new T.MeshStandardMaterial({map,bumpMap:bump,roughnessMap:bump,bumpScale:.035,metalness:.08,roughness:.94});
}

// Mitred rails, each face has grain running along its length.
function moulding(group: T.Group,mat: T.Material,profile: number[][]) {
  const positions: number[]=[],uvs: number[]=[];
  for (let k=1;k<profile.length;k++) for(let side=0;side<4;side++) {
    const corner=(j: number,i: number)=>{
      const [margin,y]=profile[j], sx=[-1,1,1,-1],sz=[-1,-1,1,1];
      return [sx[i%4]*(80+margin),y,sz[i%4]*(50+margin)];
    };
    const a=corner(k-1,side),b=corner(k-1,side+1),c=corner(k,side+1),d=corner(k,side);
    const repeat=side%2?2.6:4;
    positions.push(...a,...b,...d,...b,...c,...d);
    uvs.push(0,0,repeat,0,0,.85,repeat,0,repeat,.85,0,.85);
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));
  g.computeVertexNormals();
  mat.side=T.DoubleSide;
  part(group,g,mat);
}
function plaque() {
  const c=sheet(1024,96),ctx=c.getContext('2d')!;
  const grad=ctx.createLinearGradient(0,0,c.width,35);
  grad.addColorStop(0,'#806940');grad.addColorStop(.45,'#C3A972');grad.addColorStop(1,'#968056');
  ctx.fillStyle=grad; ctx.fillRect(0,0,1024,96);
  for(let i=0;i<96;i+=2) {
    ctx.fillStyle='rgba(66,47,31,.08)';ctx.fillRect(0,i,1024,1);
  }
  ctx.strokeStyle='#6F5A38';ctx.strokeRect(8,7,1008,82);ctx.strokeRect(12,11,1000,74);
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='38px Georgia';
  ctx.fillStyle='#E3CF9F';ctx.fillText("CARTE MILITAIRE D’EUROPE  ·  1815",512,51);
  ctx.fillStyle='#40321E';ctx.fillText("CARTE MILITAIRE D’EUROPE  ·  1815",512,49);
  return canvasTexture(c);
}

export function imperialTable(scene: T.Scene) {
  const desk=new T.Group();
  const wood=walnut(),brass=finish('#B69557',.57,.44),aged=finish('#786342',.43,.57);
  const dark=finish('#241710'),wax=finish('#D9C9A6'),iron=finish('#4A4F52',.5);
  const inscription=new T.MeshStandardMaterial({map:plaque(),metalness:.28,roughness:.55});
  const candles=[[-84,51,5.1],[81,-54,5.8]];
  for(const m of [wood,brass,aged])m.side=T.DoubleSide;
  castBatch('imperial-table',desk,[wood,brass,aged,dark,wax,iron,inscription],()=>{
  box(desk,wood,186,3,126,0,-7.7);
  box(desk,dark,182,5.8,122,0,-4.5);
  box(desk,wood,160.2,.9,100.2,0,-1.00);
  moulding(desk,wood,[[0,-.57],[0,.21],[.7,.65],[1.65,.68],[2,.23],[2.8,.22],[3.3,.58],[9.5,.61],[10.15,.89],[11.45,.85],[12.1,.08],[12.1,-1.1],[11.4,-1.6],[11.55,-2.22],[10.8,-2.62],[10.8,-5.8],[11.5,-6.15]]);
  moulding(desk,brass,[[.27,.46],[.5,.70],[.79,.71]]);
  moulding(desk,aged,[[2.25,.26],[2.54,.32],[2.79,.26]]);
  moulding(desk,brass,[[9.8,.73],[10.06,.92],[10.3,.94]]);
  moulding(desk,aged,[[11.45,-1.58],[11.56,-1.74],[11.54,-1.91]]);
  for (const s of [-1,1]) {
    for(let i=-72;i<=72;i+=12) rivet(i,s*59.5,.72,.22);
    for(let j=-38;j<=38;j+=9.5) rivet(s*89.3,j,.72,.22);
    for(const t of [-1,1]) {
      const corner=new T.Group();corner.position.set(s*91,.91,t*61);
      corner.scale.set(-s,1,-t);
      const shape=new T.Shape();
      shape.moveTo(0,0);shape.lineTo(12,0);shape.quadraticCurveTo(12,1.8,10,2);
      shape.lineTo(5,2);shape.quadraticCurveTo(2,2,2,5);shape.lineTo(2,10);shape.quadraticCurveTo(1.7,12,0,12);shape.closePath();
      const bracket=part(corner,new T.ExtrudeGeometry(shape,{depth:.17,bevelThickness:.1,bevelSize:.13,bevelSegments:2}),brass);
      bracket.rotation.x=Math.PI/2;
      desk.add(corner);
      for(const [dx,dz] of [[1,1],[9,.9],[.9,9]]) rivet(s*(91-dx),t*(61-dz),1.05,.30);
    }
  }
  function rivet(x: number,z: number,y: number,r: number) {
    const pin=part(desk,new T.SphereGeometry(r,10,6),brass,x,y,z);
    pin.scale.y=.5;
  }

  box(desk,aged,36,.46,3.65,0,.82,55.8);
  const plate=part(desk,new T.PlaneGeometry(35.6,3.35),inscription,0,1.064,55.8);
  plate.rotation.x=-Math.PI/2;
  rivet(-17.1,55.8,1.11,.28);rivet(17.1,55.8,1.11,.28);

  for(const [x,z,h] of candles) {
    turned(desk,brass,[[0,0],[2.5,0],[2.7,.22],[2.65,.52],[2,.68],[1.5,1],[.72,1.28],[.55,1.7],[.85,2],[.8,2.35],[.48,2.55],[.35,3.8],[.58,4.12],[.62,4.42],[1.48,4.62],[1.55,4.85],[.72,4.92],[.68,5.55],[0,5.55]],x,.7,z);
    turned(desk,wax,[[0,0],[.49,0],[.53,.3],[.48,h-.19],[.38,h],[.15,h-.12],[0,h-.11]],x,6.05,z);
    rod(desk,dark,[x,5.98+h,z],[x+.05,6.35+h,z],.07);
  }

  // Brass dividers, hinged at the north rail, with blued steel tips.
  for(const tip of [[34,-53],[45,-53]]) {
    rod(desk,brass,[39,1.05,-59],[tip[0],1.02,tip[1]],.36,.17);
    rod(desk,iron,[tip[0],1.02,tip[1]],[tip[0]+(tip[0]-39)*.27,.77,-51.25],.17,.035);
  }
  rivet(39,-59,1.21,.56);
  turned(desk,brass,[[0,0],[1.15,0],[1.2,.45],[.77,.82],[.59,.9]],62,.65,55);
  turned(desk,wood,[[.56,0],[.48,.75],[.88,1.8],[.82,2.9],[.58,3.2],[0,3.32]],62,1.52,55);
  const scroll=new T.Group();scroll.position.set(-54,1.88,56);scroll.rotation.y=-.14;desk.add(scroll);
  rod(scroll,wax,[-5,0,0],[5,0,0],1.22,1.24,32);
  for(const end of [-1,1]) for(let i=1;i<=4;i++){
    const spiral=part(scroll,new T.TorusGeometry(i*.23,.043,5,28),aged,end*5.03,0,0);
    spiral.rotation.y=Math.PI/2;
  }
  for(const x of [-.24,.05,.33]) part(scroll,new T.TorusGeometry(1.24,.13,7,30),aged,x,0,0).rotation.y=Math.PI/2;
  });
  scene.add(desk);
  const flames: T.Mesh[]=[], lights: T.PointLight[]=[];
  for(const [x,z,h] of candles) {
    const flame=part(scene,new T.SphereGeometry(.40,14,10),new T.MeshBasicMaterial({color:'#E0A65C'}),x,6.72+h,z);
    flame.scale.set(.68,1.95,.68);flame.castShadow=false;
    flames.push(flame);
    const light=new T.PointLight('#E0A65C',106,40,2);
    light.position.copy(flame.position);scene.add(light);lights.push(light);
  }
  // Broad pools of mineral tone remain smooth even at grazing angles.
  const slate=sheet(128,96),ctx=slate.getContext('2d')!;
  ctx.fillStyle='#191411';ctx.fillRect(0,0,128,96);
  for(const [x,y,r] of [[30,23,52],[99,74,60]]) {
    const grain=ctx.createRadialGradient(x,y,0,x,y,r);
    grain.addColorStop(0,'rgba(57,46,38,.28)');
    grain.addColorStop(1,'rgba(57,46,38,0)');
    ctx.fillStyle=grain;ctx.fillRect(0,0,128,96);
  }
  const floor=part(scene,new T.PlaneGeometry(1600,1600),new T.MeshStandardMaterial({
    map:canvasTexture(slate),roughness:1,metalness:0,
  }),0,-11.6,0);
  floor.rotation.x=-Math.PI/2;
  floor.castShadow=false;
  return (t: number)=>{
    lights.forEach((l,i)=>{
      const breath=Math.sin(t*2.2+i*2)*.048+Math.sin(t*3.71+i)*.022;
      l.intensity=106*(1+breath);
      flames[i].scale.y=1.95+breath*1.6;
      flames[i].rotation.z=breath;
    });
  };
}

