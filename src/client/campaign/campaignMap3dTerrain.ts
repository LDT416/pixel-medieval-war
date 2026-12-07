import { geoBonne } from 'd3-geo-projection';
import type { GeoProjection } from 'd3-geo';
import * as T from 'three';
import type { BordersGeoJSON, ProjectionSpec } from './campaignState';
import { buildEuropeGrandChapter } from './europeGrandTheater';

export const BOARD_W = 160;
export const BOARD_D = 100;
type Pair = [number, number];
export function sheet(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function json<T>(url: string): Promise<T> {
  const res = await fetch('./campaign/' + url);
  if (!res.ok) throw new Error('战役地图资源读取失败 ' + url);
  return res.json();
}

async function readImage(path: string) {
  const image = new Image();
  image.src = './campaign/' + path + '.webp';
  await image.decode();
  return image;
}

async function loadAtlas() {
  const paths = [
    ...['L1_sea', 'L2_land_relief', 'L3_water', 'L4_graticule', 'ch1_detail'].map(n => 'map/' + n),
    ...['paper_foxing_overlay', 'paper_laid_tile', 'sea_vignette_ship_1', 'sea_vignette_ship_2', 'seal_fr',
      ...['fr', 'gb'].flatMap(side => ['infantry', 'artillery', 'cavalry', 'hq'].map(kind => 'token_' + side + '_' + kind))].map(n => 'art/' + n),
  ];
  const [spec, borders, images] = await Promise.all([
    json<ProjectionSpec>('map/projection.json'), json<BordersGeoJSON>('borders_1815.geojson'),
    Promise.all(paths.map(async path => [path.split('/')[1], await readImage(path)] as const)),
  ]);
  const chapter = buildEuropeGrandChapter();
  const imgs = Object.fromEntries(images);
  const projection = geoBonne().parallel(spec.parallel).rotate(spec.rotate).scale(spec.scale).translate(spec.translate);
  const terrain = new Relief(spec, projection, imgs.L2_land_relief, imgs.ch1_detail, imgs.L3_water);
  return { spec, borders, chapter, imgs, projection, terrain };
}

export type Atlas = Awaited<ReturnType<typeof loadAtlas>>;
let cached: Promise<Atlas> | undefined;
export function campaignAtlas() {
  return cached ??= loadAtlas().catch(error => { cached = undefined; throw error; });
}

// Each line is a geographic ridge axis, with a Gaussian cross-section in degrees latitude.
const ridges: { height: number; width: number; axis: Pair[] }[] = [
  { height: 4.1, width: .59, axis: [[6.5,44.3],[6.8,45.4],[7.4,46.1],[8.5,46.5],[9.6,46.55],[11.1,46.9],[12.6,47.12],[14.5,47.45]] },
  { height: 2.65, width: .36, axis: [[-1.45,43.15],[-.2,42.89],[.8,42.64],[2.3,42.43]] },
  { height: 1.85, width: .40, axis: [[8.6,44.35],[10.4,44.29],[11.7,43.68],[13.35,42.45],[14.1,41.8],[16.2,39.1]] },
  { height: 2.1, width: .52, axis: [[16.9,48.7],[19.7,49.32],[22.7,49.14],[25.25,47.44],[26.15,45.75],[24,45.4],[22.6,45.18]] },
  { height: 1.47, width: .65, axis: [[2.65,45.72],[2.85,45.04],[3.52,44.57]] },
  { height: 1.8, width: .59, axis: [[-5.4,56.65],[-4.7,56.85],[-4.2,57.55]] },
  { height: .84, width: .56, axis: [[4.85,49.94],[5.35,50.04],[5.82,50.25],[6.04,50.42]] },
  // 比利时战区精细丘陵与反斜面高地：圣让山脊、布里-利尼高地、那慕尔默兹岩崖、苏瓦涅林地台地、吉利北坡
  { height: .35, width: .052, axis: [[4.34,50.665],[4.41,50.682],[4.49,50.672]] },
  { height: .31, width: .068, axis: [[4.49,50.455],[4.565,50.515],[4.66,50.54]] },
  { height: .45, width: .062, axis: [[4.83,50.455],[4.88,50.470],[4.95,50.482]] },
  { height: .29, width: .075, axis: [[4.33,50.745],[4.42,50.790],[4.50,50.805]] },
  { height: .24, width: .055, axis: [[4.44,50.435],[4.495,50.432],[4.54,50.448]] },
];
const valleys: { width: number; depth: number; axis: Pair[] }[] = [
  // 桑布尔河谷（Sambre）
  { width: .092, depth: .28, axis: [[3.86,50.17],[4.15,50.31],[4.29,50.35],[4.44,50.41],[4.53,50.4],[4.67,50.45],[4.87,50.47]] },
  // 默兹河谷（Meuse）
  { width: .098, depth: .29, axis: [[4.88,49.8],[4.82,50.1],[4.91,50.26],[4.87,50.47],[5.09,50.49],[5.24,50.52],[5.58,50.62]] },
  // 拉纳溪与迪尔河支谷（Lasne / Dyle，滑铁卢东翼河谷）
  { width: .056, depth: .14, axis: [[4.48,50.62],[4.54,50.67],[4.60,50.72],[4.64,50.78]] },
  // 利尼溪谷（Ligny Brook）
  { width: .048, depth: .12, axis: [[4.51,50.50],[4.575,50.512],[4.64,50.50]] },
];
// 比利时战区历史林地斑块（苏瓦涅森林、乌古蒙与博絮林园、吉利林地、阿登北缘林带）
const belgianWoodlands: { lon: number; lat: number; rx: number; ry: number; lift: number }[] = [
  { lon: 4.42, lat: 50.77, rx: .12, ry: .065, lift: .062 },
  { lon: 4.385, lat: 50.662, rx: .048, ry: .034, lift: .046 },
  { lon: 4.435, lat: 50.562, rx: .045, ry: .032, lift: .044 },
  { lon: 4.505, lat: 50.422, rx: .052, ry: .035, lift: .042 },
  { lon: 4.92, lat: 50.22, rx: .24, ry: .14, lift: .058 },
];

function distanceToAxis(lon: number, lat: number, axis: Pair[]) {
  let best = Infinity;
  for (let i = 1; i < axis.length; i++) {
    const [ax, ay] = axis[i-1], [bx, by] = axis[i];
    const dx = (bx - ax) * .69, dy = by - ay;
    const x = (lon - ax) * .69, y = lat - ay;
    const t = T.MathUtils.clamp((x*dx + y*dy) / (dx*dx + dy*dy), 0, 1);
    best = Math.min(best, (x-t*dx)**2 + (y-t*dy)**2);
  }
  return best;
}

function axisGrid(size: number, segments: number, focus: number, spread: number, fine: number) {
  const near = spread/fine, far = size/segments;
  const core = Array.from({length:fine+1}, (_,i)=>focus+spread*(i/fine-.5));
  const flank = (start:number, end:number) => {
    const points:number[]=[];
    const distance=Math.abs(end-start), direction=Math.sign(end-start);
    let offset=0, step=near;
    while (distance-offset > 2*far) {
      step=Math.min(far,step*1.16);
      offset+=step;
      points.push(start+direction*offset);
    }
    const tail=Math.ceil((distance-offset)/far);
    for(let i=1;i<=tail;i++)points.push(start+direction*(offset+(distance-offset)*i/tail));
    return points;
  };
  return [...flank(core[0],-size/2).reverse(),...core,...flank(core[fine],size/2)];
}

function interval(axis: number[], value: number) {
  let l = 0, r = axis.length - 1;
  while (r-l > 1) {
    const mid = (l+r) >> 1;
    if (axis[mid] <= value) l = mid; else r = mid;
  }
  return l;
}

export class Relief {
  readonly x: number[];
  readonly z: number[];
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  readonly bump: HTMLCanvasElement;
  readonly heightMask: HTMLCanvasElement;

  constructor(
    readonly spec: ProjectionSpec,
    readonly projection: GeoProjection,
    land: HTMLImageElement,
    detail?: HTMLImageElement,
    waterLayer?: HTMLImageElement,
  ) {
    const [bx,bz] = this.geo(4.6,50.5);
    this.x = axisGrid(BOARD_W,360,bx,4.8,84);
    this.z = axisGrid(BOARD_D,225,bz,4.6,84);
    const mask = sheet(1440,900);
    const ctx = mask.getContext('2d', {willReadFrequently:true})!;
    ctx.drawImage(land,0,0,mask.width,mask.height);
    const image = ctx.getImageData(0,0,mask.width,mask.height);
    // The print has sharp ink strokes and a cutout coastline. Filter those before
    // sampling elevation; keep the untouched raster below for the etched bump map.
    const relief=sheet(mask.width,mask.height),rc=relief.getContext('2d')!;
    rc.filter='blur(2.5px)';
    rc.drawImage(mask,0,0);
    const samples=rc.getImageData(0,0,mask.width,mask.height).data;
    const geoHeight = (u: number, v: number) => {
      const sx=T.MathUtils.clamp(u*mask.width-.5,0,mask.width-1), sy=T.MathUtils.clamp(v*mask.height-.5,0,mask.height-1);
      const x=Math.min(Math.floor(sx),mask.width-2), y=Math.min(Math.floor(sy),mask.height-2);
      const i=4*(y*mask.width+x), j=i+4*mask.width;
      const channel=(c:number)=>T.MathUtils.lerp(
        T.MathUtils.lerp(samples[i+c],samples[i+c+4],sx-x),
        T.MathUtils.lerp(samples[j+c],samples[j+c+4],sx-x),sy-y);
      const alpha = channel(3)/255;
      if (alpha < .2) return -.45;
      const [lon,lat] = projection.invert!([u*spec.width,v*spec.height])!;
      let h = .32 + T.MathUtils.clamp((233-channel(0))/150,0,.5)*.45;
      for (const ridge of ridges) {
        const d = distanceToAxis(lon,lat,ridge.axis) / ridge.width**2;
        if (d < 8) {
          const fold = Math.sin(lon*4.9+lat*5.4+1.3*Math.sin(lat*3.7));
          const crest = 1-Math.abs(Math.sin(lon*7.8-lat*4.1+.8*fold));
          const crags = ridge.height>1.8 ? .61+.22*crest+.17*(.5+.5*fold) : .90+.10*crest;
          h += ridge.height*Math.exp(-d)*crags;
        }
      }
      // 比利时战区林地微冠层起伏：营造斜射日光下的森林丘陵质感
      if (lon > 3.9 && lon < 5.4 && lat > 49.95 && lat < 50.95) {
        for (const wood of belgianWoodlands) {
          const dx = (lon - wood.lon) / wood.rx;
          const dy = (lat - wood.lat) / wood.ry;
          const r2 = dx * dx + dy * dy;
          if (r2 < 3.6) {
            const canopy = .55 + .45 * Math.sin(lon * 62 + lat * 48) * Math.cos(lon * 37 - lat * 71);
            h += wood.lift * Math.exp(-r2) * canopy;
          }
        }
      }
      for (const valley of valleys) {
        const dist2 = distanceToAxis(lon,lat,valley.axis);
        const cut = Math.exp(-dist2 / valley.width**2);
        if (cut > .004) {
          h -= Math.min(valley.depth, Math.max(0, h - .24) * .66) * cut;
        }
      }
      return T.MathUtils.lerp(-.45,h,T.MathUtils.smoothstep(alpha,.2,.87));
    };
    const cols = this.x.length, rows = this.z.length;
    this.positions = new Float32Array(cols*rows*3);
    this.uvs = new Float32Array(cols*rows*2);
    this.indices = new Uint32Array((cols-1)*(rows-1)*6);
    let k = 0;
    for (let j=0;j<rows;j++) for (let i=0;i<cols;i++) {
      const a = j*cols+i, x = this.x[i], z = this.z[j];
      const u = x/BOARD_W+.5, v = z/BOARD_D+.5;
      this.positions.set([x,geoHeight(u,v),z],a*3);
      this.uvs.set([u,1-v],a*2);
      if (i+1<cols && j+1<rows) {
        this.indices.set([a,a+cols,a+1,a+cols,a+cols+1,a+1],k);
        k+=6;
      }
    }
    const geometry = this.geometry();
    geometry.computeVertexNormals();
    this.normals = geometry.getAttribute('normal').array as Float32Array;
    geometry.dispose();

    // Etched highlights follow the original copperplate hachures at a finer pitch than the mesh.
    for (let i=0;i<image.data.length;i+=4) {
      const gray = image.data[i+3] > 80 ? 145 + (226-image.data[i])*.88 : 128;
      image.data[i]=image.data[i+1]=image.data[i+2]=gray;
      image.data[i+3]=255;
    }
    ctx.putImageData(image,0,0);
    // 将比利时高清地形图与水系河道蚀刻叠加进 bump 通道，显著增强林地、丘陵与河床微浮雕层次
    if (detail) {
      const r = spec.ch1Detail.rect;
      const sx = mask.width / spec.width, sy = mask.height / spec.height;
      ctx.save();
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = .46;
      ctx.drawImage(detail, r.x * sx, r.y * sy, r.width * sx, r.height * sy);
      ctx.restore();
    }
    if (waterLayer) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = .42;
      ctx.drawImage(waterLayer, 0, 0, mask.width, mask.height);
      ctx.restore();
    }
    this.bump = mask;
    this.heightMask = sheet(1024,640);
    const mc = this.heightMask.getContext('2d')!, water = mc.createImageData(1024,640);
    for (let y=0;y<640;y++) for (let x=0;x<1024;x++) {
      const h = this.terrainHeightAtXZ(((x+.5)/1024-.5)*BOARD_W, ((y+.5)/640-.5)*BOARD_D);
      const i=(y*1024+x)*4;
      water.data[i]=Math.round(T.MathUtils.clamp((h+.45)/.8,0,1)*255);
      water.data[i+3]=255;
    }
    mc.putImageData(water,0,0);
  }

  geometry() {
    const g = new T.BufferGeometry();
    g.setAttribute('position',new T.BufferAttribute(this.positions,3));
    g.setAttribute('uv',new T.BufferAttribute(this.uvs,2));
    if (this.normals) g.setAttribute('normal',new T.BufferAttribute(this.normals,3));
    g.setIndex(new T.BufferAttribute(this.indices,1));
    return g;
  }

  geo(lon: number,lat: number): Pair {
    const p = this.projection([lon,lat])!;
    return [(p[0]/this.spec.width-.5)*BOARD_W,(p[1]/this.spec.height-.5)*BOARD_D];
  }

  terrainHeightAtMap(wx: number,wy: number) {
    return this.terrainHeightAtXZ((wx/this.spec.width-.5)*BOARD_W,(wy/this.spec.height-.5)*BOARD_D);
  }

  terrainHeightAtXZ(x: number,z: number) {
    const i=interval(this.x,x), j=interval(this.z,z), cols=this.x.length;
    const u=T.MathUtils.clamp((x-this.x[i])/(this.x[i+1]-this.x[i]),0,1);
    const v=T.MathUtils.clamp((z-this.z[j])/(this.z[j+1]-this.z[j]),0,1);
    const a=(j*cols+i)*3+1, b=a+3, c=a+cols*3, d=c+3, h=this.positions;
    // Barycentric sampling of the very triangles uploaded to the GPU, including the shelf.
    return u+v<=1 ? h[a]+(h[b]-h[a])*u+(h[c]-h[a])*v : h[d]+(h[c]-h[d])*(1-u)+(h[b]-h[d])*(1-v);
  }
}

