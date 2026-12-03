import * as T from 'three';
import type { Company, Soldier } from '../../sim/arenaTypes';
import type { RampartSlot } from './fortifications3d';
import { WIDTH } from '../../sim/maps';
import { desiredMotion } from './motionFor';
import { getCameraView, terrainHeight, toX, toZ } from './terrain3d';
import {
    createDeadcellsMaterial,
    createInstancedBillboardGeometry,
    syncDeadcellsLighting,
    type DeadcellsMaterialBundle,
} from './deadcellsShader';

interface SoldierClip {
    unitId: string;
    action: string;
    frames: number;
    fps: number;
    cell: [number, number];
    anchor: [number, number];
    /** [px, py, w, h, ox, oy] */
    rects: [number, number, number, number, number, number][];
}

interface Hi3dSoldiersAtlas {
    version: number;
    width: number;
    height: number;
    units: string[];
    clips: Record<string, SoldierClip>;
}

const CAP = 4400;
const BILLBOARD_TILT_X = -0.14;
const INF_WORLD_PER_PX = 0.032; // Calibrated to match 2.6-2.9u artillery crew & 7.5u Vauban starfort ramparts!
const CAV_WORLD_PER_PX = 0.036; // Calibrated to Muybridge cel-shaded cavalry (~105px -> 3.78u mounted height)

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
    private bundle?: DeadcellsMaterialBundle;
    private atlas?: Hi3dSoldiersAtlas;
    private o = new T.Object3D();
    private loaded = false;
    readonly ready: Promise<void>;

    get isLoaded(): boolean {
        return this.loaded;
    }

    constructor(private scene: T.Scene) {
        this.ready = this.load();
    }

    private async load() {
        try {
            const resp = await fetch('./art/hi3d_soldiers/soldiers_atlas.json');
            if (!resp.ok) return;
            const atlas = (await resp.json()) as Hi3dSoldiersAtlas;
            const loader = new T.TextureLoader();
            const [diffTex, normTex] = await Promise.all([
                loader.loadAsync('./art/hi3d_soldiers/soldiers_diff.png'),
                loader.loadAsync('./art/hi3d_soldiers/soldiers_norm.png'),
            ]);
            const bundle = createDeadcellsMaterial(diffTex, normTex);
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
                    map: createUnitShadowTex(),
                    transparent: true,
                    depthWrite: false,
                    polygonOffset: true,
                    polygonOffsetFactor: -2,
                }),
                CAP,
            );
            aoMesh.frustumCulled = false;
            aoMesh.renderOrder = 1;
            aoMesh.count = 0;
            this.scene.add(aoMesh);

            this.atlas = atlas;
            this.bundle = bundle;
            this.uvAttr = uvAttr;
            this.flipTintAttr = flipTintAttr;
            this.mesh = mesh;
            this.aoMesh = aoMesh;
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
            const tint: [number, number, number] =
                c.variant === 'rifles' && isUK ? [0.84, 1.04, 0.88] : [1.0, 1.0, 1.0];
            return { unitId: isUK ? 'uk_vanguard' : 'fr_vanguard', tint, isCav: false };
        }
        return { unitId: isUK ? 'uk_line' : 'fr_line', tint: [1.0, 1.0, 1.0], isCav: false };
    }

    private resolveActionAndFrame(
        u: Soldier,
        c: Company,
        unitId: string,
        isCav: boolean,
        tick: number,
        alpha: number,
    ): { action: string; frame: number } {
        const nowTick = tick + alpha;
        const motion = desiredMotion(u, c, tick);
        const phase = (u.id * 7) % 16;

        // 1. Death animations (play once and freeze on final corpse frame)
        if (u.hp <= 0) {
            const age = Math.max(0, nowTick - u.diedAt);
            if (isCav) {
                return { action: 'horse_fall_die', frame: Math.min(13, Math.floor(age * 0.95)) };
            }
            const dieActions = ['die_back', 'die_kneel_fwd', 'die_spin_fwd'];
            const action = dieActions[u.id % 3];
            const clip = this.atlas?.clips[`${unitId}/${action}`];
            const maxF = (clip?.frames ?? 14) - 1;
            return { action, frame: Math.min(maxF, Math.floor(age * 0.95)) };
        }

        // 2. Cavalry actions
        if (isCav) {
            if (motion === 'thrust' || motion === 'parry' || (c.engaged && u.pose === 'thrust')) {
                return { action: 'sabre_slash', frame: Math.floor((nowTick * 0.65 + phase) % 14) };
            }
            if (motion === 'charge' || motion === 'flee' || motion === 'run') {
                const hasJump = Boolean(this.atlas?.clips[`${unitId}/gallop_jump`]);
                const leapBucket = Math.floor((nowTick + u.id * 11) / 90);
                const doJump = hasJump && motion === 'charge' && (leapBucket + u.id) % 7 === 0;
                return {
                    action: doJump ? 'gallop_jump' : 'gallop_charge',
                    frame: Math.floor((nowTick * 0.72 + phase) % 16),
                };
            }
            if (motion === 'march' || motion === 'retreat') {
                return { action: 'horse_trot', frame: Math.floor((nowTick * 0.56 + phase) % 16) };
            }
            return { action: 'horse_idle', frame: Math.floor((nowTick * 0.34 + phase) % 12) };
        }

        // 3. Bannerman actions (high waving Eagle / Union Jack standard!)
        if (u.kind === 'bannerman') {
            if (motion === 'command' || c.engaged || (tick + u.id * 13) % 110 < 36) {
                return { action: 'banner_rally', frame: Math.floor((nowTick * 0.52 + phase) % 14) };
            }
            if (motion === 'charge' || motion === 'run' || motion === 'flee') {
                return { action: 'bayonet_raised_run', frame: Math.floor((nowTick * 0.68 + phase) % 16) };
            }
            if (motion === 'march' || motion === 'retreat') {
                return { action: c.engaged ? 'march' : 'march_shoulder', frame: Math.floor((nowTick * 0.58 + phase) % 16) };
            }
            return { action: 'stand_idle', frame: Math.floor((nowTick * 0.35 + phase) % 12) };
        }

        // 4. Infantry combat, firing, ramrod reload, bayonet trio & marches
        const sinceFire = nowTick - u.firedAt;
        if (sinceFire >= 0 && sinceFire < 14) {
            // Map firing window cleanly across the muzzle-blast peak frames of aim_fire (frames 4..15)
            const f = Math.min(15, 4 + Math.floor((sinceFire / 14) * 12));
            return { action: 'aim_fire', frame: f };
        }
        if (motion === 'fire' || motion === 'kneelFire') {
            return { action: 'aim_fire', frame: Math.min(15, 6 + (Math.floor(nowTick * 0.8) % 10)) };
        }
        if (motion === 'aim' || motion === 'kneelAim' || motion === 'present' || motion === 'kneel') {
            // Hold steady aiming posture on aim_fire frames 1..4
            return { action: 'aim_fire', frame: 1 + (Math.floor(nowTick * 0.18 + u.id) % 4) };
        }
        if (motion === 'load' || motion === 'kneelLoad') {
            return { action: 'reload_ramrod', frame: Math.floor((nowTick * 0.48 + phase) % 16) };
        }
        if (motion === 'thrust' || motion === 'parry') {
            const stabs = ['bayonet_thrust', 'bayonet_high_stab', 'bayonet_low_stab'];
            const action = stabs[(u.id + Math.floor(tick / 45)) % 3];
            return { action, frame: Math.floor((nowTick * 0.68 + phase) % 12) };
        }
        if (motion === 'charge') {
            const action = u.id % 3 === 0 ? 'bayonet_raised_run' : 'bayonet_charge';
            return { action, frame: Math.floor((nowTick * 0.72 + phase) % 16) };
        }
        if (motion === 'run' || motion === 'flee') {
            return { action: 'bayonet_raised_run', frame: Math.floor((nowTick * 0.70 + phase) % 16) };
        }
        if (motion === 'march' || motion === 'retreat') {
            // Dress-parade shouldered musket march when unengaged, lowered combat march near contact!
            const nearFight = c.engaged || (tick - u.firedAt >= 0 && tick - u.firedAt < 90) || motion === 'retreat';
            return { action: nearFight ? 'march' : 'march_shoulder', frame: Math.floor((nowTick * 0.58 + phase) % 16) };
        }
        return { action: 'stand_idle', frame: Math.floor((nowTick * 0.34 + phase) % 12) };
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
        if (!this.loaded || !this.mesh || !this.aoMesh || !this.bundle || !this.atlas || !this.uvAttr || !this.flipTintAttr) {
            return;
        }
        const visible = opacity > 0.005;
        this.mesh.visible = this.aoMesh.visible = visible;
        if (!visible) return;

        this.bundle.uniforms.uOpacity.value = opacity;
        (this.aoMesh.material as T.MeshBasicMaterial).opacity = opacity;

        const view = getCameraView();
        const cullEnabled = units.length > 1600 && view.distance < 480;
        const cullRadius = Math.max(120, view.distance * 0.94 * Math.hypot(view.aspect, 1.2) + 28);
        const cullRadiusSq = cullRadius * cullRadius;

        const rightX = Math.cos(cameraYaw);
        const rightZ = -Math.sin(cameraYaw);
        const aw = this.atlas.width;
        const ah = this.atlas.height;
        const o = this.o;
        let n = 0;

        for (let idx = 0, len = units.length; idx < len && n < CAP; idx++) {
            const u = units[idx];
            if (u.hp <= 0 && tick - u.diedAt >= 20) continue;

            const c = companies[u.company];
            if (!c) continue;
            if (c.scaleTier === 'monster' || c.scaleTier === 'titan' || c.variant === 'silver_guard') continue;

            const resolved = this.resolveUnitId(u, c);
            if (!resolved) continue;

            const entryX = u.px + (u.x - u.px) * alpha;
            if (entryX < 0 || entryX > WIDTH) continue;

            const offset =
                u.officer &&
                u.hp > 0 &&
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

            const { action, frame } = this.resolveActionAndFrame(u, c, resolved.unitId, resolved.isCav, tick, alpha);
            const clip =
                this.atlas.clips[`${resolved.unitId}/${action}`] ??
                this.atlas.clips[`${resolved.unitId}/stand_idle`] ??
                this.atlas.clips[`${resolved.unitId}/horse_idle`];
            if (!clip) continue;

            const fIdx = ((frame % clip.frames) + clip.frames) % clip.frames;
            const [px, py, w, h, ox, oy] = clip.rects[fIdx];
            const [ax, ay] = clip.anchor;

            // Project unit facing direction onto camera horizontal right axis so 360-deg camera rotation always faces naturally
            let fdx = Math.cos(u.aim);
            let fdz = Math.sin(u.aim);
            if (!Number.isFinite(fdx) || !Number.isFinite(fdz) || (Math.abs(fdx) < 0.01 && Math.abs(fdz) < 0.01)) {
                fdx = u.face >= 0 ? 1 : -1;
                fdz = 0;
            }
            const screenRightDot = fdx * rightX + fdz * rightZ;
            const flipX = screenRightDot < -0.04;

            const officerBoost = u.general ? 1.18 : u.officer ? 1.07 : 1.0;
            const sc = (resolved.isCav ? CAV_WORLD_PER_PX : INF_WORLD_PER_PX) * officerBoost;
            const airLift = (u.air ?? 0) * 3.0;
            const wy = terrainHeight(wx, wz) + 0.02 + airLift;

            const dxPx = ox + w * 0.5 - ax;
            const dyBottomPx = ay - (oy + h);
            const signedDx = (flipX ? -dxPx : dxPx) * sc;

            o.position.set(wx + rightX * signedDx, wy + dyBottomPx * sc, wz + rightZ * signedDx);
            o.rotation.order = 'YXZ';
            o.rotation.set(BILLBOARD_TILT_X, cameraYaw, 0);
            o.scale.set(w * sc, h * sc, 1);
            o.updateMatrix();
            this.mesh.setMatrixAt(n, o.matrix);

            const u0 = (px + 0.5) / aw;
            const uw = Math.max(0.5, w - 1) / aw;
            const v0 = 1 - (py + h - 0.5) / ah;
            const vh = Math.max(0.5, h - 1) / ah;
            this.uvAttr.setXYZW(n, u0, v0, uw, vh);

            // Brief warm highlight flash when hit
            const hitFlash = u.hp > 0 && tick - (u.recoilUntil ?? -999) < 0 ? 0.22 : 0;
            this.flipTintAttr.setXYZW(
                n,
                flipX ? 1 : 0,
                resolved.tint[0] + hitFlash,
                resolved.tint[1] + hitFlash * 0.65,
                resolved.tint[2] + hitFlash * 0.5,
            );

            // Ground-contact AO ellipse anchored crisply under boots/hooves (prevents floating sprite look!)
            const aoW = resolved.isCav ? 4.3 : 2.25;
            const aoD = resolved.isCav ? 2.35 : 1.42;
            o.position.set(wx, terrainHeight(wx, wz) + 0.08, wz);
            o.rotation.set(0, 0, 0);
            o.scale.set(aoW * officerBoost, 1, aoD * officerBoost);
            o.updateMatrix();
            this.aoMesh.setMatrixAt(n, o.matrix);
            n++;
        }

        // Render live 2.5D Rampart Garrison (infantry firing over stone battlements & fort gunners tending 24-pdr cannons!)
        if (rampartSlots && rampartSlots.length > 0) {
            const nowTick = tick + alpha;
            for (let i = 0; i < rampartSlots.length && n < CAP; i++) {
                const slot = rampartSlots[i];
                const isCoalition = slot.faction === 'coalition';
                const uid = slot.role === 'gunner'
                    ? (isCoalition ? 'uk_guard_grenadier' : 'fr_guard_grenadier')
                    : (isCoalition ? 'uk_line' : 'fr_line');
                const cycle = (Math.floor(nowTick) + i * 29) % 160;
                const action = slot.role === 'gunner'
                    ? (cycle < 48 ? 'reload_ramrod' : cycle < 70 ? 'stand_idle' : 'aim_fire')
                    : (cycle < 22 ? 'aim_fire' : cycle < 64 ? 'reload_ramrod' : 'stand_idle');
                const clip = this.atlas.clips[`${uid}/${action}`] ?? this.atlas.clips[`${uid}/stand_idle`];
                if (!clip) continue;
                const frame = action === 'aim_fire'
                    ? Math.min(clip.frames - 1, Math.floor((cycle % 22) * 0.72))
                    : Math.floor((nowTick * 0.34 + i * 5) % clip.frames);
                const [px, py, w, h, ox, oy] = clip.rects[frame];
                const [ax, ay] = clip.anchor;

                const fdx = Math.sin(slot.yaw);
                const fdz = Math.cos(slot.yaw);
                const flipX = (fdx * rightX + fdz * rightZ) < -0.04;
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
                const v0 = 1 - (py + h - 0.5) / ah;
                const vh = Math.max(0.5, h - 1) / ah;
                this.uvAttr.setXYZW(n, u0, v0, uw, vh);
                this.flipTintAttr.setXYZW(n, flipX ? 1 : 0, 1, 1, 1);

                o.position.set(slot.x, slot.y + 0.05, slot.z);
                o.rotation.set(0, 0, 0);
                o.scale.set(2.1, 1, 1.35);
                o.updateMatrix();
                this.aoMesh.setMatrixAt(n, o.matrix);
                n++;
            }
        }

        this.mesh.count = n;
        this.aoMesh.count = n;
        if (n > 0) {
            this.mesh.instanceMatrix.needsUpdate = true;
            this.aoMesh.instanceMatrix.needsUpdate = true;
            this.uvAttr.needsUpdate = true;
            this.flipTintAttr.needsUpdate = true;
        }
        syncDeadcellsLighting(this.bundle, cameraYaw, this.scene, extraFlashes);
    }
}
