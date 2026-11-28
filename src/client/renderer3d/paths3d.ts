import * as T from 'three';
import { layout, WIDTH, HEIGHT, type Corridor } from '../../sim/maps';
import { Rng } from '../../sim/rng';
import { toX, toZ, terrainHeight, SCALE } from './terrain3d';
import { getAtmosphereState } from './lightingPresets';

interface Point2D {
    x: number;
    y: number;
}

function surface(water: boolean) {
    const W = water ? 256 : 256;
    const H = water ? 512 : 512;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(W, H);
    const rng = new Rng(water ? 416 : 791);

    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const edge = Math.min(x, W - 1 - x);
            const t = x / (W - 1);
            const ny = (y / H) * Math.PI * 2;
            const wobble = (water ? 7.5 : 4.2) * Math.sin(ny * 4) + (water ? 4.8 : 2.8) * Math.cos(ny * 8 + x * 0.08);
            const grain = (rng.next() - 0.5) * (water ? 10 : 24);
            let r: number;
            let g: number;
            let b: number;
            let alpha: number;
            if (water) {
                // 宽阔明亮的暖黄沙土砾石泥岸（外 44%） -> 清澈浅碧涉水带 -> 欧陆蔚蓝碧水主流
                const shore = Math.max(0, Math.min(1, (edge + wobble) / 72));
                const sandMask = Math.max(0, Math.min(1, 1 - (shore - 0.18) / 0.40));
                const deepWater = Math.max(0, Math.min(1, (shore - 0.44) / 0.56));
                const riffle = 6.5 * Math.sin(ny * 7 + 2.4 * Math.sin(x * 0.055)) + 4.0 * Math.cos(ny * 13 - x * 0.065);
                const pebble = rng.next() > 0.88 ? 14 : 0;

                // 暖黄沙土砾石河岸（高辨识度堤岸过渡）
                const sr = 202 + grain * 1.1 + pebble;
                const sg = 172 + grain * 0.9 + pebble * 0.8;
                const sb = 114 + grain * 0.7 + pebble * 0.4;
                // 清澈碧水
                const wr = 72 - deepWater * 22 + grain * 0.45 + riffle;
                const wg = 152 - deepWater * 26 + grain * 0.45 + riffle;
                const wb = 160 - deepWater * 14 + grain * 0.55 + riffle * 1.1;

                r = wr * (1 - sandMask) + sr * sandMask;
                g = wg * (1 - sandMask) + sg * sandMask;
                b = wb * (1 - sandMask) + sb * sandMask;

                // 沙土外缘平滑羽化进草地，确保黄褐泥岸与水体色彩饱满
                const outerFade = Math.max(0, Math.min(1, (edge + wobble - 2) / 19));
                alpha = Math.round(outerFade * outerFade * (3 - 2 * outerFade) * (224 + deepWater * 28));
            } else {
                const microWobble = 0.012 * Math.sin(ny * 3) + 0.006 * Math.cos(ny * 7);
                const rutDist = Math.min(Math.abs(t - (0.35 + microWobble)), Math.abs(t - (0.65 - microWobble)));
                const worn = Math.max(0, 1 - rutDist * 13.5);
                const crown = Math.max(0, 1 - Math.abs(t - 0.5) * 4.2);
                const verge = Math.max(0, 1 - (edge + wobble) / 44);
                // 中央压实暖黄碎土 + 清晰双车辙压痕 + 路肩草土过渡（100% 保留图 04 优势）
                r = 144 + crown * 12 + grain - worn * 28 - verge * 34;
                g = 122 + crown * 9 + grain - worn * 25 - verge * 12;
                b = 82 + crown * 5 + grain - worn * 18 - verge * 11;
                const soft = Math.max(0, Math.min(1, (edge + wobble - 3) / 48));
                alpha = Math.round(soft * soft * (3 - 2 * soft) * 255);
            }
            const i = (y * W + x) * 4;
            img.data[i] = Math.max(0, Math.min(255, r));
            img.data[i + 1] = Math.max(0, Math.min(255, g));
            img.data[i + 2] = Math.max(0, Math.min(255, b));
            img.data[i + 3] = alpha;
        }
    }
    ctx.putImageData(img, 0, 0);

    if (water) {
        // 河滩边缘细腻鹅卵石与水草 + 顺流而下的长水纹流丝
        for (let i = 0; i < 1400; i++) {
            const onBank = i < 620;
            const x = onBank ? (i % 2 === 0 ? rng.int(10, 56) : rng.int(W - 56, W - 10)) : rng.int(52, W - 52);
            const y = rng.int(0, H - 1);
            ctx.fillStyle = onBank ? (i % 3 === 0 ? '#786c52' : i % 3 === 1 ? '#cbb88b' : '#586944') : i % 2 === 0 ? '#b7ebe6' : '#2d6876';
            ctx.globalAlpha = onBank ? 0.30 + rng.next() * 0.26 : 0.16 + rng.next() * 0.22;
            ctx.fillRect(x, y, onBank ? rng.int(2, 4) : 1, onBank ? rng.int(2, 3) : rng.int(6, 18));
        }
    } else {
        const stones = 5400;
        for (let i = 0; i < stones; i++) {
            const x = rng.int(10, W - 11);
            const y = rng.int(0, H - 1);
            const light = rng.next() > 0.45;
            ctx.fillStyle = light ? '#e5cd9c' : '#524530';
            ctx.globalAlpha = 0.18 + rng.next() * 0.32;
            ctx.fillRect(x, y, rng.int(1, 3), rng.int(1, 3));
        }
    }

    const texture = new T.CanvasTexture(canvas);
    texture.wrapT = T.RepeatWrapping;
    texture.wrapS = T.ClampToEdgeWrapping;
    texture.magFilter = T.LinearFilter;
    texture.minFilter = T.LinearMipmapLinearFilter;
    texture.colorSpace = T.SRGBColorSpace;
    texture.anisotropy = 4;
    return texture;
}

/** Catmull-Rom 样条曲线平滑：将折线控制点转换为优美连贯的弯道曲线，杜绝尖锐折角。 */
function smoothSpline(pts: readonly Point2D[], stepPx = 32): Point2D[] {
    if (pts.length <= 2) {
        if (pts.length < 2) return [...pts];
        const a = pts[0];
        const b = pts[1];
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        const n = Math.max(2, Math.ceil(len / stepPx));
        const out: Point2D[] = [];
        for (let j = 0; j <= n; j++) {
            const t = j / n;
            out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        }
        return out;
    }

    const out: Point2D[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[Math.max(0, i - 1)];
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const p3 = pts[Math.min(pts.length - 1, i + 2)];
        const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const n = Math.max(2, Math.ceil(segLen / stepPx));
        for (let j = 0; j < n; j++) {
            const t = j / n;
            const t2 = t * t;
            const t3 = t2 * t;
            const x =
                0.5 *
                (2 * p1.x +
                    (-p0.x + p2.x) * t +
                    (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
                    (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
            const y =
                0.5 *
                (2 * p1.y +
                    (-p0.y + p2.y) * t +
                    (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
                    (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
            out.push({ x, y });
        }
    }
    out.push(pts[pts.length - 1]);
    return out;
}

function closestPointOnRoad(p: Point2D, road: Corridor): { x: number; y: number; dist: number; tx: number; ty: number } | null {
    let best: { x: number; y: number; dist: number; tx: number; ty: number } | null = null;
    for (let i = 1; i < road.points.length; i++) {
        const a = road.points[i - 1];
        const b = road.points[i];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const segLen = Math.hypot(dx, dy) || 1;
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (segLen * segLen)));
        const cx = a.x + dx * t;
        const cy = a.y + dy * t;
        const dist = Math.hypot(p.x - cx, p.y - cy);
        if (!best || dist < best.dist) best = { x: cx, y: cy, dist, tx: dx / segLen, ty: dy / segLen };
    }
    return best;
}

function insideBattlefield(p: Point2D) {
    return p.x > 16 && p.x < WIDTH - 16 && p.y > 16 && p.y < HEIGHT - 16;
}

function analyzeRoadEndpoint(
    road: Corridor,
    roadIndex: number,
    isStart: boolean,
    allRoads: readonly Corridor[],
): { extraPoint?: Point2D; fadeLen: number; flareScale: number; isJunction: boolean } {
    const pts = road.points;
    const p = isStart ? pts[0] : pts[pts.length - 1];
    if (!insideBattlefield(p)) {
        return { fadeLen: 0, flareScale: 1, isJunction: false };
    }

    let bestHit: { x: number; y: number; dist: number; otherWidth: number } | null = null;
    for (let j = 0; j < allRoads.length; j++) {
        if (j === roadIndex) continue;
        const other = allRoads[j];
        if (other.width < road.width) continue;
        if (other.width === road.width && j > roadIndex) continue;
        const hit = closestPointOnRoad(p, other);
        if (!hit) continue;
        const threshold = other.width * 0.85 + road.width * 0.45 + 24;
        if (hit.dist <= threshold && (!bestHit || hit.dist < bestHit.dist)) {
            bestHit = { x: hit.x, y: hit.y, dist: hit.dist, otherWidth: other.width };
        }
    }

    if (bestHit) {
        return {
            extraPoint: bestHit.dist > 5 ? { x: bestHit.x, y: bestHit.y } : undefined,
            fadeLen: Math.max(road.width * 1.45, bestHit.otherWidth * 0.95),
            flareScale: 1.32,
            isJunction: true,
        };
    }

    for (const br of layout.bridges) {
        if (Math.hypot(p.x - br.x, p.y - br.y) < br.w * 0.95 + 55) {
            return { fadeLen: Math.max(85, road.width * 1.65), flareScale: 1.18, isJunction: true };
        }
    }

    return { fadeLen: Math.max(100, road.width * 1.5), flareScale: 0.76, isJunction: false };
}

function buildRoadGeometry(allRoads: readonly Corridor[]) {
    const positions: number[] = [];
    const uv: number[] = [];
    const endFade: number[] = [];
    const indices: number[] = [];

    const sortedIndices = allRoads.map((_, idx) => idx).sort((a, b) => allRoads[b].width - allRoads[a].width);

    for (const rIdx of sortedIndices) {
        const road = allRoads[rIdx];
        if (road.points.length < 2) continue;

        const startMeta = analyzeRoadEndpoint(road, rIdx, true, allRoads);
        const endMeta = analyzeRoadEndpoint(road, rIdx, false, allRoads);

        const rawPts: Point2D[] = [];
        if (startMeta.extraPoint) rawPts.push(startMeta.extraPoint);
        rawPts.push(...road.points);
        if (endMeta.extraPoint) rawPts.push(endMeta.extraPoint);

        const samples = smoothSpline(rawPts, 28);
        const distFromStart = new Float32Array(samples.length);
        let totalLen = 0;
        for (let i = 1; i < samples.length; i++) {
            totalLen += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
            distFromStart[i] = totalLen;
        }

        const baseVertex = positions.length / 3;
        for (let i = 0; i < samples.length; i++) {
            const a = samples[Math.max(0, i - 1)];
            const b = samples[Math.min(samples.length - 1, i + 1)];
            const p = samples[i];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const n = Math.hypot(dx, dy) || 1;
            const d0 = distFromStart[i];
            const d1 = totalLen - d0;

            let alphaLong = 1;
            let widthMult = 1;
            let rutFade = 1;
            if (startMeta.fadeLen > 0 && d0 < startMeta.fadeLen) {
                const t = T.MathUtils.smoothstep(d0 / startMeta.fadeLen, 0, 1);
                alphaLong *= startMeta.isJunction ? Math.pow(t, 0.72) : t;
                widthMult *= T.MathUtils.lerp(startMeta.flareScale, 1, t);
                if (startMeta.isJunction) rutFade *= T.MathUtils.smoothstep(d0 / (startMeta.fadeLen * 0.75), 0.15, 1);
            }
            if (endMeta.fadeLen > 0 && d1 < endMeta.fadeLen) {
                const t = T.MathUtils.smoothstep(d1 / endMeta.fadeLen, 0, 1);
                alphaLong *= endMeta.isJunction ? Math.pow(t, 0.72) : t;
                widthMult *= T.MathUtils.lerp(endMeta.flareScale, 1, t);
                if (endMeta.isJunction) rutFade *= T.MathUtils.smoothstep(d1 / (endMeta.fadeLen * 0.75), 0.15, 1);
            }

            const halfW = road.width * 0.52 * widthMult;
            for (const sign of [-1, 1]) {
                const x = toX(p.x - (sign * dy * halfW) / n);
                const z = toZ(p.y + (sign * dx * halfW) / n);
                positions.push(x, terrainHeight(x, z) + (road.width > 80 ? 0.056 : 0.061), z);
                uv.push(sign < 0 ? 0 : 1, d0 / 135);
                endFade.push(alphaLong, rutFade);
            }
            if (i > 0) {
                const j = baseVertex + i * 2;
                indices.push(j - 2, j - 1, j, j, j - 1, j + 1);
            }
        }
    }

    if (!positions.length) return null;
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setAttribute('aRoadFade', new T.Float32BufferAttribute(endFade, 2));
    g.setIndex(indices);
    g.computeVertexNormals();
    return g;
}

function riverMesh(
    path: Corridor,
    uniforms: {
        uTime: { value: number };
        uSunColor: { value: T.Color };
        uSkyColor: { value: T.Color };
        uSunDir: { value: T.Vector3 };
        uEclipse: { value: number };
    },
) {
    if (path.points.length < 2) return null;
    const samples = smoothSpline(path.points, 30);
    const positions: number[] = [];
    const uv: number[] = [];
    const indices: number[] = [];
    let chain = 0;
    for (let i = 0; i < samples.length; i++) {
        const a = samples[Math.max(0, i - 1)];
        const b = samples[Math.min(samples.length - 1, i + 1)];
        const p = samples[i];
        if (i) chain += Math.hypot(p.x - a.x, p.y - a.y);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const n = Math.hypot(dx, dy) || 1;
        // 河宽沿流向有机自然涨缩（±17%），打破平直传送带感，外沿留出湿沙浅滩羽化带
        const widthWave = 1 + 0.15 * Math.sin(chain * 0.0085 + 1.1) + 0.08 * Math.cos(chain * 0.021 - 0.7);
        const halfW = path.width * 0.56 * widthWave;
        for (const sign of [-1, 1]) {
            const x = toX(p.x - (sign * dy * halfW) / n);
            const z = toZ(p.y + (sign * dx * halfW) / n);
            positions.push(x, terrainHeight(x, z) + 0.14, z);
            uv.push(sign < 0 ? 0 : 1, chain / 215);
        }
        if (i) {
            const j = i * 2;
            indices.push(j - 2, j - 1, j, j, j - 1, j + 1);
        }
    }

    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setIndex(indices);
    g.computeVertexNormals();
    const mat = new T.MeshStandardMaterial({
        map: surface(true),
        transparent: true,
        depthWrite: false,
        alphaTest: 0.008,
        side: T.DoubleSide,
        roughness: 0.34,
        metalness: 0.08,
        polygonOffset: true,
        polygonOffsetFactor: -2,
    });
    mat.onBeforeCompile = s => {
        s.uniforms.uTime = uniforms.uTime;
        s.uniforms.uSunColor = uniforms.uSunColor;
        s.uniforms.uSkyColor = uniforms.uSkyColor;
        s.uniforms.uSunDir = uniforms.uSunDir;
        s.uniforms.uEclipse = uniforms.uEclipse;
        s.vertexShader =
            'varying vec3 vRiverWorld;\n' +
            s.vertexShader.replace(
                '#include <worldpos_vertex>',
                '#include <worldpos_vertex>\nvRiverWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
            );
        s.fragmentShader =
            `uniform float uTime, uEclipse;
             uniform vec3 uSunColor, uSkyColor, uSunDir;
             varying vec3 vRiverWorld;\n` +
            s.fragmentShader.replace(
                '#include <map_fragment>',
                `vec4 waterTex = texture2D(map, vMapUv);
                 float across = abs(vMapUv.x - 0.5) * 2.0; // 0=中心, 1=岸边
                 float inWater = 1.0 - smoothstep(0.45, 0.68, across);

                 // 连续顺流细长水波丝光（彻底删除周期紫青椭圆圆环）
                 vec2 flow = vRiverWorld.xz * vec2(1.8, 0.36) + vec2(0.0, -uTime * 0.85);
                 float waveA = sin(flow.x * 2.2 + sin(flow.y * 1.4) * 1.1);
                 float waveB = sin(flow.x * 4.5 - flow.y * 3.2 + 1.3);
                 float streak = smoothstep(0.55, 0.96, waveA * 0.55 + waveB * 0.45) * inWater;

                 vec3 waterCol = waterTex.rgb;
                 if (uEclipse > 0.01) {
                     // 日蚀天象下转为冷峻深沉暗铅墨青水色，绝不出现荧光紫青椭圆环或电光钴蓝
                     vec3 darkWater = mix(vec3(0.055, 0.075, 0.085), vec3(0.025, 0.038, 0.045), inWater);
                     waterCol = mix(waterCol, darkWater, uEclipse * (0.45 + 0.52 * inWater));
                     waterCol += vec3(0.14, 0.20, 0.20) * streak * 0.28 * uEclipse;
                 } else {
                     waterCol = mix(waterCol, waterCol * mix(vec3(0.85, 0.98, 1.02), uSkyColor * 1.15, 0.35), inWater * 0.42);
                     waterCol += uSunColor * streak * 0.22;
                 }

                 diffuseColor *= vec4(waterCol, waterTex.a);`,
            );
    };
    const mesh = new T.Mesh(g, mat);
    mesh.receiveShadow = true;
    return mesh;
}

export class Paths3d {
    readonly group = new T.Group();
    private riverUniforms: {
        uTime: { value: number };
        uSunColor: { value: T.Color };
        uSkyColor: { value: T.Color };
        uSunDir: { value: T.Vector3 };
        uEclipse: { value: number };
    };

    constructor(scene: T.Scene, timeUniform: { value: number }) {
        this.riverUniforms = {
            uTime: timeUniform,
            uSunColor: { value: new T.Color(0xffc973) },
            uSkyColor: { value: new T.Color(0x95bddc) },
            uSunDir: { value: new T.Vector3(-0.87, 0.26, 0.42) },
            uEclipse: { value: 0 },
        };
        scene.add(this.group);
    }

    updateAtmosphere() {
        const atmo = getAtmosphereState();
        this.riverUniforms.uSunColor.value.copy(atmo.sunColor);
        this.riverUniforms.uSkyColor.value.copy(atmo.skyColor);
        this.riverUniforms.uSunDir.value.copy(atmo.sunDirection);
        this.riverUniforms.uEclipse.value = atmo.mode === 'eldritch_eclipse' ? 1.0 : 0.0;
    }

    rebuild() {
        this.group.traverse(o => {
            if (o instanceof T.Mesh) {
                o.geometry.dispose();
                const m = o.material as T.MeshStandardMaterial;
                m.map?.dispose();
                m.dispose();
            }
        });
        this.group.clear();

        const water = riverMesh(layout.river, this.riverUniforms);
        if (water) this.group.add(water);

        const roadGeom = buildRoadGeometry(layout.roads);
        if (roadGeom) {
            const roadMat = new T.MeshStandardMaterial({
                map: surface(false),
                transparent: true,
                depthWrite: false,
                alphaTest: 0.005,
                side: T.DoubleSide,
                roughness: 0.96,
                polygonOffset: true,
                polygonOffsetFactor: -3,
            });
            roadMat.onBeforeCompile = s => {
                s.vertexShader =
                    'attribute vec2 aRoadFade;\nvarying vec2 vRoadFade;\n' +
                    s.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nvRoadFade = aRoadFade;');
                s.fragmentShader =
                    'varying vec2 vRoadFade;\n' +
                    s.fragmentShader.replace(
                        '#include <map_fragment>',
                        `vec4 roadSample = texture2D(map, vMapUv);
                         roadSample.a *= vRoadFade.x;
                         // 支路汇入主路时柔和消退外沿，主路保留完整贯穿车辙
                         vec3 mergedTone = mix(vec3(0.55, 0.47, 0.32), roadSample.rgb, mix(0.55, 1.0, vRoadFade.y));
                         diffuseColor *= vec4(mergedTone, roadSample.a);`,
                    );
            };
            const roadMesh = new T.Mesh(roadGeom, roadMat);
            roadMesh.receiveShadow = true;
            roadMesh.renderOrder = 2;
            this.group.add(roadMesh);
        }

        const forms: { x: number; y: number; z: number; sx: number; sy: number; sz: number; rx?: number; rz?: number; color: number }[] = [];
        for (const b of layout.bridges) {
            const x = toX(b.x);
            const z = toZ(b.y);
            const w = b.w * SCALE;
            const d = b.h * SCALE;
            if (b.kind === 'ford') {
                for (let i = 0; i < 14; i++) {
                    const px = x + (i / 13 - 0.5) * w;
                    const pz = z + Math.sin(i * 3.6) * d * 0.22;
                    forms.push({ x: px, y: terrainHeight(px, pz) + 0.1, z: pz, sx: 0.55, sy: 0.18, sz: 0.4, color: 0x9f9a7b });
                }
                continue;
            }
            const h = Math.max(terrainHeight(x - w / 2, z), terrainHeight(x + w / 2, z)) + 0.24;
            forms.push({ x, y: h, z, sx: w, sy: 0.44, sz: d, color: 0x9e8861 });
            for (const end of [-1, 1]) {
                forms.push({
                    x: x + end * (w * 0.5 + 0.72),
                    y: h - 0.06,
                    z,
                    sx: 1.65,
                    sy: 0.36,
                    sz: d * 1.04,
                    rz: -end * 0.18,
                    color: 0x8b7b63,
                });
                forms.push({
                    x: x + end * w * 0.43,
                    y: h - 0.35,
                    z,
                    sx: 0.65,
                    sy: 0.85,
                    sz: d * 1.08,
                    color: 0x777063,
                });
            }
            const boards = Math.ceil(w / 0.38);
            for (let i = 0; i < boards; i++) {
                forms.push({
                    x: x + ((i + 0.5) / boards - 0.5) * w,
                    y: h + 0.24,
                    z,
                    sx: (w / boards) * 0.94,
                    sy: 0.11,
                    sz: d * 0.96,
                    color: [0xae9270, 0x9a825e, 0xb49a78, 0xa88c69][i % 4],
                });
            }
            for (const side of [-1, 1]) {
                const pz = z + side * d * 0.49;
                forms.push({ x, y: h + 0.48, z: pz, sx: w + 0.06, sy: 0.16, sz: 0.14, color: 0xb9aa90 });
                for (let i = 0; i < 6; i++) {
                    forms.push({
                        x: x + (i / 5 - 0.5) * w,
                        y: h + 0.22,
                        z: pz,
                        sx: 0.22,
                        sy: 0.68,
                        sz: 0.22,
                        color: 0x8c8170,
                    });
                }
            }
        }
        if (forms.length) {
            const blocks = new T.InstancedMesh(
                new T.BoxGeometry(),
                new T.MeshStandardMaterial({ roughness: 0.93 }),
                forms.length,
            );
            const m = new T.Object3D();
            forms.forEach((b, i) => {
                m.position.set(b.x, b.y, b.z);
                m.rotation.set(b.rx ?? 0, 0, b.rz ?? 0);
                m.scale.set(b.sx, b.sy, b.sz);
                m.updateMatrix();
                blocks.setMatrixAt(i, m.matrix);
                blocks.setColorAt(i, new T.Color(b.color));
            });
            blocks.castShadow = blocks.receiveShadow = true;
            this.group.add(blocks);
        }
    }
}
