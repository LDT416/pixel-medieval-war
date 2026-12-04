import * as T from 'three';
import type { SimWorld } from '../../sim/world';
import type { Company, Soldier } from '../../sim/arenaTypes';
import { terrainHeight, toX, toZ, SCALE } from './terrain3d';
import {
    artilleryGroundPose,
    ARTILLERY_WRECK_TICKS,
    MAX_UPGRADED_CANNONS,
    type ArtilleryFlash,
} from './artillery3dUpgraded';
import {
    createDeadcellsMaterial,
    createInstancedBillboardGeometry,
    MAX_DC_FLASHES,
    syncDeadcellsLighting,
    type DeadcellsMaterialBundle,
} from './deadcellsShader';

interface ArtilleryClip {
    unitId: string;
    direction: string;
    action: string;
    frames: number;
    fps: number;
    cell: [number, number];
    anchor: [number, number];
    muzzle?: [number, number] | null;
    /** [px, py, w, h, ox, oy] */
    rects: [number, number, number, number, number, number][];
    grips?: [number, number][];
}

interface CrewSlot {
    dx: number;
    dy: number;
    zOrder: number;
    flipX: boolean;
}

interface ArtilleryAtlasManifest {
    version: number;
    width: number;
    height: number;
    metersPerPixel: number;
    cameraPitchDeg: number;
    batteryLayouts: Record<string, Record<string, Record<string, CrewSlot>>>;
    clips: Record<string, ArtilleryClip>;
}

const CAP = MAX_UPGRADED_CANNONS * 4;
const WORLD_PER_PX = 0.032;
const BILLBOARD_TILT_X = -0.14; // Gentle 8-deg lean toward camera to prevent foreshortening at RTS pitch

interface ArtillerySpriteOptions {
    crewOnly?: boolean;
    extraFlashes?: readonly ArtilleryFlash[];
    offsets?: ReadonlyMap<number, number>;
    muzzles?: ReadonlyMap<number, T.Vector3>;
}

const CREW_ROLES = [
    { id: 'crew_rammer', forward: 1.55, right: 1.05, target: 1.25, marchFwd: 1.06, marchRight: 1.43 },
    { id: 'crew_igniter', forward: -1.05, right: -1.05, target: -0.60, marchFwd: 1.06, marchRight: -1.43 },
    { id: 'crew_loader', forward: -2.35, right: 0.80, target: 0, marchFwd: -1.47, marchRight: 1.43 },
    { id: 'crew_officer', forward: -2.45, right: -1.35, target: 0, marchFwd: -1.47, marchRight: -1.43 },
] as const;

const CREW_DIRS_ORDER = ['dir_n', 'dir_ne', 'dir_e', 'dir_se', 'dir_s'] as const;

interface CrewAnimState {
    action: string;
    enteredAt: number;
    lastTick: number;
    dirIdx: number;
    flip: boolean;
}

function pickSectorWithHysteresis(
    relRight: number,
    relDown: number,
    dirs: readonly string[],
    prevIdx: number,
    prevFlip: boolean,
    hysteresisRad: number,
    invertFlip = false,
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
    const flip = Math.abs(relRight) < 0.085 ? prevFlip : invertFlip ? relRight > 0 : relRight < 0;
    return { dirIdx, dir: dirs[dirIdx], flip };
}

/** Keep the original clips for marching. In deployed frames separate the protruding
 * sponge from the hands so its depth and foreshortening can follow the actual bore. */
function prepareRammerFrames(atlas: ArtilleryAtlasManifest, diffuse: T.Texture<CanvasImageSource>, normals: T.Texture<CanvasImageSource>) {
    const sideDirs = new Set(['dir_e', 'dir_se', 'dir_ne']);
    const clips = Object.values(atlas.clips).filter(c => c.unitId === 'crew_rammer' && sideDirs.has(c.direction) && c.action !== 'march');
    const extra = clips.reduce((n, c) => n + Math.max(...c.rects.map(r => r[3])) + 2, 0);
    const makeSheet = (texture: T.Texture<CanvasImageSource>) => {
        const canvas = document.createElement('canvas');
        canvas.width = atlas.width;
        canvas.height = atlas.height + extra;
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(texture.image, 0, 0);
        texture.image = canvas;
        texture.needsUpdate = true;
        return ctx;
    };
    const color = makeSheet(diffuse), normal = makeSheet(normals);
    let row = atlas.height + 1;
    for (const clip of clips) {
        const body: ArtilleryClip = { ...clip, rects: [], grips: [] };
        let column = 1;
        for (const [x, y, w, h, ox, oy] of clip.rects) {
            const frame = color.getImageData(x, y, w, h);
            const bytes = frame.data;
            const opaque = (i: number, j: number) => bytes[(j * w + i) * 4 + 3] >= 115;
            const pigment = (i: number, j: number) => {
                const p = (j * w + i) * 4;
                return (bytes[p] << 16) | (bytes[p + 1] << 8) | bytes[p + 2];
            };
            // Fit the baked shaft from its two exposed ends. Only trim its silhouette;
            // the long vertical runs of the coat, hands and boots remain on the card.
            const endY = (i: number) => {
                let sum = 0, count = 0;
                for (let j = 0; j < h; j++) if (opaque(i, j)) { sum += j; count++; }
                return sum / Math.max(1, count);
            };
            const y0 = endY(3), slope = (endY(w - 3) - y0) / (w - 6);
            const toolColors = new Set<number>();
            for (let i = 0; i < Math.min(23, clip.anchor[0] - ox - 20); i++) {
                for (let j = 0; j < h; j++) if (opaque(i, j)) toolColors.add(pigment(i, j));
            }
            let handX = 0, handSamples = 0;
            for (let i = 0; i < w; i++) {
                const lineY = y0 + slope * (i - 3);
                const radius = Math.ceil((i < 12 ? 8 : 4) * Math.hypot(1, slope));
                const low = Math.max(0, Math.floor(lineY - radius));
                const high = Math.min(h - 1, Math.ceil(lineY + radius));
                let top = low, bottom = high;
                while (top > 0 && opaque(i, top - 1)) top--;
                while (bottom < h - 1 && opaque(i, bottom + 1)) bottom++;
                const onActor = i + ox > clip.anchor[0] - 25 && i + ox < clip.anchor[0] + 19;
                for (let j = low; j <= high; j++) {
                    const p = (j * w + i) * 4;
                    if (!opaque(i, j)) continue;
                    if (onActor && !toolColors.has(pigment(i, j))) {
                        if (Math.abs(j - lineY) < 3 && bytes[p] > 84 && bytes[p] > bytes[p + 1] * 1.18) {
                            handX += i;
                            handSamples++;
                        }
                        continue;
                    }
                    if (!onActor || (low - top < 2 && bottom - high < 2)) bytes[p + 3] = 0;
                }
            }
            const gripX = handSamples ? handX / handSamples : clip.anchor[0] - ox - 3;
            body.grips!.push([gripX + ox - clip.anchor[0], h - y0 - (gripX - 3) * slope]);
            color.putImageData(frame, column, row);
            normal.drawImage(normals.image, x, y, w, h, column, row, w, h);
            body.rects.push([column, row, w, h, ox, oy]);
            column += w + 2;
        }
        atlas.clips['deployed_rammer/' + clip.direction + '/' + clip.action] = body;
        row += Math.max(...clip.rects.map(r => r[3])) + 2;
    }
    atlas.height += extra;
}

function createArtilleryShadowTex(): T.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const gr = g.createRadialGradient(32, 32, 3, 32, 32, 30);
    gr.addColorStop(0, 'rgba(12,11,10,0.48)');
    gr.addColorStop(0.65, 'rgba(16,15,13,0.22)');
    gr.addColorStop(1, 'rgba(16,15,13,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    const t = new T.CanvasTexture(c);
    t.needsUpdate = true;
    return t;
}

function pickDirection(relDx: number, relDz: number): { dir: 'dir_e' | 'dir_se' | 'dir_ne' | 'dir_s'; flipX: boolean } {
    const flipX = relDx < -0.08;
    const ax = Math.abs(relDx);
    if (ax < 0.28 && relDz > 0.5) {
        return { dir: 'dir_s', flipX: false };
    }
    if (relDz > 0.38) {
        return { dir: 'dir_se', flipX };
    }
    if (relDz < -0.38) {
        return { dir: 'dir_ne', flipX };
    }
    return { dir: 'dir_e', flipX };
}

/** Four ground-anchored normal-mapped crew sprites, with an optional legacy all-sprite battery. */
export class DeadcellsArtillery25d {
    private mesh?: T.InstancedMesh;
    private aoMesh?: T.InstancedMesh;
    private uvAttr?: T.InstancedBufferAttribute;
    private flipTintAttr?: T.InstancedBufferAttribute;
    private bundle?: DeadcellsMaterialBundle;
    private atlas?: ArtilleryAtlasManifest;
    private o = new T.Object3D();
    private readonly flashCamera = new T.Vector2(1, 0);
    private readonly shafts: T.InstancedMesh;
    private readonly sponges: T.InstancedMesh;
    private readonly grip = new T.Vector3();
    private readonly axis = new T.Vector3();
    private readonly up = new T.Vector3(0, 1, 0);
    private readonly crewStates = new WeakMap<Soldier, CrewAnimState[]>();
    private loaded = false;
    readonly ready: Promise<void>;

    get isLoaded(): boolean {
        return this.loaded;
    }

    constructor(private scene: T.Scene) {
        const prop = (r: number, color: number) => {
            const mesh = new T.InstancedMesh(new T.CylinderGeometry(r, r, 1, 8),
                new T.MeshStandardMaterial({ color, roughness: 0.9, flatShading: true }), MAX_UPGRADED_CANNONS);
            mesh.count = 0;
            mesh.frustumCulled = false;
            mesh.castShadow = mesh.receiveShadow = true;
            mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
            scene.add(mesh);
            return mesh;
        };
        this.shafts = prop(0.032, 0x806549);
        this.sponges = prop(0.078, 0x605b53);
        this.ready = this.load();
    }

    private async load() {
        try {
            const resp = await fetch('./art/deadcells_25d/artillery_atlas.json');
            if (!resp.ok) return;
            const atlas = (await resp.json()) as ArtilleryAtlasManifest;
            const loader = new T.TextureLoader();
            const [diffTex, normTex] = await Promise.all([
                loader.loadAsync('./art/deadcells_25d/artillery_diff.png'),
                loader.loadAsync('./art/deadcells_25d/artillery_norm.png'),
            ]);
            prepareRammerFrames(atlas, diffTex, normTex);
            const bundle = createDeadcellsMaterial(diffTex, normTex);
            // Sample the flash vector in the same basis as the sprite normals as the camera orbits.
            bundle.material.uniforms.uArtilleryFlashCamera = { value: this.flashCamera };
            bundle.material.fragmentShader = bundle.material.fragmentShader
                .replace('uniform int uFlashCount;', 'uniform vec2 uArtilleryFlashCamera;\nuniform int uFlashCount;')
                .replace(
                    'vec3(delta.x, delta.y + 0.65, max(1.2, abs(delta.z) * 0.6 + 1.5))',
                    `vec3(dot(delta.xz, vec2(uArtilleryFlashCamera.x, -uArtilleryFlashCamera.y)),
                          delta.y,
                          dot(delta.xz, uArtilleryFlashCamera.yx)) + vec3(0.0, 0.0, 0.0001)`,
                );
            const { geom, uvAttr, flipTintAttr } = createInstancedBillboardGeometry(CAP);
            const mesh = new T.InstancedMesh(geom, bundle.material, CAP);
            mesh.customDepthMaterial = bundle.depthMaterial;
            mesh.castShadow = true;
            mesh.receiveShadow = false;
            mesh.frustumCulled = false;
            mesh.count = 0;
            this.scene.add(mesh);

            const aoGeom = new T.PlaneGeometry(1, 1);
            aoGeom.rotateX(-Math.PI / 2);
            const aoMesh = new T.InstancedMesh(
                aoGeom,
                new T.MeshBasicMaterial({
                    map: createArtilleryShadowTex(),
                    transparent: true,
                    depthWrite: false,
                    polygonOffset: true,
                    polygonOffsetFactor: -2,
                }),
                CAP,
            );
            aoMesh.frustumCulled = false;
            aoMesh.renderOrder = 2;
            aoMesh.count = 0;
            this.scene.add(aoMesh);
            this.aoMesh = aoMesh;

            this.atlas = atlas;
            this.bundle = bundle;
            this.uvAttr = uvAttr;
            this.flipTintAttr = flipTintAttr;
            this.mesh = mesh;
            this.loaded = true;
        } catch (err) {
            console.warn('[DeadcellsArtillery25d] Failed to load 2.5D artillery atlas, falling back to 3D:', err);
        }
    }

    private getClip(unitId: string, dir: string, action: string): ArtilleryClip | undefined {
        const clips = this.atlas?.clips;
        if (!clips) return undefined;
        return (
            clips[`${unitId}/${dir}/${action}`] ??
            clips[`${unitId}/dir_e/${action}`] ??
            clips[`${unitId}/dir_se/${action}`] ??
            clips[`${unitId}/dir_e/idle_aim`] ??
            clips[`${unitId}/dir_e/idle`]
        );
    }

    private pushSprite(
        idx: number,
        clip: ArtilleryClip,
        frameIdx: number,
        wx: number,
        wy: number,
        wz: number,
        cameraYaw: number,
        flipX: boolean,
        scaleMult: number,
        tintR: number,
        tintG: number,
        tintB: number,
        groundAnchored = false,
        leanX = 0,
        leanZ = 0,
        widthFactor = 1,
    ): number {
        if (!this.atlas || !this.mesh || !this.uvAttr || !this.flipTintAttr || idx >= CAP) return idx;
        const f = ((frameIdx % clip.frames) + clip.frames) % clip.frames;
        const [px, py, w, h, ox, oy] = clip.rects[f];
        const [ax, ay] = clip.anchor;
        const sc = WORLD_PER_PX * scaleMult;

        const dxPx = ox + w * 0.5 - ax;
        const dyBottomPx = groundAnchored ? 0 : ay - (oy + h);
        const signedDx = (flipX ? -dxPx : dxPx) * sc * widthFactor;
        const rightX = Math.cos(cameraYaw);
        const rightZ = -Math.sin(cameraYaw);

        const o = this.o;
        o.position.set(wx + rightX * signedDx, wy + dyBottomPx * sc, wz + rightZ * signedDx);
        o.rotation.order = 'YXZ';
        const flankStation = leanX !== 0 || leanZ !== 0;
        o.rotation.set(flankStation ? 0 : BILLBOARD_TILT_X, cameraYaw, 0);
        o.scale.set(w * sc * widthFactor, h * sc, 1);
        o.updateMatrix();
        // At the two wheel stations the card stands on its feet and leans out
        // from the axle. A camera-relative lean would tip the torso into the rim.
        o.matrix.elements[4] += leanX * h * sc;
        o.matrix.elements[6] += leanZ * h * sc;
        this.mesh.setMatrixAt(idx, o.matrix);

        const aw = this.atlas.width;
        const ah = this.atlas.height;
        const u = (px + 0.5) / aw;
        const uw = Math.max(0.5, w - 1) / aw;
        const v = 1 - (py + h - 0.5) / ah;
        const vh = Math.max(0.5, h - 1) / ah;
        this.uvAttr.setXYZW(idx, u, v, uw, vh);
        this.flipTintAttr.setXYZW(idx, flipX ? 1 : 0, tintR, tintG, tintB);
        if (this.aoMesh) {
            const footW = groundAnchored ? 1.08 : Math.max(1.4, w * sc * 0.78);
            o.position.set(
                groundAnchored ? wx : wx + rightX * signedDx,
                groundAnchored ? terrainHeight(wx, wz) + 0.05 : wy + 0.05,
                groundAnchored ? wz : wz + rightZ * signedDx,
            );
            o.rotation.set(0, 0, 0);
            o.scale.set(footW, 1, footW * 0.56);
            o.updateMatrix();
            this.aoMesh.setMatrixAt(idx, o.matrix);
        }
        return idx + 1;
    }

    reset() {
        this.shafts.count = this.sponges.count = 0;
        if (this.mesh) this.mesh.count = 0;
        if (this.aoMesh) this.aoMesh.count = 0;
    }

    private putRammer(bore: T.Vector3, spriteIndex: number, clip: ArtilleryClip, frame: number, flip: boolean, reach: number) {
        const f = T.MathUtils.euclideanModulo(frame, clip.frames);
        const [gx, gy] = clip.grips![f];
        const [, , w, h, ox] = clip.rects[f];
        const across = (clip.anchor[0] + gx - ox) / w - 0.5;
        this.mesh!.getMatrixAt(spriteIndex, this.o.matrix);
        this.grip.set(flip ? -across : across, gy / h, 0).applyMatrix4(this.o.matrix);
        this.axis.subVectors(bore, this.grip);
        const length = this.axis.length();
        this.axis.divideScalar(Math.max(length, 0.001));
        const tip = Math.max(0.24, length - 0.09 - (1 - reach) * 0.24);
        const set = (mesh: T.InstancedMesh, from: number, to: number) => {
            this.o.position.copy(this.grip).addScaledVector(this.axis, (from + to) / 2);
            this.o.quaternion.setFromUnitVectors(this.up, this.axis);
            this.o.scale.set(1, to - from, 1);
            this.o.updateMatrix();
            mesh.setMatrixAt(mesh.count++, this.o.matrix);
        };
        set(this.shafts, -0.43, tip - 0.11);
        set(this.sponges, tip - 0.16, tip);
    }

    private getCrewStates(u: Soldier): CrewAnimState[] {
        let arr = this.crewStates.get(u);
        if (!arr) {
            arr = CREW_ROLES.map((_, idx) => ({
                action: 'idle',
                enteredAt: -999,
                lastTick: -999,
                dirIdx: -1,
                flip: idx === 0,
            }));
            this.crewStates.set(u, arr);
        }
        return arr;
    }

    private pushGroundCrew(
        n: number, u: Soldier, comp: Company, pose: ReturnType<typeof artilleryGroundPose>,
        tick: number, alpha: number, cameraYaw: number, tint: readonly [number, number, number], bore?: T.Vector3,
    ): number {
        const { dx, dz, fireAge } = pose;
        // The crew's boots stay planted while the carriage recoils past them.
        const x = pose.x + dx * pose.recoil, z = pose.z + dz * pose.recoil;
        const marching = comp.limbered;
        const marchStep = Math.hypot(u.x - u.px, u.y - u.py);
        const marchDistance = (u.stride - (1 - alpha) * marchStep) * SCALE;
        const firing = !marching && fireAge >= 0 && fireAge < 18;
        const anticipating = !marching && fireAge >= 62 && u.cooldown > 0 && u.cooldown < 13 &&
            tick >= Math.max(comp.deployUntil, u.reaimUntil) && u.ammo > 0 && u.crew > 0;
        const off = u.id * 0.67;
        const states = this.getCrewStates(u);

        for (let i = 0; i < CREW_ROLES.length; i++) {
            const role = CREW_ROLES[i];
            const st = states[i];
            let forward: number = marching ? role.marchFwd : role.forward;
            if (!marching && i === 1) forward -= pose.recoil;
            let right: number = marching ? role.marchRight : role.right;
            let desiredAction = 'idle';
            let targetFrame = Math.floor(tick * 0.18 + off + i);
            let lift = 0;
            if (marching) {
                desiredAction = i === 2 && marchStep > 0.02 ? 'carry_load' : 'march';
                if (marchStep <= 0.02) desiredAction = 'idle';
                const phase = marchDistance * 6.4 + off + i * Math.PI / 2;
                targetFrame = desiredAction === 'idle'
                    ? Math.floor(tick * 0.18 + off + i)
                    : Math.floor(phase * (desiredAction === 'march' ? 0.95 : 1.27));
                if (marchStep > 0.02) {
                    forward += 0.09 * Math.sin(phase);
                    lift = 0.055 * Math.abs(Math.sin(phase));
                }
            } else if (i === 0 && fireAge >= 14 && fireAge < 62) {
                desiredAction = 'ram_sponge';
                targetFrame = Math.floor((fireAge - 14) * 16 / 48);
            } else if (i === 1 && (firing || anticipating)) {
                desiredAction = 'aim_ignite';
                targetFrame = firing
                    ? 7 + Math.floor(fireAge * 7 / 18)
                    : Math.min(6, Math.floor((13 - u.cooldown) * 7 / 13));
                const brace = firing ? 1 - fireAge / 18 : Math.sqrt((13 - u.cooldown) / 13);
                const stepBack = 0.56 * brace + (firing ? 0.15 * Math.sin(Math.PI * fireAge / 18) : 0);
                forward -= stepBack;
                right -= stepBack * 0.62;
            } else if (i === 2 && fireAge >= 14 && fireAge < 70) {
                desiredAction = 'carry_load';
                targetFrame = Math.floor((fireAge - 14) * 12 / 56);
            } else if (i === 3 && (firing || anticipating || (tick + u.id * 17) % 140 < 40)) {
                desiredAction = 'observe_order';
                targetFrame = Math.floor(tick * 0.27 + off);
            }

            // Smooth crew transition hysteresis: hold rapid transient idle blips for at least 3 ticks
            if (desiredAction !== st.action) {
                const isUrgent = desiredAction === 'aim_ignite' || desiredAction === 'ram_sponge';
                if (isUrgent || tick - st.enteredAt >= 3 || st.enteredAt < 0) {
                    st.action = desiredAction;
                    st.enteredAt = tick;
                }
            }
            const action = st.action;
            const frame = action === desiredAction ? targetFrame : Math.floor((tick - st.enteredAt) * 0.25);

            // The gun's local right is (-dz, dx); choose best of 5 unique directions + mirror with angular hysteresis!
            const cx = x + dx * forward - dz * right;
            const cz = z + dz * forward + dx * right;
            const cy = terrainHeight(cx, cz) + 0.03 + lift;
            const along = marching || i === 3;
            const rammer = i === 0 && !marching ? bore : undefined;
            const lookX = along ? dx : (rammer?.x ?? x + dx * role.target) - cx;
            const lookZ = along ? dz : (rammer?.z ?? z + dz * role.target) - cz;
            const relX = lookX * this.flashCamera.x - lookZ * this.flashCamera.y;
            const relDown = lookX * this.flashCamera.y + lookZ * this.flashCamera.x;
            const picked = pickSectorWithHysteresis(
                relX, relDown, CREW_DIRS_ORDER, st.dirIdx, st.flip, 0.07, i === 0,
            );
            st.dirIdx = picked.dirIdx;
            st.flip = picked.flip;
            const dir = picked.dir;
            const flip = picked.flip;
            const useDeployed = Boolean(rammer && (dir === 'dir_e' || dir === 'dir_se' || dir === 'dir_ne') && action !== 'march');
            const clip = this.getClip(useDeployed ? 'deployed_rammer' : role.id, dir, action);
            if (clip) {
                const isSideView = dir === 'dir_e' || dir === 'dir_se' || dir === 'dir_ne';
                const lean = marching || i > 1 || !isSideView ? 0 : i === 0 ? 0.18 : -0.21;
                n = this.pushSprite(n, clip, frame, cx, cy, cz, cameraYaw, flip, 1, ...tint, true,
                    lean * (dx * 0.86 - dz), lean * (dz * 0.86 + dx), 1);
                if (useDeployed && rammer && clip.grips) {
                    this.putRammer(rammer, n - 1, clip, frame, flip,
                        action === 'ram_sponge' ? Math.sin(Math.PI * frame / (clip.frames - 1)) ** 2 : 0);
                }
            }
        }
        return n;
    }

    private syncLighting(cameraYaw: number, local: ArtilleryFlash[], extra?: readonly ArtilleryFlash[]) {
        if (!this.bundle) return;
        syncDeadcellsLighting(this.bundle, cameraYaw, this.scene, extra?.length ? [...extra, ...local] : local);
        if (!extra?.length) return;

        // Reserve the finite light slots for precise muzzle coordinates before copying the scene lights.
        const { uFlashCount, uFlashPos, uFlashColor, uFlashPower } = this.bundle.uniforms;
        const precise = extra.filter(flash => flash.power > 0.05).sort((a, b) => b.power - a.power).slice(0, MAX_DC_FLASHES);
        if (precise.length === 0) return;
        const positions = uFlashPos.value;
        const colors = uFlashColor.value;
        const powers = uFlashPower.value;
        let keep = 0;
        for (let i = 0; i < uFlashCount.value && keep < MAX_DC_FLASHES - precise.length; i++) {
            const p = positions[i];
            if (precise.some(f => (f.x - p.x) ** 2 + (f.y - p.y) ** 2 + (f.z - p.z) ** 2 < 0.85 ** 2)) continue;
            positions[keep].copy(p);
            colors[keep].copy(colors[i]);
            powers[keep++] = powers[i];
        }
        for (let i = keep - 1; i >= 0; i--) {
            positions[i + precise.length].copy(positions[i]);
            colors[i + precise.length].copy(colors[i]);
            powers[i + precise.length] = powers[i];
        }
        for (const [i, f] of precise.entries()) {
            positions[i].set(f.x, f.y, f.z);
            colors[i].setHex(0xffa43c);
            powers[i] = f.power;
        }
        uFlashCount.value = keep + precise.length;
    }

    update(w: SimWorld, alpha: number, cameraYaw: number, opacity = 1, options?: ArtillerySpriteOptions): void {
        if (!this.loaded || !this.mesh || !this.bundle || !this.atlas || !this.uvAttr || !this.flipTintAttr) return;

        this.mesh.visible = opacity > 0.01;
        this.shafts.count = this.sponges.count = 0;
        this.shafts.visible = this.sponges.visible = this.mesh.visible;
        if (this.aoMesh) this.aoMesh.visible = this.mesh.visible;
        if (!this.mesh.visible) return;
        this.bundle.uniforms.uOpacity.value = opacity;

        const nowTick = w.tick + alpha;
        const cosCam = Math.cos(cameraYaw);
        const sinCam = Math.sin(cameraYaw);
        this.flashCamera.set(cosCam, sinCam);
        const crewOnly = options?.crewOnly ?? true;
        // Camera ground right & forward-toward-screen-bottom vectors
        const rightX = cosCam;
        const rightZ = -sinCam;
        const fwdScreenDownX = sinCam;
        const fwdScreenDownZ = cosCam;

        const localFlashes: ArtilleryFlash[] = [];
        let n = 0;
        let cannonCount = 0;

        for (let i = 0; i < w.units.length && (crewOnly ? cannonCount < MAX_UPGRADED_CANNONS : n < CAP - 8); i++) {
            const u = w.units[i];
            if (u.kind !== 'field_cannon') continue;
            if (u.hp <= 0 && w.tick - u.diedAt > ARTILLERY_WRECK_TICKS) continue;
            const comp = w.companies[u.company];
            if (!comp) continue;

            const sx = u.px + (u.x - u.px) * alpha;
            const sy = u.py + (u.y - u.py) * alpha;
            const crewTint: [number, number, number] = u.faction !== 0 ? [1.24, 0.78, 0.74] : [1.0, 1.0, 1.0];
            if (crewOnly) {
                const pose = artilleryGroundPose(u, comp, w.tick, alpha, options?.offsets?.get(u.id));
                cannonCount++;
                if (u.hp > 0) n = this.pushGroundCrew(n, u, comp, pose, nowTick, alpha, cameraYaw, crewTint,
                    options?.muzzles?.get(u.id));
                continue;
            }
            const wx = toX(sx);
            const wz = toZ(sy);
            const wy = terrainHeight(wx, wz) + 0.04;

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

            // Project aiming direction into camera plane to select best 2.5D angle
            const relDx = dx * rightX + dz * rightZ;
            const relDz = dx * fwdScreenDownX + dz * fwdScreenDownZ;
            const { dir, flipX } = pickDirection(relDx, relDz);

            const isHowitzer = comp.variant === 'howitzer';
            const isHorse = comp.variant === 'horse_battery';
            const cannonId = isHowitzer ? 'fr_howitzer_6in' : 'fr_cannon_12pdr';
            const scaleMult = isHowitzer ? 1.04 : isHorse ? 0.94 : 1.0;

            // Faction tint: French stays authentic Prussian navy/olive; Coalition/British shifts subtly warm scarlet-slate
            const isCoalition = u.faction !== 0;
            const cannonTint: [number, number, number] =
                u.hp <= 0 ? [0.62, 0.58, 0.55] : isCoalition ? [1.02, 0.96, 0.92] : [1.0, 1.0, 1.0];

            const fireAge = nowTick - u.firedAt;
            let cannonAction = 'idle_aim';
            let cannonFrame = Math.floor((nowTick * 0.22 + u.id * 3) % 8);
            if (u.hp <= 0) {
                cannonAction = 'wrecked';
                cannonFrame = 0;
            } else if (comp.limbered) {
                cannonAction = 'limber_roll';
                const speed = Math.hypot(u.x - u.px, u.y - u.py);
                cannonFrame = speed > 0.02 ? Math.floor((nowTick * 0.55 + u.id) % 8) : 0;
            } else if (fireAge >= 0 && fireAge < 14) {
                cannonAction = 'fire_recoil';
                cannonFrame = Math.min(11, Math.floor((fireAge / 14) * 12));
                // Inject intense warm muzzle flash point light directly into Dead-Cells Normal shader!
                if (fireAge < 5.5) {
                    const pulse = Math.exp(-fireAge * 0.58) * 2.4;
                    localFlashes.push({
                        x: wx + dx * 2.1,
                        y: wy + 1.4,
                        z: wz + dz * 2.1,
                        power: pulse,
                    });
                }
            } else if (fireAge >= 14 && fireAge < 30) {
                cannonAction = 'recover_push';
                cannonFrame = Math.min(11, Math.floor(((fireAge - 14) / 16) * 12));
            }

            const cannonClip = this.getClip(cannonId, dir, cannonAction);
            if (cannonClip) {
                cannonCount++;
                n = this.pushSprite(n, cannonClip, cannonFrame, wx, wy, wz, cameraYaw, flipX, scaleMult, cannonTint[0], cannonTint[1], cannonTint[2]);
            }

            // Render live 4-man coordinated crew + rear limber caisson when cannon is operational
            if (u.hp > 0) {
                const layoutDir = dir === 'dir_se' || dir === 'dir_s' ? 'dir_se' : 'dir_e';
                const layout = this.atlas.batteryLayouts[cannonId]?.[layoutDir] ?? this.atlas.batteryLayouts.fr_cannon_12pdr?.dir_e;
                if (layout) {
                    const roles: { id: string; action: string; frame: number }[] = [
                        {
                            id: 'crew_rammer',
                            action: !comp.limbered && fireAge >= 15 && fireAge < 62 ? 'ram_sponge' : 'idle',
                            frame:
                                !comp.limbered && fireAge >= 15 && fireAge < 62
                                    ? Math.floor(((fireAge - 15) / 47) * 16) % 16
                                    : Math.floor((nowTick * 0.2 + u.id) % 8),
                        },
                        {
                            id: 'crew_igniter',
                            action: !comp.limbered && (fireAge < 18 || (fireAge > 72 && fireAge < 92)) ? 'aim_ignite' : 'idle',
                            frame:
                                !comp.limbered && fireAge >= 0 && fireAge < 18
                                    ? Math.min(13, 7 + Math.floor((fireAge / 18) * 7))
                                    : !comp.limbered && fireAge >= 72
                                      ? Math.min(6, Math.floor(((fireAge - 72) / 20) * 7))
                                      : Math.floor((nowTick * 0.18 + u.id * 2) % 8),
                        },
                        {
                            id: 'crew_loader',
                            action: !comp.limbered && fireAge >= 12 && fireAge < 70 ? 'carry_load' : 'idle',
                            frame:
                                !comp.limbered && fireAge >= 12 && fireAge < 70
                                    ? Math.floor((nowTick * 0.42 + u.id) % 12)
                                    : Math.floor((nowTick * 0.18 + u.id * 3) % 8),
                        },
                        {
                            id: 'crew_officer',
                            action: !comp.limbered && (fireAge < 14 || (w.tick + u.id * 17) % 140 < 40) ? 'observe_order' : 'idle',
                            frame: Math.floor((nowTick * 0.28 + u.id) % 12),
                        },
                    ];

                    // Place 4 gunners at calibrated pixel offsets projected onto ground plane
                    for (const role of roles) {
                        const slot = layout[role.id];
                        if (!slot) continue;
                        const sdx = (flipX ? -slot.dx : slot.dx) * WORLD_PER_PX * scaleMult * 0.82;
                        const sdz = slot.dy * WORLD_PER_PX * scaleMult * 1.18;
                        const cx = wx + rightX * sdx + fwdScreenDownX * sdz;
                        const cz = wz + rightZ * sdx + fwdScreenDownZ * sdz;
                        const cy = terrainHeight(cx, cz) + 0.03;
                        const crewClip = this.getClip(role.id, layoutDir, role.action);
                        if (crewClip) {
                            const cFlip = slot.flipX ? !flipX : flipX;
                            n = this.pushSprite(
                                n,
                                crewClip,
                                role.frame,
                                cx,
                                cy,
                                cz,
                                cameraYaw,
                                cFlip,
                                scaleMult,
                                crewTint[0],
                                crewTint[1],
                                crewTint[2],
                            );
                        }
                    }

                    // Render rear limber/caisson supply cart behind deployed batteries (every 1st gun or spaced)
                    const limSlot = layout.fr_limber_caisson;
                    if (limSlot && !comp.limbered && u.id % 2 === 0) {
                        const ldx = (flipX ? -limSlot.dx : limSlot.dx) * WORLD_PER_PX * scaleMult * 0.95;
                        const ldz = limSlot.dy * WORLD_PER_PX * scaleMult * 1.2;
                        const lx = wx + rightX * ldx + fwdScreenDownX * ldz;
                        const lz = wz + rightZ * ldx + fwdScreenDownZ * ldz;
                        const ly = terrainHeight(lx, lz) + 0.03;
                        const limClip = this.getClip('fr_limber_caisson', layoutDir, 'idle');
                        if (limClip) {
                            n = this.pushSprite(
                                n,
                                limClip,
                                0,
                                lx,
                                ly,
                                lz,
                                cameraYaw,
                                flipX,
                                scaleMult * 0.96,
                                cannonTint[0],
                                cannonTint[1],
                                cannonTint[2],
                            );
                        }
                    }
                }
            }
        }

        this.mesh.count = n;
        if (this.shafts.count) {
            this.shafts.instanceMatrix.needsUpdate = true;
            this.sponges.instanceMatrix.needsUpdate = true;
        }
        if (this.aoMesh) {
            this.aoMesh.count = n;
            if (n > 0) this.aoMesh.instanceMatrix.needsUpdate = true;
        }
        if (n > 0) {
            this.mesh.instanceMatrix.needsUpdate = true;
            this.uvAttr.needsUpdate = true;
            this.flipTintAttr.needsUpdate = true;
        }
        this.syncLighting(cameraYaw, localFlashes, options?.extraFlashes);
    }
}
