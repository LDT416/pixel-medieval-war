import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

function tint(g:T.BufferGeometry,color:number){
    const c=new T.Color(color),rgb=new Float32Array(g.getAttribute('position').count*3);
    for(let i=0;i<rgb.length;i+=3)c.toArray(rgb,i);
    g.setAttribute('color',new T.BufferAttribute(rgb,3));
    return g;
}

/** Exterior art only. Both ammunition types use the same gameplay coordinates as before. */
export function shotGeometry(radius:number,shell=false){
    const pieces:T.BufferGeometry[]=[];
    const sphere=new T.SphereGeometry(1,36,24);
    pieces.push(tint(sphere,shell?0x535753:0x5c6263));
    const seam=new T.TorusGeometry(.998,.005,5,48);
    seam.rotateX(Math.PI*.37);seam.rotateY(.30);pieces.push(tint(seam,0x646662));
    if(shell){
        const collar=new T.TorusGeometry(.196,.026,7,20);
        collar.rotateX(Math.PI/2);collar.translate(0,.981,0);pieces.push(tint(collar,0x53524c));
        const cap=new T.CylinderGeometry(.168,.181,.055,18);
        cap.translate(0,.997,0);pieces.push(tint(cap,0xc59a61));
        const end=new T.CircleGeometry(.064,12);
        end.rotateX(-Math.PI/2);end.translate(0,1.026,0);pieces.push(tint(end,0x6a5138));
    }
    const geometry=mergeGeometries(pieces)!;
    geometry.scale(radius,radius,radius);
    pieces.forEach(p=>p.dispose());
    return geometry;
}
