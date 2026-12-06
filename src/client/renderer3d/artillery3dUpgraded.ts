import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Company, Soldier } from '../../sim/arenaTypes';
import type { SimWorld } from '../../sim/world';
import { BattlefieldLight } from './lightingPresets';
import { normalAt, SCALE, terrainHeight, toX, toZ } from './terrain3d';

export interface ArtilleryFlash {
    x: number;
    y: number;
    z: number;
    power: number;
}

export const MAX_UPGRADED_CANNONS = 192;
export const ARTILLERY_WRECK_TICKS = 1800; // Wrecked cannons remain visible on the field for 60s
const CAP = MAX_UPGRADED_CANNONS;
const MODEL_SCALE = 1.35;
const FIELD_MUZZLE = 1.25 / MODEL_SCALE;
const FIELD_ELEVATION = 0.055;
const HOWITZER_ELEVATION = 0.19;
const HOWITZER_MUZZLE = 0.86;
const CAISSON_SETBACK = 5.4;
const LIMBER_SETBACK = 3.85;
const BAY_PITCH = 5.6;
const AXLE_FORWARD = 0.22;
const RECOIL_STROKE = 0.92;
const IRON = 0x3c3b3e;
const WOOD = 0x9d7450;
const BRASS = 0xc09950;
const CHARRED = 0x27221e;
const FACTION_PAINT = [0x5b6b4d, 0x627181] as const;
const FACTION_BRONZE = [0xcbaa62, 0xb89360] as const;
const UP = new T.Vector3(0, 1, 0);

export function artilleryRecoil(fireAge: number): number {
    if (fireAge < 0 || fireAge >= 32) return 0;
    if (fireAge < 14) {
        const t = fireAge / 1.7;
        const end = 14 / 1.7;
        const response = (1 - Math.exp(-t) * (1 + t)) - (t * t * Math.exp(-end)) / 2;
        const fullStroke = 1 - Math.exp(-end) * (1 + end + end * end / 2);
        return RECOIL_STROKE * response / fullStroke;
    }
    const t = (fireAge - 14) / 18;
    return RECOIL_STROKE * (1 - t * t * (3 - 2 * t));
}

/** Horizontal gun frame shared by the real 3D carriage and the individual crewman renderer. */
export function artilleryGroundPose(
    u: Soldier,
    comp: Company,
    tick: number,
    alpha: number,
    offset = 0,
    w?: SimWorld,
) {
    const piece = w?.artillery.getPiece(u.id);
    const marchLength = comp.limbered ? Math.hypot(comp.hx, comp.hy) : 0;
    const dx = Number.isFinite(u.aim)
        ? Math.cos(u.aim)
        : marchLength > 0.01
            ? comp.hx / marchLength
            : u.face >= 0 ? 1 : -1;
    const dz = Number.isFinite(u.aim)
        ? Math.sin(u.aim)
        : marchLength > 0.01
            ? comp.hy / marchLength
            : 0;
    const fireAge = tick + alpha - u.firedAt;
    // Drive recoil strictly from the real physical ArtillerySystem state (does NOT auto-glide forward without crew!)
    const recoil = piece
        ? (!comp.limbered ? piece.recoilDist * SCALE : 0)
        : (u.hp > 0 && !comp.limbered ? artilleryRecoil(fireAge) : 0);
    const heading = Math.hypot(comp.hx, comp.hy) || 1;
    const datumX = toX(T.MathUtils.lerp(u.px, u.x, alpha)) - comp.hy / heading * offset;
    const datumZ = toZ(T.MathUtils.lerp(u.py, u.y, alpha)) + comp.hx / heading * offset;
    const x = datumX - dx * recoil;
    const z = datumZ - dz * recoil;
    return { x, z, datumX, datumZ, dx, dz, fireAge, recoil };
}

/** Expand only narrow gaps, keeping the battery's lateral centre fixed. */
export function batteryOffsets(slots: { id: number; lateral: number }[], offsets: Map<number, number>) {
    slots.sort((a, b) => a.lateral - b.lateral || a.id - b.id);
    let shift = 0, sum = 0;
    for (let i = 0; i < slots.length; i++) {
        if (i) shift += Math.max(0, BAY_PITCH - (slots[i].lateral - slots[i - 1].lateral));
        offsets.set(slots[i].id, shift);
        sum += shift;
    }
    for (const s of slots) offsets.set(s.id, offsets.get(s.id)! - sum / slots.length);
}

const OAK = 0, FORGED_IRON = 1, CAST_BRONZE = 2;

function geometryBatch(defaultSurface = OAK) {
    const parts: T.BufferGeometry[] = [];
    return {
        add(shape: T.BufferGeometry, color: number, x: number, y: number, z: number, paint = 0) {
            const part = shape.index ? shape.toNonIndexed() : shape;
            if (part !== shape) shape.dispose();
            part.translate(x, y, z);
            const vertices = part.getAttribute('position').count;
            const tint = new T.Color(color);
            const colors = new Float32Array(vertices * 3);
            for (let i = 0; i < vertices; i++) tint.toArray(colors, i * 3);
            part.setAttribute('color', new T.BufferAttribute(colors, 3));
            part.setAttribute('paintMask', new T.BufferAttribute(new Float32Array(vertices).fill(paint), 1));
            const surface = color === IRON ? FORGED_IRON : color === BRASS ? CAST_BRONZE : defaultSurface;
            part.setAttribute('surface', new T.BufferAttribute(new Float32Array(vertices).fill(surface), 1));
            parts.push(part);
        },
        finish() {
            const merged = mergeGeometries(parts);
            for (const part of parts) part.dispose();
            return merged;
        },
    };
}

function rod(radius: number, from: T.Vector3, to: T.Vector3, sides = 8, tipRadius = radius) {
    const direction = to.clone().sub(from);
    return new T.CylinderGeometry(tipRadius, radius, direction.length(), sides)
        .applyQuaternion(new T.Quaternion().setFromUnitVectors(UP, direction.normalize()))
        .translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
}

function gunGeometry(howitzer: boolean) {
    const radius = howitzer ? 0.78 : 0.725;
    const halfTrack = howitzer ? 0.66 : 0.62;
    const pivot = radius + (howitzer ? 0.52 : 0.43);
    const elevation = howitzer ? HOWITZER_ELEVATION : FIELD_ELEVATION;
    const muzzle = howitzer ? HOWITZER_MUZZLE : FIELD_MUZZLE;
    const breech = howitzer ? -0.69 : -0.96;
    const reinforce = howitzer ? 0.35 : 0.28;
    const ventZ = breech + 0.22;
    const ventY = reinforce + 0.02;
    const carriage = geometryBatch();
    const barrel = geometryBatch(CAST_BRONZE);

    carriage.add(new T.BoxGeometry(halfTrack * 2.1, 0.19, 0.23), IRON, 0, radius, AXLE_FORWARD);
    for (const side of [-1, 1]) {
        const cheek = new T.Shape()
            .moveTo(-2.06, 0.16).lineTo(-1.63, 0.24).lineTo(-0.78, 0.66)
            .lineTo(-0.40, pivot - 0.08).lineTo(0.32, pivot - 0.11)
            .lineTo(0.50, radius - 0.12).lineTo(-0.42, radius - 0.30)
            .lineTo(-1.70, 0.16).lineTo(-2.06, 0.16);
        const thickness = howitzer ? 0.26 : 0.20;
        const cheekX = side * (howitzer ? 0.44 : 0.36);
        carriage.add(new T.ExtrudeGeometry(cheek, {
            depth: thickness, bevelEnabled: true, bevelSegments: 1, bevelSize: 0.035, bevelThickness: 0.027,
        }).rotateY(-Math.PI / 2), 0xffffff, cheekX + thickness / 2, 0, 0, 1);
        carriage.add(new T.BoxGeometry(thickness + 0.09, 0.075, 0.48), IRON, cheekX, pivot - 0.075, 0.01);
        carriage.add(new T.BoxGeometry(thickness + 0.075, 0.36, 0.09).rotateX(-0.29), IRON, cheekX, radius - 0.13, -0.52);
        for (const [y, z] of [[radius - 0.05, 0.29], [radius + 0.18, -0.29], [radius - 0.28, -0.67], [0.37, -1.32]]) {
            carriage.add(new T.IcosahedronGeometry(0.043, 0), IRON, cheekX + side * (thickness / 2 + 0.03), y, z);
        }
        carriage.add(new T.TorusGeometry(0.108, 0.025, 5, 10).rotateY(Math.PI / 2), IRON, cheekX, 0.28, -1.48);
    }
    carriage.add(new T.BoxGeometry(0.95, 0.17, 0.33), WOOD, 0, 0.31, -1.59);
    carriage.add(new T.BoxGeometry(0.87, 0.16, 0.25).rotateX(0.13), IRON, 0, 0.18, -2.04);
    carriage.add(new T.CylinderGeometry(0.054, 0.073, 0.40, 9), BRASS, 0, pivot - 0.32, -0.49);
    for (const y of [pivot - 0.45, pivot - 0.39, pivot - 0.33, pivot - 0.27]) {
        carriage.add(new T.TorusGeometry(0.061, 0.012, 4, 9).rotateX(Math.PI / 2), BRASS, 0, y, -0.49);
    }
    carriage.add(new T.CylinderGeometry(0.031, 0.031, 0.44, 6).rotateZ(Math.PI / 2), IRON, 0, pivot - 0.20, -0.49);
    const bucketX = howitzer ? 0.59 : 0.51;
    carriage.add(new T.LatheGeometry([
        new T.Vector2(0, 0), new T.Vector2(0.10, 0), new T.Vector2(0.14, 0.27),
        new T.Vector2(0.12, 0.27), new T.Vector2(0.08, 0.036), new T.Vector2(0, 0.036),
    ], 10), IRON, bucketX, 0.37, -0.85);
    carriage.add(new T.TorusGeometry(0.124, 0.016, 5, 10, Math.PI), IRON, bucketX, 0.60, -0.85);

    const bore = howitzer ? 0.211 : 0.122;
    const chase = howitzer ? 0.294 : 0.18;
    const lip = howitzer ? 0.335 : 0.245;
    const lathe = (profile: readonly [number, number][]) => new T.LatheGeometry(
        profile.map(([r, z]) => new T.Vector2(r, z)),
        18,
    ).rotateX(Math.PI / 2);
    barrel.add(lathe([
        [0, breech - 0.30], [0.077, breech - 0.29], [0.115, breech - 0.22], [0.104, breech - 0.13],
        [0.072, breech - 0.085], [reinforce * 0.8, breech - 0.04], [reinforce, breech + 0.08],
        [reinforce, -0.24], [chase + 0.026, 0.32], [chase, muzzle - 0.28],
        [lip, muzzle - 0.075], [lip, muzzle - 0.017], [lip - 0.030, muzzle], [bore, muzzle],
        [bore, muzzle - 0.045],
    ]), 0xffffff, 0, 0, 0, 1);
    barrel.add(lathe([[0, muzzle - 0.34], [bore, muzzle - 0.34], [bore, muzzle - 0.042]]),
        0x171614, 0, 0, 0);
    for (const [z, r] of [[breech + 0.13, reinforce + 0.007], [-0.245, reinforce - 0.008], [0.37, chase + 0.021]]) {
        barrel.add(new T.TorusGeometry(r, 0.026, 6, 18), 0xd8c28d, 0, 0, z, 1);
    }
    barrel.add(new T.CylinderGeometry(0.118, 0.118, howitzer ? 1.04 : 0.87, 12)
        .rotateZ(Math.PI / 2), 0xbfa369, 0, 0, 0.005, 1);
    barrel.add(new T.CylinderGeometry(0.051, 0.057, 0.025, 8), 0x5f492e, 0, reinforce, ventZ);
    return { carriage: carriage.finish(), barrel: barrel.finish(), radius, halfTrack, pivot, elevation, muzzle, ventY, ventZ };
}

/** The unit-radius wheel rolls about local +X, while the carriage points along local +Z. */
function wheelGeometry() {
    const wheel = geometryBatch();
    const rim = (r: number, width: number, color: number, paint: number) => {
        const profile = [[r - width, -0.072], [r, -0.072], [r, 0.072], [r - width, 0.072], [r - width, -0.072]];
        wheel.add(new T.LatheGeometry(profile.map(([u, v]) => new T.Vector2(u, v)), 24).rotateZ(-Math.PI / 2),
            color, 0, 0, 0, paint);
    };
    rim(1, 0.039, IRON, 0);
    rim(0.961, 0.112, 0xd9c39b, 1);
    for (let i = 0; i < 12; i++) {
        const a = i * Math.PI / 6;
        wheel.add(new T.BoxGeometry(0.075, 0.76, 0.081).translate(0, 0.50, 0).rotateX(a),
            i % 2 ? 0xe2cca2 : 0xf1dab0, 0, 0, 0, 1);
    }
    wheel.add(new T.CylinderGeometry(0.19, 0.19, 0.235, 12).rotateZ(Math.PI / 2), WOOD, 0, 0, 0);
    for (const x of [-0.13, 0.13]) {
        wheel.add(new T.CylinderGeometry(0.109, 0.109, 0.048, 12).rotateZ(Math.PI / 2), BRASS, x, 0, 0);
    }
    return wheel.finish();
}

const CART_RADIUS = 0.82;
const CART_TRACK = 0.86;

function caissonGeometry() {
    const cart = geometryBatch();
    cart.add(new T.BoxGeometry(1.8, 0.17, 0.19), IRON, 0, CART_RADIUS, 0);
    cart.add(new T.BoxGeometry(1.31, 0.18, 1.43), WOOD, 0, 0.84, -0.08);
    cart.add(new T.BoxGeometry(1.44, 0.60, 0.81), 0xffffff, 0, 1.16, 0.14, 1);
    cart.add(new T.BoxGeometry(1.48, 0.10, 0.85), 0xd7cbb1, 0, 1.50, 0.14, 1);
    for (const x of [-0.51, 0.51]) {
        cart.add(new T.BoxGeometry(0.088, 0.70, 0.85), IRON, x, 1.20, 0.14);
        cart.add(new T.BoxGeometry(0.11, 0.06, 0.89), IRON, x, 1.57, 0.14);
        cart.add(new T.BoxGeometry(0.12, 0.15, 0.06), BRASS, x, 1.39, 0.58);
        cart.add(rod(0.062, new T.Vector3(x, 0.79, -0.44), new T.Vector3(x * 0.23, 0.72, -2.00), 6),
            0xe7d5bb, 0, 0, 0, 1);
    }
    cart.add(new T.TorusGeometry(0.112, 0.027, 5, 10).rotateX(Math.PI / 2), IRON, 0, 0.72, -2.07);
    for (const x of [-0.29, -0.005, 0.28]) {
        for (const z of [-0.42, -0.14]) cart.add(new T.IcosahedronGeometry(0.138, 1), IRON, x, 1.01, z);
    }
    cart.add(new T.IcosahedronGeometry(0.138, 1), IRON, -0.15, 1.23, -0.28);
    return cart.finish();
}

function artilleryPigments() {
    const size = 64;
    const data = new Uint8Array(3 * size * size * 4);
    const noise = (x: number, y: number) => {
        const h = Math.imul(x + 71, 73856093) ^ Math.imul(y + 113, 19349663);
        return (Math.imul(h ^ h >>> 15, 0x85ebca6b) >>> 27) - 16;
    };
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const grain = (y + 64 + Math.round(2 * Math.sin(x * Math.PI / 32 + (y >> 3)))) % 8;
        const oak = 210 + noise(x >> 2, y) + (grain < 2 ? -33 : grain === 2 ? 20 : 0);
        data.set([oak + 7, oak, oak - 8, 255], i);
        const rx = x % 16 - 8, ry = y % 16 - 8;
        const nail = rx * rx + ry * ry;
        const iron = 203 + noise(x, y) + (nail <= 5 ? (rx + ry < 0 ? 31 : -57) : 0);
        data.set([iron - 2, iron, iron + 4, 255], i + size * size * 4);
        const bloom = noise(x >> 3, y >> 3) + noise(x >> 1, y >> 1) * 0.6;
        const bronze = 218 + noise(x, y) * 0.5 + bloom * 0.7;
        const patina = bloom < -5 ? 49 : 0;
        data.set([bronze - patina, bronze - 5, bronze - 13 + patina * 0.65, 255], i + size * size * 8);
    }
    const tex = new T.DataArrayTexture(data, size, size, 3);
    tex.magFilter = tex.minFilter = T.NearestFilter;
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.needsUpdate = true;
    return tex;
}

function celMaterial(roughness: number, metalness: number, pigments: T.DataArrayTexture, shadowLift = 0) {
    const material = new T.MeshStandardMaterial({ vertexColors: true, roughness, metalness });
    material.onBeforeCompile = shader => {
        shader.uniforms.uPigments = { value: pigments };
        shader.uniforms.uShadowLift = { value: shadowLift };
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nattribute float paintMask, surface; varying vec3 vPigment;')
            .replace('#include <color_vertex>', `
                vec2 paintUv = surface > 1.5 ? vec2(uv.x, position.z * 0.82 + uv.y * 0.18) : uv;
                vPigment = vec3(paintUv, surface);
                vColor = vec4(color.rgb, 1.0);
                #ifdef USE_INSTANCING_COLOR
                    float livePaint = step(0.035, max(instanceColor.r, max(instanceColor.g, instanceColor.b)));
                    vColor.rgb *= mix(instanceColor, mix(vec3(1.0), instanceColor, paintMask), livePaint);
                    vColor.rgb += (1.0 - livePaint) * instanceColor * 0.55;
                #endif
            `);
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>
                uniform highp sampler2DArray uPigments;
                uniform float uShadowLift;
                varying vec3 vPigment;`)
            .replace('#include <map_fragment>', `
                vec3 pigment = texture(uPigments, vPigment).rgb;
                float footprint = max(fwidth(vPigment.x), fwidth(vPigment.y)) * 64.0;
                diffuseColor.rgb *= mix(pigment, vec3(0.82), smoothstep(2.0, 12.0, footprint));
            `)
            .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
                if (vPigment.z > 0.5) roughnessFactor = vPigment.z > 1.5
                    ? 0.48 + 0.22 * smoothstep(0.03, 0.15, pigment.g - pigment.r) : 0.66;`)
            .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
                if (vPigment.z > 0.5) metalnessFactor = vPigment.z > 1.5 ? 0.50 : 0.38;`)
            .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
                vec3 pigmentIrradiance = reflectedLight.directDiffuse / max(diffuseColor.rgb, vec3(0.012));
                float level = dot(pigmentIrradiance, vec3(0.2126, 0.7152, 0.0722));
                float painted = 0.12 + 0.38 * step(0.20, level) + 0.48 * step(0.60, level);
                reflectedLight.directDiffuse *= mix(1.0, painted / max(0.09, level), 0.58);
                reflectedLight.indirectDiffuse += diffuseColor.rgb * (0.58 * uShadowLift)
                    * (1.0 - smoothstep(0.09, 0.20, level));`)
            .replace('#include <opaque_fragment>', `
                float fold = clamp(length(fwidth(normal)) * 1.15, 0.0, 0.23);
                float rim = pow(max(0.0, 1.0 - abs(dot(normal, normalize(vViewPosition)))), 4.0) * 0.09;
                outgoingLight *= 1.0 - fold - rim;
                #include <opaque_fragment>
            `);
    };
    return material;
}

function flashGeometry() {
    const blast = geometryBatch();
    blast.add(new T.OctahedronGeometry(0.29).scale(1, 0.84, 2.7), 0xffd68b, 0, 0, 0.27);
    for (let i = 0; i < 6; i++) {
        const a = i * Math.PI / 3;
        const tip = new T.Vector3(Math.cos(a) * 0.46, Math.sin(a) * 0.46, 0.72);
        blast.add(rod(0.135, new T.Vector3(0, 0, 0.12), tip, 3, 0), 0xf78d37, 0, 0, 0);
    }
    return blast.finish();
}

function ventSparkGeometry() {
    const s = geometryBatch();
    s.add(new T.OctahedronGeometry(0.14).scale(1, 1.8, 1), 0xfff0b2, 0, 0.16, 0);
    for (let i = 0; i < 5; i++) {
        const a = i * Math.PI * 2 / 5;
        s.add(rod(0.04, new T.Vector3(0, 0.04, 0), new T.Vector3(Math.cos(a) * 0.24, 0.34, Math.sin(a) * 0.24), 4, 0),
            0xffa53d, 0, 0, 0);
    }
    return s.finish();
}

function smokeGeometry() {
    const smoke = geometryBatch();
    for (let i = 0; i < 10; i++) {
        const a = i * Math.PI / 5;
        smoke.add(new T.IcosahedronGeometry(i % 2 ? 0.18 : 0.22, 0).scale(1, 1, 0.78),
            i % 2 ? 0xcab49a : 0xe1cbb1, Math.cos(a) * 0.62, Math.sin(a) * 0.62, (i % 3) * 0.045);
    }
    return smoke.finish();
}

export class Artillery3dUpgraded {
    readonly offsets = new Map<number, number>();
    readonly muzzlePositions = new Map<number, T.Vector3>();
    readonly muzzleDirections = new Map<number, T.Vector3>();
    readonly ventPositions = new Map<number, T.Vector3>();
    readonly trailPositions = new Map<number, T.Vector3>();
    private readonly batches: T.InstancedMesh[] = [];
    private readonly field;
    private readonly howitzer;
    private readonly wheels: T.InstancedMesh;
    private readonly caissons: T.InstancedMesh;
    private readonly sparks: T.InstancedMesh;
    private readonly ventSparks: T.InstancedMesh;
    private readonly smoke: T.InstancedMesh;
    private readonly smokeOpacity = new T.InstancedBufferAttribute(new Float32Array(CAP), 1)
        .setUsage(T.DynamicDrawUsage);
    private readonly root = new T.Object3D();
    private readonly part = new T.Object3D();
    private readonly groundNormal = new T.Vector3();
    private readonly muzzle = new T.Vector3();
    private readonly breechTmp = new T.Vector3();
    private readonly matrix = new T.Matrix4();
    private readonly tint = new T.Color();
    private flashed = new WeakMap<Soldier, number>();
    private world?: SimWorld;
    private lastTick = -1;

    get activeCannonCount(): number {
        return this.field.carriage.count + this.howitzer.carriage.count;
    }

    constructor(scene: T.Scene) {
        const pigments = artilleryPigments();
        const wood = celMaterial(0.89, 0.04, pigments, 0.03);
        const bronze = celMaterial(0.48, 0.50, pigments);
        const batch = (geometry: T.BufferGeometry, material: T.Material, capacity: number, shadow = true) => {
            const mesh = new T.InstancedMesh(geometry, material, capacity);
            mesh.count = 0;
            mesh.frustumCulled = false;
            mesh.castShadow = mesh.receiveShadow = shadow;
            mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
            if (material === wood || material === bronze) {
                mesh.setColorAt(0, this.tint.setHex(0xffffff));
                mesh.instanceColor?.setUsage(T.DynamicDrawUsage);
            }
            this.batches.push(mesh);
            scene.add(mesh);
            return mesh;
        };
        const cannon = (howitzer: boolean) => {
            const { carriage, barrel, ...dimensions } = gunGeometry(howitzer);
            return { ...dimensions, carriage: batch(carriage, wood, CAP), barrel: batch(barrel, bronze, CAP) };
        };
        this.field = cannon(false);
        this.howitzer = cannon(true);
        this.caissons = batch(caissonGeometry(), wood, CAP, true);
        this.wheels = batch(wheelGeometry(), wood, CAP * 5);
        const flashMat = new T.MeshStandardMaterial({
            vertexColors: true, emissive: 0xff9c3d, emissiveIntensity: 1.45, roughness: 1, toneMapped: false,
        });
        this.sparks = batch(flashGeometry(), flashMat, CAP, false);
        this.ventSparks = batch(ventSparkGeometry(), flashMat, CAP, false);
        const smoke = smokeGeometry();
        smoke.setAttribute('smokeOpacity', this.smokeOpacity);
        const smokeMaterial = new T.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
        smokeMaterial.onBeforeCompile = shader => {
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', '#include <common>\nattribute float smokeOpacity;\nvarying float vSmokeOpacity;')
                .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSmokeOpacity = smokeOpacity;');
            shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>', '#include <common>\nvarying float vSmokeOpacity;')
                .replace('vec4( diffuse, opacity )', 'vec4( diffuse, opacity * vSmokeOpacity )');
        };
        this.smoke = batch(smoke, smokeMaterial, CAP, false);
    }

    reset(): void {
        for (const batch of this.batches) batch.count = 0;
        this.flashed = new WeakMap();
        this.offsets.clear();
        this.muzzlePositions.clear();
        this.muzzleDirections.clear();
        this.ventPositions.clear();
        this.trailPositions.clear();
        this.world = undefined;
        this.lastTick = -1;
    }

    private alignRoot(x: number, z: number, dx: number, dz: number) {
        const root = this.root;
        const up = normalAt(x, z, this.groundNormal);
        root.position.set(x, terrainHeight(x, z) + 0.012, z);
        const forward = this.muzzle.set(dx, -(up.x * dx + up.z * dz) / up.y, dz).normalize();
        const right = this.part.position.crossVectors(up, forward).normalize();
        root.quaternion.setFromRotationMatrix(this.matrix.makeBasis(right, up, forward));
        root.scale.setScalar(MODEL_SCALE);
        root.updateMatrix();
    }

    private put(mesh: T.InstancedMesh, matrix: T.Matrix4, color?: number) {
        if (mesh.count >= mesh.instanceMatrix.count) return;
        const index = mesh.count++;
        mesh.setMatrixAt(index, matrix);
        if (color !== undefined) mesh.setColorAt(index, this.tint.setHex(color));
    }

    private wheel(x: number, y: number, z: number, radius: number, roll: number, color: number, skew = 0) {
        const part = this.part;
        part.position.set(x, y, z);
        part.rotation.set(roll, 0, skew, 'ZYX');
        part.scale.setScalar(radius);
        part.updateMatrix();
        this.put(this.wheels, this.matrix.multiplyMatrices(this.root.matrix, part.matrix), color);
    }

    update(w: SimWorld, alpha: number): ArtilleryFlash[] {
        if (this.world !== w || w.tick < this.lastTick) this.reset();
        const flashes: ArtilleryFlash[] = [];
        this.offsets.clear();
        for (const c of w.companies) {
            if (c.kind !== 'field_cannon' || c.limbered || c.formation !== 'battery') continue;
            const length = Math.hypot(c.hx, c.hy) || 1;
            batteryOffsets(c.members.map(m => ({
                id: m.id,
                lateral: SCALE / length * (-c.hy * T.MathUtils.lerp(m.px, m.x, alpha)
                    + c.hx * T.MathUtils.lerp(m.py, m.y, alpha)),
            })), this.offsets);
        }
        for (const batch of this.batches) batch.count = 0;

        for (const u of w.units) {
            if (this.activeCannonCount >= CAP) break;
            if (u.kind !== 'field_cannon' || (u.hp <= 0 && w.tick - u.diedAt > ARTILLERY_WRECK_TICKS)) continue;
            const comp = w.companies[u.company];
            if (!comp) continue;
            const piece = w.artillery.getPiece(u.id);
            const gun = comp.variant === 'howitzer' ? this.howitzer : this.field;
            const pose = artilleryGroundPose(u, comp, w.tick, alpha, this.offsets.get(u.id), w);
            const { x, z, datumX, datumZ, dx, dz, fireAge } = pose;
            const dead = u.hp <= 0;
            const abandoned = !dead && (u.crew <= 0 || u.captured);
            const faction = u.faction === 0 ? 0 : 1;
            const side = u.id % 2 === 0 ? 1 : -1;
            const paint = dead ? CHARRED : FACTION_PAINT[faction];
            this.alignRoot(x, z, dx, dz);
            if (dead) {
                this.root.position.y -= 0.12;
                this.root.rotateZ(side * 0.34);
                this.root.updateMatrix();
            }
            this.put(gun.carriage, this.root.matrix, paint);

            // True independent left & right wheel roll from ArtillerySystem (supports opposite-roll trail traverse!)
            const leftRoll = piece ? (piece.leftWheelRoll % (2 * Math.PI)) : 0;
            const rightRoll = piece ? (piece.rightWheelRoll % (2 * Math.PI)) : 0;
            for (const k of [-1, 1]) {
                if (dead && k === side) continue;
                const wRoll = k < 0 ? leftRoll : rightRoll;
                this.wheel(k * gun.halfTrack, gun.radius, AXLE_FORWARD, gun.radius, wRoll, paint);
            }
            if (dead) {
                this.alignRoot(x, z, dx, dz);
                this.wheel(side * (gun.halfTrack + 0.23), gun.radius * 0.80, AXLE_FORWARD - 0.26, gun.radius, rightRoll, paint, side * 0.67);
                this.root.position.y -= 0.12;
                this.root.rotateZ(side * 0.34);
                this.root.updateMatrix();
            }

            // Record exact 3D trail shoe world position for the 3D wooden trail handspike!
            let trailPos = this.trailPositions.get(u.id);
            if (!trailPos) this.trailPositions.set(u.id, trailPos = new T.Vector3());
            trailPos.set(0, 0.24, -2.02).applyMatrix4(this.root.matrix);

            const part = this.part;
            const jump = fireAge >= 0 && fireAge < 14 && !dead && !comp.limbered
                ? 0.11 * Math.sin(Math.PI * fireAge / 14) * Math.exp(-fireAge / 12)
                : 0;
            const elevAdjust = !dead && piece ? piece.elevationOffset : 0;
            part.position.set(0, gun.pivot, 0);
            part.rotation.set(-(gun.elevation + elevAdjust + jump), 0, 0);
            part.scale.setScalar(1);
            part.updateMatrix();
            const barrelMatrix = this.matrix.multiplyMatrices(this.root.matrix, part.matrix);
            this.put(gun.barrel, barrelMatrix, dead ? CHARRED : abandoned ? 0x9b8252 : FACTION_BRONZE[faction]);

            if (dead) continue;

            // Export exact 3D muzzle bore position, barrel forward direction, and breech vent position!
            let bore = this.muzzlePositions.get(u.id);
            if (!bore) this.muzzlePositions.set(u.id, bore = new T.Vector3());
            bore.set(0, 0, gun.muzzle).applyMatrix4(barrelMatrix);

            let boreDir = this.muzzleDirections.get(u.id);
            if (!boreDir) this.muzzleDirections.set(u.id, boreDir = new T.Vector3());
            this.breechTmp.set(0, 0, gun.muzzle - 0.5).applyMatrix4(barrelMatrix);
            boreDir.subVectors(bore, this.breechTmp).normalize();

            let vent = this.ventPositions.get(u.id);
            if (!vent) this.ventPositions.set(u.id, vent = new T.Vector3());
            vent.set(0, gun.ventY, gun.ventZ).applyMatrix4(barrelMatrix);

            // Breech vent ignition spark when linstock touches touchhole!
            if (piece && !comp.limbered) {
                const sparkAge = w.tick + alpha - piece.ventSparkTick;
                if (sparkAge >= 0 && sparkAge < 6) {
                    const s = 0.75 + Math.sin(Math.PI * sparkAge / 6) * 0.75;
                    part.position.copy(vent);
                    part.rotation.set(0, u.id + sparkAge * 0.6, 0);
                    part.scale.setScalar(s);
                    part.updateMatrix();
                    this.put(this.ventSparks, part.matrix);
                    if (sparkAge < 3.5) {
                        flashes.push({ x: vent.x, y: vent.y + 0.15, z: vent.z, power: 1.15 * (1 - sparkAge / 3.5) });
                    }
                }
            }

            if (!comp.limbered && fireAge >= 0 && fireAge < 20) {
                this.muzzle.copy(bore);
                if (fireAge < 4.5) {
                    const power = 2.9 * Math.exp(-fireAge * 0.57);
                    flashes.push({ x: this.muzzle.x, y: this.muzzle.y, z: this.muzzle.z, power });
                    if (this.flashed.get(u) !== u.firedAt) {
                        const light = BattlefieldLight.active;
                        if (light) {
                            light.flash(this.muzzle.x, this.muzzle.y - 1.32, this.muzzle.z, true);
                        }
                        this.flashed.set(u, u.firedAt);
                    }
                }
                const scale = 0.30 + fireAge * 0.059;
                part.position.set(0, fireAge * 0.024, gun.muzzle + fireAge * 0.083)
                    .applyMatrix4(barrelMatrix);
                part.rotation.z = u.id + fireAge * 0.025;
                part.quaternion.premultiply(this.root.quaternion);
                part.scale.set(scale, scale, scale * 0.67);
                part.updateMatrix();
                this.smokeOpacity.setX(this.smoke.count, 0.58 * (1 - T.MathUtils.smoothstep(fireAge, 3, 20)));
                this.put(this.smoke, part.matrix);
                if (fireAge < 4.5) {
                    part.position.copy(this.muzzle);
                    part.scale.setScalar(1.03 * Math.exp(-fireAge * 0.30));
                    part.updateMatrix();
                    this.put(this.sparks, part.matrix);
                }
            }

            // Caisson: parked behind unrecoiled emplacement when deployed, or hitched rolling behind trail when limbered!
            const setback = comp.limbered ? LIMBER_SETBACK : CAISSON_SETBACK;
            const cartX = (comp.limbered ? x : datumX) - dx * setback;
            const cartZ = (comp.limbered ? z : datumZ) - dz * setback;
            const cartRoll = comp.limbered ? (leftRoll + rightRoll) * 0.5 : 0;
            this.alignRoot(cartX, cartZ, dx, dz);
            this.put(this.caissons, this.root.matrix, paint);
            this.wheel(-CART_TRACK, CART_RADIUS, 0, CART_RADIUS, cartRoll, paint);
            this.wheel(CART_TRACK, CART_RADIUS, 0, CART_RADIUS, cartRoll, paint);
            this.wheel(0, 0.95, 0.74, 0.54, 0, paint, Math.PI / 2);
        }

        for (const batch of this.batches) {
            if (batch.count === 0) continue;
            batch.instanceMatrix.needsUpdate = true;
            if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
        }
        if (this.smoke.count > 0) this.smokeOpacity.needsUpdate = true;
        this.world = w;
        this.lastTick = w.tick;
        return flashes;
    }
}
