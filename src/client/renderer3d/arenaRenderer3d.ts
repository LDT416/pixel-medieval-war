import type { LoadingProgress } from '../ui/loadingProgress';
import { EldritchVisuals } from './eldritchVisuals';
import { StrategicLayer } from './strategicLayer';
import { TacticalOverlay3d } from './tacticalOverlay3d';
import { CameraGestures, groundOffset, viewElevation } from './cameraGestures';
import { WIDTH, HEIGHT, layout, type Objective } from '../../sim/maps';
import { objectiveClaimRadius } from '../../sim/objectivePassage';
import { CAPTURE_TICKS } from '../../sim/campaignObjectives';
import * as T from 'three';
import { Tree, TreePreset } from '@dgreenheck/ez-tree';
import type { SimWorld } from '../../sim/world';
import { Tracers3d } from './tracers3d';
import { Emplacements3d } from './emplacements3d';
import { roundPosition } from '../../sim/combat';
import { Standees, upload } from './spriteAtlas';
import { Hi3dSoldiers25d } from './hi3dSoldiers25d';
import { createTerrain, terrainHeight, toX, toZ, fromX, fromZ, SCALE } from './terrain3d';
import { BattlefieldLight, type Lighting } from './lightingPresets';
import { PostFx } from './postFx';
import { GoreSystem } from './goreSystem3d';
import { SmokeSystem } from './smokeSystem3d';
import { WeatherPrecip3d } from './weatherPrecip3d';

/** 19 世纪低饱和油画阵营色板（法军帝国蓝 / 联军暗绯红 / 中立暗铜）。 */
const OBJ_FACTION_HEX = {
    french: 0x2b4e8c,
    coalition: 0x8c2824,
    neutral: 0x7a6b52,
    brass: 0x9c824c,
    brassDark: 0x56462b,
} as const;

function objectiveOwnerColor(owner: number): number {
    if (owner === 0) return OBJ_FACTION_HEX.french;
    if (owner === 1) return OBJ_FACTION_HEX.coalition;
    return OBJ_FACTION_HEX.neutral;
}

/** 构造严格贴合地形高度的环形网格，避免山地/河岸据点圆环浮空或穿模。 */
function buildTerrainRingGeometry(
    cx: number,
    cz: number,
    innerR: number,
    outerR: number,
    segments: number,
    lift: number,
): T.BufferGeometry {
    const verts = new Float32Array((segments + 1) * 2 * 3);
    const indices: number[] = [];
    for (let i = 0; i <= segments; i++) {
        const a = (i / segments) * Math.PI * 2 - Math.PI * 0.5;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const ix = cx + ca * innerR;
        const iz = cz + sa * innerR;
        const ox = cx + ca * outerR;
        const oz = cz + sa * outerR;
        const base = i * 6;
        verts[base] = ix;
        verts[base + 1] = terrainHeight(ix, iz) + lift;
        verts[base + 2] = iz;
        verts[base + 3] = ox;
        verts[base + 4] = terrainHeight(ox, oz) + lift;
        verts[base + 5] = oz;
        if (i < segments) {
            const p0 = i * 2;
            const p1 = p0 + 1;
            const p2 = p0 + 2;
            const p3 = p0 + 3;
            indices.push(p0, p1, p2, p2, p1, p3);
        }
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(verts, 3));
    geo.setIndex(indices);
    return geo;
}

/** 构造古典燕尾战旗几何（旗杆附着在 X=0 处，向右飘展）。 */
function buildSwallowtailFlagGeometry(width: number, height: number): T.BufferGeometry {
    const geo = new T.BufferGeometry();
    const hw = width;
    const hh = height * 0.5;
    const notchX = width * 0.78;
    const positions = new Float32Array([
        // 左半矩形
        0, -hh, 0,
        notchX, -hh, 0,
        notchX, hh, 0,
        0, -hh, 0,
        notchX, hh, 0,
        0, hh, 0,
        // 右上燕尾尖
        notchX, 0, 0,
        hw, hh, 0,
        notchX, hh, 0,
        // 右下燕尾尖
        notchX, -hh, 0,
        hw, -hh, 0,
        notchX, 0, 0,
    ]);
    geo.setAttribute('position', new T.BufferAttribute(positions, 3));
    geo.computeVertexNormals();
    return geo;
}

interface ObjectiveMarkerEntry {
    id: number;
    x: number;
    y: number;
    group: T.Group;
    outerRingMat: T.MeshBasicMaterial;
    innerRingMat: T.MeshBasicMaterial;
    progressGeo: T.BufferGeometry;
    progressMat: T.MeshBasicMaterial;
    progressMesh: T.Mesh;
    flagPivot: T.Group;
    flagMat: T.MeshStandardMaterial;
    trimMat: T.MeshStandardMaterial;
    poleTopY: number;
    poleBaseY: number;
    phase: number;
}

/**
 * 3D 战场战略据点视觉标记：复古黄铜占领圆环 + 阵营燕尾军旗 + 动态占领进度弧。
 */
class ObjectiveMarkers3d {
    private group = new T.Group();
    private entries: ObjectiveMarkerEntry[] = [];
    private signature = '';
    private clock = 0;
    private tmpColor = new T.Color();
    private readonly progressSegs = 64;

    constructor(scene: T.Scene) {
        this.group.renderOrder = 14;
        scene.add(this.group);
    }

    private disposeAll() {
        this.group.traverse(obj => {
            if (obj instanceof T.Mesh) {
                obj.geometry.dispose();
                if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
                else obj.material.dispose();
            }
        });
        this.group.clear();
        this.entries = [];
        this.signature = '';
    }

    rebuild(objectives: readonly Objective[]) {
        this.disposeAll();
        this.signature = objectives.map(o => `${o.id}:${Math.round(o.x)},${Math.round(o.y)}:${o.kind}`).join('|');

        for (let idx = 0; idx < objectives.length; idx++) {
            const obj = objectives[idx];
            const cx = toX(obj.x);
            const cz = toZ(obj.y);
            const groundY = terrainHeight(cx, cz);
            const claimWorldR = Math.max(4.8, objectiveClaimRadius[obj.kind] * SCALE);
            const entryGroup = new T.Group();

            // 1. 复古黄铜外环（精确对应战略据点占领圈）
            const outerRingGeo = buildTerrainRingGeometry(cx, cz, claimWorldR - 0.34, claimWorldR + 0.08, 64, 0.21);
            const outerRingMat = new T.MeshBasicMaterial({
                color: OBJ_FACTION_HEX.brass,
                transparent: true,
                opacity: 0.62,
                depthWrite: false,
                side: T.DoubleSide,
                polygonOffset: true,
                polygonOffsetFactor: -3,
            });
            const outerRing = new T.Mesh(outerRingGeo, outerRingMat);
            outerRing.renderOrder = 14;
            entryGroup.add(outerRing);

            // 2. 内侧暗铜双线蚀刻环
            const innerRingGeo = buildTerrainRingGeometry(cx, cz, claimWorldR - 0.82, claimWorldR - 0.64, 64, 0.20);
            const innerRingMat = new T.MeshBasicMaterial({
                color: OBJ_FACTION_HEX.brassDark,
                transparent: true,
                opacity: 0.42,
                depthWrite: false,
                side: T.DoubleSide,
                polygonOffset: true,
                polygonOffsetFactor: -3,
            });
            const innerRing = new T.Mesh(innerRingGeo, innerRingMat);
            innerRing.renderOrder = 14;
            entryGroup.add(innerRing);

            // 3. 占领进度弧（平时隐藏，争夺时沿外环平滑推进）
            const progressGeo = buildTerrainRingGeometry(cx, cz, claimWorldR - 0.56, claimWorldR + 0.26, this.progressSegs, 0.25);
            progressGeo.setDrawRange(0, 0);
            const progressMat = new T.MeshBasicMaterial({
                color: OBJ_FACTION_HEX.brass,
                transparent: true,
                opacity: 0.88,
                depthWrite: false,
                side: T.DoubleSide,
                polygonOffset: true,
                polygonOffsetFactor: -4,
            });
            const progressMesh = new T.Mesh(progressGeo, progressMat);
            progressMesh.visible = false;
            progressMesh.renderOrder = 15;
            entryGroup.add(progressMesh);

            // 4. 复古石础 + 古铜旗杆 + 金色顶饰 + 阵营燕尾军旗
            const poleGroup = new T.Group();
            poleGroup.position.set(cx, groundY, cz);

            const plinth = new T.Mesh(
                new T.CylinderGeometry(0.46, 0.66, 0.42, 8),
                new T.MeshStandardMaterial({ color: 0x4d4539, roughness: 0.9, metalness: 0.12 }),
            );
            plinth.position.y = 0.16;
            plinth.castShadow = true;
            plinth.receiveShadow = true;
            poleGroup.add(plinth);

            const poleHeight = obj.kind === 'ridge' ? 8.6 : 7.6;
            const pole = new T.Mesh(
                new T.CylinderGeometry(0.085, 0.12, poleHeight, 8),
                new T.MeshStandardMaterial({ color: 0x6f5a38, roughness: 0.46, metalness: 0.62 }),
            );
            pole.position.y = poleHeight * 0.5 + 0.24;
            pole.castShadow = true;
            poleGroup.add(pole);

            const finial = new T.Mesh(
                new T.OctahedronGeometry(0.28, 0),
                new T.MeshStandardMaterial({ color: 0xb9964e, roughness: 0.34, metalness: 0.78 }),
            );
            finial.position.y = poleHeight + 0.42;
            poleGroup.add(finial);

            // 旗帜挂点（可随占领进度在杆身升降 + 迎风舒展）
            const flagPivot = new T.Group();
            const poleTopY = poleHeight - 0.55;
            const poleBaseY = 2.05;
            flagPivot.position.set(0.09, poleTopY, 0);

            const flagMat = new T.MeshStandardMaterial({
                color: objectiveOwnerColor(obj.owner),
                roughness: 0.74,
                metalness: 0.08,
                side: T.DoubleSide,
            });
            const flagMesh = new T.Mesh(buildSwallowtailFlagGeometry(3.25, 1.55), flagMat);
            flagMesh.castShadow = true;
            flagPivot.add(flagMesh);

            // 旗面顶部古铜镶边条
            const trimMat = new T.MeshStandardMaterial({
                color: 0xc2a15b,
                roughness: 0.5,
                metalness: 0.35,
                side: T.DoubleSide,
            });
            const trimMesh = new T.Mesh(new T.PlaneGeometry(2.55, 0.14), trimMat);
            trimMesh.position.set(1.27, 0.70, 0.015);
            flagPivot.add(trimMesh);

            poleGroup.add(flagPivot);
            entryGroup.add(poleGroup);
            this.group.add(entryGroup);

            this.entries.push({
                id: obj.id,
                x: obj.x,
                y: obj.y,
                group: entryGroup,
                outerRingMat,
                innerRingMat,
                progressGeo,
                progressMat,
                progressMesh,
                flagPivot,
                flagMat,
                trimMat,
                poleTopY,
                poleBaseY,
                phase: idx * 1.37,
            });
        }
    }

    update(w: SimWorld, realDt: number, soldierOpacity: number) {
        const objectives = w.layout.objectives;
        const sig = objectives.map(o => `${o.id}:${Math.round(o.x)},${Math.round(o.y)}:${o.kind}`).join('|');
        if (sig !== this.signature) {
            this.rebuild(objectives);
        }
        this.clock += realDt;
        const visScale = T.MathUtils.clamp(0.45 + soldierOpacity * 0.55, 0.45, 1);

        for (let i = 0; i < this.entries.length; i++) {
            const entry = this.entries[i];
            const obj = objectives[i];
            if (!obj) continue;

            const claim = w.objectives.claim(obj.id);
            const ownerHex = objectiveOwnerColor(obj.owner);

            // 迎风轻摆（低频自然摆动）
            entry.flagPivot.rotation.y = 0.25 + Math.sin(this.clock * 2.1 + entry.phase) * 0.22 + Math.cos(this.clock * 3.4 + entry.phase) * 0.08;

            if (claim && claim.ticks > 0) {
                const frac = T.MathUtils.clamp(claim.ticks / CAPTURE_TICKS, 0.02, 1);
                const pulse = 0.5 + 0.5 * Math.sin(this.clock * 4.8 + entry.phase);
                const claimHex = objectiveOwnerColor(claim.faction);

                // 进度弧按占比推进
                const activeSegs = Math.max(1, Math.round(frac * this.progressSegs));
                entry.progressGeo.setDrawRange(0, activeSegs * 6);
                entry.progressMat.color.setHex(claimHex).lerp(this.tmpColor.setHex(0xc9a354), 0.24 + pulse * 0.16);
                entry.progressMat.opacity = (0.72 + pulse * 0.24) * visScale;
                entry.progressMesh.visible = true;

                // 外环轻微暖金脉冲呼吸
                entry.outerRingMat.color.setHex(OBJ_FACTION_HEX.brass).lerp(this.tmpColor.setHex(0xd8b86a), 0.25 + pulse * 0.35);
                entry.outerRingMat.opacity = (0.58 + pulse * 0.26) * visScale;
                entry.innerRingMat.opacity = (0.36 + pulse * 0.16) * visScale;

                // 降旧旗 -> 升新旗仪式感动画
                if (frac < 0.5) {
                    const downT = frac * 2;
                    entry.flagPivot.position.y = T.MathUtils.lerp(entry.poleTopY, entry.poleBaseY, downT);
                    entry.flagMat.color.setHex(ownerHex);
                } else {
                    const upT = (frac - 0.5) * 2;
                    entry.flagPivot.position.y = T.MathUtils.lerp(entry.poleBaseY, entry.poleTopY, upT);
                    entry.flagMat.color.setHex(claimHex);
                }
            } else {
                entry.progressMesh.visible = false;
                entry.flagPivot.position.y = entry.poleTopY;
                entry.flagMat.color.setHex(ownerHex);
                entry.outerRingMat.color.setHex(OBJ_FACTION_HEX.brass).lerp(this.tmpColor.setHex(ownerHex), obj.owner === -1 ? 0.15 : 0.38);
                entry.outerRingMat.opacity = (obj.owner === -1 ? 0.50 : 0.66) * visScale;
                entry.innerRingMat.opacity = 0.38 * visScale;
            }
        }
    }
}

interface ActiveCommanderPulse {
    cx: number;
    cz: number;
    age: number;
    duration: number;
    outerMesh: T.Mesh;
    outerGeo: T.BufferGeometry;
    outerMat: T.MeshBasicMaterial;
    innerMesh: T.Mesh;
    innerGeo: T.BufferGeometry;
    innerMat: T.MeshBasicMaterial;
}

/**
 * 统帅敕令 3D 地面扩张光环（持续 ~1.4s，优雅复古暖金/暗红双环扩散并自动释放）。
 */
class CommanderPulses3d {
    private group = new T.Group();
    private active: ActiveCommanderPulse[] = [];
    private readonly segs = 48;

    constructor(scene: T.Scene) {
        this.group.renderOrder = 20;
        scene.add(this.group);
    }

    private makeRingMesh(colorHex: number, opacity: number): { mesh: T.Mesh; geo: T.BufferGeometry; mat: T.MeshBasicMaterial } {
        const verts = new Float32Array((this.segs + 1) * 2 * 3);
        const indices: number[] = [];
        for (let i = 0; i < this.segs; i++) {
            const p0 = i * 2;
            const p1 = p0 + 1;
            const p2 = p0 + 2;
            const p3 = p0 + 3;
            indices.push(p0, p1, p2, p2, p1, p3);
        }
        const geo = new T.BufferGeometry();
        geo.setAttribute('position', new T.BufferAttribute(verts, 3).setUsage(T.DynamicDrawUsage));
        geo.setIndex(indices);
        const mat = new T.MeshBasicMaterial({
            color: colorHex,
            transparent: true,
            opacity,
            depthWrite: false,
            side: T.DoubleSide,
            polygonOffset: true,
            polygonOffsetFactor: -5,
        });
        const mesh = new T.Mesh(geo, mat);
        mesh.frustumCulled = false;
        mesh.renderOrder = 20;
        return { mesh, geo, mat };
    }

    private updateRingVerts(geo: T.BufferGeometry, cx: number, cz: number, innerR: number, outerR: number, lift: number) {
        const pos = geo.getAttribute('position') as T.BufferAttribute;
        const arr = pos.array as Float32Array;
        for (let i = 0; i <= this.segs; i++) {
            const a = (i / this.segs) * Math.PI * 2;
            const ca = Math.cos(a);
            const sa = Math.sin(a);
            const ix = cx + ca * innerR;
            const iz = cz + sa * innerR;
            const ox = cx + ca * outerR;
            const oz = cz + sa * outerR;
            const base = i * 6;
            arr[base] = ix;
            arr[base + 1] = terrainHeight(ix, iz) + lift;
            arr[base + 2] = iz;
            arr[base + 3] = ox;
            arr[base + 4] = terrainHeight(ox, oz) + lift;
            arr[base + 5] = oz;
        }
        pos.needsUpdate = true;
    }

    spawn(simX: number, simY: number, colorHex = 0xc9a354) {
        const cx = toX(simX);
        const cz = toZ(simY);
        const outer = this.makeRingMesh(colorHex, 0.9);
        const innerColor = new T.Color(colorHex).lerp(new T.Color(0xf0dfb0), 0.35).getHex();
        const inner = this.makeRingMesh(innerColor, 0.65);

        this.updateRingVerts(outer.geo, cx, cz, 1.8, 2.5, 0.28);
        this.updateRingVerts(inner.geo, cx, cz, 0.9, 1.35, 0.26);

        this.group.add(outer.mesh, inner.mesh);
        this.active.push({
            cx,
            cz,
            age: 0,
            duration: 1.4,
            outerMesh: outer.mesh,
            outerGeo: outer.geo,
            outerMat: outer.mat,
            innerMesh: inner.mesh,
            innerGeo: inner.geo,
            innerMat: inner.mat,
        });
    }

    update(realDt: number) {
        for (let i = this.active.length - 1; i >= 0; i--) {
            const p = this.active[i];
            p.age += realDt;
            const t = p.age / p.duration;
            if (t >= 1) {
                this.group.remove(p.outerMesh, p.innerMesh);
                p.outerGeo.dispose();
                p.outerMat.dispose();
                p.innerGeo.dispose();
                p.innerMat.dispose();
                this.active.splice(i, 1);
                continue;
            }
            const easeOut = 1 - Math.pow(1 - t, 3);
            const fade = Math.sin(Math.min(1, t * 4.5) * Math.PI * 0.5) * Math.pow(1 - t, 1.35);

            const rOuter = T.MathUtils.lerp(2.2, 20.5, easeOut);
            const wOuter = T.MathUtils.lerp(0.85, 0.32, t);
            this.updateRingVerts(p.outerGeo, p.cx, p.cz, Math.max(0.4, rOuter - wOuter), rOuter, 0.28);
            p.outerMat.opacity = 0.88 * fade;

            const rInner = T.MathUtils.lerp(1.1, 13.8, easeOut);
            const wInner = T.MathUtils.lerp(0.42, 0.16, t);
            this.updateRingVerts(p.innerGeo, p.cx, p.cz, Math.max(0.2, rInner - wInner), rInner, 0.26);
            p.innerMat.opacity = 0.58 * fade;
        }
    }

    reset() {
        for (const p of this.active) {
            this.group.remove(p.outerMesh, p.innerMesh);
            p.outerGeo.dispose();
            p.outerMat.dispose();
            p.innerGeo.dispose();
            p.innerMat.dispose();
        }
        this.active = [];
    }
}

/** Shared guard: returns true whenever modal dialogs or form inputs hold focus. */
export function isBattleInputBlocked(target?: EventTarget | null): boolean {
    if (document.querySelector('dialog[open]')) return true;
    if (document.querySelector('.mode-screen:not([hidden])')) return true;
    const check = (el: unknown) =>
        el instanceof HTMLInputElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLTextAreaElement ||
        (el instanceof HTMLElement && el.isContentEditable);
    return check(target) || check(document.activeElement);
}

export class ArenaRenderer3d {
    private renderer: T.WebGLRenderer;
    private scene = new T.Scene();
    readonly tracers = new Tracers3d(this.scene);
    readonly overlay3d = new TacticalOverlay3d(this.scene);
    readonly strategy: StrategicLayer;
    private entryEdges = new T.Group();
    private edgeMaterials: T.LineDashedMaterial[] = [];
    private objectiveMarkers: ObjectiveMarkers3d;
    private commanderPulses: CommanderPulses3d;
    private emplacements = new Emplacements3d(this.scene);
    private camera = new T.PerspectiveCamera(28, 1, .3, 24000);
    lights: BattlefieldLight;
    smoke: SmokeSystem;
    gore!: GoreSystem;
    private standees: Standees;
    private hi3dSoldiers: Hi3dSoldiers25d;
    private weatherPrecip: WeatherPrecip3d;
    private eldritch?: EldritchVisuals;
    private dread = 0;
    private post = new PostFx();
    private terrain: ReturnType<typeof createTerrain>;
    private target = new T.Vector3();
    private goal = new T.Vector3();
    private distance = 158;
    private desired = 158;
    private held = new Set<string>();
    private balls: T.InstancedMesh;
    private matrix = new T.Matrix4();
    get mapSheet() { return this.strategy.sheet; }
    private gestures!: CameraGestures;
    private rightPanChecker: () => boolean = () => false;
    private quality = 0;
    private slowSamples = 0;
    private mobile = matchMedia('(pointer:coarse)').matches || (navigator.maxTouchPoints > 0 && Math.min(innerWidth, innerHeight) <= 600);
    private tmpDir = new T.Vector3();
    private tmpVec = new T.Vector3();
    /** 最近一次手动操作镜头的时间（毫秒），自动导播在此后一段时间内让位。 */
    userAt = -1e9;
    get drawCalls() { return this.renderer.info.render.calls; }
    get lighting() { return this.lights.mode; }
    get zoom() { return this.distance; }
    get mobileMode() { return this.mobile; }
    get cameraInfo() { return { distance: this.distance, desired: this.desired, x: fromX(this.target.x), y: fromZ(this.target.z), quality: this.quality, yaw: this.yaw }; }
    private yaw = 0;

    rotateBy(angle: number) {
        this.yaw += angle;
        this.userAt = performance.now();
    }

    setRightPanChecker(fn: () => boolean) {
        this.rightPanChecker = fn;
    }

    cancelTouchGesture(pointerId: number) {
        this.gestures.cancelPointer(pointerId);
    }

    private oriented(x: number, z: number) {
        return { x: x * Math.cos(this.yaw) + z * Math.sin(this.yaw), z: z * Math.cos(this.yaw) - x * Math.sin(this.yaw) };
    }

    /** Camera forward unit vector projected onto the Sim XY ground plane. */
    getForwardGround(): { x: number; y: number } {
        this.camera.getWorldDirection(this.tmpDir);
        const len = Math.hypot(this.tmpDir.x, this.tmpDir.z);
        if (len > 1e-4) return { x: this.tmpDir.x / len, y: this.tmpDir.z / len };
        return { x: -Math.sin(this.yaw), y: -Math.cos(this.yaw) };
    }

    /** Camera right unit vector projected onto the Sim XY ground plane. */
    getRightGround(): { x: number; y: number } {
        const fwd = this.getForwardGround();
        return { x: -fwd.y, y: fwd.x };
    }

    ground(clientX: number, clientY: number) {
        const rect = this.canvas.getBoundingClientRect();
        const nx = (clientX - rect.left) * 2 / Math.max(1, rect.width) - 1;
        const ny = 1 - (clientY - rect.top) * 2 / Math.max(1, rect.height);
        const ray = new T.Raycaster();
        ray.setFromCamera(new T.Vector2(nx, ny), this.camera);
        const hit = new T.Vector3();
        let ok = false;
        for (let i = 0; i < 4; i++) {
            const height = i ? terrainHeight(hit.x, hit.z) : this.target.y;
            const res = ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), -height), hit);
            if (!res) {
                ok = false;
                break;
            }
            ok = true;
        }
        if (!ok || !Number.isFinite(hit.x) || !Number.isFinite(hit.z)) {
            const off = groundOffset(nx, Math.min(0.65, ny), this.distance, Math.max(0.2, rect.width / Math.max(1, rect.height)), this.lighting === 'eldritch_eclipse');
            const p = this.oriented(off.x, off.z);
            return { x: fromX(this.target.x + p.x), y: fromZ(this.target.z + p.z) };
        }
        return { x: fromX(hit.x), y: fromZ(hit.z) };
    }

    panView(dx: number, dz: number) {
        const d = this.oriented(dx, dz);
        this.panTo(this.goal.x + d.x, this.goal.z + d.z);
    }

    get visiblePolygon() {
        return [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([x, y]) => {
            const off = groundOffset(x, y, this.distance, this.camera.aspect, this.lighting === 'eldritch_eclipse'), p = this.oriented(off.x, off.z);
            return { x: fromX(this.target.x + p.x), y: fromZ(this.target.z + p.z) };
        });
    }

    setQuality(low: boolean) {
        this.quality = low ? 3 : 0;
        this.renderer.shadowMap.enabled = !low;
        this.resize();
    }

    observeFps(fps: number) {
        if (!this.mobile || this.quality >= 3) return;
        this.slowSamples = fps < 30 ? this.slowSamples + 1 : 0;
        if (this.slowSamples < 4) return;
        this.slowSamples = 0;
        this.quality++;
        if (this.quality === 1) this.renderer.shadowMap.enabled = false;
        else if (this.quality === 2) this.smoke.reduceParticles();
        else this.resize();
    }

    private constructor(private canvas: HTMLCanvasElement, soldierProgress?: LoadingProgress) {
        this.renderer = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
        this.renderer.shadowMap.enabled = true;
        // r187 folds the former PCFSoftShadowMap into its filtered PCF implementation.
        this.renderer.shadowMap.type = T.PCFShadowMap;
        this.renderer.toneMapping = T.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.09;
        this.renderer.info.autoReset = false;
        this.lights = new BattlefieldLight(this.scene);
        this.terrain = createTerrain(this.scene);
        this.standees = new Standees(this.scene, this.renderer.capabilities.maxTextureSize, soldierProgress);
        this.hi3dSoldiers = new Hi3dSoldiers25d(this.scene);
        this.weatherPrecip = new WeatherPrecip3d(this.scene);
        this.smoke = new SmokeSystem(this.scene, this.lights);
        this.balls = new T.InstancedMesh(new T.IcosahedronGeometry(.18, 1), new T.MeshStandardMaterial({ color: 0x24282e, metalness: .70, roughness: .32 }), 320);
        this.strategy = new StrategicLayer(this.scene);
        this.objectiveMarkers = new ObjectiveMarkers3d(this.scene);
        this.commanderPulses = new CommanderPulses3d(this.scene);
        this.balls.count = 0;
        this.balls.frustumCulled = false;
        this.scene.add(this.balls);
        this.scene.add(this.entryEdges);
        this.resize();
        this.desired = this.distance = Math.min(300, Math.max(190, 330 / this.camera.aspect));
        this.controls();
        new ResizeObserver(() => this.resize()).observe(canvas);
    }

    static async create(canvas: HTMLCanvasElement, onProgress?: LoadingProgress) {
        const tasks = { terrain: 0, soldiers: 0, smoke: 0, gore: 0 };
        function update(task: keyof typeof tasks, fraction: number, label: string) {
            tasks[task] = Math.max(tasks[task], fraction);
            onProgress?.(tasks.terrain * 0.25 + tasks.soldiers * 0.40 + tasks.smoke * 0.20 + tasks.gore * 0.15, label);
        }
        const arena = new ArenaRenderer3d(canvas, (f, msg) => update('soldiers', f * 0.98, msg));
        await Promise.all([
            arena.terrain.load({ Tree, TreePreset }, (f, msg) => update('terrain', f, msg)),
            arena.standees.ready.then(() => update('soldiers', 1, '各团旗号与军服已核验')),
            arena.hi3dSoldiers.ready,
            arena.emplacements.ready,
            arena.smoke.ready.then(() => update('smoke', 1, '黑火药烟幕图版已就绪')),
            GoreSystem.create(arena.scene, arena.lights).then(gore => {
                arena.gore = gore;
                update('gore', 1, '战场伤亡图版已就绪');
            }),
        ]);
        // Keep 3D grass shells rendering after terrain chunks & props, without hiding ground blood pools beneath grass roots
        arena.scene.traverse(obj => {
            const mesh = obj as T.Mesh;
            const mat = mesh.material as T.Material | undefined;
            if (mat && typeof mat.customProgramCacheKey === 'function' && mat.customProgramCacheKey() === 'hd2d-shell-fluffy-pixel-grass-v1') {
                mat.depthWrite = false;
                mesh.renderOrder = 1;
            }
        });
        return arena;
    }

    private resize() {
        const w = Math.max(1, this.canvas.clientWidth), h = Math.max(1, this.canvas.clientHeight);
        const dpr = Math.min(window.devicePixelRatio, this.mobile ? 1.25 : 1.5, 1700 / Math.max(w, h)) * (this.quality >= 3 ? .7 : 1);
        this.renderer.setPixelRatio(dpr);
        this.renderer.setSize(w, h, false);
        this.post.size(Math.floor(w * dpr), Math.floor(h * dpr));
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
    }

    screen(x: number, y: number, height = 3) {
        const sx = toX(x), sz = toZ(y);
        return new T.Vector3(sx, terrainHeight(sx, sz) + height, sz).project(this.camera);
    }

    /** Camera near-plane clipped projection: returns visible=false if behind the camera or outside clip depth.
     *  For elevated overhead banners (height >= 3.0), automatically respects top / top-right HUD safe margins. */
    projectSafe(x: number, y: number, height = 0.18) {
        const sx = toX(x), sz = toZ(y), sy = terrainHeight(sx, sz) + height;
        this.camera.getWorldDirection(this.tmpDir);
        this.tmpVec.set(sx - this.camera.position.x, sy - this.camera.position.y, sz - this.camera.position.z);
        const forwardDepth = this.tmpVec.dot(this.tmpDir);
        const projected = this.tmpVec.set(sx, sy, sz).project(this.camera);
        let visible = forwardDepth > this.camera.near + 0.1 && projected.z >= -1 && projected.z <= 1;

        if (visible && height >= 3.0) {
            const w = Math.max(1, this.canvas.clientWidth);
            const h = Math.max(1, this.canvas.clientHeight);
            const px = (1 + projected.x) * w * 0.5;
            const py = (1 - projected.y) * h * 0.5;
            // 右上角音乐条 & 顶栏 HUD 安全区避让，防止头顶兵牌压在 HUD 下方
            const topSafe = px > w - 340 ? 104 : 74;
            if (py < 18) {
                visible = false;
            } else if (py < topSafe) {
                projected.y = 1 - (topSafe * 2) / h;
            }
        }

        return { x: projected.x, y: projected.y, z: projected.z, visible };
    }

    canvasRect(): DOMRect {
        return this.canvas.getBoundingClientRect();
    }

    panTo(x: number, z: number) {
        const halfW = (WIDTH * SCALE) / 2;
        const halfH = (HEIGHT * SCALE) / 2;
        this.goal.set(T.MathUtils.clamp(x, -halfW, halfW), 0, T.MathUtils.clamp(z, -halfH, halfH));
    }

    private limitZoom(d: number) {
        const aspect = Math.max(0.4, this.camera.aspect || 1);
        const full = Math.max(920, (WIDTH * SCALE * 2.65) / aspect, HEIGHT * SCALE * 2.05);
        return T.MathUtils.clamp(d, 28, full);
    }

    zoomTo(d: number) { this.desired = this.limitZoom(d); }
    zoomBy(factor: number) { this.userAt = performance.now(); this.zoomTo(this.desired * factor); }
    viewPoint(x: number, y: number) { this.userAt = performance.now(); this.focus(x, y); }
    /** 自动导播：平滑推到模拟坐标 (x,y)。 */
    focus(x: number, y: number, d?: number) { this.panTo(toX(x), toZ(y)); if (d) this.zoomTo(d); }
    entryCamera(x: number, y: number, d = 130) { this.focus(x, y, d); this.target.copy(this.goal); this.distance = this.desired; this.userAt = -1e9; }
    home(world: SimWorld) { const p = world.frontline(); this.panTo(toX(p.x), toZ(p.y)); }
    setLighting(mode: Lighting) { this.lights.set(mode); this.standees.rim.value.copy(this.lights.rim); }

    /** 新一局：地形随地图种子重建，清空残留。 */
    private rebuildEdges() {
        for (const child of [...this.entryEdges.children]) {
            const edge = child as T.Line<T.BufferGeometry, T.LineDashedMaterial>;
            edge.geometry.dispose(); edge.material.dispose(); this.entryEdges.remove(edge);
        }
        this.edgeMaterials = [];
        for (const x of [0, WIDTH]) {
            const sx = toX(x), points = Array.from({ length: 65 }, (_, i) => {
                const z = toZ(HEIGHT * i / 64); return new T.Vector3(sx, terrainHeight(sx, z) + .12, z);
            });
            const geometry = new T.BufferGeometry().setFromPoints(points);
            // 极淡暖羊皮纸棕边界线，消除左上角裸露白虚线 Demo 感
            const material = new T.LineDashedMaterial({ color: 0x5c4c36, dashSize: 2.2, gapSize: 2.4, transparent: true, opacity: .14 });
            this.edgeMaterials.push(material);
            this.entryEdges.add(new T.Line(geometry, material).computeLineDistances());
        }
    }

    /** 在 3D 战场地面触发统帅敕令扩张光环（默认复古暖金，持续 ~1.4s 自动消散）。 */
    spawnCommanderPulse(x: number, y: number, colorHex = 0xc9a354) {
        this.commanderPulses.spawn(x, y, colorHex);
    }

    getVisualObstacles() { return this.terrain.getVisualObstacles(); }

    reset(targetLayout = layout) {
        this.eldritch?.reset();
        this.dread = 0;
        this.yaw = 0;
        this.held.clear();
        this.terrain.rebuild(targetLayout);
        this.rebuildEdges();
        this.objectiveMarkers.rebuild(targetLayout.objectives);
        this.commanderPulses.reset();
        this.emplacements.reset();
        this.hi3dSoldiers.reset();
        this.gore.reset();
        this.smoke.reset();
        this.tracers.reset();
        this.overlay3d.reset();
        this.overlay3d.setLayout(targetLayout);
        this.lights.reset();
        this.balls.count = 0;
        this.panTo(0, 0);
        this.target.copy(this.goal);
        this.desired = this.limitZoom(this.desired);
        this.distance = this.limitZoom(this.distance);
    }

    advanceEffects(w: SimWorld, dt: number) { this.gore.update(dt); this.smoke.update(w.ended ? [] : w.units, dt); }
    events(w: SimWorld) {
        this.tracers.observe(w, this.smoke);
        for (const e of w.events) {
            const raw = e as { type: string; x?: number; y?: number; color?: number; faction?: number };
            if (raw.type === 'commanderOrder' && typeof raw.x === 'number' && typeof raw.y === 'number') {
                const defaultCol = raw.faction === 1 ? 0x9c322c : 0xc9a354;
                this.spawnCommanderPulse(raw.x, raw.y, typeof raw.color === 'number' ? raw.color : defaultCol);
                continue;
            }
            if (e.type === 'eldritchWave') {
                (this.eldritch ??= new EldritchVisuals(this.scene)).event(e, w.tick);
                continue;
            }
            if (e.type === 'impact' || e.type === 'burst' || e.type === 'shell') {
                this.terrain.damageBuildingsNear(toX(e.x), toZ(e.y), e.type === 'burst' ? 12.5 : 9.5);
            }
            this.gore.event(e);
            this.smoke.event(e);
        }
    }

    private controls() {
        const c = this.canvas, touch = () => { this.userAt = performance.now(); };
        this.gestures = new CameraGestures(c, {
            distance: () => this.desired,
            eclipse: () => this.lighting === 'eldritch_eclipse',
            clampZoom: d => this.limitZoom(d),
            zoom: d => this.zoomTo(d),
            touch,
            rotate: angle => this.rotateBy(angle),
            move: (dx, dz) => this.panView(dx, dz),
            canRightPan: () => this.rightPanChecker(),
            isBlocked: () => isBattleInputBlocked(),
        });
        const keys = ['q', 'e', 'w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'];
        window.addEventListener('keydown', e => {
            if (isBattleInputBlocked(e.target)) {
                this.held.clear();
                return;
            }
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            const k = e.key.toLowerCase();
            if (keys.includes(k)) {
                e.preventDefault();
                this.held.add(k);
                touch();
            }
        });
        window.addEventListener('keyup', e => this.held.delete(e.key.toLowerCase()));
        window.addEventListener('blur', () => this.held.clear());
    }

    render(w: SimWorld, realDt: number, dt: number, alpha: number) {
        const inputBlocked = isBattleInputBlocked();
        if (inputBlocked) {
            this.held.clear();
            this.goal.copy(this.target);
            this.desired = this.distance;
        }
        // 边界虚线仅在部署期且拉远镜头时极轻显现，近景下几乎隐形
        const edgeFade = T.MathUtils.smoothstep(this.distance, 210, 380) * 0.14;
        this.entryEdges.visible = w.tick < w.deployEnd && edgeFade > 0.008;
        if (this.entryEdges.visible) {
            for (const m of this.edgeMaterials) m.opacity = edgeFade;
        }
        if (!inputBlocked) this.gestures.update(realDt);
        const key = (a: string, b: string) => Number(this.held.has(a) || this.held.has(b));
        const step = this.distance * .68 * realDt;
        if (this.held.has('q') || this.held.has('e')) this.rotateBy((Number(this.held.has('e')) - Number(this.held.has('q'))) * realDt);
        if (this.held.size) this.panView((key('d', 'arrowright') - key('a', 'arrowleft')) * step, (key('s', 'arrowdown') - key('w', 'arrowup')) * step);
        const smooth = inputBlocked ? 0 : 1 - Math.exp(-realDt * (performance.now() - this.userAt < 1500 ? 11 : 2.6));
        this.distance = T.MathUtils.lerp(this.distance, this.desired, smooth);
        this.target.lerp(this.goal, smooth);
        this.target.y = terrainHeight(this.target.x, this.target.z);
        const elevation = viewElevation(this.distance, this.lighting === 'eldritch_eclipse');
        this.camera.position.copy(this.target);
        this.camera.position.y += this.distance * Math.sin(elevation) + this.tracers.cameraKick(this.target.x, this.target.z, this.distance, w.tick + alpha);
        this.camera.position.z += this.distance * Math.cos(elevation) * Math.cos(this.yaw);
        this.camera.position.x += this.distance * Math.cos(elevation) * Math.sin(this.yaw);
        this.camera.lookAt(this.target);
        this.camera.updateMatrixWorld();
        this.terrain.updateView(this.target.x, this.target.z, this.distance, this.camera.aspect, this.yaw);
        this.terrain.wind.value += dt;
        this.lights.update(this.target, this.distance, this.camera.aspect, dt);
        this.weatherPrecip.update(this.target, realDt, this.lights.activePreset, w.layout.biome, this.distance);
        this.strategy.update(w, this.distance, realDt, this.canvas.clientHeight, performance.now());
        const soldierFade = this.strategy.soldierOpacity;
        this.objectiveMarkers.update(w, realDt, soldierFade);
        this.commanderPulses.update(realDt);
        this.emplacements.update(w, alpha, this.yaw, soldierFade);
        this.smoke.setDistant(1 - soldierFade);
        const useHi3dSoldiers = this.hi3dSoldiers.isLoaded;
        if (useHi3dSoldiers) {
            this.standees.mesh.visible = this.standees.ao.visible = false;
            this.hi3dSoldiers.draw(w.units, w.companies, w.tick, alpha, this.yaw, soldierFade, this.emplacements.lastFlashes, this.terrain.getRampartSlots());
            this.gore.setExternalCorpseCount(this.hi3dSoldiers.settledCorpseCount);
        } else {
            this.standees.mesh.visible = this.standees.ao.visible = soldierFade > .005;
            const spriteMaterial = this.standees.mesh.material as T.Material;
            if (spriteMaterial.transparent !== (soldierFade < .995)) { spriteMaterial.transparent = soldierFade < .995; spriteMaterial.needsUpdate = true; }
            spriteMaterial.opacity = soldierFade;
            spriteMaterial.alphaTest = .45 * soldierFade;
            (this.standees.ao.material as T.Material).opacity = soldierFade;
            if (this.standees.mesh.visible) this.standees.draw(w.units, w.companies, w.tick, alpha, this.emplacements.has3dCannons, this.emplacements.handlesCannonCrew);
        }
        if (w.hasEldritch) {
            (this.eldritch ??= new EldritchVisuals(this.scene)).draw(w, alpha, soldierFade > .05);
            this.dread = T.MathUtils.damp(this.dread, w.eldritchDread, 2.2, realDt);
        }
        this.advanceEffects(w, dt);
        this.balls.count = Math.min(w.rounds.length, this.balls.instanceMatrix.count);
        for (let i = 0; i < this.balls.count; i++) {
            const p = roundPosition(w.rounds[i], alpha), x = toX(p.x), z = toZ(p.y);
            this.balls.setMatrixAt(i, this.matrix.makeTranslation(x, terrainHeight(x, z) + p.h, z));
        }
        for (const s of this.tracers.resting) {
            if (this.balls.count >= this.balls.instanceMatrix.count) break;
            this.balls.setMatrixAt(this.balls.count++, this.matrix.makeTranslation(s.p.x, s.p.y, s.p.z));
        }
        this.tracers.draw(w.tick, alpha, this.canvas.clientWidth, this.canvas.clientHeight, this.distance, this.camera);
        upload(this.balls.instanceMatrix, this.balls.count);
        this.renderer.info.reset();
        this.post.draw(this.renderer, this.strategy.full ? this.strategy.overview : this.scene, this.camera, this.dread);
    }
}
