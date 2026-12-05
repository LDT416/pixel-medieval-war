import * as T from 'three';

export type Lighting = 'golden' | 'storm' | 'fog' | 'eldritch_eclipse' | 'abyssal_fog';
export type ExtendedLighting = Lighting;
export type TimeOfDay = 'morning' | 'noon' | 'evening';

export const lightings: Lighting[] = ['golden', 'storm', 'fog'];
export const experimentalLightings: readonly ExtendedLighting[] = ['eldritch_eclipse', 'abyssal_fog'];

export interface LightingPresetConfig {
    sun: number;
    power: number;
    sky: number;
    earth: number;
    fill: number;
    fog: number;
    density: number;
    zenith: number;
    rim: number;
    bloomBoost?: number;
    sanityDistortion?: number;
    rainWetness?: number;
    vignetteTint?: number;
    /** 标记为非 1815 主视觉的异界试验态天象，允许直接按实验预设锁定其固定太阳角与色彩 */
    lockSunDirection?: [number, number, number];
}

const presets: Record<ExtendedLighting, LightingPresetConfig> = {
    golden: {
        sun: 0xffd78e,
        power: 4.18,
        sky: 0xb8dcf5,
        earth: 0x6b7c54,
        fill: 1.42,
        fog: 0xf0e1be,
        density: 0.00066,
        zenith: 0x6192bc,
        rim: 0xffe0a0,
        bloomBoost: 0.94,
        sanityDistortion: 0,
        rainWetness: 0,
        vignetteTint: 0x1e160d,
    },
    storm: {
        sun: 0x6c8cb8,
        power: 1.04,
        sky: 0x466086,
        earth: 0x222e3c,
        fill: 0.86,
        fog: 0x2c3a4c,
        density: 0.00145,
        zenith: 0x16202e,
        rim: 0x86b2e0,
        bloomBoost: 1.12,
        sanityDistortion: 0,
        rainWetness: 1.0,
        vignetteTint: 0x0c141e,
    },
    fog: {
        sun: 0xe6dfc9,
        power: 1.88,
        sky: 0xcdd3ca,
        earth: 0x5c6250,
        fill: 1.24,
        fog: 0xc6cbc0,
        density: 0.00142,
        zenith: 0x95a09a,
        rim: 0xe2dac0,
        bloomBoost: 0.90,
        sanityDistortion: 0,
        rainWetness: 0.25,
        vignetteTint: 0x242824,
    },
    /** R5-03 试验态天象 Preset：深紫暗蓝蚀日天光 + 病态冷青/银绿轮廓光 + 贴地青灰瘴雾 */
    eldritch_eclipse: {
        sun: 0x9ce2d8,
        power: 2.38,
        sky: 0x624d9e,
        earth: 0x222840,
        fill: 1.54,
        fog: 0x282746,
        density: 0.0020,
        zenith: 0x160f30,
        rim: 0x6ef2d8,
        bloomBoost: 1.02,
        sanityDistortion: 0.56,
        rainWetness: 0.36,
        vignetteTint: 0x18092c,
        lockSunDirection: [-0.67, 0.48, 0.56],
    },
    abyssal_fog: {
        sun: 0x6ba69d,
        power: 1.45,
        sky: 0x25383c,
        earth: 0x101a1b,
        fill: 0.95,
        fog: 0x1a2a2d,
        density: 0.00175,
        zenith: 0x0b1417,
        rim: 0x66d9c4,
        bloomBoost: 1.35,
        sanityDistortion: 0.45,
        rainWetness: 0.6,
        vignetteTint: 0x081e22,
        lockSunDirection: [-0.52, 0.42, 0.74],
    },
};

const TIME_OVERRIDES: Record<TimeOfDay, {
    dir: [number, number, number];
    sunHex: number;
    powerMult: number;
    skyHex: number;
    earthHex: number;
    fillMult: number;
    fogHex: number;
    densityMult: number;
    zenithHex: number;
    rimHex: number;
}> = {
    // 清晨：明朗黄金斜阳（26° 柔和长影，阴影通透不死黑，建筑与士兵层次分明）
    morning: {
        dir: [-0.76, 0.44, 0.48],
        sunHex: 0xffd182,
        powerMult: 1.0,
        skyHex: 0xa6cde8,
        earthHex: 0x5c6d48,
        fillMult: 1.08,
        fogHex: 0xeddcb2,
        densityMult: 0.94,
        zenithHex: 0x5886ad,
        rimHex: 0xffdc96,
    },
    // 正午：高角度明澈白金日光，高明度蓝天、通透远景
    noon: {
        dir: [-0.18, 0.93, 0.32],
        sunHex: 0xfff3dc,
        powerMult: 0.92,
        skyHex: 0xc2dff4,
        earthHex: 0x55643e,
        fillMult: 1.24,
        fogHex: 0xdce6df,
        densityMult: 0.64,
        zenithHex: 0x5f92c2,
        rimHex: 0xfff0c8,
    },
    // 傍晚：柔和琥珀残阳、紫蓝天光补光防死黑
    evening: {
        dir: [0.82, 0.30, -0.48],
        sunHex: 0xff8c52,
        powerMult: 1.0,
        skyHex: 0x9590c2,
        earthHex: 0x483830,
        fillMult: 1.06,
        fogHex: 0xd79672,
        densityMult: 1.08,
        zenithHex: 0x45466e,
        rimHex: 0xffa66e,
    },
};

export interface AtmosphereState {
    mode: ExtendedLighting;
    timeOfDay: TimeOfDay;
    sunColor: T.Color;
    skyColor: T.Color;
    groundColor: T.Color;
    fogColor: T.Color;
    rimColor: T.Color;
    vignetteTint: T.Color;
    sunDirection: T.Vector3;
    bloomBoost: number;
    sanityDistortion: number;
    rainWetness: number;
    /** 0..1: 异界日蚀/深渊腐化强度（eldritch_eclipse = 1, abyssal_fog = 0.78, 常规 1815 = 0） */
    eclipseFactor: number;
}

const activeAtmosphere: AtmosphereState = {
    mode: 'golden',
    timeOfDay: 'morning',
    sunColor: new T.Color(0xffbe66),
    skyColor: new T.Color(0x9dc0d8),
    groundColor: new T.Color(0x3d492f),
    fogColor: new T.Color(0xedd29a),
    rimColor: new T.Color(0xffd185),
    vignetteTint: new T.Color(0x1e160d),
    sunDirection: new T.Vector3(-0.87, 0.27, 0.41).normalize(),
    bloomBoost: 1,
    sanityDistortion: 0,
    rainWetness: 0,
    eclipseFactor: 0,
};

export function getAtmosphereState(): Readonly<AtmosphereState> {
    return activeAtmosphere;
}

export class BattlefieldLight {
    static active?: BattlefieldLight;
    sun = new T.DirectionalLight();
    hemi = new T.HemisphereLight();
    flashes = Array.from({ length: 9 }, () => new T.PointLight(0xffa341, 0, 18, 1.55));
    mode: Lighting = 'golden';
    activePreset: ExtendedLighting = 'golden';
    timeOfDay: TimeOfDay = 'morning';
    rim = new T.Color();

    private skyMat = new T.ShaderMaterial({
        side: T.BackSide,
        depthWrite: false,
        uniforms: {
            top: { value: new T.Color() },
            haze: { value: new T.Color() },
            sunColor: { value: new T.Color() },
            sunDir: { value: new T.Vector3() },
            eclipse: { value: 0 },
            phase: { value: 0 },
        },
        vertexShader: `
            varying vec3 vDir;
            void main() {
                vDir = normalize(position);
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
        `,
        fragmentShader: `
            uniform vec3 top, haze, sunColor, sunDir;
            uniform float eclipse, phase;
            varying vec3 vDir;
            void main() {
                float h = vDir.y;
                vec3 sky = mix(haze, top, smoothstep(-0.06, 0.72, h));
                float mu = max(0.0, dot(normalize(vDir), normalize(sunDir)));
                // 地平线太阳能辉与低角度暖光晕
                if (eclipse < 0.01) {
                    sky += sunColor * (pow(mu, 10.0) * 0.18 + pow(mu, 96.0) * 0.42);
                } else {
                    // A low eclipsed disk against the horizon, lit by diffuse sky from above.
                    vec3 axis = normalize(vec3(.17, .038, -.98));
                    vec3 dir = normalize(vDir);
                    if (dot(dir, axis) > .97) {
                        vec3 right = normalize(cross(axis, vec3(0., 1., 0.)));
                        vec2 q = vec2(dot(dir, right), dot(dir, cross(right, axis)));
                        float a = atan(q.y, q.x), r = length(q), radius = .045;
                        float rim = r - radius;
                        float braid = .5 + .5 * sin(19. * a + phase * .45 + 2.4 * sin(7. * a - phase * .3));
                        float strand = .5 + .5 * sin(53. * a + rim * 81. - phase * .73);
                        float outer = exp(-max(0., rim) / (0.006 + .008 * braid)) * (.18 + .18 * strand);
                        float thread = exp(-abs(rim - .003 * sin(11. * a + phase * .3)) * 470.);
                        sky += vec3(.15, .25, .24) * outer + mix(vec3(.20, .10, .31), vec3(.28, .58, .45), braid) * thread;
                        sky = mix(vec3(.014, .008, .024), sky, smoothstep(-.0015, .0005, rim));
                    }
                }
                gl_FragColor = vec4(sky, 1.0);
            }
        `,
    });

    private direction = new T.Vector3(-0.87, 0.27, 0.41).normalize();
    private right = new T.Vector3().crossVectors(new T.Vector3(0, 1, 0), this.direction).normalize();
    private up = new T.Vector3().crossVectors(this.direction, this.right);
    private center = new T.Vector3();

    constructor(private scene: T.Scene) {
        this.sun.castShadow = true;
        this.sun.shadow.mapSize.set(2048, 2048);
        this.sun.shadow.normalBias = 0.03;
        this.sun.shadow.bias = -0.00018;
        this.sun.shadow.radius = 1.25;
        this.sun.shadow.camera.near = 1;
        this.sun.shadow.camera.far = 920;
        const sky = new T.Mesh(new T.SphereGeometry(950, 24, 14), this.skyMat);
        sky.renderOrder = -5;
        scene.add(this.sun, this.sun.target, this.hemi, sky, ...this.flashes);
        BattlefieldLight.active = this;
        (globalThis as Record<string, unknown>).__applyAtmospherePreset = (id: string) => this.set(id);
        this.set('golden');
    }

    static registerPreset(id: string, config: LightingPresetConfig) {
        (presets as Record<string, LightingPresetConfig>)[id] = config;
    }

    static listPresets(): string[] {
        return Object.keys(presets);
    }

    setTime(time: TimeOfDay) {
        this.timeOfDay = time;
        this.apply();
    }

    set(mode: ExtendedLighting | string) {
        const resolved: ExtendedLighting = Object.hasOwn(presets, mode) ? (mode as ExtendedLighting) : 'golden';
        this.activePreset = resolved;
        this.mode = resolved;
        this.apply();
    }

    private apply() {
        const preset = presets[this.activePreset] ?? presets.golden;
        const tod = TIME_OVERRIDES[this.timeOfDay] ?? TIME_OVERRIDES.morning;

        if (preset.lockSunDirection) {
            this.direction.set(...preset.lockSunDirection).normalize();
        } else if (this.activePreset === 'golden') {
            this.direction.set(...tod.dir).normalize();
        } else if (this.activePreset === 'storm') {
            this.direction.set(tod.dir[0] * 0.7, Math.max(0.38, tod.dir[1]), tod.dir[2] * 0.7).normalize();
        } else {
            this.direction.set(tod.dir[0] * 0.65, Math.max(0.32, tod.dir[1]), tod.dir[2] * 0.65).normalize();
        }
        this.right.crossVectors(new T.Vector3(0, 1, 0), this.direction).normalize();
        this.up.crossVectors(this.direction, this.right);

        const isGolden = this.activePreset === 'golden';
        const sunColor = isGolden ? tod.sunHex : preset.sun;
        const sunPower = isGolden ? preset.power * tod.powerMult : preset.power;
        const skyColor = isGolden ? tod.skyHex : preset.sky;
        const groundColor = isGolden ? tod.earthHex : preset.earth;
        const fillPower = isGolden ? preset.fill * tod.fillMult : preset.fill;
        const fogColor = isGolden ? tod.fogHex : preset.fog;
        const fogDensity = isGolden ? preset.density * tod.densityMult : preset.density;
        const zenithColor = isGolden ? tod.zenithHex : preset.zenith;
        const rimColor = isGolden ? tod.rimHex : preset.rim;

        this.rim.setHex(rimColor);
        this.sun.color.setHex(sunColor);
        this.sun.intensity = sunPower;
        this.hemi.color.setHex(skyColor);
        this.hemi.groundColor.setHex(groundColor);
        this.hemi.intensity = fillPower;
        this.scene.fog = new T.FogExp2(fogColor, fogDensity);
        this.scene.background = new T.Color(fogColor);

        this.skyMat.uniforms.haze.value.setHex(fogColor);
        this.skyMat.uniforms.top.value.setHex(zenithColor);
        this.skyMat.uniforms.sunColor.value.setHex(sunColor);
        this.skyMat.uniforms.sunDir.value.copy(this.direction);
        this.skyMat.uniforms.eclipse.value = this.activePreset === 'eldritch_eclipse' ? 1 : 0;

        for (const l of this.flashes) {
            l.color.setHex(this.activePreset === 'eldritch_eclipse' ? 0xf2aa5c : 0xffa341);
            l.decay = 2.0;
        }

        activeAtmosphere.mode = this.activePreset;
        activeAtmosphere.timeOfDay = this.timeOfDay;
        activeAtmosphere.sunColor.setHex(sunColor);
        activeAtmosphere.skyColor.setHex(skyColor);
        activeAtmosphere.groundColor.setHex(groundColor);
        activeAtmosphere.fogColor.setHex(fogColor);
        activeAtmosphere.rimColor.setHex(rimColor);
        activeAtmosphere.vignetteTint.setHex(preset.vignetteTint ?? 0x1a140c);
        activeAtmosphere.sunDirection.copy(this.direction);
        activeAtmosphere.bloomBoost = preset.bloomBoost ?? 1;
        activeAtmosphere.sanityDistortion = preset.sanityDistortion ?? 0;
        activeAtmosphere.rainWetness = preset.rainWetness ?? 0;
        activeAtmosphere.eclipseFactor =
            this.activePreset === 'eldritch_eclipse'
                ? 1.0
                : this.activePreset === 'abyssal_fog'
                  ? 0.78
                  : 0.0;
    }

    flash(x: number, y: number, z: number, big: boolean) {
        let light = this.flashes[0];
        for (const p of this.flashes) {
            if (!big && p.intensity > 0 && p.position.distanceToSquared(this.center.set(x, y, z)) < 10) {
                light = p;
                break;
            }
            if (p.intensity < light.intensity) light = p;
        }
        light.position.set(x, y + 1.32, z);
        light.distance = big ? 9.2 : 4.6;
        const modeScale = this.activePreset === 'golden' && this.timeOfDay === 'noon' ? 0.88 : 1.02;
        // R5-07: 保持明快瞬时火光照亮炮口与初烟，同时快速消退杜绝过曝死白
        light.intensity = Math.max(light.intensity, (big ? 16.5 : 4.0) * modeScale);
    }

    update(target: T.Vector3, distance: number, aspect: number, dt: number) {
        this.skyMat.uniforms.phase.value += dt;
        for (const p of this.flashes) {
            p.intensity *= Math.exp(-dt * 19);
            if (p.intensity < 0.02) p.intensity = 0;
        }
        const maxShadowRadius = distance > 280 ? 255 : 160;
        const radius = Math.min(maxShadowRadius, Math.max(14, Math.ceil(distance * 0.36 * Math.max(aspect, 1.55) / 2) * 2));
        const texel = (2 * radius) / 2048;
        const c = this.center.copy(target);
        c.addScaledVector(this.right, Math.round(c.dot(this.right) / texel) * texel - c.dot(this.right));
        c.addScaledVector(this.up, Math.round(c.dot(this.up) / texel) * texel - c.dot(this.up));
        this.sun.target.position.copy(c);
        this.sun.position.copy(c).addScaledVector(this.direction, 320);
        const cam = this.sun.shadow.camera;
        if (cam.right !== radius) {
            cam.left = cam.bottom = -radius;
            cam.right = cam.top = radius;
            cam.updateProjectionMatrix();
        }
    }

    reset() {
        for (const l of this.flashes) l.intensity = 0;
    }
}
