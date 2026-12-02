import * as T from 'three';
import type { CampaignProgress } from './campaignState';
import { BOARD_W, BOARD_D, sheet, type Atlas } from './campaignMap3dTerrain';

type Rect = {x: number; y: number; width: number; height: number};
type Ctx = CanvasRenderingContext2D;

function path(ctx: Ctx, atlas: Atlas, points: number[][], closed: boolean) {
  points.forEach(([lon,lat],i) => {
    const [x,y] = atlas.projection([lon,lat])!;
    if (i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
  });
  if (closed) ctx.closePath();
}

function transform(ctx: Ctx, rect: Rect) {
  const sx=ctx.canvas.width/rect.width, sy=ctx.canvas.height/rect.height;
  ctx.setTransform(sx,0,0,sy,-rect.x*sx,-rect.y*sy);
}

function makeSheet(atlas: Atlas, size: number, detail: boolean) {
  const {spec,imgs,borders,chapter} = atlas;
  const full = {x:0,y:0,width:spec.width,height:spec.height};
  const rect=detail ? spec.ch1Detail.rect : full;
  const canvas=sheet(size,Math.round(size*rect.height/rect.width));
  const ctx=canvas.getContext('2d')!;
  transform(ctx,rect);
  const tint = {france:'#4A709C',coalition:'#A74D44',neutral:'#B89B5E'};
  const inkScale = detail ? .20 : 1;
  for (const f of borders.features) {
    const polys = f.geometry.type==='Polygon' ? [f.geometry.coordinates as number[][][]] : f.geometry.coordinates as number[][][][];
    for (const rings of polys) {
      ctx.save();
      ctx.beginPath();
      rings.forEach(r=>path(ctx,atlas,r,true));
      ctx.clip('evenodd');
      ctx.fillStyle=ctx.strokeStyle=tint[f.properties.faction];
      ctx.globalAlpha=detail ? .13 : .28;
      ctx.fill('evenodd');
      ctx.lineJoin='round';
      for (const [width,opacity] of [[31,.06],[18,.085],[9,.12],[3,.16]]) {
        ctx.globalAlpha=detail ? opacity*.48 : opacity;
        ctx.lineWidth=width*inkScale;
        ctx.stroke();
      }
      ctx.restore();
    }
  }
  ctx.strokeStyle=detail ? 'rgba(76,58,42,.32)' : 'rgba(59,42,30,.67)';
  ctx.lineWidth=1.5*inkScale;
  ctx.setLineDash([6,3,1.3,3].map(n=>n*inkScale));
  for (const f of borders.features) {
    const polys=f.geometry.type==='Polygon'?[f.geometry.coordinates as number[][][]]:f.geometry.coordinates as number[][][][];
    ctx.beginPath();
    polys.forEach(rings=>rings.forEach(r=>path(ctx,atlas,r,true)));
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.globalCompositeOperation='destination-in';
  ctx.drawImage(imgs.L2_land_relief,0,0,spec.width,spec.height);
  ctx.globalCompositeOperation='destination-over';
  if (detail) ctx.drawImage(imgs.ch1_detail,rect.x,rect.y,rect.width,rect.height);
  else {
    ctx.drawImage(imgs.L2_land_relief,0,0,spec.width,spec.height);
    for (const [key,lon,lat] of [['sea_vignette_ship_1',-4.8,45.8],['sea_vignette_ship_2',3.6,56.2]] as const) {
      const [x,y]=atlas.projection([lon,lat])!;
      ctx.drawImage(imgs[key],x-84,y-59,168,118);
    }
    ctx.drawImage(imgs.L1_sea,0,0,spec.width,spec.height);
  }
  ctx.globalCompositeOperation='source-over';
  if (!detail) ctx.drawImage(imgs.L3_water,0,0,spec.width,spec.height);
  ctx.save();
  ctx.globalCompositeOperation='multiply';
  ctx.globalAlpha=.13;
  const paper=ctx.createPattern(imgs.paper_laid_tile,'repeat')!;
  ctx.fillStyle=paper;
  ctx.fillRect(rect.x,rect.y,rect.width,rect.height);
  ctx.globalAlpha=.17;
  ctx.drawImage(imgs.paper_foxing_overlay,0,0,spec.width,spec.height);
  ctx.restore();
  if (!detail) ctx.drawImage(imgs.L4_graticule,0,0,spec.width,spec.height);
  for (const road of chapter.roads) {
    ctx.beginPath();
    path(ctx,atlas,road.points,false);
    ctx.lineJoin=ctx.lineCap='round';
    ctx.lineWidth=detail?.65:1.25;
    ctx.strokeStyle='#796A54';
    ctx.stroke();
    ctx.lineWidth=detail?.29:.55;
    ctx.strokeStyle='#E4D6B9';
    ctx.stroke();
  }
  return canvas;
}

// The cache owns CPU pixels only. Every visit gets fresh texture and buffer handles.
let paperCache: {size: number; europe: HTMLCanvasElement; belgium: HTMLCanvasElement} | undefined;
function papers(atlas: Atlas,size: number) {
  if (paperCache?.size!==size) paperCache={size,europe:makeSheet(atlas,size,false),belgium:makeSheet(atlas,size,true)};
  return paperCache;
}

export function canvasTexture(image: HTMLCanvasElement | HTMLImageElement, color=true) {
  const tex = image instanceof HTMLCanvasElement ? new T.CanvasTexture(image) : new T.Texture(image);
  if (color) tex.colorSpace=T.SRGBColorSpace;
  tex.needsUpdate=true;
  return tex;
}

function paintProgress(canvas: HTMLCanvasElement,atlas: Atlas,progress: CampaignProgress,rect: Rect) {
  const ctx=canvas.getContext('2d')!;
  ctx.resetTransform();
  ctx.clearRect(0,0,canvas.width,canvas.height);
  transform(ctx,rect);
  const conquered=new Set(progress.conquered);
  for (const n of atlas.chapter.nodes) {
    if (!conquered.has(n.id)) continue;
    ctx.save();
    ctx.beginPath();
    path(ctx,atlas,atlas.chapter.regions[n.region].polygon,true);
    ctx.filter='blur(4px)';
    ctx.fillStyle='rgba(74,112,156,.36)';
    ctx.fill();
    ctx.filter='none';
    ctx.lineWidth=.65;
    ctx.strokeStyle='rgba(55,85,122,.22)';
    ctx.stroke();
    ctx.restore();
  }
  for (const road of atlas.chapter.roads) {
    if (!conquered.has(road.from)) continue;
    ctx.beginPath();
    path(ctx,atlas,road.points,false);
    ctx.lineWidth=.56;
    ctx.strokeStyle='#72583C';
    ctx.stroke();
    ctx.lineWidth=.32;
    ctx.strokeStyle='#C29F59';
    ctx.stroke();
  }
}

export function createMapSurface(atlas: Atlas, renderer: T.WebGLRenderer, progress: CampaignProgress) {
  const {spec,terrain}=atlas;
  const size=Math.min(renderer.capabilities.maxTextureSize>=4096 ? 4096 : 2048,renderer.capabilities.maxTextureSize);
  const cpu=papers(atlas,size);
  const base=canvasTexture(cpu.europe), detail=canvasTexture(cpu.belgium), bump=canvasTexture(terrain.bump,false);
  for (const t of [base,detail]) t.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  const points=Object.values(atlas.chapter.regions).flatMap(r=>r.polygon.map(p=>atlas.projection(p)!));
  const x=Math.min(...points.map(p=>p[0]))-4, y=Math.min(...points.map(p=>p[1]))-4;
  const region={x,y,width:Math.max(...points.map(p=>p[0]))-x+4,height:Math.max(...points.map(p=>p[1]))-y+4};
  const beforePixels=sheet(768,768),afterPixels=sheet(768,768);
  const before=canvasTexture(beforePixels), after=canvasTexture(afterPixels);
  paintProgress(afterPixels,atlas,progress,region);
  const uvRect=(r: Rect)=>new T.Vector4(r.x/spec.width,1-(r.y+r.height)/spec.height,r.width/spec.width,r.height/spec.height);
  const uniforms={ detailPaper:{value:detail},detailArea:{value:uvRect(spec.ch1Detail.rect)},regionArea:{value:uvRect(region)},
    oldInk:{value:before},newInk:{value:after},focusDistance:{value:172},inkTime:{value:1},inkCenter:{value:new T.Vector2()} };
  const material=new T.MeshStandardMaterial({map:base,bumpMap:bump,bumpScale:.030,roughness:.91,metalness:.035});
  material.customProgramCacheKey=()=>'map-surface-detail';
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,uniforms);
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
      uniform sampler2D detailPaper, oldInk, newInk;
      uniform vec4 detailArea, regionArea;
      uniform vec2 inkCenter;
      uniform float focusDistance, inkTime;
    `).replace('#include <map_fragment>',`#include <map_fragment>
      vec2 uvDetail=(vMapUv-detailArea.xy)/detailArea.zw;
      vec2 edge=min(uvDetail,1.0-uvDetail);
      float blend=smoothstep(0.0,0.14,min(edge.x,edge.y))*(1.0-smoothstep(23.0,73.0,focusDistance));
      diffuseColor.rgb=mix(diffuseColor.rgb,texture2D(detailPaper,uvDetail).rgb,blend);
      vec2 ru=(vMapUv-regionArea.xy)/regionArea.zw;
      if(all(greaterThanEqual(ru,vec2(0.0))) && all(lessThanEqual(ru,vec2(1.0)))) {
        float reveal=1.0-smoothstep(inkTime*1.9-.06,inkTime*1.9+.02,length(ru-inkCenter));
        vec4 wash=mix(texture2D(oldInk,ru),texture2D(newInk,ru),reveal);
        diffuseColor.rgb=mix(diffuseColor.rgb,wash.rgb,wash.a);
      }`);
  };
  const ground=new T.Mesh(terrain.geometry(),material);
  ground.receiveShadow=ground.castShadow=true;
  const mask=canvasTexture(terrain.heightMask,false);
  const seaMaterial=new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    uniforms:{waterMask:{value:mask},chart:{value:base},clock:{value:0},lead:{value:new T.Color('#1F2D30')},slate:{value:new T.Color('#2A3B3E')},glint:{value:new T.Color('#B69557')}},
    vertexShader:`varying vec2 st; varying vec3 wp;
      void main(){st=uv;wp=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);}`,
    fragmentShader:`uniform sampler2D waterMask, chart; uniform float clock; uniform vec3 lead,slate,glint;
      varying vec2 st; varying vec3 wp;
      void main(){
        float shelf=texture2D(waterMask,st).r;
        if(shelf>.6375) discard;
        vec2 p=wp.xz; float t=clock*.29;
        float a=sin(p.y*6.8+p.x*.56+t+sin(p.x*1.2)), b=sin(p.y*9.7-p.x*1.3-t*.57);
        vec3 n=normalize(vec3(.028*cos(p.x*1.7+t),1.,.039*a+.022*b));
        vec3 eye=normalize(cameraPosition-wp);
        vec3 h=normalize(eye+normalize(vec3(-.8,.26,-.38)));
        float spec=pow(max(dot(n,h),0.),42.);
        float windowLight=pow(max(dot(n,normalize(eye+normalize(vec3(.5,.38,-.72)))),0.),45.);
        float shore=1.-smoothstep(.025,.12,abs(shelf-.40));
        float engraving=dot(texture2D(chart,st).rgb,vec3(.28,.54,.18));
        float lantern=0.;
        for(int i=0;i<2;i++){
          vec3 lamp=(i==0?vec3(-84.,11.,51.):vec3(81.,12.,-54.))-wp;
          lantern+=pow(max(dot(n,normalize(eye+normalize(lamp))),0.),44.)/(1.+.002*dot(lamp,lamp));
        }
        vec3 color=mix(lead,slate,.5+.12*a+.10*b)*(.35+1.28*engraving)
          +glint*(spec*.13+shore*.10+lantern*.30)+vec3(.024,.031,.037)*windowLight;
        gl_FragColor=vec4(color,.925-.04*shore);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const water=new T.Mesh(new T.PlaneGeometry(BOARD_W,BOARD_D),seaMaterial);
  water.rotation.x=-Math.PI/2;
  return {ground,water,extraTextures:[detail,before,after],
    updateProgress(next: CampaignProgress,id?: string, fraction=0) {
      const ctx=beforePixels.getContext('2d')!;
      ctx.resetTransform();ctx.clearRect(0,0,768,768);ctx.drawImage(afterPixels,0,0);
      paintProgress(afterPixels,atlas,next,region);
      before.needsUpdate=after.needsUpdate=true;
      const n=atlas.chapter.nodes.find(n=>n.id===id);
      if (n) {
        const p=atlas.projection([n.lon,n.lat])!;
        uniforms.inkCenter.value.set((p[0]-x)/region.width,1-(p[1]-y)/region.height);
      }
      uniforms.inkTime.value=n ? fraction : 1;
    },
    tick(seconds: number,dt: number,distance: number) {
      seaMaterial.uniforms.clock.value=seconds;
      uniforms.focusDistance.value=distance;
      uniforms.inkTime.value=Math.min(1,uniforms.inkTime.value+dt/1.55);
    },
  };
}

