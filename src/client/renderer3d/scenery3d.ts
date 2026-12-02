import type { LoadingProgress } from '../ui/loadingProgress';
import * as T from 'three';
import { battlefieldLandmarks } from '../../sim/types';
import { treesFor } from '../../sim/sceneryLayout';
import { layout, WIDTH, HEIGHT, onRoad, riverAt } from '../../sim/maps';
import { Rng } from '../../sim/rng';
import { toX, toZ, SCALE, terrainHeight } from './terrain3d';
import { attribute, upload } from './spriteAtlas';

const ART = ['farmhouse', 'oak', 'beech', 'spruce', 'bush', 'haystack', 'hedge', 'windmill', 'church', ...battlefieldLandmarks] as const;
type Art = typeof ART[number];

const TREE_SPECIES = new Set<Art>(['oak', 'beech', 'spruce']);

interface PropEntry {
    name: Art;
    x: number;
    z: number;
    height: number;
    flip: boolean;
    yaw?: number;
}

/**
 * 构建“三片交叉立体像素树卡”基础几何体（共 12 顶点 / 6 三角形）：
 * 无论从正面、斜俯视或 360° 旋转查看，都呈现饱满蓬松的像素风树冠体积与完整清晨树冠长影，
 * 彻底取代突兀的 3D Low-Poly 硬面三角棱锥树，100% 统一与农舍/风车/步兵一致的像素美术画风。
 */
function buildCrossedTreeGeometry(): T.BufferGeometry {
    const cards: { yaw: number; tilt: number; scaleW: number; scaleH: number; lift: number }[] = [
        { yaw: 0, tilt: -0.1, scaleW: 1.0, scaleH: 1.0, lift: 0 },
        { yaw: 0.98, tilt: -0.06, scaleW: 0.94, scaleH: 0.96, lift: 0.02 },
        { yaw: -0.98, tilt: -0.06, scaleW: 0.92, scaleH: 0.94, lift: 0.01 },
    ];
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const base = new T.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    const bPos = base.attributes.position;
    const bNrm = base.attributes.normal;
    const bUv = base.attributes.uv;
    const bIdx = base.index!;
    const q = new T.Quaternion();
    const e = new T.Euler();
    const v = new T.Vector3();
    const n = new T.Vector3();

    cards.forEach((c, ci) => {
        e.set(c.tilt, c.yaw, 0, 'YXZ');
        q.setFromEuler(e);
        const offset = ci * bPos.count;
        for (let i = 0; i < bPos.count; i++) {
            v.fromBufferAttribute(bPos, i);
            v.x *= c.scaleW;
            v.y = v.y * c.scaleH + c.lift;
            v.applyQuaternion(q);
            positions.push(v.x, v.y, v.z);

            n.fromBufferAttribute(bNrm, i).applyQuaternion(q).normalize();
            normals.push(n.x, n.y, n.z);
            uvs.push(bUv.getX(i), bUv.getY(i));
        }
        for (let i = 0; i < bIdx.count; i++) {
            indices.push(offset + bIdx.getX(i));
        }
    });
    base.dispose();

    const geom = new T.BufferGeometry();
    geom.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geom.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
    geom.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    return geom;
}

/**
 * 清理像素图片底部可能自带的生硬深黑接地假阴影，保留清晰实体描边，避免在脚底形成黑坨贴图。
 */
function sanitizeBottomShadow(canvas: HTMLCanvasElement, cx: number, cy: number, dw: number, dh: number) {
    const ctx = canvas.getContext('2d')!;
    const rx = Math.floor(cx);
    const ry = Math.floor(cy + dh * 0.86);
    const rw = Math.ceil(dw);
    const rh = Math.max(1, Math.ceil(dh * 0.15));
    const img = ctx.getImageData(rx, ry, rw, rh);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
        const a = d[i + 3];
        if (a > 0 && a < 185 && d[i] + d[i + 1] + d[i + 2] < 95) {
            d[i + 3] = 0;
        }
    }
    ctx.putImageData(img, rx, ry);
}

/**
 * 统一度量全场景像素道具与交叉像素树丛：
 * - 单卡立牌批次（农舍、风车、教堂、树篱、干草垛、灌木）
 * - 三片交叉立体像素树丛批次（橡树、山毛榉、云杉），完全统一全战场的 16-bit 像素美学
 */
class SceneryVistaBatch {
    private propMesh?: T.InstancedMesh;
    private propUv?: T.InstancedBufferAttribute;
    private treeMesh?: T.InstancedMesh;
    private treeUv?: T.InstancedBufferAttribute;
    private rects = new Map<Art, { u: number; v: number; uw: number; vh: number; aspect: number }>();
    private loaded = false;

    constructor(private scene: T.Scene, private wind: { value: number }) {}

    async load(onProgress?: LoadingProgress) {
        let count = 0;
        const loader = new T.TextureLoader();
        const loadedImages = await Promise.all(
            ART.map(async name => {
                try {
                    const t = await loader.loadAsync('./art/px_' + name + '.png');
                    const img = t.image as HTMLImageElement;
                    return { name, img, t };
                } catch {
                    return null;
                } finally {
                    count++;
                    onProgress?.(0.85 * count / ART.length, `正在校绘地物图层 (${count}/${ART.length})`);
                }
            }),
        );
        const valid = loadedImages.filter((x): x is NonNullable<typeof x> => x !== null);
        if (!valid.length) return;

        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1024;
        const ctx = canvas.getContext('2d')!;
        ctx.imageSmoothingEnabled = false;
        const cols = Math.ceil(Math.sqrt(valid.length));
        const cell = Math.floor(canvas.width / cols);
        valid.forEach((entry, idx) => {
            const col = idx % cols;
            const row = Math.floor(idx / cols);
            const cx = col * cell + 4;
            const cy = row * cell + 4;
            const maxW = cell - 8;
            const maxH = cell - 8;
            const aspect = entry.img.width / Math.max(1, entry.img.height);
            let dw = maxW;
            let dh = dw / aspect;
            if (dh > maxH) {
                dh = maxH;
                dw = dh * aspect;
            }
            ctx.drawImage(entry.img, cx, cy, dw, dh);
            if (entry.name === 'bush' || entry.name === 'hedge' || TREE_SPECIES.has(entry.name)) {
                sanitizeBottomShadow(canvas, cx, cy, dw, dh);
            }
            entry.t.dispose();
            this.rects.set(entry.name, {
                u: (cx + 0.5) / 1024,
                v: 1 - (cy + dh - 0.5) / 1024,
                uw: (dw - 1) / 1024,
                vh: (dh - 1) / 1024,
                aspect,
            });
        });

        const tex = new T.CanvasTexture(canvas);
        tex.colorSpace = T.SRGBColorSpace;
        tex.minFilter = tex.magFilter = T.NearestFilter;
        tex.generateMipmaps = false;

        const propCap = 640;
        const propGeom = new T.PlaneGeometry(1, 1).translate(0, 0.5, 0).rotateX((-8 * Math.PI) / 180);
        this.propUv = attribute(propGeom, 'aUvRect', propCap, 4);

        const treeCap = 720;
        const treeGeom = buildCrossedTreeGeometry();
        this.treeUv = attribute(treeGeom, 'aUvRect', treeCap, 4);

        const compile = (mat: T.Material, sway: boolean) => {
            mat.onBeforeCompile = s => {
                s.uniforms.uWind = this.wind;
                s.vertexShader =
                    'attribute vec4 aUvRect;\nuniform float uWind;\n' +
                    s.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n vMapUv = aUvRect.xy + uv * aUvRect.zw;');
                if (sway) {
                    s.vertexShader = s.vertexShader.replace(
                        '#include <begin_vertex>',
                        '#include <begin_vertex>\n transformed.x += 0.028 * position.y * sin(uWind * 1.55 + instanceMatrix[3].x * 0.31 + instanceMatrix[3].z * 0.37);',
                    );
                }
                // 采用 Half-Lambert 柔和包裹光照与微弱漫反射天光补偿，彻底杜绝暗 Preset（如日蚀/阴雨）下农舍变死黑剪影
                if (mat instanceof T.MeshLambertMaterial) {
                    s.fragmentShader = s.fragmentShader
                        .replace(
                            '#include <lights_lambert_pars_fragment>',
                            T.ShaderChunk.lights_lambert_pars_fragment.replace(
                                'saturate( dot( geometryNormal, directLight.direction ) )',
                                '(0.54 + 0.46 * dot(geometryNormal, directLight.direction))',
                            ),
                        )
                        .replace(
                            '#include <lights_fragment_end>',
                            `#include <lights_fragment_end>
                             reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.11, 0.12, 0.14);`,
                        );
                }
            };
        };

        const propMat = new T.MeshLambertMaterial({ map: tex, alphaTest: 0.45, side: T.DoubleSide });
        const propDepth = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, map: tex, alphaTest: 0.45, side: T.DoubleSide });
        compile(propMat, false);
        compile(propDepth, false);

        this.propMesh = new T.InstancedMesh(propGeom, propMat, propCap);
        this.propMesh.customDepthMaterial = propDepth;
        this.propMesh.castShadow = true;
        this.propMesh.receiveShadow = true;
        this.propMesh.frustumCulled = false;
        this.propMesh.count = 0;

        const treeMat = new T.MeshLambertMaterial({ map: tex, alphaTest: 0.45, side: T.DoubleSide });
        const treeDepth = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, map: tex, alphaTest: 0.45, side: T.DoubleSide });
        compile(treeMat, true);
        compile(treeDepth, true);

        this.treeMesh = new T.InstancedMesh(treeGeom, treeMat, treeCap);
        this.treeMesh.customDepthMaterial = treeDepth;
        this.treeMesh.castShadow = true;
        this.treeMesh.receiveShadow = true;
        this.treeMesh.frustumCulled = false;
        this.treeMesh.count = 0;

        this.scene.add(this.propMesh, this.treeMesh);
        this.loaded = true;
    }

    rebuild(includeCoreProps: boolean) {
        if (!this.loaded || !this.propMesh || !this.propUv || !this.treeMesh || !this.treeUv) return;
        const props: PropEntry[] = [];
        const trees: PropEntry[] = [];
        const rng = new Rng(Math.floor(layout.seed * 1000) + 1815);
        const isSafeMargin = (sx: number, sy: number) => {
            if (onRoad(sx, sy)) return false;
            if (layout.river.points.length && Math.abs(sx - riverAt(sy)) < layout.river.width * 0.9) return false;
            return true;
        };

        if (includeCoreProps) {
            layout.farms.forEach((f, idx) => {
                const x = toX(f.x);
                const z = toZ(f.y);
                const hasWindmill = idx === 0 || idx === 1 || layout.farms.length === 1;
                props.push({ name: 'farmhouse', x, z: z - 1, height: f.w * SCALE * 0.95, flip: layout.ridgeOwner === 0 });
                if (hasWindmill) {
                    props.push({
                        name: 'windmill',
                        x: x + f.w * SCALE * 0.65,
                        z: z - 2.6,
                        height: 9.8,
                        flip: idx % 2 === 1,
                    });
                }
                props.push({ name: 'haystack', x: x + f.w * SCALE * 0.55, z: z + 2.5, height: 2.8, flip: false });
                props.push({ name: 'haystack', x: x - f.w * SCALE * 0.6, z: z + 3.2, height: 2.4, flip: true });
                for (let i = -2; i <= 2; i++) {
                    props.push({ name: 'hedge', x: x + i * f.w * SCALE * 0.24, z: z + f.h * SCALE * 0.62, height: 1.3, flip: i % 2 === 0 });
                }
            });

            // 寻找主干道/支路汇合处的安全路旁空地，补全田园风车+农舍+草垛+交叉像素树群落（不挡道、不挡河流）
            const junctionSpots: { sx: number; sy: number }[] = [];
            for (let i = 0; i < layout.roads.length; i++) {
                const r = layout.roads[i];
                for (const ep of [r.points[0], r.points[r.points.length - 1]]) {
                    if (ep.x < 1800 || ep.x > WIDTH - 1800 || ep.y < 1400 || ep.y > HEIGHT - 1400) continue;
                    for (let j = 0; j < layout.roads.length; j++) {
                        if (i === j || layout.roads[j].width < r.width) continue;
                        for (const mp of layout.roads[j].points) {
                            if (Math.hypot(ep.x - mp.x, ep.y - mp.y) < 160) {
                                junctionSpots.push({ sx: (ep.x + mp.x) * 0.5, sy: (ep.y + mp.y) * 0.5 });
                                break;
                            }
                        }
                    }
                }
            }
            if (junctionSpots.length > 0) {
                const jp = junctionSpots[0];
                const offsets: [number, number][] = [[-260, -280], [260, -280], [-260, 280], [260, 280]];
                for (const [ox, oy] of offsets) {
                    const hx = jp.sx + ox;
                    const hy = jp.sy + oy;
                    if (
                        isSafeMargin(hx, hy) &&
                        isSafeMargin(hx - 110, hy) &&
                        isSafeMargin(hx + 110, hy) &&
                        isSafeMargin(hx, hy - 90) &&
                        layout.farms.every(f => Math.hypot(f.x - hx, f.y - hy) > 420)
                    ) {
                        const wx = toX(hx);
                        const wz = toZ(hy);
                        props.push({ name: 'windmill', x: wx - 2.6, z: wz - 0.8, height: 9.6, flip: false });
                        props.push({ name: 'farmhouse', x: wx + 3.4, z: wz + 0.5, height: 6.4, flip: true });
                        props.push({ name: 'haystack', x: wx + 6.5, z: wz + 2.2, height: 2.3, flip: false });
                        props.push({ name: 'bush', x: wx - 5.2, z: wz + 1.8, height: 1.6, flip: true });
                        trees.push({ name: 'oak', x: wx - 6.8, z: wz - 2.6, height: 6.8, flip: false, yaw: 0.35 });
                        trees.push({ name: 'beech', x: wx + 7.2, z: wz - 2.2, height: 6.2, flip: true, yaw: -0.4 });
                        trees.push({ name: 'oak', x: wx + 0.8, z: wz - 4.2, height: 5.8, flip: false, yaw: 0.85 });
                        break;
                    }
                }
            }
            // 在交战区边缘的战略农庄旁补充两小簇交叉像素树点缀田园景深（绝不阻挡道路与战线）
            for (const f of layout.farms) {
                const fx = toX(f.x);
                const fz = toZ(f.y);
                trees.push({ name: 'oak', x: fx - f.w * SCALE * 0.72, z: fz - 2.8, height: 6.2, flip: false, yaw: 0.25 });
                trees.push({ name: 'beech', x: fx + f.w * SCALE * 0.85, z: fz - 1.2, height: 5.6, flip: true, yaw: -0.35 });
            }
            const species: Art[] = ['oak', 'beech', 'spruce'];
            for (const t of treesFor(layout)) {
                const tx = toX(t.x);
                const tz = toZ(t.y);
                trees.push({
                    name: species[t.crown],
                    x: tx,
                    z: tz,
                    height: 6.4 * t.size,
                    flip: t.yaw > Math.PI,
                    yaw: t.yaw * 0.45,
                });
                // 树林下方点缀像素风灌木丛，统一画风且取代 3D 低模 Shrub/Rock
                if (t.understory === 'Shrub') {
                    props.push({
                        name: 'bush',
                        x: tx + (rng.next() - 0.5) * 2.1,
                        z: tz + 0.55 + rng.next() * 0.7,
                        height: 1.35 + rng.next() * 0.6,
                        flip: rng.next() > 0.5,
                    });
                }
            }
        }

        // 1. 南北边缘带内侧稀疏低矮树篱、灌木丛与像素树丛
        const bands: [number, number][] = [
            [90, 390],
            [HEIGHT - 390, HEIGHT - 90],
        ];
        for (const [yMin, yMax] of bands) {
            for (let i = 0; i < 44; i++) {
                const sx = 280 + (i / 44) * (WIDTH - 560) + (rng.next() - 0.5) * 180;
                const sy = yMin + rng.next() * (yMax - yMin);
                if (!isSafeMargin(sx, sy)) continue;
                const r = rng.next();
                if (r < 0.48) {
                    const segs = rng.int(2, 4);
                    const wx = toX(sx);
                    const wz = toZ(sy);
                    for (let k = 0; k < segs; k++) {
                        props.push({
                            name: 'hedge',
                            x: wx + k * 2.1,
                            z: wz + Math.sin(k + i) * 0.35,
                            height: 1.2 + rng.next() * 0.45,
                            flip: k % 2 === 1,
                        });
                    }
                } else if (r < 0.82) {
                    props.push({
                        name: 'bush',
                        x: toX(sx),
                        z: toZ(sy),
                        height: 1.45 + rng.next() * 0.85,
                        flip: rng.next() > 0.5,
                    });
                } else {
                    trees.push({
                        name: rng.next() > 0.45 ? 'oak' : 'beech',
                        x: toX(sx),
                        z: toZ(sy),
                        height: 5.5 + rng.next() * 2.6,
                        flip: rng.next() > 0.5,
                        yaw: (rng.next() - 0.5) * 0.8,
                    });
                }
            }
        }

        // 2. 路肩与两侧近景田园农舍、风车、树篱与灌木剪影（保留图 04 优秀构图）
        const roadsideAnchors: { x: number; y: number; hero: Art }[] = [
            { x: 260, y: HEIGHT * 0.5 - 320, hero: 'farmhouse' },
            { x: 520, y: HEIGHT * 0.5 + 345, hero: 'windmill' },
            { x: WIDTH - 270, y: HEIGHT * 0.5 - 320, hero: 'windmill' },
            { x: WIDTH - 530, y: HEIGHT * 0.5 + 345, hero: 'farmhouse' },
        ];
        for (const rs of roadsideAnchors) {
            if (!isSafeMargin(rs.x, rs.y)) continue;
            const wx = toX(rs.x);
            const wz = toZ(rs.y);
            props.push({ name: rs.hero, x: wx, z: wz, height: rs.hero === 'windmill' ? 9.5 : 6.4, flip: rs.x > WIDTH / 2 });
            props.push({ name: 'haystack', x: wx + 3.2, z: wz + 1.4, height: 2.1, flip: false });
            props.push({ name: 'bush', x: wx - 2.8, z: wz + 1.6, height: 1.5, flip: true });
            for (let k = -2; k <= 2; k++) {
                props.push({ name: 'hedge', x: wx + k * 2.1, z: wz + (rs.y < HEIGHT / 2 ? 3.2 : -3.2), height: 1.25, flip: k % 2 === 0 });
            }
        }
        for (const sideLeft of [true, false]) {
            for (let i = 0; i < 16; i++) {
                const sx = sideLeft ? 120 + rng.next() * 600 : WIDTH - 120 - rng.next() * 600;
                const sy = HEIGHT * 0.5 + (rng.next() > 0.5 ? 1 : -1) * (270 + rng.next() * 440);
                if (!isSafeMargin(sx, sy)) continue;
                const name: Art = rng.next() < 0.55 ? 'hedge' : rng.next() < 0.85 ? 'bush' : 'haystack';
                props.push({
                    name,
                    x: toX(sx),
                    z: toZ(sy),
                    height: name === 'hedge' ? 1.15 + rng.next() * 0.35 : name === 'bush' ? 1.35 + rng.next() * 0.6 : 1.9,
                    flip: rng.next() > 0.5,
                });
            }
        }

        // 3. 地图外侧远景聚落与地平线森林剪影
        const outerAnchors: { x: number; y: number; hero: Art }[] = [
            { x: WIDTH * 0.16, y: -380, hero: 'windmill' },
            { x: WIDTH * 0.49, y: -480, hero: 'farmhouse' },
            { x: WIDTH * 0.82, y: -420, hero: 'church' },
            { x: WIDTH * 0.22, y: HEIGHT + 390, hero: 'farmhouse' },
            { x: WIDTH * 0.56, y: HEIGHT + 470, hero: 'windmill' },
            { x: WIDTH * 0.86, y: HEIGHT + 380, hero: 'windmill' },
            { x: -460, y: HEIGHT * 0.22, hero: 'farmhouse' },
            { x: -520, y: HEIGHT * 0.79, hero: 'church' },
            { x: WIDTH + 460, y: HEIGHT * 0.2, hero: 'windmill' },
            { x: WIDTH + 510, y: HEIGHT * 0.82, hero: 'farmhouse' },
        ];
        for (const a of outerAnchors) {
            const wx = toX(a.x);
            const wz = toZ(a.y);
            props.push({
                name: a.hero,
                x: wx,
                z: wz,
                height: a.hero === 'windmill' ? 11.5 : a.hero === 'church' ? 12.8 : 7.8,
                flip: rng.next() > 0.5,
            });
            props.push({ name: 'haystack', x: wx + 4.8, z: wz + 2.2, height: 2.6, flip: false });
            props.push({ name: 'haystack', x: wx - 4.4, z: wz + 2.9, height: 2.3, flip: true });
            const treeSpecies: Art[] = ['oak', 'beech', 'spruce'];
            for (let k = 0; k < 4; k++) {
                trees.push({
                    name: treeSpecies[(k + rng.int(0, 2)) % 3],
                    x: wx + (rng.next() - 0.5) * 24,
                    z: wz + (rng.next() - 0.5) * 14,
                    height: 6.2 + rng.next() * 3.4,
                    flip: rng.next() > 0.5,
                    yaw: (rng.next() - 0.5) * 0.9,
                });
            }
            for (let k = -1; k <= 1; k++) {
                props.push({ name: 'hedge', x: wx + k * 2.5, z: wz + 4.4, height: 1.4, flip: k === 0 });
            }
        }

        for (let i = 0; i < 65; i++) {
            const top = i % 2 === 0;
            const sx = -700 + rng.next() * (WIDTH + 1400);
            const sy = top ? -160 - rng.next() * 750 : HEIGHT + 160 + rng.next() * 750;
            const species: Art[] = ['oak', 'beech', 'spruce', 'bush'];
            const name = species[rng.int(0, 3)];
            const entry: PropEntry = {
                name,
                x: toX(sx),
                z: toZ(sy),
                height: name === 'bush' ? 1.8 + rng.next() * 0.9 : 5.8 + rng.next() * 3.8,
                flip: rng.next() > 0.5,
                yaw: (rng.next() - 0.5) * 0.9,
            };
            if (name === 'bush') props.push(entry);
            else trees.push(entry);
        }

        const fillBatch = (list: PropEntry[], mesh: T.InstancedMesh, uvAttr: T.InstancedBufferAttribute, isTree: boolean) => {
            list.sort((a, b) => a.z - b.z);
            const cap = mesh.instanceMatrix.count;
            const count = Math.min(cap, list.length);
            const o = new T.Object3D();
            for (let i = 0; i < count; i++) {
                const p = list[i];
                const rect = this.rects.get(p.name) ?? this.rects.values().next().value;
                if (!rect) continue;
                o.position.set(p.x, terrainHeight(p.x, p.z) - 0.14, p.z);
                o.rotation.set(0, isTree ? (p.yaw ?? 0) : 0, 0);
                o.scale.set(p.height * rect.aspect * (p.flip ? -1 : 1), p.height, isTree ? p.height * rect.aspect : 1);
                o.updateMatrix();
                mesh.setMatrixAt(i, o.matrix);
                uvAttr.setXYZW(i, rect.u, rect.v, rect.uw, rect.vh);
            }
            mesh.count = count;
            upload(mesh.instanceMatrix, count);
            upload(uvAttr, count);
        };

        fillBatch(props, this.propMesh, this.propUv, false);
        fillBatch(trees, this.treeMesh, this.treeUv, true);
    }
}

export class Scenery {
    private vista: SceneryVistaBatch;

    constructor(scene: T.Scene, wind: { value: number }) {
        this.vista = new SceneryVistaBatch(scene, wind);
    }

    async load(onProgress?: LoadingProgress) {
        await this.vista.load(onProgress);
    }

    rebuild() {
        // 全面统一为像素风格农舍、风车、树篱与三片交叉像素树丛，彻底清除突兀 3D Low-Poly 棱锥树
        this.vista.rebuild(true);
    }
}
