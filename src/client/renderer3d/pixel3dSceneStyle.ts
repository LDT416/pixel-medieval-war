import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BiomeId } from '../../sim/maps';
import { getAtmosphereState } from './lightingPresets';

const surfaces = ['stoneAshlar', 'plasterTimber', 'terracottaRoof', 'slateRoof', 'agedWood',
    'brickBastion', 'sandbagWicker', 'plain'] as const;
export type PixelSurface = typeof surfaces[number];
export const pixelLayer = Object.fromEntries(surfaces.map((name, index) => [name, index])) as Record<PixelSurface, number>;
export const pitchedRoofSnowMinUp = 0.42;

const SIZE = 64;
function grain(x: number, y: number): number {
    let h = Math.imul(x + 57, 0x27d4eb2d) ^ Math.imul(y + 97, 0x165667b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    return (h >>> 28) - 7;
}

// Patterns repeat at 64 texels. Broad courses read at battle zoom; chipped lips,
// loom crossings and broken highlights become visible on close inspection.
function pigment(surface: PixelSurface, x: number, y: number): [number, number] {
    const speck = grain(x, y) * 0.55 + grain(x >> 2, y >> 1) * 0.8;
    const row = y >> 3;
    const bx = (x + (row % 2) * 8) % 16;
    const by = y % 8;
    switch (surface) {
        case 'stoneAshlar':
        case 'brickBastion': {
            const brick = surface === 'brickBastion';
            const joint = bx === 0 || by === 0 || (by === 1 && bx > 13);
            const block = grain(((x + (row % 2) * 8) >> 4) % 4, row);
            return [joint ? (brick ? 0x594e48 : 0x595650) : (brick ? 0x925e4e : 0xaba08b),
            speck + (joint ? 0 : block * 1.8 + (by === 1 || bx === 1 ? 13 : by === 7 ? -10 : 0))];
        }
        case 'plasterTimber': {
            const post = x % 32 < 3 || y % 32 < 3 || (x + (y < 32 ? y : -y) + 64) % 64 < 3;
            return [post ? 0x635044 : 0xcfc4ad, speck + (post ? (x % 3) * 3 : grain(x >> 3, y >> 3))];
        }
        case 'terracottaRoof': {
            const ridge = [1, 8, 15, 10, 0, -6, -13, -10][bx % 8];
            const lip = (y + (bx % 8 < 4 ? 1 : 0)) % 8;
            return [0x9e6957, speck + ridge + (lip === 0 ? -24 : lip === 1 ? 10 : 0)];
        }
        case 'slateRoof':
            return [0x66747a, speck + grain((x + row % 2 * 8) >> 4, row)
                + (by === 0 || bx === 0 ? -22 : by === 1 ? 13 : 0)];
        case 'agedWood': {
            const grainLine = Math.round(2 * Math.sin(x * Math.PI / 32 + (y >> 3)));
            const ring = (y + grainLine + 64) % 8;
            return [0x93785c, speck + (y % 16 === 0 ? -28 : ring < 2 ? -12 : ring === 2 ? 10 : 0)];
        }
        case 'sandbagWicker': {
            const weave = ((x >> 1) + (y >> 1)) % 2 ? 5 : -5;
            return [0xa99976, speck + weave + (by === 0 || bx === 0 ? -19 : by < 3 ? 10 : 0)];
        }
        case 'plain': return [0xe5dfd4, speck * 0.35];
    }
}

let textureArray: T.DataArrayTexture | undefined;
const meanPigments = surfaces.map(() => new T.Color(0, 0, 0));
function architecturalTextures(): T.DataArrayTexture {
    if (textureArray) return textureArray;
    const data = new Uint8Array(SIZE * SIZE * 4 * surfaces.length);
    const texel = new T.Color();
    surfaces.forEach((surface, layer) => {
        for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
            const [rgb, delta] = pigment(surface, x, y);
            const i = ((layer * SIZE + y) * SIZE + x) * 4;
            data[i] = Math.round((rgb >> 16) + delta);
            data[i + 1] = Math.round(((rgb >> 8) & 255) + delta);
            data[i + 2] = Math.round((rgb & 255) + delta);
            data[i + 3] = 255;
            meanPigments[layer].add(texel.setRGB(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255, T.SRGBColorSpace));
        }
        meanPigments[layer].multiplyScalar(1 / (SIZE * SIZE));
    });
    textureArray = new T.DataArrayTexture(data, SIZE, SIZE, surfaces.length);
    textureArray.name = '1815 architectural pigments';
    textureArray.colorSpace = T.SRGBColorSpace;
    textureArray.magFilter = textureArray.minFilter = T.NearestFilter;
    textureArray.wrapS = textureArray.wrapT = T.RepeatWrapping;
    textureArray.needsUpdate = true;
    return textureArray;
}

const snow = { value: 0 }, glow = { value: 0 };
export function updatePixel3dAtmosphere(biome: BiomeId): void {
    const atmo = getAtmosphereState();
    snow.value = biome === 'winter' ? 1 : 0;
    glow.value = Number(atmo.timeOfDay === 'evening' || atmo.mode === 'storm' || atmo.mode === 'eldritch_eclipse');
}

export interface Pixel3dMaterialOptions {
    surface?: PixelSurface;
    color?: T.ColorRepresentation;
    /** A Kenney palette supplies semantic labels in its original UV space. */
    palette?: T.Texture | null;
    kenney?: boolean;
    masonry?: boolean;
    batch?: boolean;
    window?: boolean;
    density?: number;
    baseAo?: boolean;
}

export function createPixel3dMaterial(opts: Pixel3dMaterialOptions = {}): T.MeshStandardMaterial {
    const palette = opts.palette;
    if (palette) {
        palette.colorSpace = T.SRGBColorSpace;
        palette.minFilter = palette.magFilter = T.NearestFilter;
        palette.needsUpdate = true;
    }
    const mat = new T.MeshStandardMaterial({
        color: opts.color ?? 0xf4ede0, map: palette ?? null, roughness: 0.95, metalness: 0,
        vertexColors: !!opts.batch,
    });
    const kit = opts.kenney || !!palette;
    mat.customProgramCacheKey = () => '1815-pigment-' + [!!opts.batch, !!palette, kit, !!opts.masonry].join('-');
    mat.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, {
            uPigments: { value: architecturalTextures() }, uSnowAmount: snow, uNightGlow: glow,
            uLayer: { value: surfaces.indexOf(opts.surface ?? 'stoneAshlar') },
            uWindow: { value: Number(!!opts.window) }, uDensity: { value: opts.density ?? 0.48 },
            uSnowTint: { value: new T.Color(0xcfd8e2) }, uSnowCeiling: { value: new T.Color(0xe4e9ef) },
            uGlowTint: { value: new T.Color(0xf2b85c) },
            uInk: { value: new T.Color(0x171a20) },
            uMeanPigments: { value: meanPigments }, uBaseAo: { value: Number(opts.baseAo !== false) },
        });
        const varyings = 'varying vec3 vPaintPos, vPaintN, vUprightN;\nvarying vec4 vSurfaceInfo;\n';
        shader.vertexShader = varyings + (opts.batch
            ? 'attribute vec3 paintPos, paintNormal, surfaceInfo;\n'
            : 'uniform float uLayer, uWindow;\n' + (kit ? 'attribute vec3 kitPaint;\n' : '')) +
            shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
                vUprightN = transformNormalByInverseViewMatrix(transformedNormal, viewMatrix);
                ${opts.batch ? 'vPaintPos = paintPos; vPaintN = paintNormal; vSurfaceInfo = vec4(surfaceInfo, 0.);'
                    : `vPaintPos = position; vPaintN = normal;
                       vSurfaceInfo = vec4(${kit ? 'kitPaint.xy' : 'uLayer, uWindow'}, position.y, ${kit ? 'kitPaint.z' : '0.'});`}`);
        shader.fragmentShader = varyings + `
            uniform highp sampler2DArray uPigments;
            uniform float uSnowAmount, uNightGlow, uDensity;
            uniform vec3 uSnowTint, uSnowCeiling, uGlowTint, uInk;
            uniform vec3 uMeanPigments[8];
            uniform float uBaseAo;
        ` + shader.fragmentShader.replace('#include <map_fragment>', `
            float layer = vSurfaceInfo.x;
            float windowMask = vSurfaceInfo.y;
            vec3 dye = vec3(1.0);
            ${kit ? `
                vec3 swatch = ${palette ? 'texture2D(map, vMapUv).rgb' : 'vec3(.5)'};
                float hi = max(max(swatch.r, swatch.g), swatch.b);
                if (windowMask > 1.5) {
                    layer = 7.; dye = vec3(.07,.088,.094); windowMask = 1.;
                } else if (layer < 0.) {
                    windowMask *= 1. - smoothstep(.065, .14, hi);
                    if (hi < .12) { layer = 7.; dye = vec3(.10,.11,.12); }
                    else if (swatch.g > swatch.r * 1.7 || swatch.b > swatch.r * 1.7) layer = 3.;
                    else if (swatch.r > swatch.g * 2.2 && swatch.r > .38) layer = 2.;
                    else if (swatch.r > swatch.b * 2.5 && swatch.g < swatch.r * .76) layer = 4.;
                    else if (hi > .48) layer = ${opts.masonry ? '0.' : '1.'};
                    else layer = 0.;
                }
            ` : ''}
            vec3 w = pow(abs(normalize(vPaintN)), vec3(5.0));
            w /= max(.0001, w.x + w.y + w.z);
            vec3 p = vPaintPos * uDensity;
            vec3 pigment = texture(uPigments, vec3(p.zy,layer)).rgb * w.x
                         + texture(uPigments, vec3(p.xz,layer)).rgb * w.y
                         + texture(uPigments, vec3(p.xy,layer)).rgb * w.z;
            // Fade sub-pixel mortar and grain into the mean pigment at strategic zoom.
            // Close views keep nearest-neighbour steps on all three projection planes.
            vec3 footprint = fwidth(p) * 64.;
            float minify = dot(w, vec3(max(footprint.y,footprint.z), max(footprint.x,footprint.z), max(footprint.x,footprint.y)));
            pigment = mix(pigment, uMeanPigments[int(layer + .5)], smoothstep(2., 12., minify) * .82);
            float baseAo = 1. - uBaseAo * .28 * (1. - smoothstep(-.12, 1.65, vSurfaceInfo.z));
            diffuseColor.rgb *= pigment * dye * baseAo;
        `).replace('#include <color_fragment>', `#include <color_fragment>
            float snowCover = 0.;
            if (uSnowAmount > 0.) {
                float fleck = fract(dot(mod(floor(vPaintPos * 12.), 17.), vec3(.313,.719,.537)));
                float up = normalize(vUprightN).y;
                bool tiledRoof = layer == ${pixelLayer.terracottaRoof}. || layer == ${pixelLayer.slateRoof}.;
                bool masonry = layer == ${pixelLayer.stoneAshlar}. || layer == ${pixelLayer.brickBastion}.;
                float roofSlope = step(${pitchedRoofSnowMinUp}, up);
                vec3 snowColor = uSnowTint * (.85 + .15 * fleck);
                snowCover = (tiledRoof ? roofSlope : smoothstep(.62, .76, up)) * (.87 + .13 * fleck);
                if (tiledRoof && vSurfaceInfo.w >= 1.) {
                    // Quantized drift edges keep the lower roof courses visible.
                    vec2 cell = floor(vPaintPos.xz * 8.);
                    float drift = fract(dot(mod(floor(cell / 4.), 17.), vec2(.317, .613)));
                    float chip = fract(dot(mod(cell, 17.), vec2(.737, .421)));
                    float snowline = .22 + .08 * drift + .03 * chip;
                    snowCover = roofSlope * step(snowline, vSurfaceInfo.w - 1.);
                    snowColor = uSnowCeiling * (.89 + .11 * fleck);
                } else if (masonry) {
                    // Copings and paving have a continuous cap on their flat tops.
                    float cap = smoothstep(.9, .99, up);
                    snowCover = mix(snowCover, 1., cap);
                    snowColor = mix(snowColor, uSnowCeiling * (.94 + .06 * fleck), cap);
                }
                snowCover *= uSnowAmount;
                diffuseColor.rgb = mix(diffuseColor.rgb, snowColor, snowCover);
            }
            totalEmissiveRadiance += uGlowTint * windowMask * uNightGlow * .94;`)
                .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
            // Quantize incident irradiance, preserving the hue, range and attenuation of real lights.
            vec3 paintIrradiance = reflectedLight.directDiffuse / max(diffuseColor.rgb, vec3(.012));
            float level = dot(paintIrradiance, vec3(.2126,.7152,.0722));
            float band = .12 + .38 * smoothstep(.16,.24,level) + .48 * smoothstep(.53,.66,level);
            reflectedLight.directDiffuse *= mix(1., band / max(.09,level), .58);`)
                .replace('#include <opaque_fragment>', `
            float grazing = pow(1. - abs(dot(normal, normalize(vViewPosition))), 3.);
            float crease = clamp(length(fwidth(normal)), 0., 1.);
            outgoingLight = mix(outgoingLight, uInk, min(.28, .20 * crease + .10 * grazing));
            #include <opaque_fragment>`)
                .replace('#include <dithering_fragment>', `#include <dithering_fragment>
            if (snowCover > 0.) {
                gl_FragColor.rgb = min(gl_FragColor.rgb, linearToOutputTexel(vec4(uSnowCeiling, 1.)).rgb);
            }`);
    };
    return mat;
}

export type Point3 = [number, number, number];
export function frameAt(x: number, y: number, z: number, yaw = 0, scale = 1): T.Matrix4 {
    return new T.Matrix4().makeRotationY(yaw).scale(new T.Vector3(scale, scale, scale)).setPosition(x, y, z);
}

// A single opaque draw across placements and pigments. Keep paint coordinates in
// the structure's frame so brick courses turn with each building at arbitrary yaw.
export class PixelBatch {
    frame = new T.Matrix4();
    private datum = 0;
    private parts: T.BufferGeometry[] = [];

    place(x: number, y: number, z: number, yaw: number, scale = 1): void {
        this.frame = frameAt(x, y, z, yaw, scale);
        this.datum = y;
    }

    add(geom: T.BufferGeometry, surface: PixelSurface, tint = 0xeee7d9, window = false): void {
        const g = geom.index ? geom.toNonIndexed() : geom;
        if (g !== geom) geom.dispose();
        g.clearGroups();
        g.deleteAttribute('uv');
        const pos = g.getAttribute('position'), count = pos.count;
        if (!g.hasAttribute('paintPos')) {
            g.setAttribute('paintPos', pos.clone());
            g.setAttribute('paintNormal', g.getAttribute('normal').clone());
        }
        const info = new Float32Array(count * 3), colors = new Float32Array(count * 3);
        const color = new T.Color(tint), layer = surfaces.indexOf(surface);
        for (let i = 0; i < count; i++) {
            info[i * 3] = layer;
            info[i * 3 + 1] = Number(window);
            info[i * 3 + 2] = pos.getY(i) * this.frame.elements[5] + this.frame.elements[13] - this.datum;
            color.toArray(colors, i * 3);
        }
        g.setAttribute('surfaceInfo', new T.BufferAttribute(info, 3));
        g.setAttribute('color', new T.BufferAttribute(colors, 3));
        this.parts.push(g.applyMatrix4(this.frame));
    }

    box(at: Point3, size: Point3, surface: PixelSurface, tint?: number, yaw = 0): void {
        this.add(new T.BoxGeometry(...size).rotateY(yaw).translate(...at), surface, tint);
    }

    beam(a: Point3, b: Point3, r0: number, r1: number, surface: PixelSurface, tint?: number, sides = 8): void {
        const start = new T.Vector3(...a), end = new T.Vector3(...b), dir = end.clone().sub(start);
        const length = dir.length();
        if (length < 1e-5) return;
        const rotation = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), dir.normalize());
        const center = start.lerp(end, .5);
        const cylinder = new T.CylinderGeometry(r1, r0, length, sides);
        if (surface === 'agedWood') {
            // Align the grain with the pole even on diagonal stakes and braces.
            const grainFrame = new T.Matrix4().makeRotationZ(-Math.PI / 2);
            cylinder.setAttribute('paintPos', cylinder.attributes.position.clone().applyMatrix4(grainFrame));
            cylinder.setAttribute('paintNormal', cylinder.attributes.normal.clone().applyMatrix4(grainFrame));
        }
        this.add(cylinder.applyQuaternion(rotation).translate(center.x, center.y, center.z), surface, tint);
    }

    /** Extrude an XY masonry profile through Z, with solid returns and soffit. */
    profile(points: [number, number][], z: number, depth: number, surface: PixelSurface, tint?: number): void {
        const shape = new T.Shape(points.map(([x, y]) => new T.Vector2(x, y)));
        this.add(new T.ExtrudeGeometry(shape, { depth, bevelEnabled: false }).translate(0, 0, z), surface, tint);
    }

    finish(parent: T.Group): T.Mesh | undefined {
        if (!this.parts.length) return;
        const geometry = mergeGeometries(this.parts, false)!;
        this.parts.forEach(p => p.dispose());
        this.parts.length = 0;
        geometry.computeBoundingSphere();
        const mesh = new T.Mesh(geometry, createPixel3dMaterial({ batch: true }));
        mesh.castShadow = mesh.receiveShadow = true;
        parent.add(mesh);
        return mesh;
    }
}

export function clearPixelMeshes(group: T.Group): void {
    group.traverse(obj => {
        if (obj instanceof T.Mesh) {
            obj.geometry.dispose();
            for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) mat.dispose();
        }
    });
    group.clear();
}
