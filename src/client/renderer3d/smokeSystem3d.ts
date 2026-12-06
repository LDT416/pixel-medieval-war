import * as T from 'three';
import { WIDTH, HEIGHT } from '../../sim/maps';
import type { Soldier, BattleEvent, EnvironmentWind, Weather } from '../../sim/arenaTypes';
import { createDefaultWind } from '../../sim/schema/worldWindows';
import { Rng } from '../../sim/rng';
import { attribute, upload } from './spriteAtlas';
import { toX, toZ, terrainHeight, SCALE } from './terrain3d';
import { getAtmosphereState, type BattlefieldLight } from './lightingPresets';

const HIGH_CAP = 5200;
const LOW_CAP = 2200;
const FLASH_CAP = 1024;

/**
 * kind 说明：
 * 0 = 行军尘土（暖土灰）
 * 1 = 实心弹触地/跳弹高耸泥土柱
 * 2 = 步兵枪口黑火药浓烟喷流（Unity CC0 Cloud01/02 翻滚厚重→WispySmoke02 慢淡消散）
 * 3 = 火炮发射锥形喷射浓烟柱（Unity CC0 Cloud01/02→WispySmoke02）
 * 4 = 爆炸灼热橙红火球（Unity CC0 Explosion02/00 Flipbook 动画）
 * 5 = 贴地扩散冲击波圆环（克制尘环，仅用于榴弹爆炸）
 * 6 = 榴弹落地/爆炸上升烟云（Unity CC0 Explosion01-nofire 立体翻滚烟冠→顺风慢散）
 * 7 = 战线低空随风漂浮的厚重→丝缕持久硝烟带（Unity CC0 WispySmoke02 Flipbook）
 * 8 = 血雾与近距霰弹血尘冲击
 * 9 = 飞散炽热火星余烬（Additive 高光）
 * 10 = 撞飞弹跳/落地低空棕赭尘土团（轻量短寿）
 */
type Puff = {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    dirX: number;
    dirZ: number;
    drag: number;
    life: number;
    age: number;
    size: number;
    kind: number;
    seed: number;
    floor: number;
    priority: number;
};

type Flame = {
    x: number;
    y: number;
    z: number;
    angle: number;
    age: number;
    size: number;
    life: number;
    frame: number;
};

function createFallbackSmokeTexture(): T.DataTexture {
    const size = 64;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const nx = (x + 0.5) / size * 2 - 1;
            const ny = (y + 0.5) / size * 2 - 1;
            const d = Math.hypot(nx, ny);
            const falloff = Math.max(0, 1 - d);
            const a = Math.round(falloff * falloff * 210);
            const i = (y * size + x) * 4;
            data[i] = 255;
            data[i + 1] = 255;
            data[i + 2] = 255;
            data[i + 3] = a;
        }
    }
    const tex = new T.DataTexture(data, size, size, T.RGBAFormat);
    tex.minFilter = T.LinearFilter;
    tex.magFilter = T.LinearFilter;
    tex.wrapS = T.ClampToEdgeWrapping;
    tex.wrapT = T.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
}

function createFallbackMuzzleTexture(): T.DataTexture {
    const w = 128;
    const h = 32;
    const data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
        const ny = Math.abs((y + 0.5) / h * 2 - 1);
        for (let x = 0; x < w; x++) {
            const u = ((x % 16) + 0.5) / 16;
            const cone = Math.max(0, 1 - ny / Math.max(0.12, 1 - u * 0.85));
            const fade = Math.max(0, 1 - u) * cone;
            const i = (y * w + x) * 4;
            data[i] = 255;
            data[i + 1] = Math.round(140 + 100 * fade);
            data[i + 2] = Math.round(45 + 110 * fade);
            data[i + 3] = Math.round(fade * 255);
        }
    }
    const tex = new T.DataTexture(data, w, h, T.RGBAFormat);
    tex.minFilter = T.LinearFilter;
    tex.magFilter = T.LinearFilter;
    tex.wrapS = T.ClampToEdgeWrapping;
    tex.wrapT = T.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
}

function createFallbackFireTexture(): T.DataTexture {
    const size = 64;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const nx = (x + 0.5) / size * 2 - 1;
            const ny = (y + 0.5) / size * 2 - 1;
            const d = Math.max(0, 1 - Math.hypot(nx, ny));
            const i = (y * size + x) * 4;
            data[i] = 255;
            data[i + 1] = Math.round(110 + 140 * d);
            data[i + 2] = Math.round(25 + 165 * d * d);
            data[i + 3] = Math.round(d * d * 255);
        }
    }
    const tex = new T.DataTexture(data, size, size, T.RGBAFormat);
    tex.minFilter = T.LinearFilter;
    tex.magFilter = T.LinearFilter;
    tex.wrapS = T.ClampToEdgeWrapping;
    tex.wrapT = T.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
}

function createCrossMuzzleGeometry(): T.BufferGeometry {
    // 3 intersecting longitudinal planes (0°, 60°, 120° around +X barrel) so volley flame walls stay plump from every camera yaw/pitch
    const c60 = 0.5 * 0.5; // 0.25
    const s60 = 0.5 * 0.8660254; // 0.433
    const positions = new Float32Array([
        // 0° vertical plane
        0, -0.5, 0,    1, -0.5, 0,    1, 0.5, 0,    0, 0.5, 0,
        // +60° tilted plane
        0, -c60, -s60, 1, -c60, -s60, 1, c60, s60,  0, c60, s60,
        // -60° tilted plane
        0, -c60, s60,  1, -c60, s60,  1, c60, -s60, 0, c60, -s60,
    ]);
    const uvs = new Float32Array([
        0, 0,  1, 0,  1, 1,  0, 1,
        0, 0,  1, 0,  1, 1,  0, 1,
        0, 0,  1, 0,  1, 1,  0, 1,
    ]);
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(positions, 3));
    g.setAttribute('uv', new T.BufferAttribute(uvs, 2));
    g.setIndex([
        0, 1, 2, 0, 2, 3,
        4, 5, 6, 4, 6, 7,
        8, 9, 10, 8, 10, 11,
    ]);
    return g;
}

export class SmokeSystem {
    readonly ready: Promise<void>;
    private density = new Float32Array(128 * 64);
    private soil: T.InstancedMesh;
    private clods: { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; s: number }[] = [];
    private flash: T.InstancedMesh;
    private flashMat: T.MeshBasicMaterial;
    private flames: Flame[] = [];
    private matrix = new T.Object3D();
    private distant = { value: 1 };
    private particleLimit = HIGH_CAP;
    private items: Puff[] = [];
    private rng = new Rng(53);
    private mesh: T.InstancedMesh;
    private shape: T.InstancedBufferAttribute;
    private style: T.InstancedBufferAttribute;
    private dirAttr: T.InstancedBufferAttribute;
    private wind: EnvironmentWind = createDefaultWind();
    private weather: Weather = 'clear';
    private gustClock = 0;
    private dustCount = 0;
    private uniforms = {
        uDistant: this.distant,
        uSmokeMap: { value: createFallbackSmokeTexture() as T.Texture },
        uFireMap: { value: createFallbackFireTexture() as T.Texture },
        uSun: { value: new T.Color() },
        uSky: { value: new T.Color() },
        uFogColor: { value: new T.Color() },
        uFogDensity: { value: 0.0008 },
        uSunDir: { value: new T.Vector3(-0.87, 0.26, 0.42) },
        uWindXZ: { value: new T.Vector2(1, 0) },
        uLight: { value: Array.from({ length: 9 }, () => new T.Vector4()) },
    };

    setDistant(far: number) {
        this.distant.value = 1 - 0.45 * far;
    }

    reduceParticles() {
        this.particleLimit = LOW_CAP;
        if (this.items.length > this.particleLimit) {
            this.items.length = this.particleLimit;
        }
    }

    get count() {
        return this.items.length;
    }

    /** 接收来自 SimWorld 的风场与天气。 */
    setWind(wind?: EnvironmentWind, weather?: Weather) {
        this.wind = wind ? wind : createDefaultWind();
        if (weather) this.weather = weather;
    }

    private async loadVfxAtlases(
        fallbackSmoke: T.Texture,
        fallbackFire: T.Texture,
        fallbackMuzzle: T.Texture,
    ): Promise<void> {
        try {
            const loader = new T.TextureLoader();
            const [smokeTex, fireTex, muzzleTex] = await Promise.all([
                loader.loadAsync('./art/vfx/smoke_atlas.png'),
                loader.loadAsync('./art/vfx/explosion_atlas.png'),
                loader.loadAsync('./art/vfx/muzzle_atlas.png'),
            ]);
            for (const tex of [smokeTex, fireTex, muzzleTex]) {
                tex.colorSpace = T.SRGBColorSpace;
                tex.wrapS = T.ClampToEdgeWrapping;
                tex.wrapT = T.ClampToEdgeWrapping;
                tex.minFilter = T.LinearFilter;
                tex.magFilter = T.LinearFilter;
                tex.generateMipmaps = false;
            }
            this.uniforms.uSmokeMap.value = smokeTex;
            this.uniforms.uFireMap.value = fireTex;
            this.flashMat.map = muzzleTex;
            this.flashMat.needsUpdate = true;
            fallbackSmoke.dispose();
            fallbackFire.dispose();
            fallbackMuzzle.dispose();
        } catch {
            // Keep procedural fallback textures if running in stripped unit environment
        }
    }

    constructor(scene: T.Scene, private lights: BattlefieldLight) {
        this.soil = new T.InstancedMesh(
            new T.DodecahedronGeometry(1, 0),
            new T.MeshStandardMaterial({ color: 0x6b5d49, flatShading: true, roughness: 0.96 }),
            1400,
        );
        this.soil.count = 0;
        this.soil.frustumCulled = false;
        scene.add(this.soil);

        const fallbackSmoke = this.uniforms.uSmokeMap.value;
        const fallbackFire = this.uniforms.uFireMap.value;
        const fallbackMuzzle = createFallbackMuzzleTexture();

        this.flashMat = new T.MeshBasicMaterial({
            map: fallbackMuzzle,
            color: 0xffffff,
            opacity: 1.0,
            transparent: true,
            depthWrite: false,
            blending: T.NormalBlending,
            side: T.DoubleSide,
        });
        this.flashMat.onBeforeCompile = s => {
            s.vertexShader =
                'attribute float aFrame;\nattribute float aAge;\nattribute float aFade;\nvarying vec2 vMuzzleUv0;\nvarying vec2 vMuzzleUv1;\nvarying float vFlameAge;\nvarying float vFlameFade;\n' +
                s.vertexShader.replace(
                    '#include <uv_vertex>',
                    '#include <uv_vertex>\n float mCol = floor(aFrame + 0.5);\n vec2 mBaseUv = clamp(vMapUv, vec2(0.015), vec2(0.985));\n vMuzzleUv0 = vec2((mCol + mBaseUv.x) / 8.0, (1.0 + mBaseUv.y) * 0.5);\n vMuzzleUv1 = vec2((mCol + mBaseUv.x) / 8.0, mBaseUv.y * 0.5);\n vFlameAge = aAge;\n vFlameFade = aFade;',
                );
            s.fragmentShader =
                'varying vec2 vMuzzleUv0;\nvarying vec2 vMuzzleUv1;\nvarying float vFlameAge;\nvarying float vFlameFade;\n' +
                s.fragmentShader.replace(
                    '#include <map_fragment>',
                    `#ifdef USE_MAP
                        vec4 m0 = texture2D( map, vMuzzleUv0 );
                        vec4 m1 = texture2D( map, vMuzzleUv1 );
                        vec4 sampledDiffuseColor = mix( m0, m1, smoothstep(0.12, 0.68, vFlameAge) );
                        // 19世纪黑火药暖橘金/赤金火舌：外缘深橙红(#d45c1e) → 核心亮暖金(#ffe4a0)，快速亮起 + 暖橙余烬衰减
                        float heat = clamp(sampledDiffuseColor.g * 0.62 + sampledDiffuseColor.b * 0.38, 0.0, 1.0);
                        float coreHot = smoothstep(0.54, 0.92, heat);
                        float sparkFlash = 0.90 + 0.22 * smoothstep(0.0, 0.12, vFlameAge) * (1.0 - smoothstep(0.28, 0.62, vFlameAge));
                        vec3 outerFlame = vec3(0.831, 0.361, 0.118) * 1.48; // #d45c1e 深橙红火缘
                        vec3 coreFlame = vec3(1.000, 0.894, 0.627) * 1.92;  // #ffe4a0 亮暖金核心
                        vec3 graded = mix(outerFlame, coreFlame, coreHot);
                        vec3 texDetail = mix(vec3(1.0), sampledDiffuseColor.rgb * 1.15, 0.35);
                        vec3 emberDecay = mix(vec3(1.0), vec3(0.86, 0.36, 0.11), smoothstep(0.46, 1.0, vFlameAge));
                        sampledDiffuseColor.rgb = graded * texDetail * sparkFlash * emberDecay;
                        sampledDiffuseColor.a = clamp(sampledDiffuseColor.a * 1.45, 0.0, 1.0) * vFlameFade;
                        diffuseColor *= sampledDiffuseColor;
                    #endif`,
                );
        };
        const plane = createCrossMuzzleGeometry();
        attribute(plane, 'aFrame', FLASH_CAP, 1);
        attribute(plane, 'aAge', FLASH_CAP, 1);
        attribute(plane, 'aFade', FLASH_CAP, 1);
        this.flash = new T.InstancedMesh(plane, this.flashMat, FLASH_CAP);
        this.flash.count = 0;
        this.flash.frustumCulled = false;
        this.flash.renderOrder = 10;
        scene.add(this.flash);

        this.ready = this.loadVfxAtlases(fallbackSmoke, fallbackFire, fallbackMuzzle);

        const g = new T.PlaneGeometry(1, 1);
        this.shape = attribute(g, 'aPuff', HIGH_CAP, 4);
        this.style = attribute(g, 'aStyle', HIGH_CAP, 4);
        this.dirAttr = attribute(g, 'aDir', HIGH_CAP, 2);
        const mat = new T.ShaderMaterial({
            uniforms: this.uniforms,
            transparent: true,
            depthWrite: false,
            side: T.DoubleSide,
            vertexShader: `
                attribute vec4 aPuff, aStyle;
                attribute vec2 aDir;
                uniform vec4 uLight[9];
                uniform vec3 uSunDir;
                uniform vec2 uWindXZ;
                varying vec2 v;
                varying vec3 style;
                varying vec2 vSunScreen;
                varying float fire, clearance, vDepth, vSize;
                void main() {
                    v = uv * 2.0 - 1.0;
                    style = aStyle.xyz;
                    float age = aStyle.x;
                    float k = aStyle.y;
                    vSize = aPuff.w;
                    clearance = (aPuff.y - aStyle.w) / max(0.05, aPuff.w) + position.x * viewMatrix[1][0] + position.y * viewMatrix[1][1];
                    vec4 mv = modelViewMatrix * vec4(aPuff.xyz, 1.0);
                    fire = 0.0;
                    for (int i = 0; i < 9; i++) {
                        vec3 d = aPuff.xyz - uLight[i].xyz;
                        fire += uLight[i].w / (2.5 + dot(d, d));
                    }
                    // 3D 体积烟云：初段顺射流微拉并撕开轮廓，中后段松弛成不规则翻滚立体云团；战线余烟顺风拉长成飘荡丝带
                    vec2 stretch = vec2(1.0);
                    if (k > 6.5 && k < 7.5) {
                        stretch = vec2(1.42 + age * 0.42, 0.88 + age * 0.14);
                    } else if (k > 1.5 && k < 2.5) {
                        float mRelax = smoothstep(0.02, 0.14, age);
                        stretch = mix(vec2(1.40, 0.84), vec2(1.08 + age * 0.14, 1.00 + age * 0.10), mRelax);
                    } else if (k > 2.5 && k < 3.5) {
                        float jRelax = smoothstep(0.025, 0.14, age);
                        stretch = mix(vec2(1.42, 0.86), vec2(1.08 + age * 0.14, 1.00 + age * 0.10), jRelax);
                    } else if (k > 5.5 && k < 6.5) {
                        stretch = vec2(1.12 + age * 0.28, 1.22 + age * 0.16);
                    } else if (k > 0.5 && k < 1.5) {
                        stretch = vec2(0.76, 1.58);
                    } else if (k > 9.5) {
                        stretch = vec2(1.26 + age * 0.24, 0.72 + age * 0.12);
                    }
                    if (k > 4.5 && k < 5.5) {
                        mv = modelViewMatrix * vec4(aPuff.xyz + vec3(position.x, 0.0, position.y) * aPuff.w, 1.0);
                    } else {
                        vec2 windScreen = (viewMatrix * vec4(uWindXZ.x, 0.0, uWindXZ.y, 0.0)).xy;
                        vec2 shotScreen = (viewMatrix * vec4(aDir.x, 0.0, aDir.y, 0.0)).xy;
                        float hasShot = step(0.1, length(aDir));
                        vec2 localPos;
                        if (hasShot > 0.5 && ((k > 1.5 && k < 3.5))) {
                            vec2 rawAxis = mix(shotScreen, windScreen, smoothstep(0.14, 0.56, age));
                            float axisLen = length(rawAxis);
                            vec2 fwdAxis = axisLen > 0.001 ? rawAxis / axisLen : vec2(1.0, 0.0);
                            vec2 sideAxis = vec2(-fwdAxis.y, fwdAxis.x);
                            // 初段前向偏置：烟流单向朝射击方向涌出不吞火舌，0.20s后居中翻滚融连成 3D 立体烟墙
                            float fwdBias = (k > 2.5 && k < 3.5 ? 0.30 : 0.34) * (1.0 - smoothstep(0.0, 0.20, age));
                            localPos = fwdAxis * ((position.x + fwdBias) * aPuff.w * stretch.x) + sideAxis * (position.y * aPuff.w * stretch.y);
                            localPos += windScreen * (smoothstep(0.12, 1.0, age) * aPuff.w * 0.58);
                        } else {
                            localPos = position.xy * aPuff.w * stretch;
                            if (k > 6.5 && k < 7.5) {
                                localPos += windScreen * (age * aPuff.w * 0.78);
                            } else if (k > 5.5 && k < 6.5) {
                                localPos += windScreen * (age * aPuff.w * 0.52);
                            }
                        }
                        mv.xy += localPos;
                        if (k > 3.5 && k < 4.5) {
                            // 将炽热爆心火球略微向镜头前微提，防止被同期暗灰烟云完全遮挡
                            mv.z += 0.85;
                        }
                    }
                    vSunScreen = normalize((viewMatrix * vec4(uSunDir, 0.0)).xy + vec2(0.001, 0.001));
                    vDepth = -mv.z;
                    gl_Position = projectionMatrix * mv;
                }
            `,
            fragmentShader: `
                uniform float uDistant, uFogDensity;
                uniform sampler2D uSmokeMap;
                uniform sampler2D uFireMap;
                uniform vec3 uSun, uSky, uFogColor;
                varying vec2 v, vSunScreen;
                varying vec3 style;
                varying float fire, clearance, vDepth, vSize;

                float vHash(vec2 p) {
                    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
                    p3 += dot(p3, p3.yzx + 33.33);
                    return fract((p3.x + p3.y) * p3.z);
                }

                float vNoise(vec2 p) {
                    vec2 i = floor(p);
                    vec2 f = fract(p);
                    vec2 u = f * f * (3.0 - 2.0 * f);
                    return mix(
                        mix(vHash(i), vHash(i + vec2(1.0, 0.0)), u.x),
                        mix(vHash(i + vec2(0.0, 1.0)), vHash(i + vec2(1.0, 1.0)), u.x),
                        u.y
                    );
                }

                // 4 个非对称分散球囊（彻底取消巨型中心正圆球，杜绝乒乓球/棉球外形）
                float volLobes(vec2 p, float phase) {
                    vec2 c0 = vec2(0.26 * cos(phase), 0.22 * sin(phase * 1.37));
                    vec2 c1 = vec2(-0.28 * cos(phase * 0.83 + 1.2), 0.20 * sin(phase * 1.19 + 2.1));
                    vec2 c2 = vec2(0.18 * sin(phase * 1.91 + 0.6), -0.26 * cos(phase * 0.97 + 1.5));
                    vec2 c3 = vec2(-0.14 * sin(phase * 1.43 + 2.4), -0.10 * cos(phase * 1.61 + 0.4));
                    float d0 = max(0.0, 1.0 - dot(p - c0, p - c0) / 0.30);
                    float d1 = max(0.0, 1.0 - dot(p - c1, p - c1) / 0.28);
                    float d2 = max(0.0, 1.0 - dot(p - c2, p - c2) / 0.26);
                    float d3 = max(0.0, 1.0 - dot(p - c3, p - c3) / 0.32);
                    return d0 * 0.56 + d1 * 0.54 + d2 * 0.50 + d3 * 0.52;
                }

                // 1024x1024 smoke_atlas: Q0/Q1 Cloud01/02, Q2 WispySmoke02, Q3 Explosion01-nofire
                vec2 smokeFrameUv(vec2 pt, float quadIdx, float frameIdx) {
                    float qx = mod(quadIdx, 2.0);
                    float qy = floor(quadIdx * 0.5);
                    float fx = mod(frameIdx, 4.0);
                    float fy = floor(frameIdx * 0.25);
                    float col = qx * 4.0 + fx;
                    float row = qy * 4.0 + fy;
                    vec2 luv = clamp(pt * 0.5 + 0.5, 0.036, 0.964);
                    return vec2((col + luv.x) / 8.0, (7.0 - row + luv.y) / 8.0);
                }

                vec4 sampleSmokeLoop(vec2 pt, float quadIdx, float fFloat) {
                    float f0 = floor(fFloat);
                    float f1 = mod(f0 + 1.0, 16.0);
                    vec4 s0 = texture2D(uSmokeMap, smokeFrameUv(pt, quadIdx, f0));
                    vec4 s1 = texture2D(uSmokeMap, smokeFrameUv(pt, quadIdx, f1));
                    return mix(s0, s1, fract(fFloat));
                }

                // 512x512 explosion_atlas: 4x4=16 frames (0..7 Explosion02, 8..15 Explosion00)
                vec2 expFrameUv(vec2 pt, float frameIdx) {
                    float col = mod(frameIdx, 4.0);
                    float row = floor(frameIdx * 0.25);
                    vec2 luv = clamp(pt * 0.5 + 0.5, 0.036, 0.964);
                    return vec2((col + luv.x) / 4.0, (3.0 - row + luv.y) / 4.0);
                }

                void main() {
                    float age = style.x, k = style.y, phase = style.z, r = length(v);

                    // 9 = 炽热飞散火星余烬
                    if (k > 8.5 && k < 9.5) {
                        float spark = (1.0 - smoothstep(0.04, 0.48, r)) * (1.0 - age * 0.85);
                        if (spark < 0.04) discard;
                        vec3 scol = mix(vec3(2.2, 1.25, 0.35), vec3(1.35, 0.35, 0.06), age);
                        gl_FragColor = vec4(scol, spark * uDistant);
                        return;
                    }

                    // 5 = 冲击波贴地扩环（克制低饱和尘环，绝不生成死白光圈）
                    if (k > 4.5 && k < 5.5) {
                        float ring = 1.0 - smoothstep(0.03, 0.14, abs(r - 0.78));
                        float ralpha = ring * (1.0 - age) * 0.16;
                        if (ralpha < 0.008) discard;
                        gl_FragColor = vec4(vec3(0.46, 0.38, 0.26), ralpha * uDistant);
                        return;
                    }

                    // 4 = 爆炸灼热橙红火球（Unity CC0 Explosion02/00 Flipbook 动画 + 克制 HDR 爆芯）
                    if (k > 3.5 && k < 4.5) {
                        float frot = phase * 2.1;
                        float fcs = cos(frot), fsn = sin(frot);
                        vec2 frv = vec2(v.x * fcs - v.y * fsn, v.x * fsn + v.y * fcs);
                        float baseF = mod(floor(phase * 7.0), 2.0) * 8.0;
                        float fFloat = clamp(age * 7.0, 0.0, 6.999);
                        float f0 = baseF + floor(fFloat);
                        float f1 = baseF + min(7.0, floor(fFloat) + 1.0);
                        vec4 ft0 = texture2D(uFireMap, expFrameUv(frv, f0));
                        vec4 ft1 = texture2D(uFireMap, expFrameUv(frv, f1));
                        vec4 fTex = mix(ft0, ft1, fract(fFloat));
                        float fHot = smoothstep(0.48, 0.92, fTex.g);
                        vec3 fcol = fTex.rgb * mix(vec3(1.22, 0.96, 0.78), vec3(2.05, 1.50, 1.02), fHot);
                        fcol = mix(fcol, fcol * vec3(0.88, 0.48, 0.25), smoothstep(0.55, 1.0, age));
                        float falpha = fTex.a * pow(clamp(1.0 - age, 0.0, 1.0), 1.25) * smoothstep(0.0, 0.05, age + 0.03);
                        if (falpha < 0.015) discard;
                        gl_FragColor = vec4(fcol, falpha * uDistant);
                        return;
                    }

                    float radialClip = 1.0 - smoothstep(0.76, 0.98, r);
                    if (radialClip < 0.005) discard;

                    // 1) 双层 Domain Warp（域扭曲涡旋）先撕碎圆形外框，再求 4 非对称 3D 体积球囊 + Ridged 高频湍流
                    mat2 fRot = mat2(0.80, -0.60, 0.60, 0.80);
                    vec2 drift = vec2(phase * 3.7 + age * 0.48 * cos(phase), -age * 1.25 + phase * 1.9);
                    vec2 wpBase = v * 2.6 + drift;
                    float wx = vNoise(wpBase) * 0.68 + vNoise(fRot * wpBase * 2.1 + vec2(7.3, 3.1)) * 0.32;
                    float wy = vNoise(wpBase + vec2(17.1, 9.4)) * 0.68 + vNoise(fRot * (wpBase + vec2(17.1, 9.4)) * 2.1 + vec2(4.1, 11.7)) * 0.32;
                    float warpAmp = (k > 6.5 && k < 7.5) ? 0.56 : 0.46;
                    vec2 wp = v + (vec2(wx, wy) - 0.5) * warpAmp;

                    vec2 hp1 = wp * 3.8 + drift * 1.3;
                    vec2 hp2 = fRot * hp1 * 2.08 + vec2(11.3, 7.1);
                    float n1 = vNoise(hp1);
                    float n2 = vNoise(hp2);
                    float ridge = 1.0 - abs(n1 * 2.0 - 1.0);
                    float turb = n1 * 0.46 + n2 * 0.30 + ridge * 0.24;

                    float erodeLo = (k > 6.5 && k < 7.5) ? 0.52 : 0.38;
                    float erodeHi = (k > 6.5 && k < 7.5) ? 0.96 : 0.84;
                    float erode = mix(erodeLo, erodeHi, smoothstep(0.16, 1.0, age));
                    float dHere = volLobes(wp, phase) - (1.0 - turb) * erode;

                    // 紧步长（0.11）沿太阳方向的 3D 体积自阴影偏移，雕刻锐利立体暗沟而非光滑球面
                    vec2 wpSun = wp + vSunScreen * 0.11;
                    float nSun = vNoise(wpSun * 3.8 + drift * 1.3);
                    float dSun = volLobes(wpSun, phase) - (1.0 - nSun) * erode;

                    float bulb = sqrt(max(0.04, 1.0 - min(0.96, dot(v, v))));
                    vec3 nView = normalize(vec3(v.x * 0.90, v.y * 0.90 + 0.24, bulb));
                    float domeLit = clamp(0.45 + dot(nView.xy, vSunScreen) * 0.44 + nView.y * 0.30 + bulb * 0.12, 0.0, 1.0);
                    float volRelief = clamp(0.48 + (dHere - dSun) * 1.85, 0.0, 1.0);

                    // 2) 内部流体卷曲纹理注入：采样略微内缩(rv * 0.82)的 Houdini 流体核心褶皱，
                    //    外轮廓由域扭曲 3D 体积场主导（零 PNG 贴纸切边），内部明暗丝缕与爆炸烟冠统一美术世界！
                    float rot = phase * 2.39996 + age * (0.34 * sin(phase * 3.17));
                    float cs = cos(rot), sn = sin(rot);
                    vec2 rv = vec2(v.x * cs - v.y * sn, v.x * sn + v.y * cs);
                    vec2 sunRot = vec2(vSunScreen.x * cs + vSunScreen.y * sn, -vSunScreen.x * sn + vSunScreen.y * cs);
                    float startF = floor(mod(phase * 17.0, 16.0));

                    float edge;
                    float finalLit;
                    float burstTexA = 0.0;
                    if (k > 5.5 && k < 6.5) {
                        // 榴弹落地/空爆烟冠：保留震撼的 Explosion01-nofire 深炭灰菜花雕塑，外缘柔化去边并中后期自然融为同源 3D 体积烟
                        float burstT = smoothstep(0.0, 0.11, age) * 0.42 + age * 0.58;
                        float eFloat = clamp(3.8 + burstT * 11.2, 3.8, 14.999);
                        float ef0 = floor(eFloat);
                        float ef1 = min(15.0, ef0 + 1.0);
                        vec4 es0 = texture2D(uSmokeMap, smokeFrameUv(rv, 3.0, ef0));
                        vec4 es1 = texture2D(uSmokeMap, smokeFrameUv(rv, 3.0, ef1));
                        vec4 texC = mix(es0, es1, fract(eFloat));
                        float texASun = texture2D(uSmokeMap, smokeFrameUv(rv + sunRot * 0.08, 3.0, ef0)).a;
                        burstTexA = texC.a;

                        float morphVol = smoothstep(0.28, 0.82, age);
                        float texEdge = pow(clamp(texC.a, 0.0, 1.0), 0.74) * smoothstep(0.0, 0.34, dHere + 0.36);
                        float volEdge = smoothstep(0.0, 0.68, dHere);
                        edge = mix(texEdge, volEdge, morphVol) * radialClip;

                        float texLit = smoothstep(0.18, 0.82, dot(nView.xy, vSunScreen) * 0.54 + nView.y * 0.48 + (texC.a - texASun) * 2.3 + 0.08);
                        float foldLit = clamp(texLit * 0.52 + smoothstep(0.18, 0.92, texC.r) * 0.48, 0.0, 1.0);
                        float procLit = clamp(domeLit * 0.24 + volRelief * 0.76, 0.0, 1.0);
                        finalLit = mix(foldLit, procLit, morphVol);
                    } else if (k > 6.5 && k < 7.5) {
                        // 战线持久飘散烟带：域扭曲 3D 体积场 + 内缩 WispySmoke02 高频拉丝镂空（零圆网球/零 PNG 硬框）
                        float wFloat = mod(startF + age * 11.0, 16.0);
                        vec2 rvIn = rv * 0.84;
                        vec4 texC = sampleSmokeLoop(rvIn, 2.0, wFloat);
                        float texASun = texture2D(uSmokeMap, smokeFrameUv(rvIn + sunRot * 0.08, 2.0, floor(wFloat))).a;
                        float volEdge = smoothstep(0.02, 0.76, dHere) * radialClip;
                        edge = volEdge * mix(0.42, clamp(pow(texC.a, 0.88) * 1.18, 0.0, 1.0), 0.64);

                        float texRelief = clamp(0.48 + (texC.a - texASun) * 2.3, 0.0, 1.0);
                        float foldLum = smoothstep(0.16, 0.90, texC.r);
                        finalLit = clamp(domeLit * 0.22 + volRelief * 0.34 + texRelief * 0.18 + foldLum * 0.26, 0.0, 1.0);
                    } else if (k > 1.5 && k < 3.5) {
                        // 步兵枪烟 & 火炮炮烟：域扭曲 3D 体积球场外缘 + 内缩 Cloud01/02→WispySmoke02 流体涡旋细节
                        float cQuad = floor(mod(phase * 13.0, 2.0));
                        float cFloat = mod(startF + age * 10.5, 16.0);
                        vec2 rvIn = rv * 0.82;
                        vec4 cloudS = sampleSmokeLoop(rvIn, cQuad, cFloat);
                        float wispMix = smoothstep(0.32, 0.78, age);
                        vec4 texC = wispMix > 0.01
                            ? mix(cloudS, texture2D(uSmokeMap, smokeFrameUv(rvIn, 2.0, floor(cFloat))), wispMix)
                            : cloudS;
                        float sunQ = wispMix > 0.55 ? 2.0 : cQuad;
                        float texASun = texture2D(uSmokeMap, smokeFrameUv(rvIn + sunRot * 0.08, sunQ, floor(cFloat))).a;

                        float volEdge = smoothstep(0.0, 0.64, dHere) * radialClip;
                        float fluidCarve = mix(0.56, 0.36 + 0.82 * texC.a, 0.50 + wispMix * 0.32);
                        edge = volEdge * clamp(fluidCarve, 0.0, 1.0);

                        float texRelief = clamp(0.48 + (texC.a - texASun) * 2.4, 0.0, 1.0);
                        float foldLum = smoothstep(0.16, 0.90, texC.r);
                        finalLit = clamp(domeLit * 0.24 + volRelief * 0.34 + texRelief * 0.18 + foldLum * 0.24, 0.0, 1.0);
                    } else {
                        // 行军尘土(0) / 实心弹着弹泥土柱(1) / 血雾(8)：纯域扭曲 3D 体积云
                        edge = smoothstep(0.02, 0.64, dHere) * radialClip;
                        finalLit = clamp(domeLit * 0.30 + volRelief * 0.70, 0.0, 1.0);
                    }
                    if (edge < 0.006) discard;

                    // 压实黑火药冷灰暗沟，彻底告别“白棉球/剃须泡沫”发粉发白感
                    vec3 litDye = vec3(0.94, 0.92, 0.88);
                    vec3 shadeDye = vec3(0.22, 0.25, 0.30);
                    if (k < 0.5) {
                        litDye = vec3(0.62, 0.54, 0.38);
                        shadeDye = vec3(0.32, 0.27, 0.19);
                    } else if (k < 1.5) {
                        litDye = vec3(0.64, 0.52, 0.36);
                        shadeDye = vec3(0.28, 0.20, 0.12);
                    } else if (k < 2.5) {
                        litDye = mix(vec3(0.95, 0.91, 0.84), vec3(0.84, 0.83, 0.80), smoothstep(0.04, 0.85, age));
                        shadeDye = mix(vec3(0.24, 0.25, 0.28), vec3(0.34, 0.35, 0.38), age);
                    } else if (k < 3.5) {
                        litDye = mix(vec3(0.92, 0.90, 0.86), vec3(0.82, 0.83, 0.82), smoothstep(0.08, 0.72, age));
                        shadeDye = mix(vec3(0.18, 0.21, 0.26), vec3(0.29, 0.32, 0.36), smoothstep(0.08, 0.72, age));
                    } else if (k > 5.5 && k < 6.5) {
                        float crownAge = smoothstep(0.02, 0.48, age);
                        litDye = mix(vec3(0.50, 0.48, 0.46), vec3(0.74, 0.74, 0.73), crownAge);
                        shadeDye = mix(vec3(0.09, 0.09, 0.10), vec3(0.30, 0.32, 0.36), crownAge);
                    } else if (k > 6.5 && k < 7.5) {
                        litDye = mix(vec3(0.91, 0.90, 0.87), vec3(0.84, 0.85, 0.84), age);
                        shadeDye = mix(vec3(0.26, 0.29, 0.34), vec3(0.36, 0.38, 0.42), age);
                    } else if (k > 9.5) {
                        // 10 = 撞飞弹跳/落地低空棕赭土尘
                        litDye = vec3(0.68, 0.54, 0.35);
                        shadeDye = vec3(0.34, 0.25, 0.15);
                    } else if (k > 7.5) {
                        litDye = vec3(0.68, 0.12, 0.10);
                        shadeDye = vec3(0.34, 0.05, 0.05);
                    }

                    vec3 effSky = ((k > 0.5 && k < 1.5) || k > 9.5)
                        ? mix(uSky, vec3(0.80, 0.72, 0.60), 0.55)
                        : (k > 5.5 && k < 6.5)
                          ? mix(uSky, vec3(0.52, 0.54, 0.58), 0.48)
                          : mix(uSky, vec3(0.66, 0.70, 0.74), 0.36);
                    vec3 col = mix(shadeDye * effSky, litDye * uSun, finalLit);

                    // 炮口/枪口初燃内散射微光 + 爆炸烟冠底部贴地火球反照 + 实时邻近火光 3D 体积透射
                    if (k > 5.5 && k < 6.5 && age < 0.09 && v.y < -0.15) {
                        float underGlow = (1.0 - age / 0.09) * smoothstep(-0.15, -0.78, v.y) * max(burstTexA, edge);
                        col += vec3(0.85, 0.28, 0.04) * underGlow;
                    } else if (k > 2.5 && k < 3.5 && age < 0.07) {
                        float coreHeat = (1.0 - age / 0.07) * edge * (1.0 - smoothstep(0.0, 0.56, r));
                        col += vec3(0.78, 0.32, 0.07) * coreHeat;
                    } else if (k > 1.5 && k < 2.5 && age < 0.048) {
                        float coreHeat = (1.0 - age / 0.048) * edge * (1.0 - smoothstep(0.0, 0.58, r));
                        col += vec3(0.82, 0.38, 0.10) * coreHeat;
                    }
                    col += vec3(1.0, 0.42, 0.10) * min(fire * 0.058, 0.42) * edge;

                    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vDepth * vDepth);
                    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 0.78));

                    // 厚重立体 3D 云团 + 随风撕裂淡散（保留战场红蓝阵列与军旗清晰可读）
                    float baseOpacity = 0.44;
                    float ageFade = pow(1.0 - smoothstep(0.10, 1.0, age), 1.46);
                    if (k < 0.5) {
                        baseOpacity = 0.18;
                        ageFade = pow(clamp(1.0 - age, 0.0, 1.0), 1.95);
                    } else if (k < 1.5) {
                        baseOpacity = 0.34;
                        ageFade = pow(clamp(1.0 - age, 0.0, 1.0), 1.75);
                    } else if (k < 2.5) {
                        baseOpacity = 0.70;
                        ageFade = pow(1.0 - smoothstep(0.12, 1.0, age), 1.52);
                    } else if (k < 3.5) {
                        baseOpacity = 0.78;
                        ageFade = pow(1.0 - smoothstep(0.14, 1.0, age), 1.48);
                    } else if (k > 5.5 && k < 6.5) {
                        baseOpacity = 0.92;
                        ageFade = pow(1.0 - smoothstep(0.14, 1.0, age), 1.42);
                    } else if (k > 6.5 && k < 7.5) {
                        baseOpacity = 0.36;
                        ageFade = pow(1.0 - smoothstep(0.08, 1.0, age), 1.26);
                    } else if (k > 9.5) {
                        baseOpacity = 0.44;
                        ageFade = pow(clamp(1.0 - age, 0.0, 1.0), 1.65);
                    } else if (k > 7.5) {
                        baseOpacity = 0.44;
                        ageFade = pow(clamp(1.0 - age, 0.0, 1.0), 1.8);
                    }

                    float spawnRamp = (k > 1.5 && k < 2.5)
                        ? smoothstep(0.003, 0.018, age)
                        : smoothstep(0.0, 0.035, age + 0.02);
                    float alpha = edge * ageFade * baseOpacity * spawnRamp;
                    alpha *= smoothstep(0.01, 0.22, clearance);
                    alpha *= 1.0 - smoothstep(0.76, 0.98, max(abs(v.x), abs(v.y)));
                    if (alpha < 0.006) discard;
                    gl_FragColor = vec4(col, alpha * uDistant);
                }
            `,
        });
        this.mesh = new T.InstancedMesh(g, mat, HIGH_CAP);
        this.mesh.count = 0;
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 8;
        scene.add(this.mesh);
    }

    private add(
        x: number,
        y: number,
        z: number,
        kind: number,
        size: number,
        life: number,
        vx: number,
        vy: number,
        vz: number,
        drag = 0.6,
        priority = 1,
        dirX = 0,
        dirZ = 0,
    ) {
        if (this.items.length >= this.particleLimit) {
            let victim = -1;
            let lowestScore = priority * 2.0 + 0.5;
            for (let i = 0; i < this.items.length; i++) {
                const it = this.items[i];
                if (it.priority > priority) continue;
                const ageFrac = it.age / Math.max(0.01, it.life);
                const score = it.priority * 2.0 - ageFrac * 2.4;
                if (score < lowestScore) {
                    lowestScore = score;
                    victim = i;
                }
            }
            if (victim < 0) return;
            this.items[victim] = {
                x,
                y,
                z,
                vx,
                vy,
                vz,
                dirX,
                dirZ,
                drag,
                life,
                age: 0,
                size,
                kind,
                seed: this.rng.next() * 14,
                floor: terrainHeight(x, z),
                priority,
            };
            return;
        }
        this.items.push({
            x,
            y,
            z,
            vx,
            vy,
            vz,
            dirX,
            dirZ,
            drag,
            life,
            age: 0,
            size,
            kind,
            seed: this.rng.next() * 14,
            floor: terrainHeight(x, z),
            priority,
        });
    }

    bulletImpact(x: number, y: number, z: number, hit: boolean) {
        const n = hit ? 2 : 1;
        for (let i = 0; i < n; i++) {
            this.add(
                x,
                y,
                z,
                hit ? 8 : 1,
                hit ? 0.34 : 0.65,
                hit ? 0.24 : 0.38,
                (this.rng.next() - 0.5) * 2.0,
                0.7 + this.rng.next() * 0.9,
                (this.rng.next() - 0.5) * 1.9,
                1.6,
                0,
            );
        }
    }

    /** 榴弹高抛飞行时只释放零星燃烬火花，绝不在直线轨迹上留下等距白灰珠串 */
    shellTrail(x: number, y: number, z: number, vx: number, vy: number, vz: number) {
        const r = () => this.rng.next();
        if (r() < 0.7) {
            this.add(
                x + (r() - 0.5) * 0.2,
                y + (r() - 0.5) * 0.14,
                z + (r() - 0.5) * 0.2,
                9,
                0.16 + r() * 0.1,
                0.18 + r() * 0.12,
                -vx * 0.08 + (r() - 0.5) * 2.2,
                -vy * 0.06 + 0.5,
                -vz * 0.08 + (r() - 0.5) * 2.2,
                0.7,
                3,
            );
        }
    }

    /** 榴弹落地等待引信时滋滋冒稀疏丝烟与火星 */
    shellFuse(x: number, y: number, z: number) {
        const r = () => this.rng.next();
        if (r() < 0.55) {
            this.add(x, y + 0.16, z, 9, 0.28 + r() * 0.14, 0.28 + r() * 0.18, (r() - 0.5) * 3.2, 1.8 + r() * 2.2, (r() - 0.5) * 3.2, 0.6, 3);
        }
        if (r() < 0.35) {
            this.add(
                x + (r() - 0.5) * 0.3,
                y + 0.18,
                z + (r() - 0.5) * 0.3,
                6,
                0.55 + r() * 0.35,
                1.1 + r() * 0.7,
                (r() - 0.5) * 0.6,
                0.85 + r() * 0.6,
                (r() - 0.5) * 0.6,
                0.9,
                2,
            );
        }
    }

    /** 实心弹贴地高速滚跳时擦起的低平碎尘 */
    roundSkim(x: number, y: number, z: number, dx: number, dy: number) {
        const r = () => this.rng.next();
        if (r() < 0.45) {
            this.add(
                x + (r() - 0.5) * 0.28,
                y + 0.16 + r() * 0.28,
                z + (r() - 0.5) * 0.28,
                1,
                0.56 + r() * 0.36,
                0.75 + r() * 0.5,
                dx * 1.4 + (r() - 0.5) * 0.9,
                0.7 + r() * 0.9,
                dy * 1.4 + (r() - 0.5) * 0.9,
                1.35,
                2,
            );
        }
    }

    /** 近距霰弹开火：克制扇形火舌与近距冲击浓烟 */
    canisterBlast(e: BattleEvent) {
        const x = toX(e.x);
        const z = toZ(e.y);
        const y = terrainHeight(x, z);
        const r = () => this.rng.next();
        const mx = x + e.dx * 1.65;
        const mz = z + e.dy * 1.65;
        this.lights.flash(mx, y, mz, true);
        const ang = Math.atan2(e.dy, e.dx);
        for (let i = 0; i < 4; i++) {
            const spread = ang + (i - 1.5) * 0.13 + (r() - 0.5) * 0.06;
            if (this.flames.length < FLASH_CAP) {
                this.flames.push({
                    x: mx,
                    y: y + 1.04,
                    z: mz,
                    angle: -spread,
                    age: 0,
                    size: 2.15 + r() * 0.50,
                    life: 0.115 + r() * 0.025,
                    frame: this.rng.int(4, 7),
                });
            }
        }
        for (let i = 0; i < 12; i++) {
            const sa = ang + (r() - 0.5) * 0.36;
            const spd = 7.0 + r() * 10.5;
            this.add(mx, y + 0.95, mz, 9, 0.26 + r() * 0.16, 0.28 + r() * 0.18, Math.cos(sa) * spd, 0.35 + (r() - 0.3) * 1.8, Math.sin(sa) * spd, 1.2, 3);
        }
        this.add(mx + e.dx * 0.75, y + 1.0, mz + e.dy * 0.75, 4, 1.15, 0.14, e.dx * 3.8, 0.18, e.dy * 3.8, 2.2, 3);
        for (let i = 0; i < 9; i++) {
            const sa = ang + (r() - 0.5) * 0.40;
            const spd = 6.5 + r() * 7.8;
            this.add(mx, y + 0.95, mz, 3, 1.25 + r() * 0.85, 10.0 + r() * 4.5, Math.cos(sa) * spd, 0.25 + r() * 0.42, Math.sin(sa) * spd, 2.0, 2, e.dx, e.dy);
        }
    }

    /** 榴弹空爆/落地爆裂：饱满炽橙火球（4.15）+ 6 片火焰瓣 + 紧密融聚冲天深炭灰立体烟冠（9.5~14s 慢慢淡散） */
    shellBurst(e: BattleEvent) {
        const x = toX(e.x);
        const z = toZ(e.y);
        const y = terrainHeight(x, z);
        const r = () => this.rng.next();
        this.lights.flash(x, y + 0.7, z, true);
        this.add(x, y + 1.15, z, 4, 4.15, 0.42, 0, 1.8, 0, 1.1, 4);
        this.add(x, y + 0.18, z, 5, 5.2, 0.46, 0, 0, 0, 0, 4);
        const petalCount = 6;
        for (let i = 0; i < petalCount; i++) {
            const a = (i / petalCount) * Math.PI * 2 + r() * 0.5;
            const spd = 2.4 + r() * 3.0;
            this.add(
                x + Math.cos(a) * 0.45,
                y + 0.75 + r() * 0.75,
                z + Math.sin(a) * 0.45,
                4,
                2.15 + r() * 0.65,
                0.32 + r() * 0.10,
                Math.cos(a) * spd,
                2.0 + r() * 2.4,
                Math.sin(a) * spd,
                1.4,
                4,
            );
        }
        // 浓厚升腾深炭灰爆炸蘑菇烟冠：高耸顶盖 + 紧抱腰柱，与底部炽橙火球清晰分层
        for (let i = 0; i < 9; i++) {
            const a = r() * Math.PI * 2;
            const rad = 0.06 + r() * 0.38;
            this.add(
                x + Math.cos(a) * rad,
                y + 2.20 + r() * 1.65,
                z + Math.sin(a) * rad,
                6,
                2.65 + r() * 1.10,
                10.5 + r() * 4.0,
                Math.cos(a) * (0.38 + r() * 0.65),
                4.2 + r() * 2.4,
                Math.sin(a) * (0.38 + r() * 0.65),
                1.24,
                3,
            );
        }
        for (let i = 0; i < 7; i++) {
            const a = r() * Math.PI * 2;
            const rad = 0.10 + r() * 0.44;
            this.add(
                x + Math.cos(a) * rad,
                y + 1.05 + r() * 0.85,
                z + Math.sin(a) * rad,
                6,
                2.25 + r() * 0.85,
                10.0 + r() * 3.8,
                Math.cos(a) * (0.58 + r() * 0.85),
                2.2 + r() * 1.5,
                Math.sin(a) * (0.58 + r() * 0.85),
                1.32,
                3,
            );
        }
        for (let i = 0; i < 3; i++) {
            this.add(
                x + (r() - 0.5) * 0.85,
                y + 0.35 + i * 0.40,
                z + (r() - 0.5) * 0.85,
                1,
                0.76 + r() * 0.38,
                2.0 + r() * 1.0,
                (r() - 0.5) * 0.8,
                1.6 + r() * 1.1,
                (r() - 0.5) * 0.8,
                1.25,
                3,
            );
        }
        for (let i = 0; i < 22; i++) {
            const a = r() * Math.PI * 2;
            const spd = 3.5 + r() * 8.2;
            this.add(x, y + 0.65, z, 9, 0.28 + r() * 0.20, 0.56 + r() * 0.44, Math.cos(a) * spd, 3.0 + r() * 5.2, Math.sin(a) * spd, 0.52, 3);
        }
        for (let i = 0; i < 12 && this.clods.length < 1400; i++) {
            const a = r() * Math.PI * 2;
            const spd = 1.8 + r() * 5.8;
            this.clods.push({ x, y: y + 0.22, z, vx: Math.cos(a) * spd, vy: 3.4 + r() * 5.2, vz: Math.sin(a) * spd, age: 0, s: 0.04 + r() * 0.07 });
        }
    }

    /** 士兵撞飞落地/弹跳溅起的低空棕赭土尘（3~5 个短寿径向扩散尘团 + 少量碎土块，严格限流） */
    knockDustPuff(e: BattleEvent) {
        const x = toX(e.x);
        const z = toZ(e.y);
        const y = terrainHeight(x, z);
        const r = () => this.rng.next();
        const pressure = this.items.length / Math.max(1, this.particleLimit);
        const puffCount = pressure > 0.90 ? 2 : pressure > 0.75 ? 3 : 3 + this.rng.int(0, 2);
        const dirLen = Math.hypot(e.dx, e.dy);
        const biasX = dirLen > 0.05 ? (e.dx / dirLen) * 0.55 : 0;
        const biasZ = dirLen > 0.05 ? (e.dy / dirLen) * 0.55 : 0;
        for (let i = 0; i < puffCount; i++) {
            const ang = (i / puffCount) * Math.PI * 2 + (r() - 0.5) * 0.8;
            const radial = 1.05 + r() * 1.35;
            this.add(
                x + Math.cos(ang) * (0.12 + r() * 0.24),
                y + 0.14 + r() * 0.14,
                z + Math.sin(ang) * (0.12 + r() * 0.24),
                10,
                0.56 + r() * 0.34,
                0.55 + r() * 0.35,
                Math.cos(ang) * radial + biasX,
                0.52 + r() * 0.62,
                Math.sin(ang) * radial + biasZ,
                2.1,
                1,
            );
        }
        const clodCount = pressure > 0.85 ? 1 : 2 + this.rng.int(0, 1);
        for (let i = 0; i < clodCount && this.clods.length < 1380; i++) {
            const ang = r() * Math.PI * 2;
            const spd = 0.8 + r() * 1.9;
            this.clods.push({
                x,
                y: y + 0.10,
                z,
                vx: Math.cos(ang) * spd + biasX,
                vy: 1.45 + r() * 1.65,
                vz: Math.sin(ang) * spd + biasZ,
                age: 0,
                s: 0.024 + r() * 0.032,
            });
        }
    }

    event(e: BattleEvent) {
        if (e.type === 'burst') {
            this.shellBurst(e);
            return;
        }
        if (e.type === 'shell') {
            const x = toX(e.x);
            const z = toZ(e.y);
            const y = terrainHeight(x, z);
            const r = () => this.rng.next();
            for (let i = 0; i < 6 && this.clods.length < 1400; i++) {
                const spd = 1.0 + r() * 2.8;
                this.clods.push({ x, y: y + 0.1, z, vx: e.dx * spd + (r() - 0.5) * 2.0, vy: 2.0 + r() * 3.0, vz: e.dy * spd + (r() - 0.5) * 2.0, age: 0, s: 0.035 + r() * 0.065 });
            }
            this.add(x, y + 0.3, z, 6, 1.05, 2.6, 0, 0.85, 0, 1.0, 2);
            return;
        }
        if (e.type === 'dust') {
            this.knockDustPuff(e);
            return;
        }
        if (e.type !== 'impact' && e.type !== 'bounce' && e.type !== 'fire') return;

        const x = toX(e.x);
        const z = toZ(e.y);
        const y = terrainHeight(x, z);
        const r = () => this.rng.next();

        if (e.type === 'impact' || e.type === 'bounce') {
            const bounce = e.type === 'bounce';
            const nClods = bounce ? 10 : 14;
            for (let i = 0; i < nClods && this.clods.length < 1400; i++) {
                const speed = 1.5 + r() * 5.4;
                this.clods.push({
                    x,
                    y: y + 0.16,
                    z,
                    vx: e.dx * speed + (r() - 0.5) * 3.0,
                    vy: (bounce ? 4.0 : 4.8) + r() * 5.4,
                    vz: e.dy * speed + (r() - 0.5) * 3.0,
                    age: 0,
                    s: 0.045 + r() * 0.075,
                });
            }
            // 克制扬尘土柱
            const colCount = bounce ? 6 : 8;
            for (let i = 0; i < colCount; i++) {
                const t = i / colCount;
                this.add(
                    x + e.dx * t * 1.0 + (r() - 0.5) * 0.32,
                    y + 0.28 + t * (bounce ? 2.4 : 3.2),
                    z + e.dy * t * 1.0 + (r() - 0.5) * 0.32,
                    1,
                    (bounce ? 0.92 : 1.15) * (0.88 + (1 - t * 0.35) * r()),
                    2.4 + r() * 1.5,
                    e.dx * (1.2 + r()) + (r() - 0.5) * 0.75,
                    (bounce ? 1.7 : 2.3) + r() * 1.3,
                    e.dy * (1.2 + r()) + (r() - 0.5) * 0.75,
                    1.25,
                    3,
                );
            }
            return;
        }

        // e.type === 'fire'
        const gun = e.explosive;
        // 步兵滑膛枪黄金齐肩枪口高度 y+1.72、枪尖前伸 1.82u（兼顾 360° 侧视与 28° 俯视南北齐射！）
        const mx = x + e.dx * (gun ? 2.05 : 1.82);
        const mz = z + e.dy * (gun ? 1.98 : 1.82);
        this.lights.flash(mx, y + (gun ? 1.0 : 1.65), mz, gun);
        if (this.flames.length < FLASH_CAP) {
            const ang = -Math.atan2(e.dy, e.dx);
            this.flames.push({
                x: mx,
                y: y + (gun ? 1.08 : 1.72),
                z: mz,
                angle: ang,
                age: 0,
                // 步兵枪口焰 1.35x 震撼强化 + 0.135s–0.170s 清晰齐射火光长墙
                size: gun ? 3.65 + r() * 0.65 : 1.78 + r() * 0.46,
                life: gun ? 0.165 + r() * 0.030 : 0.135 + r() * 0.035,
                frame: gun ? this.rng.int(4, 7) : this.rng.int(0, 3),
            });
        }

        const aheadX = e.x + e.dx * (gun ? 175 : 58);
        const aheadY = e.y + e.dy * (gun ? 175 : 58);
        const cell =
            Math.min(63, Math.max(0, Math.floor((aheadY / HEIGHT) * 64))) * 128 +
            Math.min(127, Math.max(0, Math.floor((aheadX / WIDTH) * 128)));
        this.density[cell] = Math.min(20, this.density[cell] + (gun ? 2.4 : 0.95));

        if (gun) {
            // 火炮发射：炮口前冲灼热爆芯 + 16 团沿炮口方向高速前冲的浓白厚重炮烟柱（11.0~15.5s 慢慢淡去）
            this.add(mx + e.dx * 0.72, y + 1.06, mz + e.dy * 0.72, 4, 1.15, 0.14, e.dx * 5.2, 0.15, e.dy * 5.2, 2.2, 4);
            for (let i = 0; i < 12; i++) {
                this.add(
                    mx + e.dx * 0.55,
                    y + 1.04,
                    mz + e.dy * 0.55,
                    9,
                    0.22 + r() * 0.16,
                    0.28 + r() * 0.18,
                    e.dx * (6.8 + r() * 9.8) + (r() - 0.5) * 2.8,
                    0.5 + r() * 1.9,
                    e.dy * (6.8 + r() * 9.8) + (r() - 0.5) * 2.8,
                    1.05,
                    3,
                );
            }
            const tx = -e.dy;
            const tz = e.dx;
            // 炮口咽喉锚定段（6 团高阻力驻留云头）：从 0.90 起步，高阻力留驻炮口前方防止炮烟整个飞脱
            for (let i = 0; i < 6; i++) {
                const fwd = 0.90 + r() * 1.55;
                const lat = (r() - 0.5) * 0.72;
                const spd = 2.2 + r() * 2.2;
                this.add(
                    mx + e.dx * fwd + tx * lat,
                    y + 0.88 + (r() - 0.35) * 0.32,
                    mz + e.dy * fwd + tz * lat,
                    3,
                    1.20 + r() * 0.48,
                    11.5 + r() * 4.0,
                    e.dx * spd + tx * (r() - 0.5) * 0.8,
                    0.20 + r() * 0.36,
                    e.dy * spd + tz * (r() - 0.5) * 0.8,
                    3.10,
                    3,
                    e.dx,
                    e.dy,
                );
            }
            // 前冲渐变射流炮烟柱（12 团近慢远快+梯度阻力）：连续覆盖 1.45~9.5m 绝不出现中段裸草断层
            const coneCount = 12;
            for (let i = 0; i < coneCount; i++) {
                const u = (i + r() * 0.55) / coneCount;
                const forward = 1.45 + u * 3.80;
                const lateralSpread = (0.28 + u * 1.38) * (r() - 0.5);
                const speed = (4.6 + u * 4.8) * (0.88 + r() * 0.22);
                const puffDrag = 2.55 - u * 0.48;
                this.add(
                    mx + e.dx * forward + tx * lateralSpread,
                    y + 0.92 + u * 0.46 + (r() - 0.4) * 0.30,
                    mz + e.dy * forward + tz * lateralSpread,
                    3,
                    (1.42 + u * 0.98) * (0.88 + r() * 0.22),
                    12.0 + r() * 4.5,
                    e.dx * speed + tx * lateralSpread * 0.65,
                    0.20 + r() * 0.36,
                    e.dy * speed + tz * lateralSpread * 0.65,
                    puffDrag,
                    3,
                    e.dx,
                    e.dy,
                );
            }
            // 炮阵随风缓慢跨野飘散余烟（3 团，14~19s 慢慢淡散）
            for (let i = 0; i < 3; i++) {
                const fwd = 1.8 + r() * 3.2;
                const lat = (r() - 0.5) * 1.65;
                this.add(
                    mx + e.dx * fwd + tx * lat,
                    y + 0.98 + r() * 0.55,
                    mz + e.dy * fwd + tz * lat,
                    7,
                    1.75 + r() * 0.65,
                    14.0 + r() * 5.0,
                    e.dx * (1.2 + r() * 0.8) + tx * (r() - 0.5) * 0.45,
                    0.16 + r() * 0.14,
                    e.dy * (1.2 + r() * 0.8) + tz * (r() - 0.5) * 0.45,
                    1.15,
                    3,
                    e.dx,
                    e.dy,
                );
            }
        } else {
            // 步兵单枪齐射：紧随橘金火舌之后沿枪管方向定向前喷的浓白/暖灰黑火药团烟（先定向前冲再随风飘散）
            const tx = -e.dy;
            const tz = e.dx;
            const pressure = this.items.length / Math.max(1, this.particleLimit);
            // 少量黑火药余烬火星沿射向飞出，强化 19 世纪燧发枪火墙质感
            if (pressure < 0.78 && r() < 0.34) {
                const sparkSpd = 7.5 + r() * 6.5;
                this.add(
                    mx + e.dx * 0.45,
                    y + 1.70 + (r() - 0.5) * 0.18,
                    mz + e.dy * 0.45,
                    9,
                    0.18 + r() * 0.10,
                    0.14 + r() * 0.10,
                    e.dx * sparkSpd + tx * (r() - 0.5) * 2.0,
                    0.35 + r() * 1.1,
                    e.dy * sparkSpd + tz * (r() - 0.5) * 2.0,
                    1.35,
                    2,
                );
            }
            const count = pressure < 0.80 ? 3 : 2;
            for (let i = 0; i < count; i++) {
                const stepU = i / Math.max(1, count - 1);
                const fwd = 1.02 + stepU * 0.96 + r() * 0.34;
                const lat = (r() - 0.5) * (0.34 + stepU * 0.62);
                const speed = 6.2 + stepU * 4.2 + r() * 2.2;
                const puffDrag = 1.85 - stepU * 0.32;
                this.add(
                    mx + e.dx * fwd + tx * lat,
                    y + 1.66 + (r() - 0.42) * 0.32,
                    mz + e.dy * fwd + tz * lat,
                    2,
                    0.76 + stepU * 0.44 + r() * 0.40,
                    9.0 + r() * 4.2,
                    e.dx * speed + tx * (r() - 0.5) * 0.95,
                    0.16 + r() * 0.24,
                    e.dy * speed + tz * (r() - 0.5) * 0.95,
                    puffDrag,
                    2,
                    e.dx,
                    e.dy,
                );
            }
            // 协同生出的战线久留跨河飘散烟带（13.5~19.5s 随风缓缓淡去）
            if (r() < (pressure > 0.82 ? 0.16 : 0.36)) {
                const fwd = 1.55 + r() * 2.1;
                const lat = (r() - 0.5) * 1.65;
                this.add(
                    mx + e.dx * fwd + tx * lat,
                    y + 0.92 + r() * 0.52,
                    mz + e.dy * fwd + tz * lat,
                    7,
                    1.65 + r() * 0.68,
                    13.5 + r() * 6.0,
                    e.dx * (1.4 + r() * 0.9) + tx * (r() - 0.5) * 0.40,
                    0.14 + r() * 0.16,
                    e.dy * (1.4 + r() * 0.9) + tz * (r() - 0.5) * 0.40,
                    0.72,
                    2,
                    e.dx,
                    e.dy,
                );
            }
        }
    }

    update(units: Soldier[], dt: number) {
        const o = this.matrix;
        this.gustClock += dt;

        this.clods = this.clods.filter(p => p.age < 4);
        this.clods.forEach((p, i) => {
            p.age += dt;
            p.vy -= dt * 13;
            p.x += p.vx * dt;
            p.z += p.vz * dt;
            const floor = terrainHeight(p.x, p.z) + p.s;
            p.y = Math.max(floor, p.y + p.vy * dt);
            if (p.y === floor) {
                p.vx = p.vz = p.vy = 0;
            }
            o.position.set(p.x, p.y, p.z);
            o.rotation.set(p.age * 0.5, i, p.age);
            o.scale.setScalar(p.s * Math.min(1, 4 - p.age));
            o.updateMatrix();
            this.soil.setMatrixAt(i, o.matrix);
        });
        this.soil.count = this.clods.length;
        upload(this.soil.instanceMatrix, this.soil.count);

        this.flames = this.flames.filter(p => p.age < p.life);
        const frames = this.flash.geometry.getAttribute('aFrame') as T.InstancedBufferAttribute;
        const ages = this.flash.geometry.getAttribute('aAge') as T.InstancedBufferAttribute;
        const fades = this.flash.geometry.getAttribute('aFade') as T.InstancedBufferAttribute;
        this.flames.forEach((p, i) => {
            const t = p.age / p.life;
            // 快速亮起 (0..0.12) → 峰值明焰维持 (0.12..0.48) → 暖橙余烬收缩淡出 (0.48..1.0)
            const pulse =
                t < 0.12
                    ? 0.78 + (t / 0.12) * 0.34
                    : t < 0.48
                      ? 1.12 - ((t - 0.12) / 0.36) * 0.12
                      : Math.max(0.52, 1.0 - ((t - 0.48) / 0.52) * 0.46);
            o.position.set(p.x, p.y, p.z);
            o.rotation.set(0, p.angle, 0);
            const aspect = p.size > 2.6 ? 0.72 : 0.74;
            o.scale.set(p.size * pulse, p.size * aspect * pulse, p.size * aspect * pulse);
            o.updateMatrix();
            this.flash.setMatrixAt(i, o.matrix);
            frames.setX(i, p.frame);
            ages.setX(i, t);
            const fade =
                t < 0.08
                    ? 0.72 + (t / 0.08) * 0.28
                    : t < 0.48
                      ? 1.0
                      : Math.pow(Math.max(0, (1 - t) / 0.52), 0.80);
            fades.setX(i, fade);
            p.age += dt;
        });
        this.flash.count = this.flames.length;
        upload(this.flash.instanceMatrix, this.flash.count);
        upload(frames, this.flash.count);
        upload(ages, this.flash.count);
        upload(fades, this.flash.count);

        // 全局风场平流计算（带阵风正弦扰动）
        const wLen = Math.hypot(this.wind.dirX, this.wind.dirY) || 1;
        const wNx = this.wind.dirX / wLen;
        const wNz = this.wind.dirY / wLen;
        const gust = 1 + this.wind.gustiness * 0.45 * Math.sin(this.gustClock * 0.7);
        const windSpeed = this.wind.speed * SCALE * 0.78 * gust;
        const windVx = wNx * windSpeed;
        const windVz = wNz * windSpeed;
        this.uniforms.uWindXZ.value.set(wNx, wNz);

        // 128x64 齐射浓度网格：14.5s 半衰期（雾天 19s），优雅生出跨河漫卷、久久慢淡的战地硝烟薄带
        const decay = Math.exp(-dt / (this.weather === 'fog' ? 19.0 : 14.5));
        for (let i = 0; i < this.density.length; i++) {
            const den = (this.density[i] *= decay);
            if (den > 1.00 && this.items.length < this.particleLimit * 0.88 && this.rng.next() < dt * Math.min(1.9, den * 0.24)) {
                const gx = ((i % 128) + 0.15 + this.rng.next() * 0.7) * (WIDTH / 128);
                const gy = (Math.floor(i / 128) + 0.15 + this.rng.next() * 0.7) * (HEIGHT / 64);
                const x = toX(gx);
                const z = toZ(gy);
                this.add(
                    x,
                    terrainHeight(x, z) + 0.96 + this.rng.next() * 0.96,
                    z,
                    7,
                    1.68 + Math.min(1.15, den * 0.14),
                    14.0 + Math.min(6.0, den * 0.35),
                    windVx * 1.38 + (this.rng.next() - 0.5) * 0.42,
                    0.18 + this.rng.next() * 0.18,
                    windVz * 1.38 + (this.rng.next() - 0.5) * 0.42,
                    0.22,
                    2,
                );
            }
        }

        // 行军尘土（严格限流，绝不抢占前线余烟与炮火粒子配额）
        const dustBudgetScale = this.dustCount > this.particleLimit * 0.14 ? 0.0 : this.items.length > this.particleLimit * 0.45 ? 0.22 : 0.85;
        const r = () => this.rng.next();
        const emitDt = Math.min(dt, 0.05) * dustBudgetScale;
        if (emitDt > 0) {
            for (let idx = 0; idx < units.length; idx++) {
                const u = units[idx];
                if (u.hp <= 0 || !u.moving) continue;
                const horse = u.kind === 'cuirassier';
                const rate = horse ? 2.8 : u.pose === 'run' ? 1.35 : 0.52;
                if (r() > emitDt * rate) continue;
                const speed = Math.max(1, Math.hypot(u.vx, u.vy));
                const offset = horse ? 1.2 : 0.37;
                const x = toX(u.x) - (u.vx / speed) * offset + (r() - 0.5) * 0.32;
                const z = toZ(u.y) - (u.vy / speed) * offset;
                this.add(
                    x,
                    terrainHeight(x, z) + 0.08 + r() * 0.16,
                    z,
                    horse ? 1 : 0,
                    horse ? 1.15 : u.pose === 'run' ? 0.74 : 0.48,
                    1.0 + r() * (horse ? 1.0 : 0.65),
                    windVx * 0.4 - (u.vx / speed) * 0.36,
                    horse ? 0.42 : u.pose === 'run' ? 0.28 : 0.14,
                    windVz * 0.4 + 0.14,
                    0.8,
                    0,
                );
            }
        }

        const atmo = getAtmosphereState();
        const isDarkTheme = atmo.mode === 'eldritch_eclipse' || atmo.mode === 'abyssal_fog';
        if (isDarkTheme) {
            this.uniforms.uSun.value.setHex(0x9fb8b4);
            this.uniforms.uSky.value.setHex(0x28343c);
        } else {
            this.uniforms.uSun.value.copy(atmo.sunColor).lerp(new T.Color(0xffffff), 0.32);
            this.uniforms.uSky.value.copy(atmo.skyColor).lerp(new T.Color(0xa6b2bc), 0.24);
        }
        this.uniforms.uFogColor.value.copy(atmo.fogColor);
        this.uniforms.uFogDensity.value =
            atmo.mode === 'fog' ? 0.0044 : atmo.mode === 'storm' ? 0.0029 : atmo.mode === 'eldritch_eclipse' ? 0.00215 : 0.00078;
        this.uniforms.uSunDir.value.copy(atmo.sunDirection);
        this.lights.flashes.forEach((l, i) => this.uniforms.uLight.value[i].set(l.position.x, l.position.y, l.position.z, l.intensity));

        let dusts = 0;
        for (let i = this.items.length - 1; i >= 0; i--) {
            const p = this.items[i];
            p.age += dt;
            if (p.age >= p.life) {
                this.items[i] = this.items[this.items.length - 1];
                this.items.pop();
                continue;
            }
            if (p.kind === 0) dusts++;

            if (p.kind === 9) {
                p.vy -= 11.5 * dt;
                p.vx *= Math.exp(-p.drag * dt);
                p.vz *= Math.exp(-p.drag * dt);
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                p.z += p.vz * dt;
                const fl = terrainHeight(p.x, p.z) + 0.06;
                if (p.y < fl) {
                    p.y = fl;
                    p.vy = Math.abs(p.vy) * 0.35;
                    p.vx *= 0.6;
                    p.vz *= 0.6;
                }
            } else {
                const dFac = Math.exp(-p.drag * dt);
                const advectMul = p.kind === 7 ? 1.48 : 1.0;
                p.vx = p.vx * dFac + (windVx * advectMul - p.vx) * Math.min(1, dt * 0.92);
                p.vz = p.vz * dFac + (windVz * advectMul - p.vz) * Math.min(1, dt * 0.92);
                if (p.kind === 2 || p.kind === 3 || p.kind === 6 || p.kind === 7) {
                    // 战后厚烟随风缓缓抬升拉散并慢慢淡去，暴露阵线旗帜与火枪刺刀轮廓
                    p.vy = p.vy * Math.exp(-dt * 0.65) + 0.12 * dt;
                } else if (p.kind === 10) {
                    // 撞飞落地尘土：初段轻扬后迅速贴地减缓消散
                    p.vy *= Math.exp(-dt * 2.4);
                }
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                p.z += p.vz * dt;
            }
        }
        this.dustCount = dusts;

        const shapeArr = this.shape.array as Float32Array;
        const styleArr = this.style.array as Float32Array;
        const dirArr = this.dirAttr.array as Float32Array;
        const count = this.items.length;
        for (let i = 0; i < count; i++) {
            const p = this.items[i];
            const t = p.age / p.life;
            // 3D 体积烟云膨开曲线：初段紧凑利落不吞火舌，随后丰满膨开融成厚重 3D 翻滚云团并慢慢淡去
            const grow =
                p.kind === 4
                    ? 0.92 + Math.pow(t, 0.40) * 0.56
                    : p.kind === 5
                      ? 0.25 + Math.pow(t, 0.55) * 1.45
                      : p.kind === 9
                        ? 1.0 - t * 0.6
                        : p.kind === 3
                          ? 0.50 + Math.pow(t, 0.38) * 2.25
                          : p.kind === 2
                            ? 0.26 + Math.pow(t, 0.42) * 1.92
                            : p.kind === 7
                              ? 0.72 + Math.pow(t, 0.46) * 1.72
                              : p.kind === 6
                                ? 0.94 + Math.pow(t, 0.35) * 1.68
                                : p.kind === 1
                                  ? 0.65 + t * 1.45
                                  : p.kind === 10
                                    ? 0.46 + Math.pow(t, 0.45) * 1.48
                                    : 0.48 + t * 1.55;
            const i4 = i * 4;
            shapeArr[i4] = p.x;
            shapeArr[i4 + 1] = p.y;
            shapeArr[i4 + 2] = p.z;
            shapeArr[i4 + 3] = p.size * grow;

            styleArr[i4] = t;
            styleArr[i4 + 1] = p.kind;
            styleArr[i4 + 2] = p.seed;
            styleArr[i4 + 3] = p.floor;

            const i2 = i * 2;
            dirArr[i2] = p.dirX;
            dirArr[i2 + 1] = p.dirZ;
        }
        this.mesh.count = count;
        upload(this.shape, count);
        upload(this.style, count);
        upload(this.dirAttr, count);
    }

    reset() {
        this.clods = [];
        this.flames = [];
        this.flash.count = this.soil.count = 0;
        this.density.fill(0);
        this.items.length = 0;
        this.mesh.count = 0;
        this.dustCount = 0;
        this.rng.state = 53;
    }
}
