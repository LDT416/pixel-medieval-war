import * as T from 'three';
import { BattlefieldLight, getAtmosphereState } from './lightingPresets';

export const MAX_DC_FLASHES = 6;

export interface DeadcellsMaterialBundle {
    material: T.ShaderMaterial;
    depthMaterial: T.ShaderMaterial;
    uniforms: {
        uMap: { value: T.Texture };
        uNormalMap: { value: T.Texture };
        uEmissiveMap: { value: T.Texture };
        uHasEmissive: { value: number };
        uEmissiveStrength: { value: number };
        uSunDirView: { value: T.Vector3 };
        uSunColor: { value: T.Color };
        uSkyColor: { value: T.Color };
        uGroundColor: { value: T.Color };
        uRimColor: { value: T.Color };
        uFogColor: { value: T.Color };
        uFogDensity: { value: number };
        uOpacity: { value: number };
        uMoodDarken: { value: number };
        uFlashCount: { value: number };
        uFlashPos: { value: T.Vector3[] };
        uFlashColor: { value: T.Color[] };
        uFlashPower: { value: number[] };
    };
}

let dummyBlackTex: T.DataTexture | undefined;
function getDummyBlackTex(): T.DataTexture {
    if (!dummyBlackTex) {
        dummyBlackTex = new T.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, T.RGBAFormat);
        dummyBlackTex.needsUpdate = true;
    }
    return dummyBlackTex;
}

const VERT_SHADER = /* glsl */ `
attribute vec4 aUvRect;
attribute vec4 aFlipTint;

varying vec2 vAtlasUv;
varying vec3 vWorldPos;
varying vec3 vTint;
varying float vFlipX;
varying float vFogDepth;

void main() {
    vFlipX = aFlipTint.x;
    vTint = aFlipTint.yzw;
    vec2 localUv = vec2(mix(uv.x, 1.0 - uv.x, aFlipTint.x), uv.y);
    vAtlasUv = aUvRect.xy + localUv * aUvRect.zw;

    vec4 worldPosition = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vWorldPos = worldPosition.xyz;
    vec4 mvPosition = viewMatrix * worldPosition;
    vFogDepth = -mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;
}
`;

const FRAG_SHADER = /* glsl */ `
precision highp float;

uniform sampler2D uMap;
uniform sampler2D uNormalMap;
uniform sampler2D uEmissiveMap;
uniform float uHasEmissive;
uniform float uEmissiveStrength;

uniform vec3 uSunDirView;
uniform vec3 uSunColor;
uniform vec3 uSkyColor;
uniform vec3 uGroundColor;
uniform vec3 uRimColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uOpacity;
uniform float uMoodDarken;

uniform int uFlashCount;
uniform vec3 uFlashPos[${MAX_DC_FLASHES}];
uniform vec3 uFlashColor[${MAX_DC_FLASHES}];
uniform float uFlashPower[${MAX_DC_FLASHES}];

varying vec2 vAtlasUv;
varying vec3 vWorldPos;
varying vec3 vTint;
varying float vFlipX;
varying float vFogDepth;

void main() {
    vec4 texel = texture2D(uMap, vAtlasUv);
    if (texel.a < 0.45) discard;

    vec3 albedo = texel.rgb * vTint;

    // Decode view-space tangent normal (+X right, +Y up, +Z toward camera)
    vec3 nRaw = texture2D(uNormalMap, vAtlasUv).xyz * 2.0 - 1.0;
    if (vFlipX > 0.5) nRaw.x = -nRaw.x;
    float nLen = length(nRaw);
    vec3 N = nLen > 0.05 ? (nRaw / nLen) : vec3(0.0, 0.0, 1.0);

    // Dead-Cells crisp painterly directional light + subtle cel banding
    vec3 L = normalize(uSunDirView);
    float ndl = dot(N, L);
    float diffuseBand = mix(
        clamp(ndl * 0.55 + 0.45, 0.12, 1.0),
        smoothstep(-0.15, 0.12, ndl) * 0.55 + smoothstep(0.32, 0.58, ndl) * 0.30 + 0.25,
        0.52
    );

    // Hemisphere sky/ground ambient from normal Y (properly scales down in storm/eclipse/evening so soldiers NEVER glow neon!)
    float hemiMix = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 hemiLight = (mix(uGroundColor, uSkyColor, hemiMix) * 0.58 + vec3(0.09, 0.09, 0.11)) * uMoodDarken;
    vec3 sunLight = uSunColor * diffuseBand * (0.90 * uMoodDarken);

    // Subtle crisp rim highlight near grazing normals
    float rimFactor = pow(clamp(1.0 - max(N.z, 0.0), 0.0, 1.0), 2.2) * (0.20 * uMoodDarken);
    vec3 lit = albedo * (hemiLight + sunLight) + uRimColor * rimFactor * albedo;

    // Live dynamic cannon muzzle flashes & explosions lighting 2.5D Normal Maps!
    for (int i = 0; i < ${MAX_DC_FLASHES}; i++) {
        if (i >= uFlashCount) break;
        float power = uFlashPower[i];
        if (power <= 0.01) continue;
        vec3 delta = uFlashPos[i] - vWorldPos;
        float dist = length(delta);
        float atten = power / (1.0 + 0.026 * dist * dist);
        if (atten > 0.008) {
            // Project world flash direction roughly into billboard view space
            vec3 fDir = normalize(vec3(delta.x, delta.y + 0.65, max(1.2, abs(delta.z) * 0.6 + 1.5)));
            float fNdl = clamp(dot(N, fDir) * 0.72 + 0.28, 0.18, 1.0);
            lit += albedo * uFlashColor[i] * (atten * fNdl * 1.32);
        }
    }

    // Optional warm window/lantern emissive glow for evening/storm/eclipse
    if (uHasEmissive > 0.5 && uEmissiveStrength > 0.01) {
        vec4 emis = texture2D(uEmissiveMap, vAtlasUv);
        lit += emis.rgb * (emis.a * uEmissiveStrength);
    }

    // Match scene FogExp2
    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
    vec3 finalRgb = mix(lit, uFogColor, clamp(fogFactor, 0.0, 0.92));

    gl_FragColor = vec4(finalRgb, texel.a * uOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

export function createDeadcellsMaterial(
    diffuseMap: T.Texture,
    normalMap: T.Texture,
    emissiveMap?: T.Texture,
): DeadcellsMaterialBundle {
    diffuseMap.minFilter = diffuseMap.magFilter = T.NearestFilter;
    diffuseMap.generateMipmaps = false;
    diffuseMap.colorSpace = T.SRGBColorSpace;
    diffuseMap.needsUpdate = true;

    normalMap.minFilter = normalMap.magFilter = T.NearestFilter;
    normalMap.generateMipmaps = false;
    normalMap.colorSpace = T.NoColorSpace;
    normalMap.needsUpdate = true;

    const eMap = emissiveMap ?? getDummyBlackTex();
    if (emissiveMap) {
        emissiveMap.minFilter = emissiveMap.magFilter = T.NearestFilter;
        emissiveMap.generateMipmaps = false;
        emissiveMap.colorSpace = T.SRGBColorSpace;
        emissiveMap.needsUpdate = true;
    }

    const uniforms: DeadcellsMaterialBundle['uniforms'] = {
        uMap: { value: diffuseMap },
        uNormalMap: { value: normalMap },
        uEmissiveMap: { value: eMap },
        uHasEmissive: { value: emissiveMap ? 1 : 0 },
        uEmissiveStrength: { value: 0 },
        uSunDirView: { value: new T.Vector3(-0.45, 0.55, 0.7).normalize() },
        uSunColor: { value: new T.Color(0xffd082) },
        uSkyColor: { value: new T.Color(0xaad0ec) },
        uGroundColor: { value: new T.Color(0x5c6d48) },
        uRimColor: { value: new T.Color(0xffda94) },
        uFogColor: { value: new T.Color(0xeddcb4) },
        uFogDensity: { value: 0.00072 },
        uOpacity: { value: 1 },
        uMoodDarken: { value: 1 },
        uFlashCount: { value: 0 },
        uFlashPos: { value: Array.from({ length: MAX_DC_FLASHES }, () => new T.Vector3()) },
        uFlashColor: { value: Array.from({ length: MAX_DC_FLASHES }, () => new T.Color(0xffa341)) },
        uFlashPower: { value: Array.from({ length: MAX_DC_FLASHES }, () => 0) },
    };

    const material = new T.ShaderMaterial({
        vertexShader: VERT_SHADER,
        fragmentShader: FRAG_SHADER,
        uniforms,
        side: T.DoubleSide,
        transparent: false,
    });

    const depthMaterial = new T.ShaderMaterial({
        uniforms: {
            uMap: { value: diffuseMap },
        },
        vertexShader: /* glsl */ `
            attribute vec4 aUvRect;
            attribute vec4 aFlipTint;
            varying vec2 vAtlasUv;
            void main() {
                vec2 localUv = vec2(mix(uv.x, 1.0 - uv.x, aFlipTint.x), uv.y);
                vAtlasUv = aUvRect.xy + localUv * aUvRect.zw;
                gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
            }
        `,
        fragmentShader: /* glsl */ `
            #include <packing>
            uniform sampler2D uMap;
            varying vec2 vAtlasUv;
            void main() {
                if (texture2D(uMap, vAtlasUv).a < 0.45) discard;
                gl_FragColor = packDepthToRGBA(gl_FragCoord.z);
            }
        `,
        side: T.DoubleSide,
    });

    return { material, depthMaterial, uniforms };
}

const _tmpSun = new T.Vector3();

/** Sync scene atmosphere, sun vector, emissive window glow, and live cannon flashes into a Dead-Cells shader bundle. */
export function syncDeadcellsLighting(
    bundle: DeadcellsMaterialBundle,
    cameraYaw: number,
    scene: T.Scene,
    extraFlashes?: readonly { x: number; y: number; z: number; power: number }[],
) {
    const atmo = getAtmosphereState();
    const u = bundle.uniforms;

    // Rotate world sun direction into billboard-facing camera space
    const c = Math.cos(cameraYaw);
    const s = Math.sin(cameraYaw);
    _tmpSun.set(
        atmo.sunDirection.x * c - atmo.sunDirection.z * s,
        atmo.sunDirection.y,
        Math.max(0.32, atmo.sunDirection.x * s + atmo.sunDirection.z * c + 0.42),
    ).normalize();
    u.uSunDirView.value.copy(_tmpSun);

    u.uSunColor.value.copy(atmo.sunColor);
    u.uSkyColor.value.copy(atmo.skyColor);
    u.uGroundColor.value.copy(atmo.groundColor);
    u.uRimColor.value.copy(atmo.rimColor);
    u.uFogColor.value.copy(atmo.fogColor);

    const fog = scene.fog as T.FogExp2 | null;
    u.uFogDensity.value = fog && 'density' in fog ? fog.density : 0.00072;

    // Auto-ignite cozy lantern/window emissives & properly darken 2.5D sprites in storm/eclipse/evening!
    const isDark =
        atmo.timeOfDay === 'evening' ||
        atmo.mode === 'storm' ||
        atmo.mode === 'eldritch_eclipse' ||
        atmo.mode === 'abyssal_fog';
    u.uEmissiveStrength.value = isDark ? (atmo.mode === 'eldritch_eclipse' ? 1.55 : 1.15) : 0.08;
    u.uMoodDarken.value =
        atmo.mode === 'eldritch_eclipse' || atmo.mode === 'abyssal_fog'
            ? 0.48
            : atmo.mode === 'storm'
              ? 0.56
              : atmo.timeOfDay === 'evening'
                ? 0.72
                : atmo.mode === 'fog'
                  ? 0.84
                  : 1.0;

    // Collect active flashes from BattlefieldLight + any local cannon fire pulses
    let fIdx = 0;
    const activeLight = BattlefieldLight.active;
    if (activeLight) {
        for (let i = 0; i < activeLight.flashes.length && fIdx < MAX_DC_FLASHES; i++) {
            const fl = activeLight.flashes[i];
            if (fl.intensity > 0.15) {
                u.uFlashPos.value[fIdx].copy(fl.position);
                u.uFlashColor.value[fIdx].copy(fl.color);
                u.uFlashPower.value[fIdx] = Math.min(2.6, fl.intensity * 0.16);
                fIdx++;
            }
        }
    }
    if (extraFlashes) {
        for (let i = 0; i < extraFlashes.length && fIdx < MAX_DC_FLASHES; i++) {
            const ef = extraFlashes[i];
            if (ef.power > 0.05) {
                u.uFlashPos.value[fIdx].set(ef.x, ef.y, ef.z);
                u.uFlashColor.value[fIdx].setHex(0xffa43c);
                u.uFlashPower.value[fIdx] = ef.power;
                fIdx++;
            }
        }
    }
    u.uFlashCount.value = fIdx;
}

export function createInstancedBillboardGeometry(cap: number): {
    geom: T.PlaneGeometry;
    uvAttr: T.InstancedBufferAttribute;
    flipTintAttr: T.InstancedBufferAttribute;
} {
    const geom = new T.PlaneGeometry(1, 1);
    geom.translate(0, 0.5, 0);
    const uvAttr = new T.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    const flipTintAttr = new T.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    uvAttr.setUsage(T.DynamicDrawUsage);
    flipTintAttr.setUsage(T.DynamicDrawUsage);
    geom.setAttribute('aUvRect', uvAttr);
    geom.setAttribute('aFlipTint', flipTintAttr);
    return { geom, uvAttr, flipTintAttr };
}
