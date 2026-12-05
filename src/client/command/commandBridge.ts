/**
 * R5-04 & R5-05 Cross-Session Command Bridge Event Contract.
 *
 * Ownership boundary (see R5-00 Section 5):
 * - R5-04 owns 3D picking, box-select, right-click move/attack/drag-line, hotkeys, and 3D ground overlays,
 *   implementing CommandBridge and broadcasting CommandSelectionState changes.
 * - R5-05 owns unit cards, unit detail card, tactical command bar, and 3D sandbox drawer,
 *   consuming CommandSelectionState and invoking CommandBridge methods without attaching competing canvas pointer listeners.
 */

import type { CommanderOrderId, CommanderOrderState, Faction, Kind } from '../../sim/arenaTypes';
import type { UnitView } from '../../sim/formationSnapshot';
import type { Variant } from '../../sim/units/roster';

export interface CommandSelectionState {
  activeSide: Faction;
  controllableSides: Faction[];
  selectedKeys: ReadonlySet<string>;
  inspectedKey: string;
  hoveredKey: string;
  /** Hotkey control groups 1..9 mapped to ordered unit keys. */
  groups: ReadonlyMap<number, readonly string[]>;
  /** Tactical sprint/run order stance (toggled via R / run button). */
  runningMode: boolean;
  /** True when live battle HUD command dock should be visible. */
  battleActive: boolean;
  /** When true, battlefield ground pointer clicks are routed to the sandbox placement tool. */
  sandboxEditing: boolean;
}

export type CommandActionId =
  | 'line'
  | 'column'
  | 'square'
  | 'skirmish'
  | 'diamond'
  | 'wedge'
  | 'battery'
  | 'limber'
  | 'unlimber'
  | 'toggleLimber'
  | 'halt'
  | 'hold'
  | 'run'
  | 'toggleRun'
  | 'charge'
  | 'fire'
  | 'fireAtWill'
  | 'holdFire'
  | 'volley'
  | 'platoonFire'
  | 'rankFire'
  | 'ammoAuto'
  | 'ammoRound'
  | 'ammoScatter'
  | 'ammoShell'
  | 'withdraw'
  | 'rally'
  | 'face';

export interface CommanderOrderSnapshot {
  tick: number;
  faction: Faction;
  orders: CommanderOrderState;
  broken: boolean;
  ended: boolean;
  canIssue: boolean;
}

export interface SelectKeysOptions {
  /** Shift-select: add keys to existing selection. */
  additive?: boolean;
  /** Ctrl-select: toggle keys in/out of existing selection. */
  toggle?: boolean;
  /** Explicit key for unit inspection panel; null clears inspection. */
  inspect?: string | null;
  /** Smoothly pan camera to focus the primary selected unit. */
  focus?: boolean;
}

export type SandboxPlacementMode = 'place' | 'move' | 'erase' | 'select';

export interface SandboxPlacementTool {
  mode: SandboxPlacementMode;
  faction: Faction;
  kind: Kind;
  variant: Variant | null;
  /** Default facing angle in radians. */
  facing?: number;
  /** Optional formation frontage width in world pixels. */
  width?: number;
  /** Optional batch placement count (defaults to 1). */
  count?: number;
  /** Optional catalog unit ID (supports future Cthulhu/Siege/Naval roster entries). */
  catalogUnitId?: string;
  /** Snap placement coordinates to tactical grid when true. */
  snapToGrid?: boolean;
}

export interface SandboxGroundActionEvent {
  worldX: number;
  worldY: number;
  /** Normalized map coordinates in [0, 1]. */
  normX: number;
  normY: number;
  facing?: number;
  width?: number;
  button: number;
  shiftKey: boolean;
  tool: SandboxPlacementTool;
}

export interface CommandFeedback {
  ok: boolean;
  action?: CommandActionId | string;
  message: string;
  tick?: number;
}

export type CommandStateListener = (state: Readonly<CommandSelectionState>) => void;
export type SandboxGroundActionListener = (event: SandboxGroundActionEvent) => void;
export type CommandFeedbackListener = (feedback: CommandFeedback) => void;

export interface CommandBridge {
  /** Read the current immutable-view command selection snapshot. */
  getState(): Readonly<CommandSelectionState>;
  /** Subscribe to selection/hover/group/mode updates. Returns an unsubscribe callback. */
  onStateChange(listener: CommandStateListener): () => void;
  /** Subscribe to command execution feedback messages (HUD toast / voice cue). */
  onFeedback(listener: CommandFeedbackListener): () => void;
  /** Subscribe to battlefield ground clicks/drags while sandboxEditing is active. */
  onSandboxGroundAction(listener: SandboxGroundActionListener): () => void;

  /** Sync unit card hover highlight into 3D battlefield overlay. */
  setHoveredKey(key: string): void;
  /** Select one or more units by key from HUD cards or tactical groups. */
  selectKeys(keys: Iterable<string>, opts?: SelectKeysOptions): void;
  /** Clear current selection and inspection focus. */
  clearSelection(): void;
  /** Move camera smoothly to focus the given unit key. */
  focusUnit(key: string): void;
  /** Dispatch a tactical formation/stance/order action to the current selection. */
  executeAction(actionId: CommandActionId): boolean;
  /** Switch active controllable side (e.g. dual-control sandbox). */
  setActiveSide(side: Faction): void;
  /** Bind control group 1..9 to given keys (or current selection when omitted). */
  assignGroup(groupNumber: number, keys?: Iterable<string>): void;
  /** Recall control group 1..9, optionally centering camera on the group. */
  selectGroup(groupNumber: number, focus?: boolean): void;
  /** Activate or deactivate a 3D sandbox placement tool (toggles sandboxEditing). */
  setSandboxTool(tool: SandboxPlacementTool | null): void;
  /** Query the active sandbox placement tool, or null when not editing. */
  getSandboxTool(): SandboxPlacementTool | null;

  /** Optional lifecycle helpers for main.ts / R5-04 integration. */
  setControllableSides?(sides: Faction[]): void;
  setRunningMode?(running: boolean): void;
  setBattleActive?(active: boolean): void;
  isActive?(): boolean;
  getUnits?(): readonly UnitView[];
  /** Commander Active Orders (Imperial Eagle Rally / Grand Charge / Grand Battery). */
  issueCommanderOrder?(orderId: CommanderOrderId): boolean;
  getCommanderOrderSnapshot?(): CommanderOrderSnapshot | null;
}

/** Create a clean initial CommandSelectionState snapshot. */
export function createInitialCommandSelectionState(
  overrides: Partial<CommandSelectionState> = {},
): CommandSelectionState {
  return {
    activeSide: overrides.activeSide ?? 0,
    controllableSides: overrides.controllableSides ? [...overrides.controllableSides] : [],
    selectedKeys: overrides.selectedKeys ?? new Set<string>(),
    inspectedKey: overrides.inspectedKey ?? '',
    hoveredKey: overrides.hoveredKey ?? '',
    groups: overrides.groups ?? new Map<number, readonly string[]>(),
    runningMode: overrides.runningMode ?? false,
    battleActive: overrides.battleActive ?? false,
    sandboxEditing: overrides.sandboxEditing ?? false,
  };
}

/**
 * Lightweight no-op CommandBridge implementation usable in unit tests or early UI boot
 * before R5-04 mounts the live 3D command controller.
 */
export function createNoopCommandBridge(
  initial: Partial<CommandSelectionState> = {},
): CommandBridge {
  let state = createInitialCommandSelectionState(initial);
  let sandboxTool: SandboxPlacementTool | null = null;
  const stateListeners = new Set<CommandStateListener>();
  const feedbackListeners = new Set<CommandFeedbackListener>();
  const sandboxListeners = new Set<SandboxGroundActionListener>();

  const emitState = () => {
    for (const listener of stateListeners) listener(state);
  };

  return {
    getState: () => state,
    onStateChange(listener) {
      stateListeners.add(listener);
      return () => { stateListeners.delete(listener); };
    },
    onFeedback(listener) {
      feedbackListeners.add(listener);
      return () => { feedbackListeners.delete(listener); };
    },
    onSandboxGroundAction(listener) {
      sandboxListeners.add(listener);
      return () => { sandboxListeners.delete(listener); };
    },
    setHoveredKey(key) {
      if (state.hoveredKey === key) return;
      state = { ...state, hoveredKey: key };
      emitState();
    },
    selectKeys(keys, opts = {}) {
      const next = new Set<string>(opts.additive || opts.toggle ? state.selectedKeys : []);
      const list = [...keys];
      for (const k of list) {
        if (opts.toggle && next.has(k)) next.delete(k);
        else next.add(k);
      }
      const inspectedKey = opts.inspect !== undefined ? (opts.inspect ?? '') : (list[0] ?? (next.size ? [...next][0] : ''));
      state = { ...state, selectedKeys: next, inspectedKey };
      emitState();
    },
    clearSelection() {
      state = { ...state, selectedKeys: new Set<string>(), inspectedKey: '' };
      emitState();
    },
    focusUnit() {
      // Implemented by R5-04 camera controller.
    },
    executeAction(actionId) {
      for (const listener of feedbackListeners) {
        listener({ ok: false, action: actionId, message: 'Command controller not attached' });
      }
      return false;
    },
    setActiveSide(side) {
      if (state.activeSide === side) return;
      state = { ...state, activeSide: side, selectedKeys: new Set<string>(), inspectedKey: '' };
      emitState();
    },
    assignGroup(groupNumber, keys) {
      if (groupNumber < 1 || groupNumber > 9) return;
      const nextGroups = new Map(state.groups);
      nextGroups.set(groupNumber, [...(keys ?? state.selectedKeys)]);
      state = { ...state, groups: nextGroups };
      emitState();
    },
    selectGroup(groupNumber) {
      const members = state.groups.get(groupNumber);
      if (!members?.length) return;
      state = { ...state, selectedKeys: new Set(members), inspectedKey: members[0] };
      emitState();
    },
    setSandboxTool(tool) {
      sandboxTool = tool;
      state = { ...state, sandboxEditing: tool !== null };
      emitState();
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
    setBattleActive(active) {
      state = { ...state, battleActive: active };
      emitState();
    },
    getUnits: () => [],
    issueCommanderOrder(orderId) {
      for (const listener of feedbackListeners) {
        listener({ ok: false, action: orderId, message: 'Command controller not attached' });
      }
      return false;
    },
    getCommanderOrderSnapshot: () => null,
  };
}
