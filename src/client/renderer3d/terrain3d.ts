import type { LoadingProgress } from '../ui/loadingProgress';
import * as T from 'three';
import { Paths3d } from './paths3d';
import { Scenery, type TreeKit } from './scenery3d';
import { Rng } from '../../sim/rng';
import {
    WIDTH,
    HEIGHT,
    layout,
    ridge,
    inRect,
    onRoad,
    elevationAt,
    zoneAt,
    riverDistAt,
    pointInPoly,
    distToPolyEdge,
    type BiomeId,
    type Layout,
} from '../../sim/maps';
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

const BIOME_INDEX: Record<BiomeId, number> = {
    meadow: 0,
    highland: 1,
    winter: 2,
    coastal: 3,
    marsh: 4,
    autumn: 5,
    scorched: 6,
};

const TUFT_PALETTES: Record<BiomeId, readonly [number, number, number, number]> = {
    meadow: [0x667841, 0x7a8347, 0x576b3b, 0x89844c],
    highland: [0x5e743c, 0x748146, 0x4f6436, 0x86834b],
    winter: [0xc4d2de, 0xb0c1cf, 0x9aaab6, 0xd4e0ea],
    coastal: [0x9f9057, 0x868149, 0xb6a368, 0x707744],
    marsh: [0x455835, 0x3b4d2e, 0x52633c, 0x4a5534],
    autumn: [0xa98245, 0x966b38, 0xbc9654, 0x7e6d3b],
    scorched: [0x4c463e, 0x3d3832, 0x5b5143, 0x45413b],
};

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
        const rd = riverDistAt(sx, sy);
        if (rd < 360) {
            const t = rd / 360;
            const s = t * t * (3 - 2 * t);
            valley = 0.25 + 0.75 * s;
            bed = (1 - s) * -1.15;
        }
    }

    const zoneElev = layout.zones.length ? elevationAt(sx, sy) : 0;
    let waveScale = 1;
    if (layout.zones.length) {
        const FLAT_RAMP = 340;
        for (let i = 0; i < layout.zones.length; i++) {
            const zn = layout.zones[i];
            if (zn.kind !== 'sea' && zn.kind !== 'ice_lake') continue;
            const b = zn.bbox;
            if (
                b &&
                (sx < b.minX - FLAT_RAMP ||
                    sx > b.maxX + FLAT_RAMP ||
                    sy < b.minY - FLAT_RAMP ||
                    sy > b.maxY + FLAT_RAMP)
            ) {
                continue;
            }
            if (pointInPoly(sx, sy, zn.points, b)) {
                waveScale = 0.05;
                break;
            }
            const d = distToPolyEdge(sx, sy, zn.points);
            if (d < FLAT_RAMP) {
                const t = d / FLAT_RAMP;
                const s = t * t * (3 - 2 * t);
                waveScale = Math.min(waveScale, 0.05 + 0.95 * s);
            }
        }
    }

    return (macro + micro) * valley * waveScale + bed + zoneElev + RIDGE * ridge(sx, sy);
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

    // Route B painted base-map cache + 1x1 neutral fallback so uBaseMap is always bound
    const baseMapCache = new Map<string, T.Texture>();
    const baseMapPending = new Set<string>();
    const baseLoader = new T.TextureLoader();
    const fallbackBaseTex = new T.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, T.RGBAFormat);
    fallbackBaseTex.colorSpace = T.SRGBColorSpace;
    fallbackBaseTex.needsUpdate = true;
    let activeBaseUrl = '';

    // 4 Codex-painted seamless 512x512 16-bit HD-2D pixel-art ground textures (NearestFilter mag for crisp pixel cohesion with HD-76 soldiers!)
    const pxMeadowUniform = { value: tex as T.Texture };
    const pxWheatUniform = { value: tex as T.Texture };
    const pxRockUniform = { value: tex as T.Texture };
    const pxSnowUniform = { value: tex as T.Texture };
    const hasPxGroundUniform = { value: 0 };

    const loadPixelGround = (url: string, target: { value: T.Texture }, onLoaded: () => void) => {
        baseLoader.load(
            url,
            loaded => {
                loaded.colorSpace = T.SRGBColorSpace;
                loaded.wrapS = loaded.wrapT = T.RepeatWrapping;
                loaded.magFilter = T.NearestFilter;
                loaded.minFilter = T.NearestMipmapLinearFilter;
                loaded.anisotropy = 16;
                loaded.needsUpdate = true;
                target.value = loaded;
                onLoaded();
            },
            undefined,
            () => {
                // Keep procedural fallback cleanly if asset is unavailable
            },
        );
    };
    let pxLoadedCount = 0;
    const bumpPx = () => {
        pxLoadedCount++;
        if (pxLoadedCount >= 4) hasPxGroundUniform.value = 1.0;
    };
    loadPixelGround('./art/ground/px_ground_meadow.webp', pxMeadowUniform, bumpPx);
    loadPixelGround('./art/ground/px_ground_wheat_soil.webp', pxWheatUniform, bumpPx);
    loadPixelGround('./art/ground/px_ground_rock_coastal.webp', pxRockUniform, bumpPx);
    loadPixelGround('./art/ground/px_ground_snow_mud.webp', pxSnowUniform, bumpPx);

    const mat = new T.MeshStandardMaterial({
        map: tex,
        vertexColors: true,
        roughness: 0.9,
        bumpMap: tex,
        bumpScale: 0.14,
        roughnessMap: tex,
    });

    const wetness = { value: 0 };
    const seedPhase = { value: 0 };
    const time = { value: 0 };
    const sunDirUniform = { value: new T.Vector3(-0.87, 0.26, 0.42) };
    const eldritchUniform = { value: 0 };
    const eclipseUniform = { value: 0 };
    const baseMapUniform = { value: fallbackBaseTex as T.Texture };
    const baseBlendUniform = { value: 0 };
    const mapSizeUniform = { value: new T.Vector2(WIDTH * SCALE, HEIGHT * SCALE) };
    const biomeUniform = { value: 0 };

    mat.customProgramCacheKey = () => 'terrain-ab-hd2d-pixel-v3';
    mat.onBeforeCompile = s => {
        s.uniforms.uWetness = wetness;
        s.uniforms.uSeed = seedPhase;
        s.uniforms.uTime = time;
        s.uniforms.uSunDir = sunDirUniform;
        s.uniforms.uEldritch = eldritchUniform;
        s.uniforms.uEclipse = eclipseUniform;
        s.uniforms.uBaseMap = baseMapUniform;
        s.uniforms.uBaseBlend = baseBlendUniform;
        s.uniforms.uMapSize = mapSizeUniform;
        s.uniforms.uBiome = biomeUniform;
        s.uniforms.uPxMeadow = pxMeadowUniform;
        s.uniforms.uPxWheat = pxWheatUniform;
        s.uniforms.uPxRock = pxRockUniform;
        s.uniforms.uPxSnow = pxSnowUniform;
        s.uniforms.uHasPxGround = hasPxGroundUniform;
        s.vertexShader =
            'varying vec3 vTerrainWorld, vTerrainNormal;\n' +
            s.vertexShader.replace(
                '#include <worldpos_vertex>',
                `#include <worldpos_vertex>
                 vTerrainWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
                 vTerrainNormal = normal;`,
            );
        s.fragmentShader =
            'varying vec3 vTerrainWorld, vTerrainNormal;\n' +
            'uniform float uWetness, uSeed, uTime, uEldritch, uEclipse, uBaseBlend, uBiome, uHasPxGround;\n' +
            'uniform vec3 uSunDir;\n' +
            'uniform vec2 uMapSize;\n' +
            'uniform sampler2D uBaseMap, uPxMeadow, uPxWheat, uPxRock, uPxSnow;\n' +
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
                     vec3 grassSample = mix(primaryGrass.rgb, brush.rgb, 0.36);
                     grassSample *= mix(0.88, 1.12, microDetail.g);
                     float texLum = dot(grassSample, vec3(0.299, 0.587, 0.114));
                     float texDetail = mix(0.80, 1.22, clamp(texLum * 2.25, 0.0, 1.0));

                     // 世界空间欧陆田野渐变（平滑连续噪声，杜绝方形拼接硬边）
                     vec2 rotP = mat2(0.92, -0.39, 0.39, 0.92) * vTerrainWorld.xz * 0.032 + vec2(uSeed * 0.31, uSeed * 0.17);
                     vec2 warp = vec2(smoothNoise(rotP * 0.85), smoothNoise(rotP * 0.85 + 7.3)) * 0.65;
                     float fieldBlend = smoothNoise(rotP + warp);
                     float fieldBlend2 = smoothNoise(rotP * 2.1 - warp * 0.5 + 13.7);
                     float furrowAxis = mix(rotP.x, rotP.y, step(0.5, fieldBlend2));
                     float furrows = 0.5 + 0.5 * sin(furrowAxis * 26.0 + smoothNoise(rotP * 4.0) * 2.2);

                     // HD-2D 16-bit 像素地砖世界空间采样（~15.1 单位/512px，与 HD-76 像素士兵同像素颗粒密度！）
                     vec2 pxUv = vTerrainWorld.xz * 0.066;
                     vec3 pxMeadowA = texture2D(uPxMeadow, pxUv).rgb;
                     vec3 pxMeadowB = texture2D(uPxMeadow, pxUv * 0.82 + vec2(0.37, 0.61)).rgb;
                     float macroPatch = smoothNoise(vTerrainWorld.xz * 0.042 + vec2(uSeed * 0.5, 3.1));
                     vec3 pxMeadow = mix(pxMeadowA, pxMeadowB, smoothstep(0.35, 0.72, macroPatch) * 0.35);

                     // 麦田反条纹防重排：3 向交错有机采样 + 温和暖金麦浪色调，彻底消除竖直条纹重复感
                     vec2 wheatRot1 = mat2(0.76, -0.65, 0.65, 0.76) * (pxUv * 0.94) + vec2(0.29, 0.47);
                     vec2 wheatRot2 = mat2(-0.52, -0.85, 0.85, -0.52) * (pxUv * 0.84) + vec2(0.61, 0.19);
                     vec3 pxW0 = texture2D(uPxWheat, pxUv * 0.88).rgb;
                     vec3 pxW1 = texture2D(uPxWheat, wheatRot1).rgb;
                     vec3 pxW2 = texture2D(uPxWheat, wheatRot2).rgb;
                     vec3 pxWheatMix = mix(mix(pxW0, pxW1, 0.48), pxW2, smoothstep(0.25, 0.78, fieldBlend2) * 0.46);
                     float wheatLum = dot(pxWheatMix, vec3(0.299, 0.587, 0.114));
                     vec3 pxWheat = mix(vec3(wheatLum) * vec3(1.16, 0.99, 0.62), pxWheatMix, 0.58) * mix(0.90, 1.12, macroPatch);

                     vec3 pxRock = texture2D(uPxRock, pxUv * 0.94).rgb;
                     vec3 pxSnow = texture2D(uPxSnow, pxUv * 0.86).rgb;

                     // 世界空间高频像素风草簇/碎石/麦茬微颗粒肌理
                     float pxGrain = hash21(floor(vTerrainWorld.xz * 2.4));
                     float pxMicro = hash21(floor(vTerrainWorld.xz * 6.0));
                     float midClump = smoothNoise(vTerrainWorld.xz * 0.65);
                     float grainMix = pxGrain * 0.45 + pxMicro * 0.25 + midClump * 0.30;
                     float terrainMicroGrain = mix(0.93, 1.07, grainMix);

                     float crestMask = clamp((vTerrainWorld.y - 2.2) * 0.28, 0.0, 1.0);
                     float steepMask = smoothstep(0.08, 0.32, 1.0 - abs(vTerrainNormal.y));
                     float sunSlope = dot(normalize(vTerrainNormal), normalize(uSunDir));
                     vec3 terrainSlopeTone = mix(vec3(0.84, 0.90, 0.98), vec3(1.16, 1.09, 0.95), smoothstep(-0.16, 0.42, sunSlope));
                     float terrainWetDarken = mix(1.0, 0.82, uWetness * 0.65);

                     vec3 hdPixelCol = pxMeadow;
                     if (uBiome < 1.5) {
                         float wField = smoothstep(0.46, 0.72, fieldBlend);
                         hdPixelCol = mix(pxMeadow * 1.12, pxWheat * 1.14, wField);
                         hdPixelCol = mix(hdPixelCol, pxRock * 1.16, clamp(steepMask * 0.65 + crestMask * (uBiome > 0.5 ? 0.38 : 0.20), 0.0, 0.72));
                     } else if (uBiome < 2.5) {
                         hdPixelCol = mix(pxSnow * 1.08, pxRock * 1.05, clamp(steepMask * 0.75 + crestMask * 0.22, 0.0, 0.75));
                     } else if (uBiome < 3.5) {
                         float wOlive = 1.0 - smoothstep(0.24, 0.50, fieldBlend);
                         hdPixelCol = mix(pxRock * 1.14, pxMeadow * vec3(1.02, 0.96, 0.76), wOlive * 0.48);
                     } else if (uBiome < 4.5) {
                         float wMud = smoothstep(0.42, 0.74, fieldBlend);
                         hdPixelCol = mix(pxMeadow * vec3(0.76, 0.82, 0.72), pxWheat * vec3(0.62, 0.58, 0.48), wMud);
                     } else if (uBiome < 5.5) {
                         float wRusset = smoothstep(0.38, 0.72, fieldBlend);
                         hdPixelCol = mix(pxWheat * vec3(1.16, 0.98, 0.74), pxMeadow * vec3(1.22, 0.94, 0.68), wRusset * 0.55);
                     } else {
                         hdPixelCol = mix(pxRock * vec3(0.64, 0.60, 0.56), pxSnow * vec3(0.56, 0.52, 0.50), smoothstep(0.35, 0.75, fieldBlend) * 0.55);
                     }
                     float hdPxLum = dot(hdPixelCol, vec3(0.299, 0.587, 0.114));
                     float hdPxRelief = clamp((dFdx(hdPxLum) - dFdy(hdPxLum)) * 1.8, -0.14, 0.14);

                     vec3 baseCol;
                     if (uHasPxGround > 0.5) {
                         baseCol = hdPixelCol * (1.0 + hdPxRelief) * mix(0.92, 1.08, midClump);
                     } else if (uBiome < 1.5) {
                         // 0: meadow / 1: highland
                         baseCol = grassSample * mix(0.83, 1.20, grainMix);
                         vec3 wheatTint = vec3(1.26, 1.13, 0.68) * (0.87 + 0.24 * furrows);
                         vec3 cloverTint = vec3(0.86, 1.09, 0.74) * (0.92 + 0.13 * furrows);
                         vec3 fallowTint = vec3(1.04, 0.92, 0.68) * (0.86 + 0.24 * furrows);
                         float wWheat = smoothstep(0.50, 0.76, fieldBlend);
                         float wClover = 1.0 - smoothstep(0.24, 0.48, fieldBlend);
                         vec3 patchTint = mix(fallowTint, wheatTint, wWheat);
                         patchTint = mix(patchTint, cloverTint, wClover);
                         float balkBand = exp(-pow((fieldBlend - 0.50) * 12.0, 2.0)) * 0.22;
                         vec3 crestTone = uBiome > 0.5 ? vec3(1.14, 1.10, 0.98) : vec3(1.08, 1.03, 0.90);
                         baseCol *= mix(patchTint, crestTone, crestMask * (uBiome > 0.5 ? 0.78 : 0.72));
                         baseCol = mix(baseCol, baseCol * vec3(0.82, 0.90, 0.66), balkBand * (1.0 - crestMask));
                     } else if (uBiome < 2.5) {
                         // 2: winter - crisp snowfields, slate drifts, exposed frozen mud furrows
                         float drift = smoothNoise(vTerrainWorld.xz * 0.045 + vec2(uSeed * 0.4, 2.3));
                         vec3 snowMain = vec3(0.58, 0.65, 0.74);
                         vec3 snowDrift = vec3(0.42, 0.50, 0.62);
                         vec3 frozenMud = vec3(0.16, 0.14, 0.12);
                         baseCol = mix(snowDrift, snowMain, smoothstep(0.28, 0.76, drift));
                         float mudMask = (1.0 - smoothstep(0.18, 0.36, fieldBlend)) * smoothstep(0.45, 0.85, furrows) * (1.0 - crestMask);
                         baseCol = mix(baseCol, frozenMud, mudMask * 0.65);
                         baseCol = mix(baseCol, vec3(0.72, 0.78, 0.86), crestMask * 0.55);
                         baseCol *= mix(0.88, 1.12, grainMix * 0.55 + texDetail * 0.45);
                     } else if (uBiome < 3.5) {
                         // 3: coastal - Provencal ochre earth, sun-bleached limestone, olive garrigue, sandy rims
                         vec3 ochre = vec3(0.37, 0.25, 0.14) * (0.88 + 0.20 * furrows);
                         vec3 limestone = vec3(0.54, 0.49, 0.39);
                         vec3 garrigue = vec3(0.15, 0.21, 0.10);
                         vec3 sandRim = vec3(0.49, 0.41, 0.26);
                         float wScrub = 1.0 - smoothstep(0.24, 0.50, fieldBlend);
                         float wRock = smoothstep(0.56, 0.80, fieldBlend);
                         baseCol = mix(ochre, limestone, wRock);
                         baseCol = mix(baseCol, garrigue, wScrub * 0.85);
                         baseCol = mix(baseCol, limestone * 1.08, crestMask * 0.70);
                         float lowShore = smoothstep(0.5, -0.8, vTerrainWorld.y);
                         baseCol = mix(baseCol, sandRim, lowShore * 0.65);
                         baseCol *= mix(0.84, 1.18, grainMix * 0.55 + texDetail * 0.45);
                     } else if (uBiome < 4.5) {
                         // 4: marsh - dark olive-moss wetlands, glistening wet mud streaks, dark peat
                         vec3 moss = vec3(0.12, 0.17, 0.085);
                         vec3 wetMud = vec3(0.10, 0.085, 0.062);
                         vec3 peat = vec3(0.062, 0.072, 0.050);
                         float wMud = smoothstep(0.46, 0.76, fieldBlend);
                         float wPeat = 1.0 - smoothstep(0.22, 0.44, fieldBlend2);
                         baseCol = mix(moss, wetMud, wMud);
                         baseCol = mix(baseCol, peat, wPeat * 0.65);
                         baseCol = mix(baseCol, vec3(0.18, 0.21, 0.12), crestMask * 0.55);
                         baseCol *= mix(0.82, 1.18, grainMix * 0.50 + texDetail * 0.50);
                     } else if (uBiome < 5.5) {
                         // 5: autumn - golden-ochre & russet-amber Danube fields, dry straw & warm earth
                         vec3 golden = vec3(0.42, 0.28, 0.095) * (0.88 + 0.22 * furrows);
                         vec3 russet = vec3(0.32, 0.15, 0.068) * (0.90 + 0.18 * furrows);
                         vec3 straw = vec3(0.47, 0.37, 0.18);
                         vec3 warmEarth = vec3(0.21, 0.145, 0.088);
                         float wGold = smoothstep(0.48, 0.76, fieldBlend);
                         float wRusset = 1.0 - smoothstep(0.24, 0.46, fieldBlend);
                         baseCol = mix(warmEarth, golden, wGold);
                         baseCol = mix(baseCol, russet, wRusset);
                         baseCol = mix(baseCol, straw, smoothstep(0.62, 0.88, fieldBlend2) * 0.52);
                         baseCol = mix(baseCol, vec3(0.44, 0.35, 0.20), crestMask * 0.48);
                         baseCol *= mix(0.84, 1.18, grainMix * 0.50 + texDetail * 0.50);
                     } else {
                         // 6: scorched - charred dark-ash frost mud, muted soot craters, frozen brown stubble
                         vec3 ashMud = vec3(0.115, 0.105, 0.095);
                         vec3 soot = vec3(0.052, 0.050, 0.048);
                         vec3 stubble = vec3(0.21, 0.16, 0.11) * (0.86 + 0.24 * furrows);
                         float crater = smoothNoise(vTerrainWorld.xz * 0.11 + vec2(uSeed, 9.1));
                         baseCol = mix(ashMud, stubble, smoothstep(0.48, 0.78, fieldBlend));
                         baseCol = mix(baseCol, soot, smoothstep(0.64, 0.86, crater) * 0.80);
                         baseCol = mix(baseCol, vec3(0.26, 0.26, 0.27), crestMask * 0.52);
                         baseCol *= mix(0.82, 1.18, grainMix * 0.55 + texDetail * 0.45);
                     }

                     baseCol *= terrainSlopeTone * terrainWetDarken;
                     diffuseColor.rgb *= baseCol;
                     diffuseColor.a *= primaryGrass.a;`,
                )
                .replace(
                    '#include <color_fragment>',
                    `#include <color_fragment>
                     if (uBaseBlend > 0.01) {
                         vec2 mapUv = vec2(
                             (vTerrainWorld.x + uMapSize.x * 0.5) / max(uMapSize.x, 1.0),
                             1.0 - (vTerrainWorld.z + uMapSize.y * 0.5) / max(uMapSize.y, 1.0)
                         );
                         float edgeX = smoothstep(-0.035, 0.015, mapUv.x) * (1.0 - smoothstep(0.985, 1.035, mapUv.x));
                         float edgeY = smoothstep(-0.035, 0.015, mapUv.y) * (1.0 - smoothstep(0.985, 1.035, mapUv.y));
                         float insideMask = clamp(edgeX * edgeY, 0.0, 1.0);
                         if (insideMask > 0.001) {
                             vec3 painted = texture2D(uBaseMap, clamp(mapUv, 0.001, 0.999)).rgb;
                             // HD-2D 像素精微融合：保留 Route B 宏大油画布局与色彩，同时叠加 16-bit 像素地砖的高频草叶/麦茬/砾石质感！
                             float pxDetailFactor = (uHasPxGround > 0.5)
                                 ? mix(0.76, 1.28, clamp(hdPxLum * 2.45, 0.0, 1.0)) * (1.0 + hdPxRelief * 0.95)
                                 : terrainMicroGrain;
                             vec3 paintedLit = painted * pxDetailFactor * terrainSlopeTone * terrainWetDarken;
                             diffuseColor.rgb = mix(diffuseColor.rgb, paintedLit, uBaseBlend * insideMask);
                         }
                     }
                     // 18世纪铜版等高线浮雕细节（仅在高地与陡坡隐约显现）
                     float contourElev = smoothstep(1.8, 2.5, vTerrainWorld.y);
                     if (contourElev > 0.001) {
                         float slopeSteep = clamp(1.0 - abs(vTerrainNormal.y), 0.0, 1.0);
                         float contourBand = abs(fract(vTerrainWorld.y * 0.65) - 0.5);
                         float contourLine = (1.0 - smoothstep(0.0, 0.065, contourBand)) * contourElev * (0.25 + 0.75 * smoothstep(0.025, 0.20, slopeSteep));
                         diffuseColor.rgb *= (1.0 - contourLine * 0.15);
                     }
                     // 19世纪《滑铁卢》史诗大片缓慢飘移云影，为广袤原野赋予油画呼吸光影层次
                     vec2 cloudUv = vTerrainWorld.xz * 0.0068 + vec2(uTime * 0.011, uTime * 0.006);
                     float cloudPatch = smoothNoise(cloudUv) * 0.65 + smoothNoise(cloudUv * 2.15 - vec2(uTime * 0.008, 0.0)) * 0.35;
                     float cloudShade = mix(0.84, 1.04, smoothstep(0.32, 0.72, cloudPatch));
                     diffuseColor.rgb *= cloudShade;

                     // 旧日日蚀 / 深渊瘴雾暗黑腐化大地调色：去饱和 65%+，染入冷青灰 × 幽暗枯紫与暗靛阴影
                     if (uEclipse > 0.01) {
                         float ecLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
                         vec3 ecDesat = mix(diffuseColor.rgb, vec3(ecLum), 0.68);
                         float blightPatch = smoothNoise(vTerrainWorld.xz * 0.036 + vec2(uSeed * 0.25, 4.7));
                         float blightDetail = smoothNoise(vTerrainWorld.xz * 0.11 - vec2(uSeed * 0.15, 2.1));
                         vec3 coldSlateTint = vec3(0.54, 0.64, 0.72);
                         vec3 witheredVioletTint = vec3(0.50, 0.38, 0.62);
                         vec3 blightTint = mix(coldSlateTint, witheredVioletTint, smoothstep(0.28, 0.76, blightPatch * 0.72 + blightDetail * 0.28));
                         vec3 corrupted = ecDesat * blightTint * 0.78;
                         // 洼地与云影暗部渗透幽暗深靛紫边缘阴影
                         float indigoShadow = clamp(smoothstep(2.4, -1.8, vTerrainWorld.y) * 0.55 + (1.0 - smoothstep(0.28, 0.72, cloudPatch)) * 0.45, 0.0, 1.0);
                         corrupted = mix(corrupted, vec3(0.085, 0.075, 0.165) * max(0.45, ecLum * 1.45), indigoShadow * 0.42);
                         diffuseColor.rgb = mix(diffuseColor.rgb, corrupted, uEclipse);
                     }`,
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
                     float baseRough = mix(0.74 + 0.23 * roughnessFactor, 0.34 + 0.28 * roughnessFactor, uWetness * 0.72);
                     if (uBiome > 1.5 && uBiome < 2.5) {
                         baseRough *= 0.66;
                     } else if (uBiome > 3.5 && uBiome < 4.5) {
                         float wetStreak = smoothNoise(vTerrainWorld.xz * 0.14 + vec2(uSeed * 0.2, 4.1));
                         baseRough = mix(baseRough, 0.36, smoothstep(0.45, 0.75, wetStreak) * 0.65);
                     }
                     roughnessFactor = baseRough;`,
                );
    };

    function syncBaseMap(targetLayout: Layout) {
        mapSizeUniform.value.set(targetLayout.width * SCALE, targetLayout.height * SCALE);
        biomeUniform.value = BIOME_INDEX[targetLayout.biome] ?? 0;

        const url = targetLayout.baseMapUrl ?? '';
        activeBaseUrl = url;
        if (!url) {
            baseMapUniform.value = fallbackBaseTex;
            baseBlendUniform.value = 0;
            return;
        }
        const cached = baseMapCache.get(url);
        if (cached) {
            baseMapUniform.value = cached;
            baseBlendUniform.value = targetLayout.baseMapBlend ?? 0.78;
            return;
        }
        baseMapUniform.value = fallbackBaseTex;
        baseBlendUniform.value = 0;
        if (baseMapPending.has(url)) return;
        baseMapPending.add(url);
        baseLoader.load(
            url,
            loaded => {
                baseMapPending.delete(url);
                loaded.colorSpace = T.SRGBColorSpace;
                loaded.minFilter = T.LinearMipmapLinearFilter;
                loaded.magFilter = T.LinearFilter;
                loaded.generateMipmaps = true;
                loaded.anisotropy = 4;
                loaded.wrapS = T.ClampToEdgeWrapping;
                loaded.wrapT = T.ClampToEdgeWrapping;
                loaded.needsUpdate = true;
                baseMapCache.set(url, loaded);
                if (activeBaseUrl === url) {
                    baseMapUniform.value = loaded;
                    baseBlendUniform.value = layout.baseMapBlend ?? 0.78;
                }
            },
            undefined,
            () => {
                baseMapPending.delete(url);
            },
        );
    }

    // Open-Source Shell-Textured Fluffy Pixel Grass (Acerola / FluffyGrass Three.js technique!)
    // 14 height-conforming stacked terrain shells in 1 SINGLE Draw Call -> ~500,000+ continuous soft swaying pixel grass blades!
    const mobile =
        matchMedia('(pointer:coarse)').matches ||
        (navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) <= 600);
    const SHELL_COUNT = mobile ? 8 : 14;
    const GRASS_SPAN = 196;
    const GRASS_SEGS = mobile ? 48 : 74;

    const shellGeom = new T.PlaneGeometry(GRASS_SPAN, GRASS_SPAN, GRASS_SEGS, GRASS_SEGS);
    shellGeom.rotateX(-Math.PI / 2);
    const shellPosAttr = shellGeom.attributes.position as T.BufferAttribute;
    const shellMaskArr = new Float32Array(shellPosAttr.count);
    const shellMaskAttr = new T.BufferAttribute(shellMaskArr, 1);
    shellGeom.setAttribute('aGrassMask', shellMaskAttr);

    const shellTArr = new Float32Array(SHELL_COUNT);
    for (let k = 0; k < SHELL_COUNT; k++) {
        shellTArr[k] = (k + 1) / SHELL_COUNT;
    }
    shellGeom.setAttribute('aShellT', new T.InstancedBufferAttribute(shellTArr, 1));

    const grassHeightUniform = { value: 0.38 };
    const grassCenterUniform = { value: new T.Vector2(0, 0) };

    const tuftMat = new T.MeshLambertMaterial({
        color: 0xffffff,
        side: T.FrontSide,
    });
    tuftMat.customProgramCacheKey = () => 'hd2d-shell-fluffy-pixel-grass-v2';
    tuftMat.onBeforeCompile = s => {
        s.uniforms.uWind = time;
        s.uniforms.uSeed = seedPhase;
        s.uniforms.uBiome = biomeUniform;
        s.uniforms.uEclipse = eclipseUniform;
        s.uniforms.uBaseMap = baseMapUniform;
        s.uniforms.uBaseBlend = baseBlendUniform;
        s.uniforms.uMapSize = mapSizeUniform;
        s.uniforms.uPxMeadow = pxMeadowUniform;
        s.uniforms.uPxWheat = pxWheatUniform;
        s.uniforms.uPxRock = pxRockUniform;
        s.uniforms.uPxSnow = pxSnowUniform;
        s.uniforms.uHasPxGround = hasPxGroundUniform;
        s.uniforms.uGrassHeight = grassHeightUniform;
        s.uniforms.uGrassCenter = grassCenterUniform;

        s.vertexShader =
            `uniform float uWind, uGrassHeight;
             uniform vec2 uGrassCenter;
             attribute float aGrassMask;
             attribute float aShellT;
             varying float vShellT;
             varying float vGrassMask;
             varying float vWindCrest;
             varying vec3 vShellWorld;\n` +
            s.vertexShader.replace(
                '#include <begin_vertex>',
                `#include <begin_vertex>
                 vShellT = aShellT;
                 vec3 worldBase = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
                 float radial = smoothstep(${(GRASS_SPAN * 0.49).toFixed(1)}, ${(GRASS_SPAN * 0.34).toFixed(1)}, length(worldBase.xz - uGrassCenter));
                 float effMask = clamp(aGrassMask * radial, 0.0, 1.0);
                 vGrassMask = effMask;
                 float waveA = sin(uWind * 1.9 + worldBase.x * 0.13 + worldBase.z * 0.09);
                 float waveB = cos(uWind * 1.35 + worldBase.x * 0.08 - worldBase.z * 0.15);
                 float gust = waveA * 0.65 + waveB * 0.35;
                 vWindCrest = 0.5 + 0.5 * gust;
                 float hLift = aShellT * uGrassHeight * effMask;
                 transformed.y += hLift;
                 float bend = aShellT * aShellT * 0.24 * effMask;
                 transformed.x += (0.35 + gust) * bend;
                 transformed.z += (0.20 + waveB * 0.6) * bend;
                 vShellWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;`,
            );

        s.fragmentShader =
            `uniform float uSeed, uBiome, uEclipse, uBaseBlend, uHasPxGround, uWind;
             uniform vec2 uMapSize;
             uniform sampler2D uBaseMap, uPxMeadow, uPxWheat, uPxRock, uPxSnow;
             varying float vShellT;
             varying float vGrassMask;
             varying float vWindCrest;
             varying vec3 vShellWorld;
             float sHash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
             float sNoise(vec2 p){
                 vec2 i = floor(p); vec2 f = fract(p);
                 f = f * f * (3.0 - 2.0 * f);
                 return mix(
                     mix(sHash21(i), sHash21(i + vec2(1.0, 0.0)), f.x),
                     mix(sHash21(i + vec2(0.0, 1.0)), sHash21(i + vec2(1.0, 1.0)), f.x),
                     f.y
                 );
             }\n` +
            s.fragmentShader
                .replace(
                    '#include <color_fragment>',
                    `#include <color_fragment>
                     if (vGrassMask < 0.06) discard;

                     // Organic jittered 16-bit pixel-art grass strands (zero axis-aligned grid rows!)
                     vec2 organicWarp = vec2(sNoise(vShellWorld.xz * 0.32), sNoise(vShellWorld.xz * 0.32 + 11.4)) * 0.85;
                     vec2 gUv = vShellWorld.xz * 3.65 + organicWarp;
                     vec2 gCell = floor(gUv);
                     vec2 gLocal = fract(gUv) - 0.5;
                     vec2 cellJitter = (vec2(sHash21(gCell + 1.3), sHash21(gCell + 5.7)) - 0.5) * 0.44;
                     float bladeSeed = sHash21(gCell);
                     float clumpVar = sNoise(vShellWorld.xz * 0.36 + vec2(uSeed * 0.2, 5.1));
                     float patchBreak = sNoise(vShellWorld.xz * 0.095 + vec2(3.1, uSeed * 0.15));
                     // Natural organic turf patches so soil/wheat texture & dark crimson blood pools breathe cleanly!
                     if (patchBreak < 0.24 && bladeSeed < 0.72) discard;
                     float bladeMaxH = mix(0.24, 0.96, bladeSeed * 0.60 + clumpVar * 0.40) * clamp(vGrassMask * 1.10, 0.0, 1.0);
                     // Delicate painterly grass tips without carpet-bristle grid density
                     float bladeRadius = mix(0.50, 0.11, vShellT);
                     float cellDist = length(gLocal - cellJitter);
                     if (vShellT > bladeMaxH || cellDist > bladeRadius) discard;

                     // Inherit exact underlying ground biome & wheatfield color seamlessly!
                     vec2 rotP = mat2(0.92, -0.39, 0.39, 0.92) * vShellWorld.xz * 0.032 + vec2(uSeed * 0.31, uSeed * 0.17);
                     vec2 warp = vec2(sNoise(rotP * 0.85), sNoise(rotP * 0.85 + 7.3)) * 0.65;
                     float fieldBlend = sNoise(rotP + warp);
                     float macroPatch = sNoise(vShellWorld.xz * 0.055 + vec2(uSeed * 0.4, 2.7));
                     float microPatch = sNoise(vShellWorld.xz * 0.22 + vec2(3.7, 8.2));

                     vec3 turfCol = vec3(0.22, 0.35, 0.12);
                     if (uBaseBlend > 0.01) {
                         vec2 mapUv = vec2(
                             (vShellWorld.x + uMapSize.x * 0.5) / max(uMapSize.x, 1.0),
                             1.0 - (vShellWorld.z + uMapSize.y * 0.5) / max(uMapSize.y, 1.0)
                         );
                         vec3 painted = texture2D(uBaseMap, clamp(mapUv, 0.002, 0.998)).rgb;
                         turfCol = painted * 1.04;
                     } else if (uBiome < 1.5) {
                         vec3 meadowG = mix(vec3(0.15, 0.27, 0.085), vec3(0.27, 0.40, 0.13), macroPatch * 0.7 + microPatch * 0.3);
                         vec3 wheatG = mix(vec3(0.45, 0.34, 0.12), vec3(0.62, 0.48, 0.17), macroPatch * 0.7 + microPatch * 0.3);
                         float wField = smoothstep(0.46, 0.72, fieldBlend);
                         turfCol = mix(meadowG, wheatG, wField);
                         if (uHasPxGround > 0.5) {
                             vec2 pxUv = vShellWorld.xz * 0.066;
                             vec3 pxS = mix(texture2D(uPxMeadow, pxUv).rgb * 0.96, texture2D(uPxWheat, pxUv * 0.88).rgb * 1.02, wField);
                             turfCol = mix(turfCol, pxS, 0.48);
                         }
                     } else if (uBiome < 2.5) {
                         turfCol = mix(vec3(0.44, 0.50, 0.55), vec3(0.60, 0.66, 0.72), macroPatch);
                     } else if (uBiome < 3.5) {
                         turfCol = mix(vec3(0.28, 0.34, 0.16), vec3(0.45, 0.41, 0.23), macroPatch);
                     } else if (uBiome < 4.5) {
                         turfCol = mix(vec3(0.14, 0.23, 0.10), vec3(0.22, 0.31, 0.14), macroPatch);
                     } else if (uBiome < 5.5) {
                         turfCol = mix(vec3(0.45, 0.30, 0.11), vec3(0.62, 0.44, 0.17), macroPatch);
                     } else {
                         turfCol = mix(vec3(0.18, 0.16, 0.14), vec3(0.28, 0.24, 0.19), macroPatch);
                     }

                     // Low-saturation 19th-century oil-painting turf AO + synchronized drifting cloud shadows
                     float aoCurve = mix(0.46, 0.92, pow(vShellT, 0.85));
                     vec3 tipWarm = mix(vec3(0.84, 0.88, 0.78), vec3(1.02, 0.98, 0.82), vShellT);
                     vec3 bladeCol = turfCol * aoCurve * tipWarm;
                     bladeCol += turfCol * (vWindCrest * vShellT * 0.16);
                     vec2 cloudUvG = vShellWorld.xz * 0.0068 + vec2(uWind * 0.011, uWind * 0.006);
                     float cloudG = sNoise(cloudUvG) * 0.65 + sNoise(cloudUvG * 2.15 - vec2(uWind * 0.008, 0.0)) * 0.35;
                     bladeCol *= mix(0.84, 1.04, smoothstep(0.32, 0.72, cloudG));

                     // Subtle per-blade tonal sparkle + rare tiny wildflower blossom tips on green meadow (disabled under eclipse)
                     bladeCol *= mix(0.88, 1.12, sHash21(gCell + 7.1));
                     if (uEclipse < 0.05 && uBiome < 1.5 && uBaseBlend < 0.5 && fieldBlend < 0.48 && vShellT > 0.76) {
                         float flowerRoll = sHash21(gCell + 31.7);
                         if (flowerRoll > 0.992) {
                             bladeCol = vec3(0.92, 0.80, 0.30); // golden buttercup
                         } else if (flowerRoll > 0.988) {
                             bladeCol = vec3(0.86, 0.85, 0.76); // white daisy
                         } else if (flowerRoll > 0.986) {
                             bladeCol = vec3(0.76, 0.24, 0.18); // flanders poppy
                         }
                     }
                     // 旧日日蚀 / 深渊腐化 3D 草丛：去饱和 68%，根部暗靛枯紫、草尖冷青霜灰
                     if (uEclipse > 0.01) {
                         float gLum = dot(bladeCol, vec3(0.299, 0.587, 0.114));
                         vec3 gDesat = mix(bladeCol, vec3(gLum), 0.68);
                         float gBlight = sNoise(vShellWorld.xz * 0.036 + vec2(uSeed * 0.25, 4.7));
                         vec3 rootIndigo = mix(vec3(0.30, 0.25, 0.46), vec3(0.24, 0.32, 0.42), gBlight);
                         vec3 tipAsh = mix(vec3(0.48, 0.58, 0.66), vec3(0.52, 0.42, 0.64), gBlight);
                         vec3 ecGrass = gDesat * mix(rootIndigo, tipAsh, vShellT) * 0.82;
                         bladeCol = mix(bladeCol, ecGrass, uEclipse);
                     }
                     diffuseColor = vec4(bladeCol, 1.0);`,
                )
                .replace(
                    '#include <lights_fragment_end>',
                    `#include <lights_fragment_end>
                     reflectedLight.indirectDiffuse += diffuseColor.rgb * mix(vec3(0.05, 0.06, 0.04), vec3(0.035, 0.042, 0.072), uEclipse);`,
                );
    };

    const tufts = new T.InstancedMesh(shellGeom, tuftMat, SHELL_COUNT);
    const shellObj = new T.Object3D();
    for (let k = 0; k < SHELL_COUNT; k++) {
        shellObj.position.set(0, 0, 0);
        shellObj.rotation.set(0, 0, 0);
        shellObj.scale.set(1, 1, 1);
        shellObj.updateMatrix();
        tufts.setMatrixAt(k, shellObj.matrix);
    }
    tufts.instanceMatrix.needsUpdate = true;
    tufts.receiveShadow = true;
    tufts.castShadow = false;
    tufts.frustumCulled = false;
    scene.add(tufts);

    function recolorTufts(biome: BiomeId) {
        grassHeightUniform.value =
            biome === 'winter'
                ? 0.30
                : biome === 'coastal'
                  ? 0.48
                  : biome === 'scorched'
                    ? 0.34
                    : 0.64;
    }

    recolorTufts(layout.biome);

    const scenery = new Scenery(scene, time);
    const paths = new Paths3d(scene, time);
    let lastAnimTime = -1;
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
        const isMeadowLike = layout.biome === 'meadow' || layout.biome === 'highland';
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

            let r = isMeadowLike ? 0.84 + dry * 0.22 + crest * 0.11 + yard * 0.14 : 0.92 + dry * 0.10 + crest * 0.06 + yard * 0.06;
            let gr = isMeadowLike ? 0.92 + dry * 0.08 - crest * 0.03 - yard * 0.06 : 0.94 + dry * 0.06 + crest * 0.04 - yard * 0.03;
            let b = isMeadowLike ? 0.79 + dry * 0.14 + crest * 0.07 - yard * 0.09 : 0.92 + dry * 0.06 + crest * 0.05 - yard * 0.04;

            if (layout.zones.length) {
                const zn = zoneAt(sx, sy);
                if (zn) {
                    switch (zn.kind) {
                        case 'town':
                            r = 0.92;
                            gr = 0.89;
                            b = 0.83;
                            break;
                        case 'marsh':
                            r = 0.58;
                            gr = 0.65;
                            b = 0.46;
                            break;
                        case 'cliff':
                            r = 0.76;
                            gr = 0.75;
                            b = 0.72;
                            break;
                        case 'scorched_bog':
                            r = 0.44;
                            gr = 0.42;
                            b = 0.40;
                            break;
                        case 'ice_lake':
                            r = 0.86;
                            gr = 0.96;
                            b = 1.04;
                            break;
                        case 'sea':
                            r = 0.36;
                            gr = 0.66;
                            b = 0.78;
                            break;
                        default:
                            break;
                    }
                }
            }

            colors.set([r * hillShade, gr * hillShade, b * hillShade], i * 3);
        }
        g.setAttribute('color', new T.BufferAttribute(colors, 3));
        nrm.needsUpdate = true;
        const mesh = new T.Mesh(g, mat);
        mesh.position.set(left + chunk / 2, 0, back + chunk / 2);
        mesh.receiveShadow = true;
        scene.add(mesh);
        return mesh;
    }

    function updateView(x: number, z: number, distance: number, aspect: number, cameraYaw = 0) {
        cameraView.x = x;
        cameraView.z = z;
        cameraView.distance = distance;
        cameraView.aspect = aspect;

        const nowTime = time.value;
        const dt = lastAnimTime < 0 ? 0 : Math.max(0, Math.min(0.1, nowTime - lastAnimTime));
        lastAnimTime = nowTime;
        scenery.update(dt, cameraYaw);

        const atmo = getAtmosphereState();
        wetness.value = atmo.rainWetness;
        seedPhase.value = layout.seed;
        sunDirUniform.value.copy(atmo.sunDirection);
        const eclipseAmt =
            atmo.eclipseFactor > 0
                ? atmo.eclipseFactor
                : atmo.mode === 'eldritch_eclipse'
                  ? 1.0
                  : atmo.mode === 'abyssal_fog'
                    ? 0.78
                    : 0.0;
        eclipseUniform.value = eclipseAmt;
        eldritchUniform.value = eclipseAmt;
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
        grassCenterUniform.value.set(x, z);
        const gx = Math.round(x / 10) * 10;
        const gz = Math.round(z / 10) * 10;
        if (gx === grassX && gz === grassZ) return;
        grassX = gx;
        grassZ = gz;

        tufts.position.set(gx, 0, gz);
        const hasRiver = layout.river.points.length >= 2;
        const hasZones = layout.zones.length > 0;
        const riverHalf = layout.river.width * 0.68;
        const biome = layout.biome;
        const isWinter = biome === 'winter';
        const isRouteB = Boolean(layout.baseMapUrl);
        const nVec = new T.Vector3();
        const shellNrmAttr = shellGeom.attributes.normal as T.BufferAttribute;

        for (let i = 0; i < shellPosAttr.count; i++) {
            const lx = shellPosAttr.getX(i);
            const lz = shellPosAttr.getZ(i);
            const wx = gx + lx;
            const wz = gz + lz;
            const sx = fromX(wx);
            const sy = fromZ(wz);
            shellPosAttr.setY(i, terrainHeight(wx, wz));
            normalAt(wx, wz, nVec);
            shellNrmAttr.setXYZ(i, nVec.x, nVec.y, nVec.z);

            let mask = 1.0;
            if (
                sx < 0 ||
                sx > WIDTH ||
                sy < 0 ||
                sy > HEIGHT ||
                (hasRiver && riverDistAt(sx, sy) < riverHalf) ||
                onRoad(sx, sy)
            ) {
                mask = 0.0;
            } else if (hasZones) {
                const zn = zoneAt(sx, sy);
                if (
                    zn &&
                    (zn.kind === 'sea' ||
                        zn.kind === 'ice_lake' ||
                        zn.kind === 'town' ||
                        zn.kind === 'cliff' ||
                        zn.kind === 'scorched_bog')
                ) {
                    mask = 0.0;
                }
            }
            if (mask > 0 && isRouteB && ridge(sx, sy) > 0.44) {
                mask *= Math.max(0, 1.0 - (ridge(sx, sy) - 0.44) * 3.8);
            }
            if (mask > 0 && isWinter) {
                // Keep Austerlitz winter snowfields clean, with only soft low frozen grass in patchy hollows
                const patch = 0.5 + 0.5 * Math.sin(wx * 0.09 + Math.cos(wz * 0.08) * 1.9);
                mask *= patch > 0.64 ? (patch - 0.64) * 1.6 : 0.0;
            }
            // Smooth 2-step road shoulder taper so grass melts into dirt road verges without a harsh wall shadow
            if (mask > 0) {
                if (onRoad(sx + 20, sy) || onRoad(sx - 20, sy) || onRoad(sx, sy + 20) || onRoad(sx, sy - 20)) {
                    mask *= 0.16;
                } else if (onRoad(sx + 44, sy) || onRoad(sx - 44, sy) || onRoad(sx, sy + 44) || onRoad(sx, sy - 44)) {
                    mask *= 0.52;
                }
            }
            shellMaskArr[i] = mask;
        }
        shellPosAttr.needsUpdate = true;
        shellNrmAttr.needsUpdate = true;
        shellMaskAttr.needsUpdate = true;
        shellGeom.computeBoundingSphere();
    }

    function rebuild(targetLayout: Layout = layout) {
        HALF_W = (targetLayout.width * SCALE) / 2;
        HALF_H = (targetLayout.height * SCALE) / 2;
        syncBaseMap(targetLayout);
        recolorTufts(targetLayout.biome);
        for (const t of chunks.values()) {
            scene.remove(t.mesh);
            t.mesh.geometry.dispose();
        }
        chunks.clear();
        lastView = '';
        grassX = grassZ = Infinity;
        updateView(0, 0, 158, 1.7);
        rebuildSceneryAndPaths();
    }

    function rebuildSceneryAndPaths() {
        scenery.rebuild();
        paths.rebuild(scenery.getFortExclusions());
    }

    rebuild();
    return {
        wind: time,
        updateView,
        rebuild,
        damageBuildingsNear: (wx: number, wz: number, radius = 10) => scenery.damageBuildingsNear(wx, wz, radius),
        getRampartSlots: () => scenery.getRampartSlots(),
        getVisualObstacles: () => scenery.getVisualObstacles(),
        load: async (treeKit: TreeKit, onProgress?: LoadingProgress) => {
            await scenery.load(treeKit, onProgress);
            rebuildSceneryAndPaths();
            onProgress?.(1, '地形与植被已就绪');
        },
    };
}
