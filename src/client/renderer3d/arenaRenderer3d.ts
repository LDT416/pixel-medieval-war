import type { LoadingProgress } from '../ui/loadingProgress';
import { EldritchVisuals } from './eldritchVisuals';
import { StrategicLayer } from './strategicLayer';
import { TacticalOverlay3d } from './tacticalOverlay3d';
import { CameraGestures, groundOffset, viewElevation } from './cameraGestures';
import { WIDTH, HEIGHT, layout } from '../../sim/maps';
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

    /** Camera near-plane clipped projection: returns visible=false if behind the camera or outside clip depth. */
    projectSafe(x: number, y: number, height = 0.18) {
        const sx = toX(x), sz = toZ(y), sy = terrainHeight(sx, sz) + height;
        this.camera.getWorldDirection(this.tmpDir);
        this.tmpVec.set(sx - this.camera.position.x, sy - this.camera.position.y, sz - this.camera.position.z);
        const forwardDepth = this.tmpVec.dot(this.tmpDir);
        const projected = this.tmpVec.set(sx, sy, sz).project(this.camera);
        const visible = forwardDepth > this.camera.near + 0.1 && projected.z >= -1 && projected.z <= 1;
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
        for (const x of [0, WIDTH]) {
            const sx = toX(x), points = Array.from({ length: 65 }, (_, i) => {
                const z = toZ(HEIGHT * i / 64); return new T.Vector3(sx, terrainHeight(sx, z) + .12, z);
            });
            const geometry = new T.BufferGeometry().setFromPoints(points);
            const material = new T.LineDashedMaterial({ color: 0xd8caaa, dashSize: 2, gapSize: 1.8, transparent: true, opacity: .65 });
            this.entryEdges.add(new T.Line(geometry, material).computeLineDistances());
        }
    }

    getVisualObstacles() { return this.terrain.getVisualObstacles(); }

    reset(targetLayout = layout) {
        this.eldritch?.reset();
        this.dread = 0;
        this.yaw = 0;
        this.held.clear();
        this.terrain.rebuild(targetLayout);
        this.rebuildEdges();
        this.emplacements.reset();
        this.hi3dSoldiers.reset();
        this.gore.reset();
        this.smoke.reset();
        this.tracers.reset();
        this.overlay3d.reset();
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
        this.entryEdges.visible = w.tick < w.deployEnd;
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
