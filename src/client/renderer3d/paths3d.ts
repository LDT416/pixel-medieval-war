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
    const W = water ? 512 : 256;
    const H = 512;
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
            const wobble = (water ? 12 : 4.2) * Math.sin(ny * 4) + (water ? 7.5 : 2.8) * Math.cos(ny * 8 + x * 0.05);
            const grain = (rng.next() - 0.5) * (water ? 8 : 24);
            let r: number;
            let g: number;
            let b: number;
            let alpha: number;
            if (water) {
                // 高分辨率细腻水岸羽化：消除内岸水沙交界锯齿块，平滑呈献碧水->湿泥水线->暖黄沙土砾石滩->柔化草岸
                const across = Math.abs(t - 0.5) * 2.0; // 0=河心, 1=外岸肩
                const edgeNoise = 0.030 * Math.sin(ny * 4) + 0.016 * Math.cos(ny * 7 + x * 0.03);
                const bankPos = Math.max(0, Math.min(1, across + edgeNoise));
                const sandMask = Math.max(0, Math.min(1, (bankPos - 0.28) / 0.20));
                const wetLine = Math.exp(-Math.pow((bankPos - 0.37) * 16.0, 2.0));
                const deepWater = Math.max(0, Math.min(1, 1.0 - bankPos / 0.36));
                const pebble = rng.next() > 0.85 && bankPos > 0.46 ? (rng.next() > 0.5 ? 15 : -14) : 0;

                const sr = (216 + grain * 1.1 + pebble) * (1 - wetLine * 0.26);
                const sg = (186 + grain * 0.9 + pebble * 0.85) * (1 - wetLine * 0.28);
                const sb = (126 + grain * 0.65 + pebble * 0.5) * (1 - wetLine * 0.32);

                const wr = 70 - deepWater * 24 + grain * 0.35;
                const wg = 156 - deepWater * 30 + grain * 0.35;
                const wb = 166 - deepWater * 16 + grain * 0.45;

                r = wr * (1 - sandMask) + sr * sandMask;
                g = wg * (1 - sandMask) + sg * sandMask;
                b = wb * (1 - sandMask) + sb * sandMask;

                const outerFade = Math.max(0, Math.min(1, (1.0 - bankPos) / 0.24));
                alpha = Math.round(outerFade * outerFade * (3 - 2 * outerFade) * 248);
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
        for (let i = 0; i < 1600; i++) {
            const onBank = i < 720;
            const x = onBank ? (i % 2 === 0 ? rng.int(18, 112) : rng.int(W - 112, W - 18)) : rng.int(108, W - 108);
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
            fadeLen: Math.max(road.width * 3.2, bestHit.otherWidth * 2.2),
            flareScale: 1.50,
            isJunction: true,
        };
    }

    for (const br of layout.bridges) {
        if (Math.hypot(p.x - br.x, p.y - br.y) < br.w * 0.95 + 65) {
            return { fadeLen: Math.max(125, road.width * 2.4), flareScale: 1.35, isJunction: true };
        }
    }

    return { fadeLen: Math.max(160, road.width * 2.4), flareScale: 0.72, isJunction: false };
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
                const t = T.MathUtils.smoothstep(d0 / startMeta.fadeLen, 0.14, 1);
                alphaLong *= startMeta.isJunction ? Math.pow(t, 0.85) : t;
                widthMult *= T.MathUtils.lerp(startMeta.flareScale, 1, t);
                if (startMeta.isJunction) rutFade *= T.MathUtils.smoothstep(d0 / (startMeta.fadeLen * 1.35), 0.35, 1);
            }
            if (endMeta.fadeLen > 0 && d1 < endMeta.fadeLen) {
                const t = T.MathUtils.smoothstep(d1 / endMeta.fadeLen, 0.14, 1);
                alphaLong *= endMeta.isJunction ? Math.pow(t, 0.85) : t;
                widthMult *= T.MathUtils.lerp(endMeta.flareScale, 1, t);
                if (endMeta.isJunction) rutFade *= T.MathUtils.smoothstep(d1 / (endMeta.fadeLen * 1.35), 0.35, 1);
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
    const samples = smoothSpline(path.points, 28);
    // 7 列横断面轮廓：外岸羽化 -> 暖黄沙土砾石滩 -> 浅水 -> 河心深水，彻底消除绿草三角形锯齿刺穿河流问题！
    const cols = [
        { u: 0.0, lift: 0.08 },
        { u: 0.16, lift: 0.20 },
        { u: 0.30, lift: 0.32 },
        { u: 0.5, lift: 0.44 },
        { u: 0.70, lift: 0.32 },
        { u: 0.84, lift: 0.20 },
        { u: 1.0, lift: 0.08 },
    ];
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
        const widthWave = 1 + 0.14 * Math.sin(chain * 0.0085 + 1.1) + 0.07 * Math.cos(chain * 0.021 - 0.7);
        const halfW = Math.max(105, path.width * 1.48) * widthWave;
        for (const col of cols) {
            const sign = (col.u - 0.5) * 2.0;
            const x = toX(p.x - (sign * dy * halfW) / n);
            const z = toZ(p.y + (sign * dx * halfW) / n);
            positions.push(x, terrainHeight(x, z) + col.lift, z);
            uv.push(col.u, chain / 215);
        }
        if (i) {
            const prev = (i - 1) * cols.length;
            const curr = i * cols.length;
            for (let k = 0; k < cols.length - 1; k++) {
                indices.push(prev + k, prev + k + 1, curr + k, curr + k, prev + k + 1, curr + k + 1);
            }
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
                 float across = abs(vMapUv.x - 0.5) * 2.0; // 0=河心, 1=外岸边
                 float inWater = 1.0 - smoothstep(0.36, 0.52, across);

                 // 细腻有机碎像素流波波光（缩小栅格避免粗阶梯块）
                 vec2 flowCell = floor(vRiverWorld.xz * vec2(5.4, 2.4) + vec2(0.0, -uTime * 1.25));
                 float n1 = sin(flowCell.x * 1.9 + cos(flowCell.y * 1.3) * 2.1);
                 float n2 = cos(flowCell.y * 2.7 - sin(flowCell.x * 2.3) * 1.7);
                 float glint = smoothstep(0.68, 0.96, 0.5 + 0.25 * (n1 + n2)) * inWater;
                 float caustic = smoothstep(0.2, 0.85, 0.5 + 0.5 * sin(vRiverWorld.z * 0.55 - uTime * 0.9 + sin(vRiverWorld.x * 0.8) * 1.6)) * inWater;

                 vec3 waterCol = waterTex.rgb;
                 if (uEclipse > 0.01) {
                     // 日蚀天象下转为冷峻深沉暗紫青墨水色，绝不发光
                     vec3 darkWater = mix(vec3(0.065, 0.068, 0.095), vec3(0.028, 0.036, 0.052), inWater);
                     waterCol = mix(waterCol, darkWater, uEclipse * (0.45 + 0.52 * inWater));
                     waterCol += vec3(0.11, 0.16, 0.18) * glint * 0.22 * uEclipse;
                 } else {
                     waterCol = mix(waterCol, waterCol * mix(vec3(0.84, 0.96, 1.02), uSkyColor * 1.14, 0.35), inWater * 0.38);
                     waterCol = mix(waterCol, waterCol * 1.12, caustic * 0.25);
                     waterCol += uSunColor * glint * 0.18;
                 }

                 diffuseColor *= vec4(waterCol, waterTex.a);`,
            );
    };
    const mesh = new T.Mesh(g, mat);
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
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

            // 岔路口平滑泥土踩踏过渡广场：覆盖支路与主路交叉叠压的车辙断缝（04 岔口自然融汇）
            const juncCanvas = document.createElement('canvas');
            juncCanvas.width = juncCanvas.height = 64;
            const jctx = juncCanvas.getContext('2d')!;
            const jrng = new Rng(777);
            const jg = jctx.createRadialGradient(32, 32, 6, 32, 32, 31);
            jg.addColorStop(0, 'rgba(166,140,94,0.98)');
            jg.addColorStop(0.58, 'rgba(154,130,86,0.72)');
            jg.addColorStop(1, 'rgba(136,115,76,0)');
            jctx.fillStyle = jg;
            jctx.fillRect(0, 0, 64, 64);
            for (let k = 0; k < 220; k++) {
                const a = jrng.next() * Math.PI * 2;
                const d = Math.sqrt(jrng.next()) * 25;
                jctx.fillStyle = k % 2 === 0 ? 'rgba(205,180,128,0.28)' : 'rgba(96,80,52,0.24)';
                jctx.fillRect(32 + Math.cos(a) * d, 32 + Math.sin(a) * d, 2, 2);
            }
            const jTex = new T.CanvasTexture(juncCanvas);
            jTex.colorSpace = T.SRGBColorSpace;
            const juncMat = new T.MeshStandardMaterial({
                map: jTex,
                transparent: true,
                depthWrite: false,
                roughness: 0.96,
                polygonOffset: true,
                polygonOffsetFactor: -4,
            });
            const plazas: { x: number; z: number; size: number }[] = [];
            for (let i = 0; i < layout.roads.length; i++) {
                const r = layout.roads[i];
                for (const isStart of [true, false]) {
                    const meta = analyzeRoadEndpoint(r, i, isStart, layout.roads);
                    if (meta.isJunction) {
                        const pt = meta.extraPoint ?? (isStart ? r.points[0] : r.points[r.points.length - 1]);
                        plazas.push({ x: toX(pt.x), z: toZ(pt.y), size: r.width * SCALE * 3.8 });
                    }
                }
            }
            if (plazas.length) {
                const disc = new T.PlaneGeometry(1, 1);
                disc.rotateX(-Math.PI / 2);
                const plazaMesh = new T.InstancedMesh(disc, juncMat, plazas.length);
                const po = new T.Object3D();
                plazas.forEach((p, idx) => {
                    po.position.set(p.x, terrainHeight(p.x, p.z) + 0.072, p.z);
                    po.scale.set(p.size, 1, p.size);
                    po.updateMatrix();
                    plazaMesh.setMatrixAt(idx, po.matrix);
                });
                plazaMesh.receiveShadow = true;
                plazaMesh.renderOrder = 3;
                this.group.add(plazaMesh);
            }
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
            const h = Math.max(terrainHeight(x - w / 2, z), terrainHeight(x + w / 2, z)) + 0.42;
            const bw = Math.max(w, (layout.river.width * 1.48) * SCALE);
            forms.push({ x, y: h, z, sx: bw, sy: 0.44, sz: d, color: 0xb69564 });
            for (const end of [-1, 1]) {
                forms.push({
                    x: x + end * (bw * 0.5 + 0.72),
                    y: h - 0.06,
                    z,
                    sx: 1.75,
                    sy: 0.34,
                    sz: d * 1.06,
                    rz: -end * 0.18,
                    color: 0xa6895a,
                });
                forms.push({
                    x: x + end * bw * 0.43,
                    y: h - 0.35,
                    z,
                    sx: 0.65,
                    sy: 0.85,
                    sz: d * 1.08,
                    color: 0x8f7c62,
                });
            }
            const boards = Math.ceil(bw / 0.38);
            for (let i = 0; i < boards; i++) {
                forms.push({
                    x: x + ((i + 0.5) / boards - 0.5) * bw,
                    y: h + 0.28,
                    z,
                    sx: (bw / boards) * 0.94,
                    sy: 0.12,
                    sz: d * 0.96,
                    color: [0xc2a274, 0xad8d5e, 0xcab082, 0xb89668][i % 4],
                });
            }
            for (const side of [-1, 1]) {
                const pz = z + side * d * 0.49;
                forms.push({ x, y: h + 0.52, z: pz, sx: bw + 0.06, sy: 0.16, sz: 0.14, color: 0xc2ab84 });
                for (let i = 0; i < 6; i++) {
                    forms.push({
                        x: x + (i / 5 - 0.5) * bw,
                        y: h + 0.25,
                        z: pz,
                        sx: 0.22,
                        sy: 0.68,
                        sz: 0.22,
                        color: 0x998463,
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
            blocks.renderOrder = 4;
            this.group.add(blocks);
        }
    }
}
