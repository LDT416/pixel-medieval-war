import * as T from 'three';
import type {BattleEvent,Company,Soldier} from '../../sim/arenaTypes';
import type {SimWorld} from '../../sim/world';
import {acidWave,getEldritchUnitSpec,lanternRadius,type EldritchKey} from '../../sim/eldritch/eldritchUnits';
import {eldritchArt} from './eldritchArt';
import {terrainHeight,toX,toZ,SCALE} from './terrain3d';

const textures=new Map<EldritchKey,T.Texture>();
function texture(key:EldritchKey){
    const saved=textures.get(key);
    if(saved)return saved;
    const art=eldritchArt(key);
    const map:T.Texture=new T.CanvasTexture(art.canvas);
    map.colorSpace=T.SRGBColorSpace;
    map.minFilter=map.magFilter=T.NearestFilter;
    map.generateMipmaps=false;
    textures.set(key,map);
    return map;
}

export class EldritchStandeeMaterial extends T.ShaderMaterial {
    constructor(key:EldritchKey){
        super({uniforms:{map:{value:texture(key)},uTime:{value:0},organic:{value:key==='silver_guard'?0:1},isTitan:{value:key==='shoggoth_titan'?1:0}},
            side:T.DoubleSide,
            vertexShader:`
            uniform float uTime,organic;
            attribute vec3 motion; // movement, hit flash, silver burn
            varying vec2 v; varying vec2 flash;
            void main(){
                v=uv;flash=motion.yz;
                vec4 foot=instanceMatrix[3];
                float phase=uTime*2.4+foot.x*.72+foot.z*.31;
                vec2 size=vec2(instanceMatrix[0].x,instanceMatrix[1].y);
                vec2 pos=vec2(position.x*(1.+.032*organic*sin(phase)),uv.y);
                pos.x+=organic*.045*uv.y*uv.y*sin(phase*1.4+uv.y*4.);
                pos.y*=1.+organic*.021*sin(phase)+motion.x*.025*abs(sin(phase*2.));
                vec4 eye=modelViewMatrix*foot;
                eye.xy+=pos*size;
                gl_Position=projectionMatrix*eye;
            }`,
            fragmentShader:`
            uniform sampler2D map;
            uniform float uTime,organic,isTitan;
            varying vec2 v;varying vec2 flash;
            float eHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
            float eNoise(vec2 p){
                vec2 i=floor(p),f=fract(p);
                f=f*f*(3.-2.*f);
                return mix(mix(eHash(i),eHash(i+vec2(1.,0.)),f.x),mix(eHash(i+vec2(0.,1.)),eHash(i+vec2(1.,1.)),f.x),f.y);
            }
            void main(){
                vec4 ink=texture2D(map,v);if(ink.a<.48)discard;
                // 真实 sRGB->Linear 压实，避免 ShaderMaterial 在 ACES + Bloom 下过曝成惨白纸板
                vec3 lin=pow(max(ink.rgb,vec3(0.0)),vec3(2.05));
                vec2 texel=1./vec2(textureSize(map,0));
                float aR=texture2D(map,v+vec2(texel.x,0.)).a;
                float aL=texture2D(map,v-vec2(texel.x,0.)).a;
                float aU=texture2D(map,v+vec2(0.,texel.y)).a;
                float aD=texture2D(map,v-vec2(0.,texel.y)).a;
                float rim=1.-min(aR,aU);
                float interior=step(.82,min(min(aR,aL),min(aU,aD)));
                float eye=smoothstep(.10,.42,ink.g-ink.r);
                // 异界生物压为暗墨紫/腐黑血肉质地，银弹近卫保留复古金属可读性
                vec3 body=mix(lin*0.86,lin*vec3(0.46,0.40,0.52),organic);
                vec3 rimCol=mix(vec3(.24,.20,.14),mix(vec3(.22,.05,.12),vec3(.07,.24,.20),v.y),organic);
                vec3 lit=body+rim*rimCol*0.62+vec3(.12,.38,.22)*eye*organic*(.65+.35*sin(uTime*3.8));

                // 修格斯巨像专属克苏鲁深渊血肉着色：油黑暗紫基底(#1c1026) + 暗猩红脉动血裂 + 苍白幽青发光多眼
                if(isTitan>0.5){
                    float lum=dot(lin,vec3(0.299,0.587,0.114));
                    // 压掉锈棕泥土暖色，转向油亮深渊暗紫血肉（#1c1026 基调）
                    vec3 oilBase=vec3(0.018,0.008,0.032)+vec3(0.115,0.052,0.185)*pow(clamp(lum*1.65,0.,1.),0.88);
                    float slimeWave=eNoise(v*11.0+vec2(sin(uTime*0.45)*0.4,uTime*0.22));
                    float slickSheen=smoothstep(0.56,0.90,lum*0.65+slimeWave*0.55);
                    vec3 titanBody=mix(oilBase,oilBase+vec3(0.045,0.068,0.115),slickSheen*0.58);
                    // 保留轻微贴图暗紫轮廓细节，杜绝脏棕块感
                    titanBody=mix(titanBody,lin*vec3(0.22,0.11,0.30),0.22);

                    // 程序化暗猩红血脉裂隙低频呼吸脉动
                    float warp=eNoise(v*6.5+vec2(0.0,uTime*0.18))*1.35;
                    float ridgeA=abs(sin((v.x*13.0+v.y*7.5+warp*2.6)));
                    float ridgeB=abs(sin((v.x*7.0-v.y*15.5+warp*2.1)+1.7));
                    float veinMask=(1.-smoothstep(0.025,0.125,min(ridgeA,ridgeB)))*interior;
                    float veinCluster=smoothstep(0.36,0.72,eNoise(v*4.8+vec2(2.3,-uTime*0.12)));
                    float breath=0.38+0.62*pow(0.5+0.5*sin(uTime*1.55-v.y*3.4+warp),2.1);
                    vec3 crimsonVein=vec3(0.72,0.045,0.125)*veinMask*veinCluster*breath*0.95;

                    // 苍白幽青发光多眼斑点（躯干核心区错落闪烁 + 暗瞳扫视）
                    vec2 eyeGrid=v*vec2(8.5,10.5);
                    vec2 cell=floor(eyeGrid);
                    vec2 fUv=fract(eyeGrid)-0.5;
                    float cellRnd=eHash(cell+vec2(7.3,19.1));
                    float coreZone=interior*smoothstep(0.16,0.30,v.y)*(1.-smoothstep(0.76,0.90,v.y))*smoothstep(0.14,0.28,v.x)*(1.-smoothstep(0.72,0.86,v.x));
                    vec3 multiEyes=vec3(0.0);
                    if(cellRnd>0.58 && coreZone>0.01){
                        vec2 jitter=(vec2(eHash(cell+3.1),eHash(cell+9.7))-0.5)*0.42;
                        vec2 p=fUv-jitter;
                        float blink=smoothstep(-0.88,-0.55,sin(uTime*(0.9+cellRnd*1.1)+cellRnd*18.0));
                        vec2 ep=vec2(p.x,p.y/max(0.18,blink));
                        float rad=mix(0.13,0.23,fract(cellRnd*13.7));
                        float d=length(ep);
                        float socket=1.-smoothstep(rad*0.85,rad*1.55,d);
                        float sclera=1.-smoothstep(rad*0.48,rad,d);
                        vec2 gaze=vec2(sin(uTime*0.8+cellRnd*12.0),cos(uTime*0.65+cellRnd*9.0))*rad*0.22;
                        float pupil=1.-smoothstep(rad*0.24,rad*0.42,length(ep-gaze));
                        float eyePulse=0.72+0.28*sin(uTime*2.8+cellRnd*23.0);
                        titanBody*=1.-socket*0.68*coreZone;
                        vec3 paleCyan=vec3(0.56,0.98,0.88)*sclera*(1.-pupil*0.88)*eyePulse*coreZone;
                        multiEyes+=paleCyan*0.95;
                    }

                    // 巨像深渊边光（暗血紫过渡至幽冷海青）
                    vec3 titanRim=mix(vec3(0.36,0.04,0.20),vec3(0.12,0.46,0.44),v.y);
                    lit=titanBody+crimsonVein+multiEyes+rim*titanRim*0.85+vec3(0.28,0.82,0.68)*eye*(0.72+0.28*sin(uTime*3.6));
                }

                lit+=flash.y*vec3(.10,.14,.26)*(.5+.5*sin(27.*uTime+v.y*25.));
                gl_FragColor=vec4(mix(lit,vec3(.55,.68,.76),flash.x*.65),1.);
            }`});
    }
}

const fieldFragment=`
    uniform float mode,time,fade;
    varying vec2 v;
    float noise(vec2 p){return fract(sin(dot(floor(p),vec2(17.13,83.71)))*4375.57);}
    void main(){
        vec2 p=v*2.-1.;float r=length(p);
        if(r>1.)discard;
        float a=atan(p.y,p.x),alpha;
        vec3 tint;
        if(mode<1.5){
            float ring=1.-smoothstep(.004,.018,abs(r-.96));
            float arc=step(.35,cos(a*22.+time*.4))*step(.898,r)*step(r,.908);
            vec2 sigil=vec2(fract(a*3.5+time*.035)-.5,(r-.862)*7.);
            float rune=(1.-smoothstep(.035,.085,abs(abs(sigil.x)+abs(sigil.y)-.27)))*step(.78,r);
            float wave=.5+.5*cos(r*40.-time*1.7);
            alpha=(.028*wave+.24*ring+.15*arc+.18*rune);
            tint=mode<.5?mix(vec3(.22,.055,.16),vec3(.14,.09,.24),wave*.7+noise(p*145.)*.28):vec3(.68,.46,.16);
        }else if(mode<2.5){
            float grit=noise(p*64.);
            float ripple=.5+.5*sin(r*29.-time*4.+2.*sin(a*5.));
            float bubble=1.-smoothstep(.04,.16,abs(length(fract(p*9.)-.5)-fract(time*.44+noise(p*9.))*.4));
            alpha=(1.-smoothstep(.62,1.,r+.09*grit))*(.40+.25*ripple+.30*bubble);
            tint=mix(vec3(.035,.20,.095),vec3(.33,.88,.36),.45*ripple+.45*bubble);
        }else{
            float pulse=fract(time*1.8);
            alpha=(1.-smoothstep(.025,.09,abs(r-pulse)))*(1.-pulse)*.8;
            tint=vec3(.51,.19,.65);
        }
        gl_FragColor=vec4(tint,fade*alpha);
    }`;

class GroundField extends T.Mesh<T.PlaneGeometry,T.ShaderMaterial>{
    constructor(mode:number,readonly radius:number){
        super(new T.PlaneGeometry(2,2,18,18),new T.ShaderMaterial({
            uniforms:{mode:{value:mode},time:{value:0},fade:{value:1}},
            vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
            fragmentShader:fieldFragment,transparent:true,depthWrite:false,side:T.DoubleSide}));
        this.renderOrder=1;this.frustumCulled=false;
    }
    private anchored=false;
    anchor(x:number,z:number){
        if(this.anchored && Math.hypot(this.position.x-x,this.position.z-z)<.12)return;
        this.anchored=true;this.position.set(x,0,z);
        const p=this.geometry.attributes.position,uv=this.geometry.attributes.uv;
        for(let i=0;i<p.count;i++){
            const dx=(2*uv.getX(i)-1)*this.radius,dz=(2*uv.getY(i)-1)*this.radius;
            p.setXYZ(i,dx,terrainHeight(x+dx,z+dz)+.095,dz);
        }
        p.needsUpdate=true;
    }
}
function release(mesh:T.Mesh|T.Line|T.Points){
    mesh.removeFromParent();mesh.geometry.dispose();
    const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
    materials.forEach(m=>m.dispose());
}
class CreatureBatch{
    readonly mesh:T.InstancedMesh<T.PlaneGeometry,EldritchStandeeMaterial>;
    private shadows:T.InstancedMesh;
    private transform=new T.Matrix4();
    private motion:T.InstancedBufferAttribute;
    constructor(root:T.Group,private key:EldritchKey,capacity:number){
        const geometry=new T.PlaneGeometry(1,1,4,8);
        this.motion=new T.InstancedBufferAttribute(new Float32Array(capacity*3),3);
        geometry.setAttribute('motion',this.motion);
        this.mesh=new T.InstancedMesh(geometry,new EldritchStandeeMaterial(key),capacity);
        const shadowMat=new T.ShaderMaterial({transparent:true,depthWrite:false,
            vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}',
            fragmentShader:'varying vec2 v;void main(){float r=length(2.*v-1.);gl_FragColor=vec4(.014,.017,.032,.43*(1.-smoothstep(.12,1.,r)));}'});
        this.shadows=new T.InstancedMesh(new T.PlaneGeometry(1,1).rotateX(-Math.PI/2),shadowMat,capacity);
        this.shadows.frustumCulled=this.mesh.frustumCulled=false;
        root.add(this.mesh,this.shadows);this.reset();
    }
    reset(){this.mesh.count=this.shadows.count=0;}
    add(c:Company,u:Soldier,t:number,alpha:number,height:number){
        const idx=this.mesh.count++,x=toX(T.MathUtils.lerp(u.px,u.x,alpha)),z=toZ(T.MathUtils.lerp(u.py,u.y,alpha));
        const y=terrainHeight(x,z),img=this.mesh.material.uniforms.map.value.image;
        this.transform.makeScale(height*img.width/img.height*(u.face<0?-1:1),height,1).setPosition(x,y+.045,z);
        this.mesh.setMatrixAt(idx,this.transform);
        this.shadows.setMatrixAt(this.shadows.count++,this.transform.makeScale(height*.68,1,height*.32).setPosition(x,y+.075,z));
        this.motion.setXYZ(idx,u.moving?1:0,Math.max(0,1-(t-u.hitAt)/6),(c.suppressedUntil??0)>t?1:0);
    }
    upload(time:number){
        const external=eldritchArt(this.key).external;
        const map=this.mesh.material.uniforms.map.value as T.Texture;
        if(external && map.image!==external){map.dispose();map.image=external;map.needsUpdate=true;}
        this.mesh.material.uniforms.uTime.value=time;this.motion.needsUpdate=true;
        this.mesh.instanceMatrix.needsUpdate=this.shadows.instanceMatrix.needsUpdate=true;
    }
    dispose(){release(this.mesh);this.mesh.dispose();release(this.shadows);this.shadows.dispose();}
}
function acidSplash(){
    const geometry=new T.BufferGeometry();
    const velocities=[];
    for(let i=0;i<22;i++){
        const angle=i*2.39996,speed=2.4+(i%5)*.65;
        velocities.push(Math.cos(angle)*speed,3+(i%7)*.46,Math.sin(angle)*speed);
    }
    geometry.setAttribute('position',new T.Float32BufferAttribute(velocities,3));
    const material=new T.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{age:{value:0}},
        vertexShader:`uniform float age;void main(){
            vec3 offset=position*age;offset.y=max(0.,offset.y-6.*age*age);
            vec4 eye=modelViewMatrix*vec4(offset,1.);
            gl_Position=projectionMatrix*eye;gl_PointSize=clamp(320./max(1.,-eye.z),1.,6.);
        }`,fragmentShader:`uniform float age;void main(){
            if(length(gl_PointCoord-.5)>.5)discard;
            gl_FragColor=vec4(.40,.85,.26,max(0.,1.-age));
        }`});
    return new T.Points(geometry,material);
}
interface Effect {field:GroundField;arc?:T.Line;splash?:ReturnType<typeof acidSplash>;born:number;life:number}
export class EldritchVisuals{
    private root=new T.Group();
    private batches=new Map<EldritchKey,CreatureBatch>();
    private fields=new Map<number,GroundField>();
    private bars=new Map<number,T.Sprite>();
    private effects:Effect[]=[];
    constructor(scene:T.Scene){scene.add(this.root);}
    reset(){
        for(const b of this.batches.values())b.dispose();
        for(const field of this.fields.values())release(field);
        for(const bar of this.bars.values()){bar.removeFromParent();bar.material.map?.dispose();bar.material.dispose();}
        for(const e of this.effects){release(e.field);if(e.arc)release(e.arc);if(e.splash)release(e.splash);}
        this.batches.clear();this.fields.clear();this.bars.clear();this.effects=[];
    }
    event(e:BattleEvent,tick:number){
        if(e.type!=='eldritchWave'||e.endX===undefined||e.endY===undefined)return;
        const acid=e.damageChannel==='acid',x=toX(e.endX),z=toZ(e.endY);
        const field=new GroundField(acid?2:3,(acid?acidWave.blastRadius!:78)*SCALE);
        field.anchor(x,z);this.root.add(field);
        const effect:Effect={field,born:tick,life:acid?240:30};
        if(acid){
            const sx=toX(e.x),sz=toZ(e.y),sy=terrainHeight(sx,sz)+6.7,ey=terrainHeight(x,z)+.12;
            const points=Array.from({length:35},(_,i)=>{
                const f=i/34;
                return new T.Vector3(sx+(x-sx)*f,sy+(ey-sy)*f+20*f*(1-f),sz+(z-sz)*f);
            });
            effect.arc=new T.Line(new T.BufferGeometry().setFromPoints(points),new T.LineBasicMaterial({color:0x9af49c}));
            effect.splash=acidSplash();
            effect.splash.position.set(x,ey,z);effect.splash.visible=false;
            this.root.add(effect.arc,effect.splash);
        }
        this.effects.push(effect);
    }
    private healthBar(c:Company,u:Soldier,height:number,alpha:number){
        let bar=this.bars.get(c.id);
        if(!bar){
            const canvas=document.createElement('canvas');canvas.width=64;canvas.height=6;
            const map=new T.CanvasTexture(canvas);map.magFilter=map.minFilter=T.NearestFilter;map.colorSpace=T.SRGBColorSpace;
            bar=new T.Sprite(new T.SpriteMaterial({map,depthWrite:false}));bar.scale.set(7,.65,1);
            this.bars.set(c.id,bar);this.root.add(bar);
        }
        const hp=Math.ceil(60*u.hp/4200);
        if(hp!==bar.userData.hp){
            const map=bar.material.map!,ctx=(map.image as HTMLCanvasElement).getContext('2d')!;
            ctx.fillStyle='#171024';ctx.fillRect(0,0,64,6);
            ctx.fillStyle='#652746';ctx.fillRect(2,2,60,2);ctx.fillStyle='#7edac6';ctx.fillRect(2,2,hp,2);
            map.needsUpdate=true;bar.userData.hp=hp;
        }
        const x=toX(T.MathUtils.lerp(u.px,u.x,alpha)),z=toZ(T.MathUtils.lerp(u.py,u.y,alpha));
        bar.center.set(.5,-height*.83/.65-.5);
        bar.position.set(x,terrainHeight(x,z),z);bar.visible=true;
    }
    draw(w:SimWorld,alpha:number,visible:boolean){
        this.root.visible=visible;
        for(const batch of this.batches.values())batch.reset();
        for(const f of this.fields.values())f.visible=false;
        for(const b of this.bars.values())b.visible=false;
        const tick=w.tick+alpha,time=tick/30;
        for(const c of w.companies){
            const spec=getEldritchUnitSpec(c.variant);
            if(!spec||!c.alive||!visible)continue;
            const key=c.variant as EldritchKey;
            let batch=this.batches.get(key);
            if(!batch){
                const capacity=w.companies.reduce((n,h)=>n+(h.variant===key?h.peak:0),0);
                batch=new CreatureBatch(this.root,key,capacity);this.batches.set(key,batch);
            }
            const height=1.74*spec.entityScale.renderScale;
            for(const u of c.members)if(u.hp>0){
                batch.add(c,u,tick,alpha,height);
                if(c.scaleTier==='titan')this.healthBar(c,u,height,alpha);
            }
            let field=this.fields.get(c.id);
            if(!field){
                field=new GroundField(key==='silver_guard'?1:0,SCALE*(spec.sanity?.fearAuraRadius??lanternRadius));
                this.fields.set(c.id,field);this.root.add(field);
            }
            field.visible=c.status!=='rout';field.anchor(toX(c.x),toZ(c.y));
            field.material.uniforms.time.value=time;
            field.material.uniforms.fade.value=(c.suppressedUntil??0)>tick?.4:1;
        }
        for(const b of this.batches.values())b.upload(time);
        for(let i=this.effects.length-1;i>=0;i--){
            const e=this.effects[i],age=tick-e.born;
            if(age>=e.life){release(e.field);if(e.arc)release(e.arc);if(e.splash)release(e.splash);this.effects.splice(i,1);continue;}
            if(e.arc){
                const head=Math.min(35,Math.ceil(age*2.8)),tail=Math.max(0,Math.floor((age-6)*2.8));
                e.arc.geometry.setDrawRange(tail,Math.max(0,head-tail));
                e.field.visible=age>=10;
            }
            if(e.splash){
                e.splash.visible=age>=10 && age<40;
                e.splash.material.uniforms.age.value=(age-10)/30;
            }
            e.field.material.uniforms.time.value=age/30;
            e.field.material.uniforms.fade.value=Math.min(1,(e.life-age)/Math.min(e.life,50));
        }
    }
}
