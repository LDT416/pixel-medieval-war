import {shotGeometry} from './shotModel';
import {ironMaterial} from './ordnanceMaterials';
import {CrewStandees} from './crewStandees';
import {FieldGuns3d} from './fieldGuns3d';
import {StrategicLayer} from './strategicLayer';
import {CameraGestures,groundOffset,viewElevation} from './cameraGestures';
import {WIDTH,HEIGHT} from '../../sim/maps';
import * as T from 'three';
import type { SimWorld } from '../../sim/world';
import {Tracers3d} from './tracers3d';
import {Emplacements3d} from './emplacements3d';
import { roundPosition } from '../../sim/combat';
import { Standees,upload } from './spriteAtlas';
import { createTerrain,terrainHeight,toX,toZ,fromX,fromZ,SCALE } from './terrain3d';
import { BattlefieldLight,type Lighting } from './lightingPresets';
import { PostFx } from './postFx';
import { GoreSystem } from './goreSystem3d';
import { SmokeSystem } from './smokeSystem3d';
export class ArenaRenderer3d{
    private renderer:T.WebGLRenderer;private scene=new T.Scene();
    readonly tracers=new Tracers3d(this.scene);
    private entryEdges=new T.Group();
    private crew=new CrewStandees(this.scene);
    private guns=new FieldGuns3d(this.scene);
    private emplacements=new Emplacements3d(this.scene);
    private camera=new T.PerspectiveCamera(28,1,.3,24000);
    lights:BattlefieldLight; smoke:SmokeSystem; gore!:GoreSystem;
    private standees:Standees;private post=new PostFx();private terrain:ReturnType<typeof createTerrain>;
    private target=new T.Vector3();private goal=new T.Vector3();private distance=158;private desired=158;
    private held=new Set<string>();private balls:T.InstancedMesh;private shells:T.InstancedMesh;private matrix=new T.Matrix4();
    private strategy:StrategicLayer;
    get mapSheet(){return this.strategy.sheet;}
    private gestures!:CameraGestures;
    private quality=0;private slowSamples=0;
    private mobile=matchMedia('(pointer:coarse)').matches || (navigator.maxTouchPoints>0 && Math.min(innerWidth,innerHeight)<=600);
    /** 最近一次手动操作镜头的时间（毫秒），自动导播在此后一段时间内让位。 */
    userAt=-1e9;
    get drawCalls(){return this.renderer.info.render.calls;}
    get lighting(){return this.lights.mode;}
    get zoom(){return this.distance;}
    get mobileMode(){return this.mobile;}
    get cameraInfo(){return {distance:this.distance,desired:this.desired,x:fromX(this.target.x),y:fromZ(this.target.z),quality:this.quality};}
    private yaw=0;
    rotateBy(angle:number){this.yaw+=angle;this.userAt=performance.now();}
    private oriented(x:number,z:number){
        return {x:x*Math.cos(this.yaw)+z*Math.sin(this.yaw),z:z*Math.cos(this.yaw)-x*Math.sin(this.yaw)};
    }
    ground(clientX:number,clientY:number){
        const rect=this.canvas.getBoundingClientRect();
        const nx=(clientX-rect.left)*2/rect.width-1,ny=1-(clientY-rect.top)*2/rect.height;
        const ray=new T.Raycaster();
        ray.setFromCamera(new T.Vector2(nx,ny),this.camera);
        const hit=new T.Vector3();
        for(let i=0;i<4;i++){
            const height=i?terrainHeight(hit.x,hit.z):this.target.y;
            ray.ray.intersectPlane(new T.Plane(new T.Vector3(0,1,0),-height),hit);
        }
        return {x:fromX(hit.x),y:fromZ(hit.z)};
    }
    panView(dx:number,dz:number){
        const d=this.oriented(dx,dz);this.panTo(this.goal.x+d.x,this.goal.z+d.z);
    }
    get visiblePolygon(){
        return [[-1,1],[1,1],[1,-1],[-1,-1]].map(([x,y])=>{
            const off=groundOffset(x,y,this.distance,this.camera.aspect),p=this.oriented(off.x,off.z);
            return {x:fromX(this.target.x+p.x),y:fromZ(this.target.z+p.z)};
        });
    }
    setQuality(low:boolean){this.quality=low?3:0;this.renderer.shadowMap.enabled=!low;this.resize();}
    observeFps(fps:number){
        if(!this.mobile || this.quality>=3)return;
        this.slowSamples=fps<30?this.slowSamples+1:0;
        if(this.slowSamples<4)return;this.slowSamples=0;this.quality++;
        if(this.quality===1)this.renderer.shadowMap.enabled=false;
        else if(this.quality===2)this.smoke.reduceParticles();
        else this.resize();
    }
    private constructor(private canvas:HTMLCanvasElement){
        this.renderer=new T.WebGLRenderer({canvas,antialias:false,powerPreference:'high-performance'});
        this.renderer.shadowMap.enabled=true;
        // r187 folds the former PCFSoftShadowMap into its filtered PCF implementation.
        this.renderer.shadowMap.type=T.PCFShadowMap;
        this.renderer.toneMapping=T.ACESFilmicToneMapping;this.renderer.toneMappingExposure=1.09;
        this.renderer.info.autoReset=false;
        this.lights=new BattlefieldLight(this.scene);this.terrain=createTerrain(this.scene);
        this.standees=new Standees(this.scene);this.smoke=new SmokeSystem(this.scene,this.lights);
        const iron=ironMaterial();
        this.balls=new T.InstancedMesh(shotGeometry(.40),iron,320);
        this.shells=new T.InstancedMesh(shotGeometry(.40,true),iron,320);
        this.strategy=new StrategicLayer(this.scene);
        for(const m of [this.balls,this.shells]){m.count=0;m.frustumCulled=false;this.scene.add(m);}
        this.scene.add(this.entryEdges);
        this.resize();this.desired=this.distance=Math.min(300,Math.max(190,330/this.camera.aspect));this.controls();
        new ResizeObserver(()=>this.resize()).observe(canvas);
    }
    static async create(canvas:HTMLCanvasElement){
        const arena=new ArenaRenderer3d(canvas);
        [arena.gore]=await Promise.all([GoreSystem.create(arena.scene,arena.lights),arena.terrain.load(),arena.standees.ready]);
        return arena;
    }
    private resize(){
        const w=Math.max(1,this.canvas.clientWidth),h=Math.max(1,this.canvas.clientHeight);
        const dpr=Math.min(window.devicePixelRatio,this.mobile?1.25:1.5,1700/Math.max(w,h))*(this.quality>=3?.7:1);
        this.renderer.setPixelRatio(dpr);this.renderer.setSize(w,h,false);this.post.size(Math.floor(w*dpr),Math.floor(h*dpr));
        this.camera.aspect=w/h;this.camera.updateProjectionMatrix();
    }
    screen(x:number,y:number,height=3){const sx=toX(x),sz=toZ(y);return new T.Vector3(sx,terrainHeight(sx,sz)+height,sz).project(this.camera);}
    panTo(x:number,z:number){this.goal.set(T.MathUtils.clamp(x,-WIDTH*SCALE/2,WIDTH*SCALE/2),0,T.MathUtils.clamp(z,-HEIGHT*SCALE/2,HEIGHT*SCALE/2));}
    private limitZoom(d:number){
        const full=Math.max(1050,WIDTH*SCALE*2.65/this.camera.aspect,HEIGHT*SCALE*1.9);
        return T.MathUtils.clamp(d,28,full);
    }
    zoomTo(d:number){this.desired=this.limitZoom(d);}
    zoomBy(factor:number){this.userAt=performance.now();this.zoomTo(this.desired*factor);}
    viewPoint(x:number,y:number){this.userAt=performance.now();this.focus(x,y);}
    /** 自动导播：平滑推到模拟坐标 (x,y)。 */
    focus(x:number,y:number,d?:number){this.panTo(toX(x),toZ(y));if(d)this.zoomTo(d);}
    entryCamera(x:number,y:number,d=130){this.focus(x,y,d);this.target.copy(this.goal);this.distance=this.desired;this.userAt=-1e9;}
    home(world:SimWorld){const p=world.frontline();this.panTo(toX(p.x),toZ(p.y));}
    setLighting(mode:Lighting){this.lights.set(mode);this.standees.rim.value.copy(this.lights.rim);}
    /** 新一局：地形随地图种子重建，清空残留。 */
    private rebuildEdges(){
        for(const child of [...this.entryEdges.children]){
            const edge=child as T.Line<T.BufferGeometry,T.LineDashedMaterial>;
            edge.geometry.dispose();edge.material.dispose();this.entryEdges.remove(edge);
        }
        for(const x of [0,WIDTH]){
            const sx=toX(x),points=Array.from({length:65},(_,i)=>{
                const z=toZ(HEIGHT*i/64);return new T.Vector3(sx,terrainHeight(sx,z)+.12,z);
            });
            const geometry=new T.BufferGeometry().setFromPoints(points);
            const material=new T.LineDashedMaterial({color:0xd8caaa,dashSize:2,gapSize:1.8,transparent:true,opacity:.65});
            this.entryEdges.add(new T.Line(geometry,material).computeLineDistances());
        }
    }
    reset(){this.yaw=0;this.terrain.rebuild();this.rebuildEdges();this.emplacements.reset();this.gore.reset();this.smoke.reset();this.tracers.reset();this.lights.reset();this.balls.count=this.shells.count=0;this.panTo(0,0);}
    advanceEffects(w:SimWorld,dt:number){this.gore.update(dt);this.smoke.update(w.ended?[]:w.units,dt);}
    events(w:SimWorld){this.tracers.observe(w,this.smoke);for(const e of w.events){this.gore.event(e);this.smoke.event(e);}}
    private controls(){
        const c=this.canvas,touch=()=>{this.userAt=performance.now();};
        this.gestures=new CameraGestures(c,{distance:()=>this.desired,clampZoom:d=>this.limitZoom(d),
            zoom:d=>this.zoomTo(d),touch,rotate:angle=>this.rotateBy(angle),move:(dx,dz)=>this.panView(dx,dz)});
        const keys=['q','e','w','a','s','d','arrowup','arrowdown','arrowleft','arrowright'];
        window.addEventListener('keydown',e=>{const k=e.key.toLowerCase();if(keys.includes(k)){e.preventDefault();this.held.add(k);touch();}});
        window.addEventListener('keyup',e=>this.held.delete(e.key.toLowerCase()));
        window.addEventListener('blur',()=>this.held.clear());
    }
    render(w:SimWorld,realDt:number,dt:number,alpha:number){
        this.entryEdges.visible=w.tick<w.deployEnd;
        this.gestures.update(realDt);
        const key=(a:string,b:string)=>Number(this.held.has(a)||this.held.has(b));
        const step=this.distance*.68*realDt;
        if(this.held.has('q')||this.held.has('e'))this.rotateBy((Number(this.held.has('e'))-Number(this.held.has('q')))*realDt);
        if(this.held.size)this.panView((key('d','arrowright')-key('a','arrowleft') )*step,(key('s','arrowdown')-key('w','arrowup'))*step);
        const smooth=1-Math.exp(-realDt*(performance.now()-this.userAt<1500?11:2.6));
        this.distance=T.MathUtils.lerp(this.distance,this.desired,smooth);this.target.lerp(this.goal,smooth);
        this.target.y=terrainHeight(this.target.x,this.target.z);
        const elevation=viewElevation(this.distance);
        this.camera.position.copy(this.target);this.camera.position.y+=this.distance*Math.sin(elevation)+this.tracers.cameraKick(this.target.x,this.target.z,this.distance,w.tick+alpha);this.camera.position.z+=this.distance*Math.cos(elevation)*Math.cos(this.yaw);this.camera.position.x+=this.distance*Math.cos(elevation)*Math.sin(this.yaw);this.camera.lookAt(this.target);
        this.terrain.updateView(this.target.x,this.target.z,this.distance,this.camera.aspect);
        this.terrain.wind.value+=dt;this.lights.update(this.target,this.distance,this.camera.aspect,dt);
        this.strategy.update(w,this.distance,realDt,this.canvas.clientHeight,performance.now());
        this.emplacements.update(w);
        const soldierFade=this.strategy.soldierOpacity;this.smoke.setDistant(1-soldierFade);
        this.guns.draw(w,alpha,soldierFade);this.crew.draw(w,alpha,soldierFade);
        this.standees.mesh.visible=this.standees.ao.visible=soldierFade>.005;
        const spriteMaterial=this.standees.mesh.material as T.Material;
        if(spriteMaterial.transparent!==(soldierFade<.995)){spriteMaterial.transparent=soldierFade<.995;spriteMaterial.needsUpdate=true;}
        spriteMaterial.opacity=soldierFade;spriteMaterial.alphaTest=.45*soldierFade;
        (this.standees.ao.material as T.Material).opacity=soldierFade;
        if(this.standees.mesh.visible)this.standees.draw(w.units,w.companies,w.tick,alpha);this.advanceEffects(w,dt);
        this.balls.count=this.shells.count=0;
        for(const round of w.rounds){
            const mesh=round.shell?this.shells:this.balls;
            if(mesh.count>=mesh.instanceMatrix.count)continue;
            const p=roundPosition(round,alpha),x=toX(p.x),z=toZ(p.y);
            this.matrix.makeRotationZ((round.age+alpha)*.073);
            this.matrix.setPosition(x,terrainHeight(x,z)+Math.max(.36,p.h),z);
            mesh.setMatrixAt(mesh.count++,this.matrix);
        }
        for(const s of this.tracers.resting){
            if(this.balls.count>=this.balls.instanceMatrix.count)break;
            this.balls.setMatrixAt(this.balls.count++,this.matrix.makeTranslation(s.p.x,s.p.y,s.p.z));
        }
        this.tracers.draw(w.tick,alpha,this.canvas.clientWidth,this.canvas.clientHeight,this.distance,this.camera);
        upload(this.balls.instanceMatrix,this.balls.count);upload(this.shells.instanceMatrix,this.shells.count);this.renderer.info.reset();
        this.post.draw(this.renderer,this.strategy.full?this.strategy.overview:this.scene,this.camera);
    }
}
