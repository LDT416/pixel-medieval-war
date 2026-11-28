import type { Faction, Formation } from '../../sim/arenaTypes';
import type { Command } from '../../sim/commands';
import type { Footprint, UnitView } from '../../sim/formationSnapshot';
import { HEIGHT, WIDTH } from '../../sim/maps';
import type { ArenaRenderer3d } from '../renderer3d/arenaRenderer3d';
import {
  createInitialCommandSelectionState,
  type CommandActionId,
  type CommandBridge,
  type CommandFeedback,
  type CommandFeedbackListener,
  type CommandSelectionState,
  type CommandStateListener,
  type SandboxGroundActionEvent,
  type SandboxGroundActionListener,
  type SandboxPlacementTool,
  type SelectKeysOptions,
} from './commandBridge';

type P = { x: number; y: number };
type Projected = { x: number; y: number; visible: boolean };
export type OrderPayload = Omit<Command, 'tick' | 'unitKind' | 'units' | 'faction'>;

const INFANTRY_ALT_FORMS: CommandActionId[] = ['line', 'column', 'square', 'skirmish'];
const CAVALRY_ALT_FORMS: CommandActionId[] = ['diamond', 'column', 'wedge', 'diamond', 'diamond', 'wedge'];

const ACTION_LABELS: Partial<Record<CommandActionId, string>> = {
  line: '横队',
  column: '纵队',
  square: '方阵',
  skirmish: '散兵',
  diamond: '菱形骑阵',
  wedge: '楔形冲阵',
  battery: '炮列',
  limber: '炮兵挂车',
  unlimber: '炮兵解车',
  toggleLimber: '切换挂/解车',
  halt: '停止',
  hold: '原地固守',
  run: '切换急行军',
  toggleRun: '切换急行军',
  charge: '全军冲锋',
  fire: '切换开火姿态',
  fireAtWill: '自由开火',
  holdFire: '停火待命',
  withdraw: '有序后撤',
};

export interface LegacyCommandBridgeHandle extends CommandBridge {
  reset(sides: Faction[], running?: boolean): void;
  updateUnits(units: UnitView[]): void;
  redraw(): void;
  edgePan(dt: number): void;
  dispose(): void;
}

function isUiBlocked(): boolean {
  if (document.querySelector('dialog[open]')) return true;
  if (document.querySelector('.mode-screen:not([hidden])')) return true;
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLSelectElement || active instanceof HTMLTextAreaElement) {
    return true;
  }
  return false;
}

export function createLegacyCommandBridge(
  canvas: HTMLCanvasElement,
  arena: ArenaRenderer3d,
  sendOrder: (u: UnitView, order: OrderPayload) => boolean,
): LegacyCommandBridgeHandle {
  let state = createInitialCommandSelectionState();
  let sandboxTool: SandboxPlacementTool | null = null;
  let units: UnitView[] = [];
  let runMode = false;
  let pendingCharge = false;
  let lastTarget: UnitView | undefined;
  let edgeDir: P = { x: 0, y: 0 };
  let groupTap = { id: -1, time: 0 };
  let sandboxHover: P | null = null;
  let sandboxDrag: { start: P; end: P } | null = null;
  let battleGesture: { start: P; end: P; type: 'box' | 'order' } | null = null;
  let cancelDrag = false;

  const paths = new Map<
    string,
    { x: number; y: number; attack?: string; at: number; width?: number; facing?: number; arrived?: number }
  >();
  const stateListeners = new Set<CommandStateListener>();
  const feedbackListeners = new Set<CommandFeedbackListener>();
  const sandboxListeners = new Set<SandboxGroundActionListener>();

  const overlay = document.createElement('canvas');
  overlay.className = 'command-overlay';
  const callout = document.createElement('div');
  callout.className = 'range-callout';
  callout.hidden = true;
  document.body.append(overlay, callout);

  const emitState = () => {
    for (const fn of stateListeners) fn(state);
  };

  const emitFeedback = (fb: CommandFeedback) => {
    for (const fn of feedbackListeners) fn(fb);
  };

  const speak = (label: string) => {
    if (localStorage.getItem('1815-voice') === '1' && 'speechSynthesis' in window) {
      const utter = new SpeechSynthesisUtterance(label);
      utter.lang = 'zh-CN';
      utter.volume = Number(localStorage.getItem('1815-volume') ?? 80) / 100;
      speechSynthesis.cancel();
      speechSynthesis.speak(utter);
    }
  };

  const owned = (u: UnitView) =>
    state.controllableSides.includes(u.faction) &&
    state.activeSide === u.faction &&
    u.condition !== 'gone' &&
    u.condition !== 'rout';

  const currentSelected = () => units.filter(u => state.selectedKeys.has(u.key) && owned(u));

  const projectPoint = (u: P, height = 0.14): Projected => {
    const p = arena.screen(u.x, u.y, height);
    const r = canvas.getBoundingClientRect();
    const visible = p.z > -1 && p.z < 1 && Math.abs(p.x) < 2.2 && Math.abs(p.y) < 2.2;
    return {
      x: r.left + ((1 + p.x) * r.width) / 2,
      y: r.top + ((1 - p.y) * r.height) / 2,
      visible,
    };
  };

  const footprintCorners = (s: Footprint): Projected[] => {
    const h = Math.cos(s.heading);
    const v = Math.sin(s.heading);
    return [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([i, j]) =>
      projectPoint({
        x: s.x - v * ((i * s.width) / 2) + h * ((j * s.depth) / 2),
        y: s.y + h * ((i * s.width) / 2) + v * ((j * s.depth) / 2),
      }),
    );
  };

  const mergedBox = (u: UnitView): Footprint => {
    if (u.footprints.length <= 1) {
      return u.footprints[0] ?? { x: u.x, y: u.y, heading: u.heading, width: Math.max(40, u.width), depth: Math.max(24, u.depth) };
    }
    return {
      x: u.x,
      y: u.y,
      heading: u.heading,
      width: Math.max(48, u.width),
      depth: Math.max(28, u.depth),
    };
  };

  const pickUnit = (p: P): UnitView | undefined => {
    let best: UnitView | undefined;
    let near = Infinity;
    for (const u of units) {
      if (u.condition === 'gone') continue;
      for (const part of u.footprints) {
        const c = projectPoint(part);
        if (!c.visible) continue;
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        if (d >= near) continue;
        const flag = projectPoint(part, 3);
        if (flag.visible && Math.hypot(flag.x - p.x, flag.y - p.y) < 16) {
          best = u;
          near = d;
          continue;
        }
        const corners = footprintCorners(part);
        if (corners.every(pt => pt.visible)) {
          let low = Infinity;
          let high = -Infinity;
          for (let i = 0; i < 4; i++) {
            const a = corners[i];
            const b = corners[(i + 1) % 4];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const cross = (dx * (p.y - a.y) - dy * (p.x - a.x)) / Math.max(1, Math.hypot(dx, dy));
            low = Math.min(low, cross);
            high = Math.max(high, cross);
          }
          if (low >= -10 || high <= 10 || d < 16) {
            best = u;
            near = d;
          }
        }
      }
    }
    if (best) return best;
    for (const u of units) {
      if (u.condition === 'gone') continue;
      const flag = projectPoint(u, 3);
      if (!flag.visible) continue;
      const d = Math.hypot(flag.x - p.x, flag.y - p.y);
      if (d < 20 && d < near) {
        best = u;
        near = d;
      }
    }
    return best;
  };

  /**
   * 相机投影平面前向向量（修复 R4 `angle - PI/2` 拖线朝北/反向问题）：
   * 垂直于拖线线段 V 的两个法向中，选择与相机画面前方点积为正的方向。
   */
  const computeDragFacing = (a: P, b: P): number => {
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const len = Math.hypot(vx, vy);
    if (len < 1e-3) return state.activeSide ? Math.PI : 0;
    let nx = -vy / len;
    let ny = vx / len;
    const midGround = arena.ground(innerWidth * 0.5, innerHeight * 0.55);
    const upGround = arena.ground(innerWidth * 0.5, innerHeight * 0.35);
    const fx = upGround.x - midGround.x;
    const fy = upGround.y - midGround.y;
    if (nx * fx + ny * fy < 0) {
      nx = -nx;
      ny = -ny;
    }
    return Math.atan2(ny, nx);
  };

  const computeDestinations = (start: P, end: P, line: boolean) => {
    const a = arena.ground(start.x, start.y);
    const b = arena.ground(end.x, end.y);
    const selected = currentSelected().sort((u1, u2) => projectPoint(u1).x - projectPoint(u2).x);
    if (!selected.length) return [];

    const cx = selected.reduce((v, u) => v + u.x, 0) / selected.length;
    const cy = selected.reduce((v, u) => v + u.y, 0) / selected.length;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const dirX = length > 1e-3 ? (b.x - a.x) / length : 1;
    const dirY = length > 1e-3 ? (b.y - a.y) / length : 0;

    if (line && end.x < start.x) selected.reverse();
    const facing = line ? computeDragFacing(a, b) : selected[0].heading;

    const minWidth = 34;
    const baseGap = 52;
    const n = selected.length;
    let gap = baseGap;
    let width = (length - gap * (n - 1)) / n;
    if (width < minWidth && n > 1) {
      width = Math.max(24, (length * 0.86) / n);
      gap = Math.max(8, (length - width * n) / (n - 1));
    } else {
      width = Math.max(minWidth, width);
    }

    return selected.map((u, i) => {
      const offset = width / 2 + i * (width + gap);
      return {
        u,
        x: line ? a.x + dirX * offset : b.x + u.x - cx,
        y: line ? a.y + dirY * offset : b.y + u.y - cy,
        facing: line ? facing : u.heading,
        width: line ? width : undefined,
      };
    });
  };

  const issueOrder = (u: UnitView, o: OrderPayload): boolean => {
    if (!sendOrder(u, o)) {
      emitFeedback({ ok: false, action: o.kind, message: '该部队当前无法执行此命令' });
      return false;
    }
    if (o.kind === 'move' || o.kind === 'attack' || o.kind === 'charge') {
      paths.set(u.key, {
        x: o.x ?? u.x,
        y: o.y ?? u.y,
        width: o.width ?? u.width,
        facing: o.facing ?? u.heading,
        attack: o.target !== undefined ? String(o.targetKind) + String(o.target) : undefined,
        at: performance.now(),
      });
    } else if (o.kind === 'halt') {
      paths.delete(u.key);
    }
    return true;
  };

  const issueAttack = (target: UnitView) => {
    lastTarget = target;
    let count = 0;
    for (const u of currentSelected()) {
      if (target.faction !== u.faction) {
        if (issueOrder(u, { kind: pendingCharge ? 'charge' : 'attack', target: target.id, targetKind: target.unitKind })) {
          count++;
        }
      }
    }
    pendingCharge = false;
    if (count) {
      speak(pendingCharge ? '冲锋' : '进攻');
      emitFeedback({ ok: true, action: 'attack', message: `向 ${target.name} 发起进攻` });
    }
  };

  const executeAction = (actionId: CommandActionId): boolean => {
    const selected = currentSelected();
    if (!selected.length) {
      emitFeedback({ ok: false, action: actionId, message: '请先选中己方部队' });
      return false;
    }

    let ok = false;
    const label = ACTION_LABELS[actionId] ?? '收到';

    if (actionId === 'run' || actionId === 'toggleRun') {
      runMode = !runMode;
      speak(runMode ? '急行军' : '常速行军');
      emitFeedback({ ok: true, action: actionId, message: runMode ? '已开启急行军跑步态' : '已切回正常行军步伐' });
      units = units.map(u => (state.selectedKeys.has(u.key) && owned(u) ? { ...u, running: runMode } : u));
      for (const u of selected) {
        if (u.status === '行军' || u.status === '急行军') {
          issueOrder(u, { kind: 'move', x: u.x + Math.cos(u.heading) * 40, y: u.y + Math.sin(u.heading) * 40, run: runMode });
        }
      }
      emitState();
      return true;
    }

    if (actionId === 'charge') {
      pendingCharge = true;
      const target =
        units.find(u => u.key === lastTarget?.key && u.faction !== state.activeSide && u.alive > 0) ||
        units
          .filter(u => u.alive > 0 && u.faction !== state.activeSide && u.condition !== 'gone')
          .sort((a, b) => Math.hypot(a.x - selected[0].x, a.y - selected[0].y) - Math.hypot(b.x - selected[0].x, b.y - selected[0].y))[0];
      if (target) {
        issueAttack(target);
        ok = true;
      } else {
        emitFeedback({ ok: false, action: actionId, message: '视野内未发现敌军目标' });
      }
      emitState();
      return ok;
    }

    if (
      actionId === 'line' ||
      actionId === 'column' ||
      actionId === 'square' ||
      actionId === 'skirmish' ||
      actionId === 'diamond' ||
      actionId === 'wedge' ||
      actionId === 'battery'
    ) {
      for (const u of selected) {
        if (issueOrder(u, { kind: 'formation', formation: actionId })) ok = true;
      }
    } else if (actionId === 'limber' || actionId === 'unlimber' || actionId === 'toggleLimber') {
      for (const u of selected.filter(u => u.kind === 'field_cannon')) {
        const nextKind = actionId === 'toggleLimber' ? (u.limbered ? 'unlimber' : 'limber') : actionId;
        if (issueOrder(u, { kind: nextKind })) ok = true;
      }
    } else if (actionId === 'halt' || actionId === 'hold') {
      for (const u of selected) {
        if (issueOrder(u, { kind: actionId })) ok = true;
      }
    } else if (actionId === 'fire' || actionId === 'fireAtWill' || actionId === 'holdFire') {
      const anyFiring = selected.some(u => u.fireAtWill);
      const nextFireMode =
        actionId === 'fireAtWill' ? 'free' : actionId === 'holdFire' ? 'holdFire' : anyFiring ? 'holdFire' : 'free';
      for (const u of selected) {
        if (issueOrder(u, { kind: 'fireMode', fireMode: nextFireMode })) ok = true;
      }
    } else if (actionId === 'withdraw') {
      for (const u of selected) {
        if (issueOrder(u, { kind: 'retreat', x: u.x + (u.faction ? 350 : -350), y: u.y })) ok = true;
      }
    }

    if (ok) {
      speak(label);
      emitFeedback({ ok: true, action: actionId, message: `下达指令：${label}` });
    }
    emitState();
    return ok;
  };

  const drawPolygon = (ctx: CanvasRenderingContext2D, pts: Projected[]) => {
    if (pts.some(p => !p.visible)) return false;
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    return true;
  };

  const drawGhostFootprint = (
    ctx: CanvasRenderingContext2D,
    center: P,
    facing: number,
    width: number,
    depth: number,
    stroke: string,
    fill: string,
    drawDots = true,
  ) => {
    const dir = { x: Math.cos(facing), y: Math.sin(facing) };
    const hw = width / 2;
    const hd = depth / 2;
    const corners = [
      projectPoint({ x: center.x - dir.y * -hw + dir.x * -hd, y: center.y + dir.x * -hw + dir.y * -hd }),
      projectPoint({ x: center.x - dir.y * hw + dir.x * -hd, y: center.y + dir.x * hw + dir.y * -hd }),
      projectPoint({ x: center.x - dir.y * hw + dir.x * hd, y: center.y + dir.x * hw + dir.y * hd }),
      projectPoint({ x: center.x - dir.y * -hw + dir.x * hd, y: center.y + dir.x * -hw + dir.y * hd }),
    ];
    if (!drawPolygon(ctx, corners)) return;
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = stroke;
    ctx.stroke();

    if (drawDots) {
      ctx.fillStyle = '#fff3ca';
      for (let row = -1; row <= 1; row++) {
        for (let i = -hw + 8; i < hw; i += Math.max(14, hw / 18)) {
          const dot = projectPoint({ x: center.x - dir.y * i + dir.x * row * 11, y: center.y + dir.x * i + dir.y * row * 11 });
          if (dot.visible) ctx.fillRect(dot.x - 1.2, dot.y - 1.2, 2.4, 2.4);
        }
      }
    }

    const p = projectPoint(center);
    const q = projectPoint({ x: center.x + dir.x * 110, y: center.y + dir.y * 110 });
    if (p.visible && q.visible) {
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      const ang = Math.atan2(q.y - p.y, q.x - p.x);
      ctx.moveTo(q.x - 10 * Math.cos(ang - 0.48), q.y - 10 * Math.sin(ang - 0.48));
      ctx.lineTo(q.x, q.y);
      ctx.lineTo(q.x - 10 * Math.cos(ang + 0.48), q.y - 10 * Math.sin(ang + 0.48));
      ctx.stroke();
    }
  };

  const redraw = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.floor(innerWidth * dpr);
    const targetH = Math.floor(innerHeight * dpr);
    if (overlay.width !== targetW) overlay.width = targetW;
    if (overlay.height !== targetH) overlay.height = targetH;

    const ctx = overlay.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    callout.hidden = true;

    // 1. 沙盒编辑态 3D 幽灵预览
    if (state.sandboxEditing && sandboxTool) {
      if (sandboxTool.mode === 'place') {
        const defaultWidth =
          sandboxTool.kind === 'field_cannon' ? 230 : sandboxTool.kind === 'cuirassier' ? 140 : sandboxTool.variant ? 180 : 620;
        if (sandboxDrag) {
          const a = arena.ground(sandboxDrag.start.x, sandboxDrag.start.y);
          const b = arena.ground(sandboxDrag.end.x, sandboxDrag.end.y);
          const span = Math.hypot(b.x - a.x, b.y - a.y);
          const cx = span > 45 ? (a.x + b.x) / 2 : b.x;
          const cy = span > 45 ? (a.y + b.y) / 2 : b.y;
          const facing = span > 45 ? computeDragFacing(a, b) : (sandboxTool.facing ?? (sandboxTool.faction ? Math.PI : 0));
          const width = span > 45 ? Math.max(40, Math.min(1200, span)) : defaultWidth;
          const stroke = sandboxTool.faction ? '#ef8477' : '#85bcf7';
          const fill = sandboxTool.faction ? 'rgba(184, 72, 66, 0.25)' : 'rgba(61, 109, 168, 0.25)';
          drawGhostFootprint(ctx, { x: cx, y: cy }, facing, width, 46, stroke, fill, true);

          const meters = Math.max(8, Math.round(width / 3.6));
          callout.hidden = false;
          callout.textContent = `正面约 ${meters} 米 · 拖线定朝向`;
          callout.style.left = `${sandboxDrag.end.x}px`;
          callout.style.top = `${sandboxDrag.end.y}px`;
        } else if (sandboxHover) {
          const g = arena.ground(sandboxHover.x, sandboxHover.y);
          const facing = sandboxTool.facing ?? (sandboxTool.faction ? Math.PI : 0);
          const stroke = sandboxTool.faction ? 'rgba(239, 132, 119, 0.82)' : 'rgba(133, 188, 247, 0.82)';
          const fill = sandboxTool.faction ? 'rgba(184, 72, 66, 0.16)' : 'rgba(61, 109, 168, 0.16)';
          drawGhostFootprint(ctx, g, facing, defaultWidth, 44, stroke, fill, false);
        }
      }
      return;
    }

    if (!state.runningMode) return;

    // 2. 选中 / 悬停框（营级聚合并带近平面裁剪）
    for (const u of units) {
      if (u.condition === 'gone') continue;
      if (!state.selectedKeys.has(u.key) && u.key !== state.hoveredKey && u.key !== state.inspectedKey) continue;
      const box = mergedBox(u);
      const pts = footprintCorners(box);
      if (!drawPolygon(ctx, pts)) continue;
      ctx.lineWidth = state.selectedKeys.has(u.key) ? 2.2 : 1.4;
      ctx.strokeStyle = u.faction === state.activeSide ? '#ecd194' : '#ef6c62';
      ctx.fillStyle = u.faction === state.activeSide ? 'rgba(236, 209, 148, 0.10)' : 'rgba(239, 108, 98, 0.10)';
      ctx.fill();
      ctx.stroke();

      // 前方中心朝向小角标
      const frontPt = projectPoint({ x: box.x + Math.cos(box.heading) * (box.depth / 2 + 26), y: box.y + Math.sin(box.heading) * (box.depth / 2 + 26) });
      const centerPt = projectPoint(box);
      if (frontPt.visible && centerPt.visible) {
        ctx.beginPath();
        ctx.moveTo(centerPt.x, centerPt.y);
        ctx.lineTo(frontPt.x, frontPt.y);
        ctx.stroke();
      }
    }

    // 3. 移动与进攻路径
    for (const [key, path] of paths.entries()) {
      const u = units.find(v => v.key === key);
      if (!u) continue;
      const target = path.attack ? units.find(v => v.key === path.attack) : path;
      const age = performance.now() - path.at;
      if (!path.attack && Math.hypot(u.x - path.x, u.y - path.y) < 28) path.arrived ??= performance.now();
      if (!target || (path.attack ? age > 1800 : path.arrived !== undefined && performance.now() - path.arrived > 750)) {
        paths.delete(key);
        continue;
      }

      const a = projectPoint(u);
      const b = projectPoint(target);
      if (!a.visible || !b.visible) continue;

      ctx.save();
      ctx.globalAlpha = path.attack
        ? Math.min(1, (1800 - age) / 380)
        : path.arrived === undefined
          ? 0.92
          : Math.max(0, 1 - (performance.now() - path.arrived) / 750);

      if (!path.attack) {
        const destCorners = footprintCorners({
          x: path.x,
          y: path.y,
          width: path.width ?? u.width,
          depth: 40,
          heading: path.facing ?? u.heading,
        });
        if (drawPolygon(ctx, destCorners)) {
          ctx.fillStyle = 'rgba(236, 209, 148, 0.22)';
          ctx.fill();
        }
      }

      ctx.lineWidth = path.attack ? 3 : 2;
      ctx.strokeStyle = path.attack ? '#ff6f61' : '#f2d98f';
      ctx.setLineDash(path.attack ? [] : [5, 6]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.setLineDash([]);

      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      ctx.beginPath();
      ctx.moveTo(b.x - 12 * Math.cos(ang - 0.42), b.y - 12 * Math.sin(ang - 0.42));
      ctx.lineTo(b.x, b.y);
      ctx.lineTo(b.x - 12 * Math.cos(ang + 0.42), b.y - 12 * Math.sin(ang + 0.42));
      ctx.stroke();
      ctx.restore();
    }

    // 4. 框选与拖线实时预览
    if (!battleGesture) return;
    if (battleGesture.type === 'box') {
      const x = Math.min(battleGesture.start.x, battleGesture.end.x);
      const y = Math.min(battleGesture.start.y, battleGesture.end.y);
      const w = Math.abs(battleGesture.end.x - battleGesture.start.x);
      const h = Math.abs(battleGesture.end.y - battleGesture.start.y);
      ctx.fillStyle = 'rgba(236, 209, 148, 0.12)';
      ctx.strokeStyle = '#ecd194';
      ctx.lineWidth = 1.6;
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
      return;
    }

    const dests = computeDestinations(battleGesture.start, battleGesture.end, true);
    if (!dests.length) return;
    let totalWidth = 0;
    for (const d of dests) {
      totalWidth += d.width ?? 120;
      drawGhostFootprint(ctx, d, d.facing, d.width ?? 120, 42, '#ffe49e', 'rgba(237, 219, 157, 0.20)', true);
    }

    const meters = Math.max(12, Math.round(totalWidth / 3.6));
    const ranks = Math.max(2, Math.min(4, Math.round(32 / (1 + (dests[0].width ?? 120) / 13))));
    const files = Math.max(8, Math.round(totalWidth / 12));
    callout.hidden = false;
    callout.textContent = `${ranks} 排 × ${files} 列 · 正面 ${meters} 米`;
    callout.style.left = `${battleGesture.end.x}px`;
    callout.style.top = `${battleGesture.end.y}px`;
  };

  // ── 指针交互安装 ──
  let pointerId = -1;
  let pointerButton = 0;
  let isTouch = false;
  let dragStart: P = { x: 0, y: 0 };
  let longPress = false;
  let longTimer = 0;
  let prevRightAt = 0;
  let prevLeftAt = 0;
  let prevLeftKey = '';
  const activeFingers = new Set<number>();
  let multiFinger = false;

  const onPointerDown = (e: PointerEvent) => {
    if (isUiBlocked() || e.button === 1) return;

    if (state.sandboxEditing) {
      if (e.button === 0 && !e.altKey) {
        pointerId = e.pointerId;
        pointerButton = e.button;
        dragStart = { x: e.clientX, y: e.clientY };
        sandboxDrag = { start: dragStart, end: dragStart };
        e.stopImmediatePropagation();
        canvas.setPointerCapture(e.pointerId);
        redraw();
      } else if (e.button === 2) {
        e.stopImmediatePropagation();
        const g = arena.ground(e.clientX, e.clientY);
        const tool = sandboxTool;
        if (tool) {
          for (const fn of sandboxListeners) {
            fn({
              worldX: g.x,
              worldY: g.y,
              normX: g.x / WIDTH,
              normY: g.y / HEIGHT,
              button: 2,
              shiftKey: e.shiftKey,
              tool,
            });
          }
        }
      }
      return;
    }

    if (!state.runningMode) return;
    if (e.button === 0 && battleGesture?.type === 'order') {
      pointerId = -1;
      battleGesture = null;
      redraw();
      return;
    }

    activeFingers.add(e.pointerId);
    if (activeFingers.size > 1) {
      multiFinger = true;
      window.clearTimeout(longTimer);
      battleGesture = null;
      redraw();
      return;
    }

    cancelDrag = false;
    multiFinger = false;
    dragStart = { x: e.clientX, y: e.clientY };
    isTouch = e.pointerType !== 'mouse';
    pointerButton = e.button;
    pointerId = e.pointerId;
    longPress = false;

    if (isTouch) {
      longTimer = window.setTimeout(() => {
        if (currentSelected().length && !pickUnit(dragStart)) {
          longPress = true;
          battleGesture = { type: 'order', start: dragStart, end: dragStart };
        }
      }, 300);
    } else if (e.button === 0 || (e.button === 2 && currentSelected().length > 0)) {
      e.stopImmediatePropagation();
      canvas.setPointerCapture(e.pointerId);
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (state.sandboxEditing) {
      if (e.pointerId === pointerId && sandboxDrag) {
        sandboxDrag.end = { x: e.clientX, y: e.clientY };
        redraw();
      } else if (e.pointerType === 'mouse' && pointerId < 0) {
        sandboxHover = { x: e.clientX, y: e.clientY };
        redraw();
      }
      return;
    }

    if (!state.runningMode) return;
    if (pointerId < 0 && e.pointerType === 'mouse') {
      const h = pickUnit({ x: e.clientX, y: e.clientY });
      const nextKey = h?.key ?? '';
      if (state.hoveredKey !== nextKey) {
        state = { ...state, hoveredKey: nextKey };
        emitState();
      }
      canvas.classList.toggle('attack-hover', !!h && h.faction !== state.activeSide && currentSelected().length > 0);
      return;
    }

    if (e.pointerId !== pointerId || multiFinger || cancelDrag) return;
    const end = { x: e.clientX, y: e.clientY };
    if (Math.hypot(end.x - dragStart.x, end.y - dragStart.y) < (pointerButton === 2 ? 12 : 5)) return;
    if (isTouch && !longPress) {
      window.clearTimeout(longTimer);
      return;
    }
    e.stopImmediatePropagation();
    battleGesture = { start: dragStart, end, type: pointerButton === 2 || longPress ? 'order' : 'box' };
    redraw();
  };

  const onPointerEnd = (e: PointerEvent) => {
    activeFingers.delete(e.pointerId);
    window.clearTimeout(longTimer);

    if (state.sandboxEditing) {
      if (e.pointerId !== pointerId) return;
      pointerId = -1;
      const gDrag = sandboxDrag;
      sandboxDrag = null;
      redraw();
      if (e.type === 'pointercancel' || !sandboxTool || !gDrag) return;
      e.stopImmediatePropagation();
      const a = arena.ground(gDrag.start.x, gDrag.start.y);
      const b = arena.ground(e.clientX, e.clientY);
      const span = Math.hypot(b.x - a.x, b.y - a.y);
      const dragPx = Math.hypot(e.clientX - gDrag.start.x, e.clientY - gDrag.start.y);
      const isLine = dragPx > 14 && span > 45;
      const wx = isLine ? (a.x + b.x) / 2 : b.x;
      const wy = isLine ? (a.y + b.y) / 2 : b.y;
      for (const fn of sandboxListeners) {
        fn({
          worldX: wx,
          worldY: wy,
          normX: wx / WIDTH,
          normY: wy / HEIGHT,
          facing: isLine ? computeDragFacing(a, b) : sandboxTool.facing,
          width: isLine ? Math.max(40, Math.min(1200, span)) : sandboxTool.width,
          button: 0,
          shiftKey: e.shiftKey,
          tool: sandboxTool,
        });
      }
      return;
    }

    if (!state.runningMode || e.pointerId !== pointerId) return;
    pointerId = -1;
    const end = { x: e.clientX, y: e.clientY };
    const drag = Math.hypot(end.x - dragStart.x, end.y - dragStart.y) > (pointerButton === 2 ? 12 : 5);
    const hit = pickUnit(end);
    const g = battleGesture;
    battleGesture = null;
    redraw();

    if (cancelDrag || multiFinger || e.type === 'pointercancel') return;
    if (!isTouch && (pointerButton === 0 || currentSelected().length > 0)) e.stopImmediatePropagation();
    if (isTouch && drag && !longPress) return;

    if (g?.type === 'box' && drag) {
      const boxPicked = units.filter(u => {
        if (!owned(u)) return false;
        const p = projectPoint(u);
        return p.visible && (p.x - dragStart.x) * (p.x - end.x) <= 0 && (p.y - dragStart.y) * (p.y - end.y) <= 0;
      });
      bridge.selectKeys(
        boxPicked.map(u => u.key),
        { additive: e.shiftKey, toggle: e.ctrlKey || e.metaKey },
      );
      return;
    }

    const hostile = hit && currentSelected().some(u => u.faction !== hit.faction);
    if ((isTouch || pointerButton === 2) && hostile && !drag) {
      issueAttack(hit);
      return;
    }

    if (pointerButton === 0 && !longPress && (!isTouch || hit)) {
      if (hit) {
        if (hit.faction !== state.activeSide) lastTarget = hit;
        const sameDouble = e.timeStamp - prevLeftAt < 330 && hit.key === prevLeftKey;
        const picked = sameDouble
          ? units.filter(u => {
              const p = projectPoint(u);
              return (
                u.kind === hit.kind &&
                u.faction === hit.faction &&
                p.visible &&
                p.x >= 0 &&
                p.y >= 0 &&
                p.x <= innerWidth &&
                p.y <= innerHeight
              );
            })
          : [hit];
        bridge.selectKeys(
          picked.map(u => u.key),
          {
            additive: e.shiftKey,
            toggle: e.ctrlKey || e.metaKey,
            inspect: hit.key,
          },
        );
        prevLeftAt = e.timeStamp;
        prevLeftKey = hit.key;
      } else {
        if (!e.shiftKey && !e.ctrlKey && !e.metaKey) bridge.clearSelection();
      }
      return;
    }

    if (pointerButton === 2 && currentSelected().length > 0) {
      const dblRight = !isTouch && e.timeStamp - prevRightAt < 330;
      for (const { u, ...d } of computeDestinations(dragStart, end, drag)) {
        issueOrder(u, { kind: 'move', ...d, run: runMode || dblRight });
      }
      prevRightAt = e.timeStamp;
    }
  };

  const onContextMenu = (e: MouseEvent) => {
    if (state.sandboxEditing || (state.runningMode && currentSelected().length > 0)) {
      e.preventDefault();
    }
  };

  const onMouseLeave = () => {
    edgeDir = { x: 0, y: 0 };
    sandboxHover = null;
    if (pointerId < 0) window.clearTimeout(longTimer);
    redraw();
  };

  const onMouseMoveEdge = (e: MouseEvent) => {
    if (!state.controllableSides.length || localStorage.getItem('1815-edge-pan') !== '1' || pointerId >= 0) {
      edgeDir = { x: 0, y: 0 };
      return;
    }
    edgeDir = {
      x: e.clientX < 14 ? -1 : e.clientX > innerWidth - 14 ? 1 : 0,
      y: e.clientY < 14 ? -1 : e.clientY > innerHeight - 14 ? 1 : 0,
    };
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (isUiBlocked() || state.sandboxEditing) return;
    if (!state.runningMode) return;

    if (e.code === 'Escape') {
      battleGesture = null;
      cancelDrag = true;
      redraw();
      return;
    }

    const digitMatch = /^Digit(\d)$/.exec(e.code);
    if (digitMatch) {
      const i = Number(digitMatch[1]);
      if (e.altKey && i >= 1 && i <= 6) {
        if (i >= 5) {
          executeAction(i === 5 ? 'diamond' : 'wedge');
        } else {
          const hasCavOnly = currentSelected().length > 0 && currentSelected().every(u => u.kind === 'cuirassier');
          const form = hasCavOnly ? CAVALRY_ALT_FORMS[i - 1] : INFANTRY_ALT_FORMS[i - 1];
          executeAction(form);
        }
      } else if (e.ctrlKey || e.metaKey) {
        bridge.assignGroup(i);
      } else if (i >= 1 && i <= 9) {
        const focus = groupTap.id === i && e.timeStamp - groupTap.time < 350;
        bridge.selectGroup(i, focus);
        groupTap = { id: i, time: e.timeStamp };
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyA') {
      bridge.selectKeys(units.filter(owned).map(u => u.key));
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }

    if (e.code === 'Tab') {
      const list = units.filter(owned);
      if (list.length) {
        const curIdx = list.findIndex(u => state.selectedKeys.has(u.key));
        bridge.selectKeys([list[(curIdx + 1) % list.length].key]);
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }

    const hotkeys: Record<string, CommandActionId> = {
      KeyH: 'halt',
      KeyR: 'run',
      KeyC: 'charge',
      KeyF: 'fire',
      KeyL: 'toggleLimber',
      Backspace: 'withdraw',
    };
    const mapped = hotkeys[e.code];
    if (mapped && currentSelected().length > 0) {
      executeAction(mapped);
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };

  canvas.addEventListener('pointerdown', onPointerDown, true);
  canvas.addEventListener('pointermove', onPointerMove, true);
  canvas.addEventListener('pointerup', onPointerEnd, true);
  canvas.addEventListener('pointercancel', onPointerEnd, true);
  canvas.addEventListener('contextmenu', onContextMenu, true);
  canvas.addEventListener('pointerleave', onMouseLeave);
  canvas.addEventListener('mousemove', onMouseMoveEdge);
  window.addEventListener('keydown', onKeyDown, true);

  const bridge: LegacyCommandBridgeHandle = {
    getState: () => state,
    onStateChange(listener) {
      stateListeners.add(listener);
      return () => {
        stateListeners.delete(listener);
      };
    },
    onFeedback(listener) {
      feedbackListeners.add(listener);
      return () => {
        feedbackListeners.delete(listener);
      };
    },
    onSandboxGroundAction(listener) {
      sandboxListeners.add(listener);
      return () => {
        sandboxListeners.delete(listener);
      };
    },
    setHoveredKey(key) {
      if (state.hoveredKey === key) return;
      state = { ...state, hoveredKey: key };
      emitState();
    },
    selectKeys(keys, opts: SelectKeysOptions = {}) {
      const incoming = [...keys];
      const next = new Set<string>(opts.additive || opts.toggle ? state.selectedKeys : []);
      for (const k of incoming) {
        const u = units.find(item => item.key === k);
        if (!u) continue;
        // 若不处于增删模式，允许点选敌军查看情报（但不加入己方可下令编组，仅作为 inspectedKey）
        if (!opts.additive && !opts.toggle && !owned(u)) {
          state = {
            ...state,
            selectedKeys: new Set([k]),
            inspectedKey: opts.inspect !== undefined ? (opts.inspect ?? '') : k,
          };
          emitState();
          if (opts.focus) bridge.focusUnit(k);
          return;
        }
        if (owned(u)) {
          if (opts.toggle && next.has(k)) next.delete(k);
          else next.add(k);
        }
      }
      const inspectedKey =
        opts.inspect !== undefined ? (opts.inspect ?? '') : (incoming[0] ?? (next.size ? [...next][0] : ''));
      state = { ...state, selectedKeys: next, inspectedKey };
      emitState();
      if (opts.focus && inspectedKey) bridge.focusUnit(inspectedKey);
    },
    clearSelection() {
      if (!state.selectedKeys.size && !state.inspectedKey) return;
      state = { ...state, selectedKeys: new Set<string>(), inspectedKey: '' };
      emitState();
    },
    focusUnit(key) {
      const u = units.find(item => item.key === key);
      if (u) {
        arena.userAt = performance.now();
        arena.focus(u.x, u.y, 130);
      }
    },
    executeAction,
    setActiveSide(side) {
      if (state.activeSide === side) return;
      state = { ...state, activeSide: side, selectedKeys: new Set<string>(), inspectedKey: '' };
      emitState();
    },
    assignGroup(groupNumber, keys) {
      if (groupNumber < 1 || groupNumber > 9) return;
      const list = [...(keys ?? state.selectedKeys)].filter(k => {
        const u = units.find(item => item.key === k);
        return u && owned(u);
      });
      const nextGroups = new Map(state.groups);
      nextGroups.set(groupNumber, list);
      state = { ...state, groups: nextGroups };
      emitFeedback({ ok: true, message: `已编入第 ${groupNumber} 队` });
      emitState();
    },
    selectGroup(groupNumber, focus) {
      const members = state.groups.get(groupNumber);
      if (!members?.length) return;
      const valid = members.filter(k => units.some(u => u.key === k && u.condition !== 'gone'));
      if (!valid.length) return;
      state = { ...state, selectedKeys: new Set(valid), inspectedKey: valid[0] };
      emitState();
      if (focus) {
        const list = units.filter(u => valid.includes(u.key));
        if (list.length) {
          arena.userAt = performance.now();
          arena.focus(
            list.reduce((n, u) => n + u.x, 0) / list.length,
            list.reduce((n, u) => n + u.y, 0) / list.length,
          );
        }
      }
    },
    setSandboxTool(tool) {
      sandboxTool = tool;
      sandboxDrag = null;
      canvas.classList.toggle('sandbox-place', tool?.mode === 'place');
      canvas.classList.toggle('sandbox-erase', tool?.mode === 'erase');
      state = { ...state, sandboxEditing: tool !== null };
      if (!tool) sandboxHover = null;
      emitState();
      redraw();
    },
    getSandboxTool: () => sandboxTool,
    setControllableSides(sides) {
      state = { ...state, controllableSides: [...sides] };
      emitState();
    },
    setRunningMode(running) {
      state = { ...state, runningMode: running };
      emitState();
    },
    getUnits: () => units,
    reset(sides, running = true) {
      runMode = false;
      pendingCharge = false;
      lastTarget = undefined;
      edgeDir = { x: 0, y: 0 };
      paths.clear();
      battleGesture = null;
      sandboxDrag = null;
      state = {
        activeSide: sides[0] ?? 0,
        controllableSides: [...sides],
        selectedKeys: new Set<string>(),
        inspectedKey: '',
        hoveredKey: '',
        groups: new Map<number, readonly string[]>(),
        runningMode: running,
        sandboxEditing: sandboxTool !== null,
      };
      emitState();
      redraw();
    },
    updateUnits(nextUnits) {
      units = nextUnits.map(u =>
        runMode && state.selectedKeys.has(u.key) && owned(u) && !u.running ? { ...u, running: true } : u,
      );
      if (state.selectedKeys.size || state.inspectedKey) {
        const aliveKeys = new Set(units.filter(u => u.condition !== 'gone').map(u => u.key));
        let changed = false;
        const nextSel = new Set<string>();
        for (const k of state.selectedKeys) {
          if (aliveKeys.has(k)) nextSel.add(k);
          else changed = true;
        }
        const nextInspected = state.inspectedKey && aliveKeys.has(state.inspectedKey) ? state.inspectedKey : '';
        if (changed || nextInspected !== state.inspectedKey) {
          state = { ...state, selectedKeys: nextSel, inspectedKey: nextInspected };
          emitState();
        }
      }
      redraw();
    },
    redraw,
    edgePan(dt) {
      if (state.controllableSides.length && (edgeDir.x || edgeDir.y) && !isUiBlocked()) {
        arena.panView(edgeDir.x * arena.zoom * dt * 0.6, edgeDir.y * arena.zoom * dt * 0.6);
      }
    },
    dispose() {
      canvas.removeEventListener('pointerdown', onPointerDown, true);
      canvas.removeEventListener('pointermove', onPointerMove, true);
      canvas.removeEventListener('pointerup', onPointerEnd, true);
      canvas.removeEventListener('pointercancel', onPointerEnd, true);
      canvas.removeEventListener('contextmenu', onContextMenu, true);
      canvas.removeEventListener('pointerleave', onMouseLeave);
      canvas.removeEventListener('mousemove', onMouseMoveEdge);
      window.removeEventListener('keydown', onKeyDown, true);
      overlay.remove();
      callout.remove();
    },
  };

  return bridge;
}
