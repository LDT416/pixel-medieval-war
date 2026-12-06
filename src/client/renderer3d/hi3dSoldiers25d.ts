import * as T from 'three';
import type { Company, Soldier } from '../../sim/arenaTypes';
import type { RampartSlot } from './fortifications3d';
import { WIDTH } from '../../sim/maps';
import { desiredMotion } from './motionFor';
import { getCameraView, terrainHeight, toX, toZ } from './terrain3d';
import {
    createDeadcellsArrayMaterial,
    createDeadcellsMaterial,
    createInstancedArrayBillboardGeometry,
    createInstancedBillboardGeometry,
    syncDeadcellsLighting,
    type DeadcellsMaterialBundle,
} from './deadcellsShader';

interface SoldierClip {
    unitId: string;
    dir?: string;
    action: string;
    frames: number;
    fps: number;
    cell: [number, number];
    anchor: [number, number];
    /** [px, py, w, h, ox, oy, page?] */
    rects: ([number, number, number, number, number, number] | [number, number, number, number, number, number, number])[];
}

interface Hi3dSoldiersAtlas {
    version: number;
    width: number;
    height: number;
    pages?: number;
    diffPages?: string[];
    normPages?: string[];
    dirs?: string[];
    cavDirs?: string[];
    units: string[];
    clips: Record<string, SoldierClip>;
}

const LIVE_CAP = 4400;
const CORPSE_CAP = 6500;
const BILLBOARD_TILT_X = -0.14;
const INF_WORLD_PER_PX = 0.032; // Calibrated to match 2.6-2.9u artillery crew & 7.5u Vauban starfort ramparts!
const CAV_WORLD_PER_PX = 0.036; // Calibrated to Muybridge cel-shaded cavalry (~105px -> 3.78u mounted height)
const NORTH_SOUTH_FLIP_DEADZONE = 0.24; // Wide N/S pole deadzone prevents mirror-flip flicker when shooting straight up/down
const FIRE_RECOIL_TICKS = 10; // Crisp 10-tick (~0.33s) recoil & recovery window before smoothly lowering into ramrod reload
const RELOAD_FRAME_RATE = 0.17; // ~5.1 fps (~2.75s per 14f 3-stroke ramrod cycle) for calm historical drill cadence

const INF_DIRS_ORDER = ['dir_n', 'dir_ne', 'dir_e', 'dir_se', 'dir_s'] as const;
const CAV_DIRS_ORDER = ['dir_n', 'dir_nne', 'dir_ne', 'dir_ene', 'dir_e', 'dir_ese', 'dir_se', 'dir_sse', 'dir_s'] as const;

interface SoldierAnimState {
    baseAction: string;
    enteredAt: number;
    lastTick: number;
    cyclePhase: number;
    transAction: string | null;
    transStart: number;
    transDur: number;
    pendingAction: string;
    pendingSince: number;
    dirIdx: number;
    flip: boolean;
    stabIdx: number;
    lastStabCycle: number;
    initAim: number;
    aimEverChanged: boolean;
    facingRad: number;
    lastWx: number;
    lastWz: number;
    wasAirborne: boolean;
    airStartAt: number;
    landedAt: number;
    lastRollSign: number;
}

type KnockSoldier = Soldier & {
    knockSpin?: number;
    knockBounce?: number;
    knockStartedAt?: number;
};

interface PersistentCorpse {
    id: number;
    unitId: string;
    action: string;
    diedAt: number;
    fallDur: number;
    wx: number;
    wy: number;
    wz: number;
    fdx: number;
    fdz: number;
    isCav: boolean;
    officerBoost: number;
    sc: number;
    tint: [number, number, number];
    dirIdx: number;
    flip: boolean;
    seed: number;
    initialAir: number;
    settled: boolean;
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
        img.src = url;
    });
}

async function buildArrayTextureFromUrls(urls: string[], width: number, height: number, isColor: boolean): Promise<T.DataArrayTexture> {
    const imgs = await Promise.all(urls.map(u => loadImageElement(`./art/hi3d_soldiers/${u}`)));
    const pageBytes = width * height * 4;
    const data = new Uint8Array(imgs.length * pageBytes);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    for (let i = 0; i < imgs.length; i++) {
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(imgs[i], 0, 0);
        data.set(ctx.getImageData(0, 0, width, height).data, i * pageBytes);
    }
    const tex = new T.DataArrayTexture(data, width, height, imgs.length);
    tex.flipY = false;
    tex.colorSpace = isColor ? T.SRGBColorSpace : T.NoColorSpace;
    tex.minFilter = tex.magFilter = T.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
}

function wrapAngle(rad: number): number {
    let a = rad;
    while (a > Math.PI) a -= Math.PI * 2;
    while (a <= -Math.PI) a += Math.PI * 2;
    return a;
}

function dampAngle(from: number, to: number, maxStep: number): number {
    const diff = wrapAngle(to - from);
    if (Math.abs(diff) <= maxStep) return to;
    return wrapAngle(from + Math.sign(diff) * maxStep);
}

function deathFallDurationTicks(action: string, isCav: boolean, hash: number): number {
    // 30 ticks = 1.00s -> 29..41 ticks = 0.97-1.37s weighty cinematic collapse
    if (isCav) return 37 + (hash % 5); // 1.23-1.37s
    if (action === 'die_kneel_fwd') return 35 + (hash % 6); // 1.17-1.33s
    if (action === 'die_spin_fwd') return 33 + (hash % 5); // 1.10-1.23s
    return 29 + (hash % 5); // die_back: 0.97-1.10s
}

function deathEaseProgress(t: number): number {
    // Slow hit-stagger -> accelerating gravity drop -> heavy resting settlement
    const c = Math.max(0, Math.min(1, t));
    return 0.22 * c + 0.78 * c * c * (3 - 2 * c);
}

function pickSectorAngle(
    relRight: number,
    relDown: number,
    dirs: readonly string[],
    prevIdx: number,
    prevFlip: boolean,
    hysteresisRad: number,
): { dirIdx: number; dir: string; flip: boolean } {
    const theta = Math.atan2(relDown, Math.abs(relRight));
    const n = dirs.length;
    const step = Math.PI / Math.max(1, n - 1);
    const rawIdx = Math.max(0, Math.min(n - 1, Math.round((theta + Math.PI * 0.5) / step)));
    let dirIdx = rawIdx;
    if (prevIdx >= 0 && prevIdx < n) {
        const curCenter = -Math.PI * 0.5 + prevIdx * step;
        if (Math.abs(theta - curCenter) <= step * 0.5 + hysteresisRad) {
            dirIdx = prevIdx;
        }
    }
    const atPole = dirIdx === 0 || dirIdx === n - 1;
    const flipDeadzone = atPole ? NORTH_SOUTH_FLIP_DEADZONE : prevIdx >= 0 ? 0.11 : 0.04;
    const flip = Math.abs(relRight) < flipDeadzone ? prevFlip : relRight < 0;
    return { dirIdx, dir: dirs[dirIdx], flip };
}

function createUnitShadowTex(): T.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const gr = g.createRadialGradient(32, 32, 4, 32, 32, 29);
    gr.addColorStop(0, 'rgba(10,9,8,0.64)');
    gr.addColorStop(0.58, 'rgba(14,13,11,0.34)');
    gr.addColorStop(1, 'rgba(14,13,11,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    const t = new T.CanvasTexture(c);
    t.needsUpdate = true;
    return t;
}

/**
 * Route-2 Hi3D Dead-Cells 2.5D Soldier & Cavalry Renderer (Normal-Map + Live Cannon Flash + Ground AO).
 * Renders up to 4,400 soldiers (FR/UK Line, Guard Grenadiers, Vanguard/Rifles, Bannermen & Cuirassiers)
 * in ONE instanced draw call using the latest 1,500-frame mocap + 2-Bone IK sprite & normal atlas!
 */
export class Hi3dSoldiers25d {
    private mesh?: T.InstancedMesh;
    private aoMesh?: T.InstancedMesh;
    private uvAttr?: T.InstancedBufferAttribute;
    private flipTintAttr?: T.InstancedBufferAttribute;
    private bloodAttr?: T.InstancedBufferAttribute;
    private layerAttr?: T.InstancedBufferAttribute;

    private corpseMesh?: T.InstancedMesh;
    private corpseAoMesh?: T.InstancedMesh;
    private corpseUvAttr?: T.InstancedBufferAttribute;
    private corpseFlipTintAttr?: T.InstancedBufferAttribute;
    private corpseBloodAttr?: T.InstancedBufferAttribute;
    private corpseLayerAttr?: T.InstancedBufferAttribute;

    private bundle?: DeadcellsMaterialBundle;
    private atlas?: Hi3dSoldiersAtlas;
    private isArrayAtlas = false;
    private states = new WeakMap<Soldier, SoldierAnimState>();
    private corpses = new Map<number, PersistentCorpse>();
    private corpseList: PersistentCorpse[] = [];
    private _settledCorpseCount = 0;
    private lastUnitsRef?: Soldier[];
    private lastTick = -1;
    private o = new T.Object3D();
    private loaded = false;
    readonly ready: Promise<void>;

    get isLoaded(): boolean {
        return this.loaded;
    }

    get settledCorpseCount(): number {
        return this._settledCorpseCount;
    }

    constructor(private scene: T.Scene) {
        this.ready = this.load();
    }

    reset() {
        this.states = new WeakMap<Soldier, SoldierAnimState>();
        this.corpses.clear();
        this.corpseList.length = 0;
        this._settledCorpseCount = 0;
        this.lastUnitsRef = undefined;
        this.lastTick = -1;
        if (this.mesh) this.mesh.count = 0;
        if (this.aoMesh) this.aoMesh.count = 0;
        if (this.corpseMesh) this.corpseMesh.count = 0;
        if (this.corpseAoMesh) this.corpseAoMesh.count = 0;
    }

    private async load() {
        try {
            const resp = await fetch('./art/hi3d_soldiers/soldiers_atlas.json');
            if (!resp.ok) return;
            const atlas = (await resp.json()) as Hi3dSoldiersAtlas;
            const isArray = (atlas.version ?? 1) >= 2 && Array.isArray(atlas.diffPages) && atlas.diffPages.length > 0;
            let bundle: DeadcellsMaterialBundle;
            let geom: T.PlaneGeometry;
            let uvAttr: T.InstancedBufferAttribute;
            let flipTintAttr: T.InstancedBufferAttribute;
            let bloodAttr: T.InstancedBufferAttribute;
            let layerAttr: T.InstancedBufferAttribute | undefined;

            let cGeom: T.PlaneGeometry;
            let cUvAttr: T.InstancedBufferAttribute;
            let cFlipTintAttr: T.InstancedBufferAttribute;
            let cBloodAttr: T.InstancedBufferAttribute;
            let cLayerAttr: T.InstancedBufferAttribute | undefined;

            if (isArray) {
                const [diffTex, normTex] = await Promise.all([
                    buildArrayTextureFromUrls(atlas.diffPages!, atlas.width, atlas.height, true),
                    buildArrayTextureFromUrls(atlas.normPages!, atlas.width, atlas.height, false),
                ]);
                bundle = createDeadcellsArrayMaterial(diffTex, normTex);
                const g = createInstancedArrayBillboardGeometry(LIVE_CAP);
                geom = g.geom;
                uvAttr = g.uvAttr;
                flipTintAttr = g.flipTintAttr;
                bloodAttr = g.bloodAttr;
                layerAttr = g.layerAttr;

                const cg = createInstancedArrayBillboardGeometry(CORPSE_CAP);
                cGeom = cg.geom;
                cUvAttr = cg.uvAttr;
                cFlipTintAttr = cg.flipTintAttr;
                cBloodAttr = cg.bloodAttr;
                cLayerAttr = cg.layerAttr;
            } else {
                const loader = new T.TextureLoader();
                const [diffTex, normTex] = await Promise.all([
                    loader.loadAsync('./art/hi3d_soldiers/soldiers_diff.png'),
                    loader.loadAsync('./art/hi3d_soldiers/soldiers_norm.png'),
                ]);
                bundle = createDeadcellsMaterial(diffTex, normTex);
                const g = createInstancedBillboardGeometry(LIVE_CAP);
                geom = g.geom;
                uvAttr = g.uvAttr;
                flipTintAttr = g.flipTintAttr;
                bloodAttr = g.bloodAttr;

                const cg = createInstancedBillboardGeometry(CORPSE_CAP);
                cGeom = cg.geom;
                cUvAttr = cg.uvAttr;
                cFlipTintAttr = cg.flipTintAttr;
                cBloodAttr = cg.bloodAttr;
            }
            const mesh = new T.InstancedMesh(geom, bundle.material, LIVE_CAP);
            mesh.customDepthMaterial = bundle.depthMaterial;
            mesh.castShadow = true;
            mesh.receiveShadow = false;
            mesh.frustumCulled = false;
            mesh.renderOrder = 2;
            mesh.count = 0;
            this.scene.add(mesh);

            const corpseMesh = new T.InstancedMesh(cGeom, bundle.material, CORPSE_CAP);
            corpseMesh.castShadow = false;
            corpseMesh.receiveShadow = false;
            corpseMesh.frustumCulled = false;
            corpseMesh.renderOrder = 2;
            corpseMesh.count = 0;
            this.scene.add(corpseMesh);

            const shadowTex = createUnitShadowTex();
            const aoGeom = new T.PlaneGeometry(1, 1);
            aoGeom.rotateX(-Math.PI / 2);
            const aoMesh = new T.InstancedMesh(
                aoGeom,
                new T.MeshBasicMaterial({
                    map: shadowTex,
                    transparent: true,
                    depthWrite: false,
                    polygonOffset: true,
                    polygonOffsetFactor: -2,
                }),
                LIVE_CAP,
            );
            aoMesh.frustumCulled = false;
            aoMesh.renderOrder = 1;
            aoMesh.count = 0;
            this.scene.add(aoMesh);

            const corpseAoGeom = new T.PlaneGeometry(1, 1);
            corpseAoGeom.rotateX(-Math.PI / 2);
            const corpseAoMesh = new T.InstancedMesh(
                corpseAoGeom,
                new T.MeshBasicMaterial({
                    map: shadowTex,
                    transparent: true,
                    depthWrite: false,
                    polygonOffset: true,
                    polygonOffsetFactor: -1,
                }),
                CORPSE_CAP,
            );
            corpseAoMesh.frustumCulled = false;
            corpseAoMesh.renderOrder = 1;
            corpseAoMesh.count = 0;
            this.scene.add(corpseAoMesh);

            this.atlas = atlas;
            this.isArrayAtlas = isArray;
            this.bundle = bundle;
            this.uvAttr = uvAttr;
            this.flipTintAttr = flipTintAttr;
            this.bloodAttr = bloodAttr;
            this.layerAttr = layerAttr;
            this.mesh = mesh;
            this.aoMesh = aoMesh;

            this.corpseUvAttr = cUvAttr;
            this.corpseFlipTintAttr = cFlipTintAttr;
            this.corpseBloodAttr = cBloodAttr;
            this.corpseLayerAttr = cLayerAttr;
            this.corpseMesh = corpseMesh;
            this.corpseAoMesh = corpseAoMesh;
            this.loaded = true;
        } catch (err) {
            console.warn('[Hi3dSoldiers25d] Failed to load Hi3D soldiers atlas, falling back to legacy Standees:', err);
        }
    }

    private resolveUnitId(u: Soldier, c: Company): { unitId: string; tint: [number, number, number]; isCav: boolean } | null {
        const isUK = u.faction !== 0;
        if (u.kind === 'field_cannon') return null;

        if (u.kind === 'cuirassier') {
            // Coalition heavy cavalry / lancers / hussars tint cleanly from fr_cuirassier base until uk_cuirassier is baked
            const hasUkCav = this.atlas?.units.includes('uk_cuirassier');
            const uid = isUK && hasUkCav ? 'uk_cuirassier' : 'fr_cuirassier';
            const tint: [number, number, number] =
                isUK && !hasUkCav
                    ? c.variant === 'hussar'
                        ? [1.18, 0.90, 0.78]
                        : [1.22, 0.80, 0.76]
                    : c.variant === 'lancer'
                      ? [0.96, 1.0, 1.08]
                      : [1.0, 1.0, 1.0];
            return { unitId: uid, tint, isCav: true };
        }

        if (u.kind === 'bannerman') {
            return { unitId: isUK ? 'uk_bannerman' : 'fr_bannerman', tint: [1.0, 1.0, 1.0], isCav: false };
        }
        if (u.kind === 'guard_grenadier') {
            return { unitId: isUK ? 'uk_guard_grenadier' : 'fr_guard_grenadier', tint: [1.0, 1.0, 1.0], isCav: false };
        }
        if (c.variant === 'voltigeur' || c.variant === 'rifles') {
            // Historical 95th Rifles deep Rifle Green coat tint; Voltigeurs keep native vanguard palette
            const tint: [number, number, number] =
                c.variant === 'rifles' && isUK ? [0.56, 0.90, 0.62] : [1.0, 1.0, 1.0];
            return { unitId: isUK ? 'uk_vanguard' : 'fr_vanguard', tint, isCav: false };
        }
        return { unitId: isUK ? 'uk_line' : 'fr_line', tint: [1.0, 1.0, 1.0], isCav: false };
    }

    private hasExactClip(unitId: string, dir: string, action: string): boolean {
        const clips = this.atlas?.clips;
        if (!clips) return false;
        return Boolean(clips[`${unitId}/${dir}/${action}`] ?? clips[`${unitId}/${action}`] ?? clips[`${unitId}/dir_e/${action}`]);
    }

    private lookupClip(unitId: string, dir: string, action: string): SoldierClip | undefined {
        const clips = this.atlas?.clips;
        if (!clips) return undefined;
        return (
            clips[`${unitId}/${dir}/${action}`] ??
            clips[`${unitId}/${action}`] ??
            clips[`${unitId}/dir_e/${action}`] ??
            clips[`${unitId}/dir_e/stand_idle`] ??
            clips[`${unitId}/dir_e/horse_idle`] ??
            clips[`${unitId}/stand_idle`] ??
            clips[`${unitId}/horse_idle`]
        );
    }

    private getAnimState(u: Soldier, initialAction: string, nowTick: number, initialFacingRad: number, wx: number, wz: number): SoldierAnimState {
        let st = this.states.get(u);
        if (!st) {
            const hash = Math.imul(u.id ^ 0x45d9f3b, 0x119de1f3) >>> 0;
            st = {
                baseAction: initialAction,
                enteredAt: nowTick,
                lastTick: nowTick,
                cyclePhase: (hash % 100) / 100,
                transAction: null,
                transStart: -999,
                transDur: 0,
                pendingAction: initialAction,
                pendingSince: nowTick,
                dirIdx: -1,
                flip: u.face < 0,
                stabIdx: u.id % 3,
                lastStabCycle: -1,
                initAim: u.aim,
                aimEverChanged: false,
                facingRad: initialFacingRad,
                lastWx: wx,
                lastWz: wz,
                wasAirborne: false,
                airStartAt: -999,
                landedAt: -999,
                lastRollSign: u.face < 0 ? -1 : 1,
            };
            this.states.set(u, st);
        }
        return st;
    }

    private resolveLiveTargetFacing(
        u: Soldier,
        c: Company,
        motion: string,
        units: Soldier[],
        companies: Company[],
        tick: number,
        isCav: boolean,
        st?: SoldierAnimState,
    ): { fdx: number; fdz: number; quickTurn: boolean } {
        if (st && Math.abs(u.aim - st.initAim) > 1e-3) {
            st.aimEverChanged = true;
        }
        const aimActive = Boolean(st?.aimEverChanged) && Number.isFinite(u.aim);

        // 1. Routing / Fleeing: face escape velocity vector
        if (motion === 'flee' || c.status === 'rout') {
            if (Math.hypot(u.vx, u.vy) > 2) return { fdx: u.vx, fdz: u.vy, quickTurn: true };
            return { fdx: u.faction ? 1 : -1, fdz: 0, quickTurn: true };
        }

        // 2. Melee combat: face engaged enemy directly
        if (u.foe >= 0) {
            const foe = units[u.foe];
            if (foe && foe.hp > 0) {
                const dx = foe.x - u.x;
                const dz = foe.y - u.y;
                if (dx * dx + dz * dz > 1) return { fdx: dx, fdz: dz, quickTurn: true };
            }
        }

        // 3. Ranged aiming/firing: cohesive facing (respects sim u.aim if updated, else target/company vector)
        const sinceFire = tick - u.firedAt;
        const firingOrAiming =
            (sinceFire >= 0 && sinceFire < 18) ||
            u.fireAt > tick ||
            motion === 'fire' ||
            motion === 'kneelFire' ||
            motion === 'aim' ||
            motion === 'kneelAim' ||
            motion === 'present';
        if (firingOrAiming) {
            if (aimActive) {
                return { fdx: Math.cos(u.aim), fdz: Math.sin(u.aim), quickTurn: true };
            }
            if (c.formation === 'square' && c.formUntil <= tick && !isCav) {
                const ox = u.x - c.x;
                const oz = u.y - c.y;
                if (ox * ox + oz * oz > 4) {
                    return Math.abs(ox) >= Math.abs(oz)
                        ? { fdx: Math.sign(ox), fdz: 0, quickTurn: true }
                        : { fdx: 0, fdz: Math.sign(oz), quickTurn: true };
                }
            }
            if (u.shotTarget >= 0) {
                const tc = companies[u.shotTarget];
                if (tc && tc.alive > 0 && tc.status !== 'gone') {
                    const cdx = tc.x - c.x;
                    const cdz = tc.y - c.y;
                    const cLen = Math.hypot(cdx, cdz);
                    const udx = tc.x - u.x;
                    const udz = tc.y - u.y;
                    const uLen = Math.hypot(udx, udz);
                    if (cLen > 1 && uLen > 1) {
                        // Blend company alignment (75%) + individual line-of-sight (25%) so N/S volleys don't flicker at flank edges
                        return {
                            fdx: (cdx / cLen) * 0.75 + (udx / uLen) * 0.25,
                            fdz: (cdz / cLen) * 0.75 + (udz / uLen) * 0.25,
                            quickTurn: true,
                        };
                    }
                }
            }
        }

        // 4. Moving forward/flank (not backing up): follow actual movement velocity
        if ((u.moving || Math.hypot(u.vx, u.vy) > 6) && motion !== 'retreat') {
            if (Math.hypot(u.vx, u.vy) > 4) return { fdx: u.vx, fdz: u.vy, quickTurn: false };
        }

        // 5. Square outward facing when holding/reloading
        if (c.formation === 'square' && c.formUntil <= tick && !isCav) {
            const ox = u.x - c.x;
            const oz = u.y - c.y;
            if (ox * ox + oz * oz > 4) {
                return Math.abs(ox) >= Math.abs(oz)
                    ? { fdx: Math.sign(ox), fdz: 0, quickTurn: false }
                    : { fdx: 0, fdz: Math.sign(oz), quickTurn: false };
            }
        }

        // 6. Default: active u.aim or company heading (c.hx, c.hy)
        if (aimActive) return { fdx: Math.cos(u.aim), fdz: Math.sin(u.aim), quickTurn: false };
        if (Math.hypot(c.hx, c.hy) > 0.05) return { fdx: c.hx, fdz: c.hy, quickTurn: false };
        return { fdx: u.face >= 0 ? 1 : -1, fdz: 0, quickTurn: false };
    }

    private resolveActionAndFrame(
        u: Soldier,
        c: Company,
        unitId: string,
        dir: string,
        isCav: boolean,
        tick: number,
        alpha: number,
        motion: string,
        targetFacingRad: number,
        quickTurn: boolean,
        wx: number,
        wz: number,
    ): { action: string; frame: number; st: SoldierAnimState } {
        const nowTick = tick + alpha;
        const hash = Math.imul(u.id ^ 0x45d9f3b, 0x119de1f3) >>> 0;
        const isKnocked = motion === 'knocked';
        const isDown = motion === 'down';
        const isGetup = motion === 'getup';
        const isKnockState = isKnocked || isDown || isGetup;
        const isRouting = !isKnockState && (motion === 'flee' || c.status === 'rout');

        // Determine desired logical clip + target cycle speed (cycles per tick)
        let want = isCav ? 'horse_idle' : 'stand_idle';
        let cycleRate = 0.032; // ~1 cycle per 31 ticks (~1s)
        let urgent = false;

        if (isKnocked) {
            urgent = true;
            if (this.hasExactClip(unitId, dir, 'knocked')) {
                want = 'knocked';
            } else if (isCav) {
                want = 'knocked_cav';
            } else {
                want = 'knocked_air';
            }
        } else if (isDown) {
            urgent = true;
            if (this.hasExactClip(unitId, dir, 'down')) {
                want = 'down';
            } else if (isCav) {
                want = 'down_cav';
            } else {
                want = 'down_prone';
            }
        } else if (isGetup) {
            urgent = true;
            if (this.hasExactClip(unitId, dir, 'getup')) {
                want = 'getup';
            } else if (isCav) {
                want = 'getup_cav';
            } else {
                want = 'getup_rise';
            }
        } else if (isRouting) {
            urgent = true;
            if (this.hasExactClip(unitId, dir, 'flee_run')) {
                want = 'flee_run';
                cycleRate = 0.064;
            } else if (isCav) {
                want = 'gallop_charge';
                cycleRate = 0.062;
            } else {
                // Graceful fallback until Session A packs flee_run: fast sprint without aiming/raising gun
                want = 'bayonet_raised_run';
                cycleRate = 0.060;
            }
        } else if (isCav) {
            if (motion === 'thrust' || motion === 'parry' || (c.engaged && u.pose === 'thrust')) {
                want = 'sabre_slash';
                urgent = true;
            } else if (motion === 'charge' || motion === 'run') {
                want = 'gallop_charge';
                cycleRate = 0.055;
            } else if (motion === 'march' || motion === 'retreat') {
                want = 'horse_trot';
                cycleRate = 0.040;
            } else {
                want = 'horse_idle';
                cycleRate = 0.025;
            }
        } else if (u.kind === 'bannerman') {
            if (motion === 'command' || c.engaged || (tick + u.id * 13) % 110 < 36) {
                want = 'banner_rally';
                cycleRate = 0.038;
            } else if (motion === 'charge' || motion === 'run') {
                want = 'bayonet_raised_run';
                cycleRate = 0.048;
            } else if (motion === 'march' || motion === 'retreat') {
                want = c.engaged ? 'march' : 'march_shoulder';
                cycleRate = 0.038;
            } else {
                want = 'stand_idle';
                cycleRate = 0.026;
            }
        } else {
            const sinceFire = nowTick - u.firedAt;
            if (sinceFire >= 0 && sinceFire < FIRE_RECOIL_TICKS) {
                want = 'aim_fire';
                urgent = true;
            } else if (motion === 'fire' || motion === 'kneelFire') {
                want = 'aim_fire';
                urgent = true;
            } else if (motion === 'aim' || motion === 'kneelAim' || motion === 'present' || motion === 'kneel') {
                want = 'aim_hold';
                urgent = true;
            } else if (motion === 'load' || motion === 'kneelLoad') {
                want = 'reload_ramrod';
                cycleRate = 0.013;
            } else if (motion === 'thrust' || motion === 'parry') {
                want = 'melee_stab';
                urgent = true;
            } else if (motion === 'charge') {
                want = u.id % 3 === 0 ? 'bayonet_raised_run' : 'bayonet_charge';
                cycleRate = 0.052;
            } else if (motion === 'run') {
                want = 'bayonet_raised_run';
                cycleRate = 0.048;
            } else if (motion === 'march' || motion === 'retreat') {
                const nearFight = c.engaged || (tick - u.firedAt >= 0 && tick - u.firedAt < 90) || motion === 'retreat';
                want = nearFight ? 'march' : 'march_shoulder';
                cycleRate = 0.038;
            } else {
                want = 'stand_idle';
                cycleRate = 0.026;
            }
        }

        const st = this.getAnimState(u, want, nowTick, targetFacingRad, wx, wz);
        const dt = Math.max(0, Math.min(4, nowTick - st.lastTick));
        st.lastTick = nowTick;
        st.lastWx = wx;
        st.lastWz = wz;
        if (dt > 0) {
            st.cyclePhase = (st.cyclePhase + dt * cycleRate) % 1;
            st.facingRad = dampAngle(st.facingRad, targetFacingRad, (urgent || quickTurn ? 0.55 : 0.28) * dt);
        }

        // Hysteresis against 1-2 tick oscillation on non-urgent locomotion swaps,
        // plus immediate recoil->reload handoff and reload protection against brief micro-shifts
        if (want !== st.pendingAction) {
            st.pendingAction = want;
            st.pendingSince = nowTick;
        }
        const sinceFireNow = nowTick - u.firedAt;
        const recoilToReload =
            st.baseAction === 'aim_fire' &&
            want === 'reload_ramrod' &&
            sinceFireNow >= FIRE_RECOIL_TICKS;
        const reloadingProtected =
            !isCav &&
            u.kind !== 'bannerman' &&
            st.baseAction === 'reload_ramrod' &&
            u.ammo > 0 &&
            u.loadedAt > nowTick;
        let canSwitch = false;
        if (want !== st.baseAction) {
            if (urgent || recoilToReload) {
                canSwitch = true;
            } else if (reloadingProtected) {
                // 装弹期间拦截极短暂站立/微移抽搐，仅持续 >= 5 tick 的真实行军才打断通条装弹
                if (want === 'stand_idle') {
                    canSwitch = false;
                } else if (want === 'march' || want === 'march_shoulder') {
                    canSwitch = nowTick - st.pendingSince >= 5.0;
                } else {
                    canSwitch = nowTick - st.pendingSince >= 2.0 && nowTick - st.enteredAt >= 3.0;
                }
            } else {
                canSwitch = nowTick - st.pendingSince >= 2.0 && nowTick - st.enteredAt >= 3.0;
            }
        }
        if (canSwitch) {
            const prev = st.baseAction;
            st.baseAction = want;
            st.enteredAt = nowTick;

            if (isRouting || isKnockState) {
                st.transAction = null;
            } else if (!isCav && u.kind !== 'bannerman') {
                // Queue skeletal transition clip when crossing distinct silhouette postures
                const fromReady = prev === 'stand_idle' || prev === 'march' || prev === 'march_shoulder';
                const fromAim = prev === 'aim_hold' || prev === 'aim_fire' || prev === 'reload_ramrod';
                const toAim = want === 'aim_hold' || (want === 'aim_fire' && prev !== 'aim_hold');
                const toReady = want === 'stand_idle' || want === 'march' || want === 'march_shoulder';
                if ((fromReady || prev === 'reload_ramrod') && toAim && this.lookupClip(unitId, dir, 'trans_present')) {
                    st.transAction = 'trans_present';
                    st.transStart = nowTick;
                    st.transDur = prev === 'reload_ramrod' ? 5.0 : 6.0;
                } else if (fromAim && toReady && this.lookupClip(unitId, dir, 'trans_lower')) {
                    st.transAction = 'trans_lower';
                    st.transStart = nowTick;
                    st.transDur = 6.0;
                } else if ((prev === 'bayonet_charge' || prev === 'bayonet_raised_run' || prev === 'march') &&
                    want === 'melee_stab' && this.lookupClip(unitId, dir, 'trans_charge_to_thrust')) {
                    st.transAction = 'trans_charge_to_thrust';
                    st.transStart = nowTick;
                    st.transDur = 4.5;
                } else {
                    st.transAction = null;
                }
            } else if (isCav) {
                if (prev === 'horse_idle' && want === 'horse_trot' && this.lookupClip(unitId, dir, 'trans_idle_to_trot')) {
                    st.transAction = 'trans_idle_to_trot';
                    st.transStart = nowTick;
                    st.transDur = 5.5;
                } else if (prev === 'horse_trot' && want === 'gallop_charge' && this.lookupClip(unitId, dir, 'trans_trot_to_gallop')) {
                    st.transAction = 'trans_trot_to_gallop';
                    st.transStart = nowTick;
                    st.transDur = 5.5;
                } else if ((prev === 'gallop_charge' || prev === 'horse_trot') && want === 'sabre_slash' &&
                    this.lookupClip(unitId, dir, 'trans_gallop_to_slash')) {
                    st.transAction = 'trans_gallop_to_slash';
                    st.transStart = nowTick;
                    st.transDur = 4.5;
                } else {
                    st.transAction = null;
                }
            }
        }

        // Play active skeletal transition bridge clip (yields immediately to gunfire, knockback, or rout!)
        if (st.transAction && !isRouting && !isKnockState && !(want === 'aim_fire' && sinceFireNow >= 0 && sinceFireNow < FIRE_RECOIL_TICKS)) {
            const tAge = nowTick - st.transStart;
            if (tAge >= 0 && tAge < st.transDur) {
                const tc = this.lookupClip(unitId, dir, st.transAction);
                if (tc) {
                    const f = Math.min(tc.frames - 1, Math.floor((tAge / st.transDur) * tc.frames));
                    return { action: st.transAction, frame: f, st };
                }
            } else {
                st.transAction = null;
            }
        }

        const act = st.baseAction;
        if (act === 'knocked_air') {
            // Mid-air splayed limbs frame from die_back / die_spin_fwd, paired with real center-pivot rollZ somersault!
            const airClipName = (u.id & 1) === 0 ? 'die_back' : 'die_spin_fwd';
            const clip = this.lookupClip(unitId, dir, airClipName);
            const nf = clip?.frames ?? 10;
            const ku = u as KnockSoldier;
            const elapsed = Math.max(0, nowTick - (ku.knockStartedAt ?? (st.airStartAt >= 0 ? st.airStartAt : st.enteredAt)));
            const flail = Math.floor(elapsed * 0.35);
            const frame = airClipName === 'die_back'
                ? Math.min(nf - 1, 4 + (flail % 2))
                : Math.min(nf - 1, 3 + (flail % 3));
            return { action: airClipName, frame, st };
        }
        if (act === 'knocked_cav') {
            const clip = this.lookupClip(unitId, dir, 'horse_fall_die');
            const nf = clip?.frames ?? 10;
            const elapsed = Math.max(0, nowTick - (st.airStartAt >= 0 ? st.airStartAt : st.enteredAt));
            const frame = Math.min(nf - 1, 2 + (Math.floor(elapsed * 0.3) % 3));
            return { action: 'horse_fall_die', frame, st };
        }
        if (act === 'down_prone') {
            // Sprawled flat on ground using die_kneel_fwd / die_back final resting frames
            const downClipName = this.hasExactClip(unitId, dir, 'die_kneel_fwd') ? 'die_kneel_fwd' : 'die_back';
            const clip = this.lookupClip(unitId, dir, downClipName);
            const nf = clip?.frames ?? 10;
            const frame = Math.max(0, nf - 1);
            return { action: downClipName, frame, st };
        }
        if (act === 'down_cav') {
            const clip = this.lookupClip(unitId, dir, 'horse_fall_die');
            const nf = clip?.frames ?? 10;
            return { action: 'horse_fall_die', frame: Math.max(0, nf - 1), st };
        }
        if (act === 'getup_rise') {
            // Play die_kneel_fwd in REVERSE (prone -> hands on dirt -> one-knee kneel -> upright!)
            const riseClipName = this.hasExactClip(unitId, dir, 'die_kneel_fwd') ? 'die_kneel_fwd' : 'die_back';
            const clip = this.lookupClip(unitId, dir, riseClipName);
            const nf = clip?.frames ?? 10;
            const rem = u.downUntil !== undefined ? Math.max(0, u.downUntil - nowTick) : 0;
            const prog = Math.max(0, Math.min(1, (12 - rem) / 12));
            const startF = Math.min(nf - 1, 8);
            const frame = Math.max(0, Math.round(startF * (1 - prog)));
            return { action: riseClipName, frame, st };
        }
        if (act === 'getup_cav') {
            const clip = this.lookupClip(unitId, dir, 'horse_fall_die');
            const nf = clip?.frames ?? 10;
            const rem = u.downUntil !== undefined ? Math.max(0, u.downUntil - nowTick) : 0;
            const prog = Math.max(0, Math.min(1, (12 - rem) / 12));
            const startF = Math.min(nf - 1, 8);
            return { action: 'horse_fall_die', frame: Math.max(0, Math.round(startF * (1 - prog))), st };
        }
        if (act === 'knocked' || act === 'down' || act === 'getup') {
            const clip = this.lookupClip(unitId, dir, act);
            const nf = clip?.frames ?? 4;
            if (act === 'getup') {
                const rem = u.downUntil !== undefined ? Math.max(0, u.downUntil - nowTick) : 0;
                const prog = Math.max(0, Math.min(1, (12 - rem) / 12));
                return { action: act, frame: Math.min(nf - 1, Math.floor(prog * nf)), st };
            }
            const age = Math.max(0, nowTick - st.enteredAt);
            const frame = act === 'knocked' ? Math.floor(age * 0.45) % nf : Math.floor(age * 0.14) % nf;
            return { action: act, frame, st };
        }
        if (isCav && act === 'sabre_slash') {
            const clip = this.lookupClip(unitId, dir, 'sabre_slash');
            const nf = clip?.frames ?? 10;
            const swingTicks = 20;
            const swingAge = Math.max(0, nowTick - st.enteredAt) + (hash % 5);
            return { action: 'sabre_slash', frame: Math.floor(((swingAge % swingTicks) / swingTicks) * nf), st };
        }
        if (act === 'aim_fire') {
            const sinceFire = nowTick - u.firedAt;
            const clip = this.lookupClip(unitId, dir, 'aim_fire');
            const nf = clip?.frames ?? 14;
            if (sinceFire >= 0 && sinceFire < FIRE_RECOIL_TICKS) {
                return { action: 'aim_fire', frame: Math.min(nf - 1, 2 + Math.floor((sinceFire / FIRE_RECOIL_TICKS) * (nf - 2))), st };
            }
            return { action: 'aim_fire', frame: nf - 1, st };
        }
        if (act === 'aim_hold') {
            // Subtle breathing sway across first 3 braced aim frames
            return { action: 'aim_fire', frame: Math.floor((nowTick * 0.14 + (hash % 3)) % 3), st };
        }
        if (act === 'reload_ramrod') {
            const clip = this.lookupClip(unitId, dir, 'reload_ramrod');
            const nf = clip?.frames ?? 14;
            // 历史三段式流畅装弹：放枪倒药(0..2) -> 通条捣实火药循环(3..nf-3) -> 引火预备举枪(nf-2..nf-1)
            const rem = u.loadedAt - nowTick;
            if (u.loadedAt > nowTick && rem <= 16 && nf >= 6) {
                return { action: 'reload_ramrod', frame: rem <= 8 ? nf - 1 : nf - 2, st };
            }
            const age = Math.max(0, nowTick - st.enteredAt);
            if (nf >= 8) {
                if (age < 16) {
                    return { action: 'reload_ramrod', frame: Math.min(2, Math.floor((age / 16) * 3)), st };
                }
                const loopSpan = Math.max(1, nf - 5); // frames 3 .. nf-3
                const tempo = RELOAD_FRAME_RATE * (0.92 + (hash % 7) * 0.025);
                return { action: 'reload_ramrod', frame: 3 + (Math.floor((age - 16) * tempo) % loopSpan), st };
            }
            return { action: 'reload_ramrod', frame: Math.floor((age * RELOAD_FRAME_RATE) % nf), st };
        }
        if (act === 'melee_stab') {
            const stabs = ['bayonet_thrust', 'bayonet_high_stab', 'bayonet_low_stab'];
            const swingTicks = 17;
            const swingAge = Math.max(0, nowTick - st.enteredAt);
            const cycle = Math.floor(swingAge / swingTicks);
            if (cycle !== st.lastStabCycle) {
                st.lastStabCycle = cycle;
                st.stabIdx = (u.id + cycle) % 3;
            }
            const chosen = stabs[st.stabIdx];
            const clip = this.lookupClip(unitId, dir, chosen);
            const nf = clip?.frames ?? 10;
            const uSwing = (swingAge % swingTicks) / swingTicks;
            return { action: chosen, frame: Math.min(nf - 1, Math.floor(uSwing * nf)), st };
        }

        // Periodic gait/idle: normalized cyclePhase guarantees zero stride pop between speeds!
        const clip = this.lookupClip(unitId, dir, act);
        const nf = clip?.frames ?? 12;
        return { action: act, frame: Math.floor(st.cyclePhase * nf) % nf, st };
    }

    draw(
        units: Soldier[],
        companies: Company[],
        tick: number,
        alpha: number,
        cameraYaw: number,
        opacity: number,
        extraFlashes?: readonly { x: number; y: number; z: number; power: number }[],
        rampartSlots?: readonly RampartSlot[],
    ) {
        if (
            !this.loaded ||
            !this.mesh ||
            !this.aoMesh ||
            !this.corpseMesh ||
            !this.corpseAoMesh ||
            !this.bundle ||
            !this.atlas ||
            !this.uvAttr ||
            !this.flipTintAttr ||
            !this.bloodAttr ||
            !this.corpseUvAttr ||
            !this.corpseFlipTintAttr ||
            !this.corpseBloodAttr
        ) {
            return;
        }
        if ((this.lastUnitsRef && this.lastUnitsRef !== units) || tick < this.lastTick) {
            this.reset();
        }
        this.lastUnitsRef = units;
        this.lastTick = tick;

        const visible = opacity > 0.005;
        this.mesh.visible = this.aoMesh.visible = this.corpseMesh.visible = this.corpseAoMesh.visible = visible;
        if (!visible) return;

        this.bundle.uniforms.uOpacity.value = opacity;
        (this.aoMesh.material as T.MeshBasicMaterial).opacity = opacity;
        (this.corpseAoMesh.material as T.MeshBasicMaterial).opacity = opacity * 0.52;

        const view = getCameraView();
        const cullEnabled = (units.length > 1600 || this.corpseList.length > 900) && view.distance < 480;
        const cullRadius = Math.max(120, view.distance * 0.94 * Math.hypot(view.aspect, 1.2) + 28);
        const cullRadiusSq = cullRadius * cullRadius;

        const cosCam = Math.cos(cameraYaw);
        const sinCam = Math.sin(cameraYaw);
        const rightX = cosCam;
        const rightZ = -sinCam;
        const camDownX = sinCam;
        const camDownZ = cosCam;
        const sinTilt = Math.sin(BILLBOARD_TILT_X);
        const cosTilt = Math.cos(BILLBOARD_TILT_X);
        const upX = sinCam * sinTilt;
        const upY = cosTilt;
        const upZ = cosCam * sinTilt;
        const aw = this.atlas.width;
        const ah = this.atlas.height;
        const nowTick = tick + alpha;
        const o = this.o;
        let n = 0;

        for (let idx = 0, len = units.length; idx < len; idx++) {
            const u = units[idx];
            const c = companies[u.company];
            if (!c) continue;
            if (c.scaleTier === 'monster' || c.scaleTier === 'titan' || c.variant === 'silver_guard') continue;

            const resolved = this.resolveUnitId(u, c);
            if (!resolved) continue;

            // Dead soldiers / cavalry: let freshly blasted flying corpses tumble through the air first,
            // then lock into the dedicated persistent corpse buffer once they land (u.air <= 0.02)!
            const isAirborne = (u.air ?? 0) > 0.02 || (u.airVz ?? 0) > 0.01;
            const isAirborneCorpse = u.hp <= 0 && !u.escaped && u.diedAt >= 0 && !this.corpses.has(u.id) && isAirborne;
            if (u.hp <= 0 && !isAirborneCorpse) {
                if (u.escaped || u.diedAt < 0) continue;
                if (!this.corpses.has(u.id)) {
                    const entryX = u.px + (u.x - u.px) * alpha;
                    if (entryX < 0 || entryX > WIDTH) continue;
                    const existingState = this.states.get(u);
                    const landedFromAir = Boolean(existingState?.wasAirborne);
                    const freshState = existingState && nowTick - existingState.lastTick <= 1.5 ? existingState : undefined;
                    const wx = landedFromAir ? toX(entryX) : freshState ? freshState.lastWx : toX(entryX);
                    const wz = landedFromAir ? toZ(u.py + (u.y - u.py) * alpha) : freshState ? freshState.lastWz : toZ(u.py + (u.y - u.py) * alpha);
                    if (existingState) existingState.wasAirborne = false;
                    let fdx: number;
                    let fdz: number;
                    if (existingState) {
                        fdx = Math.cos(existingState.facingRad);
                        fdz = Math.sin(existingState.facingRad);
                    } else {
                        const tf = this.resolveLiveTargetFacing(u, c, 'stand', units, companies, tick, resolved.isCav);
                        fdx = tf.fdx;
                        fdz = tf.fdz;
                    }
                    const fLen = Math.hypot(fdx, fdz);
                    if (fLen < 1e-3 || !Number.isFinite(fLen)) {
                        fdx = u.face >= 0 ? 1 : -1;
                        fdz = 0;
                    } else {
                        fdx /= fLen;
                        fdz /= fLen;
                    }
                    const hash = Math.imul(u.id ^ 0x45d9f3b, 0x119de1f3) >>> 0;
                    // Natural organic tumble scatter (±28 deg) so fallen regiments don't lie in rigid parallel rows
                    const scatterAng = (((hash >>> 8) % 100) / 100 - 0.5) * 0.98;
                    const csA = Math.cos(scatterAng);
                    const snA = Math.sin(scatterAng);
                    const rxFdx = fdx * csA - fdz * snA;
                    const rxFdz = fdx * snA + fdz * csA;
                    fdx = rxFdx;
                    fdz = rxFdz;
                    const action = resolved.isCav
                        ? 'horse_fall_die'
                        : (['die_back', 'die_kneel_fwd', 'die_spin_fwd'] as const)[(u.id + (hash & 3)) % 3];
                    const officerBoost = u.general ? 1.18 : u.officer ? 1.07 : 1.0;
                    const sc = (resolved.isCav ? CAV_WORLD_PER_PX : INF_WORLD_PER_PX) * officerBoost;
                    const baseFallDur = deathFallDurationTicks(action, resolved.isCav, hash);
                    // Flying corpses already tumbled through the air: settle smoothly from near-flat instead of popping upright
                    const fallDur = landedFromAir ? Math.max(4, Math.round((nowTick - u.diedAt) + 5)) : baseFallDur;
                    const diedAt = landedFromAir ? Math.min(u.diedAt, nowTick - fallDur * 0.78) : u.diedAt;
                    const corpse: PersistentCorpse = {
                        id: u.id,
                        unitId: resolved.unitId,
                        action,
                        diedAt,
                        fallDur,
                        wx,
                        wy: terrainHeight(wx, wz),
                        wz,
                        fdx,
                        fdz,
                        isCav: resolved.isCav,
                        officerBoost,
                        sc,
                        tint: resolved.tint,
                        dirIdx: existingState?.dirIdx ?? -1,
                        flip: existingState?.flip ?? u.face < 0,
                        seed: (hash % 1000) / 1000,
                        initialAir: landedFromAir ? 0 : Math.max(0, u.air ?? 0),
                        settled: false,
                    };
                    this.corpses.set(u.id, corpse);
                    this.corpseList.push(corpse);
                }
                continue;
            }

            if (n >= LIVE_CAP) continue;

            const entryX = u.px + (u.x - u.px) * alpha;
            if (entryX < 0 || entryX > WIDTH) continue;

            const offset =
                u.officer &&
                !isAirborne &&
                (u.downUntil === undefined || u.downUntil <= tick) &&
                !c.engaged &&
                c.status !== 'rout' &&
                (c.formation === 'line' || c.formation === 'column');
            const oxOff = offset ? c.hx * 6 + c.hy * 13 : 0;
            const oyOff = offset ? c.hy * 6 - c.hx * 13 : 0;
            const wx = toX(oxOff + entryX);
            const wz = toZ(oyOff + u.py + (u.y - u.py) * alpha);

            if (cullEnabled) {
                const vx = wx - view.x;
                const vz = wz - view.z;
                if (vx * vx + vz * vz > cullRadiusSq) continue;
            }

            const motion = desiredMotion(u, c, tick);
            const existingState = this.states.get(u);
            const targetFacing = this.resolveLiveTargetFacing(u, c, motion, units, companies, tick, resolved.isCav, existingState);
            const targetRad = Math.atan2(targetFacing.fdz, targetFacing.fdx);
            const previewDt = existingState ? Math.max(0, Math.min(4, nowTick - existingState.lastTick)) : 0;
            const smoothedRad = existingState && previewDt > 0
                ? dampAngle(existingState.facingRad, targetRad, (targetFacing.quickTurn ? 0.55 : 0.28) * previewDt)
                : existingState
                  ? existingState.facingRad
                  : targetRad;
            const fdx = Math.cos(smoothedRad);
            const fdz = Math.sin(smoothedRad);

            const relRight = fdx * rightX + fdz * rightZ;
            const relDown = fdx * camDownX + fdz * camDownZ;
            const dirOrder = resolved.isCav ? CAV_DIRS_ORDER : INF_DIRS_ORDER;
            const sector = pickSectorAngle(
                relRight,
                relDown,
                dirOrder,
                existingState?.dirIdx ?? -1,
                existingState?.flip ?? u.face < 0,
                resolved.isCav ? 0.068 : 0.115,
            );

            const { action, frame, st } = this.resolveActionAndFrame(
                u,
                c,
                resolved.unitId,
                sector.dir,
                resolved.isCav,
                tick,
                alpha,
                motion,
                targetRad,
                targetFacing.quickTurn,
                wx,
                wz,
            );
            st.dirIdx = sector.dirIdx;
            st.flip = sector.flip;

            const clip = this.lookupClip(resolved.unitId, sector.dir, action);
            if (!clip) continue;

            const fIdx = ((frame % clip.frames) + clip.frames) % clip.frames;
            const rect = clip.rects[fIdx];
            const [px, py, w, h, ox, oy] = rect;
            const page = rect[6] ?? 0;
            const [ax, ay] = clip.anchor;
            const flipX = sector.flip;

            const officerBoost = u.general ? 1.18 : u.officer ? 1.07 : 1.0;
            const sc = (resolved.isCav ? CAV_WORLD_PER_PX : INF_WORLD_PER_PX) * officerBoost;
            const groundY = terrainHeight(wx, wz);

            // Track airborne launch & exact touchdown moment for smooth spin and landing squash-bounce
            if (isAirborne) {
                if (!st.wasAirborne) {
                    st.wasAirborne = true;
                    st.airStartAt = nowTick;
                }
            } else if (st.wasAirborne) {
                st.wasAirborne = false;
                st.landedAt = nowTick;
            }

            // Realistic parabolic launch lift (noticeably airborne trajectory, safely below close-up lens)
            const airLift = Math.min(3.8, Math.max(0, u.air ?? 0) * 1.15);
            let wy = groundY + 0.02 + airLift;

            let rollZ = 0;
            let scaleXMul = 1.0;
            let scaleYMul = 1.0;
            let bounceHopY = 0;
            let pivotCenter = false;
            let groundClamp = false;

            if (isAirborne || motion === 'knocked') {
                // Mid-air ragdoll somersault around visual torso center + subtle flight velocity stretch
                const ku = u as KnockSoldier;
                const defaultSpin = (u.knockVx ?? 0) >= 0 ? 0.34 : -0.34;
                const knockSpin = (ku.knockSpin ?? defaultSpin) * (resolved.isCav ? 0.55 : 1.0);
                const startedAt = ku.knockStartedAt ?? (st.airStartAt >= 0 ? st.airStartAt : tick - 4);
                const elapsed = Math.max(0, nowTick - startedAt);
                rollZ = elapsed * knockSpin;
                st.lastRollSign = Math.sign(knockSpin) || (flipX ? 1 : -1);
                scaleXMul = 1.06;
                scaleYMul = 0.94;
                pivotCenter = true;
            } else if (motion === 'down') {
                // Grounded sprawl with brief 5-tick touchdown squash-bounce
                const landRef = st.landedAt >= 0 ? st.landedAt : st.enteredAt;
                const landAge = nowTick - landRef;
                if (landAge >= 0 && landAge < 5) {
                    const bT = landAge / 5;
                    const squash = Math.sin(bT * Math.PI);
                    scaleXMul = 1 + 0.16 * squash;
                    scaleYMul = 1 - 0.22 * squash;
                    bounceHopY = 0.16 * squash * (1 - bT * 0.4);
                }
                const clipIsFlat = w > h * 1.45;
                if (clipIsFlat) {
                    rollZ = landAge >= 0 && landAge < 5 ? st.lastRollSign * 0.14 * (1 - landAge / 5) : 0;
                    pivotCenter = Math.abs(rollZ) > 0.005;
                    groundClamp = true;
                } else {
                    rollZ = st.lastRollSign * 1.45;
                    pivotCenter = true;
                    wy = groundY + 0.06;
                }
            } else if (motion === 'getup') {
                // Last 12 ticks of downUntil: roll onto one knee and push smoothly back up into ranks
                const rem = u.downUntil !== undefined ? Math.max(0, u.downUntil - nowTick) : 0;
                const prog = Math.max(0, Math.min(1, (12 - rem) / 12));
                const easeUp = prog * prog * (3 - 2 * prog);
                const usesReverseFall = action === 'die_kneel_fwd' || action === 'die_back' || action === 'horse_fall_die' || action === 'getup';
                if (usesReverseFall) {
                    rollZ = st.lastRollSign * 0.22 * (1 - easeUp);
                    scaleXMul = 1.06 - 0.06 * easeUp;
                    scaleYMul = 0.88 + 0.12 * easeUp;
                    pivotCenter = Math.abs(rollZ) > 0.005;
                    groundClamp = prog < 0.35;
                } else {
                    rollZ = st.lastRollSign * 1.35 * (1 - easeUp);
                    scaleYMul = 0.68 + 0.32 * easeUp;
                    pivotCenter = true;
                }
            }

            const dxPx = ox + w * 0.5 - ax;
            const dyBottomPx = ay - (oy + h);
            const signedDx = (flipX ? -dxPx : dxPx) * sc;
            const scaleW = w * sc * scaleXMul;
            const scaleH = h * sc * scaleYMul;

            let posX = wx + rightX * signedDx;
            let posY = wy + dyBottomPx * sc + bounceHopY;
            let posZ = wz + rightZ * signedDx;
            if (groundClamp) {
                posY = Math.max(groundY + 0.04 + bounceHopY, posY);
            }
            if (pivotCenter && Math.abs(rollZ) > 1e-4) {
                // Rotate cleanly around visual center (0, 0.5 * scaleH, 0) instead of boots!
                const halfH = scaleH * 0.5;
                const sR = Math.sin(rollZ);
                const oneMinusC = 1 - Math.cos(rollZ);
                posX += (sR * rightX + oneMinusC * upX) * halfH;
                posY += oneMinusC * upY * halfH;
                posZ += (sR * rightZ + oneMinusC * upZ) * halfH;
            }

            o.position.set(posX, posY, posZ);
            o.rotation.order = 'YXZ';
            o.rotation.set(BILLBOARD_TILT_X, cameraYaw, rollZ);
            o.scale.set(scaleW, scaleH, 1);
            o.updateMatrix();
            this.mesh.setMatrixAt(n, o.matrix);

            const u0 = (px + 0.5) / aw;
            const uw = Math.max(0.5, w - 1) / aw;
            const v0 = this.isArrayAtlas ? (py + h - 0.5) / ah : 1 - (py + h - 0.5) / ah;
            const vh = (this.isArrayAtlas ? -1 : 1) * (Math.max(0.5, h - 1) / ah);
            this.uvAttr.setXYZW(n, u0, v0, uw, vh);
            if (this.layerAttr) this.layerAttr.setX(n, page);

            // Brief warm highlight flash when hit
            const hitFlash = tick - (u.recoilUntil ?? -999) < 0 ? 0.22 : 0;
            this.flipTintAttr.setXYZW(
                n,
                flipX ? 1 : 0,
                resolved.tint[0] + hitFlash,
                resolved.tint[1] + hitFlash * 0.65,
                resolved.tint[2] + hitFlash * 0.5,
            );
            if (isAirborneCorpse) {
                const seed = ((Math.imul(u.id ^ 0x45d9f3b, 0x119de1f3) >>> 0) % 1000) / 1000;
                this.bloodAttr.setXY(n, 0.45, seed);
            } else {
                this.bloodAttr.setXY(n, 0, 0);
            }

            // Altitude-responsive ground AO shadow anchored directly beneath (wx, wz)
            const aoW = resolved.isCav ? 4.3 : 2.25;
            const aoD = resolved.isCav ? 2.35 : 1.42;
            const shadowFactor = airLift > 0.01 ? 1 / (1 + airLift * 0.42) : motion === 'down' ? 1.16 : 1.0;
            o.position.set(wx, groundY + 0.08, wz);
            o.rotation.set(0, 0, 0);
            o.scale.set(aoW * officerBoost * shadowFactor, 1, aoD * officerBoost * shadowFactor);
            o.updateMatrix();
            this.aoMesh.setMatrixAt(n, o.matrix);
            n++;
        }

        // Render live 2.5D Rampart Garrison (infantry firing over stone battlements & fort gunners tending 24-pdr cannons!)
        if (rampartSlots && rampartSlots.length > 0) {
            for (let i = 0; i < rampartSlots.length && n < LIVE_CAP; i++) {
                const slot = rampartSlots[i];
                const isCoalition = slot.faction === 'coalition';
                const uid = slot.role === 'gunner'
                    ? (isCoalition ? 'uk_guard_grenadier' : 'fr_guard_grenadier')
                    : (isCoalition ? 'uk_line' : 'fr_line');
                const cycle = (Math.floor(nowTick) + i * 29) % 160;
                const action = slot.role === 'gunner'
                    ? (cycle < 48 ? 'reload_ramrod' : cycle < 70 ? 'stand_idle' : 'aim_fire')
                    : (cycle < 22 ? 'aim_fire' : cycle < 64 ? 'reload_ramrod' : 'stand_idle');

                const fdx = Math.sin(slot.yaw);
                const fdz = Math.cos(slot.yaw);
                const relRight = fdx * rightX + fdz * rightZ;
                const relDown = fdx * camDownX + fdz * camDownZ;
                const sector = pickSectorAngle(relRight, relDown, INF_DIRS_ORDER, -1, relRight < 0, 0);
                const clip = this.lookupClip(uid, sector.dir, action);
                if (!clip) continue;

                const frame = action === 'aim_fire'
                    ? Math.min(clip.frames - 1, Math.floor((cycle % 22) * (clip.frames / 22)))
                    : Math.floor((nowTick * (action === 'reload_ramrod' ? RELOAD_FRAME_RATE : 0.30) + i * 5) % clip.frames);
                const rect = clip.rects[frame];
                const [px, py, w, h, ox, oy] = rect;
                const page = rect[6] ?? 0;
                const [ax, ay] = clip.anchor;
                const flipX = sector.flip;

                const sc = INF_WORLD_PER_PX;
                const dxPx = ox + w * 0.5 - ax;
                const dyBottomPx = ay - (oy + h);
                const signedDx = (flipX ? -dxPx : dxPx) * sc;

                o.position.set(slot.x + rightX * signedDx, slot.y + dyBottomPx * sc + 0.02, slot.z + rightZ * signedDx);
                o.rotation.order = 'YXZ';
                o.rotation.set(BILLBOARD_TILT_X, cameraYaw, 0);
                o.scale.set(w * sc, h * sc, 1);
                o.updateMatrix();
                this.mesh.setMatrixAt(n, o.matrix);

                const u0 = (px + 0.5) / aw;
                const uw = Math.max(0.5, w - 1) / aw;
                const v0 = this.isArrayAtlas ? (py + h - 0.5) / ah : 1 - (py + h - 0.5) / ah;
                const vh = (this.isArrayAtlas ? -1 : 1) * (Math.max(0.5, h - 1) / ah);
                this.uvAttr.setXYZW(n, u0, v0, uw, vh);
                if (this.layerAttr) this.layerAttr.setX(n, page);
                this.flipTintAttr.setXYZW(n, flipX ? 1 : 0, 1, 1, 1);
                this.bloodAttr.setXY(n, 0, 0);

                o.position.set(slot.x, slot.y + 0.05, slot.z);
                o.rotation.set(0, 0, 0);
                o.scale.set(2.1, 1, 1.35);
                o.updateMatrix();
                this.aoMesh.setMatrixAt(n, o.matrix);
                n++;
            }
        }

        // Render persistent 2.5D battlefield corpses (slow cinematic collapse -> permanently locked final pose + blood soak)
        let cn = 0;
        for (let i = 0, len = this.corpseList.length; i < len; i++) {
            const corpse = this.corpseList[i];
            const age = Math.max(0, nowTick - corpse.diedAt);
            const tFall = Math.min(1, age / corpse.fallDur);
            if (!corpse.settled && tFall >= 1) {
                corpse.settled = true;
                this._settledCorpseCount++;
            }
            if (cn >= CORPSE_CAP) continue;

            if (cullEnabled) {
                const vx = corpse.wx - view.x;
                const vz = corpse.wz - view.z;
                if (vx * vx + vz * vz > cullRadiusSq) continue;
            }

            const relRight = corpse.fdx * rightX + corpse.fdz * rightZ;
            const relDown = corpse.fdx * camDownX + corpse.fdz * camDownZ;
            const dirOrder = corpse.isCav ? CAV_DIRS_ORDER : INF_DIRS_ORDER;
            const sector = pickSectorAngle(
                relRight,
                relDown,
                dirOrder,
                corpse.dirIdx,
                corpse.flip,
                corpse.isCav ? 0.068 : 0.115,
            );
            corpse.dirIdx = sector.dirIdx;
            corpse.flip = sector.flip;

            const clip = this.lookupClip(corpse.unitId, sector.dir, corpse.action);
            if (!clip) continue;

            const maxF = clip.frames - 1;
            const ease = deathEaseProgress(tFall);
            const frame = tFall >= 1 ? maxF : Math.min(maxF, Math.floor(ease * (maxF + 0.45)));
            const rect = clip.rects[frame];
            const [px, py, w, h, ox, oy] = rect;
            const page = rect[6] ?? 0;
            const [ax, ay] = clip.anchor;
            const flipX = sector.flip;

            const firstRect = clip.rects[0];
            const lastRect = clip.rects[maxF];
            const legacyStandingHorse =
                corpse.isCav &&
                lastRect[3] >= 80 &&
                firstRect[3] === lastRect[3] &&
                firstRect[2] === lastRect[2];

            const sc = corpse.sc;
            const dxPx = ox + w * 0.5 - ax;
            const dyBottomPx = ay - (oy + h);
            const signedDx = (flipX ? -dxPx : dxPx) * sc;
            const airDecayed =
                corpse.initialAir > 0 ? Math.min(2.6, corpse.initialAir * 0.68) * Math.max(0, 1 - age / 14) : 0;
            const zStagger = (corpse.id % 19) * 0.0020;

            const standingBottomY = corpse.wy + 0.02 + dyBottomPx * sc + airDecayed;
            const settledBottomY = legacyStandingHorse
                ? corpse.wy + 0.078 + zStagger
                : Math.max(corpse.wy + 0.078, corpse.wy + 0.080 + dyBottomPx * sc) + zStagger;
            const yPos = standingBottomY + (settledBottomY - standingBottomY) * ease;
            const rollZ = legacyStandingHorse ? (flipX ? 1 : -1) * ease * 1.44 : 0;

            o.position.set(corpse.wx + rightX * signedDx, yPos, corpse.wz + rightZ * signedDx);
            o.rotation.order = 'YXZ';
            o.rotation.set(BILLBOARD_TILT_X, cameraYaw, rollZ);
            o.scale.set(w * sc, h * sc, 1);
            o.updateMatrix();
            this.corpseMesh.setMatrixAt(cn, o.matrix);

            const u0 = (px + 0.5) / aw;
            const uw = Math.max(0.5, w - 1) / aw;
            const v0 = this.isArrayAtlas ? (py + h - 0.5) / ah : 1 - (py + h - 0.5) / ah;
            const vh = (this.isArrayAtlas ? -1 : 1) * (Math.max(0.5, h - 1) / ah);
            this.corpseUvAttr.setXYZW(cn, u0, v0, uw, vh);
            if (this.corpseLayerAttr) this.corpseLayerAttr.setX(cn, page);

            // Progressive crimson blood soaking on dead soldier uniform + shader bloodstains
            const bloodDelay = Math.max(0, age - 8);
            const bloodProg = Math.min(1, 0.18 * Math.min(1, age / 10) + 0.82 * Math.min(1, bloodDelay / 135));
            this.corpseFlipTintAttr.setXYZW(
                cn,
                flipX ? 1 : 0,
                corpse.tint[0] * (1.0 + 0.06 * bloodProg),
                corpse.tint[1] * (1.0 - 0.22 * bloodProg),
                corpse.tint[2] * (1.0 - 0.24 * bloodProg),
            );
            this.corpseBloodAttr.setXY(cn, bloodProg, corpse.seed);

            const aoW = corpse.isCav ? 4.0 : 2.35;
            const aoD = corpse.isCav ? 2.15 : 1.50;
            o.position.set(corpse.wx, corpse.wy + 0.075, corpse.wz);
            o.rotation.set(0, 0, 0);
            o.scale.set(aoW * corpse.officerBoost, 1, aoD * corpse.officerBoost);
            o.updateMatrix();
            this.corpseAoMesh.setMatrixAt(cn, o.matrix);
            cn++;
        }

        this.mesh.count = n;
        this.aoMesh.count = n;
        if (n > 0) {
            this.mesh.instanceMatrix.needsUpdate = true;
            this.aoMesh.instanceMatrix.needsUpdate = true;
            this.uvAttr.needsUpdate = true;
            this.flipTintAttr.needsUpdate = true;
            this.bloodAttr.needsUpdate = true;
            if (this.layerAttr) this.layerAttr.needsUpdate = true;
        }

        this.corpseMesh.count = cn;
        this.corpseAoMesh.count = cn;
        if (cn > 0) {
            this.corpseMesh.instanceMatrix.needsUpdate = true;
            this.corpseAoMesh.instanceMatrix.needsUpdate = true;
            this.corpseUvAttr.needsUpdate = true;
            this.corpseFlipTintAttr.needsUpdate = true;
            this.corpseBloodAttr.needsUpdate = true;
            if (this.corpseLayerAttr) this.corpseLayerAttr.needsUpdate = true;
        }

        syncDeadcellsLighting(this.bundle, cameraYaw, this.scene, extraFlashes);
    }
}
