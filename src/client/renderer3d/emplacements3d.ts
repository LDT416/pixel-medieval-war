import * as T from 'three';
import type { SimWorld } from '../../sim/world';
import { Rng } from '../../sim/rng';
import { toX, toZ, terrainHeight, normalAt } from './terrain3d';

const _up = new T.Vector3(0, 1, 0);
const _norm = new T.Vector3();

const CAP = 160;
const FRENCH = 0xa8b2c4;
const BRITISH = 0xb8a28c;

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

/** 炮兵阵地沙包掩体、柳条筐、木纹弹药箱、辐条车轮与踏地泥土 */
export class Emplacements3d {
    private berm: T.InstancedMesh;
    private gabion: T.InstancedMesh;
    private chest: T.InstancedMesh;
    private wheel: T.InstancedMesh;
    private balls: T.InstancedMesh;
    private patch: T.InstancedMesh;
    private o = new T.Object3D();
    private c = new T.Color();
    private built = -1;
    private count = 0;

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
    }

    reset() {
        this.built = -1;
        this.count = 0;
        for (const m of [this.berm, this.gabion, this.chest, this.wheel, this.balls, this.patch]) m.count = 0;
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

    update(w: SimWorld) {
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
