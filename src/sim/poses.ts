/**
 * 统一战斗动作契约（Single Source of Truth for Sim / 3D Renderer / Godot Export）。
 *
 * 设计铁律：
 * 1. 纯 TypeScript，零 DOM / Three.js / Math.random 依赖，可直接随 EnginePack 导出至 Godot 4；
 * 2. 所有既有 9 个 Action 保持原名不变，新增动作均通过 POSE_FALLBACK 保证向后兼容零报错；
 * 3. 每个动作显式声明帧数、建议帧率、循环方式、事件帧（枪口焰/命中/脚步）与推荐过渡链，
 *    为后续扩展新动作、骑兵撞飞、炮组协同与跨引擎迁移预留完整接口。
 */

export const ACTIONS = [
    'stand',
    'march',
    'run',
    'retreat',
    'flee',
    'present',
    'aim',
    'fire',
    'lower',
    'load',
    'kneel',
    'kneelAim',
    'kneelFire',
    'kneelLoad',
    'charge',
    'thrust',
    'parry',
    'recoil',
    'knocked',
    'down',
    'getup',
    'command',
    'gallop',
    'slash',
    'rear',
    'crewLoad',
    'crewLay',
    'crewFire',
    'crewPush',
] as const;

export type Action = (typeof ACTIONS)[number];

export const DEATH_MOTIONS = ['die', 'dieForward', 'dieKneel'] as const;
export type DeathMotion = (typeof DEATH_MOTIONS)[number];

export const MOTIONS = [...ACTIONS, ...DEATH_MOTIONS] as const;
export type Motion = (typeof MOTIONS)[number];

export type HDTransition = 'walk_to_run' | 'run_to_stand' | 'run_to_present' | 'charge_prep';
export function hdTransition(prev: Motion, next: Motion): HDTransition | undefined {
    if (prev === next) return;
    if (prev === 'march' && (next === 'run' || next === 'gallop')) return 'walk_to_run';
    if (prev === 'run' && next === 'stand') return 'run_to_stand';
    if (prev === 'run' && (next === 'aim' || next === 'present')) return 'run_to_present';
    if (next === 'charge') return 'charge_prep';
}

export interface PoseEvents {
    readonly muzzleFrame?: number;
    readonly hitFrame?: number;
    readonly footstepFrames?: readonly number[];
    readonly soundHint?: string;
}

export interface PoseTransitions {
    readonly next?: Motion;
    readonly blendFrom?: readonly Motion[];
    readonly interruptible?: boolean;
}

export interface PoseSpec {
    readonly id: Motion;
    readonly label: string;
    readonly frames: number;
    readonly fps: number;
    readonly loop: boolean;
    readonly fallback: Motion;
    readonly events?: PoseEvents;
    readonly transitions?: PoseTransitions;
}

/** 动作元数据与事件帧契约（供 Web 渲染器与未来 Godot 引擎共用）。 */
export const POSE_META: Readonly<Record<Motion, PoseSpec>> = {
    stand: {
        id: 'stand',
        label: '站立待机',
        frames: 4,
        fps: 4,
        loop: true,
        fallback: 'stand',
        transitions: { interruptible: true },
    },
    march: {
        id: 'march',
        label: '扛枪行走',
        frames: 8,
        fps: 10,
        loop: true,
        fallback: 'march',
        events: { footstepFrames: [1, 5], soundHint: 'step_march' },
        transitions: { blendFrom: ['stand', 'lower', 'retreat'], interruptible: true },
    },
    run: {
        id: 'run',
        label: '战术奔跑',
        frames: 8,
        fps: 14,
        loop: true,
        fallback: 'run',
        events: { footstepFrames: [1, 5], soundHint: 'step_run' },
        transitions: { blendFrom: ['march', 'stand'], interruptible: true },
    },
    retreat: {
        id: 'retreat',
        label: '有序撤退',
        frames: 6,
        fps: 10,
        loop: true,
        fallback: 'march',
        events: { footstepFrames: [1, 4], soundHint: 'step_march' },
        transitions: { blendFrom: ['stand', 'aim', 'march'], interruptible: true },
    },
    flee: {
        id: 'flee',
        label: '溃逃逃跑',
        frames: 8,
        fps: 15,
        loop: true,
        fallback: 'run',
        events: { footstepFrames: [1, 5], soundHint: 'step_run' },
        transitions: { interruptible: true },
    },
    present: {
        id: 'present',
        label: '举枪起势',
        frames: 4,
        fps: 14,
        loop: false,
        fallback: 'aim',
        transitions: { next: 'aim', blendFrom: ['stand', 'march', 'load'], interruptible: true },
    },
    aim: {
        id: 'aim',
        label: '举枪瞄准',
        frames: 4,
        fps: 5,
        loop: true,
        fallback: 'aim',
        transitions: { next: 'fire', blendFrom: ['present', 'load'], interruptible: true },
    },
    fire: {
        id: 'fire',
        label: '射击与后坐',
        frames: 4,
        fps: 15,
        loop: false,
        fallback: 'aim',
        events: { muzzleFrame: 1, soundHint: 'musket_fire' },
        transitions: { next: 'load', blendFrom: ['aim'], interruptible: false },
    },
    lower: {
        id: 'lower',
        label: '收枪回扛',
        frames: 3,
        fps: 12,
        loop: false,
        fallback: 'stand',
        transitions: { next: 'stand', blendFrom: ['aim', 'fire', 'load'], interruptible: true },
    },
    load: {
        id: 'load',
        label: '拔通条装弹',
        frames: 8,
        fps: 5,
        loop: false,
        fallback: 'load',
        transitions: { next: 'lower', blendFrom: ['fire'], interruptible: true },
    },
    kneel: {
        id: 'kneel',
        label: '单膝跪姿',
        frames: 4,
        fps: 12,
        loop: false,
        fallback: 'kneel',
        transitions: { next: 'kneelAim', blendFrom: ['stand', 'march'], interruptible: true },
    },
    kneelAim: {
        id: 'kneelAim',
        label: '跪姿瞄准',
        frames: 2,
        fps: 4,
        loop: true,
        fallback: 'kneel',
        transitions: { next: 'kneelFire', blendFrom: ['kneel', 'kneelLoad'], interruptible: true },
    },
    kneelFire: {
        id: 'kneelFire',
        label: '跪姿射击',
        frames: 4,
        fps: 15,
        loop: false,
        fallback: 'kneel',
        events: { muzzleFrame: 1, soundHint: 'musket_fire' },
        transitions: { next: 'kneelLoad', blendFrom: ['kneelAim'], interruptible: false },
    },
    kneelLoad: {
        id: 'kneelLoad',
        label: '跪姿装弹',
        frames: 8,
        fps: 5,
        loop: false,
        fallback: 'kneelLoad',
        transitions: { next: 'kneelAim', blendFrom: ['kneelFire'], interruptible: true },
    },
    charge: {
        id: 'charge',
        label: '刺刀冲锋',
        frames: 8,
        fps: 15,
        loop: true,
        fallback: 'run',
        events: { footstepFrames: [1, 5], soundHint: 'charge_shout' },
        transitions: { blendFrom: ['run', 'march', 'stand'], interruptible: true },
    },
    thrust: {
        id: 'thrust',
        label: '刺刀突刺',
        frames: 6,
        fps: 14,
        loop: true,
        fallback: 'thrust',
        events: { hitFrame: 3, soundHint: 'melee_thrust' },
        transitions: { blendFrom: ['charge', 'parry', 'stand'], interruptible: true },
    },
    parry: {
        id: 'parry',
        label: '枪身格挡',
        frames: 4,
        fps: 12,
        loop: false,
        fallback: 'thrust',
        events: { hitFrame: 1, soundHint: 'melee_parry' },
        transitions: { next: 'thrust', blendFrom: ['thrust', 'charge'], interruptible: true },
    },
    recoil: {
        id: 'recoil',
        label: '受击踉跄',
        frames: 3,
        fps: 12,
        loop: false,
        fallback: 'recoil',
        transitions: { next: 'stand', interruptible: false },
    },
    knocked: {
        id: 'knocked',
        label: '撞飞翻滚',
        frames: 4,
        fps: 12,
        loop: false,
        fallback: 'recoil',
        transitions: { next: 'down', interruptible: false },
    },
    down: {
        id: 'down',
        label: '倒地挣扎',
        frames: 2,
        fps: 4,
        loop: true,
        fallback: 'die',
        transitions: { next: 'getup', blendFrom: ['knocked'], interruptible: false },
    },
    getup: {
        id: 'getup',
        label: '撑地爬起',
        frames: 4,
        fps: 8,
        loop: false,
        fallback: 'kneel',
        transitions: { next: 'stand', blendFrom: ['down'], interruptible: false },
    },
    command: {
        id: 'command',
        label: '军官挥刀号令',
        frames: 6,
        fps: 10,
        loop: false,
        fallback: 'aim',
        events: { hitFrame: 2, soundHint: 'officer_order' },
        transitions: { next: 'stand', interruptible: true },
    },
    gallop: {
        id: 'gallop',
        label: '骑兵疾驰',
        frames: 8,
        fps: 16,
        loop: true,
        fallback: 'run',
        events: { footstepFrames: [0, 2, 4, 6], soundHint: 'hoof_gallop' },
        transitions: { blendFrom: ['run', 'march'], interruptible: true },
    },
    slash: {
        id: 'slash',
        label: '马刀劈砍',
        frames: 6,
        fps: 14,
        loop: true,
        fallback: 'thrust',
        events: { hitFrame: 3, soundHint: 'melee_slash' },
        transitions: { blendFrom: ['charge', 'gallop'], interruptible: true },
    },
    rear: {
        id: 'rear',
        label: '战马人立',
        frames: 6,
        fps: 10,
        loop: false,
        fallback: 'stand',
        transitions: { next: 'stand', blendFrom: ['charge', 'gallop'], interruptible: true },
    },
    crewLoad: {
        id: 'crewLoad',
        label: '炮手装填',
        frames: 8,
        fps: 6,
        loop: true,
        fallback: 'load',
        transitions: { next: 'crewLay', interruptible: true },
    },
    crewLay: {
        id: 'crewLay',
        label: '炮手瞄准',
        frames: 4,
        fps: 6,
        loop: true,
        fallback: 'aim',
        transitions: { next: 'crewFire', interruptible: true },
    },
    crewFire: {
        id: 'crewFire',
        label: '炮手点火后退',
        frames: 4,
        fps: 12,
        loop: false,
        fallback: 'recoil',
        events: { muzzleFrame: 1, soundHint: 'cannon_fire' },
        transitions: { next: 'crewLoad', interruptible: false },
    },
    crewPush: {
        id: 'crewPush',
        label: '炮手推炮',
        frames: 8,
        fps: 9,
        loop: true,
        fallback: 'march',
        transitions: { next: 'crewLay', interruptible: true },
    },
    die: {
        id: 'die',
        label: '仰倒阵亡',
        frames: 6,
        fps: 12,
        loop: false,
        fallback: 'die',
        transitions: { interruptible: false },
    },
    dieForward: {
        id: 'dieForward',
        label: '前扑阵亡',
        frames: 6,
        fps: 12,
        loop: false,
        fallback: 'die',
        transitions: { interruptible: false },
    },
    dieKneel: {
        id: 'dieKneel',
        label: '跪倒阵亡',
        frames: 6,
        fps: 12,
        loop: false,
        fallback: 'die',
        transitions: { interruptible: false },
    },
};

/** 扁平回退表：任何新动作在旧图集或未实装兵种上都可安全降级，绝不报错。 */
export const POSE_FALLBACK: Readonly<Record<Motion, Motion>> = Object.fromEntries(
    MOTIONS.map(m => [m, POSE_META[m].fallback]),
) as Record<Motion, Motion>;

/** 在可用动作集合中解析最匹配的动作键（含多跳回退与防循环保护）。 */
export function resolveMotion(
    wanted: Motion,
    available: ReadonlySet<string> | Readonly<Record<string, unknown>>,
): Motion {
    const has = (m: Motion) => (available instanceof Set ? available.has(m) : Object.hasOwn(available, m));
    let cur: Motion = wanted;
    for (let hop = 0; hop < 8; hop++) {
        if (has(cur)) return cur;
        const next = POSE_FALLBACK[cur] ?? 'stand';
        if (next === cur) break;
        cur = next;
    }
    return has('stand') ? 'stand' : (Array.from(available instanceof Set ? available : Object.keys(available))[0] as Motion) ?? 'stand';
}

/** 根据士兵 ID 稳定分配 3 种死亡动画，避免相邻士兵倒地千篇一律。 */
export function deathVariantFor(soldierId: number): DeathMotion {
    const hash = Math.imul(soldierId ^ 0x9e3779b1, 0x85ebca6b) >>> 0;
    return DEATH_MOTIONS[hash % DEATH_MOTIONS.length];
}
