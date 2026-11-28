import * as T from 'three';
import type {Layout} from '../../sim/maps';
import {Rng} from '../../sim/rng';
import type {Scenario,Placement} from '../../sim/scenario';

/** Orthographic planning table. Coordinates use the same normalized map space as saved deployments. */
export class DeploymentTable {
    private renderer=new T.WebGLRenderer({antialias:true,alpha:false});
    private scene=new T.Scene();
    private camera=new T.OrthographicCamera(-100,100,50,-50,.1,300);
    private pieces=new T.Group();
    private ghost=new T.Mesh(new T.BoxGeometry(1,1,1),new T.MeshBasicMaterial({color:0xf5d595,transparent:true,opacity:.62}));
    private observer:ResizeObserver;
    private materials=new Map<number,T.MeshStandardMaterial>();
    constructor(private board:HTMLElement,scenario:Scenario,seed:number,l:Layout){
        const canvas=this.renderer.domElement;canvas.className='table-scene';board.prepend(canvas);
        this.camera.position.set(0,112,28);this.camera.lookAt(0,0,0);
        this.scene.background=new T.Color(0x414a38);
        this.scene.add(new T.HemisphereLight(0xfff3d8,0x34483e,2.1));
        const sun=new T.DirectionalLight(0xffe4af,2);sun.position.set(-40,60,20);this.scene.add(sun);
        const shape=new T.PlaneGeometry(200,104,100,52);shape.rotateX(-Math.PI/2);const pos=shape.attributes.position,colors=[];
        const random=new Rng(seed);
        for(let i=0;i<pos.count;i++){const x=pos.getX(i),z=pos.getZ(i),h=.55*Math.sin(x*.12+z*.09)+.43*Math.cos(z*.2);pos.setY(i,h);
            const color=new T.Color(0x697a4f).offsetHSL(.009*Math.sin(x*.1),0,.024*h+random.next()*.037);colors.push(color.r,color.g,color.b);}
        shape.setAttribute('color',new T.Float32BufferAttribute(colors,3));shape.computeVertexNormals();this.scene.add(new T.Mesh(shape,new T.MeshStandardMaterial({vertexColors:true,flatShading:true})));
        // Terrain overlays use the seed-specific layout built by the simulation.
        
        const roads=l.roads;
        
        const strip=(points:{x:number;y:number}[],width:number,color:number)=>{
            for(let i=1;i<points.length;i++){
                const a=points[i-1],b=points[i],dx=(b.x-a.x)*200/l.width,dz=(b.y-a.y)*100/l.height;
                const mesh=this.block((a.x+b.x)*100/l.width-100,1,(a.y+b.y)*50/l.height-50,Math.hypot(dx,dz),.15,width,color);
                mesh.rotation.y=-Math.atan2(dz,dx);this.scene.add(mesh);}
        };
        if(scenario.map==='campaign'){strip(l.river.points,2,0x5d8586);
            for(const w of l.woods)for(let i=0;i<22;i++){const tree=new T.Mesh(new T.ConeGeometry(.65+random.next(),2.6,5),this.mat(0x384a32));
                tree.position.set(w.x/l.width*200-100+(random.next()-.5)*7,1.9,w.y/l.height*100-50+(random.next()-.5)*7);this.scene.add(tree);}
            for(const farm of l.farms)this.scene.add(this.block(farm.x/l.width*200-100,1.4,farm.y/l.height*100-50,2.1,2,1.6,0xaa8460));}
        for(const r of roads)strip(r.points,Math.max(.6,r.width/75),0xbba67e);
        this.scene.add(this.pieces,this.ghost);this.ghost.visible=false;this.observer=new ResizeObserver(()=>this.draw());this.observer.observe(board);this.draw();
    }
    private mat(color:number){let m=this.materials.get(color);if(!m){m=new T.MeshStandardMaterial({color});this.materials.set(color,m);}return m;}
    private block(x:number,y:number,z:number,w:number,h:number,d:number,color:number){const m=new T.Mesh(new T.BoxGeometry(w,h,d),this.mat(color));m.position.set(x,y,z);return m;}
    at(x:number,y:number){const p=new T.Vector3((x-.5)*200,1.2,(y-.5)*100).project(this.camera);return {x:(p.x+1)/2,y:(1-p.y)/2};}
    ground(e:PointerEvent){const b=this.board.getBoundingClientRect(),ray=new T.Raycaster();ray.setFromCamera(new T.Vector2((e.clientX-b.left)/b.width*2-1,1-(e.clientY-b.top)/b.height*2),this.camera);
        const hit=new T.Vector3();ray.ray.intersectPlane(new T.Plane(new T.Vector3(0,1,0),-1.2),hit);return {x:(hit.x+100)/200,y:(hit.z+50)/100};}
    preview(x:number,y:number,f:number,facing:number,width:number){this.ghost.visible=true;this.ghost.material.color.setHex(f?0xff8b79:0xa4d6ff);this.ghost.position.set((x-.5)*200,1.9,(y-.5)*100);this.ghost.scale.set(1.7,.8,Math.max(2.5,Math.min(1200,width)/78));this.ghost.rotation.y=-facing;this.draw();}
    hideGhost(){this.ghost.visible=false;this.draw();}
    paint(units:Placement[]){this.pieces.children.forEach(mesh=>(mesh as T.Mesh).geometry.dispose());this.pieces.clear();
        for(const p of units){const piece=this.block((p.x-.5)*200,1.7,(p.y-.5)*100,1.8,.9,Math.max(2.5,(p.width??280)/78),p.faction?0xa84637:0x385d97);piece.rotation.y=-(p.facing??0);this.pieces.add(piece);}
        this.draw();}
    private draw(){const b=this.board.getBoundingClientRect();if(!b.width||!b.height)return;
        this.renderer.setSize(b.width,b.height,false);this.renderer.render(this.scene,this.camera);}
    dispose(){this.observer.disconnect();const materials=new Set<T.Material>();this.scene.traverse(o=>{if(o instanceof T.Mesh){for(const m of Array.isArray(o.material)?o.material:[o.material])materials.add(m);}});materials.forEach(m=>m.dispose());this.scene.traverse(o=>{if(o instanceof T.Mesh)o.geometry.dispose();});this.renderer.dispose();this.renderer.forceContextLoss();this.renderer.domElement.remove();}
}
