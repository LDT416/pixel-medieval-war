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
  return {
    gold: finish('#C9A868', .44, .42),
    bronze: finish('#A18A60', .35, .56),
    wood: finish('#684534', .07, .66),
    stone: finish('#98907E'),
    roof: finish('#4A4F52'),
    linen: finish('#CFC9BC'),
    blue: finish('#1E2B3B'),
    red: finish('#7A282D'),
    wax: finish('#7E1F1B', .09, .58),
    iron: finish('#393938', .36),
    // 按 NodeStatus 严格区分的四种棋子底座漆色/石色
    plinthConquered: finish('#1E416B', .16, .50),
    plinthAvailable: finish('#C89844', .38, .40),
    plinthFailed: finish('#7D211F', .18, .48),
    plinthLocked: finish('#4C5156', .12, .80),
  };
}
type Paint=ReturnType<typeof palette>;

function createMilitaryArrowhead(mat: T.Material, size = 1): T.Mesh {
  const shape = new T.Shape();
  shape.moveTo(0, .17 * size);
  shape.lineTo(.115 * size, -.11 * size);
  shape.lineTo(0, -.045 * size);
  shape.lineTo(-.115 * size, -.11 * size);
  shape.closePath();
  const geo = new T.ExtrudeGeometry(shape, {
    depth: .036 * size,
    bevelEnabled: true,
    bevelThickness: .01 * size,
    bevelSize: .009 * size,
    bevelSegments: 1,
  });
  geo.center();
  const mesh = new T.Mesh(geo, mat);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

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
  const pieces=new Map<string,{
    base:T.Group;
    card:T.Group;
    ring:T.MeshStandardMaterial;
    pulseHalo?:{mesh:T.Mesh;mat:T.MeshBasicMaterial};
    seal?:T.Group;
    status:NodeStatus;
    top:number;
  }>();
  const sparks:{obj:T.Points;smoke:boolean}[]=[];
  const arcs:{
    curve:T.QuadraticBezierCurve3;
    runner:T.Mesh;
    phaseOffset:number;
    time:{value:number};
  }[]=[];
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
    const plinthMat =
      status === 'conquered' ? p.plinthConquered :
      status === 'available' ? p.plinthAvailable :
      status === 'failed' ? p.plinthFailed :
      p.plinthLocked;
    const rim =
      status === 'conquered' ? finish('#DAB872', .46, .38) :
      status === 'available' ? finish('#F3D58A', .56, .28) :
      status === 'failed' ? finish('#E4BA6C', .48, .34) :
      finish('#767B80', .18, .76);
    const badgeMat =
      status === 'conquered' ? p.plinthConquered :
      status === 'available' ? p.gold :
      status === 'failed' ? p.plinthFailed :
      p.iron;
    const top=rimHeight+.13;
    for (const dye of [p.blue,p.linen,p.red]) dye.side=T.DoubleSide;
    castBatch(n.id+'/'+status+'/v2',station,[...Object.values(p),rim],()=>{
      const skirt=new T.CylinderGeometry(.64,.68,.15,32,1);
      const verts=skirt.getAttribute('position');
      for(let i=0;i<verts.count;i++){
        const vx=verts.getX(i),vz=verts.getZ(i);
        verts.setY(i,verts.getY(i)>0 ? rimHeight : (terrain.terrainHeightAtXZ(x+vx*scale,z+vz*scale)-h)/scale-.015);
      }
      skirt.computeVertexNormals();
      part(station,skirt,plinthMat);
      turned(station,rim,[[.62,rimHeight],[.67,rimHeight+.028],[.66,rimHeight+.072],[.60,rimHeight+.095],[0,rimHeight+.095]]);
      turned(station,plinthMat,[[.60,rimHeight+.088],[.58,rimHeight+.13],[0,rimHeight+.13]]);
      // 顶面内嵌细金/铁徽圈，增强俯视角下的状态辨识度
      const topInlay=part(station,new T.TorusGeometry(.49,.018,6,36),rim,0,rimHeight+.132,0);
      topInlay.rotation.x=-Math.PI/2;
      const ornaments=new T.Group();ornaments.position.y=top;station.add(ornaments);
      if(!outpost) landmark(ornaments,p,n);
      standard(ornaments,p,fr);cannon(ornaments,p,.17,.34);
      box(ornaments,badgeMat,.66,.085,.11,-.05,.042,.02);
      if(active){
        const outerRing=part(ornaments,new T.TorusGeometry(.76,.024,8,48),rim,0,-.062,0);
        outerRing.rotation.x=-Math.PI/2;
      }
    });
    let pulseHalo:{mesh:T.Mesh;mat:T.MeshBasicMaterial}|undefined;
    if(active){
      const haloMat=new T.MeshBasicMaterial({
        color:status==='failed'?'#C7453A':'#ECC770',
        transparent:true,
        opacity:.52,
        side:T.DoubleSide,
        depthWrite:false,
      });
      const haloMesh=new T.Mesh(new T.RingGeometry(.76,1.02,44),haloMat);
      haloMesh.rotation.x=-Math.PI/2;
      haloMesh.position.y=rimHeight+.045;
      base.add(haloMesh);
      pulseHalo={mesh:haloMesh,mat:haloMat};
    }
    const key=outpost?'token_fr_hq':n.token.split('/').pop()!.replace('.webp','').replace('token_gb_',fr?'token_fr_':'token_gb_');
    const tex=getTex(key), paper=new T.MeshStandardMaterial({
      map:tex,emissiveMap:tex,
      emissive:status==='locked'?'#8F8C84':'#E5D7BC',
      emissiveIntensity:status==='locked'?.34:.76,
      alphaTest:.31,side:T.DoubleSide,roughness:.87,
      color:status==='locked'?'#969288':'#EFE5D0',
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
      part(pin,new T.TubeGeometry(new T.CatmullRomCurve3(points),10,.008,5,false),status==='locked'?p.iron:p.bronze);
      part(pin,new T.CylinderGeometry(.036,.040,.026,12),status==='locked'?p.plinthLocked:p.gold,gx,points[0].y,gz);
      batch(pin);
      rayTargets.push(base);
    }
    if(active){
      sprite??=smokeSprite();
      for(const smoke of [false,true]){
        const coords=new Float32Array((smoke?9:17)*3);
        const geo=new T.BufferGeometry();geo.setAttribute('position',new T.BufferAttribute(coords,3).setUsage(T.DynamicDrawUsage));
        const mat=new T.PointsMaterial({map:sprite,color:smoke?'#798383':status==='failed'?'#C95748':'#DFB766',transparent:true,opacity:smoke?.29:.88,size:smoke?.069:.025,depthWrite:false});
        const obj=new T.Points(geo,mat);obj.frustumCulled=false;
        obj.position.set(x+.13,deck+.10,z+.10);root.add(obj);sparks.push({obj,smoke});
      }
    }
    pieces.set(n.id,{base,card,ring:rim,pulseHalo,seal:fr?stampBase:undefined,status,top});
  }

  const routes=atlas.chapter.roads.filter(r=>progress.conquered.includes(r.from)&&['available','failed'].includes(pieces.get(r.to)!.status));
  const edges=routes.map(r=>[r.from,r.to] as const);
  if(!progress.conquered.includes('charleroi'))edges.push([frontId,'charleroi'] as const);
  edges.forEach(([from,to],edgeIndex)=>{
    const a=anchors.get(from)!.clone(),b=anchors.get(to)!.clone();
    const targetStatus=pieces.get(to)?.status??'available';
    const length=a.distanceTo(b);
    const center=a.clone().lerp(b,.5);
    const dir=b.clone().sub(a);dir.y=0;dir.normalize();
    // Bow to the side of the survey line so a northbound march is readable in elevation.
    const bow=Math.min(.72,length*.56)*(dir.x>=0?1:-1);
    center.x+=dir.z*bow;center.z-=dir.x*bow;
    a.addScaledVector(dir,.72*scale);b.addScaledVector(dir,-.84*scale);
    a.y=terrain.terrainHeightAtXZ(a.x,a.z)+.11;b.y=terrain.terrainHeightAtXZ(b.x,b.z)+.13;
    center.y=Math.max(a.y,b.y,terrain.terrainHeightAtXZ(center.x,center.z))+.56+length*.36;
    const curve=new T.QuadraticBezierCurve3(a,center,b);
    const time={value:0};
    const isRetry=targetStatus==='failed';
    // 粗实古典军事态势主弧：法军北伐采用经典朱红态势弧线配帝国深蓝底轨，受挫重战采用暗绯红警示弧
    const mainMat=new T.MeshStandardMaterial({
      color:isRetry?'#9D241E':'#B8342A',
      emissive:isRetry?'#781A16':'#8E241C',
      emissiveIntensity:.42,
      metalness:.26,
      roughness:.42,
    });
    mainMat.customProgramCacheKey=()=>isRetry?'march-arc-retry-v2':'march-arc-v2';
    mainMat.onBeforeCompile=s=>{
      s.uniforms.marchTime=time;
      s.vertexShader='varying float arcU;\n'+s.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\narcU=uv.x;');
      s.fragmentShader='varying float arcU; uniform float marchTime;\n'+s.fragmentShader.replace('#include <color_fragment>',
        '#include <color_fragment>\nfloat pulse=pow(.5+.5*cos((arcU-marchTime*.55)*12.566),4.5);\ndiffuseColor.rgb=mix(diffuseColor.rgb,vec3(.92,.76,.44),pulse*.55);');
    };
    part(root,new T.TubeGeometry(curve,44,.032,10,false),mainMat);
    // 贴近下沿的帝国蓝衬轨，增加军事图上红蓝实心态势箭头的厚重层次
    const underCurve=new T.QuadraticBezierCurve3(
      a.clone().add(new T.Vector3(0,-.028,0)),
      center.clone().add(new T.Vector3(0,-.034,0)),
      b.clone().add(new T.Vector3(0,-.028,0)),
    );
    const underMat=new T.MeshStandardMaterial({
      color:isRetry?'#3D1615':'#254A75',
      emissive:isRetry?'#2B0E0D':'#1B3759',
      emissiveIntensity:.26,
      metalness:.22,
      roughness:.54,
    });
    part(root,new T.TubeGeometry(underCurve,36,.024,8,false),underMat);

    // 末端固定宽实箭镞（直指目标据点）
    const tipMat=new T.MeshStandardMaterial({
      color:isRetry?'#B32B24':'#C83B2E',
      emissive:'#8F241C',
      emissiveIntensity:.38,
      metalness:.30,
      roughness:.38,
    });
    const tipArrow=createMilitaryArrowhead(tipMat,1.15);
    curve.getPoint(.92,tipArrow.position);
    tipArrow.quaternion.setFromUnitVectors(up,curve.getTangent(.92));
    root.add(tipArrow);

    // 沿弧线单向推进的暖金领航箭镞
    const runnerMat=new T.MeshStandardMaterial({
      color:'#E4C274',
      emissive:'#C59A49',
      emissiveIntensity:.52,
      metalness:.46,
      roughness:.32,
    });
    const runner=createMilitaryArrowhead(runnerMat,.92);
    root.add(runner);
    arcs.push({curve,runner,phaseOffset:edgeIndex*.37,time});
  });

  let slamId='',slamStart=0;
  return {root,anchors,rayTargets,
    stamp(id:string,fraction=0){slamId=id;slamStart=performance.now()/1000-fraction*.72;},
    tick(t:number,dt:number,yaw:number,hover:string|null){
      for(const [id,piece] of pieces){
        const lift=id===hover?.095:0;
        piece.card.position.y=T.MathUtils.damp(piece.card.position.y,piece.top+.035+lift,10,dt);
        piece.card.rotation.y=yaw;
        const active=piece.status==='available'||piece.status==='failed';
        if(piece.status==='locked'){
          piece.ring.emissive.set('#222426');
          piece.ring.emissiveIntensity=0;
        }else if(piece.status==='conquered'){
          piece.ring.emissive.set(id===hover?'#C7A45C':'#3B6696');
          piece.ring.emissiveIntensity=id===hover?.32:.08;
        }else if(piece.status==='failed'){
          piece.ring.emissive.set(id===hover?'#E3BA68':'#A62B25');
          piece.ring.emissiveIntensity=id===hover?.42:.16+.12*Math.sin(t*2.6);
        }else{
          piece.ring.emissive.set('#E8C572');
          piece.ring.emissiveIntensity=id===hover?.46:.18+.13*Math.sin(t*2.2);
        }
        if(piece.pulseHalo&&active){
          const wave=(Math.sin(t*(piece.status==='failed'?2.8:2.1))+1)*.5;
          const s=1+.14*wave+(id===hover?.08:0);
          piece.pulseHalo.mesh.scale.set(s,s,1);
          piece.pulseHalo.mat.opacity=(id===hover?.78:.28+.38*(1-wave*.55));
        }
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
      for(const {curve,runner,phaseOffset,time} of arcs){
        const cyc=(t*.38+phaseOffset)%1;
        const u=.18+cyc*.66;
        curve.getPoint(u,runner.position);
        runner.quaternion.setFromUnitVectors(up,curve.getTangent(u));
        const edgeFade=Math.min(1,cyc*5.5)*Math.min(1,(1-cyc)*5.5);
        runner.scale.setScalar(.55+.45*edgeFade);
        time.value=t;
      }
    },
  };
}

