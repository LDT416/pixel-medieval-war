/// <reference types="vite/client" />
import * as T from 'three';
import woodColor from './artillery-materials/wood-color.webp?inline';
import woodNormal from './artillery-materials/wood-normal.webp?inline';
import woodRough from './artillery-materials/wood-rough.webp?inline';
import bronzeColor from './artillery-materials/bronze-color.webp?inline';
import bronzeNormal from './artillery-materials/bronze-normal.webp?inline';
import bronzeRough from './artillery-materials/bronze-rough.webp?inline';
import ironColor from './artillery-materials/iron-color.webp?inline';
import ironNormal from './artillery-materials/iron-normal.webp?inline';
import ironRough from './artillery-materials/iron-rough.webp?inline';

const cache=new Map<string,T.Texture>();
function texture(src:string,color=false){
    let tex=cache.get(src);
    if(!tex){
        tex=new T.TextureLoader().load(src);
        tex.colorSpace=color?T.SRGBColorSpace:T.NoColorSpace;
        tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.anisotropy=4;
        cache.set(src,tex);
    }
    return tex;
}
function surface(color:string,normal:string,rough:string,metal:number,relief:number){
    return new T.MeshStandardMaterial({vertexColors:true,map:texture(color,true),normalMap:texture(normal),
        normalScale:new T.Vector2(relief,relief),roughnessMap:texture(rough),metalness:metal,roughness:1});
}
export const ironMaterial=()=>surface(ironColor,ironNormal,ironRough,.32,.42);
export const gunMaterials=()=>[surface(woodColor,woodNormal,woodRough,.04,.55),
    surface(bronzeColor,bronzeNormal,bronzeRough,.39,.36),ironMaterial()];
