import * as T from 'three';
import type { SimWorld } from '../../sim/world';
import type { ArtilleryCrewman } from '../../sim/artillery';
import { terrainHeight, toX, toZ, SCALE } from './terrain3d';
import {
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

export interface ArtillerySpriteOptions {
    crewOnly?: boolean;
    extraFlashes?: readonly ArtilleryFlash[];
    offsets?: ReadonlyMap<number, number>;
    muzzles?: ReadonlyMap<number, T.Vector3>;
    muzzleDirs?: ReadonlyMap<number, T.Vector3>;
    vents?: ReadonlyMap<number, T.Vector3>;
    trails?: ReadonlyMap<number, T.Vector3>;
}

const CAP = MAX_UPGRADED_CANNONS * 6;
const WORLD_PER_PX = 0.032;
const BILLBOARD_TILT_X = -0.14;
const CREW_CORPSE_TICKS = 5400; // Dead artillerymen persist on the battlefield for 3 minutes
const CREW_DIRS_ORDER = ['dir_n', 'dir_ne', 'dir_e', 'dir_se', 'dir_s'] as const;

interface CrewDirMemory {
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

/**
 * Strip the baked 2D rammer shaft from deployed side-view crew_rammer clips (idle, ram_sponge, ram_home)
 * so our true 3D double-ended sponge/rammer staff aligns with the exact 3D cannon barrel bore at any orbit!
 */
function prepareRammerFrames(
    atlas: ArtilleryAtlasManifest,
    diffuse: T.Texture<CanvasImageSource>,
    normals: T.Texture<CanvasImageSource>,
) {
    const sideDirs = new Set(['dir_e', 'dir_se', 'dir_ne']);
    const clips = Object.values(atlas.clips).filter(
        c => c.unitId === 'crew_rammer' && sideDirs.has(c.direction) && c.action !== 'march',
    );
    if (clips.length === 0) return;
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
            const endY = (i: number) => {
                let sum = 0, count = 0;
                const ii = Math.max(0, Math.min(w - 1, i));
                for (let j = 0; j < h; j++) if (opaque(ii, j)) { sum += j; count++; }
                return sum / Math.max(1, count);
            };
            const y0 = endY(3), slope = (endY(w - 3) - y0) / Math.max(1, w - 6);
            const toolColors = new Set<number>();
            for (let i = 0; i < Math.min(23, Math.max(0, clip.anchor[0] - ox - 20)); i++) {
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

/**
 * Individual Artillery Crewman 2.5D Dead-Cells Renderer + True 3D Interactive Artillery Props:
 * - Renders each independent ArtilleryCrewman at their real sim (x, y) with individual deaths & persistent corpses!
 * - True 3D double-ended sponge/rammer staff (flips 180 deg from wet wool sponge to turned oak rammer head!)
 * - True 3D white flannel powder cartridge bag + 3D forged-iron cannonball / brass canister / fused howitzer shell
 *   carried from the caisson and physically shoved STRAIGHT INTO THE 3D CANNON MUZZLE BORE!
 * - True 3D glowing linstock touching the exact 3D breech vent & 3D wooden trail handspike!
 */
export class DeadcellsArtillery25d {
    private mesh?: T.InstancedMesh;
    private aoMesh?: T.InstancedMesh;
    private uvAttr?: T.InstancedBufferAttribute;
    private flipTintAttr?: T.InstancedBufferAttribute;
    private bundle?: DeadcellsMaterialBundle;
    private atlas?: ArtilleryAtlasManifest;
    private o = new T.Object3D();
    private readonly flashCamera = new T.Vector2(1, 0);

    // True 3D interactive artillery props (all GPU-instanced!)
    private readonly shafts: T.InstancedMesh;
    private readonly sponges: T.InstancedMesh;
    private readonly rammerHeads: T.InstancedMesh;
    private readonly powderBags: T.InstancedMesh;
    private readonly ironBalls: T.InstancedMesh;
    private readonly canisterTins: T.InstancedMesh;
    private readonly linstocks: T.InstancedMesh;
    private readonly embers: T.InstancedMesh;
    private readonly handspikes: T.InstancedMesh;
    private readonly propMeshes: T.InstancedMesh[];

    private readonly grip = new T.Vector3();
    private readonly axis = new T.Vector3();
    private readonly tmpA = new T.Vector3();
    private readonly tmpB = new T.Vector3();
    private readonly up = new T.Vector3(0, 1, 0);
    private readonly dirMem = new Map<number, CrewDirMemory>();
    private loaded = false;
    readonly ready: Promise<void>;

    get isLoaded(): boolean {
        return this.loaded;
    }

    constructor(private scene: T.Scene) {
        const makeMesh = (geom: T.BufferGeometry, mat: T.Material, cap: number, shadow = true) => {
            const m = new T.InstancedMesh(geom, mat, cap);
            m.count = 0;
            m.frustumCulled = false;
            m.castShadow = m.receiveShadow = shadow;
            m.instanceMatrix.setUsage(T.DynamicDrawUsage);
            scene.add(m);
            return m;
        };

        // 1. Double-ended sponge/rammer staff (ash wood shaft + cream wet wool sponge + turned brass-oak rammer head)
        this.shafts = makeMesh(
            new T.CylinderGeometry(0.032, 0.032, 1, 8),
            new T.MeshStandardMaterial({ color: 0x876846, roughness: 0.88, flatShading: true }),
            MAX_UPGRADED_CANNONS,
        );
        this.sponges = makeMesh(
            new T.CylinderGeometry(0.088, 0.084, 1, 10),
            new T.MeshStandardMaterial({ color: 0xddd4c2, roughness: 0.96, flatShading: true }),
            MAX_UPGRADED_CANNONS,
        );
        this.rammerHeads = makeMesh(
            new T.CylinderGeometry(0.072, 0.068, 1, 10),
            new T.MeshStandardMaterial({ color: 0xb08b4f, roughness: 0.65, metalness: 0.25, flatShading: true }),
            MAX_UPGRADED_CANNONS,
        );

        // 2. Visible 3D White Flannel Powder Cartridge Bag!
        this.powderBags = makeMesh(
            new T.CylinderGeometry(0.088, 0.105, 0.34, 10),
            new T.MeshStandardMaterial({ color: 0xf0e7d2, roughness: 0.94, flatShading: true }),
            MAX_UPGRADED_CANNONS,
        );

        // 3. Visible 3D Forged-Iron Cannonball (and Howitzer Shell) + Ribbed Brass Canister Tin!
        this.ironBalls = makeMesh(
            new T.IcosahedronGeometry(0.155, 1),
            new T.MeshStandardMaterial({ color: 0x262930, roughness: 0.42, metalness: 0.72, flatShading: true }),
            MAX_UPGRADED_CANNONS,
        );
        this.canisterTins = makeMesh(
            new T.CylinderGeometry(0.115, 0.115, 0.30, 10),
            new T.MeshStandardMaterial({ color: 0xc2a866, roughness: 0.48, metalness: 0.58, flatShading: true }),
            MAX_UPGRADED_CANNONS,
        );

        // 4. 3D Linstock + Glowing Portfire Ember!
        this.linstocks = makeMesh(
            new T.CylinderGeometry(0.024, 0.026, 1, 6),
            new T.MeshStandardMaterial({ color: 0x6f5133, roughness: 0.9, flatShading: true }),
            MAX_UPGRADED_CANNONS,
        );
        this.embers = makeMesh(
            new T.OctahedronGeometry(0.072, 0),
            new T.MeshStandardMaterial({
                color: 0xffd27a,
                emissive: 0xff7b1c,
                emissiveIntensity: 2.1,
                roughness: 1,
                toneMapped: false,
            }),
            MAX_UPGRADED_CANNONS,
            false,
        );

        // 5. 3D Wooden Trail Handspike (撬炮尾木杠)
        this.handspikes = makeMesh(
            new T.CylinderGeometry(0.036, 0.046, 1, 7),
            new T.MeshStandardMaterial({ color: 0x9b7850, roughness: 0.88, flatShading: true }),
            MAX_UPGRADED_CANNONS * 2,
        );

        this.propMeshes = [
            this.shafts,
            this.sponges,
            this.rammerHeads,
            this.powderBags,
            this.ironBalls,
            this.canisterTins,
            this.linstocks,
            this.embers,
            this.handspikes,
        ];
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
            console.warn('[DeadcellsArtillery25d] Failed to load 2.5D artillery atlas:', err);
        }
    }

    private getClip(unitId: string, dir: string, action: string): ArtilleryClip | undefined {
        const clips = this.atlas?.clips;
        if (!clips) return undefined;
        return (
            clips[`${unitId}/${dir}/${action}`] ??
            clips[`${unitId}/dir_e/${action}`] ??
            clips[`crew_gunner/${dir}/${action}`] ??
            clips[`crew_gunner/dir_e/${action}`] ??
            clips[`${unitId}/${dir}/idle`] ??
            clips[`crew_loader/${dir}/idle`] ??
            clips['crew_loader/dir_e/idle']
        );
    }

    private pushSegment(mesh: T.InstancedMesh, from: T.Vector3, to: T.Vector3, scaleXZ = 1) {
        if (mesh.count >= mesh.instanceMatrix.count) return;
        this.axis.subVectors(to, from);
        const len = this.axis.length();
        if (len < 0.005) return;
        this.axis.divideScalar(len);
        this.o.position.addVectors(from, to).multiplyScalar(0.5);
        this.o.quaternion.setFromUnitVectors(this.up, this.axis);
        this.o.scale.set(scaleXZ, len, scaleXZ);
        this.o.updateMatrix();
        mesh.setMatrixAt(mesh.count++, this.o.matrix);
    }

    private pushSphere(mesh: T.InstancedMesh, pos: T.Vector3, scale = 1) {
        if (mesh.count >= mesh.instanceMatrix.count) return;
        this.o.position.copy(pos);
        this.o.rotation.set(0, 0, 0);
        this.o.scale.setScalar(scale);
        this.o.updateMatrix();
        mesh.setMatrixAt(mesh.count++, this.o.matrix);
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
        isCorpse = false,
    ): number {
        if (!this.atlas || !this.mesh || !this.uvAttr || !this.flipTintAttr || idx >= CAP) return idx;
        const f = isCorpse
            ? Math.max(0, Math.min(clip.frames - 1, frameIdx))
            : ((frameIdx % clip.frames) + clip.frames) % clip.frames;
        const [px, py, w, h, ox, oy] = clip.rects[f];
        const [ax] = clip.anchor;
        const sc = WORLD_PER_PX * scaleMult;

        const dxPx = ox + w * 0.5 - ax;
        const signedDx = (flipX ? -dxPx : dxPx) * sc;
        const rightX = Math.cos(cameraYaw);
        const rightZ = -Math.sin(cameraYaw);

        const o = this.o;
        o.position.set(wx + rightX * signedDx, wy, wz + rightZ * signedDx);
        o.rotation.order = 'YXZ';
        o.rotation.set(isCorpse ? -0.22 : BILLBOARD_TILT_X, cameraYaw, 0);
        o.scale.set(w * sc, h * sc, 1);
        o.updateMatrix();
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
            const footW = isCorpse ? Math.max(1.35, w * sc * 0.65) : 1.08;
            o.position.set(wx, terrainHeight(wx, wz) + 0.05, wz);
            o.rotation.set(0, 0, 0);
            o.scale.set(footW, 1, isCorpse ? footW * 0.42 : footW * 0.56);
            o.updateMatrix();
            this.aoMesh.setMatrixAt(idx, o.matrix);
        }
        return idx + 1;
    }

    reset() {
        for (const m of this.propMeshes) m.count = 0;
        this.dirMem.clear();
        if (this.mesh) this.mesh.count = 0;
        if (this.aoMesh) this.aoMesh.count = 0;
    }

    /** Render true 3D double-ended sponge/rammer staff aligned with the 3D cannon bore or carried upright! */
    private renderRammerProp(
        m: ArtilleryCrewman,
        wx: number,
        wy: number,
        wz: number,
        bore?: T.Vector3,
        boreDir?: T.Vector3,
    ) {
        const cosA = Math.cos(m.aim), sinA = Math.sin(m.aim);
        const handX = wx + cosA * 0.34;
        const handY = wy + 1.46;
        const handZ = wz + sinA * 0.34;
        this.grip.set(handX, handY, handZ);

        const activeInBore = (m.action === 'sponge_bore' || m.action === 'ram_home') && bore && boreDir;
        if (activeInBore && bore && boreDir) {
            // Staff points straight DOWN the barrel bore (-boreDir enters inside the bronze muzzle!)
            const plunge = m.ramExtend * 0.96; // plunges ~0.85m DEEP inside the barrel!
            const headPos = this.tmpA.copy(bore).addScaledVector(boreDir, 0.14 - plunge);
            const buttPos = this.tmpB.copy(headPos).addScaledVector(boreDir, 2.38);
            const shaftEndA = this.grip.copy(headPos).addScaledVector(boreDir, 0.24);
            const shaftEndB = new T.Vector3().copy(buttPos).addScaledVector(boreDir, -0.20);
            this.pushSegment(this.shafts, shaftEndA, shaftEndB);

            if (m.ramFlipped < 0.5) {
                // Wet wool sponge enters bore; wooden rammer head at rear butt!
                this.pushSegment(this.sponges, headPos, shaftEndA);
                this.pushSegment(this.rammerHeads, shaftEndB, buttPos);
            } else {
                // Turned wooden rammer head enters bore; wet wool sponge at rear butt!
                this.pushSegment(this.rammerHeads, headPos, shaftEndA);
                this.pushSegment(this.sponges, shaftEndB, buttPos);
            }
            return;
        }

        // Smooth 180-degree staff flip during load_ball, or upright military hold at ready!
        const flipAngle = m.ramFlipped * Math.PI;
        const tilt = 0.22;
        const upAxis = this.tmpA.set(
            cosA * Math.sin(tilt + flipAngle),
            Math.cos(tilt + flipAngle),
            sinA * Math.sin(tilt + flipAngle),
        ).normalize();
        const topEnd = new T.Vector3().copy(this.grip).addScaledVector(upAxis, 1.32);
        const botEnd = new T.Vector3().copy(this.grip).addScaledVector(upAxis, -1.06);
        const topShaft = new T.Vector3().copy(this.grip).addScaledVector(upAxis, 1.08);
        const botShaft = new T.Vector3().copy(this.grip).addScaledVector(upAxis, -0.86);
        this.pushSegment(this.shafts, botShaft, topShaft);
        this.pushSegment(this.sponges, topShaft, topEnd);
        this.pushSegment(this.rammerHeads, botEnd, botShaft);
    }

    /**
     * Render visible 3D flannel powder cartridge bag + 3D forged-iron cannonball / canister tin / shell!
     * - While walking from caisson: held in loader's arms.
     * - During load_muzzle: FIRST shoves white flannel powder bag INTO the 3D barrel bore,
     *   THEN hoists & shoves the iron cannonball / canister / shell STRAIGHT INTO THE BORE!!
     */
    private renderAmmoProps(
        m: ArtilleryCrewman,
        wx: number,
        wy: number,
        wz: number,
        bore?: T.Vector3,
        boreDir?: T.Vector3,
    ) {
        if (m.carrying === 'none') return;
        const cosA = Math.cos(m.aim), sinA = Math.sin(m.aim);
        const rightX = -sinA, rightZ = cosA;
        const walkBob = m.action === 'carry_ammo' ? 0.04 * Math.abs(Math.sin(m.stride * 0.35)) : 0;
        const handPos = this.tmpA.set(wx + cosA * 0.40, wy + 1.32 + walkBob, wz + sinA * 0.40);

        const drawOrdnance = (pos: T.Vector3, axisDir: T.Vector3, scale: number) => {
            if (m.carrying === 'cartridge_canister') {
                const a = this.grip.copy(pos).addScaledVector(axisDir, -0.15 * scale);
                const b = this.tmpB.copy(pos).addScaledVector(axisDir, 0.15 * scale);
                this.pushSegment(this.canisterTins, a, b, scale);
            } else {
                const radScale = m.carrying === 'cartridge_shell' ? 1.18 * scale : 1.0 * scale;
                this.pushSphere(this.ironBalls, pos, radScale);
                if (m.carrying === 'cartridge_shell') {
                    // Glowing wooden shell fuse stub!
                    this.tmpB.copy(pos).add(new T.Vector3(0, 0.19 * radScale, 0));
                    this.pushSphere(this.embers, this.tmpB, 0.65 * scale);
                }
            }
        };

        const drawPowderBag = (pos: T.Vector3, axisDir: T.Vector3, scale: number) => {
            const a = this.grip.copy(pos).addScaledVector(axisDir, -0.17 * scale);
            const b = this.tmpB.copy(pos).addScaledVector(axisDir, 0.17 * scale);
            this.pushSegment(this.powderBags, a, b, scale);
        };

        if (m.action === 'load_muzzle' && bore && boreDir) {
            const lp = m.loadProgress;
            const bagHold = new T.Vector3().copy(handPos).add(new T.Vector3(rightX * 0.14, 0.04, rightZ * 0.14));
            const shotHold = new T.Vector3().copy(handPos).add(new T.Vector3(-rightX * 0.15, -0.02, -rightZ * 0.15));

            if (lp < 0.46) {
                // Sub-step 1: Shove white flannel powder cartridge INTO the 3D muzzle bore!
                const t = lp / 0.46;
                if (t < 0.44) {
                    const k = t / 0.44;
                    const s = k * k * (3 - 2 * k);
                    const target = new T.Vector3().copy(bore).addScaledVector(boreDir, 0.28);
                    const pos = new T.Vector3().lerpVectors(bagHold, target, s);
                    pos.y += 0.12 * Math.sin(Math.PI * s);
                    drawPowderBag(pos, boreDir, 1.0);
                } else {
                    const k = (t - 0.44) / 0.56;
                    // Slides straight DOWN inside the dark bronze barrel!
                    const pos = new T.Vector3().copy(bore).addScaledVector(boreDir, 0.28 - 0.72 * k);
                    const shrink = Math.max(0.2, 1.0 - Math.max(0, k - 0.55) * 1.6);
                    drawPowderBag(pos, boreDir, shrink);
                }
                // Iron cannonball waits in loader's other arm
                drawOrdnance(shotHold, this.up, 1.0);
            } else if (lp < 0.92) {
                // Sub-step 2: Hoist & SHOVE heavy forged-iron cannonball / canister / shell STRAIGHT INTO THE MUZZLE!
                const t = (lp - 0.46) / 0.46;
                if (t < 0.42) {
                    const k = t / 0.42;
                    const s = k * k * (3 - 2 * k);
                    const target = new T.Vector3().copy(bore).addScaledVector(boreDir, 0.26);
                    const pos = new T.Vector3().lerpVectors(shotHold, target, s);
                    pos.y += 0.16 * Math.sin(Math.PI * s);
                    drawOrdnance(pos, boreDir, 1.05);
                } else {
                    const k = (t - 0.42) / 0.58;
                    const pos = new T.Vector3().copy(bore).addScaledVector(boreDir, 0.26 - 0.68 * k);
                    const shrink = Math.max(0.2, 1.05 - Math.max(0, k - 0.55) * 1.7);
                    drawOrdnance(pos, boreDir, shrink);
                }
            }
            return;
        }

        // Carrying from caisson to muzzle: show BOTH crisp white powder bag & iron cannonball/canister/shell!
        const bagPos = new T.Vector3().copy(handPos).add(new T.Vector3(rightX * 0.15, 0.08, rightZ * 0.15));
        const shotPos = new T.Vector3().copy(handPos).add(new T.Vector3(-rightX * 0.14, 0.02, -rightZ * 0.14));
        const bagDir = new T.Vector3(cosA, 0.35, sinA).normalize();
        drawPowderBag(bagPos, bagDir, 1.0);
        drawOrdnance(shotPos, this.up, 1.0);
    }

    /** Render 3D glowing linstock / portfire reaching straight to the breech vent on ignition! */
    private renderLinstockProp(m: ArtilleryCrewman, wx: number, wy: number, wz: number, vent?: T.Vector3) {
        const cosA = Math.cos(m.aim), sinA = Math.sin(m.aim);
        const grip = this.tmpA.set(wx + cosA * 0.28, wy + 1.38, wz + sinA * 0.28);
        let tip: T.Vector3;
        if (m.action === 'aim_ignite' && vent) {
            const strike = Math.sin(Math.PI * Math.min(1, m.actionPhase * 1.45));
            const restTip = new T.Vector3(wx + cosA * 0.72, wy + 1.92, wz + sinA * 0.72);
            tip = this.tmpB.lerpVectors(restTip, vent, strike);
        } else {
            tip = this.tmpB.set(wx + cosA * 0.62, wy + 2.02, wz + sinA * 0.62);
        }
        this.pushSegment(this.linstocks, grip, tip);
        this.pushSphere(this.embers, tip, 1.0);
    }

    /** Render 3D wooden trail handspike during run_up push, traverse slew, and manhandling! */
    private renderHandspikeProp(m: ArtilleryCrewman, wx: number, wy: number, wz: number, trail?: T.Vector3) {
        if (!trail) return;
        const cosA = Math.cos(m.aim), sinA = Math.sin(m.aim);
        const hand = this.tmpA.set(wx + cosA * 0.32, wy + 1.12, wz + sinA * 0.32);
        if (hand.distanceTo(trail) > 3.2) return;
        this.pushSegment(this.handspikes, trail, hand);
    }

    private syncLighting(cameraYaw: number, local: ArtilleryFlash[], extra?: readonly ArtilleryFlash[]) {
        if (!this.bundle) return;
        syncDeadcellsLighting(this.bundle, cameraYaw, this.scene, extra?.length ? [...extra, ...local] : local);
        if (!extra?.length) return;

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
        for (const pm of this.propMeshes) {
            pm.count = 0;
            pm.visible = this.mesh.visible;
        }
        if (this.aoMesh) this.aoMesh.visible = this.mesh.visible;
        if (!this.mesh.visible) return;
        this.bundle.uniforms.uOpacity.value = opacity;

        const nowTick = w.tick + alpha;
        const cosCam = Math.cos(cameraYaw);
        const sinCam = Math.sin(cameraYaw);
        this.flashCamera.set(cosCam, sinCam);

        const crewList = w.artillery.crew;
        let n = 0;

        for (let i = 0; i < crewList.length && n < CAP; i++) {
            const m = crewList[i];
            if (m.escaped) continue;
            if (!m.alive && w.tick - m.diedAt > CREW_CORPSE_TICKS) continue;
            const comp = w.companies[m.company];
            if (!comp) continue;

            // Compute exact interpolated world coordinate + battery spacing offset so crew & 3D gun stay 100% locked!
            const latOffset = options?.offsets?.get(m.gunId) ?? 0;
            const heading = Math.hypot(comp.hx, comp.hy) || 1;
            const sx = m.px + (m.x - m.px) * alpha;
            const sy = m.py + (m.y - m.py) * alpha;
            const wx = toX(sx) - (comp.hy / heading) * latOffset;
            const wz = toZ(sy) + (comp.hx / heading) * latOffset;
            const airLift = m.air > 0.005 ? m.air * 2.2 : 0;
            const wy = terrainHeight(wx, wz) + 0.03 + airLift;

            // Choose best sprite unit & clip name from real ArtilleryCrewman action!
            let unitId = 'crew_gunner';
            let clipAction: string = m.action;
            let useDeployedRammer = false;
            if (m.action === 'sponge_bore') {
                unitId = 'crew_rammer';
                clipAction = 'ram_sponge';
                useDeployedRammer = true;
            } else if (m.action === 'ram_home') {
                unitId = 'crew_rammer';
                clipAction = 'ram_home';
                useDeployedRammer = true;
            } else if (m.action === 'aim_ignite') {
                unitId = 'crew_igniter';
                clipAction = 'aim_ignite';
            } else if (m.action === 'observe_order') {
                unitId = 'crew_officer';
                clipAction = 'observe_order';
            } else if (m.action === 'idle' || m.action === 'march') {
                if (m.role === 'officer') unitId = 'crew_officer';
                else if (m.holdsRammer && m.action === 'idle') {
                    unitId = 'crew_rammer';
                    useDeployedRammer = true;
                } else {
                    unitId = 'crew_loader';
                }
            }

            const isRammerSheet = unitId === 'crew_rammer';
            const lookX = Math.cos(m.aim);
            const lookZ = Math.sin(m.aim);
            const relX = lookX * cosCam - lookZ * sinCam;
            const relDown = lookX * sinCam + lookZ * cosCam;
            let mem = this.dirMem.get(m.id);
            if (!mem) {
                mem = { dirIdx: -1, flip: isRammerSheet };
                this.dirMem.set(m.id, mem);
            }
            const picked = pickSectorWithHysteresis(
                relX,
                relDown,
                CREW_DIRS_ORDER,
                mem.dirIdx,
                mem.flip,
                0.08,
                isRammerSheet,
            );
            mem.dirIdx = picked.dirIdx;
            mem.flip = picked.flip;

            const isSideDir = picked.dir === 'dir_e' || picked.dir === 'dir_se' || picked.dir === 'dir_ne';
            const resolvedUnit = useDeployedRammer && isSideDir ? 'deployed_rammer' : unitId;
            const clip = this.getClip(resolvedUnit, picked.dir, clipAction);
            if (!clip) continue;

            // Compute frame index directly from sim actionPhase / stride / death age!
            let frame = 0;
            const isCorpse = !m.alive;
            if (isCorpse) {
                const deathAge = Math.max(0, nowTick - m.diedAt);
                frame = Math.min(clip.frames - 1, Math.floor((deathAge / 22) * clip.frames));
            } else if (m.action === 'idle') {
                frame = Math.floor(nowTick * 0.16 + m.id * 0.7);
            } else if (m.action === 'march' || m.action === 'carry_ammo' || m.action === 'push_gun' || m.action === 'flee_run') {
                frame = Math.floor(m.stride * 0.38 + (m.action === 'push_gun' ? nowTick * 0.22 : 0));
            } else {
                frame = Math.min(clip.frames - 1, Math.max(0, Math.floor(m.actionPhase * clip.frames)));
            }

            // Faction tint + damage flash + corpse darkening!
            let tintR = m.faction !== 0 ? 1.24 : 1.0;
            let tintG = m.faction !== 0 ? 0.78 : 1.0;
            let tintB = m.faction !== 0 ? 0.74 : 1.0;
            if (!m.alive) {
                tintR *= 0.74;
                tintG *= 0.68;
                tintB *= 0.68;
            } else if (w.tick - m.hitAt >= 0 && w.tick - m.hitAt < 5) {
                tintR *= 1.32;
                tintG *= 0.72;
                tintB *= 0.72;
            }

            n = this.pushSprite(
                n,
                clip,
                frame,
                wx,
                wy,
                wz,
                cameraYaw,
                picked.flip,
                1.0,
                tintR,
                tintG,
                tintB,
                isCorpse,
            );

            // Render TRUE 3D interactive props locked to living crewmen & exact 3D cannon bore/vent/trail!
            if (m.alive) {
                const bore = options?.muzzles?.get(m.gunId);
                const boreDir = options?.muzzleDirs?.get(m.gunId);
                const vent = options?.vents?.get(m.gunId);
                const trail = options?.trails?.get(m.gunId);

                if (m.holdsRammer) {
                    this.renderRammerProp(m, wx, wy, wz, bore, boreDir);
                }
                if (m.carrying !== 'none') {
                    this.renderAmmoProps(m, wx, wy, wz, bore, boreDir);
                }
                if (m.holdsLinstock) {
                    this.renderLinstockProp(m, wx, wy, wz, vent);
                }
                if (m.holdsHandspike) {
                    this.renderHandspikeProp(m, wx, wy, wz, trail);
                }
            }
        }

        this.mesh.count = n;
        for (const pm of this.propMeshes) {
            if (pm.count > 0) pm.instanceMatrix.needsUpdate = true;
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
        this.syncLighting(cameraYaw, [], options?.extraFlashes);
    }
}
