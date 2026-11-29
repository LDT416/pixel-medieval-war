import * as T from 'three';
import { WIDTH, HEIGHT } from '../../sim/maps';
import type { Soldier, BattleEvent, EnvironmentWind, Weather } from '../../sim/arenaTypes';
import { createDefaultWind } from '../../sim/schema/worldWindows';
import { Rng } from '../../sim/rng';
import { attribute, upload } from './spriteAtlas';
import { toX, toZ, terrainHeight, SCALE } from './terrain3d';
import { getAtmosphereState, type BattlefieldLight } from './lightingPresets';

const HIGH_CAP = 3000;
const LOW_CAP = 1400;

/**
 * kind 说明：
 * 0 = 行军尘土（暖土灰）
 * 1 = 实心弹触地/跳弹高耸泥土柱
 * 2 = 步兵枪口黑火药初烟与轻薄拉丝余烟（Kenney CC0 丝雾图集）
 * 3 = 火炮发射锥形初烟与随风消散炮烟（Kenney CC0 丝雾图集）
 * 4 = 爆炸灼热橙红火球（收敛尺寸防过曝）
 * 5 = 贴地扩散冲击波圆环（克制尘环，仅用于榴弹爆炸）
 * 6 = 榴弹落地/爆炸上升烟云（迅速转薄随风散去）
 * 7 = 战线低空随风漂浮的若隐若现薄烟带（Kenney CC0 柔絮图集 + 轻纱曲线）
 * 8 = 血雾与近距霰弹血尘冲击
 * 9 = 飞散炽热火星余烬（Additive 高光）
 */
type Puff = {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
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
            const u = ((x % 32) + 0.5) / 32;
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
    private wind: EnvironmentWind = createDefaultWind();
    private weather: Weather = 'clear';
    private gustClock = 0;
    private dustCount = 0;
    private uniforms = {
        uDistant: this.distant,
        uSmokeMap: { value: createFallbackSmokeTexture() as T.Texture },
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

    private async loadVfxAtlases(fallbackSmoke: T.Texture, fallbackMuzzle: T.Texture): Promise<void> {
        try {
            const loader = new T.TextureLoader();
            const [smokeTex, muzzleTex] = await Promise.all([
                loader.loadAsync('./art/vfx/smoke_atlas.png'),
                loader.loadAsync('./art/vfx/muzzle_atlas.png'),
            ]);
            smokeTex.colorSpace = T.SRGBColorSpace;
            smokeTex.wrapS = T.ClampToEdgeWrapping;
            smokeTex.wrapT = T.ClampToEdgeWrapping;
            smokeTex.minFilter = T.LinearMipmapLinearFilter;
            smokeTex.magFilter = T.LinearFilter;
            smokeTex.generateMipmaps = true;
            this.uniforms.uSmokeMap.value = smokeTex;
            fallbackSmoke.dispose();

            muzzleTex.colorSpace = T.SRGBColorSpace;
            muzzleTex.wrapS = T.ClampToEdgeWrapping;
            muzzleTex.wrapT = T.ClampToEdgeWrapping;
            muzzleTex.minFilter = T.LinearFilter;
            muzzleTex.magFilter = T.LinearFilter;
            muzzleTex.generateMipmaps = false;
            this.flashMat.map = muzzleTex;
            this.flashMat.needsUpdate = true;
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
        const fallbackMuzzle = createFallbackMuzzleTexture();

        this.flashMat = new T.MeshBasicMaterial({
            map: fallbackMuzzle,
            color: 0xffffff,
            opacity: 1.0,
            transparent: true,
            depthWrite: false,
            blending: T.AdditiveBlending,
            side: T.DoubleSide,
        });
        this.flashMat.onBeforeCompile = s => {
            s.vertexShader =
                'attribute float aFrame;\nattribute float aFade;\nvarying float vFlameFade;\n' +
                s.vertexShader.replace(
                    '#include <uv_vertex>',
                    '#include <uv_vertex>\n vMapUv.x = (vMapUv.x + aFrame) / 4.0;\n vFlameFade = aFade;',
                );
            s.fragmentShader =
                'varying float vFlameFade;\n' +
                s.fragmentShader.replace(
                    '#include <map_fragment>',
                    '#include <map_fragment>\n diffuseColor.rgb *= vec3(2.35, 1.72, 1.05) * vFlameFade;\n diffuseColor.a *= vFlameFade;',
                );
        };
        const plane = new T.PlaneGeometry(1, 1);
        plane.translate(0.5, 0, 0);
        attribute(plane, 'aFrame', 768, 1);
        attribute(plane, 'aFade', 768, 1);
        this.flash = new T.InstancedMesh(plane, this.flashMat, 768);
        this.flash.count = 0;
        this.flash.frustumCulled = false;
        this.flash.renderOrder = 9;
        scene.add(this.flash);

        this.ready = this.loadVfxAtlases(fallbackSmoke, fallbackMuzzle);

        const g = new T.PlaneGeometry(1, 1);
        this.shape = attribute(g, 'aPuff', HIGH_CAP, 4);
        this.style = attribute(g, 'aStyle', HIGH_CAP, 4);
        const mat = new T.ShaderMaterial({
            uniforms: this.uniforms,
            transparent: true,
            depthWrite: false,
            side: T.DoubleSide,
            vertexShader: `
                attribute vec4 aPuff, aStyle;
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
                    // 战线余烟(7)、枪烟(2)与炮烟(3)随风向缓缓水平拉丝拉伸；泥土柱(1)竖直高耸
                    vec2 stretch = vec2(1.0);
                    if (k > 6.5 && k < 7.5) {
                        stretch = vec2(2.65 + age * 1.45, 0.64 + age * 0.08);
                    } else if (k > 1.5 && k < 2.5) {
                        stretch = vec2(1.55 + age * 1.15, 0.82 + age * 0.06);
                    } else if (k > 2.5 && k < 3.5) {
                        stretch = vec2(1.48 + age * 1.05, 0.88 + age * 0.08);
                    } else if (k > 5.5 && k < 6.5) {
                        stretch = vec2(1.25 + age * 0.75, 1.05 + age * 0.12);
                    } else if (k > 0.5 && k < 1.5) {
                        stretch = vec2(0.76, 1.58);
                    }
                    if (k > 4.5 && k < 5.5) {
                        mv = modelViewMatrix * vec4(aPuff.xyz + vec3(position.x, 0.0, position.y) * aPuff.w, 1.0);
                    } else {
                        vec2 windScreen = (viewMatrix * vec4(uWindXZ.x, 0.0, uWindXZ.y, 0.0)).xy;
                        vec2 localPos = position.xy * aPuff.w * stretch;
                        if ((k > 6.5 && k < 7.5) || (k > 1.5 && k < 3.5) || (k > 5.5 && k < 6.5)) {
                            localPos += windScreen * (age * aPuff.w * 0.62);
                        }
                        mv.xy += localPos;
                    }
                    vSunScreen = normalize((viewMatrix * vec4(uSunDir, 0.0)).xy + vec2(0.001, 0.001));
                    vDepth = -mv.z;
                    gl_Position = projectionMatrix * mv;
                }
            `,
            fragmentShader: `
                uniform float uDistant, uFogDensity;
                uniform sampler2D uSmokeMap;
                uniform vec3 uSun, uSky, uFogColor;
                varying vec2 v, vSunScreen;
                varying vec3 style;
                varying float fire, clearance, vDepth, vSize;

                float pHash(vec2 p) {
                    p = fract(p * vec2(127.1, 311.7));
                    p += dot(p, p + 34.45);
                    return fract(p.x * p.y);
                }

                vec2 smokeTileUv(vec2 pt, float tileIdx) {
                    float colIdx = mod(tileIdx, 2.0);
                    float rowIdx = floor(tileIdx * 0.5);
                    vec2 luv = clamp(pt * 0.5 + 0.5, 0.012, 0.988);
                    return vec2((colIdx + luv.x) * 0.5, (1.0 - rowIdx + luv.y) * 0.5);
                }

                void main() {
                    float age = style.x, k = style.y, phase = style.z, r = length(v);

                    // 9 = 炽热飞散火星余烬
                    if (k > 8.5) {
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

                    // 4 = 爆炸灼热橙红火球（R5-07：高通透炽橙边缘靠透明消溶，零暗红描边圆饼感）
                    if (k > 3.5 && k < 4.5) {
                        float frot = phase * 2.1;
                        float fcs = cos(frot), fsn = sin(frot);
                        vec2 frv = vec2(v.x * fcs - v.y * fsn, v.x * fsn + v.y * fcs);
                        float texFire = texture2D(uSmokeMap, smokeTileUv(frv * 1.15, floor(mod(phase * 11.0, 2.0)))).a;
                        float rad = r - texFire * 0.36 + 0.09 * sin(6.0 * v.x + phase) * cos(6.0 * v.y - phase);
                        float core = (1.0 - smoothstep(0.12, 0.62, rad)) * (0.48 + 0.52 * texFire);
                        float heat = clamp(1.0 - smoothstep(0.05, 0.50, rad), 0.0, 1.0);
                        vec3 hot = vec3(2.10, 1.35, 0.52);
                        vec3 mid = vec3(1.65, 0.72, 0.16);
                        vec3 rim = vec3(1.45, 0.55, 0.10);
                        vec3 fcol = mix(rim, mix(mid, hot, smoothstep(0.38, 0.88, heat)), clamp(1.0 - age * 0.78, 0.0, 1.0));
                        float falpha = pow(clamp(core, 0.0, 1.0), 1.32) * pow(clamp(1.0 - age, 0.0, 1.0), 1.45);
                        if (falpha < 0.015) discard;
                        gl_FragColor = vec4(fcol, falpha * uDistant);
                        return;
                    }

                    // 对每个烟团做独立随机旋转 + 随寿命缓缓轻转，在局部坐标下采样 Kenney CC0 柔絮图集
                    float rot = phase * 2.39996 + age * (0.28 * sin(phase * 3.17));
                    float cs = cos(rot), sn = sin(rot);
                    vec2 rv = vec2(v.x * cs - v.y * sn, v.x * sn + v.y * cs);
                    float tileIdx = floor(mod(phase * 13.0, 4.0));
                    if (k > 6.5 && k < 7.5 && age > 0.35) {
                        // 战线飘浮薄烟在消散期更多采用稀疏拉丝的 2/3 号瓦片
                        tileIdx = 2.0 + floor(mod(phase * 7.0, 2.0));
                    }
                    vec2 atlasUv = smokeTileUv(rv, tileIdx);
                    float texA = texture2D(uSmokeMap, atlasUv).a;
                    // 沿太阳屏幕投影方向微偏采样一次，构成极柔和的流体云丝自阴影明暗层次
                    vec2 sunRot = vec2(vSunScreen.x * cs + vSunScreen.y * sn, -vSunScreen.x * sn + vSunScreen.y * cs);
                    float texASun = texture2D(uSmokeMap, smokeTileUv(rv + sunRot * 0.09, tileIdx)).a;

                    float radialClip = 1.0 - smoothstep(0.74, 0.98, r);
                    float isClodPlume = step(0.5, k) * step(k, 1.5);

                    float edge;
                    if (isClodPlume > 0.5) {
                        // 实心弹着弹泥土柱：高羽化灰褐扬尘，杜绝深巧克力色椭球团
                        float grain = (pHash(floor(v * 26.0) + floor(phase * 12.0)) - 0.5) * 0.12;
                        edge = smoothstep(0.14, 0.82, texA + grain) * radialClip;
                    } else {
                        // 黑火药硝烟：极柔和羽化丝雾边缘，后期混入轻盈风向拉丝纹理呈现空气飘带感
                        float wispBand = mix(1.0, 0.72 + 0.28 * sin(v.y * 6.4 + v.x * 2.1 + phase * 3.0), smoothstep(0.14, 0.65, age) * step(1.5, k));
                        edge = pow(clamp(texA, 0.0, 1.0), 0.82) * wispBand * radialClip;
                    }
                    if (edge < 0.006) discard;

                    // 柔和立体明暗：依据纹理局部凸起坡度与球面法向平滑过渡
                    float relief = clamp((texA - texASun) * 2.4 + 0.5, 0.0, 1.0);
                    float nz = sqrt(max(0.08, 1.0 - min(0.92, r * r)));
                    vec3 nView = normalize(vec3(v.x * 0.85, v.y * 0.85 + 0.18, nz));
                    float sunLit = clamp(dot(nView.xy, vSunScreen) * 0.46 + nView.y * 0.30 + relief * 0.38, 0.0, 1.0);
                    float smoothLit = smoothstep(0.08, 0.92, sunLit);

                    vec3 litDye = vec3(0.96, 0.95, 0.91);
                    vec3 shadeDye = vec3(0.68, 0.68, 0.67);
                    if (k < 0.5) {
                        litDye = vec3(0.62, 0.54, 0.38);
                        shadeDye = vec3(0.40, 0.35, 0.25);
                    } else if (k < 1.5) {
                        litDye = vec3(0.66, 0.58, 0.46);
                        shadeDye = vec3(0.42, 0.37, 0.30);
                    } else if (k < 2.5) {
                        litDye = mix(vec3(0.97, 0.96, 0.93), vec3(0.90, 0.90, 0.88), age);
                        shadeDye = mix(vec3(0.70, 0.69, 0.67), vec3(0.64, 0.64, 0.63), age);
                    } else if (k < 3.5) {
                        litDye = mix(vec3(0.96, 0.95, 0.91), vec3(0.84, 0.85, 0.86), smoothstep(0.08, 0.65, age));
                        shadeDye = mix(vec3(0.62, 0.63, 0.64), vec3(0.56, 0.57, 0.59), smoothstep(0.08, 0.65, age));
                    } else if (k > 5.5 && k < 6.5) {
                        litDye = mix(vec3(0.48, 0.45, 0.42), vec3(0.68, 0.66, 0.64), age);
                        shadeDye = mix(vec3(0.28, 0.26, 0.26), vec3(0.44, 0.43, 0.43), age);
                    } else if (k > 6.5 && k < 7.5) {
                        litDye = mix(vec3(0.96, 0.95, 0.92), vec3(0.90, 0.90, 0.88), age);
                        shadeDye = mix(vec3(0.70, 0.69, 0.67), vec3(0.64, 0.64, 0.63), age);
                    } else if (k > 7.5) {
                        litDye = vec3(0.68, 0.12, 0.10);
                        shadeDye = vec3(0.34, 0.05, 0.05);
                    }

                    // 中性化背阴天光染色，彻底避免树荫草地上呈现偏冷青色水渍霜斑
                    vec3 effSky = (k > 0.5 && k < 1.5)
                        ? mix(uSky, vec3(0.82, 0.74, 0.62), 0.65)
                        : mix(uSky, vec3(0.86, 0.85, 0.82), 0.56);
                    vec3 col = mix(shadeDye * effSky, litDye * uSun, smoothLit);
                    // 炮烟刚爆发的瞬间极克制暖橙微光反照（age < 0.09）
                    if (k > 2.5 && k < 3.5 && age < 0.09) {
                        float coreHeat = (1.0 - age / 0.09) * texA * (1.0 - smoothstep(0.0, 0.65, r));
                        col += vec3(0.55, 0.22, 0.06) * coreHeat;
                    }
                    col += vec3(0.75, 0.26, 0.06) * min(fire * 0.032, 0.24) * edge;

                    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vDepth * vDepth);
                    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 0.78));

                    // R5-07 两段式消散轻纱曲线：
                    // - baseOpacity 保持 0.22~0.34 区间（开火初态清晰可见不糊人）
                    // - 中后期按 pow(1.0 - age, 2.35) 平滑跌落成 0.04~0.12 的若隐若现淡灰白薄雾
                    float baseOpacity = 0.25;
                    float ageFade = pow(clamp(1.0 - age, 0.0, 1.0), 2.35);
                    if (k < 0.5) {
                        baseOpacity = 0.15;
                        ageFade = pow(clamp(1.0 - age, 0.0, 1.0), 2.0);
                    } else if (k < 1.5) {
                        baseOpacity = 0.22;
                        ageFade = pow(clamp(1.0 - age, 0.0, 1.0), 1.85);
                    } else if (k < 2.5) {
                        baseOpacity = 0.31;
                    } else if (k < 3.5) {
                        baseOpacity = 0.34;
                    } else if (k > 5.5 && k < 6.5) {
                        baseOpacity = 0.32;
                    } else if (k > 6.5 && k < 7.5) {
                        baseOpacity = 0.27;
                    } else if (k > 7.5) {
                        baseOpacity = 0.38;
                        ageFade = pow(clamp(1.0 - age, 0.0, 1.0), 1.8);
                    }

                    float alpha = edge * ageFade * baseOpacity * smoothstep(0.0, 0.04, age + 0.02);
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
    ) {
        if (this.items.length >= this.particleLimit) {
            if (priority <= 1) return;
            let victim = -1;
            let lowestPrio = priority;
            for (let i = 0; i < this.items.length; i++) {
                if (this.items[i].priority < lowestPrio) {
                    lowestPrio = this.items[i].priority;
                    victim = i;
                    if (lowestPrio === 0) break;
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

    /** 近距霰弹开火：克制扇形火舌与近距冲击轻烟 */
    canisterBlast(e: BattleEvent) {
        const x = toX(e.x);
        const z = toZ(e.y);
        const y = terrainHeight(x, z);
        const r = () => this.rng.next();
        const mx = x + e.dx * 1.65;
        const mz = z + e.dy * 1.65;
        this.lights.flash(mx, y, mz, true);
        const ang = Math.atan2(e.dy, e.dx);
        for (let i = 0; i < 3; i++) {
            const spread = ang + (i - 1) * 0.14 + (r() - 0.5) * 0.08;
            if (this.flames.length < 768) {
                this.flames.push({
                    x: mx,
                    y: y + 1.04,
                    z: mz,
                    angle: -spread,
                    age: 0,
                    size: 1.45 + r() * 0.35,
                    life: 0.09 + r() * 0.02,
                    frame: this.rng.int(0, 3),
                });
            }
        }
        for (let i = 0; i < 10; i++) {
            const sa = ang + (r() - 0.5) * 0.36;
            const spd = 6.5 + r() * 9.5;
            this.add(mx, y + 0.95, mz, 9, 0.24 + r() * 0.16, 0.26 + r() * 0.18, Math.cos(sa) * spd, 0.35 + (r() - 0.3) * 1.8, Math.sin(sa) * spd, 1.2, 3);
        }
        this.add(mx + e.dx * 0.7, y + 1.0, mz + e.dy * 0.7, 4, 0.72, 0.10, e.dx * 2.6, 0.18, e.dy * 2.6, 2.2, 3);
        for (let i = 0; i < 7; i++) {
            const sa = ang + (r() - 0.5) * 0.42;
            const spd = 3.8 + r() * 5.2;
            this.add(mx, y + 0.95, mz, 3, 0.95 + r() * 0.75, 4.5 + r() * 2.4, Math.cos(sa) * spd, 0.28 + r() * 0.45, Math.sin(sa) * spd, 1.7, 2);
        }
    }

    /** 榴弹空爆/落地爆裂：克制中心火球（2.4~2.8）+ 5 片碎裂火焰瓣（1.3~1.9），0.25s 内迅速转入轻盈上升烟柱 */
    shellBurst(e: BattleEvent) {
        const x = toX(e.x);
        const z = toZ(e.y);
        const y = terrainHeight(x, z);
        const r = () => this.rng.next();
        this.lights.flash(x, y + 0.7, z, true);
        // 收敛中心炽热火球（2.40）+ 低饱和贴地冲击波环
        this.add(x, y + 0.95, z, 4, 2.40, 0.21, 0, 1.4, 0, 1.2, 4);
        this.add(x, y + 0.18, z, 5, 4.4, 0.44, 0, 0, 0, 0, 4);
        // 5 片碎裂火焰瓣（1.30~1.70，0.15~0.22s 快燃快收）
        const petalCount = 5;
        for (let i = 0; i < petalCount; i++) {
            const a = (i / petalCount) * Math.PI * 2 + r() * 0.55;
            const spd = 1.8 + r() * 2.4;
            this.add(
                x + Math.cos(a) * 0.50,
                y + 0.65 + r() * 0.60,
                z + Math.sin(a) * 0.50,
                4,
                1.30 + r() * 0.40,
                0.15 + r() * 0.07,
                Math.cos(a) * spd,
                1.5 + r() * 2.0,
                Math.sin(a) * spd,
                1.45,
                4,
            );
        }
        // 轻盈上升爆炸烟云（快速涌起并随风转薄散开）
        for (let i = 0; i < 12; i++) {
            const a = r() * Math.PI * 2;
            const rad = r() * 1.15;
            this.add(
                x + Math.cos(a) * rad,
                y + 0.65 + r() * 0.95,
                z + Math.sin(a) * rad,
                6,
                1.45 + r() * 1.1,
                5.4 + r() * 3.0,
                Math.cos(a) * (0.9 + r() * 1.5),
                1.5 + r() * 2.0,
                Math.sin(a) * (0.9 + r() * 1.5),
                1.15,
                3,
            );
        }
        // 爆炸底部的克制灰褐扬尘微柱
        for (let i = 0; i < 3; i++) {
            this.add(
                x + (r() - 0.5) * 1.1,
                y + 0.35 + i * 0.40,
                z + (r() - 0.5) * 1.1,
                1,
                0.72 + r() * 0.38,
                1.6 + r() * 0.9,
                (r() - 0.5) * 0.9,
                1.6 + r() * 1.1,
                (r() - 0.5) * 0.9,
                1.25,
                3,
            );
        }
        // 四散飞舞的炽热火星余烬
        for (let i = 0; i < 14; i++) {
            const a = r() * Math.PI * 2;
            const spd = 3.2 + r() * 7.8;
            this.add(x, y + 0.6, z, 9, 0.26 + r() * 0.18, 0.52 + r() * 0.42, Math.cos(a) * spd, 2.8 + r() * 5.0, Math.sin(a) * spd, 0.54, 3);
        }
        // 细碎炸飞土屑（不再撒大颗深褐巧克力豆）
        for (let i = 0; i < 12 && this.clods.length < 1400; i++) {
            const a = r() * Math.PI * 2;
            const spd = 1.8 + r() * 5.8;
            this.clods.push({ x, y: y + 0.22, z, vx: Math.cos(a) * spd, vy: 3.4 + r() * 5.2, vz: Math.sin(a) * spd, age: 0, s: 0.04 + r() * 0.07 });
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
        const mx = x + e.dx * (gun ? 1.95 : 1.26);
        const mz = z + e.dy * (gun ? 1.85 : 1.18);
        this.lights.flash(mx, y, mz, gun);
        if (this.flames.length < 768) {
            const ang = -Math.atan2(e.dy, e.dx);
            // 步兵枪口焰 0.76~0.95 / 0.08~0.095s；火炮单主火舌 1.75~2.05 / 0.105~0.12s
            const musketFrames = [0, 1, 3];
            const cannonFrames = [1, 2];
            this.flames.push({
                x: mx,
                y: y + (gun ? 1.08 : 1.04),
                z: mz,
                angle: ang,
                age: 0,
                size: gun ? 1.75 + r() * 0.30 : 0.76 + r() * 0.19,
                life: gun ? 0.105 + r() * 0.015 : 0.080 + r() * 0.015,
                frame: gun ? cannonFrames[this.rng.int(0, 1)] : musketFrames[this.rng.int(0, 2)],
            });
        }

        const aheadX = e.x + e.dx * (gun ? 175 : 52);
        const aheadY = e.y + e.dy * (gun ? 175 : 52);
        const cell =
            Math.min(63, Math.max(0, Math.floor((aheadY / HEIGHT) * 64))) * 128 +
            Math.min(127, Math.max(0, Math.floor((aheadX / WIDTH) * 128)));
        this.density[cell] = Math.min(22, this.density[cell] + (gun ? 1.8 : 0.85));

        if (gun) {
            // 火炮发射：克制炮口瞬时燃芯 + 精简至 14 团两段式消散炮烟
            this.add(mx + e.dx * 0.55, y + 1.05, mz + e.dy * 0.55, 4, 0.56, 0.09, e.dx * 3.0, 0.12, e.dy * 3.0, 2.4, 4);
            for (let i = 0; i < 8; i++) {
                this.add(
                    mx + e.dx * 0.45,
                    y + 1.04,
                    mz + e.dy * 0.45,
                    9,
                    0.18 + r() * 0.14,
                    0.24 + r() * 0.18,
                    e.dx * (5.5 + r() * 8.5) + (r() - 0.5) * 2.8,
                    0.5 + r() * 1.9,
                    e.dy * (5.5 + r() * 8.5) + (r() - 0.5) * 2.8,
                    1.05,
                    3,
                );
            }
            const tx = -e.dy;
            const tz = e.dx;
            // 近炮口紧凑初烟核（6 团）
            for (let i = 0; i < 6; i++) {
                const fwd = 0.15 + r() * 2.1;
                const lat = (r() - 0.5) * 1.35;
                this.add(
                    mx + e.dx * fwd + tx * lat,
                    y + 0.86 + (r() - 0.3) * 0.45,
                    mz + e.dy * fwd + tz * lat,
                    3,
                    1.15 + r() * 0.62,
                    6.4 + r() * 2.8,
                    e.dx * (2.0 + r() * 2.2) + tx * (r() - 0.5) * 1.2,
                    0.24 + r() * 0.45,
                    e.dy * (2.0 + r() * 2.2) + tz * (r() - 0.5) * 1.2,
                    2.0,
                    3,
                );
            }
            // 前冲随风拉丝炮烟（8 团）
            for (let i = 0; i < 8; i++) {
                const u = Math.pow(r(), 0.74);
                const forward = 1.4 + u * 5.8;
                const lateralSpread = (0.55 + u * 1.65) * (r() - 0.5);
                const speed = (4.4 - u * 2.1) * (0.75 + r() * 0.45);
                this.add(
                    mx + e.dx * forward + tx * lateralSpread,
                    y + 0.92 + u * 0.58 + (r() - 0.4) * 0.4,
                    mz + e.dy * forward + tz * lateralSpread,
                    3,
                    (1.02 + u * 0.95) * (0.82 + r() * 0.42),
                    7.4 + r() * 3.4,
                    e.dx * speed + tx * lateralSpread * 0.9,
                    0.20 + r() * 0.42,
                    e.dy * speed + tz * lateralSpread * 0.9,
                    2.2,
                    3,
                );
            }
        } else {
            // 步兵单枪齐射：精简至 1~2 团紧凑柔和初烟，6.2~9.0s 内优雅膨胀消散成战地薄纱
            const tx = -e.dy;
            const tz = e.dx;
            const pressure = this.items.length / Math.max(1, this.particleLimit);
            const count = pressure < 0.80 && r() < 0.55 ? 2 : 1;
            for (let i = 0; i < count; i++) {
                const lat = (r() - 0.5) * 1.05;
                const fwd = 0.25 + r() * 0.85;
                const speed = 2.8 + r() * 2.2;
                this.add(
                    mx + e.dx * fwd + tx * lat,
                    y + 0.92 + (r() - 0.4) * 0.28,
                    mz + e.dy * fwd + tz * lat,
                    2,
                    0.82 + r() * 0.42,
                    6.2 + r() * 2.8,
                    e.dx * speed + tx * (r() - 0.5) * 0.9,
                    0.14 + r() * 0.24,
                    e.dy * speed + tz * (r() - 0.5) * 0.9,
                    3.2,
                    2,
                );
            }
            // 协同生出的淡淡战线飘烟丝
            if (r() < (pressure > 0.78 ? 0.18 : 0.34)) {
                const fwd = 1.4 + r() * 2.2;
                const lat = (r() - 0.5) * 2.0;
                this.add(
                    mx + e.dx * fwd + tx * lat,
                    y + 0.85 + r() * 0.55,
                    mz + e.dy * fwd + tz * lat,
                    7,
                    1.60 + r() * 0.70,
                    8.2 + r() * 3.4,
                    e.dx * (0.9 + r() * 0.7) + tx * (r() - 0.5) * 0.4,
                    0.12 + r() * 0.14,
                    e.dy * (0.9 + r() * 0.7) + tz * (r() - 0.5) * 0.4,
                    1.4,
                    2,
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
        const fades = this.flash.geometry.getAttribute('aFade') as T.InstancedBufferAttribute;
        o.rotation.order = 'YXZ';
        this.flames.forEach((p, i) => {
            const t = p.age / p.life;
            const pulse = t < 0.25 ? 0.90 + (t / 0.25) * 0.10 : Math.max(0.32, 1.0 - (t - 0.25) * 0.65);
            o.position.set(p.x, p.y, p.z);
            o.rotation.set(-0.58, p.angle, 0);
            o.scale.set(p.size * pulse, p.size * 0.66 * pulse, 1);
            o.updateMatrix();
            this.flash.setMatrixAt(i, o.matrix);
            frames.setX(i, p.frame);
            fades.setX(i, Math.pow(Math.max(0, 1 - t), 0.75));
            p.age += dt;
        });
        o.rotation.order = 'XYZ';
        this.flash.count = this.flames.length;
        upload(this.flash.instanceMatrix, this.flash.count);
        upload(frames, this.flash.count);
        upload(fades, this.flash.count);

        // 全局风场平流计算（带阵风正弦扰动）
        const wLen = Math.hypot(this.wind.dirX, this.wind.dirY) || 1;
        const wNx = this.wind.dirX / wLen;
        const wNz = this.wind.dirY / wLen;
        const gust = 1 + this.wind.gustiness * 0.45 * Math.sin(this.gustClock * 0.7);
        const windSpeed = this.wind.speed * SCALE * 0.72 * gust;
        const windVx = wNx * windSpeed;
        const windVz = wNz * windSpeed;
        this.uniforms.uWindXZ.value.set(wNx, wNz);

        // 128x64 齐射浓度网格：在战后 3~6s 稳定孕育随风拉长的淡灰白薄烟空气带（绝不糊墙）
        const decay = Math.exp(-dt / (this.weather === 'fog' ? 12.5 : 9.2));
        for (let i = 0; i < this.density.length; i++) {
            const den = (this.density[i] *= decay);
            if (den > 0.75 && this.rng.next() < dt * Math.min(2.8, den * 0.34)) {
                const gx = ((i % 128) + 0.15 + this.rng.next() * 0.7) * (WIDTH / 128);
                const gy = (Math.floor(i / 128) + 0.15 + this.rng.next() * 0.7) * (HEIGHT / 64);
                const x = toX(gx);
                const z = toZ(gy);
                this.add(
                    x,
                    terrainHeight(x, z) + 0.90 + this.rng.next() * 0.90,
                    z,
                    7,
                    1.68 + Math.min(1.45, den * 0.16),
                    8.2 + Math.min(3.8, den * 0.20),
                    windVx * 0.98 + (this.rng.next() - 0.5) * 0.35,
                    0.14 + this.rng.next() * 0.16,
                    windVz * 0.98 + (this.rng.next() - 0.5) * 0.35,
                    0.22,
                    2,
                );
            }
        }

        // 行军尘土（严格限流，绝不抢占前线余烟与炮火粒子配额）
        const dustBudgetScale = this.dustCount > this.particleLimit * 0.18 ? 0.0 : this.items.length > this.particleLimit * 0.48 ? 0.25 : 0.85;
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
                p.vx = p.vx * dFac + (windVx - p.vx) * Math.min(1, dt * 0.92);
                p.vz = p.vz * dFac + (windVz - p.vz) * Math.min(1, dt * 0.92);
                if (p.kind === 2 || p.kind === 3 || p.kind === 6 || p.kind === 7) {
                    // 战后薄烟轻盈缓缓上升并随风散逸，露出下方阵线士兵与刺刀
                    p.vy = p.vy * Math.exp(-dt * 0.55) + 0.14 * dt;
                }
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                p.z += p.vz * dt;
            }
        }
        this.dustCount = dusts;

        const shapeArr = this.shape.array as Float32Array;
        const styleArr = this.style.array as Float32Array;
        const count = this.items.length;
        for (let i = 0; i < count; i++) {
            const p = this.items[i];
            const t = p.age / p.life;
            const grow =
                p.kind === 4
                    ? 0.56 + Math.pow(t, 0.45) * 0.44
                    : p.kind === 5
                      ? 0.25 + Math.pow(t, 0.55) * 1.45
                      : p.kind === 9
                        ? 1.0 - t * 0.6
                        : p.kind === 3
                          ? 0.60 + Math.pow(t, 0.55) * 1.68
                          : p.kind === 2
                            ? 0.58 + Math.pow(t, 0.58) * 1.42
                            : p.kind === 7
                              ? 0.74 + Math.pow(t, 0.58) * 1.65
                              : p.kind === 6
                                ? 0.72 + Math.pow(t, 0.52) * 1.72
                                : p.kind === 1
                                  ? 0.65 + t * 1.55
                                  : 0.48 + t * 1.65;
            const i4 = i * 4;
            shapeArr[i4] = p.x;
            shapeArr[i4 + 1] = p.y;
            shapeArr[i4 + 2] = p.z;
            shapeArr[i4 + 3] = p.size * grow;

            styleArr[i4] = t;
            styleArr[i4 + 1] = p.kind;
            styleArr[i4 + 2] = p.seed;
            styleArr[i4 + 3] = p.floor;
        }
        this.mesh.count = count;
        upload(this.shape, count);
        upload(this.style, count);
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
