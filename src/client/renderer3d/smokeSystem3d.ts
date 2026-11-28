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
 * 2 = 步兵枪口近距黑火药浓白卷烟（像素颗粒卷曲边缘 + 立体亮暗）
 * 3 = 火炮发射锥形重型白灰炮烟柱
 * 4 = 爆炸灼热橙红火球
 * 5 = 贴地扩散冲击波圆环（仅用于榴弹爆炸）
 * 6 = 榴弹落地/爆炸焦黑浓烟云
 * 7 = 绵延成墙的低空黑火药白烟带（沿排面密集交叠 + 随风向拉长平推）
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

export class SmokeSystem {
    private density = new Float32Array(128 * 64);
    private soil: T.InstancedMesh;
    private clods: { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; s: number }[] = [];
    private flash: T.InstancedMesh;
    private flames: { x: number; y: number; z: number; angle: number; age: number; size: number; life: number }[] = [];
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

    constructor(scene: T.Scene, private lights: BattlefieldLight) {
        this.soil = new T.InstancedMesh(
            new T.DodecahedronGeometry(1, 0),
            new T.MeshStandardMaterial({ color: 0x5c4730, flatShading: true, roughness: 0.96 }),
            1400,
        );
        this.soil.count = 0;
        this.soil.frustumCulled = false;
        scene.add(this.soil);

        // 重绘 8 帧锐利像素风枪口/炮口闪焰贴图：锯齿状橘红火焰 + 明黄焰芯 + 碎星粒子
        const sheet = document.createElement('canvas');
        sheet.width = 256;
        sheet.height = 32;
        const ctx = sheet.getContext('2d')!;
        ctx.imageSmoothingEnabled = false;
        const rng = new Rng(1815);
        for (let f = 0; f < 8; f++) {
            const ox = f * 32;
            const reach = 27 - f * 2;
            const spread = Math.max(3, 10 - f);
            // 外焰深橘红像素舌
            ctx.fillStyle = '#d9380b';
            for (let px = 1; px < reach; px++) {
                const t = px / reach;
                const half = Math.max(1, Math.round(spread * (1 - t * 0.78) + Math.sin(px * 0.9 + f) * 1.4));
                ctx.fillRect(ox + px, 16 - half, 1, half * 2);
            }
            // 中焰亮橙黄
            ctx.fillStyle = '#ff8a1e';
            for (let px = 1; px < reach * 0.72; px++) {
                const t = px / (reach * 0.72);
                const half = Math.max(1, Math.round(spread * 0.62 * (1 - t * 0.75)));
                ctx.fillRect(ox + px, 16 - half, 1, half * 2);
            }
            // 内核高热明黄
            ctx.fillStyle = '#ffe56b';
            for (let px = 1; px < reach * 0.42; px++) {
                const half = Math.max(1, Math.round(spread * 0.34 * (1 - px / (reach * 0.45))));
                ctx.fillRect(ox + px, 16 - half, 1, half * 2);
            }
            // 向前溅射像素火花
            for (let s = 0; s < 5; s++) {
                ctx.fillStyle = s % 2 === 0 ? '#ffc848' : '#ff6414';
                ctx.fillRect(ox + Math.min(30, Math.round(reach * 0.55) + rng.int(1, 9)), 16 + rng.int(-6, 6), 2, 1);
            }
        }
        const tex = new T.CanvasTexture(sheet);
        tex.magFilter = T.NearestFilter;
        tex.minFilter = T.NearestFilter;
        const material = new T.MeshBasicMaterial({
            map: tex,
            transparent: true,
            depthWrite: false,
            blending: T.AdditiveBlending,
            side: T.DoubleSide,
        });
        material.onBeforeCompile = s => {
            s.vertexShader =
                'attribute float aFrame;\n' +
                s.vertexShader.replace(
                    '#include <uv_vertex>',
                    '#include <uv_vertex>\n vMapUv.x = (vMapUv.x + aFrame) / 8.0;',
                );
        };
        const plane = new T.PlaneGeometry(1, 1);
        plane.translate(0.5, 0, 0);
        attribute(plane, 'aFrame', 768, 1);
        this.flash = new T.InstancedMesh(plane, material, 768);
        this.flash.count = 0;
        this.flash.frustumCulled = false;
        this.flash.renderOrder = 9;
        scene.add(this.flash);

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
                    // 烟墙(7)与近距齐射白烟(2)沿屏幕水平与风向拉伸成连绵烟带；泥土柱(1)竖直高耸
                    vec2 stretch = vec2(1.0);
                    if (k > 6.5 && k < 7.5) {
                        stretch = vec2(2.05 + age * 0.58, 0.84);
                    } else if (k > 1.5 && k < 2.5) {
                        stretch = vec2(1.48 + age * 0.40, 0.96);
                    } else if (k > 2.5 && k < 3.5) {
                        stretch = vec2(1.32, 1.02);
                    } else if (k > 0.5 && k < 1.5) {
                        stretch = vec2(0.76, 1.58);
                    }
                    if (k > 4.5 && k < 5.5) {
                        mv = modelViewMatrix * vec4(aPuff.xyz + vec3(position.x, 0.0, position.y) * aPuff.w, 1.0);
                    } else {
                        vec2 windScreen = (viewMatrix * vec4(uWindXZ.x, 0.0, uWindXZ.y, 0.0)).xy;
                        vec2 localPos = position.xy * aPuff.w * stretch;
                        if (k > 6.5 && k < 7.5 || (k > 1.5 && k < 2.5)) {
                            localPos += windScreen * (age * aPuff.w * 0.45);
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
                uniform vec3 uSun, uSky, uFogColor;
                varying vec2 v, vSunScreen;
                varying vec3 style;
                varying float fire, clearance, vDepth, vSize;

                float pHash(vec2 p) {
                    p = fract(p * vec2(127.1, 311.7));
                    p += dot(p, p + 34.45);
                    return fract(p.x * p.y);
                }

                void main() {
                    float age = style.x, k = style.y, phase = style.z, r = length(v);

                    // 9 = 炽热飞散火星余烬
                    if (k > 8.5) {
                        float spark = (1.0 - smoothstep(0.04, 0.50, r)) * (1.0 - age * 0.85);
                        if (spark < 0.04) discard;
                        vec3 scol = mix(vec3(3.2, 1.9, 0.55), vec3(1.8, 0.48, 0.08), age);
                        gl_FragColor = vec4(scol, spark * uDistant);
                        return;
                    }

                    // 5 = 冲击波贴地扩环（克制低饱和尘环，绝不生成死白光圈）
                    if (k > 4.5 && k < 5.5) {
                        float ring = 1.0 - smoothstep(0.03, 0.14, abs(r - 0.78));
                        float ralpha = ring * (1.0 - age) * 0.26;
                        if (ralpha < 0.01) discard;
                        gl_FragColor = vec4(vec3(0.48, 0.39, 0.26), ralpha * uDistant);
                        return;
                    }

                    // 高精自适应像素颗粒量化坐标：按烟团世界尺寸细腻采样，兼具 16-bit 像素轮廓与绵密云絮质感（告别 15x15 大黑块）
                    float grid = clamp(16.0 + vSize * 6.5, 22.0, 44.0);
                    vec2 qv = floor(v * grid + 0.5) / grid;
                    vec2 pv = mix(v, qv, 0.58);

                    // 多核翻滚云簇 SDF（适度收缩瓣距，消除炮烟中漏草地空洞）
                    vec2 off1 = vec2(0.22 * cos(phase), 0.11 * sin(phase * 1.3));
                    vec2 off2 = vec2(-0.21 * cos(phase * 0.7), -0.09 * sin(phase * 1.9));
                    vec2 off3 = vec2(0.11 * sin(phase * 2.1), -0.17 * cos(phase * 1.1));
                    float lobe = min(
                        min(length(pv - vec2(0.0, 0.03)), length(pv - off1) * 1.05),
                        min(length(pv - off2) * 1.09, length(pv - off3) * 1.14)
                    );

                    float warp = 0.16 * sin(4.8 * pv.x + phase + age * 2.3) * cos(4.3 * pv.y - phase * 1.15)
                               + 0.09 * sin(10.5 * pv.x + 8.9 * pv.y + phase * 1.7)
                               + 0.05 * cos(21.0 * pv.x - 17.0 * pv.y + phase * 2.5);
                    float grain = (pHash(floor(v * grid) + floor(phase * 12.0)) - 0.5) * 0.11;

                    // 4 = 爆炸灼热橙红火球（炽白金核 -> 烈橙躯干 -> 深红裂焰外缘）
                    if (k > 3.5 && k < 4.5) {
                        float rad = lobe + warp * 0.52 + grain * 0.65;
                        float core = 1.0 - smoothstep(0.26, 0.65, rad);
                        float heat = clamp(1.0 - smoothstep(0.08, 0.55, rad), 0.0, 1.0);
                        vec3 hot = vec3(3.0, 1.75, 0.52);
                        vec3 mid = vec3(2.05, 0.60, 0.09);
                        vec3 rim = vec3(0.95, 0.16, 0.03);
                        vec3 fcol = mix(rim, mix(mid, hot, smoothstep(0.45, 0.92, heat)), clamp(1.0 - age * 0.85, 0.0, 1.0));
                        float falpha = core * (1.0 - age * age);
                        if (falpha < 0.02) discard;
                        gl_FragColor = vec4(fcol, falpha * uDistant);
                        return;
                    }

                    // 细腻像素颗粒切边：既有清晰边缘又丰满密实
                    float edge = 1.0 - smoothstep(0.51, 0.62, lobe + warp + grain);
                    if (edge < 0.04) discard;

                    // 强反差立体体积明暗：向阳暖亮白 / 背光冷银灰 + 细腻四阶像素明暗台阶
                    float nz = sqrt(max(0.05, 1.0 - min(0.95, lobe * lobe)));
                    vec3 nView = normalize(vec3(pv.x * 0.95, pv.y * 0.85 + 0.18, nz));
                    float sunLit = clamp(dot(nView.xy, vSunScreen) * 0.62 + nView.y * 0.45 - 0.04, 0.0, 1.0);
                    float steppedLit = floor(sunLit * 4.5 + 0.25) / 4.5;

                    vec3 litDye = vec3(0.95, 0.94, 0.89);
                    vec3 shadeDye = vec3(0.36, 0.41, 0.48);
                    if (k < 0.5) {
                        litDye = vec3(0.62, 0.52, 0.34);
                        shadeDye = vec3(0.32, 0.26, 0.17);
                    } else if (k < 1.5) {
                        // 实心弹跳弹/着弹泥土柱：饱和温暖泥褐黄土，拒绝混成冷灰烟
                        litDye = vec3(0.56, 0.36, 0.18);
                        shadeDye = vec3(0.22, 0.13, 0.06);
                    } else if (k < 2.5) {
                        litDye = mix(vec3(0.97, 0.96, 0.92), vec3(0.84, 0.86, 0.86), age);
                        shadeDye = mix(vec3(0.39, 0.44, 0.51), vec3(0.31, 0.35, 0.42), age);
                    } else if (k < 3.5) {
                        litDye = mix(vec3(0.95, 0.94, 0.89), vec3(0.62, 0.65, 0.68), smoothstep(0.06, 0.65, age));
                        shadeDye = mix(vec3(0.33, 0.37, 0.43), vec3(0.23, 0.26, 0.30), smoothstep(0.06, 0.65, age));
                    } else if (k > 5.5 && k < 6.5) {
                        litDye = mix(vec3(0.28, 0.24, 0.20), vec3(0.40, 0.36, 0.34), age);
                        shadeDye = mix(vec3(0.09, 0.08, 0.08), vec3(0.18, 0.16, 0.16), age);
                    } else if (k > 6.5 && k < 7.5) {
                        litDye = mix(vec3(0.94, 0.94, 0.90), vec3(0.79, 0.81, 0.82), age);
                        shadeDye = mix(vec3(0.36, 0.41, 0.48), vec3(0.30, 0.35, 0.41), age);
                    } else if (k > 7.5) {
                        litDye = vec3(0.68, 0.12, 0.10);
                        shadeDye = vec3(0.34, 0.05, 0.05);
                    }

                    vec3 effSky = (k > 0.5 && k < 1.5) ? mix(uSky, vec3(0.82, 0.74, 0.62), 0.60) : uSky;
                    vec3 col = mix(shadeDye * effSky, litDye * uSun, steppedLit);
                    // 炮烟刚爆发时的近炮口暖橙火药内芯反光 + 邻近火光透射
                    if (k > 2.5 && k < 3.5 && age < 0.14) {
                        float coreHeat = (1.0 - age / 0.14) * (1.0 - smoothstep(0.0, 0.55, lobe));
                        col += vec3(1.15, 0.42, 0.10) * coreHeat;
                    }
                    col += vec3(1.05, 0.34, 0.08) * min(fire * 0.048, 0.42) * edge;

                    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vDepth * vDepth);
                    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 0.80));

                    // 半透叠层控制：保证交叠成连片浓厚烟墙与密实炮烟柱而非散碎零星圆斑
                    float baseOpacity = 0.46;
                    if (k < 0.5) baseOpacity = 0.20;
                    else if (k < 1.5) baseOpacity = 0.78;
                    else if (k < 2.5) baseOpacity = 0.56;
                    else if (k < 3.5) baseOpacity = 0.62;
                    else if (k > 5.5 && k < 6.5) baseOpacity = 0.68;
                    else if (k > 6.5 && k < 7.5) baseOpacity = 0.48;
                    else if (k > 7.5) baseOpacity = 0.50;

                    float alpha = edge * (1.0 - age * age) * baseOpacity * smoothstep(0.0, 0.045, age + 0.02);
                    alpha *= smoothstep(0.01, 0.22, clearance);
                    alpha *= 1.0 - smoothstep(0.76, 0.98, max(abs(v.x), abs(v.y)));
                    if (alpha < 0.014) discard;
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
                hit ? 0.36 : 0.72,
                hit ? 0.26 : 0.42,
                (this.rng.next() - 0.5) * 2.2,
                0.75 + this.rng.next(),
                (this.rng.next() - 0.5) * 2.0,
                1.6,
                0,
            );
        }
    }

    /** 榴弹高抛飞行时只释放零星燃烬火花，绝不在直线轨迹上留下等距白灰珠串 */
    shellTrail(x: number, y: number, z: number, vx: number, vy: number, vz: number) {
        const r = () => this.rng.next();
        if (r() < 0.75) {
            this.add(
                x + (r() - 0.5) * 0.22,
                y + (r() - 0.5) * 0.16,
                z + (r() - 0.5) * 0.22,
                9,
                0.18 + r() * 0.12,
                0.20 + r() * 0.14,
                -vx * 0.08 + (r() - 0.5) * 2.4,
                -vy * 0.06 + 0.55,
                -vz * 0.08 + (r() - 0.5) * 2.4,
                0.7,
                3,
            );
        }
    }

    /** 榴弹落地等待引信时滋滋冒黑烟与火星 */
    shellFuse(x: number, y: number, z: number) {
        const r = () => this.rng.next();
        if (r() < 0.62) {
            this.add(x, y + 0.16, z, 9, 0.35 + r() * 0.18, 0.34 + r() * 0.22, (r() - 0.5) * 3.8, 2.0 + r() * 2.8, (r() - 0.5) * 3.8, 0.6, 3);
        }
        if (r() < 0.45) {
            this.add(
                x + (r() - 0.5) * 0.35,
                y + 0.18,
                z + (r() - 0.5) * 0.35,
                6,
                0.65 + r() * 0.45,
                1.2 + r() * 0.8,
                (r() - 0.5) * 0.7,
                0.95 + r() * 0.7,
                (r() - 0.5) * 0.7,
                0.9,
                2,
            );
        }
    }

    /** 实心弹贴地高速滚跳时擦起的低平碎尘与尘柱 */
    roundSkim(x: number, y: number, z: number, dx: number, dy: number) {
        const r = () => this.rng.next();
        if (r() < 0.72) {
            this.add(
                x + (r() - 0.5) * 0.32,
                y + 0.18 + r() * 0.35,
                z + (r() - 0.5) * 0.32,
                1,
                0.88 + r() * 0.68,
                0.9 + r() * 0.65,
                dx * 1.6 + (r() - 0.5) * 1.1,
                0.85 + r() * 1.1,
                dy * 1.6 + (r() - 0.5) * 1.1,
                1.3,
                2,
            );
        }
    }

    /** 近距霰弹开火：扇形金属火雨闪光与近距冲击烟雾 */
    canisterBlast(e: BattleEvent) {
        const x = toX(e.x);
        const z = toZ(e.y);
        const y = terrainHeight(x, z);
        const r = () => this.rng.next();
        const mx = x + e.dx * 1.65;
        const mz = z + e.dy * 1.65;
        this.lights.flash(mx, y, mz, true);
        const ang = Math.atan2(e.dy, e.dx);
        for (let i = 0; i < 6; i++) {
            const spread = ang + (r() - 0.5) * 0.38;
            if (this.flames.length < 768) {
                this.flames.push({ x: mx, y: y + 1.04, z: mz, angle: -spread, age: 0, size: 3.1 + r() * 1.0, life: 0.14 });
            }
        }
        for (let i = 0; i < 18; i++) {
            const sa = ang + (r() - 0.5) * 0.42;
            const spd = 7 + r() * 11;
            this.add(mx, y + 0.95, mz, 9, 0.35 + r() * 0.25, 0.32 + r() * 0.22, Math.cos(sa) * spd, 0.4 + (r() - 0.3) * 2.2, Math.sin(sa) * spd, 1.2, 3);
        }
        this.add(mx + e.dx * 0.9, y + 1.0, mz + e.dy * 0.9, 4, 1.85, 0.18, e.dx * 3.0, 0.25, e.dy * 3.0, 2.0, 3);
        for (let i = 0; i < 12; i++) {
            const sa = ang + (r() - 0.5) * 0.48;
            const spd = 4.2 + r() * 6.5;
            this.add(mx, y + 0.95, mz, 3, 1.45 + r() * 1.5, 4.8 + r() * 3.0, Math.cos(sa) * spd, 0.35 + r() * 0.65, Math.sin(sa) * spd, 1.6, 2);
        }
    }

    /** 榴弹空爆/落地爆裂：高能橙红火球核 + 碎裂多瓣烈焰 + 尘环 + 焦黑浓烟冠 + 四散火星余烬 + 飞溅焦土块 */
    shellBurst(e: BattleEvent) {
        const x = toX(e.x);
        const z = toZ(e.y);
        const y = terrainHeight(x, z);
        const r = () => this.rng.next();
        this.lights.flash(x, y + 0.7, z, true);
        // 中心炽热火球核心 + 贴地冲击波环
        this.add(x, y + 1.05, z, 4, 5.4, 0.46, 0, 1.9, 0, 1.1, 4);
        this.add(x, y + 0.18, z, 5, 7.2, 0.68, 0, 0, 0, 0, 4);
        // 四向喷溅的橙红火焰瓣
        for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2 + r() * 0.45;
            const spd = 2.4 + r() * 3.8;
            this.add(
                x + Math.cos(a) * 0.85,
                y + 0.72 + r() * 0.95,
                z + Math.sin(a) * 0.85,
                4,
                2.8 + r() * 1.7,
                0.32 + r() * 0.18,
                Math.cos(a) * spd,
                2.2 + r() * 3.2,
                Math.sin(a) * spd,
                1.35,
                4,
            );
        }
        // 焦黑冲击烟云（快速涌起覆盖火球上半）
        for (let i = 0; i < 18; i++) {
            const a = r() * Math.PI * 2;
            const rad = r() * 1.8;
            this.add(
                x + Math.cos(a) * rad,
                y + 0.75 + r() * 1.3,
                z + Math.sin(a) * rad,
                6,
                2.3 + r() * 2.4,
                5.8 + r() * 4.2,
                Math.cos(a) * (1.2 + r() * 2.4),
                1.8 + r() * 2.9,
                Math.sin(a) * (1.2 + r() * 2.4),
                1.05,
                3,
            );
        }
        // 爆炸底部的扬尘土柱
        for (let i = 0; i < 6; i++) {
            this.add(
                x + (r() - 0.5) * 1.9,
                y + 0.4 + i * 0.48,
                z + (r() - 0.5) * 1.9,
                1,
                1.8 + r() * 1.1,
                2.6 + r() * 1.8,
                (r() - 0.5) * 1.4,
                2.4 + r() * 1.8,
                (r() - 0.5) * 1.4,
                1.1,
                3,
            );
        }
        // 四散飞舞的炽热火星余烬
        for (let i = 0; i < 32; i++) {
            const a = r() * Math.PI * 2;
            const spd = 3.8 + r() * 10.5;
            this.add(x, y + 0.65, z, 9, 0.42 + r() * 0.30, 0.75 + r() * 0.65, Math.cos(a) * spd, 3.4 + r() * 6.8, Math.sin(a) * spd, 0.48, 3);
        }
        // 炸飞焦土块
        for (let i = 0; i < 40 && this.clods.length < 1400; i++) {
            const a = r() * Math.PI * 2;
            const spd = 2.0 + r() * 7.8;
            this.clods.push({ x, y: y + 0.22, z, vx: Math.cos(a) * spd, vy: 4.2 + r() * 7.2, vz: Math.sin(a) * spd, age: 0, s: 0.07 + r() * 0.18 });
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
            for (let i = 0; i < 12 && this.clods.length < 1400; i++) {
                const spd = 1.2 + r() * 3.6;
                this.clods.push({ x, y: y + 0.1, z, vx: e.dx * spd + (r() - 0.5) * 2.8, vy: 2.4 + r() * 3.8, vz: e.dy * spd + (r() - 0.5) * 2.8, age: 0, s: 0.05 + r() * 0.11 });
            }
            this.add(x, y + 0.3, z, 6, 1.45, 2.8, 0, 0.85, 0, 1.0, 2);
            return;
        }
        if (e.type !== 'impact' && e.type !== 'bounce' && e.type !== 'fire') return;

        const x = toX(e.x);
        const z = toZ(e.y);
        const y = terrainHeight(x, z);
        const r = () => this.rng.next();

        if (e.type === 'impact' || e.type === 'bounce') {
            const bounce = e.type === 'bounce';
            const nClods = bounce ? 28 : 40 + this.rng.int(0, 14);
            for (let i = 0; i < nClods && this.clods.length < 1400; i++) {
                const speed = 1.8 + r() * 6.5;
                this.clods.push({
                    x,
                    y: y + 0.16,
                    z,
                    vx: e.dx * speed + (r() - 0.5) * 3.8,
                    vy: (bounce ? 4.4 : 5.2) + r() * 6.4,
                    vz: e.dy * speed + (r() - 0.5) * 3.8,
                    age: 0,
                    s: 0.085 + r() * 0.17,
                });
            }
            // 高耸醒目的实心弹跳弹/着弹褐色泥土尘柱（高度 3.6~4.8 单位，强实体感土柱）
            const colCount = bounce ? 10 : 13;
            for (let i = 0; i < colCount; i++) {
                const t = i / colCount;
                this.add(
                    x + e.dx * t * 1.15 + (r() - 0.5) * 0.45,
                    y + 0.28 + t * (bounce ? 3.2 : 4.4),
                    z + e.dy * t * 1.15 + (r() - 0.5) * 0.45,
                    1,
                    (bounce ? 1.55 : 2.1) * (0.88 + (1 - t * 0.35) * r()),
                    3.2 + r() * 2.4,
                    e.dx * (1.4 + r()) + (r() - 0.5) * 0.9,
                    (bounce ? 2.1 : 2.9) + r() * 1.8,
                    e.dy * (1.4 + r()) + (r() - 0.5) * 0.9,
                    1.2,
                    3,
                );
            }
            return;
        }

        // e.type === 'fire'
        const gun = e.explosive;
        const mx = x + e.dx * (gun ? 1.72 : 1.12);
        const mz = z + e.dy * (gun ? 1.72 : 1.05);
        this.lights.flash(mx, y, mz, gun);
        if (this.flames.length < 768) {
            const ang = -Math.atan2(e.dy, e.dx);
            this.flames.push({
                x: mx,
                y: y + 1.05,
                z: mz,
                angle: ang,
                age: 0,
                size: gun ? 3.85 : 1.85 + r() * 0.45,
                life: gun ? 0.17 : 0.14,
            });
            if (gun && this.flames.length < 766) {
                this.flames.push({ x: mx, y: y + 1.05, z: mz, angle: ang + 0.16, age: 0, size: 2.75, life: 0.14 });
                this.flames.push({ x: mx, y: y + 1.05, z: mz, angle: ang - 0.16, age: 0, size: 2.75, life: 0.14 });
            }
        }

        const aheadX = e.x + e.dx * (gun ? 175 : 52);
        const aheadY = e.y + e.dy * (gun ? 175 : 52);
        const cell =
            Math.min(63, Math.max(0, Math.floor((aheadY / HEIGHT) * 64))) * 128 +
            Math.min(127, Math.max(0, Math.floor((aheadX / WIDTH) * 128)));
        this.density[cell] = Math.min(28, this.density[cell] + (gun ? 2.4 : 1.15));

        if (gun) {
            // 火炮发射：炮口外侧紧凑炽烈火球（无贴地发光白椭圆，消除荷包蛋！）+ 浓厚不规则交叠爆发重烟柱
            this.add(mx + e.dx * 1.15, y + 1.06, mz + e.dy * 1.15, 4, 1.32, 0.17, e.dx * 4.5, 0.15, e.dy * 4.5, 2.2, 4);
            for (let i = 0; i < 14; i++) {
                this.add(
                    mx + e.dx * 0.75,
                    y + 1.04,
                    mz + e.dy * 0.75,
                    9,
                    0.28 + r() * 0.22,
                    0.35 + r() * 0.3,
                    e.dx * (6 + r() * 10) + (r() - 0.5) * 3.4,
                    0.7 + r() * 2.5,
                    e.dy * (6 + r() * 10) + (r() - 0.5) * 3.4,
                    1.0,
                    3,
                );
            }
            // 近炮口爆发核：16 团高低交错重烟核，密实贴接炮管口不漏草地空洞
            const tx = -e.dy;
            const tz = e.dx;
            for (let i = 0; i < 16; i++) {
                const fwd = 0.12 + r() * 3.3;
                const lat = (r() - 0.5) * 2.1;
                this.add(
                    mx + e.dx * fwd + tx * lat,
                    y + 0.84 + (r() - 0.3) * 0.58,
                    mz + e.dy * fwd + tz * lat,
                    3,
                    2.05 + r() * 1.55,
                    7.4 + r() * 4.5,
                    e.dx * (2.3 + r() * 2.7) + tx * (r() - 0.5) * 1.8,
                    0.26 + r() * 0.6,
                    e.dy * (2.3 + r() * 2.7) + tz * (r() - 0.5) * 1.8,
                    1.8,
                    3,
                );
            }
            // 前冲长烟柱：随机非线性分布 + 饱满尺寸交叠，彻底消除漏草空洞与等距珠串
            const plumeCount = 22;
            for (let i = 0; i < plumeCount; i++) {
                const u = Math.pow(r(), 0.72);
                const forward = 1.8 + u * 10.6;
                const lateralSpread = (0.75 + u * 2.5) * (r() - 0.5);
                const speed = (5.2 - u * 2.5) * (0.72 + r() * 0.5);
                this.add(
                    mx + e.dx * forward + tx * lateralSpread,
                    y + 0.94 + u * 0.72 + (r() - 0.4) * 0.5,
                    mz + e.dy * forward + tz * lateralSpread,
                    3,
                    (1.6 + u * 1.95) * (0.80 + r() * 0.58),
                    8.0 + r() * 5.0,
                    e.dx * speed + tx * lateralSpread * 1.2,
                    0.2 + r() * 0.58,
                    e.dy * speed + tz * lateralSpread * 1.2,
                    2.0,
                    3,
                );
            }
        } else {
            // 步兵齐射白烟墙：沿排面切线横向交叠散布 + 连片贴地烟幕带，拒绝孤立小棉花球！
            const tx = -e.dy;
            const tz = e.dx;
            const pressure = this.items.length / Math.max(1, this.particleLimit);
            const count = pressure > 0.9 ? 3 : 4;
            for (let i = 0; i < count; i++) {
                const lat = (r() - 0.5) * 1.65;
                const fwd = 0.22 + r() * 1.1;
                const speed = 4.4 + r() * 3.4;
                this.add(
                    mx + e.dx * fwd + tx * lat,
                    y + 0.85 + (r() - 0.4) * 0.34,
                    mz + e.dy * fwd + tz * lat,
                    2,
                    1.38 + r() * 0.78,
                    6.2 + r() * 3.5,
                    e.dx * speed + tx * (r() - 0.5) * 1.4,
                    0.12 + r() * 0.34,
                    e.dy * speed + tz * (r() - 0.5) * 1.4,
                    3.0,
                    2,
                );
            }
            // 同步沿前线 2.0~4.5 单位处直接铺设横向连片白烟墙幕
            if (r() < (pressure > 0.85 ? 0.55 : 0.85)) {
                const fwd = 1.9 + r() * 2.6;
                const lat = (r() - 0.5) * 2.5;
                this.add(
                    mx + e.dx * fwd + tx * lat,
                    y + 0.68 + r() * 0.52,
                    mz + e.dy * fwd + tz * lat,
                    7,
                    2.05 + r() * 1.25,
                    9.0 + r() * 4.5,
                    e.dx * (1.1 + r() * 0.9) + tx * (r() - 0.5) * 0.5,
                    0.08 + r() * 0.14,
                    e.dy * (1.1 + r() * 0.9) + tz * (r() - 0.5) * 0.5,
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
        this.flames.forEach((p, i) => {
            o.position.set(p.x, p.y, p.z);
            o.rotation.set(0, p.angle, 0);
            o.scale.set(p.size, p.size * 0.62, 1);
            o.updateMatrix();
            this.flash.setMatrixAt(i, o.matrix);
            frames.setX(i, Math.min(7, Math.floor((p.age / p.life) * 8)));
            p.age += dt;
        });
        this.flash.count = this.flames.length;
        upload(this.flash.instanceMatrix, this.flash.count);
        upload(frames, this.flash.count);

        // 全局风场平流计算（带阵风正弦扰动）
        const wLen = Math.hypot(this.wind.dirX, this.wind.dirY) || 1;
        const wNx = this.wind.dirX / wLen;
        const wNz = this.wind.dirY / wLen;
        const gust = 1 + this.wind.gustiness * 0.45 * Math.sin(this.gustClock * 0.7);
        const windSpeed = this.wind.speed * SCALE * 0.68 * gust;
        const windVx = wNx * windSpeed;
        const windVz = wNz * windSpeed;
        this.uniforms.uWindXZ.value.set(wNx, wNz);

        // 高精 128x64 齐射浓度网格：在持续对射战线稳定孕育随风拉长的百米白烟墙带
        const decay = Math.exp(-dt / (this.weather === 'fog' ? 15 : 11.5));
        for (let i = 0; i < this.density.length; i++) {
            const den = (this.density[i] *= decay);
            if (den > 0.78 && this.rng.next() < dt * Math.min(4.2, den * 0.45)) {
                const gx = ((i % 128) + 0.15 + this.rng.next() * 0.7) * (WIDTH / 128);
                const gy = (Math.floor(i / 128) + 0.15 + this.rng.next() * 0.7) * (HEIGHT / 64);
                const x = toX(gx);
                const z = toZ(gy);
                this.add(
                    x,
                    terrainHeight(x, z) + 0.62 + this.rng.next() * 0.78,
                    z,
                    7,
                    2.15 + Math.min(2.6, den * 0.25),
                    8.8 + Math.min(4.5, den * 0.24),
                    windVx * 0.92 + (this.rng.next() - 0.5) * 0.35,
                    0.1 + this.rng.next() * 0.12,
                    windVz * 0.92 + (this.rng.next() - 0.5) * 0.35,
                    0.22,
                    2,
                );
            }
        }

        // 行军尘土（严格限流，绝不抢占前线白烟墙与炮火粒子配额）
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
                    horse ? 1.2 : u.pose === 'run' ? 0.78 : 0.52,
                    1.0 + r() * (horse ? 1.1 : 0.7),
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
                p.vx = p.vx * dFac + (windVx - p.vx) * Math.min(1, dt * 0.78);
                p.vz = p.vz * dFac + (windVz - p.vz) * Math.min(1, dt * 0.78);
                if (p.kind === 6) p.vy = Math.max(-0.5, p.vy - dt * 1.25);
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
                    ? 0.78 + Math.pow(t, 0.45) * 1.15
                    : p.kind === 5
                      ? 0.25 + Math.pow(t, 0.55) * 1.55
                      : p.kind === 9
                        ? 1.0 - t * 0.6
                        : p.kind === 3
                          ? 0.62 + t * 3.1
                          : p.kind === 2
                            ? 0.68 + t * 2.25
                            : p.kind === 7
                              ? 0.85 + t * 1.75
                              : p.kind === 1
                                ? 0.65 + t * 1.65
                                : 0.48 + t * 1.8;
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
