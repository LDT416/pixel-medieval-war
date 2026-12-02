import type { LoadingProgress } from '../ui/loadingProgress';
import * as T from 'three';
import { Paths3d } from './paths3d';
import { Scenery } from './scenery3d';
import { Rng } from '../../sim/rng';
import { WIDTH, HEIGHT, layout, ridge, inRect, riverAt, onRoad } from '../../sim/maps';
import { getAtmosphereState } from './lightingPresets';

/** 模拟像素 → 场景单位（0.05）。场地中心为原点。 */
export const SCALE = 0.05;
export const toX = (x: number) => (x - WIDTH / 2) * SCALE;
export const toZ = (y: number) => (y - HEIGHT / 2) * SCALE;
export const fromX = (x: number) => x / SCALE + WIDTH / 2;
export const fromZ = (z: number) => z / SCALE + HEIGHT / 2;
export let HALF_W = (WIDTH / 2) * SCALE;
export let HALF_H = (HEIGHT / 2) * SCALE;

const RIDGE = 4.5;

export interface CameraViewBounds {
    x: number;
    z: number;
    distance: number;
    aspect: number;
}

const cameraView: CameraViewBounds = { x: 0, z: 0, distance: 158, aspect: 16 / 9 };

export function getCameraView(): Readonly<CameraViewBounds> {
    return cameraView;
}

export function terrainHeight(x: number, z: number): number {
    const sx = fromX(x);
    const sy = fromZ(z);
    // 强化坡面起伏（保持平缓斜率）：让清晨低角度斜阳拉出鲜明向阳暖金与背阴冷青层次
    const macro =
        2.45 * Math.sin(x * 0.0145 + z * 0.011 + 0.4) +
        1.55 * Math.cos(z * 0.021 - x * 0.0135);
    const micro =
        0.88 * Math.sin(x * 0.048 + z * 0.033) +
        0.50 * Math.cos(z * 0.081 - x * 0.018) +
        0.24 * Math.sin(x * 0.105 + z * 0.072);

    let valley = 1;
    let bed = 0;
    if (layout.river.points.length >= 2) {
        const rd = Math.abs(sx - riverAt(sy));
        if (rd < 360) {
            const t = rd / 360;
            const s = t * t * (3 - 2 * t);
            valley = 0.25 + 0.75 * s;
            bed = (1 - s) * -1.15;
        }
    }
    return (macro + micro) * valley + bed + RIDGE * ridge(sx, sy);
}

export function normalAt(x: number, z: number, out: T.Vector3) {
    return out
        .set(
            terrainHeight(x - 0.3, z) - terrainHeight(x + 0.3, z),
            0.6,
            terrainHeight(x, z - 0.3) - terrainHeight(x, z + 0.3),
        )
        .normalize();
}

function meadowTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1024;
    const c = canvas.getContext('2d')!;
    const rng = new Rng(1799);
    const img = c.createImageData(1024, 1024);

    function noiseGrid(n: number) {
        const grid = Float32Array.from({ length: n * n }, () => rng.next());
        return (u: number, v: number) => {
            const x = u * n;
            const y = v * n;
            const i = Math.floor(x);
            const j = Math.floor(y);
            let a = x - i;
            let b = y - j;
            a = a * a * (3 - 2 * a);
            b = b * b * (3 - 2 * b);
            const at = (dx: number, dy: number) => grid[((j + dy) % n) * n + ((i + dx) % n)];
            return (at(0, 0) * (1 - a) + at(1, 0) * a) * (1 - b) + (at(0, 1) * (1 - a) + at(1, 1) * a) * b;
        };
    }

    const field = noiseGrid(4);
    const clover = noiseGrid(16);
    const grain = noiseGrid(64);

    for (let y = 0; y < 1024; y++) {
        for (let x = 0; x < 1024; x++) {
            const u = x / 1024;
            const v = y / 1024;
            const s = field(u, v) * 0.48 + clover(u, v) * 0.34 + grain(u, v) * 0.18;
            const furrow = Math.pow(0.5 + 0.5 * Math.sin(2 * Math.PI * (u * 5 + v * 7 + 0.2 * Math.sin(v * 6.283))), 8) * clover(u, v);
            const ochre = Math.max(0, s - 0.5) * 110;
            const j = (y * 1024 + x) * 4;
            const n = (rng.next() - 0.5) * 10;
            // 明快清澈的欧陆清晨草甸基色，彻底告别灰闷污浊底色
            img.data[j] = 48 + s * 62 + ochre * 1.24 + furrow * 18 + n;
            img.data[j + 1] = 86 + s * 64 + ochre * 0.38 + furrow * 10 + n;
            img.data[j + 2] = 40 + s * 34 + furrow * 4 + n;
            img.data[j + 3] = 255;
        }
    }
    c.putImageData(img, 0, 0);

    const colors = ['#c4b96e', '#92a55e', '#d1b56a', '#536c3e', '#76894d', '#dfd191'];
    for (let i = 0; i < 52000; i++) {
        const x = rng.int(0, 1023);
        const y = rng.int(0, 1023);
        c.globalAlpha = 0.14 + rng.next() * 0.32;
        c.fillStyle = colors[rng.int(0, 5)];
        const w = rng.int(1, 5);
        c.fillRect(x, y, w, 1);
        if (w > 2) c.fillRect(x + w - 1, y - 1, 2, 1);
    }

    for (let patch = 0; patch < 240; patch++) {
        const cx = rng.int(0, 1023);
        const cy = rng.int(0, 1023);
        const isClover = rng.next() < 0.48;
        const pigment = isClover ? '#7ea05e' : '#c0ac6c';
        for (let j = 0; j < 56; j++) {
            const angle = rng.next() * Math.PI * 2;
            const r = Math.sqrt(rng.next());
            const x = Math.round(1024 + cx + Math.cos(angle) * r * 24) % 1024;
            const y = Math.round(1024 + cy + Math.sin(angle) * r * 10) % 1024;
            c.globalAlpha = 0.2 + rng.next() * 0.26;
            c.fillStyle = pigment;
            c.fillRect(x, y, isClover ? 3 : 1, 2);
            c.fillRect((x + 2) % 1024, (y + 1023) % 1024, 2, 1);
            if (!isClover && j % 5 === 0) {
                c.fillStyle = '#e6d8a2';
                c.fillRect((x + 3) % 1024, (y + 1022) % 1024, 2, 1);
            }
        }
    }

    const texture = new T.CanvasTexture(canvas);
    texture.colorSpace = T.SRGBColorSpace;
    texture.wrapS = texture.wrapT = T.RepeatWrapping;
    texture.repeat.set(8.6, 8.6);
    texture.magFilter = T.NearestFilter;
    texture.anisotropy = 4;
    return texture;
}

export function createTerrain(scene: T.Scene) {
    const tex = meadowTexture();
    const chunk = 2000 * SCALE;
    const chunks = new Map<string, { mesh: T.Mesh<T.PlaneGeometry, T.MeshStandardMaterial>; detail: number }>();
    const mat = new T.MeshStandardMaterial({
        map: tex,
        vertexColors: true,
        roughness: 0.9,
        bumpMap: tex,
        bumpScale: 0.12,
        roughnessMap: tex,
    });

    const wetness = { value: 0 };
    const seedPhase = { value: 0 };
    const time = { value: 0 };
    const sunDirUniform = { value: new T.Vector3(-0.87, 0.26, 0.42) };
    const eldritchUniform = { value: 0 };

    mat.onBeforeCompile = s => {
        s.uniforms.uWetness = wetness;
        s.uniforms.uSeed = seedPhase;
        s.uniforms.uTime = time;
        s.uniforms.uSunDir = sunDirUniform;
        s.uniforms.uEldritch = eldritchUniform;
        s.vertexShader =
            'varying vec3 vTerrainWorld, vTerrainNormal;\n' +
            s.vertexShader.replace(
                '#include <worldpos_vertex>',
                `#include <worldpos_vertex>
                 vTerrainWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
                 vTerrainNormal = normal;`,
            );
        s.fragmentShader =
            'varying vec3 vTerrainWorld, vTerrainNormal;\nuniform float uWetness, uSeed, uTime, uEldritch;\nuniform vec3 uSunDir;\n' +
            `float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
             float smoothNoise(vec2 p){
                 vec2 i = floor(p); vec2 f = fract(p);
                 f = f * f * (3.0 - 2.0 * f);
                 float a = hash21(i);
                 float b = hash21(i + vec2(1.0, 0.0));
                 float c = hash21(i + vec2(0.0, 1.0));
                 float d = hash21(i + vec2(1.0, 1.0));
                 return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
             }\n` +
            s.fragmentShader
                .replace(
                    '#include <map_fragment>',
                    `vec4 primaryGrass = texture2D(map, vMapUv);
                     vec2 crossField = mat2(0.73, 0.48, -0.48, 0.73) * vMapUv * 1.45 + vec2(0.37, 0.65);
                     vec4 brush = texture2D(map, crossField);
                     vec4 microDetail = texture2D(map, vMapUv * 3.1 + vec2(0.17, 0.43));
                     vec3 baseCol = mix(primaryGrass.rgb, brush.rgb, 0.36);
                     baseCol *= mix(0.88, 1.12, microDetail.g);

                     // 世界空间欧陆田野渐变（使用平滑连续噪声与柔和条带过渡，杜绝方形拼接硬边）
                     vec2 rotP = mat2(0.92, -0.39, 0.39, 0.92) * vTerrainWorld.xz * 0.032 + vec2(uSeed * 0.31, uSeed * 0.17);
                     vec2 warp = vec2(smoothNoise(rotP * 0.85), smoothNoise(rotP * 0.85 + 7.3)) * 0.65;
                     float fieldBlend = smoothNoise(rotP + warp);
                     float fieldBlend2 = smoothNoise(rotP * 2.1 - warp * 0.5 + 13.7);
                     float furrowAxis = mix(rotP.x, rotP.y, step(0.5, fieldBlend2));
                     float furrows = 0.5 + 0.5 * sin(furrowAxis * 26.0 + smoothNoise(rotP * 4.0) * 2.2);

                     // 世界空间高频像素风草簇/碎石/麦茬微颗粒肌理，强力消除近景和全景草地平滑发糊
                     float pxGrain = hash21(floor(vTerrainWorld.xz * 2.4));
                     float pxMicro = hash21(floor(vTerrainWorld.xz * 6.0));
                     float midClump = smoothNoise(vTerrainWorld.xz * 0.65);
                     baseCol *= mix(0.83, 1.20, pxGrain * 0.45 + pxMicro * 0.25 + midClump * 0.30);

                     // 依据连续生态权重平滑混合麦田金黄 / 翠绿三叶草 / 暖褐耕地
                     vec3 wheatTint = vec3(1.26, 1.13, 0.68) * (0.87 + 0.24 * furrows);
                     vec3 cloverTint = vec3(0.86, 1.09, 0.74) * (0.92 + 0.13 * furrows);
                     vec3 fallowTint = vec3(1.04, 0.92, 0.68) * (0.86 + 0.24 * furrows);
                     float wWheat = smoothstep(0.50, 0.76, fieldBlend);
                     float wClover = 1.0 - smoothstep(0.24, 0.48, fieldBlend);
                     vec3 patchTint = mix(fallowTint, wheatTint, wWheat);
                     patchTint = mix(patchTint, cloverTint, wClover);

                     // 温和清雅的田埂草色过渡
                     float balkBand = exp(-pow((fieldBlend - 0.50) * 12.0, 2.0)) * 0.22;

                     float crestMask = clamp((vTerrainWorld.y - 2.2) * 0.28, 0.0, 1.0);
                     baseCol *= mix(patchTint, vec3(1.08, 1.03, 0.90), crestMask * 0.72);
                     baseCol = mix(baseCol, baseCol * vec3(0.82, 0.90, 0.66), balkBand * (1.0 - crestMask));

                     // 清晨斜阳坡面立体对比强化：向阳坡暖金提亮，背阴坡清凉冷青压深
                     float sunSlope = dot(normalize(vTerrainNormal), normalize(uSunDir));
                     vec3 slopeTone = mix(vec3(0.84, 0.90, 0.98), vec3(1.16, 1.09, 0.95), smoothstep(-0.16, 0.42, sunSlope));
                     baseCol *= slopeTone;
                     baseCol *= mix(1.0, 0.82, uWetness * 0.65);

                     diffuseColor.rgb *= baseCol;
                     diffuseColor.a *= primaryGrass.a;`,
                )
                .replace(
                    '#include <opaque_fragment>',
                    `if (uEldritch > 0.01) {
                         // 克苏鲁试验天象（Linear 光照空间）：稀疏透底、缓慢飘移的冷峻暗青灰瘴雾卷流
                         vec2 drift1 = vTerrainWorld.xz * 0.024 + vec2(uTime * 0.042, uTime * 0.021);
                         vec2 drift2 = vTerrainWorld.xz * 0.062 - vec2(uTime * 0.032, -uTime * 0.040);
                         float billow = smoothNoise(drift1);
                         float shred = smoothNoise(drift2 + billow * 0.85);
                         float wisp = smoothstep(0.38, 0.85, billow * 0.62 + shred * 0.38) * smoothstep(0.30, 0.78, shred);
                         float hollowWeight = 0.20 + 0.78 * smoothstep(2.4, -2.0, vTerrainWorld.y);
                         float mistAlpha = clamp(wisp * hollowWeight * 0.40, 0.0, 0.40) * uEldritch;
                         vec3 miasmaColor = vec3(0.022, 0.036, 0.040);
                         outgoingLight = mix(outgoingLight, miasmaColor, mistAlpha);
                     }
                     #include <opaque_fragment>`,
                )
                .replace(
                    '#include <roughnessmap_fragment>',
                    `#include <roughnessmap_fragment>
                     roughnessFactor = mix(0.74 + 0.23 * roughnessFactor, 0.34 + 0.28 * roughnessFactor, uWetness * 0.72);`,
                );
    };

    const rng = new Rng(29);
    const tuft = new T.BufferGeometry();
    const blades: number[] = [];
    for (let j = 0; j < 5; j++) {
        const x = rng.next() * 0.34 - 0.17;
        const z = rng.next() * 0.28 - 0.14;
        const h = 0.13 + rng.next() * 0.22;
        blades.push(x - 0.035, 0, z, x + 0.035, 0, z, x + 0.08, h, z - 0.06);
    }
    tuft.setAttribute('position', new T.Float32BufferAttribute(blades, 3));
    tuft.computeVertexNormals();

    const tuftMat = new T.MeshLambertMaterial({ side: T.DoubleSide, color: 0xffffff });
    tuftMat.onBeforeCompile = s => {
        s.uniforms.uWind = time;
        s.vertexShader =
            'uniform float uWind;\n' +
            s.vertexShader.replace(
                '#include <begin_vertex>',
                '#include <begin_vertex>\n transformed.x+=position.y*.31*sin(uWind*1.7+instanceMatrix[3].x*.34+instanceMatrix[3].z*.4);',
            );
    };

    const mobile =
        matchMedia('(pointer:coarse)').matches ||
        (navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) <= 600);
    const tufts = new T.InstancedMesh(tuft, tuftMat, mobile ? 3250 : 6500);
    const o = new T.Object3D();
    const col = new T.Color();
    const spots = Array.from({ length: tufts.count }, () => [
        rng.next() - 0.5,
        rng.next() - 0.5,
        rng.next() * 6.28,
        0.6 + rng.next() * 1.05,
    ]);
    for (let i = 0; i < tufts.count; i++) {
        tufts.setColorAt(i, col.setHex([0x667841, 0x7a8347, 0x576b3b, 0x89844c][i % 4]));
    }
    tufts.receiveShadow = true;
    tufts.castShadow = true;
    scene.add(tufts);

    const scenery = new Scenery(scene, time);
    const paths = new Paths3d(scene, time);
    let lastView = '';
    let grassX = Infinity;
    let grassZ = Infinity;

    function tile(ix: number, iz: number, detail: number) {
        const left = ix * chunk - HALF_W;
        const back = iz * chunk - HALF_H;
        const g = new T.PlaneGeometry(chunk, chunk, detail, detail);
        g.rotateX(-Math.PI / 2);
        const pos = g.attributes.position;
        const uv = g.attributes.uv;
        const nrm = g.attributes.normal;
        const nVec = new T.Vector3();
        const colors = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
            const x = left + chunk / 2 + pos.getX(i);
            const z = back + chunk / 2 + pos.getZ(i);
            const sx = fromX(x);
            const sy = fromZ(z);
            const h = terrainHeight(x, z);
            pos.setY(i, h);
            uv.setXY(i, x / chunk, z / chunk);
            normalAt(x, z, nVec);
            nrm.setXYZ(i, nVec.x, nVec.y, nVec.z);
            const dry = 0.5 + 0.5 * Math.sin(x * 0.067 + z * 0.094 + 1.8 * Math.sin(z * 0.063));
            const crest = ridge(sx, sy);
            const hillShade = T.MathUtils.clamp((h + 2.8) / 8.0, 0.80, 1.18);
            const yard = layout.farms.some(f => inRect(f, sx, sy, 68)) ? 1 : 0;
            colors.set(
                [
                    (0.84 + dry * 0.22 + crest * 0.11 + yard * 0.14) * hillShade,
                    (0.92 + dry * 0.08 - crest * 0.03 - yard * 0.06) * hillShade,
                    (0.79 + dry * 0.14 + crest * 0.07 - yard * 0.09) * hillShade,
                ],
                i * 3,
            );
        }
        g.setAttribute('color', new T.BufferAttribute(colors, 3));
        nrm.needsUpdate = true;
        const mesh = new T.Mesh(g, mat);
        mesh.position.set(left + chunk / 2, 0, back + chunk / 2);
        mesh.receiveShadow = true;
        scene.add(mesh);
        return mesh;
    }

    function updateView(x: number, z: number, distance: number, aspect: number) {
        cameraView.x = x;
        cameraView.z = z;
        cameraView.distance = distance;
        cameraView.aspect = aspect;

        const atmo = getAtmosphereState();
        wetness.value = atmo.rainWetness;
        seedPhase.value = layout.seed;
        sunDirUniform.value.copy(atmo.sunDirection);
        eldritchUniform.value = atmo.mode === 'eldritch_eclipse' ? 1.0 : 0.0;
        paths.updateAtmosphere();

        const ix = Math.floor((x + HALF_W) / chunk);
        const iz = Math.floor((z + HALF_H) / chunk);
        const rx = Math.max(1, Math.ceil((distance * 0.55 * aspect) / chunk) + 1);
        const rz = Math.max(1, Math.ceil((distance * 0.68) / chunk) + 1);
        const near = distance < 360;
        const key = [ix, iz, rx, rz, near].join('/');
        if (key !== lastView) {
            lastView = key;
            const wanted = new Set<string>();
            for (let j = Math.max(-2, iz - rz); j <= Math.min(Math.ceil((2 * HALF_H) / chunk) + 1, iz + rz); j++) {
                for (let i = Math.max(-2, ix - rx); i <= Math.min(Math.ceil((2 * HALF_W) / chunk) + 1, ix + rx); i++) {
                    const name = i + ',' + j;
                    const detail = near && Math.abs(i - ix) <= 1 && Math.abs(j - iz) <= 1 ? 56 : 16;
                    wanted.add(name);
                    const old = chunks.get(name);
                    if (old?.detail === detail) continue;
                    if (old) {
                        scene.remove(old.mesh);
                        old.mesh.geometry.dispose();
                    }
                    chunks.set(name, { mesh: tile(i, j, detail), detail });
                }
            }
            for (const [name, t] of chunks) {
                if (!wanted.has(name)) {
                    scene.remove(t.mesh);
                    t.mesh.geometry.dispose();
                    chunks.delete(name);
                }
            }
        }

        tufts.visible = distance < 390;
        if (!tufts.visible) return;
        const gx = Math.round(x / 16) * 16;
        const gz = Math.round(z / 16) * 16;
        if (gx === grassX && gz === grassZ) return;
        grassX = gx;
        grassZ = gz;

        const span = 160;
        for (let i = 0; i < spots.length; i++) {
            const [ox, oz, r, s] = spots[i];
            const px = ox * span + Math.round((gx - ox * span) / span) * span;
            const pz = oz * span + Math.round((gz - oz * span) / span) * span;
            const sx = fromX(px);
            const sy = fromZ(pz);
            const bare =
                sx < 0 ||
                sx > WIDTH ||
                sy < 0 ||
                sy > HEIGHT ||
                Math.abs(sx - riverAt(sy)) < layout.river.width * 0.58 ||
                onRoad(sx, sy);
            o.position.set(px, terrainHeight(px, pz), pz);
            o.rotation.y = r;
            o.scale.setScalar(bare ? 0 : s);
            o.updateMatrix();
            tufts.setMatrixAt(i, o.matrix);
        }
        tufts.instanceMatrix.needsUpdate = true;
        tufts.computeBoundingSphere();
    }

    function rebuild() {
        HALF_W = (WIDTH * SCALE) / 2;
        HALF_H = (HEIGHT * SCALE) / 2;
        for (const t of chunks.values()) {
            scene.remove(t.mesh);
            t.mesh.geometry.dispose();
        }
        chunks.clear();
        lastView = '';
        grassX = grassZ = Infinity;
        updateView(0, 0, 158, 1.7);
        paths.rebuild();
        scenery.rebuild();
    }

    rebuild();
    return {
        wind: time,
        updateView,
        rebuild,
        load: async (onProgress?: LoadingProgress) => {
            await scenery.load(onProgress);
            scenery.rebuild();
            onProgress?.(1, '地形与植被已就绪');
        },
    };
}
