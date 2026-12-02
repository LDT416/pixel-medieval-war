import * as T from 'three';
import {getNodeStatus, type CampaignNode, type CampaignProgress, type NodeStatus} from './campaignState';
import {batch,box,castBatch,finish,part,rod,turned} from './campaignMap3dTable';
import {canvasTexture} from './campaignMap3dTextures';
import {sheet,type Atlas} from './campaignMap3dTerrain';

// A survey pin stays at the geographic coordinate. Displaced plinths have a brass leader
// so neighbouring engagements a kilometre apart remain individually readable and pickable.
const plinthOffset: Record<string,[number,number]>={
  charleroi:[-.55,.037],gilly:[.263,.146],'quatre-bras':[-.452,.015],
  ligny:[.263,-.146],namur:[.336,.051],hougoumont:[-.467,-.161],
  'mont-saint-jean':[.241,-.204],bruxelles:[-.015,-.401],
};
const scale=.27;
const up=new T.Vector3(0,1,0);
function palette() {
  return {gold:finish('#C5A66B',.41,.47), bronze:finish('#A18A60',.35,.56),
    wood:finish('#684534',.07,.66), stone:finish('#98907E'),roof:finish('#4A4F52'),
    linen:finish('#CFC9BC'),blue:finish('#1E2B3B'),red:finish('#7A282D'),wax:finish('#7E1F1B',.09,.58),iron:finish('#393938',.36)};
}
type Paint=ReturnType<typeof palette>;

function cannon(g: T.Object3D,p: Paint,x: number,z: number) {
  const gun=new T.Group();gun.position.set(x,0,z);gun.rotation.y=-1.09;gun.scale.setScalar(.76);g.add(gun);
  for(const side of [-1,1]) {
    const wheel=part(gun,new T.TorusGeometry(.15,.033,7,18),p.wood,side*.17,.17,0);
    wheel.rotation.y=Math.PI/2;
    for(let i=0;i<4;i++){
      const a=i*Math.PI/4;
      rod(gun,p.bronze,[side*.17,.17-Math.cos(a)*.15,-Math.sin(a)*.15],[side*.17,.17+Math.cos(a)*.15,Math.sin(a)*.15],.012);
    }
    rod(gun,p.wood,[side*.10,.23,-.12],[side*.07,.04,.47],.048,.037);
  }
  rod(gun,p.bronze,[0,.22,.15],[0,.36,-.38],.083,.062);
  rod(gun,p.gold,[0,.35,-.35],[0,.36,-.39],.077);
}

function standard(g:T.Group,p:Paint,fr:boolean) {
  rod(g,p.gold,[-.31,0,0],[-.31,1.48,0],.026);
  if (fr) {
    const wing=new T.Shape();
    wing.moveTo(0,.02);wing.lineTo(-.09,.08);wing.lineTo(-.25,.23);wing.lineTo(-.22,.06);
    wing.lineTo(-.13,-.02);wing.lineTo(-.10,-.065);wing.lineTo(.04,-.09);wing.lineTo(.16,.01);
    wing.lineTo(.24,.18);wing.lineTo(.09,.11);wing.lineTo(.035,.065);wing.lineTo(.05,.14);wing.lineTo(0,.12);wing.closePath();
    part(g,new T.ExtrudeGeometry(wing,{depth:.035,bevelEnabled:false}),p.gold,-.31,1.48,0);
    const dyes=[p.blue,p.linen,p.red];
    for(let i=0;i<3;i++) {
      const cloth=new T.PlaneGeometry(.19,.40,5,5);
      const pos=cloth.getAttribute('position');
      for(let k=0;k<pos.count;k++){
        const u=pos.getX(k)+.095+i*.19,v=pos.getY(k);
        pos.setXYZ(k,pos.getX(k),v-.12*u+(i===2 ? .13*(1-Math.abs(v)/.2)*(u-.38)/.19 : 0),.07*Math.sin(u*11+v*1.6));
      }
      cloth.computeVertexNormals();dyes[i].side=T.DoubleSide;
      part(g,cloth,dyes[i],-.215+i*.19,1.18,0);
    }
  } else {
    const shield=new T.Shape();shield.moveTo(-.16,.16);shield.lineTo(.16,.16);shield.lineTo(.14,-.08);
    shield.quadraticCurveTo(.08,-.20,0,-.24);shield.quadraticCurveTo(-.13,-.17,-.16,-.06);shield.closePath();
    part(g,new T.ExtrudeGeometry(shield,{depth:.045,bevelEnabled:false}),p.red,-.31,.85,0);
    box(g,p.gold,.025,.27,.015,-.31,.83,.055);
    box(g,p.gold,.22,.03,.016,-.31,.87,.055);
  }
}

function landmark(g:T.Group,p:Paint,node:CampaignNode) {
  const model=new T.Group();model.position.set(.27,0,-.12);g.add(model);
  if(node.kind==='crossing'){
    const bridge=new T.Shape();bridge.moveTo(-.60,0);bridge.lineTo(-.60,.35);bridge.lineTo(.60,.35);bridge.lineTo(.60,0);
    for(let i=0;i<3;i++){
      const right=.54-i*.37;bridge.lineTo(right,0);
      bridge.bezierCurveTo(right,.28,right-.29,.28,right-.29,0);
    }
    bridge.closePath();
    part(model,new T.ExtrudeGeometry(bridge,{depth:.24,bevelEnabled:false}),p.stone,0,0,-.10);
    for(const z of [-.105,.14])box(model,p.stone,1.2,.08,.035,0,.38,z);
    box(model,p.stone,.17,.52,.22,-.53,.26,-.24);
    part(model,new T.ConeGeometry(.16,.17,4),p.roof,-.53,.59,-.24).rotation.y=Math.PI/4;
  } else if(node.kind==='siege'||node.kind==='city'||node.kind==='capital'){
    const fort=new T.Shape();
    for(let i=0;i<20;i++){
      const a=i*Math.PI/10,r=i%4===1||i%4===2?.51:.33;
      const x=r*Math.cos(a),y=r*Math.sin(a);
      if(i) fort.lineTo(x,y);else fort.moveTo(x,y);
    }
    fort.closePath();
    const wall=part(model,new T.ExtrudeGeometry(fort,{depth:.12,bevelThickness:.045,bevelSize:.045,bevelSegments:1}),p.stone);
    wall.rotation.x=-Math.PI/2;
    box(model,p.stone,.40,.35,.28,0,.29,0);
    const city=node.kind!=='siege';
    for(const x of [-.18,.18]){
      box(model,p.stone,.16,city?.65:.37,.17,x,city?.44:.32,.07);
      part(model,new T.ConeGeometry(.14,city?.5:.22,4),p.roof,x,city?1.01:.59,.07).rotation.y=Math.PI/4;
      box(model,p.iron,.045,.13,.016,x,city?.62:.38,.159);
    }
    box(model,p.stone,.16,.54,.18,0,.41,-.20);
    part(model,new T.ConeGeometry(.15,.25,4),p.bronze,0,.80,-.20).rotation.y=Math.PI/4;
  } else {
    for(const s of [-1,1]) box(model,p.wood,.49,.13,.09,s*.25,.075,.13).rotation.y=s*.31;
    const mill=node.id==='ligny'||node.id==='quatre-bras';
    if(mill){
      part(model,new T.CylinderGeometry(.10,.17,.46,8),p.stone,0,.23,0);
      part(model,new T.ConeGeometry(.16,.22,8),p.roof,0,.55,0);
      for(const angle of [.67,.67+Math.PI/2]){
        box(model,p.linen,.055,.59,.022,0,.40,.14).rotation.z=angle;
      }
    } else {
      const roof=part(model,new T.CylinderGeometry(.27,.27,.50,3),p.linen,0,.11,0);
      roof.rotation.z=Math.PI/2;
      rod(model,p.wood,[-.29,0,.12],[-.29,.34,0],.016);
    }
  }
}

function smokeSprite() {
  const c=sheet(32,32),ctx=c.getContext('2d')!,g=ctx.createRadialGradient(16,16,0,16,16,16);
  g.addColorStop(0,'rgba(217,206,184,.9)');g.addColorStop(.32,'rgba(217,206,184,.58)');g.addColorStop(1,'rgba(217,206,184,0)');
  ctx.fillStyle=g;ctx.fillRect(0,0,32,32);
  return canvasTexture(c);
}

export function campaignPieces(atlas:Atlas,progress:CampaignProgress) {
  const root=new T.Group(),p=palette(),terrain=atlas.terrain;
  const textures=new Map<string,T.Texture>();
  const getTex=(key:string)=>{
    let tex=textures.get(key);
    if(!tex){tex=canvasTexture(atlas.imgs[key]);textures.set(key,tex);}
    return tex;
  };
  const pieces=new Map<string,{base:T.Group; card:T.Group; ring:T.MeshStandardMaterial; seal?:T.Group; status:NodeStatus; top:number}>();
  const sparks:{obj:T.Points;smoke:boolean}[]=[];
  const arcs:{curve:T.QuadraticBezierCurve3;arrow:T.Mesh;time:{value:number}}[]=[];
  const anchors=new Map<string,T.Vector3>();
  const rayTargets:T.Object3D[]=[];
  const frontier=atlas.chapter.nodes[0];
  const frontId='border-outpost';
  const nodes=[...atlas.chapter.nodes,{...frontier,id:frontId,lon:4.10,lat:50.08}];
  let sprite:T.Texture | undefined;
  for(const n of nodes){
    const outpost=n.id===frontId;
    const status=outpost?'conquered':getNodeStatus(n,progress);
    const fr=status==='conquered',active=status==='available'||status==='failed';
    const [gx,gz]=terrain.geo(n.lon,n.lat),[ox,oz]=plinthOffset[n.id]??[0,0];
    const x=gx+ox,z=gz+oz,radius=.65*scale;
    const h=terrain.terrainHeightAtXZ(x,z);
    const surface=new T.Vector3(x,h,z);
    anchors.set(n.id,surface);
    const base=new T.Group();base.position.copy(surface);base.scale.setScalar(scale);root.add(base);
    base.userData.nodeId=outpost ? undefined : n.id;
    const stampBase=new T.Group(),station=new T.Group(),card=new T.Group();
    base.add(station,card);
    // A fitted plinth skirt goes down to the sampled terrain around its full circumference.
    let deck=h;
    for(let i=0;i<20;i++) deck=Math.max(deck,terrain.terrainHeightAtXZ(x+radius*Math.cos(i*Math.PI/10),z+radius*Math.sin(i*Math.PI/10)));
    const rimHeight=(deck-h)/scale+.05;
    const rim=finish(fr?'#C4A46A':status==='locked'?'#9C8868':'#C9A972',.32,.49);
    const top=rimHeight+.13;
    for (const dye of [p.blue,p.linen,p.red]) dye.side=T.DoubleSide;
    castBatch(n.id+'/'+status,station,[...Object.values(p),rim],()=>{
    const skirt=new T.CylinderGeometry(.64,.67,.15,32,1);
    const verts=skirt.getAttribute('position');
    for(let i=0;i<verts.count;i++){
      const vx=verts.getX(i),vz=verts.getZ(i);
      verts.setY(i,verts.getY(i)>0 ? rimHeight : (terrain.terrainHeightAtXZ(x+vx*scale,z+vz*scale)-h)/scale-.015);
    }
    skirt.computeVertexNormals();
    part(station,skirt,p.wood);
    turned(station,rim,[[.62,rimHeight],[.65,rimHeight+.025],[.64,rimHeight+.065],[.60,rimHeight+.09],[0,rimHeight+.09]]);
    turned(station,p.wood,[[.61,rimHeight+.085],[.59,rimHeight+.13],[0,rimHeight+.13]]);
    const ornaments=new T.Group();ornaments.position.y=top;station.add(ornaments);
    if(!outpost) landmark(ornaments,p,n);
    standard(ornaments,p,fr);cannon(ornaments,p,.17,.34);
    box(ornaments,p.bronze,.65,.08,.105,-.05,.04,.02);
    if(active)for(const r of [.71,.80]){
      const ring=part(ornaments,new T.TorusGeometry(r,.011,6,48),rim,0,-.068,0);ring.rotation.x=-Math.PI/2;
    }
    });
    const key=outpost?'token_fr_hq':n.token.split('/').pop()!.replace('.webp','').replace('token_gb_',fr?'token_fr_':'token_gb_');
    const tex=getTex(key), paper=new T.MeshStandardMaterial({
      map:tex,emissiveMap:tex,emissive:'#DFD2B8',emissiveIntensity:.72,
      alphaTest:.31,side:T.DoubleSide,roughness:.87,color:status==='locked'?'#BEB29B':'#EDE3CE',
    });
    const tile=part(card,new T.PlaneGeometry(1.12,1.36),paper,0,.76,.12);
    tile.receiveShadow=false;
    tile.rotation.x=-.06;
    card.position.set(-.13,top+.035,.02);
    if(fr) {
      const sx=x+.24,sz=z+.19,sy=terrain.terrainHeightAtXZ(sx,sz);
      root.add(stampBase);stampBase.position.set(sx,sy,sz);
      part(stampBase,new T.CylinderGeometry(.10,.12,.038,22),p.wax,0,.015);
      const stamp=part(stampBase,new T.PlaneGeometry(.23,.23),new T.MeshStandardMaterial({map:getTex('seal_fr'),alphaTest:.22,roughness:.54}),0,.036);
      stamp.rotation.x=-Math.PI/2;
      stampBase.userData.restY=sy;
    }
    if(!outpost){
      const pin=new T.Group();root.add(pin);
      const points=Array.from({length:11},(_,i)=>{
        const ax=T.MathUtils.lerp(gx,x,i/10),az=T.MathUtils.lerp(gz,z,i/10);
        return new T.Vector3(ax,terrain.terrainHeightAtXZ(ax,az)+.014,az);
      });
      part(pin,new T.TubeGeometry(new T.CatmullRomCurve3(points),10,.007,5,false),p.bronze);
      part(pin,new T.CylinderGeometry(.034,.038,.024,12),p.gold,gx,points[0].y,gz);
      batch(pin);
      rayTargets.push(base);
    }
    if(active){
      sprite??=smokeSprite();
      for(const smoke of [false,true]){
        const coords=new Float32Array((smoke?9:17)*3);
        const geo=new T.BufferGeometry();geo.setAttribute('position',new T.BufferAttribute(coords,3).setUsage(T.DynamicDrawUsage));
        const mat=new T.PointsMaterial({map:sprite,color:smoke?'#798383':'#B99760',transparent:true,opacity:smoke?.29:.84,size:smoke?.069:.022,depthWrite:false});
        const obj=new T.Points(geo,mat);obj.frustumCulled=false;
        obj.position.set(x+.13,deck+.10,z+.10);root.add(obj);sparks.push({obj,smoke});
      }
    }
    pieces.set(n.id,{base,card,ring:rim,seal:fr?stampBase:undefined,status,top});
  }

  const routes=atlas.chapter.roads.filter(r=>progress.conquered.includes(r.from)&&['available','failed'].includes(pieces.get(r.to)!.status));
  const edges=routes.map(r=>[r.from,r.to]);
  if(!progress.conquered.includes('charleroi'))edges.push([frontId,'charleroi']);
  for(const [from,to] of edges){
    const a=anchors.get(from)!.clone(),b=anchors.get(to)!.clone();
    const length=a.distanceTo(b);
    const center=a.clone().lerp(b,.5);
    const dir=b.clone().sub(a);dir.y=0;dir.normalize();
    // Bow to the side of the survey line so a northbound march is readable in elevation.
    const bow=Math.min(.70,length*.58)*(dir.x>=0?1:-1);
    center.x+=dir.z*bow;center.z-=dir.x*bow;
    a.addScaledVector(dir,.69*scale);b.addScaledVector(dir,-.72*scale);
    a.y=terrain.terrainHeightAtXZ(a.x,a.z)+.12;b.y=terrain.terrainHeightAtXZ(b.x,b.z)+.14;
    center.y=Math.max(a.y,b.y,terrain.terrainHeightAtXZ(center.x,center.z))+.62+length*.42;
    const curve=new T.QuadraticBezierCurve3(a,center,b);
    const time={value:0};
    const gold=new T.MeshStandardMaterial({color:'#BE9B5C',emissive:'#B69557',emissiveIntensity:.38,metalness:.32,roughness:.48});
    gold.customProgramCacheKey=()=>'march-arc';
    gold.onBeforeCompile=s=>{
      s.uniforms.marchTime=time;
      s.vertexShader='varying float arcU;\n'+s.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\narcU=uv.x;');
      s.fragmentShader='varying float arcU; uniform float marchTime;\n'+s.fragmentShader.replace('#include <color_fragment>','#include <color_fragment>\ndiffuseColor.rgb *= .72+.56*pow(.5+.5*cos((arcU-marchTime*.4)*12.566),4.);');
    };
    part(root,new T.TubeGeometry(curve,36,.013,8,false),gold);
    const arrow=part(root,new T.ConeGeometry(.047,.135,8),gold);
    arcs.push({curve,arrow,time});
  }

  let slamId='',slamStart=0;
  return {root,anchors,rayTargets,
    stamp(id:string,fraction=0){slamId=id;slamStart=performance.now()/1000-fraction*.72;},
    tick(t:number,dt:number,yaw:number,hover:string|null){
      for(const [id,piece] of pieces){
        const lift=id===hover?.085:0;
        piece.card.position.y=T.MathUtils.damp(piece.card.position.y,piece.top+.035+lift,10,dt);
        piece.card.rotation.y=yaw;
        const active=piece.status==='available'||piece.status==='failed';
        piece.ring.emissive.set(id===hover?'#9D8254':piece.status==='failed'?'#7E1F1B':'#B69557');
        piece.ring.emissiveIntensity=id===hover?.28:active?.065+.055*Math.sin(t*1.9):0;
        if(piece.seal && id===slamId){
          const elapsed=Math.max(0,t-slamStart);
          piece.seal.position.y=piece.seal.userData.restY+(elapsed<.32?.72*(1-(elapsed/.32)**2):Math.abs(Math.sin((elapsed-.32)*18))*.10*Math.exp(-(elapsed-.32)*9));
        }
      }
      for(const {obj,smoke} of sparks){
        const positions=obj.geometry.getAttribute('position');
        for(let i=0;i<positions.count;i++){
          const phase=(t*(smoke?.36:.66)+i*.618)%1;
          positions.setXYZ(i,Math.sin(i*9.31+t+phase)*(.026+.046*phase)+phase*.075,phase*(smoke?.70:.44),Math.cos(i*3.7+phase*5)*.045);
        }
        positions.needsUpdate=true;
      }
      for(const {curve,arrow,time} of arcs){
        const u=.65+.14*(.5+.5*Math.sin(t*1.61));curve.getPoint(u,arrow.position);
        arrow.quaternion.setFromUnitVectors(up,curve.getTangent(u));time.value=t;
      }
    },
  };
}

