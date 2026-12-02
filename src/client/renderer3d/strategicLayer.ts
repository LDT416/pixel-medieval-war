import * as T from 'three';
import { FONT_LATIN_DISPLAY, FONT_UI } from '../ui/fonts';
import type { SimWorld } from '../../sim/world';
import type { Company } from '../../sim/arenaTypes';
import type { UnitView } from '../../sim/formationSnapshot';
import { toX, toZ, terrainHeight, SCALE } from './terrain3d';
import { LogisticsView } from './logisticsView';
import { armyInk, frontLine, paintMap } from './campaignMap';

const cap = 512, columns = 10;
type Marker = {
    key: string;
    x: number;
    y: number;
    f: number;
    symbol: number;
    alive: number;
    peak: number;
    morale: number;
    status: number;
    gx: number;
    gy: number;
    alpha: number;
    intent: boolean;
    selected?: boolean;
};

export interface BannerHitTarget {
    key: string;
    cx: number;
    cy: number;
    halfW: number;
    halfH: number;
}

export interface BannerProjector {
    zoom: number;
    projectSafe: (x: number, y: number, height?: number) => { x: number; y: number; z: number; visible: boolean };
    canvasRect: () => DOMRect;
}

type BannerPoolEntry = {
    el: HTMLDivElement;
    groupEl: HTMLSpanElement;
    iconEl: HTMLSpanElement;
    nameEl: HTMLSpanElement;
    tagEl: HTMLSpanElement;
    hpFill: HTMLSpanElement;
    moraleFill: HTMLSpanElement;
};

function flagAtlas() {
    const canvas = document.createElement('canvas');
    canvas.width = columns * 64;
    canvas.height = 3 * 40;
    const c = canvas.getContext('2d')!;
    for (let f = 0; f < 3; f++) for (let s = 0; s < columns; s++) {
        const x = s * 64, y = f * 40;
        c.fillStyle = '#333329'; c.fillRect(x + 1, y + 1, 62, 38);
        c.fillStyle = armyInk[f]; c.fillRect(x + 3, y + 3, 58, 34);
        c.strokeStyle = '#e8d6a2'; c.lineWidth = 1; c.strokeRect(x + 5.5, y + 5.5, 53, 29);
        c.strokeStyle = c.fillStyle = '#f4e7c6'; c.lineWidth = 2.3;
        if (s <= 1 || s === 3) {
            c.beginPath(); c.moveTo(x + 21, y + 26); c.lineTo(x + 43, y + 12);
            if (s !== 1) { c.moveTo(x + 21, y + 12); c.lineTo(x + 43, y + 26); }
            c.stroke();
        }
        if (s === 2) { c.beginPath(); c.arc(x + 32, y + 19, 5, 0, Math.PI * 2); c.fill(); }
        if (s === 3) {
            c.beginPath(); c.moveTo(x + 26, y + 8); c.lineTo(x + 28, y + 4);
            c.lineTo(x + 32, y + 8); c.lineTo(x + 36, y + 4); c.lineTo(x + 38, y + 8);
            c.closePath(); c.fill();
        }
        if (s >= 4) {
            c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `bold 17px ${FONT_LATIN_DISPLAY}`;
            c.fillText(['HQ', 'I', 'II', 'III', '✉', '▤'][s - 4], x + 32, y + 20);
        }
    }
    const t = new T.CanvasTexture(canvas);
    t.colorSpace = T.SRGBColorSpace;
    t.minFilter = t.magFilter = T.LinearFilter;
    return t;
}

function makeFlags() {
    const g = new T.PlaneGeometry(1, 1);
    const attr = (name: string, n: number) => {
        const a = new T.InstancedBufferAttribute(new Float32Array(cap * n), n).setUsage(T.DynamicDrawUsage);
        g.setAttribute(name, a);
        return a;
    };
    const anchor = attr('aAnchor', 4), info = attr('aInfo', 4), state = attr('aState', 2);
    const uniforms = { atlas: { value: flagAtlas() }, clock: { value: 0 }, fade: { value: 0 }, middle: { value: 0 } };
    const material = new T.ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        vertexShader: `attribute vec4 aAnchor,aInfo;attribute vec2 aState;uniform float clock,middle;
        varying vec2 v;varying vec4 info;varying float state;varying float blend;varying float selected;
        void main(){v=uv;info=aInfo;selected=step(9.5,aState.x);state=aState.x-selected*10.;blend=aState.y;vec2 p=position.xy;float broken=step(2.5,state)*step(state,3.5);
        p=mat2(1.,broken*.22,-broken*.22,1.)*p;
        vec4 view=modelViewMatrix*vec4(aAnchor.xyz,1.);
        p.x+=state==2.?sin(clock*16.+aAnchor.x)*.055:0.;
        float scaleBoost=1.+selected*.18;
        view.xy+=vec2(p.x*1.56,p.y*(1.+middle))*aAnchor.w*scaleBoost;
        view.y+=middle*aAnchor.w*(.6+.8*aInfo.z);gl_Position=projectionMatrix*view;}`,
        fragmentShader: `uniform sampler2D atlas;uniform float clock,fade,middle;varying vec2 v;varying vec4 info;varying float state;varying float blend;varying float selected;
        void main(){vec3 ink;float alpha=fade*blend;vec2 q=v;float pole=middle*.46;
        if(v.y<pole){if(abs(v.x-.08)>.024)discard;gl_FragColor=vec4(.43,.35,.22,alpha);return;}
        q.y=(v.y-pole)/(1.-pole);
        if(q.y<.16){float strength=q.y>.08?info.z:info.w;ink=q.y>.08?vec3(.85,.76,.51):mix(vec3(.64,.27,.16),vec3(.44,.66,.40),info.w);if(v.x>strength)ink=vec3(.19,.21,.18);}
        else{vec2 local=vec2(v.x,(q.y-.16)/.84);vec2 uv=vec2((info.x+local.x)/10.,(2.-info.y+local.y)/3.);ink=texture2D(atlas,uv).rgb;
        if(state==1. && (local.x<.17||local.x>.83) && (local.y<.18||local.y>.82))ink=vec3(1.,.82,.47);
        if(state==3.)ink=mix(ink,vec3(.85,.19,.12),.18+.2*sin(clock*8.));
        if(state==2. && local.x>.78 && abs(local.y-.52)<(.96-local.x))ink=vec3(1.,.8,.35);
        if(state==4. && local.x>.76 && min(abs(local.y-(local.x-.76)*3.-.23),abs(local.y+(local.x-.76)*3.-.76))<.045)ink=vec3(1.,.87,.66);
        if(selected>.5 && (local.x<.09||local.x>.91||local.y<.11||local.y>.89))ink=vec3(1.,.86,.44);}
        gl_FragColor=vec4(ink,alpha);#include <colorspace_fragment>
        }`.replace(';#include', ';\n#include'),
    });
    const mesh = new T.InstancedMesh(g, material, cap);
    mesh.count = 0; mesh.frustumCulled = false; mesh.renderOrder = 25;
    return { mesh, anchor, info, state, uniforms };
}

function unitSymbol(kind: Company['kind'], staff: boolean) {
    return staff ? 4 : kind === 'cuirassier' ? 1 : kind === 'field_cannon' ? 2 : kind === 'guard_grenadier' ? 3 : 0;
}

function markerFromCompanies(key: string, comps: Company[], selected: boolean): Marker {
    let alive = 0, peak = 0, xSum = 0, ySum = 0, gxSum = 0, gySum = 0, moraleSum = 0;
    for (const c of comps) {
        alive += c.alive;
        peak += c.peak;
        const w = Math.max(1, c.alive);
        xSum += c.x * w; ySum += c.y * w;
        gxSum += c.gx * w; gySum += c.gy * w;
        moraleSum += c.morale * w;
    }
    const weight = comps.reduce((s, c) => s + Math.max(1, c.alive), 0) || 1;
    const ref = comps.find(c => c.alive > 0 && c.status !== 'gone') ?? comps[0];
    const allRout = comps.every(c => c.status === 'rout' || c.status === 'gone' || c.alive === 0);
    const anyEngaged = comps.some(c => c.engaged);
    const anyCharge = comps.some(c => c.order === 'charge' || c.order === 'assault');
    const anySquare = comps.some(c => c.formation === 'square');
    const intent = comps.some(c => c.order === 'advance' || c.order === 'charge' || c.order === 'assault');
    return {
        key,
        x: xSum / weight,
        y: ySum / weight,
        gx: gxSum / weight,
        gy: gySum / weight,
        f: ref.line === 7 && ref.faction === 1 ? 2 : ref.faction,
        symbol: unitSymbol(ref.kind, ref.line === 5),
        alive,
        peak,
        morale: moraleSum / weight,
        status: allRout ? 3 : anyEngaged ? 4 : anyCharge ? 2 : anySquare ? 1 : 0,
        alpha: 1,
        intent,
        selected,
    };
}

function kindBadgeChar(kind: UnitView['kind'], staff: boolean): string {
    if (staff) return '♛';
    switch (kind) {
        case 'guard_grenadier': return '★';
        case 'cuirassier': return '♞';
        case 'field_cannon': return '✹';
        default: return '⚑';
    }
}

export class StrategicLayer {
    readonly overview = new T.Scene();
    private logistics: LogisticsView;
    readonly sheet = document.createElement('canvas');
    private flags = makeFlags();
    private group = new T.Group();
    private plane: T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>;
    private arrows: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>;
    private arrowPos = new Float32Array(cap * 42 * 3);
    private arrowColor = new Float32Array(cap * 42 * 3);
    private front: number[] = [];
    private targetFront: number[] = [];
    private nextTick = -1;
    private nextPaint = 0;
    private prevLayout: SimWorld['layout'] | undefined;
    private gain = 0;
    private paper = 0;

    private selectedKeys: ReadonlySet<string> = new Set();
    private bannerPool = new Map<string, BannerPoolEntry>();
    private hitTargets: BannerHitTarget[] = [];

    constructor(private scene: T.Scene) {
        this.logistics = new LogisticsView(scene);
        this.sheet.width = 1024; this.sheet.height = 512;
        const tex = new T.CanvasTexture(this.sheet); tex.colorSpace = T.SRGBColorSpace;
        const mat = new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, side: T.DoubleSide, toneMapped: false, fog: false });
        this.plane = new T.Mesh(new T.PlaneGeometry(1, 1), mat);
        this.plane.rotation.x = -Math.PI / 2; this.plane.position.y = 14.5; this.plane.renderOrder = 20;
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.BufferAttribute(this.arrowPos, 3).setUsage(T.DynamicDrawUsage));
        g.setAttribute('color', new T.BufferAttribute(this.arrowColor, 3).setUsage(T.DynamicDrawUsage));
        this.arrows = new T.Mesh(g, new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide, transparent: true, depthWrite: false, depthTest: false }));
        this.arrows.frustumCulled = false; this.arrows.renderOrder = 22;
        this.group.add(this.plane, this.flags.mesh, this.arrows);
        scene.add(this.group);
        this.overview.background = new T.Color('#b6ad91');
    }

    get full() { return this.paper > .995; }
    get soldierOpacity() { return 1 - this.gain; }

    setSelectedKeys(keys: ReadonlySet<string>) {
        this.selectedKeys = keys;
    }

    getBannerHitTargets(): readonly BannerHitTarget[] {
        return this.hitTargets;
    }

    private gather(w: SimWorld) {
        const out: Marker[] = [], corps = new Map<string, Marker>();

        // 1. Battalion-aggregated unit markers (1:1 match with commandable units)
        if (this.paper < .995) {
            for (const b of w.battalions) {
                const comps = [...b.companies, ...b.skirmishers]
                    .map(id => w.companies[id])
                    .filter(c => c && c.alive > 0 && c.status !== 'gone' && c.x >= 0 && c.x <= w.layout.width);
                if (!comps.length) continue;
                const key = `battalion${b.id}`;
                const m = markerFromCompanies(key, comps, this.selectedKeys.has(key));
                m.alpha = 1 - this.paper;
                out.push(m);
            }
            for (const c of w.companies) {
                if (c.battalion >= 0 || !c.alive || c.status === 'gone' || c.x < 0 || c.x > w.layout.width) continue;
                const key = `company${c.id}`;
                const m = markerFromCompanies(key, [c], this.selectedKeys.has(key));
                m.alpha = 1 - this.paper;
                out.push(m);
            }
        }

        // 2. Strategic corps aggregation when zoomed into paper map overview
        if (this.paper >= .005) {
            for (const c of w.companies) {
                if (!c.alive || c.status === 'gone' || c.x < 0 || c.x > w.layout.width) continue;
                const key = c.faction + '-' + c.sector;
                const group = corps.get(key);
                if (!group) {
                    corps.set(key, {
                        key: 'corps-' + key,
                        x: c.x * c.alive,
                        y: c.y * c.alive,
                        gx: c.gx,
                        gy: c.gy,
                        f: c.line === 7 && c.faction === 1 ? 2 : c.faction,
                        symbol: 5 + c.sector,
                        alive: c.alive,
                        peak: c.peak,
                        morale: c.morale * c.alive,
                        status: 0,
                        alpha: this.paper,
                        intent: false,
                    });
                } else {
                    group.x += c.x * c.alive;
                    group.y += c.y * c.alive;
                    group.morale += c.morale * c.alive;
                    group.alive += c.alive;
                    group.peak += c.peak;
                }
            }
            for (const m of corps.values()) {
                m.x /= Math.max(1, m.alive);
                m.y /= Math.max(1, m.alive);
                m.morale /= Math.max(1, m.alive);
                out.push(m);
            }
        }

        const log = w.logistics;
        if (w.tick > w.deployEnd && this.gain > .005 && this.paper < .995) {
            for (const [symbol, list] of [[8, log.couriers], [9, log.wagons.filter(v => !v.destroyed)]] as const) {
                for (const v of list) {
                    out.push({
                        key: `log-${symbol}-${out.length}`,
                        x: v.x, y: v.y, gx: v.x, gy: v.y,
                        f: v.faction, symbol, alive: 1, peak: 1, morale: 100, status: 0,
                        alpha: this.gain * (1 - this.paper), intent: false,
                    });
                }
            }
        }

        return out;
    }

    private drawArrows(markers: Marker[], d: number, fade: number) {
        let n = 0;
        const vertex = (x: number, z: number, f: number) => {
            this.arrowPos.set([x, 7, z], n * 3);
            this.arrowColor.set(f === 0 ? [.17, .34, .52] : [.58, .26, .19], n * 3);
            n++;
        };
        for (const m of markers) {
            const x = toX(m.x), z = toZ(m.y), dx = (m.gx - m.x) * SCALE, dz = (m.gy - m.y) * SCALE, len = Math.hypot(dx, dz);
            if (!m.intent || len < 3 || m.status === 3 || m.symbol >= 5 || this.paper > .995) continue;
            const ux = dx / len, uz = dz / len, wide = Math.min(d * .0018, len * .065);
            const curve = (t: number) => {
                const bow = Math.sin(t * Math.PI) * Math.min(len * .12, 5) * (m.f ? 1 : -1);
                return [x + dx * t - uz * bow, z + dz * t + ux * bow];
            };
            for (let j = 0; j < 5; j++) {
                const a = curve(j * .17), b = curve((j + 1) * .17);
                for (const [p, s] of [[a, 1], [a, -1], [b, 1], [b, 1], [a, -1], [b, -1]] as [number[], number][]) {
                    vertex(p[0] - uz * wide * s, p[1] + ux * wide * s, m.f);
                }
            }
            const b = curve(.85);
            vertex(b[0] - uz * wide * 3, b[1] + ux * wide * 3, m.f);
            vertex(b[0] + uz * wide * 3, b[1] - ux * wide * 3, m.f);
            vertex(x + dx, z + dz, m.f);
        }
        const g = this.arrows.geometry;
        g.setDrawRange(0, n);
        g.attributes.position.needsUpdate = g.attributes.color.needsUpdate = true;
        this.arrows.material.opacity = .6 * fade * (1 - this.paper);
        this.arrows.visible = n > 0;
    }

    update(w: SimWorld, d: number, dt: number, viewHeight: number, now: number) {
        const ease = (a: number, b: number) => a + (Math.sign(b - a) * Math.min(Math.abs(b - a), dt / .3));
        this.gain = ease(this.gain, d >= 520 ? 1 : 0);
        this.paper = ease(this.paper, d >= 920 ? 1 : 0);
        this.logistics.update(w, w.tick < w.deployEnd ? 0 : 1 - this.gain);
        const middle = Math.min(1, Math.max(0, (d - 80) / 20)), fade = Math.max(middle, this.gain);
        if (this.prevLayout !== w.layout) { this.prevLayout = w.layout; this.front = []; this.nextTick = -1; this.nextPaint = 0; }
        if (w.tick >= this.nextTick) {
            this.targetFront = frontLine(w);
            if (!this.front.length) this.front = [...this.targetFront];
            this.nextTick = w.tick + 60;
        }
        for (let i = 0; i < this.front.length; i++) this.front[i] += (this.targetFront[i] - this.front[i]) * (1 - Math.exp(-dt * 2));
        if (now >= this.nextPaint) {
            paintMap(this.sheet, w.layout, this.front, true);
            this.plane.material.map!.needsUpdate = true;
            this.nextPaint = now + (this.paper ? 240 : 900);
        }
        this.plane.scale.set(w.layout.width * SCALE, w.layout.height * SCALE, 1);
        this.plane.material.opacity = this.gain * (.72 + .28 * this.paper);
        this.plane.visible = this.gain > .005;
        const parent = this.full ? this.overview : this.scene;
        if (this.group.parent !== parent) parent.add(this.group);
        this.group.visible = fade > .005;
        if (!this.group.visible) return;
        const flags = this.flags, units = this.gather(w);
        flags.uniforms.clock.value = now * .001;
        flags.uniforms.fade.value = fade;
        flags.uniforms.middle.value = 1 - this.gain;
        const pixels = (1 - this.gain) * 14 + this.gain * (this.paper > .5 ? 27 : 20);
        const size = Math.max(.16, d * pixels * .5 / viewHeight);
        units.slice(0, cap).forEach((m, i) => {
            const x = toX(m.x), z = toZ(m.y);
            flags.anchor.setXYZW(i, x, (this.paper > .5 ? 7 : terrainHeight(x, z) + 2.1), z, size);
            flags.info.setXYZW(i, m.symbol, m.f, m.alive / Math.max(1, m.peak), Math.max(0, Math.min(1, m.morale / 100)));
            flags.state.setXY(i, m.status + (m.selected ? 10 : 0), m.alpha);
        });
        flags.anchor.needsUpdate = flags.info.needsUpdate = flags.state.needsUpdate = true;
        flags.mesh.count = Math.min(cap, units.length);
        this.drawArrows(units, d, this.gain);
    }

    /**
     * Synchronize unified battalion/independent unit banners inside `#labels`,
     * matching bottom unit cards 1:1 by name + control group badge 1~9 + collision avoidance.
     */
    syncUnitBanners(
        host: HTMLElement | null,
        units: readonly UnitView[],
        mapWidth: number,
        projector: BannerProjector,
        selectedKeys: ReadonlySet<string>,
        inspectedKey: string,
        hoveredKey: string,
        groups: ReadonlyMap<number, readonly string[]>,
        hidden: boolean,
    ) {
        this.selectedKeys = selectedKeys;
        this.hitTargets = [];
        if (!host) return;

        if (hidden || projector.zoom >= 330) {
            for (const entry of this.bannerPool.values()) entry.el.style.display = 'none';
            return;
        }

        // Build reverse map key -> group numbers "1 3"
        const groupMap = new Map<string, string>();
        for (const [gid, keys] of groups) {
            for (const k of keys) {
                const prev = groupMap.get(k);
                groupMap.set(k, prev ? `${prev} ${gid}` : String(gid));
            }
        }

        const rect = projector.canvasRect();
        const farMode = projector.zoom >= 205;

        type Candidate = {
            u: UnitView;
            sx: number;
            sy: number;
            w: number;
            h: number;
            priority: number;
            sel: boolean;
            insp: boolean;
            hov: boolean;
            groupText: string;
        };
        const candidates: Candidate[] = [];

        for (const u of units) {
            if (u.condition === 'gone' || u.alive <= 0 || u.x < 0 || u.x > mapWidth) continue;
            const sel = selectedKeys.has(u.key);
            const insp = inspectedKey === u.key;
            const hov = hoveredKey === u.key;
            if (farMode && !sel && !insp && !hov && u.staff) continue;

            const proj = projector.projectSafe(u.x, u.y, 4.6);
            if (!proj.visible || Math.abs(proj.x) > 0.95 || proj.y < -0.78 || proj.y > 0.88) continue;

            const sx = rect.left + (1 + proj.x) * rect.width * 0.5;
            const sy = rect.top + (1 - proj.y) * rect.height * 0.5;
            const groupText = groupMap.get(u.key) ?? '';
            const estW = Math.min(180, Math.max(82, u.name.length * 10.5 + 32 + (groupText ? groupText.length * 9 + 8 : 0)));
            const estH = 24;
            const distCenter2 = proj.x * proj.x + proj.y * proj.y;
            const priority =
                (sel ? 1000 : 0) +
                (insp ? 500 : 0) +
                (hov ? 300 : 0) +
                (u.underFire || u.order === 'charge' || u.order === 'assault' ? 90 : 0) +
                (u.staff ? -60 : 40) -
                distCenter2 * 50;

            candidates.push({ u, sx, sy, w: estW, h: estH, priority, sel, insp, hov, groupText });
        }

        candidates.sort((a, b) => b.priority - a.priority);
        const maxVisible = farMode ? 14 : 26;
        const placed: Array<{ l: number; r: number; t: number; b: number }> = [];
        const activeKeys = new Set<string>();
        const yShifts = [0, -28, -56, 32, -84];

        for (const c of candidates) {
            if (activeKeys.size >= maxVisible && !c.sel && !c.insp && !c.hov) continue;

            let chosenY = c.sy;
            let fits = false;
            for (const dy of yShifts) {
                const top = c.sy + dy - c.h;
                const bottom = c.sy + dy;
                const left = c.sx - c.w * 0.5;
                const right = c.sx + c.w * 0.5;
                if (top < 54 || bottom > rect.height - 96 || left < 8 || right > rect.width - 8) continue;
                const overlaps = placed.some(p => !(right + 6 < p.l || left - 6 > p.r || bottom + 4 < p.t || top - 4 > p.b));
                if (!overlaps) {
                    chosenY = c.sy + dy;
                    placed.push({ l: left, r: right, t: top, b: bottom });
                    fits = true;
                    break;
                }
            }

            if (!fits) {
                if (!c.sel && !c.insp && !c.hov) continue;
                // Keep selected/inspected banner visible even in dense overlap
                const top = Math.max(56, Math.min(rect.height - 120, c.sy - c.h));
                chosenY = top + c.h;
                placed.push({ l: c.sx - c.w * 0.5, r: c.sx + c.w * 0.5, t: top, b: chosenY });
            }

            const key = c.u.key;
            activeKeys.add(key);
            let entry = this.bannerPool.get(key);
            if (!entry) {
                entry = this.createBannerElement(host, key);
                this.bannerPool.set(key, entry);
            }

            const { el, groupEl, iconEl, nameEl, tagEl, hpFill, moraleFill } = entry;
            el.style.display = 'flex';
            el.style.left = `${Math.round(c.sx)}px`;
            el.style.top = `${Math.round(chosenY)}px`;

            const isFrench = c.u.faction === 0;
            const bg = isFrench ? 'rgba(22, 38, 58, 0.88)' : 'rgba(62, 24, 24, 0.88)';
            const border = c.sel || c.insp
                ? '#f4cf72'
                : c.hov
                    ? '#e2bb63'
                    : isFrench
                        ? 'rgba(122, 166, 214, 0.72)'
                        : 'rgba(216, 114, 102, 0.72)';
            el.style.background = bg;
            el.style.borderColor = border;
            el.style.boxShadow = c.sel || c.insp
                ? '0 0 10px rgba(244, 207, 114, 0.45), 0 2px 6px rgba(0, 0, 0, 0.55)'
                : '0 2px 5px rgba(0, 0, 0, 0.45)';
            el.style.transform = `translate(-50%, -100%)${c.sel ? ' scale(1.04)' : ''}`;

            if (c.groupText) {
                groupEl.textContent = c.groupText;
                groupEl.style.display = 'inline-flex';
            } else {
                groupEl.style.display = 'none';
            }

            iconEl.textContent = c.u.variant==='shoggoth_titan'?'◉':c.u.variant==='abyssal_tentacle'?'≋':
                c.u.variant==='deep_one_pack'?'♆':c.u.variant==='silver_guard'?'✦':kindBadgeChar(c.u.kind,c.u.staff);
            nameEl.textContent = c.u.name;

            const tag = c.u.condition === 'rout'
                ? '溃'
                : c.u.formation === 'square'
                    ? '方'
                    : c.u.order === 'charge' || c.u.order === 'assault'
                        ? '冲'
                        : '';
            if (tag) {
                tagEl.textContent = tag;
                tagEl.style.display = 'inline-block';
            } else {
                tagEl.style.display = 'none';
            }

            const hpPct = Math.max(0, Math.min(100, (100 * c.u.alive) / Math.max(1, c.u.peak)));
            const moralePct = Math.max(0, Math.min(100, (100 * c.u.morale) / Math.max(1, c.u.maxMorale)));
            hpFill.style.width = `${hpPct.toFixed(1)}%`;
            moraleFill.style.width = `${moralePct.toFixed(1)}%`;
            moraleFill.style.background = moralePct < 35 ? '#e0634f' : '#e6c678';

            this.hitTargets.push({
                key,
                cx: c.sx,
                cy: chosenY - c.h * 0.5,
                halfW: c.w * 0.5 + 4,
                halfH: c.h * 0.5 + 4,
            });
        }

        for (const [key, entry] of this.bannerPool) {
            if (!activeKeys.has(key)) entry.el.style.display = 'none';
        }
    }

    private createBannerElement(host: HTMLElement, key: string): BannerPoolEntry {
        const el = document.createElement('div');
        el.className = 'r5-unit-banner';
        el.dataset.unitKey = key;
        el.style.cssText = [
            'position:fixed',
            'pointer-events:none',
            'display:flex',
            'flex-direction:column',
            'gap:2px',
            'padding:2px 6px 3px',
            'border:1px solid #bfa065',
            'border-radius:3px',
            'color:#f6ecd4',
            `font:600 11px/1.2 ${FONT_UI}`,
            'white-space:nowrap',
            'user-select:none',
            'will-change:transform,left,top',
        ].join(';');

        const topRow = document.createElement('div');
        topRow.style.cssText = 'display:flex;align-items:center;gap:4px;';

        const groupEl = document.createElement('span');
        groupEl.style.cssText = [
            'position:static',
            'transform:none',
            'display:none',
            'align-items:center',
            'justify-content:center',
            'min-width:14px',
            'height:14px',
            'padding:0 3px',
            'border-radius:2px',
            'background:#d9b563',
            'color:#18201d',
            `font:700 10px/1 ${FONT_LATIN_DISPLAY}`,
        ].join(';');

        const iconEl = document.createElement('span');
        iconEl.style.cssText = 'position:static;transform:none;padding:0;background:none;color:#ebd394;font-size:10px;';

        const nameEl = document.createElement('span');
        nameEl.style.cssText = 'position:static;transform:none;padding:0;background:none;color:#f7edd6;font-size:11px;letter-spacing:0.01em;';

        const tagEl = document.createElement('span');
        tagEl.style.cssText = 'position:static;transform:none;display:none;padding:0 3px;border-radius:2px;background:#ffffff22;color:#ffdf8c;font-size:9px;';

        topRow.append(groupEl, iconEl, nameEl, tagEl);

        const bars = document.createElement('div');
        bars.style.cssText = 'display:flex;flex-direction:column;gap:1px;width:100%;';

        const hpTrack = document.createElement('div');
        hpTrack.style.cssText = 'width:100%;height:2px;background:rgba(0,0,0,0.45);overflow:hidden;';
        const hpFill = document.createElement('span');
        hpFill.style.cssText = 'position:static;transform:none;display:block;height:100%;padding:0;background:#6ec492;';
        hpTrack.append(hpFill);

        const moraleTrack = document.createElement('div');
        moraleTrack.style.cssText = 'width:100%;height:2px;background:rgba(0,0,0,0.45);overflow:hidden;';
        const moraleFill = document.createElement('span');
        moraleFill.style.cssText = 'position:static;transform:none;display:block;height:100%;padding:0;background:#e6c678;';
        moraleTrack.append(moraleFill);

        bars.append(hpTrack, moraleTrack);
        el.append(topRow, bars);
        host.append(el);

        return { el, groupEl, iconEl, nameEl, tagEl, hpFill, moraleFill };
    }
}
