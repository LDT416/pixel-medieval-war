import type { ArenaRenderer3d } from '../renderer3d/arenaRenderer3d';
import { isBattleInputBlocked } from '../renderer3d/arenaRenderer3d';
import type {
    OverlayAttackOrder,
    OverlayFireArc,
    OverlayGhostFormation,
    OverlayMoveOrder,
    OverlaySoldierMarker,
    OverlaySoldierTone,
    OverlayUnitBox,
} from '../renderer3d/tacticalOverlay3d';
import { CANISTER, MUSKET, gunRange } from '../../sim/combat';
import type { Footprint, UnitView } from '../../sim/formationSnapshot';
import type { Command } from '../../sim/commands';
import type { AmmoMode, CommanderOrderId, Company, Faction, Formation } from '../../sim/arenaTypes';
import type { SimWorld } from '../../sim/world';
import { FONT_UI } from '../ui/fonts';
import { unitTypes } from '../../sim/units/unitTypes';
import {
    createInitialCommandSelectionState,
    type CommandActionId,
    type CommandBridge,
    type CommandFeedback,
    type CommandFeedbackListener,
    type CommandSelectionState,
    type CommandStateListener,
    type CommanderOrderSnapshot,
    type SandboxGroundActionEvent,
    type SandboxGroundActionListener,
    type SandboxPlacementTool,
    type SelectKeysOptions,
} from './commandBridge';

type ScreenPoint = { x: number; y: number };
export type UnitOrder = Omit<Command, 'tick' | 'unitKind' | 'units' | 'faction'>;

interface ActiveOrderPath {
    kind: 'move' | 'attack';
    x: number;
    y: number;
    targetKey?: string;
    width: number;
    depth: number;
    ranks?: number;
    files?: number;
    radius?: number;
    facing: number;
    run: boolean;
    charge: boolean;
    at: number;
    arrivedAt?: number;
}

interface FormationSpec {
    ranks: number;
    files: number;
    depthPx: number;
    meters: number;
}

const PX_TO_METERS = 0.16;
const QUICK_FORMATIONS: readonly ('line' | 'column' | 'square' | 'skirmish')[] = ['line', 'column', 'square', 'skirmish'];
const ALL_FORMATIONS: readonly Formation[] = ['line', 'column', 'square', 'skirmish', 'diamond', 'wedge', 'battery'];

function computeFormationSpec(u: Pick<UnitView, 'kind' | 'alive' | 'footprints' | 'formation'>, widthPx: number, companyCount?: number): FormationSpec {
    const alive = Math.max(1, u.alive);
    const meters = Math.max(3, Math.round(widthPx * PX_TO_METERS));

    if (u.kind === 'field_cannon') {
        const guns = Math.max(1, alive);
        return { ranks: 1, files: guns, depthPx: 32, meters };
    }
    if (u.kind === 'cuirassier') {
        const estCols = Math.max(1, Math.round(widthPx / 22));
        const ranks = Math.max(1, Math.min(3, Math.round(alive / estCols)));
        const files = Math.max(1, Math.ceil(alive / ranks));
        return { ranks, files, depthPx: Math.max(32, ranks * 24 + 14), meters };
    }
    if (u.formation === 'skirmish') {
        const ranks = 2;
        const files = Math.max(1, Math.ceil(alive / ranks));
        return { ranks, files, depthPx: 54, meters };
    }
    if (u.formation === 'square') {
        const side = Math.max(2, Math.ceil(alive / 4));
        return { ranks: 4, files: Math.max(4, Math.ceil(side)), depthPx: Math.max(44, widthPx * 0.85), meters };
    }

    const comps = Math.max(1, companyCount ?? u.footprints.length);
    const perCompWidth = Math.max(26, (widthPx - 16 * (comps - 1)) / comps);
    const perCompAlive = Math.max(1, Math.round(alive / comps));
    const ranks = Math.max(2, Math.min(4, Math.round(perCompAlive / (1 + perCompWidth / 13))));
    const files = Math.max(1, Math.ceil(alive / ranks));
    return { ranks, files, depthPx: Math.max(30, (ranks - 1) * 15 + 16), meters };
}

function pointInOrientedBox(px: number, py: number, box: Footprint, pad: number): number {
    const dx = px - box.x;
    const dy = py - box.y;
    const fx = Math.cos(box.heading), fy = Math.sin(box.heading);
    const rx = -fy, ry = fx;
    const lat = Math.abs(dx * rx + dy * ry);
    const dep = Math.abs(dx * fx + dy * fy);
    const hw = box.width * 0.5 + pad;
    const hd = box.depth * 0.5 + pad;
    if (lat <= hw && dep <= hd) {
        return Math.hypot(dx, dy);
    }
    return Infinity;
}

export class CommandController implements CommandBridge {
    private units: UnitView[] = [];
    private worldRef: SimWorld | null = null;
    private state: CommandSelectionState = createInitialCommandSelectionState();
    private sandboxTool: SandboxPlacementTool | null = null;
    private active = false;
    private targetEnemyKey = '';

    private stateListeners = new Set<CommandStateListener>();
    private feedbackListeners = new Set<CommandFeedbackListener>();
    private sandboxListeners = new Set<SandboxGroundActionListener>();

    private paths = new Map<string, ActiveOrderPath>();
    private pendingFiring = new Map<string, boolean>();
    private pendingFireMode = new Map<string, string>();
    private pendingAmmoMode = new Map<string, AmmoMode>();
    private lastSimTick = -1;
    private groupTap = { id: -1, time: 0 };
    private edge = { x: 0, y: 0 };

    private gesture: { start: ScreenPoint; end: ScreenPoint; type: 'box' | 'order' | 'sandbox' } | null = null;
    private sandboxHoverPoint: ScreenPoint | null = null;
    private cancelDrag = false;

    // High-DPR DOM marquee & historical military ruler layer (screen-aligned only, 0 world projection!)
    private screenLayer = document.createElement('div');
    private marqueeEl = document.createElement('div');
    private rulerEl = document.createElement('div');

    private speak(label: string) {
        if (localStorage.getItem('1815-voice') === '1' && 'speechSynthesis' in window) {
            const v = new SpeechSynthesisUtterance(label);
            v.lang = 'zh-CN';
            v.volume = Number(localStorage.getItem('1815-volume') ?? 80) / 100;
            speechSynthesis.cancel();
            speechSynthesis.speak(v);
        }
    }

    constructor(
        private canvas: HTMLCanvasElement,
        private arena: ArenaRenderer3d,
        private send: (u: UnitView, order: UnitOrder) => boolean,
        private getWorld?: () => SimWorld,
    ) {
        this.screenLayer.className = 'r5-selection-layer';
        this.screenLayer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:9;overflow:hidden;';

        this.marqueeEl.className = 'r5-marquee';
        this.marqueeEl.hidden = true;
        this.marqueeEl.style.cssText = [
            'position:fixed',
            'border:1.5px solid #ecc974',
            'background:rgba(236, 201, 116, 0.14)',
            'box-shadow:0 0 0 1px rgba(24, 30, 26, 0.55), inset 0 0 14px rgba(255, 226, 146, 0.16)',
            'border-radius:1px',
            'pointer-events:none',
        ].join(';');

        this.rulerEl.className = 'r5-formation-ruler';
        this.rulerEl.hidden = true;
        this.rulerEl.style.cssText = [
            'position:fixed',
            'padding:4px 10px',
            'background:rgba(18, 26, 24, 0.92)',
            'border:1px solid #caa862',
            'border-radius:3px',
            'box-shadow:0 3px 12px rgba(0, 0, 0, 0.5)',
            'color:#f6e8c8',
            `font:600 12px/1.35 ${FONT_UI}`,
            'letter-spacing:0.03em',
            'white-space:nowrap',
            'pointer-events:none',
            'font-variant-numeric:tabular-nums',
        ].join(';');

        this.screenLayer.append(this.marqueeEl, this.rulerEl);
        document.body.append(this.screenLayer);

        this.arena.setRightPanChecker(() => {
            if (this.state.sandboxEditing) return false;
            if (!this.active) return true;
            return this.currentOwned().length === 0;
        });

        this.installPointers();
        window.addEventListener('keydown', e => this.handleKeyDown(e), true);
    }

    // -------------------------------------------------------------------------
    // CommandBridge Implementation
    // -------------------------------------------------------------------------

    getState(): Readonly<CommandSelectionState> {
        return this.state;
    }

    onStateChange(listener: CommandStateListener): () => void {
        this.stateListeners.add(listener);
        return () => { this.stateListeners.delete(listener); };
    }

    onFeedback(listener: CommandFeedbackListener): () => void {
        this.feedbackListeners.add(listener);
        return () => { this.feedbackListeners.delete(listener); };
    }

    onSandboxGroundAction(listener: SandboxGroundActionListener): () => void {
        this.sandboxListeners.add(listener);
        return () => { this.sandboxListeners.delete(listener); };
    }

    setHoveredKey(key: string): void {
        if (this.state.hoveredKey === key) return;
        this.state = { ...this.state, hoveredKey: key };
        this.emitState();
    }

    selectKeys(keys: Iterable<string>, opts: SelectKeysOptions = {}): void {
        const incoming = [...keys];
        const next = new Set<string>(opts.additive || opts.toggle ? this.state.selectedKeys : []);

        let fallbackInspect = '';
        for (const k of incoming) {
            const u = this.units.find(v => v.key === k);
            if (!u) continue;
            if (!fallbackInspect) fallbackInspect = u.key;
            if (this.isOwned(u)) {
                if (opts.toggle && next.has(k)) next.delete(k);
                else next.add(k);
            } else if (!opts.additive && !opts.toggle) {
                // Clicking an enemy unit inspects it and records it as potential target, clearing owned selection
                this.targetEnemyKey = u.key;
            }
        }

        // Remove units that died/routed from selectedKeys
        for (const k of [...next]) {
            const u = this.units.find(v => v.key === k);
            if (!u || !this.isOwned(u)) next.delete(k);
        }

        let inspectedKey = this.state.inspectedKey;
        if (opts.inspect !== undefined) {
            inspectedKey = opts.inspect ?? '';
        } else if (fallbackInspect) {
            inspectedKey = fallbackInspect;
        } else if (!opts.additive && !opts.toggle) {
            inspectedKey = next.size ? [...next][0] : '';
        } else if (inspectedKey && !this.units.some(u => u.key === inspectedKey)) {
            inspectedKey = next.size ? [...next][0] : '';
        }

        this.state = { ...this.state, selectedKeys: next, inspectedKey };
        this.emitState();

        if (opts.focus) {
            const focusTarget = inspectedKey || (next.size ? [...next][0] : '');
            if (focusTarget) this.focusUnit(focusTarget);
        }
    }

    clearSelection(): void {
        if (!this.state.selectedKeys.size && !this.state.inspectedKey) return;
        this.state = { ...this.state, selectedKeys: new Set<string>(), inspectedKey: '' };
        this.emitState();
    }

    focusUnit(key: string): void {
        const world = this.getWorld?.() ?? this.worldRef;
        const u = this.units.find(v => v.key === key);
        let tx = u?.x;
        let ty = u?.y;
        if (world && u) {
            if (u.unitKind === 'battalion') {
                const bat = world.battalions[u.id];
                const comps = bat ? bat.companies.map(id => world.companies[id]).filter(c => c && c.alive > 0 && c.status !== 'gone') : [];
                if (comps.length) {
                    const tot = comps.reduce((s, c) => s + c.alive, 0) || 1;
                    tx = comps.reduce((s, c) => s + c.x * c.alive, 0) / tot;
                    ty = comps.reduce((s, c) => s + c.y * c.alive, 0) / tot;
                }
            } else {
                const comp = world.companies[u.id];
                if (comp && comp.alive > 0 && comp.status !== 'gone') {
                    tx = comp.x;
                    ty = comp.y;
                }
            }
        }
        if (tx === undefined || ty === undefined) return;
        this.arena.userAt = performance.now();
        this.arena.focus(tx, ty, Math.min(155, Math.max(92, this.arena.zoom)));
    }

    setActiveSide(side: Faction): void {
        if (this.state.activeSide === side) return;
        this.state = {
            ...this.state,
            activeSide: side,
            selectedKeys: new Set<string>(),
            inspectedKey: '',
        };
        this.emitState();
    }

    assignGroup(groupNumber: number, keys?: Iterable<string>): void {
        if (groupNumber < 1 || groupNumber > 9) return;
        const source = keys ? [...keys] : [...this.state.selectedKeys];
        const valid = source.filter(k => {
            const u = this.units.find(v => v.key === k);
            return u && this.isOwned(u);
        });
        const nextGroups = new Map(this.state.groups);
        if (valid.length) nextGroups.set(groupNumber, valid);
        else nextGroups.delete(groupNumber);
        this.state = { ...this.state, groups: nextGroups };
        this.emitState();
        this.emitFeedback({ ok: true, message: valid.length ? `已编入第 ${groupNumber} 队（${valid.length} 支）` : `已清空第 ${groupNumber} 队` });
    }

    selectGroup(groupNumber: number, focus = false): void {
        const members = this.state.groups.get(groupNumber);
        if (!members?.length) return;
        const aliveKeys = members.filter(k => {
            const u = this.units.find(v => v.key === k);
            return u && this.isOwned(u);
        });
        if (!aliveKeys.length) return;
        this.selectKeys(aliveKeys, { inspect: aliveKeys[0] });
        if (focus) {
            const picked = aliveKeys.map(k => this.units.find(v => v.key === k)!).filter(Boolean);
            if (picked.length) {
                const cx = picked.reduce((s, u) => s + u.x, 0) / picked.length;
                const cy = picked.reduce((s, u) => s + u.y, 0) / picked.length;
                this.arena.userAt = performance.now();
                this.arena.focus(cx, cy);
            }
        }
    }

    setSandboxTool(tool: SandboxPlacementTool | null): void {
        this.sandboxTool = tool ? { ...tool } : null;
        const nextEditing = this.sandboxTool !== null;
        this.canvas.classList.toggle('sandbox-place', tool?.mode === 'place');
        this.canvas.classList.toggle('sandbox-erase', tool?.mode === 'erase');
        if (!nextEditing) {
            this.sandboxHoverPoint = null;
            if (this.gesture?.type === 'sandbox') {
                this.gesture = null;
                this.updateScreenUI();
            }
        }
        if (this.state.sandboxEditing !== nextEditing) {
            this.state = { ...this.state, sandboxEditing: nextEditing };
            this.emitState();
        }
    }

    getSandboxTool(): SandboxPlacementTool | null {
        return this.sandboxTool ? { ...this.sandboxTool } : null;
    }

    setControllableSides(sides: Faction[]): void {
        const activeSide = sides.includes(this.state.activeSide) ? this.state.activeSide : (sides[0] ?? 0);
        this.state = {
            ...this.state,
            controllableSides: [...sides],
            activeSide,
        };
        this.emitState();
    }

    setRunningMode(running: boolean): void {
        if (this.state.runningMode === running) return;
        this.state = { ...this.state, runningMode: running };
        this.emitState();
    }

    setBattleActive(active: boolean): void {
        this.active = active;
        if (this.state.battleActive === active) return;
        this.state = { ...this.state, battleActive: active };
        this.emitState();
    }

    getUnits(): readonly UnitView[] {
        return this.units;
    }

    isActive(): boolean {
        return this.active;
    }

    getCommanderOrderSnapshot(): CommanderOrderSnapshot | null {
        const world = this.getWorld?.() ?? this.worldRef;
        if (!world) return null;
        const side = this.state.activeSide;
        return {
            tick: world.tick,
            faction: side,
            orders: world.commanderOrders[side],
            broken: world.broken[side],
            ended: world.ended || world.winner !== null,
            canIssue: this.active && !this.state.sandboxEditing && this.state.controllableSides.includes(side),
        };
    }

    issueCommanderOrder(orderId: CommanderOrderId): boolean {
        const world = this.getWorld?.() ?? this.worldRef;
        if (!world || !this.active || this.state.sandboxEditing) return false;
        const side = this.state.activeSide;
        if (!this.state.controllableSides.includes(side)) {
            this.emitFeedback({ ok: false, action: orderId, message: '当前仅观战模式，无法发动统帅敕令', tick: world.tick });
            return false;
        }
        const res = world.issueCommanderOrder(side, orderId);
        if (!res.ok) {
            this.emitFeedback({ ok: false, action: orderId, message: res.reason ?? '敕令尚未就绪', tick: world.tick });
            return false;
        }
        const voiceMap: Record<CommanderOrderId, string> = {
            rally_cry: '帝国鹰旗，重整军心',
            grand_charge: '全军总攻，刺刀冲锋',
            grand_battery: '大炮兵集群，集中轰击',
        };
        const msgMap: Record<CommanderOrderId, string> = {
            rally_cry: '已发动【帝国鹰旗 · 重整军心】！范围友军重整入列、士气大振',
            grand_charge: '已发动【全军总攻 · 刺刀冲锋鼓点】！步骑提速 +20%，白刃威力 +25%',
            grand_battery: '已发动【大炮兵集群 · 集中轰击】！炮兵装填缩减 35%，散布缩小 20%',
        };
        this.speak(voiceMap[orderId]);
        this.emitFeedback({ ok: true, action: orderId, message: msgMap[orderId], tick: world.tick });
        this.emitState();
        return true;
    }

    private isInteractive(): boolean {
        return this.active || this.state.sandboxEditing;
    }

    executeAction(actionId: CommandActionId): boolean {
        const selected = this.currentOwned();
        if (!selected.length) {
            this.emitFeedback({ ok: false, action: actionId, message: '请先选择己方部队' });
            return false;
        }

        let anySuccess = false;
        const tick = this.worldRef?.tick;

        if (actionId === 'run' || actionId === 'toggleRun') {
            const nextRun = !this.state.runningMode;
            this.setRunningMode(nextRun);
            this.speak(nextRun ? '跑步前进' : '常速行军');
            // Also update any currently marching move paths with the new run stance
            for (const u of selected) {
                const p = this.paths.get(u.key);
                if (p && p.kind === 'move' && p.arrivedAt === undefined) {
                    this.issueOrder(u, { kind: 'move', x: p.x, y: p.y, facing: p.facing, width: p.width, run: nextRun });
                }
            }
            this.emitFeedback({ ok: true, action: actionId, message: nextRun ? '已切换：急行军（跑步）' : '已切换：常速行军', tick });
            return true;
        }

        if (actionId === 'charge') {
            const target = this.findNearestOrLockedEnemy(selected);
            if (!target) {
                this.emitFeedback({ ok: false, action: actionId, message: '未发现可冲锋敌军', tick });
                return false;
            }
            this.speak('全军冲锋');
            for (const u of selected) {
                if (u.kind === 'field_cannon' || u.staff) continue;
                if (this.issueOrder(u, { kind: 'charge', target: target.id, targetKind: target.unitKind })) {
                    anySuccess = true;
                }
            }
            this.emitFeedback({
                ok: anySuccess,
                action: actionId,
                message: anySuccess ? `向 ${target.name} 发起冲锋` : '选定单位无法执行冲锋（火炮/参谋无法冲锋）',
                tick,
            });
            return anySuccess;
        }

        if (ALL_FORMATIONS.includes(actionId as Formation)) {
            const form = actionId as Formation;
            for (const u of selected) {
                if (!unitTypes[u.kind].formation.allowed.includes(form)) continue;
                if (this.issueOrder(u, { kind: 'formation', formation: form })) anySuccess = true;
            }
            const labelMap: Record<string, string> = {
                line: '横队', column: '纵队', square: '方阵', skirmish: '散兵',
                diamond: '菱形骑阵', wedge: '楔形冲锋阵', battery: '炮列展开',
            };
            if (anySuccess) this.speak(labelMap[form] ?? form);
            this.emitFeedback({
                ok: anySuccess,
                action: actionId,
                message: anySuccess ? `变阵：${labelMap[form] ?? form}` : `当前兵种不支持${labelMap[form] ?? form}`,
                tick,
            });
            return anySuccess;
        }

        if (actionId === 'limber' || actionId === 'unlimber' || actionId === 'toggleLimber') {
            for (const u of selected) {
                if (u.kind !== 'field_cannon') continue;
                const kind = actionId === 'toggleLimber' ? (u.limbered ? 'unlimber' : 'limber') : actionId;
                if (this.issueOrder(u, { kind })) anySuccess = true;
            }
            this.emitFeedback({
                ok: anySuccess,
                action: actionId,
                message: anySuccess ? '炮兵挂/解车指令已下达' : '需要选中炮兵单位',
                tick,
            });
            return anySuccess;
        }

        if (actionId === 'halt' || actionId === 'hold') {
            this.speak('停止待命');
            for (const u of selected) {
                if (this.issueOrder(u, { kind: actionId })) anySuccess = true;
            }
            this.emitFeedback({ ok: anySuccess, action: actionId, message: '部队已停止待命', tick });
            return anySuccess;
        }

        if (actionId === 'ammoAuto' || actionId === 'ammoRound' || actionId === 'ammoScatter' || actionId === 'ammoShell') {
            const ammoMap: Record<'ammoAuto' | 'ammoRound' | 'ammoScatter' | 'ammoShell', AmmoMode> = {
                ammoAuto: 'auto',
                ammoRound: 'round',
                ammoScatter: 'scatter',
                ammoShell: 'shell',
            };
            const labelMap: Record<AmmoMode, string> = {
                auto: '自动选弹',
                round: '实心铁球弹',
                scatter: '葡萄霰弹',
                shell: '爆破榴弹',
            };
            const ammoMode = ammoMap[actionId];
            for (const u of selected) {
                if (u.kind !== 'field_cannon') continue;
                if (this.issueOrder(u, { kind: 'ammoMode', ammoMode })) {
                    this.pendingAmmoMode.set(u.key, ammoMode);
                    u.ammoMode = ammoMode;
                    anySuccess = true;
                }
            }
            if (anySuccess) this.speak(`切换${labelMap[ammoMode]}`);
            this.emitFeedback({
                ok: anySuccess,
                action: actionId,
                message: anySuccess ? `炮兵弹种切换：${labelMap[ammoMode]}` : '需要选中炮兵单位',
                tick,
            });
            if (anySuccess) this.emitState();
            return anySuccess;
        }

        if (actionId === 'fire' || actionId === 'fireAtWill' || actionId === 'holdFire' || actionId === 'volley' || actionId === 'platoonFire' || actionId === 'rankFire') {
            let anyEnabled = false;
            for (const u of selected) {
                if (u.maxAmmo <= 0) continue;
                const currentFiring = this.pendingFiring.get(u.key) ?? u.firing;
                const mode = actionId === 'fire'
                    ? (currentFiring ? 'holdFire' : 'free')
                    : actionId === 'fireAtWill'
                        ? 'free'
                        : actionId === 'platoonFire'
                            ? 'platoon'
                            : actionId === 'rankFire'
                                ? 'rank'
                                : actionId;
                if (this.issueOrder(u, { kind: 'fireMode', fireMode: mode })) {
                    const nextFiring = mode !== 'holdFire';
                    if (nextFiring) anyEnabled = true;
                    this.pendingFiring.set(u.key, nextFiring);
                    this.pendingFireMode.set(u.key, mode);
                    u.firing = nextFiring;
                    u.fireAtWill = nextFiring;
                    u.fireMode = mode;
                    anySuccess = true;
                }
            }
            const msg = actionId === 'holdFire'
                ? '严禁开火：保留弹药待命'
                : actionId === 'volley'
                    ? '军官口令齐射：全营整排齐射'
                    : actionId === 'platoonFire'
                        ? '军官口令齐射：排/列波次轮射'
                        : actionId === 'rankFire'
                            ? '军官口令齐射：逐列波次轮射'
                            : actionId === 'fire'
                                ? (anyEnabled ? '个体自由开火：按个人射界独立射击' : '严禁开火：保留弹药待命')
                                : '个体自由开火：按个人射界独立射击';
            if (anySuccess && (actionId === 'volley' || actionId === 'platoonFire')) {
                this.speak(actionId === 'volley' ? '准备齐射' : '轮番射击');
            }
            this.emitFeedback({ ok: anySuccess, action: actionId, message: anySuccess ? msg : '当前所选单位无远程火力', tick });
            if (anySuccess) this.emitState();
            return anySuccess;
        }

        if (actionId === 'withdraw') {
            this.speak('有序后撤');
            const maxW = this.worldRef?.layout.width ?? 16000;
            for (const u of selected) {
                const retreatX = Math.max(40, Math.min(maxW - 40, u.x + (u.faction ? 350 : -350)));
                if (this.issueOrder(u, { kind: 'retreat', x: retreatX, y: u.y, run: this.state.runningMode })) anySuccess = true;
            }
            this.emitFeedback({ ok: anySuccess, action: actionId, message: '部队正在有序后撤', tick });
            return anySuccess;
        }

        if (actionId === 'rally') {
            for (const u of selected) {
                if (this.issueOrder(u, { kind: 'hold' })) anySuccess = true;
            }
            this.emitFeedback({ ok: anySuccess, action: actionId, message: '尝试整队重整士气', tick });
            return anySuccess;
        }

        if (actionId === 'face') {
            const target = this.findNearestOrLockedEnemy(selected);
            if (!target) return false;
            for (const u of selected) {
                const ang = Math.atan2(target.y - u.y, target.x - u.x);
                if (this.issueOrder(u, { kind: 'face', facing: ang })) anySuccess = true;
            }
            this.emitFeedback({ ok: anySuccess, action: actionId, message: '转向迎敌方向', tick });
            return anySuccess;
        }

        return false;
    }

    // -------------------------------------------------------------------------
    // Lifecycle & Arena Integration
    // -------------------------------------------------------------------------

    reset(sides: Faction[], active = true) {
        this.active = active;
        if (!active) this.units = [];
        this.paths.clear();
        this.pendingFiring.clear();
        this.pendingFireMode.clear();
        this.pendingAmmoMode.clear();
        this.lastSimTick = -1;
        this.edge = { x: 0, y: 0 };
        this.gesture = null;
        this.sandboxHoverPoint = null;
        this.targetEnemyKey = '';
        this.state = createInitialCommandSelectionState({
            activeSide: sides[0] ?? 0,
            controllableSides: [...sides],
            runningMode: false,
            battleActive: active,
            sandboxEditing: this.sandboxTool !== null,
        });
        this.updateScreenUI();
        this.emitState();
    }

    update(units: UnitView[], world?: SimWorld) {
        this.units = units;
        if (world) {
            this.worldRef = world;
            if (world.tick !== this.lastSimTick) {
                this.lastSimTick = world.tick;
                this.pendingFiring.clear();
                this.pendingFireMode.clear();
                this.pendingAmmoMode.clear();
            } else if (this.pendingFiring.size > 0 || this.pendingFireMode.size > 0 || this.pendingAmmoMode.size > 0) {
                for (const u of this.units) {
                    const pending = this.pendingFiring.get(u.key);
                    if (pending !== undefined) {
                        u.firing = pending;
                        u.fireAtWill = pending;
                    }
                    const pf = this.pendingFireMode.get(u.key);
                    if (pf !== undefined) u.fireMode = pf;
                    const pa = this.pendingAmmoMode.get(u.key);
                    if (pa !== undefined) u.ammoMode = pa;
                }
            }
        }
        if (!this.active) return;

        // Prune dead/gone units from active selection
        let changed = false;
        const nextSel = new Set<string>();
        for (const k of this.state.selectedKeys) {
            const u = units.find(v => v.key === k);
            if (u && this.isOwned(u)) nextSel.add(k);
            else changed = true;
        }
        let nextInspect = this.state.inspectedKey;
        if (nextInspect && !units.some(u => u.key === nextInspect && u.condition !== 'gone')) {
            nextInspect = nextSel.size ? [...nextSel][0] : '';
            changed = true;
        }

        if (changed) {
            this.state = { ...this.state, selectedKeys: nextSel, inspectedKey: nextInspect };
            this.emitState();
        }
    }

    edgePan(dt: number) {
        if (this.state.controllableSides.length && (this.edge.x || this.edge.y) && !isBattleInputBlocked()) {
            this.arena.panView(this.edge.x * this.arena.zoom * dt * .6, this.edge.y * this.arena.zoom * dt * .6);
        }
    }

    /** Push complete 3D ground graphics state into TacticalOverlay3d before post-processing render. */
    syncOverlay(nowMs = performance.now()) {
        if (!this.isInteractive()) {
            this.arena.overlay3d.reset();
            this.marqueeEl.hidden = true;
            this.rulerEl.hidden = true;
            return;
        }
        if (this.state.sandboxEditing && this.sandboxTool && this.sandboxTool.mode !== 'select') {
            const world = this.getWorld?.() ?? this.worldRef;
            const artMaxRange = world ? gunRange(world) : 2200;
            const sandboxGhost = this.computeSandboxGhost();
            const sandboxFireArcs: OverlayFireArc[] = [];
            const pushArc = (
                kind: UnitView['kind'],
                variant: UnitView['variant'],
                x: number,
                y: number,
                heading: number,
                frontWidth: number,
                formation: string,
                preview: boolean,
                limbered: boolean,
            ) => {
                const arc = this.buildFireArc(kind, variant, x, y, heading, frontWidth, formation, artMaxRange, preview, limbered);
                if (arc) sandboxFireArcs.push(arc);
            };
            // 已部署的炮兵常显射界，鼠标附近的已部署步兵也即时显示全正面射界
            const hoverPt = this.sandboxHoverPoint ? this.arena.ground(this.sandboxHoverPoint.x, this.sandboxHoverPoint.y) : null;
            for (const u of this.units) {
                if (u.condition === 'gone' || u.alive <= 0) continue;
                const nearHover = !!hoverPt && Math.hypot(u.x - hoverPt.x, u.y - hoverPt.y) <= Math.max(130, u.width * 0.65);
                if (u.kind === 'field_cannon' || nearHover) {
                    const geom = this.computeFireArcGeometry(u, world);
                    pushArc(u.kind, u.variant, geom.x, geom.y, u.heading, geom.frontWidth, u.formation, nearHover, u.limbered);
                }
            }
            // 当前正在摆放的虚影单位实时显示高亮全正面射界（含炮兵霰弹/远射与步兵火枪/贴脸高伤区）
            if (sandboxGhost && this.sandboxTool.mode === 'place') {
                const ghostFormation = this.sandboxTool.kind === 'field_cannon'
                    ? 'battery'
                    : (this.sandboxTool.variant === 'voltigeur' || this.sandboxTool.variant === 'rifles')
                        ? 'skirmish'
                        : 'line';
                pushArc(
                    this.sandboxTool.kind,
                    this.sandboxTool.variant ?? null,
                    sandboxGhost.x,
                    sandboxGhost.y,
                    sandboxGhost.facing,
                    sandboxGhost.width,
                    ghostFormation,
                    true,
                    false,
                );
            }
            this.arena.overlay3d.update({
                units: [],
                moveOrders: [],
                attackOrders: [],
                ghosts: [],
                sandboxGhost,
                fireArcs: sandboxFireArcs,
            }, nowMs, this.arena.zoom);
            this.updateScreenUI();
            return;
        }

        const world = this.getWorld?.() ?? this.worldRef;
        const overlayUnits: OverlayUnitBox[] = [];
        const soldierMarkers: OverlaySoldierMarker[] = [];
        const activeAttackTargets = new Set<string>();

        for (const p of this.paths.values()) {
            if (p.kind === 'attack' && p.targetKey) activeAttackTargets.add(p.targetKey);
        }

        const pushCompanySoldiers = (c: Company | undefined, tone: OverlaySoldierTone) => {
            if (!c || c.alive <= 0 || c.status === 'gone') return;
            for (let i = 0; i < c.members.length; i++) {
                const s = c.members[i];
                if (s.hp <= 0 || s.escaped) continue;
                const radius = s.kind === 'field_cannon' ? 0.92 : s.kind === 'cuirassier' ? 0.56 : 0.34;
                soldierMarkers.push({ x: s.x, y: s.y, radius, tone });
            }
        };

        for (const u of this.units) {
            if (u.condition === 'gone' || u.alive <= 0) continue;
            const selected = this.state.selectedKeys.has(u.key);
            const inspected = this.state.inspectedKey === u.key;
            const hovered = this.state.hoveredKey === u.key;
            const attackTarget = activeAttackTargets.has(u.key);
            if (!selected && !inspected && !hovered && !attackTarget) continue;

            const owned = this.isOwned(u);
            const tone: OverlaySoldierTone =
                owned && inspected ? 'inspected' :
                selected ? 'selected' :
                attackTarget ? 'enemyTarget' :
                !owned && (hovered || inspected) ? 'enemyHover' :
                'hovered';

            if (world) {
                if (u.unitKind === 'battalion') {
                    const bat = world.battalions[u.id];
                    if (bat) {
                        for (const cid of bat.companies) pushCompanySoldiers(world.companies[cid], tone);
                        for (const cid of bat.skirmishers) pushCompanySoldiers(world.companies[cid], tone);
                    }
                } else {
                    pushCompanySoldiers(world.companies[u.id], tone);
                }
            }

            const box = this.computeMainAndSkirmisherBoxes(u, world);
            overlayUnits.push({
                key: u.key,
                faction: u.faction,
                owned,
                selected,
                inspected,
                hovered,
                attackTarget,
                x: box.x,
                y: box.y,
                heading: box.heading,
                width: box.width,
                depth: box.depth,
                skirmishers: box.skirmishers,
            });
        }

        const moveOrders: OverlayMoveOrder[] = [];
        const attackOrders: OverlayAttackOrder[] = [];

        for (const [key, path] of [...this.paths.entries()]) {
            const u = this.units.find(v => v.key === key);
            if (!u || u.condition === 'gone' || u.alive <= 0) {
                this.paths.delete(key);
                continue;
            }
            const age = nowMs - path.at;
            if (path.kind === 'move') {
                if (Math.hypot(u.x - path.x, u.y - path.y) < 25) {
                    path.arrivedAt ??= nowMs;
                }
                if (path.arrivedAt !== undefined && nowMs - path.arrivedAt > 750) {
                    this.paths.delete(key);
                    continue;
                }
                const alpha = path.arrivedAt === undefined ? 1 : Math.max(0, 1 - (nowMs - path.arrivedAt) / 750);
                moveOrders.push({
                    key,
                    fromX: u.x,
                    fromY: u.y,
                    toX: path.x,
                    toY: path.y,
                    facing: path.facing,
                    width: path.width,
                    depth: path.depth,
                    ranks: path.ranks,
                    files: path.files,
                    radius: path.radius,
                    run: path.run,
                    alpha,
                });
            } else {
                const target = path.targetKey ? this.units.find(v => v.key === path.targetKey && v.condition !== 'gone' && v.alive > 0) : undefined;
                if (!target || age > 4200) {
                    this.paths.delete(key);
                    continue;
                }
                const alpha = age > 3400 ? Math.max(0, (4200 - age) / 800) : 1;
                attackOrders.push({
                    key,
                    fromX: u.x,
                    fromY: u.y,
                    toX: target.x,
                    toY: target.y,
                    charge: path.charge,
                    alpha,
                });
            }
        }

        const ghosts: OverlayGhostFormation[] = [];
        const fireArcs: OverlayFireArc[] = [];
        const artMaxRange = world ? gunRange(world) : 2200;

        const pushFireArcFor = (
            kind: UnitView['kind'],
            variant: UnitView['variant'],
            x: number,
            y: number,
            heading: number,
            frontWidth: number,
            formation: string,
            preview: boolean,
            limbered: boolean,
        ) => {
            const arc = this.buildFireArc(kind, variant, x, y, heading, frontWidth, formation, artMaxRange, preview, limbered);
            if (arc) fireArcs.push(arc);
        };

        if (this.state.sandboxEditing) {
            // 沙盒编排模式：所有已摆炮兵常显射界，悬停/选中的已摆步兵同样显示全正面火枪射界与贴脸致命区
            for (const u of this.units) {
                if (u.condition === 'gone' || u.alive <= 0) continue;
                const isSelectedOrHovered = this.state.selectedKeys.has(u.key) || u.key === this.state.hoveredKey;
                if (u.kind === 'field_cannon' || isSelectedOrHovered) {
                    const geom = this.computeFireArcGeometry(u, world);
                    pushFireArcFor(u.kind, u.variant, geom.x, geom.y, u.heading, geom.frontWidth, u.formation, isSelectedOrHovered, u.limbered);
                }
            }
        } else {
            const drawnArcKeys = new Set<string>();
            const selectedOwnedRanged = this.units.filter(
                u => u.condition !== 'gone' && u.alive > 0 && this.state.selectedKeys.has(u.key) && this.isOwned(u) &&
                    (u.kind === 'field_cannon' || u.kind === 'line_infantry' || u.kind === 'guard_grenadier'),
            );
            const showFootArcs = selectedOwnedRanged.filter(u => u.kind !== 'field_cannon').length <= 5;
            for (const u of selectedOwnedRanged) {
                if (u.kind === 'field_cannon' || showFootArcs) {
                    const geom = this.computeFireArcGeometry(u, world);
                    const isHovered = u.key === this.state.hoveredKey;
                    pushFireArcFor(u.kind, u.variant, geom.x, geom.y, u.heading, geom.frontWidth, u.formation, isHovered, u.limbered);
                    drawnArcKeys.add(u.key);
                }
            }
            // 悬停己方远程部队时同样即时预览全正面射界
            if (this.state.hoveredKey && !drawnArcKeys.has(this.state.hoveredKey)) {
                const hu = this.units.find(
                    u => u.key === this.state.hoveredKey && u.condition !== 'gone' && u.alive > 0 && this.isOwned(u) &&
                        (u.kind === 'field_cannon' || u.kind === 'line_infantry' || u.kind === 'guard_grenadier'),
                );
                if (hu) {
                    const geom = this.computeFireArcGeometry(hu, world);
                    pushFireArcFor(hu.kind, hu.variant, geom.x, geom.y, hu.heading, geom.frontWidth, hu.formation, true, hu.limbered);
                }
            }
        }

        if (this.gesture?.type === 'order') {
            const dests = this.computeDragDestinations(this.gesture.start, this.gesture.end);
            const showDragFootArcs = dests.filter(d => d.u.kind === 'line_infantry' || d.u.kind === 'guard_grenadier').length <= 5;
            for (const d of dests) {
                const isArtSwivel = d.u.kind === 'field_cannon' && !d.u.limbered && Math.hypot(d.x - d.u.x, d.y - d.u.y) <= 65;
                const gx = isArtSwivel ? d.u.x : d.x;
                const gy = isArtSwivel ? d.u.y : d.y;
                ghosts.push({
                    x: gx,
                    y: gy,
                    facing: d.facing,
                    width: d.width,
                    depth: d.depth,
                    ranks: d.ranks,
                    files: d.files,
                    radius: d.u.kind === 'field_cannon' ? 0.92 : d.u.kind === 'cuirassier' ? 0.56 : 0.34,
                    faction: d.u.faction,
                });
                if (d.u.kind === 'field_cannon' || (showDragFootArcs && (d.u.kind === 'line_infantry' || d.u.kind === 'guard_grenadier'))) {
                    pushFireArcFor(d.u.kind, d.u.variant, gx, gy, d.facing, d.width, d.u.formation, true, false);
                }
            }
        }

        let sandboxGhost: OverlayGhostFormation | null = null;
        if (this.state.sandboxEditing && this.sandboxTool && this.sandboxTool.mode !== 'select') {
            sandboxGhost = this.computeSandboxGhost();
            if (sandboxGhost && this.sandboxTool.mode === 'place') {
                const ghostFormation = this.sandboxTool.kind === 'field_cannon'
                    ? 'battery'
                    : (this.sandboxTool.variant === 'voltigeur' || this.sandboxTool.variant === 'rifles')
                        ? 'skirmish'
                        : 'line';
                pushFireArcFor(
                    this.sandboxTool.kind,
                    this.sandboxTool.variant ?? null,
                    sandboxGhost.x,
                    sandboxGhost.y,
                    sandboxGhost.facing,
                    sandboxGhost.width,
                    ghostFormation,
                    true,
                    false,
                );
            }
        }

        this.arena.overlay3d.update({
            units: overlayUnits,
            soldierMarkers,
            moveOrders,
            attackOrders,
            ghosts,
            sandboxGhost,
            fireArcs,
        }, nowMs, this.arena.zoom);

        this.updateScreenUI();
    }

    // -------------------------------------------------------------------------
    // Internal Helpers: Ownership, Battalion Box Separation, Picking, Drag Math
    // -------------------------------------------------------------------------

    private emitState() {
        for (const listener of this.stateListeners) listener(this.state);
    }

    private emitFeedback(fb: CommandFeedback) {
        for (const listener of this.feedbackListeners) listener(fb);
    }

    private isOwned(u: UnitView): boolean {
        return this.state.controllableSides.includes(u.faction) &&
            this.state.activeSide === u.faction &&
            u.condition !== 'gone' &&
            u.condition !== 'rout';
    }

    private currentOwned(): UnitView[] {
        return this.units.filter(u => this.state.selectedKeys.has(u.key) && this.isOwned(u));
    }

    private findNearestOrLockedEnemy(selected: readonly UnitView[]): UnitView | undefined {
        const locked = this.units.find(u => u.key === this.targetEnemyKey && u.faction !== this.state.activeSide && u.alive > 0 && u.condition !== 'gone');
        if (locked) return locked;
        const anchor = selected[0];
        return this.units
            .filter(u => u.alive > 0 && u.faction !== this.state.activeSide && u.condition !== 'gone')
            .sort((a, b) => Math.hypot(a.x - anchor.x, a.y - anchor.y) - Math.hypot(b.x - anchor.x, b.y - anchor.y))[0];
    }

    private buildFireArc(
        kind: UnitView['kind'],
        variant: UnitView['variant'],
        x: number,
        y: number,
        heading: number,
        frontWidth: number,
        formation: string,
        artMaxRange: number,
        preview: boolean,
        limbered: boolean,
    ): OverlayFireArc | null {
        const artHalfAngle = 0.48; // ~27.5° per side artillery sector
        const musketHalfAngle = 0.52; // ~30° per side matching individual musket firing cone
        const pointBlankMusket = 300; // 贴脸排枪高伤致命区 (~48m)

        if (kind === 'field_cannon') {
            return {
                x,
                y,
                heading,
                maxRange: artMaxRange,
                canisterRange: CANISTER,
                halfAngleRad: artHalfAngle,
                frontWidth,
                formation: formation || 'battery',
                style: 'artillery',
                preview,
                limbered,
            };
        }
        if (kind === 'line_infantry' || kind === 'guard_grenadier') {
            const maxRange = variant === 'rifles'
                ? Math.round(MUSKET * 1.45)
                : variant === 'voltigeur'
                    ? Math.round(MUSKET * 1.20)
                    : MUSKET;
            return {
                x,
                y,
                heading,
                maxRange,
                canisterRange: pointBlankMusket,
                halfAngleRad: musketHalfAngle,
                frontWidth,
                formation: formation || 'line',
                style: 'musket',
                preview,
                limbered: false,
            };
        }
        return null;
    }

    /**
     * Measure actual lateral frontage span of live soldiers/guns perpendicular to heading so
     * Napoleon: Total War full-frontage firing arcs anchor cleanly from leftmost to rightmost flank.
     */
    private computeFireArcGeometry(u: UnitView, world: SimWorld | null): { x: number; y: number; frontWidth: number } {
        const cosH = Math.cos(u.heading);
        const sinH = Math.sin(u.heading);
        const companies: Company[] = [];

        if (world) {
            if (u.unitKind === 'battalion') {
                const bat = world.battalions[u.id];
                if (bat) {
                    for (const cid of bat.companies) {
                        const c = world.companies[cid];
                        if (c && c.alive > 0 && c.status !== 'gone') companies.push(c);
                    }
                    if (!companies.length) {
                        for (const cid of bat.skirmishers) {
                            const c = world.companies[cid];
                            if (c && c.alive > 0 && c.status !== 'gone') companies.push(c);
                        }
                    }
                }
            } else {
                const c = world.companies[u.id];
                if (c && c.alive > 0 && c.status !== 'gone') companies.push(c);
            }
        }

        let minLat = Infinity;
        let maxLat = -Infinity;
        let minDep = Infinity;
        let maxDep = -Infinity;
        let count = 0;

        for (const c of companies) {
            for (let i = 0; i < c.members.length; i++) {
                const s = c.members[i];
                if (s.hp <= 0 || s.escaped) continue;
                const dx = s.x - u.x;
                const dy = s.y - u.y;
                const lat = -dx * sinH + dy * cosH;
                const dep = dx * cosH + dy * sinH;
                if (lat < minLat) minLat = lat;
                if (lat > maxLat) maxLat = lat;
                if (dep < minDep) minDep = dep;
                if (dep > maxDep) maxDep = dep;
                count++;
            }
        }

        if (count > 0 && Number.isFinite(minLat) && Number.isFinite(maxLat)) {
            const pad = u.kind === 'field_cannon' ? 28 : 14;
            const rawLatSpan = (maxLat - minLat) + pad;
            const midLat = (minLat + maxLat) * 0.5;
            const midDep = (minDep + maxDep) * 0.5;

            if (u.kind === 'field_cannon') {
                const minW = Math.max(24, count * 14);
                const maxW = Math.max(120, Math.min(900, count * 70));
                const frontWidth = Math.max(minW, Math.min(maxW, rawLatSpan));
                return {
                    x: u.x - sinH * midLat,
                    y: u.y + cosH * midLat,
                    frontWidth,
                };
            }

            if (u.formation === 'square') {
                const rawDepSpan = (maxDep - minDep) + pad;
                const avgSide = (rawLatSpan + rawDepSpan) * 0.5;
                const frontWidth = Math.max(36, Math.min(320, avgSide));
                return {
                    x: u.x - sinH * midLat + cosH * midDep,
                    y: u.y + cosH * midLat + sinH * midDep,
                    frontWidth,
                };
            }

            const maxFootW = Math.max(140, Math.min(1100, count * 16));
            const frontWidth = Math.max(24, Math.min(maxFootW, rawLatSpan));
            return {
                x: u.x - sinH * midLat,
                y: u.y + cosH * midLat,
                frontWidth,
            };
        }

        // Fallback to unit footprint frontage or files * spacing
        const spec = computeFormationSpec(u, u.width || 140, this.companyCountOf(u, world));
        const spacing = u.kind === 'field_cannon' ? 26 : u.formation === 'skirmish' ? 18 : 13;
        const estW = u.width > 12 ? u.width : spec.files * spacing;
        const maxFallback = u.kind === 'field_cannon' ? 900 : u.formation === 'square' ? 320 : 1100;
        return {
            x: u.x,
            y: u.y,
            frontWidth: Math.max(24, Math.min(maxFallback, estW)),
        };
    }

    private companyCountOf(u: UnitView, world: SimWorld | null): number {
        if (u.unitKind === 'battalion' && world) {
            const bat = world.battalions[u.id];
            if (bat) return Math.max(1, bat.companies.length);
        }
        return Math.max(1, u.footprints.length);
    }

    /** Separate main battalion companies from forward-deployed skirmisher companies for clean brass selection boxes. */
    private computeMainAndSkirmisherBoxes(u: UnitView, world: SimWorld | null): {
        x: number; y: number; heading: number; width: number; depth: number; skirmishers: Footprint[];
    } {
        if (!u.footprints.length) {
            return { x: u.x, y: u.y, heading: u.heading, width: u.width, depth: u.depth, skirmishers: [] };
        }
        let mainParts: readonly Footprint[] = u.footprints;
        let skirmishers: Footprint[] = [];
        if (u.unitKind === 'battalion' && world) {
            const bat = world.battalions[u.id];
            const lineCount = bat && bat.skirmishers.length
                ? bat.companies.filter(cid => {
                    const c = world.companies[cid];
                    return c && c.alive > 0 && c.status !== 'gone';
                }).length
                : 0;
            if (lineCount > 0 && u.footprints.length > lineCount) {
                mainParts = u.footprints.slice(0, lineCount);
                skirmishers = u.footprints.slice(lineCount);
            }
        }
        if (mainParts.length === 1) {
            const p = mainParts[0];
            return {
                x: p.x,
                y: p.y,
                heading: p.heading,
                width: Math.max(24, p.width),
                depth: Math.max(24, p.depth),
                skirmishers,
            };
        }
        // Keep the primary cohesive cluster around anchor (nearest to u.x, u.y); split detached companies (>380px) into lightweight secondary outlines
        const anchor = [...mainParts].sort((a, b) => Math.hypot(a.x - u.x, a.y - u.y) - Math.hypot(b.x - u.x, b.y - u.y))[0];
        const tightParts: Footprint[] = [];
        for (const p of mainParts) {
            if (Math.hypot(p.x - anchor.x, p.y - anchor.y) <= 380) tightParts.push(p);
            else skirmishers.push(p);
        }
        if (!tightParts.length) tightParts.push(anchor);
        if (tightParts.length === 1) {
            const p = tightParts[0];
            return {
                x: p.x,
                y: p.y,
                heading: p.heading,
                width: Math.max(24, p.width),
                depth: Math.max(24, p.depth),
                skirmishers,
            };
        }
        const hx = tightParts.reduce((s, p) => s + Math.cos(p.heading), 0) / tightParts.length;
        const hy = tightParts.reduce((s, p) => s + Math.sin(p.heading), 0) / tightParts.length;
        const heading = Math.atan2(hy, hx);
        const cosH = Math.cos(heading), sinH = Math.sin(heading);

        let minLat = Infinity, maxLat = -Infinity, minDep = Infinity, maxDep = -Infinity;
        for (const p of tightParts) {
            const dx = p.x - anchor.x, dy = p.y - anchor.y;
            const lat = -dx * sinH + dy * cosH;
            const dep = dx * cosH + dy * sinH;
            const a = p.heading - heading;
            const cos = Math.abs(Math.cos(a)), sin = Math.abs(Math.sin(a));
            const halfW = (p.width * cos + p.depth * sin) * 0.5;
            const halfD = (p.depth * cos + p.width * sin) * 0.5;
            minLat = Math.min(minLat, lat - halfW);
            maxLat = Math.max(maxLat, lat + halfW);
            minDep = Math.min(minDep, dep - halfD);
            maxDep = Math.max(maxDep, dep + halfD);
        }
        const midLat = (minLat + maxLat) * 0.5;
        const midDep = (minDep + maxDep) * 0.5;

        return {
            x: anchor.x - sinH * midLat + cosH * midDep,
            y: anchor.y + cosH * midLat + sinH * midDep,
            heading,
            width: Math.max(24, maxLat - minLat),
            depth: Math.max(24, maxDep - minDep),
            skirmishers,
        };
    }

    /** High-tolerance 3D ground raycast + battalion banner picking across all zoom distances. */
    private pick(clientX: number, clientY: number, preferEnemy = false): UnitView | undefined {
        // 1. Direct banner hit check first (matches unified screen-space unit banners 1:1)
        const banners = this.arena.strategy.getBannerHitTargets();
        for (const b of banners) {
            if (Math.abs(clientX - b.cx) <= b.halfW && Math.abs(clientY - b.cy) <= b.halfH) {
                const hit = this.units.find(u => u.key === b.key && u.condition !== 'gone' && u.alive > 0);
                if (hit && (!preferEnemy || hit.faction !== this.state.activeSide)) return hit;
            }
        }

        // 2. 3D terrain raycast hit against battalion-level and company-level oriented bounding boxes
        const gp = this.arena.ground(clientX, clientY);
        const pad = Math.max(20, Math.min(115, this.arena.zoom * 0.24));
        const world = this.getWorld?.() ?? this.worldRef;

        let bestFriendly: { u: UnitView; dist: number } | undefined;
        let bestEnemy: { u: UnitView; dist: number } | undefined;

        for (const u of this.units) {
            if (u.condition === 'gone' || u.alive <= 0) continue;
            const box = this.computeMainAndSkirmisherBoxes(u, world);
            let hitDist = pointInOrientedBox(gp.x, gp.y, { x: box.x, y: box.y, heading: box.heading, width: box.width, depth: box.depth }, pad);
            if (!Number.isFinite(hitDist)) {
                for (const part of u.footprints) {
                    const d = pointInOrientedBox(gp.x, gp.y, part, pad * 0.75);
                    if (d < hitDist) hitDist = d;
                }
            }
            if (!Number.isFinite(hitDist)) continue;

            if (u.faction === this.state.activeSide) {
                if (!bestFriendly || hitDist < bestFriendly.dist) bestFriendly = { u, dist: hitDist };
            } else {
                if (!bestEnemy || hitDist < bestEnemy.dist) bestEnemy = { u, dist: hitDist };
            }
        }

        if (preferEnemy) return bestEnemy?.u ?? bestFriendly?.u;
        return bestFriendly?.u ?? bestEnemy?.u;
    }

    /**
     * Compute Total War style drag-line destination slots:
     * - Facing normal is strictly derived from camera forward/right ground vectors:
     *   drag screen left -> right => always faces screen forward (dot(normal, camForward) > 0).
     *   drag screen right -> left => always faces reverse (dot(normal, camForward) < 0).
     * - Automatically shrinks spacing & unit width when dragged line is shorter than nominal span,
     *   guaranteeing zero overshoot beyond [A, B].
     */
    private computeDragDestinations(start: ScreenPoint, end: ScreenPoint): Array<{
        u: UnitView; x: number; y: number; facing: number; width: number; depth: number; ranks: number; files: number;
    }> {
        const selected = this.currentOwned();
        if (!selected.length) return [];

        const a = this.arena.ground(start.x, start.y);
        const b = this.arena.ground(end.x, end.y);
        const vx = b.x - a.x, vy = b.y - a.y;
        const length = Math.hypot(vx, vy);
        const world = this.getWorld?.() ?? this.worldRef;
        const maxW = world?.layout.width ?? 16000;
        const maxH = world?.layout.height ?? 8000;

        if (length < 1) {
            return selected.map(u => {
                const spec = computeFormationSpec(u, u.width, this.companyCountOf(u, world));
                return { u, x: b.x, y: b.y, facing: u.heading, width: u.width, depth: spec.depthPx, ranks: spec.ranks, files: spec.files };
            });
        }

        const tx = vx / length, ty = vy / length;
        // Normal perpendicular to drag tangent T = (tx, ty):
        // Note: in Sim XY (same handedness as screen XY), (ty, -tx) rotated +90deg in screen space:
        // when dragging screen left->right (T ≈ camRight), (ty, -tx) === camForward!
        const camForward = this.arena.getForwardGround();
        const camRight = this.arena.getRightGround();
        const dragAlongRight = tx * camRight.x + ty * camRight.y;
        let nx = ty, ny = -tx;

        // Enforce strict camera-basis agreement for left->right / right->left drags
        if (Math.abs(dragAlongRight) > 0.08) {
            const dotFwd = nx * camForward.x + ny * camForward.y;
            const wantForwardSign = dragAlongRight > 0 ? 1 : -1;
            if (dotFwd * wantForwardSign < 0) {
                nx = -nx;
                ny = -ny;
            }
        }
        const facing = Math.atan2(ny, nx);

        // Sort units along drag vector T so marching columns never cross paths
        const cx = selected.reduce((s, u) => s + u.x, 0) / selected.length;
        const cy = selected.reduce((s, u) => s + u.y, 0) / selected.length;
        const ordered = [...selected].sort((p, q) => {
            const dp = (p.x - cx) * tx + (p.y - cy) * ty;
            const dq = (q.x - cx) * tx + (q.y - cy) * ty;
            return dp - dq || p.id - q.id;
        });

        const n = ordered.length;
        const baseGap = n > 1 ? 56 : 0;
        const minWidth = 28;
        const nominalWidths = ordered.map(u => {
            if (u.kind === 'field_cannon') return Math.max(46, u.alive * 22);
            if (u.kind === 'cuirassier') return Math.max(54, Math.min(180, u.alive * 5.2));
            return Math.max(64, u.width || 140);
        });
        const totalNominal = nominalWidths.reduce((s, v) => s + v, 0);
        let gap = baseGap;
        let slotWidths: number[];

        if (n === 1) {
            slotWidths = [Math.max(minWidth, length)];
        } else {
            const minRequired = n * minWidth + (n - 1) * baseGap;
            if (length >= minRequired) {
                const avail = length - (n - 1) * baseGap;
                slotWidths = nominalWidths.map(w => Math.max(minWidth, (w / Math.max(1, totalNominal)) * avail));
                const sumW = slotWidths.reduce((s, v) => s + v, 0);
                if (sumW > avail) {
                    const scale = avail / sumW;
                    slotWidths = slotWidths.map(w => w * scale);
                }
            } else {
                const ratio = length / minRequired;
                gap = baseGap * ratio;
                const avail = Math.max(n * 8, length - (n - 1) * gap);
                slotWidths = nominalWidths.map(w => Math.max(8, (w / Math.max(1, totalNominal)) * avail));
                const sumW = slotWidths.reduce((s, v) => s + v, 0);
                if (sumW > avail) {
                    const scale = avail / sumW;
                    slotWidths = slotWidths.map(w => w * scale);
                }
            }
        }

        const midX = (a.x + b.x) * 0.5;
        const midY = (a.y + b.y) * 0.5;
        let cursor = 0;

        return ordered.map((u, i) => {
            const width = slotWidths[i];
            const centerAlong = cursor + width * 0.5;
            cursor += width + gap;
            const px = n === 1 && length < minWidth ? midX : a.x + tx * centerAlong;
            const py = n === 1 && length < minWidth ? midY : a.y + ty * centerAlong;
            const spec = computeFormationSpec(u, width, this.companyCountOf(u, world));
            return {
                u,
                x: Math.max(40, Math.min(maxW - 40, px)),
                y: Math.max(40, Math.min(maxH - 40, py)),
                facing,
                width,
                depth: spec.depthPx,
                ranks: spec.ranks,
                files: spec.files,
            };
        });
    }

    private computeRelativeMoveDestinations(targetClient: ScreenPoint): Array<{
        u: UnitView; x: number; y: number; facing: number; width: number; depth: number;
    }> {
        const selected = this.currentOwned();
        if (!selected.length) return [];
        const b = this.arena.ground(targetClient.x, targetClient.y);
        const cx = selected.reduce((s, u) => s + u.x, 0) / selected.length;
        const cy = selected.reduce((s, u) => s + u.y, 0) / selected.length;
        const world = this.getWorld?.() ?? this.worldRef;
        const maxW = world?.layout.width ?? 16000;
        const maxH = world?.layout.height ?? 8000;
        const moveAng = Math.hypot(b.x - cx, b.y - cy) > 15 ? Math.atan2(b.y - cy, b.x - cx) : undefined;

        return selected.map(u => {
            const box = this.computeMainAndSkirmisherBoxes(u, world);
            return {
                u,
                x: Math.max(40, Math.min(maxW - 40, b.x + (u.x - cx))),
                y: Math.max(40, Math.min(maxH - 40, b.y + (u.y - cy))),
                facing: moveAng ?? u.heading,
                width: box.width,
                depth: box.depth,
            };
        });
    }

    private computeSandboxGhost(): OverlayGhostFormation | null {
        const tool = this.sandboxTool;
        if (!tool) return null;
        const world = this.getWorld?.() ?? this.worldRef;
        const maxW = world?.layout.width ?? 16000;
        const maxH = world?.layout.height ?? 8000;

        let cx: number, cy: number, facing: number, width: number;

        if (this.gesture?.type === 'sandbox') {
            const a = this.arena.ground(this.gesture.start.x, this.gesture.start.y);
            const b = this.arena.ground(this.gesture.end.x, this.gesture.end.y);
            const vx = b.x - a.x, vy = b.y - a.y;
            const len = Math.hypot(vx, vy);
            cx = (a.x + b.x) * 0.5;
            cy = (a.y + b.y) * 0.5;
            if (len > 30) {
                const tx = vx / len, ty = vy / len;
                const camRight = this.arena.getRightGround();
                const camForward = this.arena.getForwardGround();
                const dragRight = tx * camRight.x + ty * camRight.y;
                let nx = ty, ny = -tx;
                if (Math.abs(dragRight) > 0.08 && (nx * camForward.x + ny * camForward.y) * (dragRight > 0 ? 1 : -1) < 0) {
                    nx = -nx; ny = -ny;
                }
                facing = Math.atan2(ny, nx);
                width = Math.max(40, Math.min(1200, len));
            } else {
                facing = tool.facing ?? (tool.faction ? Math.PI : 0);
                width = tool.width ?? (tool.kind === 'field_cannon' ? 240 : tool.kind === 'cuirassier' ? 140 : 480);
            }
        } else if (this.sandboxHoverPoint) {
            const g = this.arena.ground(this.sandboxHoverPoint.x, this.sandboxHoverPoint.y);
            cx = g.x;
            cy = g.y;
            facing = tool.facing ?? (tool.faction ? Math.PI : 0);
            width = tool.width ?? (tool.kind === 'field_cannon' ? 240 : tool.kind === 'cuirassier' ? 140 : 480);
        } else {
            return null;
        }

        if (tool.snapToGrid) {
            cx = Math.round(cx / 50) * 50;
            cy = Math.round(cy / 50) * 50;
        }

        const valid = cx >= 80 && cx <= maxW - 80 && cy >= 80 && cy <= maxH - 80;
        const spec = unitTypes[tool.kind];
        const battalion = (spec.group === 'line' || spec.group === 'guard') && !tool.variant;
        const comps = battalion ? 4 : 1;
        const alive = spec.capacity * comps;
        const est = computeFormationSpec({ kind: tool.kind, alive, footprints: [], formation: 'line' }, width, comps);

        return {
            x: cx,
            y: cy,
            facing,
            width,
            depth: est.depthPx,
            ranks: est.ranks,
            files: est.files,
            radius: tool.kind === 'field_cannon' ? 0.92 : tool.kind === 'cuirassier' ? 0.56 : 0.34,
            faction: tool.faction,
            sandboxMode: tool.mode,
            valid,
        };
    }

    private issueOrder(u: UnitView, order: UnitOrder): boolean {
        if (!this.send(u, order)) {
            this.emitFeedback({ ok: false, action: order.kind, message: `${u.name} 当前无法执行指令` });
            return false;
        }
        const now = performance.now();
        if (order.kind === 'move' || order.kind === 'retreat') {
            const world = this.getWorld?.() ?? this.worldRef;
            const width = order.width ?? u.width;
            const spec = computeFormationSpec(u, width, this.companyCountOf(u, world));
            this.paths.set(u.key, {
                kind: 'move',
                x: order.x ?? u.x,
                y: order.y ?? u.y,
                width,
                depth: spec.depthPx,
                ranks: spec.ranks,
                files: spec.files,
                radius: u.kind === 'field_cannon' ? 0.92 : u.kind === 'cuirassier' ? 0.56 : 0.34,
                facing: order.facing ?? u.heading,
                run: !!order.run,
                charge: false,
                at: now,
            });
        } else if (order.kind === 'attack' || order.kind === 'charge') {
            const targetKey = order.target !== undefined ? `${order.targetKind ?? 'company'}${order.target}` : undefined;
            this.paths.set(u.key, {
                kind: 'attack',
                x: u.x,
                y: u.y,
                targetKey,
                width: u.width,
                depth: u.depth,
                facing: u.heading,
                run: order.kind === 'charge',
                charge: order.kind === 'charge',
                at: now,
            });
        } else if (order.kind === 'halt' || order.kind === 'hold') {
            this.paths.delete(u.key);
        }
        return true;
    }

    private issueAttack(target: UnitView, charge = false) {
        this.targetEnemyKey = target.key;
        const selected = this.currentOwned();
        if (!selected.length) return;
        let okCount = 0;
        let anyCharge = charge;
        for (const u of selected) {
            if (target.faction === u.faction) continue;
            const autoCharge = charge || (u.kind === 'cuirassier' && !u.staff);
            const kind = autoCharge && u.kind !== 'field_cannon' && !u.staff ? 'charge' : 'attack';
            if (kind === 'charge') anyCharge = true;
            if (this.issueOrder(u, { kind, target: target.id, targetKind: target.unitKind })) okCount++;
        }
        if (okCount > 0) {
            this.speak(anyCharge ? '发起冲锋' : '接敌进攻');
            this.emitFeedback({ ok: true, action: anyCharge ? 'charge' : 'attack', message: `${anyCharge ? '冲锋' : '进攻'}目标：${target.name}` });
        }
    }

    private updateScreenUI() {
        const g = this.gesture;
        if (!this.isInteractive() || !g) {
            this.marqueeEl.hidden = true;
            this.rulerEl.hidden = true;
            return;
        }

        if (g.type === 'box') {
            this.rulerEl.hidden = true;
            const left = Math.min(g.start.x, g.end.x);
            const top = Math.min(g.start.y, g.end.y);
            const w = Math.abs(g.end.x - g.start.x);
            const h = Math.abs(g.end.y - g.start.y);
            this.marqueeEl.hidden = false;
            this.marqueeEl.style.left = `${left}px`;
            this.marqueeEl.style.top = `${top}px`;
            this.marqueeEl.style.width = `${w}px`;
            this.marqueeEl.style.height = `${h}px`;
            return;
        }

        this.marqueeEl.hidden = true;
        if (g.type === 'order') {
            const dests = this.computeDragDestinations(g.start, g.end);
            if (!dests.length) {
                this.rulerEl.hidden = true;
                return;
            }
            const world = this.getWorld?.() ?? this.worldRef;
            const totalMeters = Math.round(dests.reduce((s, d) => s + d.width, 0) * PX_TO_METERS + Math.max(0, dests.length - 1) * 60 * PX_TO_METERS);
            const firstSpec = computeFormationSpec(dests[0].u, dests[0].width, this.companyCountOf(dests[0].u, world));
            if (dests.length === 1) {
                const single = dests[0];
                if (single.u.kind === 'field_cannon') {
                    const artRangeM = Math.round((world ? gunRange(world) : 2200) * PX_TO_METERS);
                    const canRangeM = Math.round(CANISTER * PX_TO_METERS);
                    const isSwivel = !single.u.limbered && Math.hypot(single.x - single.u.x, single.y - single.u.y) <= 65;
                    this.rulerEl.textContent = isSwivel
                        ? `原地旋炮 · 射程 ${artRangeM}米 (霰弹 ${canRangeM}米)`
                        : `${firstSpec.files} 门炮位 · 正面 ${firstSpec.meters} 米 · 射程 ${artRangeM}米`;
                } else {
                    this.rulerEl.textContent = `${firstSpec.ranks} 排 × ${firstSpec.files} 列 · 正面 ${firstSpec.meters} 米`;
                }
            } else {
                const avgRanks = Math.round(dests.reduce((s, d) => s + d.ranks, 0) / dests.length);
                const totalFiles = dests.reduce((s, d) => s + d.files, 0);
                this.rulerEl.textContent = `${dests.length} 支编阵 · ${avgRanks} 排 × ${totalFiles} 列 · 总正面 ${totalMeters} 米`;
            }
            this.rulerEl.hidden = false;
            const rx = Math.max(12, Math.min(innerWidth - 260, g.end.x + 18));
            const ry = Math.max(66, Math.min(innerHeight - 135, g.end.y - 34));
            this.rulerEl.style.left = `${Math.round(rx)}px`;
            this.rulerEl.style.top = `${Math.round(ry)}px`;
        } else if (g.type === 'sandbox' && this.sandboxTool) {
            const sg = this.computeSandboxGhost();
            if (!sg) {
                this.rulerEl.hidden = true;
                return;
            }
            const meters = Math.max(4, Math.round(sg.width * PX_TO_METERS));
            this.rulerEl.textContent = `${sg.ranks} 排 × ${sg.files} 列 · 正面 ${meters} 米`;
            this.rulerEl.hidden = false;
            const rx = Math.max(12, Math.min(innerWidth - 220, g.end.x + 18));
            const ry = Math.max(66, Math.min(innerHeight - 135, g.end.y - 34));
            this.rulerEl.style.left = `${Math.round(rx)}px`;
            this.rulerEl.style.top = `${Math.round(ry)}px`;
        }
    }

    // -------------------------------------------------------------------------
    // Pointer & Keyboard Handlers
    // -------------------------------------------------------------------------

    private installPointers() {
        const c = this.canvas;
        let pointer = -1;
        let button = 0;
        let touch = false;
        let start: ScreenPoint = { x: 0, y: 0 };
        let long = false;
        let timer = 0;
        let prevRight = 0;
        let prevLeft = 0;
        let prevKey = '';
        const fingers = new Set<number>();
        let multi = false;

        const pos = (e: PointerEvent): ScreenPoint => ({ x: e.clientX, y: e.clientY });

        c.addEventListener('pointerdown', e => {
            if (!this.isInteractive() || e.button === 1 || isBattleInputBlocked(e.target)) return;
            // Alt + Left-drag yields directly to camera panning
            if (e.button === 0 && e.altKey) return;

            // Clicking left mouse while right-drag ordering cancels the drag order cleanly
            if (e.button === 0 && this.gesture?.type === 'order') {
                pointer = -1;
                this.cancelDrag = true;
                this.gesture = null;
                this.updateScreenUI();
                return;
            }

            fingers.add(e.pointerId);
            if (fingers.size > 1) {
                multi = true;
                clearTimeout(timer);
                this.gesture = null;
                this.updateScreenUI();
                return;
            }

            // Sandbox editing mode (except tool.mode === 'select' which behaves as normal unit selection)
            if (this.state.sandboxEditing && this.sandboxTool && this.sandboxTool.mode !== 'select') {
                this.cancelDrag = false;
                multi = false;
                start = pos(e);
                touch = e.pointerType !== 'mouse';
                button = e.button;
                pointer = e.pointerId;
                this.sandboxHoverPoint = start;
                if (!touch) {
                    if (e.button === 2 || e.button === 1) e.preventDefault();
                    e.stopImmediatePropagation();
                    try { c.setPointerCapture(e.pointerId); } catch { /* ignore */ }
                }
                return;
            }

            // Right button when NO friendly unit is selected -> yield to CameraGestures right-drag panning!
            if (e.button === 2 && e.pointerType === 'mouse' && this.currentOwned().length === 0) {
                e.preventDefault();
                return;
            }

            this.cancelDrag = false;
            multi = false;
            start = pos(e);
            touch = e.pointerType !== 'mouse';
            button = e.button;
            pointer = e.pointerId;
            long = false;

            if (touch) {
                timer = window.setTimeout(() => {
                    if (this.currentOwned().length && !this.pick(start.x, start.y)) {
                        long = true;
                        this.arena.cancelTouchGesture(pointer);
                        this.gesture = { type: 'order', start, end: start };
                        this.updateScreenUI();
                    }
                }, 300);
            } else {
                if (e.button === 2 || e.button === 1) e.preventDefault();
                e.stopImmediatePropagation();
                try { c.setPointerCapture(e.pointerId); } catch { /* ignore */ }
            }
        }, true);

        c.addEventListener('mousedown', e => {
            if (e.button === 2 || e.button === 1) e.preventDefault();
            if (e.button === 0 && this.gesture?.type === 'order') {
                e.preventDefault();
                this.cancelDrag = true;
                this.gesture = null;
                this.updateScreenUI();
            }
        }, true);

        c.addEventListener('lostpointercapture', () => {
            if (this.gesture) {
                this.gesture = null;
                this.updateScreenUI();
            }
        });

        c.addEventListener('pointermove', e => {
            if (!this.isInteractive() || isBattleInputBlocked(e.target)) return;

            if (this.state.sandboxEditing && this.sandboxTool && this.sandboxTool.mode !== 'select') {
                const pt = pos(e);
                this.sandboxHoverPoint = pt;
                if (e.pointerId === pointer && button === 0 && Math.hypot(pt.x - start.x, pt.y - start.y) > 12) {
                    e.stopImmediatePropagation();
                    this.gesture = { start, end: pt, type: 'sandbox' };
                    this.updateScreenUI();
                }
                return;
            }

            if (pointer < 0 && e.pointerType === 'mouse') {
                const wantEnemy = this.currentOwned().length > 0;
                const h = this.pick(e.clientX, e.clientY, wantEnemy);
                this.setHoveredKey(h?.key ?? '');
                c.classList.toggle('attack-hover', !!h && h.faction !== this.state.activeSide && wantEnemy);
                return;
            }

            if (e.pointerId !== pointer || multi || this.cancelDrag) return;
            const end = pos(e);
            const thresh = button === 2 ? 12 : 5;
            if (Math.hypot(end.x - start.x, end.y - start.y) < thresh) return;
            if (touch && !long) {
                clearTimeout(timer);
                return;
            }
            e.stopImmediatePropagation();
            this.gesture = { start, end, type: button === 2 || long ? 'order' : 'box' };
            this.updateScreenUI();
        }, true);

        const finish = (e: PointerEvent) => {
            fingers.delete(e.pointerId);
            clearTimeout(timer);
            if (!this.isInteractive() || e.pointerId !== pointer) return;
            pointer = -1;

            const end = pos(e);
            const drag = Math.hypot(end.x - start.x, end.y - start.y) > (button === 2 || (this.state.sandboxEditing && button === 0) ? 12 : 5);
            const g = this.gesture;
            this.gesture = null;
            this.updateScreenUI();

            if (this.cancelDrag || multi || e.type === 'pointercancel') {
                this.cancelDrag = false;
                return;
            }

            if (this.state.sandboxEditing && this.sandboxTool && this.sandboxTool.mode !== 'select') {
                if (!touch) e.stopImmediatePropagation();
                this.emitSandboxAction(start, end, button, drag, e.shiftKey);
                return;
            }

            if (!touch) e.stopImmediatePropagation();
            if (touch && drag && !long) return;

            // Left-drag box marquee selection (using near-plane safe projection!)
            if (g?.type === 'box' && drag) {
                const rect = this.arena.canvasRect();
                const boxed = this.units.filter(u => {
                    if (!this.isOwned(u)) return false;
                    const p = this.arena.projectSafe(u.x, u.y, 0.2);
                    if (!p.visible) return false;
                    const sx = rect.left + (1 + p.x) * rect.width * 0.5;
                    const sy = rect.top + (1 - p.y) * rect.height * 0.5;
                    return (sx - start.x) * (sx - end.x) <= 0 && (sy - start.y) * (sy - end.y) <= 0;
                });
                this.selectKeys(boxed.map(u => u.key), { additive: e.shiftKey, toggle: e.ctrlKey });
                return;
            }

            const preferEnemy = button === 2 || long;
            const hit = this.pick(end.x, end.y, preferEnemy);
            const hasOwned = this.currentOwned().length > 0;
            const hostile = hit && hasOwned && hit.faction !== this.state.activeSide;

            if ((touch || button === 2) && hostile && !drag) {
                this.issueAttack(hit);
                return;
            }

            // Left click / tap selection
            if (button === 0 && !long && (!touch || hit)) {
                if (hit) {
                    const isDoubleClick = e.timeStamp - prevLeft < 350 && hit.key === prevKey;
                    if (isDoubleClick) {
                        const rect = this.arena.canvasRect();
                        const inScreenSameKind = this.units.filter(u => {
                            if (u.condition === 'gone' || u.alive <= 0) return false;
                            if (u.kind !== hit.kind || u.faction !== hit.faction) return false;
                            const p = this.arena.projectSafe(u.x, u.y, 0.2);
                            if (!p.visible) return false;
                            const sx = rect.left + (1 + p.x) * rect.width * 0.5;
                            const sy = rect.top + (1 - p.y) * rect.height * 0.5;
                            return sx >= rect.left && sx <= rect.right && sy >= rect.top && sy <= rect.bottom;
                        });
                        this.selectKeys(inScreenSameKind.map(u => u.key), { additive: e.shiftKey, toggle: e.ctrlKey, inspect: hit.key });
                    } else {
                        this.selectKeys([hit.key], { additive: e.shiftKey, toggle: e.ctrlKey, inspect: hit.key });
                    }
                    prevLeft = e.timeStamp;
                    prevKey = hit.key;
                } else if (!e.shiftKey && !e.ctrlKey) {
                    this.clearSelection();
                }
                return;
            }

            // Right click or drag-line move order
            if ((button === 2 || long) && hasOwned) {
                const isRun = this.state.runningMode || (!drag && !touch && e.timeStamp - prevRight < 350);
                if (drag) {
                    const dests = this.computeDragDestinations(start, end);
                    for (const d of dests) {
                        this.issueOrder(d.u, {
                            kind: 'move',
                            x: d.x,
                            y: d.y,
                            facing: d.facing,
                            width: d.width,
                            keepSpacing: false,
                            run: isRun,
                        });
                    }
                    this.speak('展开队形前进');
                } else {
                    const dests = this.computeRelativeMoveDestinations(end);
                    for (const d of dests) {
                        this.issueOrder(d.u, {
                            kind: 'move',
                            x: d.x,
                            y: d.y,
                            keepSpacing: true,
                            run: isRun,
                        });
                    }
                    this.speak(isRun ? '急行军' : '前进');
                }
                if (!drag) prevRight = e.timeStamp;
            }
        };

        c.addEventListener('pointerup', finish, true);
        c.addEventListener('pointercancel', finish, true);
        c.addEventListener('pointerleave', () => {
            this.edge = { x: 0, y: 0 };
            this.sandboxHoverPoint = null;
            if (pointer < 0) clearTimeout(timer);
        });
        c.addEventListener('mousemove', e => {
            if (!this.state.controllableSides.length || localStorage.getItem('1815-edge-pan') !== '1' || pointer >= 0) {
                this.edge = { x: 0, y: 0 };
                return;
            }
            const dx = e.clientX < 14 ? -1 : e.clientX > innerWidth - 14 ? 1 : 0;
            const dy = e.clientY < 14 ? -1 : e.clientY > innerHeight - 14 ? 1 : 0;
            this.edge = { x: dx, y: dy };
        });
    }

    private emitSandboxAction(start: ScreenPoint, end: ScreenPoint, button: number, drag: boolean, shiftKey: boolean) {
        if (!this.sandboxTool) return;
        const world = this.getWorld?.() ?? this.worldRef;
        const mapW = world?.layout.width ?? 16000;
        const mapH = world?.layout.height ?? 8000;

        const a = this.arena.ground(start.x, start.y);
        const b = this.arena.ground(end.x, end.y);
        let worldX = drag && button === 0 ? (a.x + b.x) * 0.5 : b.x;
        let worldY = drag && button === 0 ? (a.y + b.y) * 0.5 : b.y;
        let facing = this.sandboxTool.facing;
        let width = this.sandboxTool.width;

        if (drag && button === 0) {
            const vx = b.x - a.x, vy = b.y - a.y;
            const len = Math.hypot(vx, vy);
            if (len > 30) {
                const tx = vx / len, ty = vy / len;
                const camRight = this.arena.getRightGround();
                const camForward = this.arena.getForwardGround();
                const dragRight = tx * camRight.x + ty * camRight.y;
                let nx = ty, ny = -tx;
                if (Math.abs(dragRight) > 0.08 && (nx * camForward.x + ny * camForward.y) * (dragRight > 0 ? 1 : -1) < 0) {
                    nx = -nx; ny = -ny;
                }
                facing = Math.atan2(ny, nx);
                width = Math.max(40, Math.min(1200, len));
            }
        }

        if (this.sandboxTool.snapToGrid) {
            worldX = Math.round(worldX / 50) * 50;
            worldY = Math.round(worldY / 50) * 50;
        }

        const event: SandboxGroundActionEvent = {
            worldX,
            worldY,
            normX: Math.max(0, Math.min(1, worldX / mapW)),
            normY: Math.max(0, Math.min(1, worldY / mapH)),
            facing,
            width,
            button,
            shiftKey,
            tool: { ...this.sandboxTool },
        };
        for (const listener of this.sandboxListeners) listener(event);
    }

    private handleKeyDown(e: KeyboardEvent) {
        if (!this.state.controllableSides.length || isBattleInputBlocked(e.target)) return;

        if (e.code === 'Escape') {
            if (this.gesture) {
                this.gesture = null;
                this.cancelDrag = true;
                this.updateScreenUI();
                e.preventDefault();
                e.stopImmediatePropagation();
            }
            return;
        }

        if (e.altKey && e.code === 'Digit0') {
            this.executeAction('ammoAuto');
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
        }

        const digit = /^Digit([1-9])$/.exec(e.code);
        if (digit) {
            const i = Number(digit[1]);
            if (e.altKey && i >= 1 && i <= 6) {
                const action = i <= 4 ? QUICK_FORMATIONS[i - 1] : i === 5 ? 'diamond' : 'wedge';
                this.executeAction(action);
            } else if (e.altKey && i >= 7 && i <= 9) {
                const ammoAction: CommandActionId = i === 7 ? 'ammoRound' : i === 8 ? 'ammoScatter' : 'ammoShell';
                this.executeAction(ammoAction);
            } else if (e.ctrlKey || e.metaKey) {
                this.assignGroup(i);
            } else {
                const doubleTap = this.groupTap.id === i && e.timeStamp - this.groupTap.time < 350;
                this.selectGroup(i, doubleTap);
                this.groupTap = { id: i, time: e.timeStamp };
            }
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
        }

        if ((e.ctrlKey || e.metaKey) && e.code === 'KeyA') {
            this.selectKeys(this.units.filter(u => this.isOwned(u)).map(u => u.key));
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
        }

        if (e.code === 'Tab') {
            const ownedList = this.units.filter(u => this.isOwned(u));
            if (ownedList.length) {
                const curIdx = ownedList.findIndex(u => this.state.selectedKeys.has(u.key));
                const nextIdx = e.shiftKey
                    ? (curIdx <= 0 ? ownedList.length - 1 : curIdx - 1)
                    : (curIdx + 1) % ownedList.length;
                this.selectKeys([ownedList[nextIdx].key], { inspect: ownedList[nextIdx].key });
            }
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
        }

        const commanderOrderMap: Record<string, CommanderOrderId> = {
            KeyZ: 'rally_cry',
            KeyX: 'grand_charge',
            KeyG: 'grand_battery',
        };
        const orderId = commanderOrderMap[e.code];
        if (orderId && !e.ctrlKey && !e.metaKey && !e.altKey && this.active && !this.state.sandboxEditing) {
            this.issueCommanderOrder(orderId);
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
        }

        const actionMap: Record<string, CommandActionId> = {
            KeyH: 'halt',
            KeyR: 'run',
            KeyC: 'charge',
            KeyF: 'fire',
            KeyV: 'volley',
            KeyB: 'platoonFire',
            KeyL: 'toggleLimber',
            Backspace: 'withdraw',
        };
        const action = actionMap[e.code];
        if (action && !e.ctrlKey && !e.metaKey && !e.altKey) {
            this.executeAction(action);
            e.preventDefault();
            e.stopImmediatePropagation();
        }
    }
}
