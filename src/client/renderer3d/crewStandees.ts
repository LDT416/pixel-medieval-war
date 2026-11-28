import {motionFor} from './motionFor';
const crewSheet={counts:{stand:4,crewLoad:4,crewLay:4,crewPush:4,crewFire:4,recoil:4,die:4,kneel:4,flee:4},fallback:false};
import * as T from 'three';
import type {SimWorld} from '../../sim/world';
import {makeCrewSheet,crewMotions} from '../spriteBaker';
import {terrainHeight,toX,toZ} from './terrain3d';
import {attribute,upload} from './spriteAtlas';

/** A single plane per gunner, using the same pixel painter as the original gun-crew sprites. */
export class CrewStandees {
    private mesh:T.InstancedMesh;
    private tile:T.InstancedBufferAttribute;
    private o=new T.Object3D();
    constructor(scene:T.Scene){
        const {sheet,columns,rows}=makeCrewSheet();
        const map=new T.CanvasTexture(sheet);
        map.minFilter=map.magFilter=T.NearestFilter;map.generateMipmaps=false;map.colorSpace=T.SRGBColorSpace;
        const g=new T.PlaneGeometry(1,1);
        const cap=1024;
        this.tile=attribute(g,'crewTile',cap,3);
        const material=new T.MeshLambertMaterial({map,alphaTest:.5,side:T.DoubleSide});
        const depth=new T.MeshDepthMaterial({map,alphaTest:.5,side:T.DoubleSide,depthPacking:T.RGBADepthPacking});
        for(const m of [material,depth])m.onBeforeCompile=shader=>{
            shader.vertexShader='attribute vec3 crewTile;\n'+shader.vertexShader.replace('#include <uv_vertex>',
                '#include <uv_vertex>\n vMapUv=(vec2(mix(uv.x,1.-uv.x,crewTile.z),uv.y)+crewTile.xy)/vec2('+columns+'.0,'+rows+'.0);');
        };
        this.mesh=new T.InstancedMesh(g,material,cap);
        this.mesh.name='artillery-crew-pixel-standees';this.mesh.count=0;this.mesh.frustumCulled=false;
        this.mesh.customDepthMaterial=depth;this.mesh.castShadow=this.mesh.receiveShadow=true;scene.add(this.mesh);
    }
    draw(w:SimWorld,alpha:number,opacity:number){
        let n=0;
        const mat=this.mesh.material as T.MeshLambertMaterial;
        mat.opacity=opacity;mat.transparent=opacity<.995;this.mesh.visible=opacity>.005;
        if(!this.mesh.visible)return;
        for(const c of w.companies)if(c.gunCount)for(const u of c.members){
            if(u.gunId===undefined || u.hp<=0 || n>=this.mesh.instanceMatrix.count)continue;
            const gun=w.units[u.gunId],x=toX(u.px+(u.x-u.px)*alpha),z=toZ(u.py+(u.y-u.py)*alpha);
            const motion=Math.max(0,crewMotions.findIndex(pose=>pose===u.pose));
            const {fr:frame,lift,roll}=motionFor(u,c,w.tick,crewSheet);
            this.tile.setXYZ(n,motion*4+frame,5-(u.faction*3+u.crewStation!%3),Number(gun.x<u.x));
            const size=2.12;
            this.o.rotation.set(-.139626,0,roll);this.o.scale.set(size,size,1);
            this.o.position.set(x,terrainHeight(x,z)+size*14/32+lift,z-size*.060);
            this.o.updateMatrix();this.mesh.setMatrixAt(n++,this.o.matrix);
        }
        this.mesh.count=n;upload(this.tile,n);upload(this.mesh.instanceMatrix,n);
    }
}
