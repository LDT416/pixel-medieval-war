import * as T from 'three';
import type { BattleEvent, Round } from '../../sim/arenaTypes';
import { roundPosition } from '../../sim/combat';
import type { SimWorld } from '../../sim/world';
import { attribute, upload } from './spriteAtlas';
import { toX, toZ, terrainHeight } from './terrain3d';
import type { SmokeSystem } from './smokeSystem3d';

type Mode = 'clear' | 'subtle' | 'off';
type Point = { x: number; y: number; z: number };
/**
 * kind:
 * 0 = 步兵火枪弹道线
 * 1 = 实心弹低平高爆气浪拖尾
 * 2 = 榴弹高抛燃烧引信弧线
 * 3 = 实心弹贴地跳弹擦地尾迹
 * 4 = 近距霰弹扇形金属火雨
 */
type Segment = { a: Point; b: Point; born: number; life: number; kind: number };
type Mark = { p: Point; tick: number; node: HTMLSpanElement };
type Shock = { p: Point; tick: number; power: number; duration: number };

const CAP = 6144;

function position(x: number, y: number, h: number): Point {
    const sx = toX(x);
    const sz = toZ(y);
    return { x: sx, y: terrainHeight(sx, sz) + h, z: sz };
}

/** 当前帧的飞行短划共用一批面向镜头的窄带。 */
export class Tracers3d {
    mode: Mode = 'subtle';
    private maxLength = 0;
    private mesh: T.InstancedMesh;
    private start: T.InstancedBufferAttribute;
    private end: T.InstancedBufferAttribute;
    private style: T.InstancedBufferAttribute;
    private segments: Segment[] = [];
    private previous = new Map<Round, Point>();
    private calibration = new Map<number, { overshoot: boolean }>();
    private labels: Mark[] = [];
    private stored: { p: Point; end: number }[] = [];
    private size = { value: new T.Vector2(1024, 680) };
    private strength = { value: 1 };
    private shocks: Shock[] = [];
    private projection = new T.Vector3();

    constructor(scene: T.Scene) {
        const g = new T.PlaneGeometry(1, 1);
        this.start = attribute(g, 'aStart', CAP, 3);
        this.end = attribute(g, 'aEnd', CAP, 3);
        this.style = attribute(g, 'aTrail', CAP, 3);
        const mat = new T.ShaderMaterial({
            transparent: true,
            depthWrite: false,
            side: T.DoubleSide,
            uniforms: { viewport: this.size, strength: this.strength },
            vertexShader: `
                attribute vec3 aStart, aEnd, aTrail;
                uniform vec2 viewport;
                varying vec2 v;
                varying vec3 style;
                void main() {
                    vec4 a = projectionMatrix * viewMatrix * vec4(aStart, 1.0);
                    vec4 b = projectionMatrix * viewMatrix * vec4(aEnd, 1.0);
                    vec2 d = (b.xy / max(0.01, b.w) - a.xy / max(0.01, a.w)) * viewport;
                    vec2 normal = vec2(-d.y, d.x) / max(length(d), 0.01);
                    gl_Position = mix(a, b, uv.x);
                    float k = aTrail.y;
                    float widthPx = k < 0.5 ? 1.65 : k < 1.5 ? 1.8 : k < 2.5 ? 2.5 : k < 3.5 ? 1.85 : 2.1;
                    gl_Position.xy += normal * (uv.y * 2.0 - 1.0) * widthPx * gl_Position.w / viewport;
                    v = uv;
                    style = aTrail;
                }
            `,
            fragmentShader: `
                uniform float strength;
                varying vec2 v;
                varying vec3 style;
                void main() {
                    float age = style.x;
                    float k = style.y;
                    float radial = 1.0 - smoothstep(0.26, 1.0, abs(v.y * 2.0 - 1.0));
                    float tailFade = pow(clamp(v.x, 0.0, 1.0), 2.5);
                    float alpha = (1.0 - age) * radial;

                    vec3 color;
                    if (k < 0.5) {
                        // 0: 步兵枪弹短划
                        color = vec3(2.2, 1.55, 0.58);
                        alpha *= strength * 0.90;
                    } else if (k < 1.5) {
                        // 1: 实心弹微弱冷灰破风气流丝迹（绝非亮黄直木棍，突出铁球实体与地面撞击尘柱）
                        color = mix(vec3(0.92, 0.93, 0.95), vec3(0.54, 0.57, 0.60), age);
                        alpha *= max(0.20, strength * 0.45) * tailFade * 0.24;
                    } else if (k < 2.5) {
                        // 2: 榴弹灼热燃烧引信火星短尾
                        color = mix(vec3(2.2, 0.98, 0.24), vec3(1.15, 0.24, 0.04), age);
                        alpha *= max(0.55, strength) * tailFade * 0.62;
                    } else if (k < 3.5) {
                        // 3: 实心弹贴地跳弹擦地烟尘拖尾
                        color = mix(vec3(0.82, 0.72, 0.56), vec3(0.42, 0.36, 0.28), age);
                        alpha *= max(0.45, strength) * tailFade * 0.62;
                    } else {
                        // 4: 近距霰弹金属火雨
                        color = mix(vec3(2.7, 1.45, 0.42), vec3(1.3, 0.38, 0.08), age);
                        alpha *= max(0.80, strength) * 0.92;
                    }
                    gl_FragColor = vec4(color, alpha);
                }
            `,
        });
        this.mesh = new T.InstancedMesh(g, mat, CAP);
        this.mesh.count = 0;
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 7;
        scene.add(this.mesh);
    }

    installControl() {
        const nav = document.querySelector<HTMLElement>('#hud nav.controls');
        if (!nav) return;
        const row = document.createElement('div');
        row.className = 'controlrow';
        const button = document.createElement('button');
        button.className = 'labeled';
        button.id = 'tracer-mode';
        const modes: Mode[] = ['clear', 'subtle', 'off'];
        const names = { clear: '清晰', subtle: '写实', off: '关闭' };
        const label = () => {
            button.textContent = '弹道线 · ' + names[this.mode];
        };
        button.onclick = () => {
            this.mode = modes[(modes.indexOf(this.mode) + 1) % modes.length];
            label();
        };
        label();
        row.append(button);
        nav.append(row);
    }

    private line(a: Point, b: Point, tick: number, life: number, kind: number) {
        if (this.mode !== 'off') {
            this.segments.push({ a, b, born: tick, life, kind });
        }
    }

    private pushShock(p: Point, tick: number, power: number, duration: number) {
        if (this.shocks.length > 24) this.shocks.shift();
        this.shocks.push({ p, tick, power, duration });
    }

    private musket(w: SimWorld, e: BattleEvent) {
        const target = w.companies[w.units[e.unitId].company].target;
        const t = w.companies[target];
        if (!t && e.endX === undefined) return;
        const h = Math.imul(e.unitId + 1, 2654435761) ^ Math.imul(w.tick + 1, 2246822519);
        const x = e.endX ?? t.x + ((h & 255) / 255 - 0.5) * 65;
        const y = e.endY ?? t.y + (((h >>> 8) & 255) / 255 - 0.5) * 65;
        const a = position(e.x + e.dx * 12, e.y + e.dy * 12, 1.08);
        const b = position(x, y, e.struck ? 0.9 : 0.12);
        this.line(a, b, w.tick, 3, 0);
    }

    private canister(w: SimWorld, e: BattleEvent) {
        const baseAng = Math.atan2(e.dy, e.dx);
        const rays = 15;
        for (let i = 0; i < rays; i++) {
            const hash = Math.imul(e.unitId + i * 37, 2654435761) ^ Math.imul(w.tick + i, 2246822519);
            const spread = ((i / (rays - 1) - 0.5) * 0.28) + (((hash & 255) / 255 - 0.5) * 0.04);
            const distPx = 220 + ((hash >>> 8) & 255) * 0.55;
            const ang = baseAng + spread;
            const a = position(e.x + e.dx * 18, e.y + e.dy * 18, 0.95);
            const b = position(e.x + Math.cos(ang) * distPx, e.y + Math.sin(ang) * distPx, 0.45 + (((hash >>> 16) & 63) / 63) * 0.65);
            this.line(a, b, w.tick, 4, 4);
        }
    }

    private mark(p: Point, tick: number, overshoot: boolean) {
        const node = document.createElement('span');
        node.className = 'range-callout';
        node.textContent = overshoot ? '↑ 远弹' : '↓ 近弹';
        const host = document.querySelector('#hud');
        if (!host) return;
        if (this.labels.length >= 6) this.labels.shift()!.node.remove();
        node.hidden = true;
        host.append(node);
        this.labels.push({ p, tick, node });
    }

    observe(w: SimWorld, smoke: SmokeSystem) {
        // 将 SimWorld 的风场与天气无侵入同步到硝烟粒子系统
        smoke.setWind?.(w.wind, w.weather);

        const now = w.tick;
        this.segments = this.segments.filter(s => now - s.born < s.life);
        this.stored = this.stored.filter(s => s.end > now);
        this.shocks = this.shocks.filter(s => now - s.tick < s.duration);

        // 统计本 tick 新生成的炮弹，用于准确区分“实心弹 / 榴弹 / 近距霰弹”
        const freshRoundGuns = new Set<number>();
        for (const r of w.rounds) {
            if (!this.previous.has(r)) freshRoundGuns.add(r.gun.id);
        }

        for (const e of w.events) {
            if (e.type === 'tileImpact') {
                const p = position(e.x, e.y, 0.1);
                smoke.bulletImpact?.(p.x, p.y, p.z, !!e.struck);
                continue;
            }
            if (e.type === 'fire' && !e.explosive) {
                this.musket(w, e);
                continue;
            }
            if (e.type === 'fire' && e.explosive) {
                const p = position(e.x, e.y, 0);
                this.pushShock(p, now, 0.24, 6);
                if (!freshRoundGuns.has(e.unitId)) {
                    // 未创建 Round -> 本发是近距霰弹（Canister）
                    this.canister(w, e);
                    smoke.canisterBlast?.(e);
                }
                continue;
            }
            if (e.type === 'burst') {
                const p = position(e.x, e.y, 0.3);
                this.pushShock(p, now, 0.36, 8);
                continue;
            }
            if (e.type === 'impact' || e.type === 'bounce') {
                const p = position(e.x, e.y, 0);
                this.pushShock(p, now, e.type === 'impact' ? 0.14 : 0.08, 4);
                if (e.type === 'impact') {
                    const call = this.calibration.get(e.unitId);
                    if (call) {
                        if (this.mode === 'clear') this.mark(position(e.x, e.y, 1.6), now, call.overshoot);
                        this.calibration.delete(e.unitId);
                    }
                }
            }
        }

        const live = new Set(w.rounds);
        for (const r of this.previous.keys()) {
            if (!live.has(r)) {
                if (!r.shell) {
                    const raw = roundPosition(r);
                    const p = position(raw.x, raw.y, 0.2);
                    this.stored.push({ p, end: now + 120 });
                }
                this.previous.delete(r);
            }
        }

        for (const r of w.rounds) {
            const p = roundPosition(r);
            const next = position(p.x, p.y, p.h);
            const prev = this.previous.get(r);
            if (!prev) {
                const t = w.companies[r.gun.aimTarget];
                if (t && r.gun.shotsOnTarget <= 3) {
                    const error = (r.tx - t.x) * r.dx + (r.ty - t.y) * r.dy;
                    if (Math.abs(error) > 20) this.calibration.set(r.gun.id, { overshoot: error > 0 });
                }
            } else if (r.shell) {
                if (r.landed) {
                    smoke.shellFuse?.(next.x, next.y, next.z);
                } else {
                    // 高抛榴弹：极短促燃烧引信火星微尾 + 碎火星（绝不形成长条黄木棍与小白珠串）
                    this.line(prev, next, now, 3, 2);
                    smoke.shellTrail?.(next.x, next.y, next.z, next.x - prev.x, next.y - prev.y, next.z - prev.z);
                }
            } else {
                const bouncing = r.age > r.duration;
                this.line(prev, next, now, bouncing ? 3 : 2, bouncing ? 3 : 1);
                if (bouncing) smoke.roundSkim?.(next.x, next.y, next.z, r.dx, r.dy);
            }
            this.previous.set(r, next);
        }

        if (this.segments.length > CAP) {
            this.segments.splice(0, this.segments.length - CAP);
        }
    }

    draw(tick: number, alpha: number, width: number, height: number, zoom: number, camera: T.Camera) {
        const time = tick + alpha;
        this.size.value.set(width, height);
        this.strength.value = this.mode === 'subtle' ? 0.42 : 1;

        let n = 0;
        if (this.mode !== 'off' && zoom <= 340) {
            for (const s of this.segments) {
                if (n >= CAP) break;
                const age = (time - s.born) / s.life;
                if (age >= 1) continue;
                const dx = s.b.x - s.a.x;
                const dy = s.b.y - s.a.y;
                const dz = s.b.z - s.a.z;
                const distance = Math.hypot(dx, dy, dz);
                if (distance < 0.0001) continue;

                const isMusket = s.kind === 0;
                const isCanister = s.kind === 4;
                const head = isMusket || isCanister ? Math.max(0.2, Math.min(1, age * 1.35)) : 1;
                const trailWorldLen = isMusket ? 0.5 : isCanister ? 1.85 : s.kind === 2 ? 1.15 : s.kind === 3 ? 1.05 : 0.85;
                const tail = Math.max(0, head - trailWorldLen / distance);

                this.start.setXYZ(n, s.a.x + dx * tail, s.a.y + dy * tail, s.a.z + dz * tail);
                this.end.setXYZ(n, s.a.x + dx * head, s.a.y + dy * head, s.a.z + dz * head);
                this.maxLength = Math.max(this.maxLength, distance * (head - tail));
                this.style.setXYZ(n, age, s.kind, 0);
                n++;
            }
        }
        this.mesh.count = n;
        this.mesh.visible = n > 0;
        for (const a of [this.start, this.end, this.style]) upload(a, n);

        const placed: { x: number; y: number }[] = [];
        this.labels = this.labels.filter(m => {
            if (time - m.tick > 42) {
                m.node.remove();
                return false;
            }
            const p = this.projection.set(m.p.x, m.p.y, m.p.z).project(camera);
            m.node.hidden = zoom > 300 || this.mode !== 'clear' || Math.abs(p.x) > 1 || Math.abs(p.y) > 1 || Math.abs(p.z) > 1;
            if (!m.node.hidden) {
                const x = (p.x + 1) * width * 0.5;
                let y = (1 - p.y) * height * 0.5;
                while (placed.some(t => Math.abs(t.x - x) < 48 && Math.abs(t.y - y) < 16)) y -= 16;
                placed.push({ x, y });
                m.node.style.left = (x / width) * 100 + '%';
                m.node.style.top = (y / height) * 100 + '%';
                m.node.style.opacity = String(Math.min(1, (42 - time + m.tick) / 12));
            }
            return true;
        });
    }

    cameraKick(x: number, z: number, zoom: number, tick: number) {
        if (!this.shocks.length || zoom >= 260) return 0;
        const zoomAtten = T.MathUtils.clamp(1 - (zoom - 60) / 220, 0.25, 1.0);
        let total = 0;
        for (const s of this.shocks) {
            const age = tick - s.tick;
            if (age < 0 || age >= s.duration) continue;
            const d = Math.hypot(s.p.x - x, s.p.z - z);
            if (d > 85) continue;
            const distAtten = 1 / (1 + (d / 28) * (d / 28));
            const wave = Math.cos(age * 2.9) * Math.exp(-age * 0.42) * (1 - age / s.duration);
            total += s.power * distAtten * zoomAtten * wave;
        }
        return T.MathUtils.clamp(total, -0.52, 0.52);
    }

    get resting() {
        return this.stored;
    }

    get stats() {
        return {
            segments: this.mesh.count,
            drawCalls: Number(this.mesh.visible),
            mode: this.mode,
            maxLength: this.maxLength,
        };
    }

    reset() {
        this.maxLength = 0;
        this.segments = [];
        this.previous.clear();
        this.calibration.clear();
        this.stored = [];
        this.shocks = [];
        for (const l of this.labels) l.node.remove();
        this.labels = [];
        this.mesh.count = 0;
        this.mesh.visible = false;
    }
}
