import * as T from 'three';
import type { CampaignProgress } from './campaignState';
import { BOARD_W, BOARD_D, sheet, type Atlas } from './campaignMap3dTerrain';
import { SUBFACTION_PALETTE, type GrandSubFaction } from './europeGrandTheater';

type Rect = {x: number; y: number; width: number; height: number};
type Ctx = CanvasRenderingContext2D;
export type MapFactionOwner = 'france' | 'coalition';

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
      // Keep static 1815 country washes subtle so dynamic 20-province HOI4 territory colors stand out vividly
      ctx.globalAlpha=detail ? .05 : .11;
      ctx.fill('evenodd');
      ctx.lineJoin='round';
      for (const [width,opacity] of [[31,.06],[18,.085],[9,.12],[3,.16]]) {
        ctx.globalAlpha=detail ? opacity*.28 : opacity*.46;
        ctx.lineWidth=width*inkScale;
        ctx.stroke();
      }
      ctx.restore();
    }
  }
  ctx.strokeStyle=detail ? 'rgba(76,58,42,.20)' : 'rgba(59,42,30,.48)';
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
    ctx.lineWidth=detail?.70:1.25;
    ctx.strokeStyle='#6E5D47';
    ctx.stroke();
    ctx.lineWidth=detail?.32:.55;
    ctx.strokeStyle='#E6D8BC';
    ctx.stroke();
  }
  return canvas;
}

// The cache owns CPU pixels only. Every visit gets fresh texture and buffer handles.
let paperCache: {size: number; chapterId: string; europe: HTMLCanvasElement; belgium: HTMLCanvasElement} | undefined;
function papers(atlas: Atlas,size: number) {
  if (paperCache?.size!==size || paperCache.chapterId!==atlas.chapter.id) {
    paperCache={size,chapterId:atlas.chapter.id,europe:makeSheet(atlas,size,false),belgium:makeSheet(atlas,size,true)};
  }
  return paperCache;
}

export function canvasTexture(image: HTMLCanvasElement | HTMLImageElement, color=true) {
  const tex = image instanceof HTMLCanvasElement ? new T.CanvasTexture(image) : new T.Texture(image);
  if (color) tex.colorSpace=T.SRGBColorSpace;
  tex.needsUpdate=true;
  return tex;
}

export interface FrontlineSegment {
  a: [number, number];
  b: [number, number];
  /** Unit normal pointing from coalition toward france in lon/lat space (approx) */
  frSidePoint: [number, number];
}

/**
 * Find all shared polygon boundary edges between French-held regions and Coalition-held regions.
 * Used for both 2D map-surface frontline painting and 3D glowing frontline ribbons.
 */
export function computeFrontlineSegments(
  atlas: Atlas,
  owners: Record<string, MapFactionOwner>,
): FrontlineSegment[] {
  interface EdgeRec {
    a: [number, number];
    b: [number, number];
    owner: MapFactionOwner;
    centroid: [number, number];
  }
  const edges: EdgeRec[] = [];
  for (const n of atlas.chapter.nodes) {
    const poly = atlas.chapter.regions[n.region]?.polygon;
    if (!poly || poly.length < 3) continue;
    const owner: MapFactionOwner = owners[n.id] === 'france' ? 'france' : 'coalition';
    // Compute rough centroid of region
    let cx = 0, cy = 0;
    const uniqueCount = poly.length > 1 && poly[0][0] === poly[poly.length - 1][0] && poly[0][1] === poly[poly.length - 1][1]
      ? poly.length - 1
      : poly.length;
    for (let i = 0; i < uniqueCount; i++) {
      cx += poly[i][0];
      cy += poly[i][1];
    }
    cx /= Math.max(1, uniqueCount);
    cy /= Math.max(1, uniqueCount);

    for (let i = 0; i < poly.length - 1; i++) {
      const a = poly[i] as [number, number];
      const b = poly[i + 1] as [number, number];
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-5) continue;
      edges.push({a, b, owner, centroid: [cx, cy]});
    }
  }

  const tol = 0.02;
  const near = (p: [number, number], q: [number, number]) =>
    Math.abs(p[0] - q[0]) < tol && Math.abs(p[1] - q[1]) < tol;

  const segments: FrontlineSegment[] = [];
  const used = new Set<string>();
  for (let i = 0; i < edges.length; i++) {
    const e1 = edges[i];
    if (e1.owner !== 'france') continue;
    for (let j = 0; j < edges.length; j++) {
      const e2 = edges[j];
      if (e2.owner !== 'coalition') continue;
      const matchDirect = near(e1.a, e2.a) && near(e1.b, e2.b);
      const matchRev = near(e1.a, e2.b) && near(e1.b, e2.a);
      if (matchDirect || matchRev) {
        const ka = `${e1.a[0].toFixed(3)},${e1.a[1].toFixed(3)}`;
        const kb = `${e1.b[0].toFixed(3)},${e1.b[1].toFixed(3)}`;
        const key = ka < kb ? `${ka}-${kb}` : `${kb}-${ka}`;
        if (!used.has(key)) {
          used.add(key);
          segments.push({a: e1.a, b: e1.b, frSidePoint: e1.centroid});
        }
        break;
      }
    }
  }
  return segments;
}

function resolveSubFaction(
  nodeId: string,
  owner: MapFactionOwner,
  initialSubFaction: GrandSubFaction | undefined,
  subOwners?: Record<string, GrandSubFaction>,
): GrandSubFaction {
  if (owner === 'france') return 'france';
  const dyn = subOwners?.[nodeId];
  if (dyn && dyn !== 'france') return dyn;
  if (initialSubFaction && initialSubFaction !== 'france') return initialSubFaction;
  return 'britain';
}

function paintFrontlineOverlay(
  canvas: HTMLCanvasElement,
  atlas: Atlas,
  owners: Record<string, MapFactionOwner>,
  battleProgress: Record<string, number>,
  rect: Rect,
  subOwners?: Record<string, GrandSubFaction>,
) {
  const ctx = canvas.getContext('2d')!;
  ctx.resetTransform();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  transform(ctx, rect);

  // 1. HOI4-style translucent 4-faction watercolor territory fills across Grand Europe
  for (const n of atlas.chapter.nodes) {
    const reg = atlas.chapter.regions[n.region];
    if (!reg) continue;
    const owner: MapFactionOwner = owners[n.id] === 'france' ? 'france' : 'coalition';
    const isFr = owner === 'france';
    const subFaction = resolveSubFaction(n.id, owner, n.initialSubFaction, subOwners);
    const pal = SUBFACTION_PALETTE[subFaction];
    const battleProg = battleProgress[n.id];
    const inBattle = typeof battleProg === 'number';

    ctx.save();
    ctx.beginPath();
    path(ctx, atlas, reg.polygon, true);
    ctx.clip();

    // Base faction wash (vintage desaturated 4-faction HOI4 map colors)
    ctx.fillStyle = pal.fillRgba;
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);

    // Inner border shading (classic HOI4 strong edge glow along territory boundary)
    ctx.beginPath();
    path(ctx, atlas, reg.polygon, true);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 13.5;
    ctx.strokeStyle = pal.deepRgba;
    ctx.stroke();

    ctx.lineWidth = 4.8;
    ctx.strokeStyle = pal.borderRgba;
    ctx.stroke();

    // Crisp province dividing line
    ctx.lineWidth = 1.9;
    ctx.strokeStyle = pal.borderRgba;
    ctx.stroke();

    // Contested diagonal hatching when a live battle is raging in this region!
    if (inBattle) {
      const stripeColor = isFr ? 'rgba(176, 46, 38, 0.44)' : 'rgba(46, 108, 184, 0.48)';
      ctx.strokeStyle = stripeColor;
      ctx.lineWidth = 2.8;
      const step = 9.5;
      ctx.beginPath();
      for (let d = -rect.height; d < rect.width + rect.height; d += step) {
        ctx.moveTo(rect.x + d, rect.y);
        ctx.lineTo(rect.x + d - rect.height, rect.y + rect.height);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // CRITICAL COASTLINE MASK: clip all province washes strictly to European landmass so ZERO tint leaks into sea
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(atlas.imgs.L2_land_relief, 0, 0, atlas.spec.width, atlas.spec.height);
  ctx.restore();

  // 2. Strategic supply roads colored by control (scaled for Grand Europe projection space)
  for (const road of atlas.chapter.roads) {
    const fromFr = owners[road.from] === 'france';
    const toFr = owners[road.to] === 'france';
    ctx.save();
    ctx.beginPath();
    path(ctx, atlas, road.points, false);
    ctx.lineJoin = ctx.lineCap = 'round';
    if (fromFr && toFr) {
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = 'rgba(28, 66, 114, 0.85)';
      ctx.stroke();
      ctx.lineWidth = 1.0;
      ctx.strokeStyle = '#DFC078';
      ctx.stroke();
    } else if (!fromFr && !toFr) {
      ctx.lineWidth = 2.0;
      ctx.strokeStyle = 'rgba(130, 42, 36, 0.68)';
      ctx.stroke();
      ctx.lineWidth = 0.9;
      ctx.strokeStyle = 'rgba(228, 200, 174, 0.85)';
      ctx.stroke();
    } else {
      // Cross-frontline road: dashed contested axis
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = 'rgba(226, 188, 98, 0.94)';
      ctx.setLineDash([5.5, 4.0]);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 3. HOI4 Dual-Tone Glowing Frontline Border between French and Coalition territories!
  const segments = computeFrontlineSegments(atlas, owners);
  for (const seg of segments) {
    const pa = atlas.projection(seg.a)!;
    const pb = atlas.projection(seg.b)!;
    const pc = atlas.projection(seg.frSidePoint)!;
    const dx = pb[0] - pa[0];
    const dy = pb[1] - pa[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) continue;
    // Normal pointing toward French territory
    let nx = -dy / len;
    let ny = dx / len;
    const mx = (pa[0] + pb[0]) * 0.5;
    const my = (pa[1] + pb[1]) * 0.5;
    if ((pc[0] - mx) * nx + (pc[1] - my) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }

    const offset = 3.8;
    ctx.save();
    ctx.lineCap = 'round';
    // French side thick vivid Prussian-blue frontline band
    ctx.beginPath();
    ctx.moveTo(pa[0] + nx * offset, pa[1] + ny * offset);
    ctx.lineTo(pb[0] + nx * offset, pb[1] + ny * offset);
    ctx.lineWidth = 6.8;
    ctx.strokeStyle = 'rgba(42, 114, 204, 0.92)';
    ctx.stroke();

    // Coalition side thick crimson frontline band
    ctx.beginPath();
    ctx.moveTo(pa[0] - nx * offset, pa[1] - ny * offset);
    ctx.lineTo(pb[0] - nx * offset, pb[1] - ny * offset);
    ctx.lineWidth = 6.8;
    ctx.strokeStyle = 'rgba(186, 46, 40, 0.92)';
    ctx.stroke();

    // Crisp central brass/ink frontline seam
    ctx.beginPath();
    ctx.moveTo(pa[0], pa[1]);
    ctx.lineTo(pb[0], pb[1]);
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = '#F5E2A4';
    ctx.setLineDash([7.0, 4.2]);
    ctx.stroke();
    ctx.restore();
  }

  // Re-clip frontlines cleanly at exact European coastline so no frontline stroke bleeds over water
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(atlas.imgs.L2_land_relief, 0, 0, atlas.spec.width, atlas.spec.height);
  ctx.restore();
}

function progressToOwners(atlas: Atlas, progress: CampaignProgress): Record<string, MapFactionOwner> {
  const conquered = new Set(progress.conquered);
  const useInitial = progress.conquered.length === 0;
  const owners: Record<string, MapFactionOwner> = {};
  for (const n of atlas.chapter.nodes) {
    owners[n.id] = conquered.has(n.id) || (useInitial && n.initialOwner === 'france') ? 'france' : 'coalition';
  }
  return owners;
}

const OVERLAY_W = 2048;
const OVERLAY_H = 1536;

export function createMapSurface(atlas: Atlas, renderer: T.WebGLRenderer, progress: CampaignProgress) {
  const {spec,terrain}=atlas;
  const size=Math.min(renderer.capabilities.maxTextureSize>=4096 ? 4096 : 2048,renderer.capabilities.maxTextureSize);
  const cpu=papers(atlas,size);
  const base=canvasTexture(cpu.europe), detail=canvasTexture(cpu.belgium), bump=canvasTexture(terrain.bump,false);
  const maxAniso=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  for (const t of [base,detail]) t.anisotropy=maxAniso;
  const points=Object.values(atlas.chapter.regions).flatMap(r=>r.polygon.map(p=>atlas.projection(p)!));
  const pad=12;
  const x=Math.min(...points.map(p=>p[0]))-pad, y=Math.min(...points.map(p=>p[1]))-pad;
  const region={x,y,width:Math.max(...points.map(p=>p[0]))-x+pad,height:Math.max(...points.map(p=>p[1]))-y+pad};
  const beforePixels=sheet(OVERLAY_W,OVERLAY_H),afterPixels=sheet(OVERLAY_W,OVERLAY_H);
  const before=canvasTexture(beforePixels), after=canvasTexture(afterPixels);
  before.anisotropy=after.anisotropy=maxAniso;
  paintFrontlineOverlay(afterPixels,atlas,progressToOwners(atlas,progress),{},region);
  const uvRect=(r: Rect)=>new T.Vector4(r.x/spec.width,1-(r.y+r.height)/spec.height,r.width/spec.width,r.height/spec.height);
  const useDetailPatch = atlas.chapter.id === 'eu_grand_1815' ? 0.0 : 1.0;
  const uniforms={ detailPaper:{value:detail},detailArea:{value:uvRect(spec.ch1Detail.rect)},regionArea:{value:uvRect(region)},
    oldInk:{value:before},newInk:{value:after},focusDistance:{value:172},inkTime:{value:1},inkCenter:{value:new T.Vector2()},
    useDetail:{value:useDetailPatch} };
  const material=new T.MeshStandardMaterial({map:base,bumpMap:bump,bumpScale:.030,roughness:.91,metalness:.035});
  material.customProgramCacheKey=()=>'map-surface-detail-v2';
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,uniforms);
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
      uniform sampler2D detailPaper, oldInk, newInk;
      uniform vec4 detailArea, regionArea;
      uniform vec2 inkCenter;
      uniform float focusDistance, inkTime, useDetail;
    `).replace('#include <map_fragment>',`#include <map_fragment>
      if(useDetail > 0.5) {
        vec2 uvDetail=(vMapUv-detailArea.xy)/detailArea.zw;
        vec2 edge=min(uvDetail,1.0-uvDetail);
        float blend=smoothstep(0.0,0.14,min(edge.x,edge.y))*(1.0-smoothstep(14.0,32.0,focusDistance));
        diffuseColor.rgb=mix(diffuseColor.rgb,texture2D(detailPaper,uvDetail).rgb,blend);
      }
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
  let lastFrontlineSig = '';
  const applyFrontline = (
    owners: Record<string, MapFactionOwner>,
    battleProgress: Record<string, number>,
    changedNodeId?: string,
    fraction = 0,
    subOwners?: Record<string, GrandSubFaction>,
  ) => {
    const sig = Object.keys(owners)
      .sort()
      .map(k => `${k}:${owners[k]}:${subOwners?.[k] ?? ''}:${battleProgress[k] !== undefined ? 1 : 0}`)
      .join('|');
    if (sig === lastFrontlineSig && !changedNodeId) return;
    lastFrontlineSig = sig;
    const ctx=beforePixels.getContext('2d')!;
    ctx.resetTransform();ctx.clearRect(0,0,OVERLAY_W,OVERLAY_H);ctx.drawImage(afterPixels,0,0);
    paintFrontlineOverlay(afterPixels,atlas,owners,battleProgress,region,subOwners);
    before.needsUpdate=after.needsUpdate=true;
    const n=atlas.chapter.nodes.find(n=>n.id===changedNodeId);
    if (n) {
      const p=atlas.projection([n.lon,n.lat])!;
      uniforms.inkCenter.value.set((p[0]-x)/region.width,1-(p[1]-y)/region.height);
    }
    uniforms.inkTime.value=n ? fraction : 1;
  };
  return {ground,water,extraTextures:[detail,before,after],
    updateProgress(next: CampaignProgress,id?: string, fraction=0) {
      applyFrontline(progressToOwners(atlas, next), {}, id, fraction);
    },
    updateLiveFrontline(
      owners: Record<string, MapFactionOwner>,
      battleProgress: Record<string, number>,
      changedNodeId?: string,
      subOwners?: Record<string, GrandSubFaction>,
    ) {
      applyFrontline(owners, battleProgress, changedNodeId, 0, subOwners);
    },
    tick(seconds: number,dt: number,distance: number) {
      seaMaterial.uniforms.clock.value=seconds;
      uniforms.focusDistance.value=distance;
      uniforms.inkTime.value=Math.min(1,uniforms.inkTime.value+dt/1.15);
    },
  };
}
