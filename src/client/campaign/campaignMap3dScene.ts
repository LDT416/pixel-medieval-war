import * as T from 'three';
import {geoDistance} from 'd3-geo';
import {BOARD_W, BOARD_D, type Atlas} from './campaignMap3dTerrain';
import {createMapSurface} from './campaignMap3dTextures';
import {campaignPieces} from './campaignMap3dPieces';
import {imperialTable} from './campaignMap3dTable';
import {LiveTheater3dLayer} from './liveTheater3d';
import type {LiveTheaterEngine} from './liveTheater';
import type {CampaignProgress} from './campaignState';
import type {GrandSubFaction} from './europeGrandTheater';

const clamp=T.MathUtils.clamp,rad=T.MathUtils.degToRad;
const NEAR=8.0,FAR=162;
type Pose={x:number;z:number;distance:number;pitch:number;yaw:number};
export type MapControls={
  hover:(id:string|null)=>void;
  select:(id:string)=>void;
  rightClickNode?:(id:string)=>void;
  rightClickEmpty?:()=>void;
  clickGround?:(lon:number,lat:number,isRightClick:boolean)=>void;
  overlay:(scene:WarTable)=>void;
  tick?:(scene:WarTable,dt:number,t:number)=>void;
  selectArmy?:(armyId:string)=>void;
  selectBattle?:(battleId:string)=>void;
};

function gradePrint(root: T.Object3D) {
  const seen = new Set<T.Material>();
  root.traverse(object => {
    const source = (object as T.Mesh).material;
    if (!source) return;
    for (const material of Array.isArray(source) ? source : [source]) {
      if (seen.has(material)) continue;
      seen.add(material);
      const original = material.onBeforeCompile.bind(material);
      const key = material.customProgramCacheKey();
      material.customProgramCacheKey = () => key + '/aged-print';
      material.onBeforeCompile = (shader, renderer) => {
        original(shader, renderer);
        shader.fragmentShader = shader.fragmentShader.replace('#include <colorspace_fragment>', `#include <colorspace_fragment>
          vec3 printRGB=clamp(gl_FragColor.rgb,vec3(.039,.036,.033),vec3(.968,.962,.945));
          float printPeak=max(max(printRGB.r,printRGB.g),printRGB.b);
          gl_FragColor.rgb=max(printRGB,vec3(printPeak*.323));
        `);
      };
    }
  });
}

function disposeMeshes(root:T.Object3D,extra:T.Texture[]=[]){
  const geometries=new Set<T.BufferGeometry>(),materials=new Set<T.Material>(),textures=new Set(extra);
  root.traverse(obj=>{
    const mesh=obj as T.Mesh;
    if(mesh.geometry)geometries.add(mesh.geometry);
    if(mesh.material)for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material])materials.add(m);
    if(obj instanceof T.InstancedMesh)obj.dispose();
    if(obj instanceof T.Light && 'shadow' in obj)(obj as T.DirectionalLight).shadow?.dispose();
  });
  for(const m of materials){
    for(const value of Object.values(m))if(value instanceof T.Texture)textures.add(value);
    if(m instanceof T.ShaderMaterial)for(const uniform of Object.values(m.uniforms))if(uniform.value instanceof T.Texture)textures.add(uniform.value);
    m.dispose();
  }
  geometries.forEach(g=>g.dispose());textures.forEach(t=>t.dispose());root.clear();
}

export class WarTable {
  readonly canvas=document.createElement('canvas');
  private renderer:T.WebGLRenderer|null=null;
  private scene:T.Scene|null=null;
  private readonly camera=new T.PerspectiveCamera(38,1,.12,650);
  private surface!:ReturnType<typeof createMapSurface>;
  private units!:ReturnType<typeof campaignPieces>;
  private liveLayer:LiveTheater3dLayer|null=null;
  private candles!:(t:number)=>void;
  private sun!:T.DirectionalLight;
  private observer?:ResizeObserver;
  private readonly events=new AbortController();
  private rafId=0;
  private last=0;
  private readonly ray=new T.Raycaster();
  private readonly cursor=new T.Vector2();
  private readonly temp=new T.Vector3();
  private readonly plane=new T.Plane(new T.Vector3(0,1,0),0);
  private readonly pointers=new Map<number,{x:number;y:number}>();
  private press:{x:number;y:number;rotate:boolean;drag:boolean}|null=null;
  private clickTimer=0;
  private shadowDistance=0;
  private shadowX=Infinity;
  private shadowZ=Infinity;
  private lastShadow=0;
  private lastTap:{t:number;x:number;y:number}|null=null;
  hovered:string|null=null;
  width=1;
  height=1;
  scaleBarWidth=160;
  goal:Pose={x:0,z:0,distance:FAR,pitch:47,yaw:0};
  pose:Pose={...this.goal};
  private damping=6;

  constructor(readonly atlas:Atlas,private viewport:HTMLElement,progress:CampaignProgress,private controls:MapControls,
    victory?:{previous:CampaignProgress;id:string}) {
    this.canvas.className='campaign-canvas-3d';
    viewport.prepend(this.canvas);
    try {
      const renderer=this.renderer=new T.WebGLRenderer({canvas:this.canvas,antialias:true,powerPreference:'high-performance'});
      renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.55));
      renderer.outputColorSpace=T.SRGBColorSpace;
      renderer.toneMapping=T.ACESFilmicToneMapping;
      renderer.toneMappingExposure=1.12;
      renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap;
      renderer.shadowMap.autoUpdate=false;
      const scene=this.scene=new T.Scene();
      scene.background=new T.Color('#201A17');scene.fog=new T.FogExp2(0x16120f,.0031);
      scene.add(new T.HemisphereLight('#E1D7BF','#9C8A76',1.70));
      this.sun=new T.DirectionalLight('#E0A65C',2.55);
      this.sun.castShadow=true;this.sun.shadow.mapSize.set(2048,2048);
      this.sun.shadow.bias=-.00019;this.sun.shadow.normalBias=.018;
      scene.add(this.sun,this.sun.target);
      const windowLight=new T.DirectionalLight('#6B8296',2.15);
      windowLight.position.set(53,62,-67);scene.add(windowLight);
      this.surface=createMapSurface(atlas,renderer,victory?.previous??progress);
      if(victory)this.surface.updateProgress(progress,victory.id);
      scene.add(this.surface.ground,this.surface.water);
      this.candles=imperialTable(scene);
      this.units=campaignPieces(atlas,progress);
      if(victory)this.units.stamp(victory.id);
      scene.add(this.units.root);
      this.liveLayer=new LiveTheater3dLayer(atlas,this.units.anchors);
      scene.add(this.liveLayer.root);
      gradePrint(scene);
      this.resize();
      this.observer=new ResizeObserver(()=>this.resize());
      this.observer.observe(viewport);
      this.bind();
      this.rafId=requestAnimationFrame(this.frame);
    } catch(error) {
      this.dispose();
      throw error;
    }
  }

  private resize(){
    const rect=this.viewport.getBoundingClientRect();
    this.width=Math.max(1,rect.width);this.height=Math.max(1,rect.height);
    this.camera.aspect=this.width/this.height;
    this.renderer?.setSize(this.width,this.height,false);
    this.scaleBarWidth=this.viewport.parentElement?.querySelector('.campaign-scale-bar img')?.getBoundingClientRect().width||160;
    this.camera.updateProjectionMatrix();
  }

  get zoom(){
    return 1+3*Math.log(FAR/this.pose.distance)/Math.log(FAR/NEAR);
  }
  get cam(){
    return {cx:(this.pose.x/BOARD_W+.5)*this.atlas.spec.width,cy:(this.pose.z/BOARD_D+.5)*this.atlas.spec.height,zoom:this.zoom,pitch:this.pose.pitch,yaw:this.pose.yaw};
  }
  setMapCamera(cx:number,cy:number,zoom:number,pitch=this.goal.pitch,yaw=this.goal.yaw){
    this.goal={x:(cx/this.atlas.spec.width-.5)*BOARD_W,z:(cy/this.atlas.spec.height-.5)*BOARD_D,distance:FAR*(NEAR/FAR)**((clamp(zoom,1,4)-1)/3),pitch:clamp(pitch,35,75),yaw};
    this.bound();this.pose={...this.goal};this.updateCamera();
  }
  overview(intro=false,snap=false,menu=false){
    this.goal={x:menu?-9:0,z:0,distance:FAR,pitch:menu?46:60,yaw:menu?-.085:0};
    if(snap||intro)this.pose={...this.goal,pitch:intro?39:this.goal.pitch,distance:intro?FAR*1.12:FAR};
    this.damping=intro?1.45:4.4;
    this.updateCamera();
  }
  chapter(snap=false){
    // Grand Europe Western-Central Theater framing showcasing all 20 cities (incl. Marseille) & 4-faction frontlines
    const [x,z]=this.atlas.terrain.geo(6.5,48.45);
    Object.assign(this.goal,{x,z,distance:50,pitch:56,yaw:0});this.damping=4.7;
    if(snap)this.pose={...this.goal};
    this.updateCamera();
  }
  focusNode(id:string,dossier=false,snap=false){
    const p=this.units.anchors.get(id);if(!p)return;
    const targetDist=24;
    const width=this.viewport.parentElement?.querySelector('.campaign-dossier')?.getBoundingClientRect().width||450;
    const shift=dossier ? Math.min(width*.55,this.width*.31)/this.height*2*targetDist*Math.tan(rad(this.lens(targetDist))/2) : 0;
    Object.assign(this.goal,{x:p.x+Math.cos(this.goal.yaw)*shift,z:p.z-Math.sin(this.goal.yaw)*shift,distance:targetDist,pitch:54});
    this.damping=6;if(snap)this.pose={...this.goal};this.updateCamera();
  }
  focusGeo(lon:number,lat:number,distance=26,snap=false){
    const [x,z]=this.atlas.terrain.geo(lon,lat);
    Object.assign(this.goal,{x,z,distance:clamp(distance,NEAR,FAR),pitch:56});
    this.damping=5.6;if(snap)this.pose={...this.goal};this.updateCamera();
  }
  setLiveVisible(visible:boolean){
    this.liveLayer?.setVisible(visible);
  }
  syncLiveTheater(engine:LiveTheaterEngine,selectedArmyId:string|null,hoveredNodeId:string|null,t:number,dt:number){
    this.liveLayer?.sync(engine,selectedArmyId,hoveredNodeId,t,dt,this.pose.yaw,this.pose.distance);
    const battleProgress:Record<string,number>={};
    for(const b of engine.getActiveBattles())battleProgress[b.nodeId]=b.progress;
    const subOwners=(engine as LiveTheaterEngine & {subOwners?:Record<string,GrandSubFaction>}).subOwners;
    this.surface.updateLiveFrontline(engine.owners,battleProgress,undefined,subOwners);
    this.units.syncOwners(engine.owners,subOwners);
  }
  spawnOrderPulse(nodeId:string,isAttack:boolean){
    this.liveLayer?.spawnOrderPulse(nodeId,isAttack);
  }
  spawnGeoPulse(lon:number,lat:number,isAttack:boolean){
    this.liveLayer?.spawnGeoPulse(lon,lat,isAttack);
  }
  armyPosition(armyId:string){
    const p=this.liveLayer?.getArmyWorldPos(armyId);
    return p?this.project(p.x,p.y+1.05,p.z):null;
  }
  battlePosition(battleId:string){
    const p=this.liveLayer?.getBattleWorldPos(battleId);
    return p?this.project(p.x,p.y+.95,p.z):null;
  }
  projectGeo(lon:number,lat:number,yOffset=.28){
    const [x,z]=this.atlas.terrain.geo(lon,lat);
    return this.project(x,this.atlas.terrain.terrainHeightAtXZ(x,z)+yOffset,z);
  }
  north(){
    this.goal.yaw-=Math.atan2(Math.sin(this.goal.yaw),Math.cos(this.goal.yaw));
    this.goal.pitch=this.goal.pitch>65?50:75;
  }
  private lens(distance:number){
    // Close-range survey lens makes neighbouring battlefields legible at their actual map coordinates.
    const base=T.MathUtils.lerp(15,44,T.MathUtils.smoothstep(distance,NEAR,75));
    return T.MathUtils.radToDeg(2*Math.atan(Math.tan(rad(base)/2)*Math.max(1,1.4/this.camera.aspect)));
  }
  private updateCamera(){
    const p=this.pose,a=rad(p.pitch),flat=Math.cos(a)*p.distance;
    const ground=this.atlas.terrain.terrainHeightAtXZ(p.x,p.z);
    this.camera.fov=this.lens(p.distance);this.camera.updateProjectionMatrix();
    this.camera.position.set(p.x+Math.sin(p.yaw)*flat,ground+Math.sin(a)*p.distance,p.z+Math.cos(p.yaw)*flat);
    this.camera.lookAt(p.x,ground,p.z);this.camera.updateMatrixWorld();
  }
  private bound(){
    this.goal.distance=clamp(this.goal.distance,NEAR,FAR);
    this.goal.pitch=clamp(this.goal.pitch,35,75);
    this.goal.x=clamp(this.goal.x,-80,80);this.goal.z=clamp(this.goal.z,-50,50);
  }
  private aim(x:number,y:number){
    this.cursor.set(x/this.width*2-1,1-y/this.height*2);
    this.ray.setFromCamera(this.cursor,this.camera);
  }
  groundAt(x:number,y:number){
    this.aim(x,y);
    let h=this.atlas.terrain.terrainHeightAtXZ(this.pose.x,this.pose.z);
    const hit=new T.Vector3();
    for(let i=0;i<4;i++){
      this.plane.constant=-h;
      if(!this.ray.ray.intersectPlane(this.plane,hit))return null;
      h=this.atlas.terrain.terrainHeightAtXZ(hit.x,hit.z);
    }
    return hit;
  }
  scaleKm(){
    const half=this.scaleBarWidth*.5;
    const a=this.groundAt(this.width/2-half,this.height/2),b=this.groundAt(this.width/2+half,this.height/2);
    if(!a||!b)return '';
    const invert=(v:T.Vector3)=>this.atlas.projection.invert!([(v.x/BOARD_W+.5)*this.atlas.spec.width,(v.z/BOARD_D+.5)*this.atlas.spec.height])!;
    const km=geoDistance(invert(a),invert(b))*6371;
    return (km<10?km.toFixed(1):Math.round(km))+' km';
  }
  project(x:number,y:number,z:number){
    this.temp.set(x,y,z).project(this.camera);
    return {x:(this.temp.x+1)*this.width*.5,y:(1-this.temp.y)*this.height*.5,visible:Math.abs(this.temp.x)<1.02&&Math.abs(this.temp.y)<1.02&&Math.abs(this.temp.z)<=1};
  }
  nodePosition(id:string){
    const p=this.units.anchors.get(id);
    return p?this.project(p.x,p.y+.85,p.z):null;
  }
  private pick(x:number,y:number){
    this.aim(x,y);
    const hits=this.ray.intersectObjects(this.units.rayTargets,true);
    let obj:T.Object3D|null=hits[0]?.object;
    while(obj&&!obj.userData.nodeId)obj=obj.parent;
    return obj?.userData.nodeId as string|undefined;
  }
  private pickLive(x:number,y:number):{battleId?:string;armyId?:string}|null{
    if(!this.liveLayer||!this.liveLayer.root.visible||!this.liveLayer.rayTargets.length)return null;
    this.aim(x,y);
    const hits=this.ray.intersectObjects(this.liveLayer.rayTargets,true);
    for(const hit of hits){
      let obj:T.Object3D|null=hit.object;
      while(obj){
        if(obj.userData.battleId)return {battleId:obj.userData.battleId as string};
        if(obj.userData.armyId)return {armyId:obj.userData.armyId as string};
        obj=obj.parent;
      }
    }
    return null;
  }
  zoomBy(factor:number,x=this.width/2,y=this.height/2){
    const anchor=this.groundAt(x,y);
    const prev=this.goal.distance,next=clamp(prev/factor,NEAR,FAR);
    const ratio=(next*Math.tan(rad(this.lens(next))/2))/(prev*Math.tan(rad(this.lens(prev))/2));
    if(anchor){this.goal.x+=(anchor.x-this.goal.x)*(1-ratio);this.goal.z+=(anchor.z-this.goal.z)*(1-ratio);}
    this.goal.distance=next;this.damping=9;this.bound();
  }
  private bind(){
    const el=this.viewport,options={signal:this.events.signal};
    const pinch=()=>{
      const [a,b]=[...this.pointers.values()];
      return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,span:Math.max(2,Math.hypot(b.x-a.x,b.y-a.y)),angle:Math.atan2(b.y-a.y,b.x-a.x)};
    };
    const loc=(e:PointerEvent|WheelEvent)=>{
      const r=el.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};
    };
    el.addEventListener('wheel',e=>{
      e.preventDefault();const p=loc(e);this.zoomBy(Math.exp(-clamp(e.deltaY,-320,320)*.0019),p.x,p.y);
    },{...options,passive:false});
    el.addEventListener('pointerdown',e=>{
      if((e.target as Element).closest('#cm-area,[data-army-id],[data-battle-id],[data-node-info]'))return;
      const p=loc(e);this.pointers.set(e.pointerId,p);
      if(this.pointers.size===1)this.press={...p,rotate:e.button===2||e.button===1||e.shiftKey,drag:false};
      else if(this.press)this.press.drag=true;
      el.setPointerCapture(e.pointerId);
    },options);
    el.addEventListener('pointermove',e=>{
      const p=loc(e),prev=this.pointers.get(e.pointerId);
      if(!prev||!this.press){
        const id=(e.target as Element).closest<HTMLElement>('[data-node-id]')?.dataset.nodeId??this.pick(p.x,p.y);
        this.controls.hover(id??null);return;
      }
      const before=this.pointers.size===2 ? pinch() : null;
      this.pointers.set(e.pointerId,p);
      const dx=p.x-prev.x,dy=p.y-prev.y;
      if(Math.hypot(p.x-this.press.x,p.y-this.press.y)>4)this.press.drag=true;
      if(!this.press.drag)return;
      this.controls.hover(null);el.classList.add('dragging');this.damping=12;
      if(before){
        const after=pinch(),da=after.angle-before.angle;
        this.goal.yaw-=Math.atan2(Math.sin(da),Math.cos(da));
        this.goal.pitch+=(after.y-before.y)*.19;
        this.zoomBy(after.span/before.span,after.x,after.y);
      }else if(this.press.rotate){this.goal.yaw-=dx*.009;this.goal.pitch+=dy*.24;}
      else{
        const a=this.groundAt(prev.x,prev.y),b=this.groundAt(p.x,p.y);
        if(a&&b){this.goal.x+=a.x-b.x;this.goal.z+=a.z-b.z;}
      }
      this.bound();
    },options);
    el.addEventListener('contextmenu',e=>e.preventDefault(),options);
    const landGeoAt=(px:number,py:number):[number,number]|null=>{
      const hit=this.groundAt(px,py);
      if(!hit || this.atlas.terrain.terrainHeightAtXZ(hit.x,hit.z)<=0.04)return null;
      const ll=this.atlas.projection.invert!([
        (hit.x/BOARD_W+.5)*this.atlas.spec.width,
        (hit.z/BOARD_D+.5)*this.atlas.spec.height,
      ]);
      if(!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1]))return null;
      return [ll[0],ll[1]];
    };
    const end=(e:PointerEvent)=>{
      const p=loc(e),press=this.press;
      this.pointers.delete(e.pointerId);if(this.pointers.size)return;
      this.press=null;el.classList.remove('dragging');
      if(e.type!=='pointerup'||!press||press.drag)return;
      const topEl=document.elementFromPoint(e.clientX,e.clientY);
      // Right-click (without dragging): Mount&Blade / HOI4 quick order, free-march on land, or deselect
      if(press.rotate){
        if(e.button===2){
          const liveHit=this.pickLive(p.x,p.y);
          if(liveHit?.battleId){this.controls.selectBattle?.(liveHit.battleId);return;}
          const nodeId=topEl?.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId??this.pick(p.x,p.y);
          if(nodeId){this.controls.rightClickNode?.(nodeId);return;}
          const ll=this.controls.clickGround ? landGeoAt(p.x,p.y) : null;
          if(ll && this.controls.clickGround)this.controls.clickGround(ll[0],ll[1],true);
          else this.controls.rightClickEmpty?.();
        }
        return;
      }
      if(topEl?.closest('[data-army-id],[data-battle-id],[data-node-info]'))return;
      // Direct click on a DOM town pill must ALWAYS win over 3D raycasts underneath it!
      const domNodeId=topEl?.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId;
      if(domNodeId){
        clearTimeout(this.clickTimer);
        this.lastTap=null;
        this.controls.select(domNodeId);
        return;
      }
      const liveHit=this.pickLive(p.x,p.y);
      if(liveHit?.battleId){this.controls.selectBattle?.(liveHit.battleId);return;}
      if(liveHit?.armyId){this.controls.selectArmy?.(liveHit.armyId);return;}
      const id=this.pick(p.x,p.y);
      const t=performance.now(),last=this.lastTap;
      clearTimeout(this.clickTimer);
      if(id){
        // Instant crisp response on town click (zero 250ms sluggish delay!)
        this.lastTap=null;
        this.controls.select(id);
        return;
      }
      // Classic Mount & Blade single left-click on European landmass -> free march!
      if(this.controls.clickGround){
        const ll=landGeoAt(p.x,p.y);
        if(ll){
          this.lastTap=null;
          this.controls.clickGround(ll[0],ll[1],false);
          return;
        }
      }
      if(last && t-last.t<340 && Math.hypot(last.x-p.x,last.y-p.y)<12){
        this.lastTap=null;
        const hit=this.groundAt(p.x,p.y);
        if(hit)Object.assign(this.goal,{x:hit.x,z:hit.z,distance:Math.max(NEAR,this.goal.distance*.45)});
        this.bound();
      }else{
        this.lastTap={t,...p};
      }
    };
    el.addEventListener('pointerup',end,options);el.addEventListener('pointercancel',end,options);
    el.addEventListener('pointerleave',()=>this.controls.hover(null),options);
    el.addEventListener('click',e=>{
      if(e.detail===0){const id=(e.target as Element).closest<HTMLElement>('[data-node-id]')?.dataset.nodeId;if(id)this.controls.select(id);}
    },options);
  }

  progress(next:CampaignProgress,stamp?:string,fraction=0){
    if(!this.scene)return;
    this.surface.updateProgress(next,stamp,fraction);
    const conquered=new Set(next.conquered);
    const useInitial=next.conquered.length===0;
    const owners:Record<string,'france'|'coalition'>={};
    for(const n of this.atlas.chapter.nodes){
      owners[n.id]=conquered.has(n.id)||(useInitial&&n.initialOwner==='france')?'france':'coalition';
    }
    this.units.syncOwners(owners);
    if(stamp)this.units.stamp(stamp,fraction);
    this.shadowX=Infinity;
  }
  private frame=(now:number)=>{
    if(!this.renderer||!this.scene)return;
    const dt=Math.min(.12,(now-(this.last||now))/1000);this.last=now;
    for(const k of ['x','z','distance','pitch','yaw'] as const)this.pose[k]=T.MathUtils.damp(this.pose[k],this.goal[k],this.damping,dt);
    this.updateCamera();
    const p=this.pose,t=now/1000;
    this.candles(t);this.units.tick(t,dt,p.yaw,this.hovered);this.surface.tick(t,dt,p.distance);
    this.controls.tick?.(this,dt,t);
    const close=p.distance<68,size=close?Math.max(12,p.distance*.65):125;
    const x=close?p.x:0,z=close?p.z:0;
    if(Math.abs(x-this.shadowX)+Math.abs(z-this.shadowZ)>.2||Math.abs(size-this.shadowDistance)>.22||t-this.lastShadow>(close?.2:2.5)){
      this.sun.position.set(x-92,55,z+44);this.sun.target.position.set(x,0,z);
      const cam=this.sun.shadow.camera;
      Object.assign(cam,{left:-size,right:size,top:size,bottom:-size,near:.1,far:290});cam.updateProjectionMatrix();
      this.sun.shadow.normalBias=close?.008:.04;
      this.renderer.shadowMap.needsUpdate=true;
      this.shadowDistance=size;this.shadowX=x;this.shadowZ=z;this.lastShadow=t;
    }
    this.controls.overlay(this);
    this.renderer.render(this.scene,this.camera);
    this.rafId=requestAnimationFrame(this.frame);
  };
  dispose(){
    cancelAnimationFrame(this.rafId);clearTimeout(this.clickTimer);
    this.observer?.disconnect();this.events.abort();this.pointers.clear();
    this.liveLayer?.dispose();this.liveLayer=null;
    if(this.scene)disposeMeshes(this.scene,this.surface?.extraTextures);
    if(this.renderer){
      this.renderer.renderLists.dispose();this.renderer.dispose();
      try{this.renderer.forceContextLoss();}catch{/* An externally lost context is already inactive. */}
    }
    this.canvas.remove();this.scene=null;this.renderer=null;
  }
}

