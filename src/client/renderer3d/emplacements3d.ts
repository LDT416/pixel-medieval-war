import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SimWorld } from '../../sim/world';
import { Rng } from '../../sim/rng';
import { toX, toZ, terrainHeight, normalAt } from './terrain3d';

const _up = new T.Vector3(0, 1, 0);
const _norm = new T.Vector3();

const CAP = 160;
const FRENCH = 0xa8b2c4;
const BRITISH = 0xb8a28c;
// Authentic 1815 carriage paints: French Gribeauval olive-green vs British Royal Artillery blue-slate grey
const CARRIAGE_FR = 0x5c6e44;
const CARRIAGE_GB = 0x6c7c8c;
const CARRIAGE_DEAD = 0x544e46;

/** Paint vertex colors on a geometry and strip indices so mergeGeometries combines cleanly. */
function paintPart(raw: T.BufferGeometry, r: number, g: number, b: number, m?: T.Matrix4): T.BufferGeometry {
    if (m) raw.applyMatrix4(m);
    const gNonIdx = raw.index ? raw.toNonIndexed() : raw;
    if (gNonIdx !== raw) raw.dispose();
    const pos = gNonIdx.attributes.position;
    if (!gNonIdx.attributes.normal) gNonIdx.computeVertexNormals();
    const out = new T.BufferGeometry();
    out.setAttribute('position', pos);
    out.setAttribute('normal', gNonIdx.attributes.normal);
    const cols = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
        cols[i * 3] = r;
        cols[i * 3 + 1] = g;
        cols[i * 3 + 2] = b;
    }
    out.setAttribute('color', new T.BufferAttribute(cols, 3));
    gNonIdx.dispose();
    return out;
}

/**
 * Build a museum-grade 1815 Napoleonic Gribeauval Field Cannon or 6-inch Howitzer!
 * Barrel strictly aims along +Z; returns separate carriage (faction-tinted!) & cast-bronze barrel geometries
 * so bronze gleams metallic while oak carriages take authentic French olive / British slate paint.
 */
function buildNapoleonicCannonGeoms(howitzer: boolean): { carriage: T.BufferGeometry; bronze: T.BufferGeometry } {
    const carriageParts: T.BufferGeometry[] = [];
    const bronzeParts: T.BufferGeometry[] = [];
    const m = new T.Matrix4();
    const q = new T.Quaternion();
    const e = new T.Euler();
    const p = new T.Vector3();
    const s = new T.Vector3(1, 1, 1);

    const pushCarriage = (geom: T.BufferGeometry, r: number, g: number, b: number, px: number, py: number, pz: number, rx = 0, ry = 0, rz = 0) => {
        e.set(rx, ry, rz, 'YXZ');
        q.setFromEuler(e);
        p.set(px, py, pz);
        m.compose(p, q, s);
        carriageParts.push(paintPart(geom, r, g, b, m));
    };

    const pushBronze = (geom: T.BufferGeometry, r: number, g: number, b: number, px: number, py: number, pz: number, rx = 0, ry = 0, rz = 0) => {
        e.set(rx, ry, rz, 'YXZ');
        q.setFromEuler(e);
        p.set(px, py, pz);
        m.compose(p, q, s);
        bronzeParts.push(paintPart(geom, r, g, b, m));
    };

    const wheelR = howitzer ? 0.58 : 0.64;
    const axleZ = 0.24;
    const trackHalf = howitzer ? 0.62 : 0.64;

    // 1. Two authentic 3D 10-spoke wooden artillery wheels with dark wrought-iron tires & brass hubs
    for (const side of [-1, 1]) {
        const wx = side * trackHalf;
        // Wrought-iron outer tire rim (dark gunmetal)
        pushCarriage(new T.TorusGeometry(wheelR - 0.04, 0.044, 6, 16), 0.28, 0.29, 0.32, wx, wheelR, axleZ, 0, Math.PI / 2, 0);
        // Painted wooden felloe inner ring (inherits French olive / British slate via instanceColor!)
        pushCarriage(new T.TorusGeometry(wheelR - 0.10, 0.052, 6, 16), 0.96, 0.94, 0.90, wx, wheelR, axleZ, 0, Math.PI / 2, 0);
        // 10 crisp 3D wooden spokes
        for (let k = 0; k < 5; k++) {
            const ang = (k / 5) * Math.PI;
            pushCarriage(
                new T.CylinderGeometry(0.025, 0.025, (wheelR - 0.11) * 2, 5),
                0.92,
                0.89,
                0.84,
                wx,
                wheelR,
                axleZ,
                ang,
                0,
                0,
            );
        }
        // Wooden wheel nave & brass hub cap
        pushCarriage(new T.CylinderGeometry(0.11, 0.13, 0.26, 8), 0.85, 0.83, 0.78, wx, wheelR, axleZ, 0, 0, Math.PI / 2);
        pushBronze(new T.CylinderGeometry(0.065, 0.075, 0.30, 8), 0.94, 0.78, 0.38, wx, wheelR, axleZ, 0, 0, Math.PI / 2);
    }

    // 2. Heavy transverse wooden axle bed + iron axle bar
    pushCarriage(new T.BoxGeometry(trackHalf * 2.02, 0.17, 0.20), 0.94, 0.92, 0.88, 0, wheelR, axleZ);
    pushCarriage(new T.BoxGeometry(trackHalf * 2.16, 0.07, 0.08), 0.30, 0.31, 0.34, 0, wheelR - 0.08, axleZ);

    // 3. Iconic Gribeauval split wooden carriage cheeks tapering gracefully back to the trail spade on the ground
    const trailLen = howitzer ? 1.62 : 1.92;
    const trailPitch = howitzer ? 0.30 : 0.27;
    const trailCenterZ = axleZ - trailLen * 0.44;
    const trailCenterY = wheelR - Math.sin(trailPitch) * (trailLen * 0.34) + 0.06;
    for (const side of [-1, 1]) {
        const cheekX = side * 0.20;
        // Main wooden cheek plank
        pushCarriage(
            new T.BoxGeometry(0.12, 0.28, trailLen),
            0.98,
            0.96,
            0.92,
            cheekX,
            trailCenterY,
            trailCenterZ,
            trailPitch,
            side * -0.05,
            0,
        );
        // Iron cheek reinforcing straps
        pushCarriage(
            new T.BoxGeometry(0.135, 0.055, 0.36),
            0.28,
            0.29,
            0.32,
            cheekX,
            wheelR + 0.22,
            axleZ + 0.02,
            0.05,
            0,
            0,
        );
    }
    // Cross transoms (breast, elevating & trail spade resting on soil)
    pushCarriage(new T.BoxGeometry(0.46, 0.18, 0.22), 0.88, 0.86, 0.82, 0, wheelR + 0.08, axleZ + 0.22);
    pushCarriage(new T.BoxGeometry(0.40, 0.15, 0.22), 0.86, 0.84, 0.80, 0, wheelR - 0.16, axleZ - 0.56);
    pushCarriage(new T.BoxGeometry(0.36, 0.16, 0.26), 0.32, 0.33, 0.35, 0, 0.12, axleZ - trailLen * 0.86);
    // Brass elevating screw under breech
    pushBronze(new T.CylinderGeometry(0.035, 0.035, 0.34, 6), 0.86, 0.72, 0.36, 0, wheelR + 0.06, axleZ - 0.44);

    // 4. Museum-grade Cast-Bronze 1815 Gribeauval Cannon Barrel (LatheGeometry rotated to aim strictly along +Z!)
    const barrelPts: T.Vector2[] = howitzer
        ? [
              // Shorter, heavier wide-bore 6-inch Napoleonic bronze howitzer
              new T.Vector2(0.001, -0.58),
              new T.Vector2(0.085, -0.54), // cascabel knob
              new T.Vector2(0.055, -0.46), // cascabel neck
              new T.Vector2(0.225, -0.42), // heavy breech ring
              new T.Vector2(0.225, -0.34),
              new T.Vector2(0.205, -0.30), // first reinforce
              new T.Vector2(0.205, 0.05),
              new T.Vector2(0.220, 0.08),  // astragal ring
              new T.Vector2(0.195, 0.12),  // chase
              new T.Vector2(0.185, 0.62),
              new T.Vector2(0.232, 0.70),  // flared muzzle tulip
              new T.Vector2(0.205, 0.78),  // muzzle face
              new T.Vector2(0.125, 0.78),  // dark bore rim
              new T.Vector2(0.115, 0.64),
              new T.Vector2(0.001, 0.64),
          ]
        : [
              // Sleek, iconic 12-pounder Gribeauval cast-bronze field cannon!
              new T.Vector2(0.001, -0.78),
              new T.Vector2(0.082, -0.73), // cascabel sphere
              new T.Vector2(0.052, -0.64), // cascabel neck
              new T.Vector2(0.205, -0.60), // base ring
              new T.Vector2(0.205, -0.52),
              new T.Vector2(0.182, -0.48), // first reinforce
              new T.Vector2(0.172, -0.02),
              new T.Vector2(0.186, 0.02),  // reinforcing astragal ring
              new T.Vector2(0.160, 0.06),  // second reinforce
              new T.Vector2(0.145, 0.45),
              new T.Vector2(0.156, 0.48),  // chase astragal ring
              new T.Vector2(0.128, 0.52),  // slender tapered chase
              new T.Vector2(0.112, 1.04),
              new T.Vector2(0.162, 1.13),  // flared Gribeauval tulip muzzle
              new T.Vector2(0.140, 1.22),  // muzzle face
              new T.Vector2(0.080, 1.22),  // recessed dark bore
              new T.Vector2(0.075, 1.08),
              new T.Vector2(0.001, 1.08),
          ];

    const lathe = new T.LatheGeometry(barrelPts, 14);
    // Lathe revolves around +Y; rotateX(+PI/2) maps +Y -> +Z so muzzle points strictly +Z!
    lathe.rotateX(Math.PI / 2);
    const barrelElev = howitzer ? -0.24 : -0.07; // negative X rotation pitches +Z muzzle UPWARD!
    const barrelY = wheelR + 0.30;
    pushBronze(lathe, 0.90, 0.75, 0.42, 0, barrelY, axleZ + 0.02, barrelElev, 0, 0);
    // Bronze side trunnions resting in cheek brackets
    pushBronze(new T.CylinderGeometry(0.062, 0.062, 0.54, 8), 0.82, 0.68, 0.38, 0, barrelY - 0.02, axleZ + 0.02, 0, 0, Math.PI / 2);

    const carriage = mergeGeometries(carriageParts, false)!;
    const bronze = mergeGeometries(bronzeParts, false)!;
    carriageParts.forEach(g => g.dispose());
    bronzeParts.forEach(g => g.dispose());
    carriage.computeBoundingSphere();
    bronze.computeBoundingSphere();
    return { carriage, bronze };
}

function crateTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    const rng = new Rng(1815);
    ctx.fillStyle = '#8b663f';
    ctx.fillRect(0, 0, 64, 64);
    for (let y = 0; y < 64; y++) {
        const plank = Math.floor(y / 12) % 2;
        for (let x = 0; x < 64; x++) {
            const grain = ((rng.next() - 0.5) * 24) | 0;
            const seam = y % 12 === 0;
            const r = seam ? 72 : (plank ? 142 : 126) + grain;
            const g = seam ? 52 : (plank ? 104 : 92) + grain * 0.8;
            const b = seam ? 32 : (plank ? 64 : 55) + grain * 0.5;
            ctx.fillStyle = `rgb(${Math.max(0, Math.min(255, r))},${Math.max(0, Math.min(255, g))},${Math.max(0, Math.min(255, b))})`;
            ctx.fillRect(x, y, 1, 1);
        }
    }
    ctx.fillStyle = '#3c4046';
    ctx.fillRect(0, 0, 6, 64);
    ctx.fillRect(58, 0, 6, 64);
    ctx.fillRect(0, 0, 64, 5);
    ctx.fillRect(0, 59, 64, 5);
    ctx.fillStyle = '#d9b14e';
    ctx.fillRect(28, 22, 8, 8);
    ctx.fillRect(2, 14, 2, 3);
    ctx.fillRect(60, 14, 2, 3);
    ctx.fillRect(2, 46, 2, 3);
    ctx.fillRect(60, 46, 2, 3);
    const t = new T.CanvasTexture(c);
    t.magFilter = t.minFilter = T.NearestFilter;
    t.colorSpace = T.SRGBColorSpace;
    t.generateMipmaps = false;
    return t;
}

function wheelTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.strokeStyle = '#2a2d32';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(32, 32, 27, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#a8743e';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(32, 32, 22, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#c98f4f';
    ctx.lineWidth = 3.5;
    for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(32, 32);
        ctx.lineTo(32 + Math.cos(a) * 22, 32 + Math.sin(a) * 22);
        ctx.stroke();
    }
    ctx.fillStyle = '#edd06b';
    ctx.beginPath();
    ctx.arc(32, 32, 6, 0, Math.PI * 2);
    ctx.fill();
    const t = new T.CanvasTexture(c);
    t.magFilter = t.minFilter = T.NearestFilter;
    t.colorSpace = T.SRGBColorSpace;
    t.generateMipmaps = false;
    return t;
}

function sandbagTexture() {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 32;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    const rng = new Rng(942);
    for (let y = 0; y < 32; y++) {
        const row = Math.floor(y / 8);
        const seamY = y % 8 === 0;
        for (let x = 0; x < 64; x++) {
            const seamX = (x + (row % 2) * 8) % 16 === 0;
            const n = (rng.next() - 0.5) * 22;
            const dark = seamY || seamX ? 0.54 : 1.0;
            const r = Math.round((192 + n) * dark);
            const g = Math.round((164 + n * 0.85) * dark);
            const b = Math.round((110 + n * 0.6) * dark);
            ctx.fillStyle = `rgb(${r},${g},${b})`;
            ctx.fillRect(x, y, 1, 1);
        }
    }
    const t = new T.CanvasTexture(c);
    t.magFilter = t.minFilter = T.NearestFilter;
    t.colorSpace = T.SRGBColorSpace;
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.repeat.set(2, 1);
    return t;
}

function gabionTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    for (let y = 0; y < 32; y++) {
        const band = y % 4 < 2;
        for (let x = 0; x < 32; x++) {
            const stake = x % 5 === 0;
            ctx.fillStyle = stake ? '#9c7436' : band ? '#e2bd72' : '#be944b';
            ctx.fillRect(x, y, 1, 1);
        }
    }
    const t = new T.CanvasTexture(c);
    t.magFilter = t.minFilter = T.NearestFilter;
    t.colorSpace = T.SRGBColorSpace;
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.repeat.set(2, 2);
    return t;
}

function soilPatchTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    const rng = new Rng(311);
    ctx.fillStyle = '#9c713a';
    ctx.fillRect(0, 0, 64, 64);
    for (let i = 0; i < 320; i++) {
        const x = rng.int(0, 60);
        const y = rng.int(0, 60);
        ctx.fillStyle = ['#6e4b24', '#865f30', '#ad8044', '#bf9354'][i % 4];
        ctx.fillRect(x, y, rng.int(2, 6), rng.int(1, 4));
    }
    const t = new T.CanvasTexture(c);
    t.magFilter = t.minFilter = T.NearestFilter;
    t.colorSpace = T.SRGBColorSpace;
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.repeat.set(2, 2);
    t.generateMipmaps = false;
    return t;
}

/** 炮兵阵地沙包掩体、柳条筐、木纹弹药箱、辐条车轮、踏地泥土 + 3D 1815 格里博瓦尔青铜野战炮与榴弹炮（含后坐力动画） */
export class Emplacements3d {
    private berm: T.InstancedMesh;
    private gabion: T.InstancedMesh;
    private chest: T.InstancedMesh;
    private wheel: T.InstancedMesh;
    private balls: T.InstancedMesh;
    private patch: T.InstancedMesh;
    private fieldCarriageMesh: T.InstancedMesh;
    private fieldBronzeMesh: T.InstancedMesh;
    private howitzerCarriageMesh: T.InstancedMesh;
    private howitzerBronzeMesh: T.InstancedMesh;
    private o = new T.Object3D();
    private c = new T.Color();
    private built = -1;
    private count = 0;

    get has3dCannons(): boolean {
        return true;
    }

    constructor(scene: T.Scene) {
        const bagTex = sandbagTexture();
        const earth = new T.MeshStandardMaterial({ map: bagTex, roughness: 0.96, flatShading: true });
        const mound = new T.SphereGeometry(1, 7, 4, 0, Math.PI * 2, 0, Math.PI / 2);
        this.berm = new T.InstancedMesh(mound, earth, CAP);
        this.gabion = new T.InstancedMesh(
            new T.CylinderGeometry(0.27, 0.25, 0.62, 10),
            new T.MeshStandardMaterial({ map: gabionTexture(), roughness: 0.92, flatShading: true }),
            CAP * 3,
        );
        this.chest = new T.InstancedMesh(
            new T.BoxGeometry(0.80, 0.40, 0.44),
            new T.MeshStandardMaterial({ map: crateTexture(), roughness: 0.86 }),
            CAP,
        );
        const whPlane = new T.PlaneGeometry(0.66, 0.66);
        whPlane.rotateY(Math.PI / 2);
        this.wheel = new T.InstancedMesh(
            whPlane,
            new T.MeshStandardMaterial({ map: wheelTexture(), alphaTest: 0.38, roughness: 0.85, side: T.DoubleSide }),
            CAP * 3,
        );
        this.balls = new T.InstancedMesh(
            new T.IcosahedronGeometry(0.19, 1),
            new T.MeshStandardMaterial({ color: 0x5c6472, metalness: 0.78, roughness: 0.24 }),
            CAP * 6,
        );
        const apron = new T.SphereGeometry(1, 14, 5, 0, Math.PI * 2, 0, Math.PI / 2);
        this.patch = new T.InstancedMesh(
            apron,
            new T.MeshStandardMaterial({
                map: soilPatchTexture(),
                roughness: 0.96,
            }),
            CAP,
        );
        for (const m of [this.berm, this.gabion, this.chest, this.wheel, this.balls, this.patch]) {
            m.count = 0;
            m.frustumCulled = false;
            m.castShadow = m === this.chest;
            m.receiveShadow = m !== this.gabion;
            scene.add(m);
        }

        // Authentic 3D 1815 Napoleonic Gribeauval 12-pounder Field Cannon & 6-inch Bronze Howitzer (instant, 0 network latency!)
        const carriageMat = new T.MeshStandardMaterial({
            vertexColors: true,
            roughness: 0.84,
            metalness: 0.14,
        });
        carriageMat.onBeforeCompile = s => {
            s.fragmentShader = s.fragmentShader.replace(
                '#include <lights_fragment_end>',
                `#include <lights_fragment_end>
                 reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.24, 0.25, 0.22);`,
            );
        };
        const bronzeMat = new T.MeshStandardMaterial({
            vertexColors: true,
            roughness: 0.34,
            metalness: 0.72,
        });
        bronzeMat.onBeforeCompile = s => {
            s.fragmentShader = s.fragmentShader.replace(
                '#include <lights_fragment_end>',
                `#include <lights_fragment_end>
                 reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.28, 0.24, 0.14);`,
            );
        };

        const fieldGeoms = buildNapoleonicCannonGeoms(false);
        const howitzerGeoms = buildNapoleonicCannonGeoms(true);
        this.fieldCarriageMesh = new T.InstancedMesh(fieldGeoms.carriage, carriageMat, CAP);
        this.fieldBronzeMesh = new T.InstancedMesh(fieldGeoms.bronze, bronzeMat, CAP);
        this.howitzerCarriageMesh = new T.InstancedMesh(howitzerGeoms.carriage, carriageMat, CAP);
        this.howitzerBronzeMesh = new T.InstancedMesh(howitzerGeoms.bronze, bronzeMat, CAP);

        for (const m of [
            this.fieldCarriageMesh,
            this.fieldBronzeMesh,
            this.howitzerCarriageMesh,
            this.howitzerBronzeMesh,
        ]) {
            m.count = 0;
            m.castShadow = true;
            m.receiveShadow = true;
            m.frustumCulled = false;
            scene.add(m);
        }
    }

    reset() {
        this.built = -1;
        this.count = 0;
        for (const m of [
            this.berm,
            this.gabion,
            this.chest,
            this.wheel,
            this.balls,
            this.patch,
            this.fieldCarriageMesh,
            this.fieldBronzeMesh,
            this.howitzerCarriageMesh,
            this.howitzerBronzeMesh,
        ]) {
            m.count = 0;
        }
    }

    private put(m: T.InstancedMesh, i: number, x: number, z: number, lift: number, yaw: number, sx: number, sy: number, sz: number, roll = 0, alignTerrain = false) {
        const o = this.o;
        o.position.set(x, terrainHeight(x, z) + lift, z);
        if (alignTerrain) {
            normalAt(x, z, _norm);
            o.quaternion.setFromUnitVectors(_up, _norm);
            o.rotateY(yaw);
        } else {
            o.rotation.set(0, yaw, roll);
        }
        o.scale.set(sx, sy, sz);
        o.updateMatrix();
        m.setMatrixAt(i, o.matrix);
    }

    private update3dCannons(w: SimWorld, alpha: number) {
        let fc = 0;
        let hw = 0;
        const o = this.o;
        const nowTick = w.tick + alpha;

        for (let i = 0; i < w.units.length; i++) {
            const u = w.units[i];
            if (u.kind !== 'field_cannon') continue;
            if (u.hp <= 0 && w.tick - u.diedAt > 180) continue;
            const comp = w.companies[u.company];
            if (!comp) continue;

            const sx = u.px + (u.x - u.px) * alpha;
            const sy = u.py + (u.y - u.py) * alpha;
            const wx = toX(sx);
            const wz = toZ(sy);

            // Aiming direction: live u.aim when deployed, or march heading when limbered
            let dx = Math.cos(u.aim);
            let dz = Math.sin(u.aim);
            if (comp.limbered && Math.hypot(comp.hx, comp.hy) > 0.01) {
                const hl = Math.hypot(comp.hx, comp.hy);
                dx = comp.hx / hl;
                dz = comp.hy / hl;
            }
            if (!Number.isFinite(dx) || !Number.isFinite(dz)) {
                dx = u.face >= 0 ? 1 : -1;
                dz = 0;
            }

            // Live firing recoil kickback & subtle muzzle jump!
            const fireAge = nowTick - u.firedAt;
            let recoilBack = 0;
            let recoilPitch = 0;
            if (u.hp > 0 && fireAge >= 0 && fireAge < 18) {
                const kick = Math.sin(Math.min(1, fireAge / 3.5) * Math.PI * 0.5) * Math.exp(-fireAge * 0.16);
                recoilBack = kick * 0.62;
                recoilPitch = -kick * 0.095;
            }

            const cx = wx - dx * recoilBack;
            const cz = wz - dz * recoilBack;
            const cy = terrainHeight(cx, cz) + 0.01;

            // Align carriage cleanly with local hillside slope, pointing barrel strictly along (dx, dz)!
            normalAt(cx, cz, _norm);
            o.position.set(cx, cy, cz);
            o.quaternion.setFromUnitVectors(_up, _norm);
            o.rotateY(Math.atan2(dx, dz));
            if (recoilPitch !== 0) o.rotateX(recoilPitch);
            if (u.hp <= 0) {
                o.rotateZ(0.28 * (u.id % 2 === 0 ? 1 : -1));
            }

            const isHowitzer = comp.variant === 'howitzer';
            const isHorse = comp.variant === 'horse_battery';
            const sc = isHowitzer ? 1.24 : isHorse ? 1.08 : 1.18;
            o.scale.set(sc, sc, sc);
            o.updateMatrix();

            const carriageHex = u.hp <= 0 ? CARRIAGE_DEAD : u.faction === 0 ? CARRIAGE_FR : CARRIAGE_GB;
            const bronzeHex = u.hp <= 0 ? 0x625a4c : u.faction === 0 ? 0xf2d588 : 0xe4cca0;

            if (isHowitzer && hw < CAP) {
                this.howitzerCarriageMesh.setMatrixAt(hw, o.matrix);
                this.howitzerCarriageMesh.setColorAt(hw, this.c.setHex(carriageHex));
                this.howitzerBronzeMesh.setMatrixAt(hw, o.matrix);
                this.howitzerBronzeMesh.setColorAt(hw, this.c.setHex(bronzeHex));
                hw++;
            } else if (fc < CAP) {
                this.fieldCarriageMesh.setMatrixAt(fc, o.matrix);
                this.fieldCarriageMesh.setColorAt(fc, this.c.setHex(carriageHex));
                this.fieldBronzeMesh.setMatrixAt(fc, o.matrix);
                this.fieldBronzeMesh.setColorAt(fc, this.c.setHex(bronzeHex));
                fc++;
            }
        }

        this.fieldCarriageMesh.count = this.fieldBronzeMesh.count = fc;
        this.howitzerCarriageMesh.count = this.howitzerBronzeMesh.count = hw;
        for (const m of [this.fieldCarriageMesh, this.fieldBronzeMesh, this.howitzerCarriageMesh, this.howitzerBronzeMesh]) {
            if (m.count > 0) {
                m.instanceMatrix.needsUpdate = true;
                if (m.instanceColor) m.instanceColor.needsUpdate = true;
            }
        }
    }

    update(w: SimWorld, alpha = 0) {
        this.update3dCannons(w, alpha);
        const list = w.earthworks.list;
        if (list.length === this.count && w.tick - this.built < 15) return;
        this.built = w.tick;
        this.count = Math.min(CAP, list.length);
        let gb = 0;
        let ch = 0;
        let wh = 0;
        let bl = 0;
        for (let i = 0; i < this.count; i++) {
            const e = list[i];
            const gx = toX(e.gx);
            const gz = toZ(e.gy);
            const nx = e.nx;
            const nz = e.ny;
            const tx = -nz;
            const tz = nx;
            const yaw = -Math.atan2(nz, nx);
            const grow = Math.min(1, (w.tick - e.built) / 80 + 0.62);
            const bx = gx + nx * 1.72;
            const bz = gz + nz * 1.72;
            // Compact sandbag berm (half-width 1.12) so flanking wicker gabions sit cleanly outside both ends
            this.put(this.berm, i, bx, bz, 0.04, yaw, 0.68, 0.56 * grow, 1.12);
            for (const k of [-1, 1]) {
                this.put(this.gabion, gb++, bx - nx * 0.06 + tx * k * 1.24, bz - nz * 0.06 + tz * k * 1.24, 0.32 * grow, 0, 1, grow, 1);
            }
            // Sculpted 3D dirt apron mound rising cleanly above slope & grass beneath cannon/crate/balls
            this.put(this.patch, i, gx - nx * 0.35, gz - nz * 0.35, -0.02, yaw, 2.35, 0.16, 1.85, 0, true);
            const comp = w.companies.find(c => c.id === e.company);
            const gunAlive = !!comp && comp.alive > 0 && !comp.limbered &&
                comp.members.some(m => m.id === e.gun && m.hp > 0 && Math.hypot(m.x - e.gx, m.y - e.gy) < 60);
            if (!gunAlive) continue;
            const cx = gx - nx * 1.95 + tx * 0.82;
            const cz = gz - nz * 1.95 + tz * 0.82;
            this.put(this.chest, ch, cx, cz, 0.26, yaw, 1, 1, 1);
            this.chest.setColorAt(ch++, this.c.setHex(e.faction ? BRITISH : FRENCH));
            for (const k of [-1, 1]) {
                this.put(this.wheel, wh++, cx + tx * k * 0.30, cz + tz * k * 0.30, 0.33, yaw + Math.PI / 2, 1, 1, 1);
            }
            this.put(this.wheel, wh++, cx + nx * 0.52 - tx * 0.44, cz + nz * 0.52 - tz * 0.44, 0.33, yaw + 0.55, 1, 1, 1, 0.24);
            const px = gx + nx * 0.65 + tx * 0.28;
            const pz = gz + nz * 0.65 + tz * 0.28;
            const pile: [number, number, number][] = [
                [0, 0, 0.20],
                [0.36, 0, 0.20],
                [0.18, 0.31, 0.20],
                [0.18, 0.11, 0.48],
                [-0.36, 0.06, 0.20],
                [-0.18, 0.33, 0.20],
            ];
            for (const [a, b, h] of pile) this.put(this.balls, bl++, px + tx * a + nx * b, pz + tz * a + nz * b, h, 0, 1, 1, 1);
        }
        this.berm.count = this.patch.count = this.count;
        this.chest.count = ch;
        this.gabion.count = gb;
        this.wheel.count = wh;
        this.balls.count = bl;
        for (const m of [this.berm, this.gabion, this.chest, this.wheel, this.balls, this.patch]) {
            m.instanceMatrix.needsUpdate = true;
            if (m.instanceColor) m.instanceColor.needsUpdate = true;
        }
    }
}
