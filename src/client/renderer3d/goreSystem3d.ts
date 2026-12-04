import * as T from 'three';
import type { BattleEvent } from '../../sim/arenaTypes';
import { Rng } from '../../sim/rng';
import { attribute } from './spriteAtlas';
import { toX, toZ, terrainHeight, normalAt } from './terrain3d';
import type { BattlefieldLight } from './lightingPresets';

const files = [
    'gore_intestines',
    'gore_organs',
    'gore_bones',
    'gore_chunks',
    'corpses_france',
    'corpses_britain',
    'vfx_cannon_blast',
];
const sizes = [128, 128, 128, 128, 160, 160, 192, 256];

function tile(a: T.InstancedBufferAttribute, index: number, sheet: number, frame: number) {
    const px = sizes[sheet];
    const cell = px / 4;
    const inset = 0.002 * px;
    const x = (sheet % 4) * 256 + (frame % 4) * cell;
    const y = Math.floor(sheet / 4) * 256 + Math.floor(frame / 4) * cell;
    a.setXYZW(index, (x + inset) / 1024, 1 - (y + cell - inset) / 512, (cell - 2 * inset) / 1024, (cell - 2 * inset) / 512);
}

function mergeUpload(attr: T.BufferAttribute, slotCount: number, startSlot: number) {
    if (slotCount <= 0) return;
    let minEl = startSlot * attr.itemSize;
    let maxEl = (startSlot + slotCount) * attr.itemSize;
    for (const r of attr.updateRanges) {
        if (r.count <= 0) continue;
        const rEnd = r.count === Infinity ? attr.array.length : r.start + r.count;
        if (r.start < minEl) minEl = r.start;
        if (rEnd > maxEl) maxEl = rEnd;
    }
    attr.clearUpdateRanges();
    attr.addUpdateRange(minEl, maxEl - minEl);
    attr.needsUpdate = true;
}

function poolTile(a: T.InstancedBufferAttribute, index: number, _sheet: number, frame: number) {
    const col = frame % 4;
    const row = Math.floor(frame / 4);
    const cell = 64;
    const inset = 0.5;
    const x = col * cell + inset;
    const y = row * cell + inset;
    const span = cell - inset * 2;
    a.setXYZW(index, x / 256, 1 - (y + span) / 256, span / 256, span / 256);
}

/**
 * 19th-century oil-painting pixelated dark-crimson blood pools (#461013-#66181b):
 * clotted deep crimson core + semi-transparent organic seeping perimeter on a 2px pixel grid.
 */
function createBloodPoolArt(): T.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;

    const coreColors = ['rgba(68, 15, 18, 0.96)', 'rgba(78, 18, 21, 0.95)', 'rgba(84, 19, 22, 0.94)'];
    const bodyColors = ['rgba(94, 21, 25, 0.88)', 'rgba(102, 24, 27, 0.86)', 'rgba(108, 26, 29, 0.84)'];
    const seepColors = ['rgba(86, 20, 23, 0.52)', 'rgba(98, 23, 26, 0.42)', 'rgba(106, 25, 29, 0.32)'];

    for (let idx = 0; idx < 16; idx++) {
        const rng = new Rng(18150 + idx * 97);
        const ox = (idx % 4) * 64;
        const oy = Math.floor(idx / 4) * 64;
        const cx = 16 + (rng.next() - 0.5) * 2.4;
        const cy = 16 + (rng.next() - 0.5) * 2.4;
        const p1 = rng.next() * Math.PI * 2;
        const p2 = rng.next() * Math.PI * 2;
        const p3 = rng.next() * Math.PI * 2;

        // 1-2 secondary irregular lobes + 2-3 seepage rivulets
        const lobeCount = 1 + (idx % 2);
        const lobes = Array.from({ length: lobeCount }, () => {
            const a = rng.next() * Math.PI * 2;
            const d = 3.6 + rng.next() * 4.2;
            return { x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d * 0.85, r: 5.4 + rng.next() * 3.8 };
        });
        const rivulets = Array.from({ length: 2 + (idx % 2) }, () => ({
            ang: rng.next() * Math.PI * 2,
            len: 11.2 + rng.next() * 3.8,
            width: 0.25 + rng.next() * 0.16,
        }));

        // Render on crisp 2x2px logical pixel grid (32x32 cells inside each 64x64 tile)
        for (let gy = 0; gy < 32; gy++) {
            for (let gx = 0; gx < 32; gx++) {
                const dx = gx - cx;
                const dy = (gy - cy) * 1.12;
                const dist = Math.hypot(dx, dy);
                const ang = Math.atan2(dy, dx);
                const wave =
                    Math.sin(ang * 2 + p1) * 1.9 +
                    Math.cos(ang * 3 + p2) * 1.4 +
                    Math.sin(ang * 5 + p3) * 0.9;
                const mainRadius = 11.2 + wave;
                let norm = dist / Math.max(4, mainRadius);

                for (const lb of lobes) {
                    const ld = Math.hypot(gx - lb.x, (gy - lb.y) * 1.08) / lb.r;
                    norm = Math.min(norm, ld);
                }
                for (const rv of rivulets) {
                    let da = Math.abs(ang - rv.ang);
                    if (da > Math.PI) da = Math.PI * 2 - da;
                    if (da < rv.width && dist < rv.len) {
                        const tLen = dist / rv.len;
                        const tWidth = da / rv.width;
                        const rivNorm = Math.max(tLen, 0.72 + tWidth * 0.34);
                        norm = Math.min(norm, rivNorm);
                    }
                }

                const nJitter = (rng.next() - 0.5) * 0.08;
                const d = norm + nJitter;
                let fill: string | null = null;
                if (d < 0.48) {
                    fill = coreColors[(gx + gy + idx) % coreColors.length];
                } else if (d < 0.80) {
                    fill = bodyColors[(gx * 3 + gy) % bodyColors.length];
                } else if (d < 1.03 && rng.next() > (d - 0.80) * 1.7) {
                    fill = seepColors[(gx + gy * 2) % seepColors.length];
                } else if (d >= 1.03 && d < 1.22 && rng.next() < 0.065) {
                    fill = seepColors[(gx + gy) % seepColors.length];
                }

                if (fill) {
                    ctx.fillStyle = fill;
                    ctx.fillRect(ox + gx * 2, oy + gy * 2, 2, 2);
                }
            }
        }
    }

    const tex = new T.CanvasTexture(canvas);
    tex.colorSpace = T.SRGBColorSpace;
    tex.minFilter = tex.magFilter = T.NearestFilter;
    tex.generateMipmaps = false;
    return tex;
}

async function loadArt() {
    const loader = new T.TextureLoader();
    const textures = await Promise.all(files.map(f => loader.loadAsync('./art/gore/' + f + '.png')));
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 512;
    const c = canvas.getContext('2d')!;
    c.imageSmoothingEnabled = false;
    textures.forEach((t, i) => {
        t.magFilter = t.minFilter = T.NearestFilter;
        t.colorSpace = T.SRGBColorSpace;
        t.generateMipmaps = false;
        // 旧版扁平尸体贴片 (sheet 4/5) 已废除；sheet 6 (vfx_cannon_blast 发光圆环) 不作为飞行碎块，改绘写实泥块/焦木/弹片
        if (i !== 4 && i !== 5 && i !== 6) {
            c.drawImage(t.image, (i % 4) * 256, Math.floor(i / 4) * 256);
        }
        t.dispose();
    });

    // 程序手绘 sheet 6 (192x192, 4x4=16 格每格 48x48)：19 世纪写实像素风焦土块、碎木片、铸铁弹片与克制暗橙火星（彻底告别红白甜甜圈）
    const dRng = new Rng(18156);
    for (let i = 0; i < 16; i++) {
        const ox = 512 + (i % 4) * 48;
        const oy = 256 + Math.floor(i / 4) * 48;
        const kind = i % 4; // 0: mud clod, 1: charred wood splinter, 2: iron shrapnel, 3: dark ember + soot
        c.save();
        c.translate(ox + 24, oy + 24);
        c.rotate(dRng.next() * Math.PI * 2);
        if (kind === 0) {
            const cols = ['#3b2a1c', '#4e3927', '#614831', '#2c1f14'];
            for (let k = 0; k < 14; k++) {
                c.fillStyle = cols[k % cols.length];
                const rx = dRng.int(-12, 8);
                const ry = dRng.int(-10, 8);
                c.fillRect(rx, ry, dRng.int(4, 10), dRng.int(4, 8));
            }
        } else if (kind === 1) {
            const cols = ['#322217', '#4b3322', '#231810', '#624630'];
            for (let k = 0; k < 6; k++) {
                c.fillStyle = cols[k % cols.length];
                c.fillRect(dRng.int(-16, -2), dRng.int(-4, 4), dRng.int(12, 24), dRng.int(2, 5));
            }
        } else if (kind === 2) {
            const cols = ['#25282c', '#3c4047', '#1a1c20', '#585d66'];
            for (let k = 0; k < 9; k++) {
                c.fillStyle = cols[k % cols.length];
                c.fillRect(dRng.int(-10, 6), dRng.int(-9, 6), dRng.int(4, 8), dRng.int(3, 7));
            }
        } else {
            const cols = ['#2a1d15', '#4c2614', '#8f3f19', '#c26124'];
            for (let k = 0; k < 10; k++) {
                c.fillStyle = cols[k % cols.length];
                const r2 = k > 6 ? 4 : 9;
                c.fillRect(dRng.int(-r2, r2 - 2), dRng.int(-r2, r2 - 2), dRng.int(2, 6), dRng.int(2, 5));
            }
        }
        c.restore();
    }

    const rng = new Rng(165);
    for (let i = 0; i < 16; i++) {
        c.save();
        c.translate(768 + (i % 4) * 64 + 32, 256 + Math.floor(i / 4) * 64 + 32);
        const crater = i >= 8 && i < 12;
        const drop = i >= 12;
        const scorch = i >= 4 && i < 8; // 额外焦黑弹坑变体，给榴弹/重炮爆炸使用
        const path = new Path2D();
        for (let j = 0; j < 44; j++) {
            const a = (j / 44) * Math.PI * 2;
            const rays = scorch || crater ? Math.sin(a * 7 + i * 1.9) * 3.8 + Math.cos(a * 11 - i) * 2.4 : Math.sin(a * 3 + i) * 2.7;
            const baseR = drop ? 12 : scorch ? 19 : crater ? 18 : 21;
            const r = Math.max(6, baseR + rng.next() * (drop ? 3 : 5) + rays);
            const x = Math.cos(a) * r;
            const y = Math.sin(a) * r * (scorch ? 0.88 : 0.78);
            if (!j) path.moveTo(x, y);
            else path.lineTo(x, y);
        }
        path.closePath();
        if (scorch || crater) {
            // Soft radial scorched soot halo so explosions never leave a sharp dark-brown circle disc
            c.fillStyle = crater ? 'rgba(89, 66, 43, 0.42)' : 'rgba(61, 44, 30, 0.44)';
            c.fill(path);
            c.save();
            c.scale(0.62, 0.62);
            c.fillStyle = crater ? 'rgba(72, 52, 34, 0.72)' : 'rgba(46, 33, 22, 0.76)';
            c.fill(path);
            c.restore();
        } else {
            // 19th-century dark low-saturation crimson (#461013 - #66181b) for airborne droplets
            c.fillStyle = drop ? '#66181b' : '#4a1114';
            c.fill(path);
        }
        c.save();
        c.clip(path);
        for (let j = 0; j < 110; j++) {
            c.fillStyle = crater
                ? ['#42301f', '#6e5438', '#876a46'][j % 3]
                : scorch
                  ? ['#2b1f15', '#523c29', '#6b4f36'][j % 3]
                  : ['#461013', '#561417', '#66181b'][j % 3];
            c.fillRect(rng.int(-27, 24), rng.int(-22, 21), rng.int(2, 9), rng.int(1, 4));
        }
        c.restore();
        if (!drop) {
            for (let j = 0; j < 12; j++) {
                c.fillStyle = crater ? '#785e3f' : scorch ? '#4b3726' : '#581518';
                c.fillRect(rng.int(-29, 27), rng.int(-27, 26), 2, 2);
            }
        }
        c.restore();
    }

    const tex = new T.CanvasTexture(canvas);
    tex.colorSpace = T.SRGBColorSpace;
    tex.minFilter = tex.magFilter = T.NearestFilter;
    tex.generateMipmaps = false;
    return tex;
}

interface Page {
    mesh: T.InstancedMesh;
    uv: T.InstancedBufferAttribute;
    dirty: number;
    end: number;
}

const up = new T.Vector3(0, 1, 0);
const normal = new T.Vector3();
const o = new T.Object3D();

class Batch {
    count = 0;
    pages: Page[] = [];

    constructor(
        private scene: T.Scene,
        private mat: T.MeshStandardMaterial,
        private capacity: number,
        private flat: boolean,
        private layer: number,
        private tileFn: typeof tile = tile,
    ) {
        mat.onBeforeCompile = s => {
            s.vertexShader =
                'attribute vec4 aUvRect;\n' +
                s.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n vMapUv = aUvRect.xy + uv * aUvRect.zw;');
        };
        this.allocate();
    }

    private allocate() {
        const g = new T.PlaneGeometry(1, 1);
        if (this.flat) g.rotateX(-Math.PI / 2);
        const uv = attribute(g, 'aUvRect', this.capacity, 4);
        const mesh = new T.InstancedMesh(g, this.mat, this.capacity);
        mesh.count = 0;
        mesh.frustumCulled = false;
        mesh.receiveShadow = true;
        mesh.renderOrder = this.layer;
        mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
        this.scene.add(mesh);
        this.pages.push({ mesh, uv, dirty: Infinity, end: 0 });
    }

    put(sheet: number, frame: number, x: number, y: number, z: number, size: number, angle: number, tilt = 0, index = this.count, aspect = 1) {
        const p = Math.floor(index / this.capacity);
        const slot = index % this.capacity;
        if (p >= this.pages.length) this.allocate();
        const page = this.pages[p];
        page.mesh.count = Math.max(slot + 1, page.mesh.count);
        this.count = Math.max(this.count, index + 1);
        if (this.flat) {
            normalAt(x, z, normal);
            o.quaternion.setFromUnitVectors(up, normal);
            o.rotateY(angle);
            y = terrainHeight(x, z) + (this.layer === 1 ? 0.052 : 0.018 + this.layer * 0.012) + (slot % 256) * 0.00008;
        } else {
            o.rotation.set(-0.23 + tilt, 0, angle, 'XYZ');
        }
        o.position.set(x, y, z);
        o.scale.set(size * aspect, size, size);
        o.updateMatrix();
        page.mesh.setMatrixAt(slot, o.matrix);
        this.tileFn(page.uv, slot, sheet, frame);
        page.dirty = Math.min(page.dirty, slot);
        page.end = Math.max(page.end, slot + 1);
        return index;
    }

    sync() {
        for (const p of this.pages) {
            if (p.end > p.dirty) {
                mergeUpload(p.mesh.instanceMatrix, p.end - p.dirty, p.dirty);
                mergeUpload(p.uv, p.end - p.dirty, p.dirty);
                p.dirty = Infinity;
                p.end = 0;
            }
        }
    }

    clear() {
        this.count = 0;
        for (const p of this.pages) {
            p.mesh.count = 0;
            p.dirty = Infinity;
            p.end = 0;
        }
    }
}

interface Piece {
    sheet: number;
    frame: number;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    size: number;
    angle: number;
    spin: number;
    bounces: number;
}

interface PendingPool {
    x: number;
    z: number;
    size: number;
    ang: number;
    aspect: number;
    frame: number;
    delay: number;
    duration: number;
}

interface PoolGrowth {
    x: number;
    z: number;
    size: number;
    ang: number;
    aspect: number;
    index: number;
    frame: number;
    elapsed: number;
    duration: number;
    startScale: number;
}

export class GoreSystem {
    private air: Piece[] = [];
    private pendingPools: PendingPool[] = [];
    private fallenTimers: number[] = [];
    private fallenCorpseCount = 0;
    private externalCorpseCount: number | null = null;
    private growth: PoolGrowth[] = [];
    private pools: Batch;
    private craters: Batch;
    private debris: Batch;
    private flying: Batch;
    private rng = new Rng(1815);
    private wet: T.MeshStandardMaterial;

    private constructor(scene: T.Scene, tex: T.Texture, private lights: BattlefieldLight) {
        const material = (roughness: number, metalness = 0) =>
            new T.MeshStandardMaterial({
                map: tex,
                alphaTest: 0.45,
                roughness,
                metalness,
                side: T.DoubleSide,
                polygonOffset: true,
                polygonOffsetFactor: -1,
                polygonOffsetUnits: -1,
            });
        // 半透渗出暗红油画血泊材质（19世纪低饱和暗绯红，保留边缘柔化渗出质感）
        this.wet = new T.MeshStandardMaterial({
            map: createBloodPoolArt(),
            transparent: true,
            depthWrite: false,
            alphaTest: 0.015,
            roughness: 0.13,
            metalness: 0.06,
            side: T.DoubleSide,
            polygonOffset: true,
            polygonOffsetFactor: -2,
            polygonOffsetUnits: -2,
        });
        this.pools = new Batch(scene, this.wet, 6000, true, 1, poolTile);
        this.craters = new Batch(scene, material(0.98), 1800, true, 0);
        this.debris = new Batch(scene, material(0.42), 14000, true, 4);
        this.flying = new Batch(scene, material(0.65), 4096, false, 5);
    }

    static async create(scene: T.Scene, lights: BattlefieldLight) {
        return new GoreSystem(scene, await loadArt(), lights);
    }

    setExternalCorpseCount(count: number) {
        this.externalCorpseCount = count;
    }

    get stats() {
        return {
            activeAirGore: this.air.filter(p => p.sheet < 4).length,
            landedCorpses: this.externalCorpseCount !== null ? this.externalCorpseCount : this.fallenCorpseCount,
            landedGore: this.debris.count,
            bloodPools: this.pools.count,
            goreTexturesLoaded: 7,
        };
    }

    private blood(x: number, z: number, size: number, duration = 0, aspect = 1, frame = this.rng.int(0, 15)) {
        const ang = this.rng.next() * 6.2831853;
        const startScale = duration > 0 ? 0.16 : 1.0;
        const index = this.pools.put(7, frame, x, 0, z, size * startScale, ang, 0, this.pools.count, aspect);
        if (duration > 0) {
            this.growth.push({
                x,
                z,
                size,
                ang,
                aspect,
                index,
                frame,
                elapsed: 0,
                duration,
                startScale,
            });
        }
    }

    private scheduleCorpsePools(x: number, z: number, dx: number, dy: number, isCav: boolean, explosive: boolean) {
        const random = () => this.rng.next();
        const dirLen = Math.hypot(dx, dy);
        const dirX = dirLen > 0.05 ? dx / dirLen : Math.cos(random() * Math.PI * 2);
        const dirZ = dirLen > 0.05 ? dy / dirLen : Math.sin(random() * Math.PI * 2);
        const perpX = -dirZ;
        const perpZ = dirX;

        const baseDelay = explosive ? 0.14 + random() * 0.12 : 0.38 + random() * 0.12;
        const primarySize = isCav ? 3.85 + random() * 1.05 : 2.75 + random() * 0.90;
        const primaryX = x + dirX * (isCav ? 0.34 : 0.20) + (random() - 0.5) * 0.26;
        const primaryZ = z + dirZ * (isCav ? 0.34 : 0.20) + (random() - 0.5) * 0.26;

        this.pendingPools.push({
            x: primaryX,
            z: primaryZ,
            size: primarySize,
            ang: random() * Math.PI * 2,
            aspect: 0.86 + random() * 0.30,
            frame: this.rng.int(0, 15),
            delay: baseDelay,
            duration: 4.5 + random() * 2.0,
        });

        // 骑兵必出 2 滩血泊，步兵 72% 概率渗出第 2 滩邻近血泊（形成有机不规则油画血泊群）
        if (isCav || random() < 0.72) {
            const side = random() < 0.5 ? -1 : 1;
            const along = (random() - 0.35) * (isCav ? 1.25 : 0.85);
            const lat = side * (isCav ? 0.65 + random() * 0.45 : 0.48 + random() * 0.42);
            this.pendingPools.push({
                x: primaryX + dirX * along + perpX * lat,
                z: primaryZ + dirZ * along + perpZ * lat,
                size: isCav ? 2.45 + random() * 0.80 : 1.72 + random() * 0.62,
                ang: random() * Math.PI * 2,
                aspect: 0.82 + random() * 0.36,
                frame: this.rng.int(0, 15),
                delay: baseDelay + 0.24 + random() * 0.26,
                duration: 4.8 + random() * 2.0,
            });
        }
    }

    event(e: BattleEvent) {
        const x = toX(e.x);
        const z = toZ(e.y);
        const h = terrainHeight(x, z);
        const random = () => this.rng.next();

        if (e.type === 'impact' || e.type === 'bounce') {
            // 实心弹触地/跳弹犁地沟痕弹坑
            const length = e.type === 'impact' ? 3.5 : 1.9;
            this.craters.put(7, this.rng.int(8, 11), x, 0, z, 0.58, -Math.atan2(e.dy, e.dx), 0, this.craters.count, length / 0.58);
            return;
        }

        if (e.type === 'shell') {
            // 榴弹未爆前插地小焦坑
            this.craters.put(7, this.rng.int(8, 11), x, 0, z, 0.56, random() * 6.28);
            return;
        }

        if (e.type === 'burst') {
            // 榴弹爆裂：褐色焦土弹坑 + 炮火碎木/弹片高抛飞溅（确保空爆与落地碎块清晰可见）
            this.craters.put(7, this.rng.int(4, 7), x, 0, z, 1.85 + random() * 0.55, random() * 6.28);
            for (let i = 0; i < 20 && this.air.length < 1800; i++) {
                const a = random() * Math.PI * 2;
                const spd = 2.8 + random() * 8.4;
                this.air.push({
                    sheet: 6,
                    frame: this.rng.int(0, 15),
                    x,
                    y: h + 0.55 + random() * 0.7,
                    z,
                    vx: Math.cos(a) * spd,
                    vz: Math.sin(a) * spd,
                    vy: 4.2 + random() * 9.6,
                    angle: a,
                    spin: (random() - 0.5) * 20,
                    size: 0.52 + random() * 0.76,
                    bounces: this.rng.int(1, 2),
                });
            }
            return;
        }

        if (e.type !== 'death') return;

        if (!e.explosive) {
            this.fallenTimers.push(0.45);
        }
        this.scheduleCorpsePools(x, z, e.dx, e.dy, e.kind === 'cuirassier', e.explosive);

        const spawn = (sheet: number, count: number) => {
            const droplet = sheet === 7;
            for (let i = 0; i < count && this.air.length < 1800; i++) {
                const a = random() * Math.PI * 2;
                const speed = (0.45 + random()) * (e.explosive ? 5.8 : 2.9);
                this.air.push({
                    sheet,
                    frame: droplet ? 12 + this.rng.int(0, 3) : this.rng.int(0, 15),
                    x,
                    y: h + 0.52 + random() * 0.65,
                    z,
                    vx: Math.cos(a) * speed + (e.explosive ? e.dx * 4.5 : e.dx * 3.4),
                    vz: Math.sin(a) * speed + (e.explosive ? e.dy * 4.5 : e.dy * 3.4),
                    vy: 2 + random() * (e.explosive ? 8.5 : 4.2),
                    angle: a,
                    spin: (random() - 0.5) * 14,
                    size: droplet ? 0.14 + random() * 0.26 : 0.45 + random() * 0.72,
                    bounces: droplet ? 0 : this.rng.int(1, 2),
                });
            }
        };

        if (e.explosive) {
            for (let sheet = 0; sheet < 4; sheet++) {
                spawn(sheet, (sheet === 0 || sheet === 3 ? 4 : 3) + this.rng.int(0, 1));
            }
        }
        spawn(7, e.explosive ? this.rng.int(10, 14) : this.rng.int(5, 8));
    }

    update(dt: number) {
        this.flying.clear();
        for (let i = this.air.length - 1; i >= 0; i--) {
            const p = this.air[i];
            p.vy -= 15 * dt;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.z += p.vz * dt;
            p.angle += p.spin * dt;
            const h = terrainHeight(p.x, p.z) + 0.07;
            if (p.y <= h && p.vy < 0) {
                // 克制飞溅血滴随机落地斑点，把地面血泊视觉主角留给尸体下方缓缓向外渗出的多瓣油画大血泊
                if (p.sheet !== 6 && (p.sheet !== 7 || this.rng.next() < 0.06)) {
                    this.blood(p.x, p.z, p.size * (p.sheet === 7 ? 0.48 : 0.62), 0);
                }
                p.y = h;
                if (p.bounces-- > 0) {
                    p.vy *= -0.34;
                    p.vx *= 0.55;
                    p.vz *= 0.55;
                    p.spin *= 0.57;
                } else {
                    // 绝对禁止把爆炸特效帧 (sheet 6) 或血滴 (sheet 7) 留作永久地面贴片！
                    if (p.sheet !== 7 && p.sheet !== 6) {
                        this.debris.put(p.sheet, p.frame, p.x, 0, p.z, p.size, p.angle);
                    }
                    this.air[i] = this.air[this.air.length - 1];
                    this.air.pop();
                    continue;
                }
            }
            this.flying.put(p.sheet, p.frame, p.x, p.y, p.z, p.size, p.angle, Math.sin(p.angle) * 0.55);
        }

        for (let i = this.fallenTimers.length - 1; i >= 0; i--) {
            this.fallenTimers[i] -= dt;
            if (this.fallenTimers[i] <= 0) {
                this.fallenCorpseCount++;
                this.fallenTimers[i] = this.fallenTimers[this.fallenTimers.length - 1];
                this.fallenTimers.pop();
            }
        }

        // 延迟 ~0.4s 在尸体下方以微小渗出点起步（0.10 -> 1.00），历时 4.5-6.5s 缓缓向外渗出蔓延
        for (let i = this.pendingPools.length - 1; i >= 0; i--) {
            const pp = this.pendingPools[i];
            pp.delay -= dt;
            if (pp.delay <= 0) {
                const startScale = 0.10;
                const index = this.pools.put(7, pp.frame, pp.x, 0, pp.z, pp.size * startScale, pp.ang, 0, this.pools.count, pp.aspect);
                this.growth.push({
                    x: pp.x,
                    z: pp.z,
                    size: pp.size,
                    ang: pp.ang,
                    aspect: pp.aspect,
                    index,
                    frame: pp.frame,
                    elapsed: 0,
                    duration: pp.duration,
                    startScale,
                });
                this.pendingPools[i] = this.pendingPools[this.pendingPools.length - 1];
                this.pendingPools.pop();
            }
        }

        for (let i = this.growth.length - 1; i >= 0; i--) {
            const p = this.growth[i];
            p.elapsed += dt;
            const t = Math.min(1, p.elapsed / Math.max(0.1, p.duration));
            // 清晰可辨的 0.5s -> 2.0s -> 6.0s 渐渗扩增曲线（约 2s 扩散至一半，6s 充分漫开）
            const ease = Math.pow(t, 0.78);
            const curSize = p.size * (p.startScale + (1 - p.startScale) * ease);
            this.pools.put(7, p.frame, p.x, 0, p.z, curSize, p.ang, 0, p.index, p.aspect);
            if (t >= 1) {
                this.growth[i] = this.growth[this.growth.length - 1];
                this.growth.pop();
            }
        }

        this.wet.roughness = this.lights.mode === 'storm' ? 0.085 : 0.13;
        for (const batch of [this.pools, this.craters, this.debris, this.flying]) {
            batch.sync();
        }
    }

    reset() {
        this.air.length = this.pendingPools.length = this.fallenTimers.length = this.growth.length = 0;
        this.fallenCorpseCount = 0;
        this.externalCorpseCount = null;
        this.rng.state = 1815;
        for (const b of [this.pools, this.craters, this.debris, this.flying]) b.clear();
    }
}
