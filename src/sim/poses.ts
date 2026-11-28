/**
 * 动作（pose）接口：任务书 17 第 6.1 节 / 任务书 23 第 0 步。
 *
 * - `ACTIONS`：sim 可以写进 `Soldier.pose` 的全部取值（与 `arenaTypes.ts` 的 `Action` 一一对应，编译期双向校验）。
 * - `LEGACY_MOTIONS`：现有图集里已经画好的动作（渲染层的最终回退目标）。
 * - `POSE_FALLBACK`：新动作 → 现有图集中最接近的动作。渲染层查不到某个动作时，沿这张表一路回退，
 *   直到找到图集里有的动作；`down` 回退到 `die` 并钉在第一帧。
 *
 * 死亡仍由 `hp<=0` 判断，不设 pose；溃逃仍按连状态判断（见 `renderer3d/motionFor.ts`）。
 * 本文件属于 sim：不得引用 three.js / DOM，不含任何随机数。
 */
import type {Action} from './arenaTypes';

export type {Action};

export const ACTIONS = [
    'stand','march','run',
    'present','aim','fire','load',
    'kneel','kneelAim','kneelFire','kneelLoad',
    'charge','thrust','parry','recoil','flee',
    'knocked','down','getup',
    'command',
    'gallop','slash','rear',
    'crewLoad','crewLay','crewFire','crewPush',
] as const satisfies readonly Action[];

// 编译期校验：Action 的每个取值都必须出现在 ACTIONS 里（漏写会在这里报错）。
type Missing = Exclude<Action, typeof ACTIONS[number]>;
const _exhaustive: [Missing] extends [never] ? true : Missing = true;
void _exhaustive;

/** 渲染层的动作：sim 动作 + 死亡（由 hp 推出，不是 pose）。 */
export type Motion = Action | 'die';

/** 现有图集（W5 烘焙图集与旧像素回退图集）里都画好了的动作。 */
export const LEGACY_MOTIONS = ['stand','march','run','aim','load','thrust','recoil','die','flee','kneel','kneelLoad'] as const satisfies readonly Motion[];
export type LegacyMotion = typeof LEGACY_MOTIONS[number];

/** 新动作 → 现有图集中最接近的动作（总则 6.1 表的"后备"列）。 */
export const POSE_FALLBACK: Readonly<Record<Exclude<Motion, LegacyMotion>, Motion>> = {
    present:'aim',
    fire:'recoil',
    kneelAim:'kneel',
    kneelFire:'kneel',
    charge:'run',
    parry:'thrust',
    knocked:'recoil',
    down:'die',
    getup:'kneel',
    command:'aim',
    gallop:'run',
    slash:'thrust',
    rear:'stand',
    crewLoad:'load',
    crewLay:'aim',
    crewFire:'recoil',
    crewPush:'march',
};

/** 回退后需要钉住的帧（`down` 用 `die` 的第一帧：倒地但还活着）。 */
export const FALLBACK_FRAME: Partial<Record<Motion, number>> = {down:0};

export function isAction(v: string): v is Action {
    return (ACTIONS as readonly string[]).includes(v);
}

/**
 * 沿 POSE_FALLBACK 回退，直到 `has(m)` 为真；全都没有时给 `stand`。
 * 返回最终动作，以及回退过程中第一个钉帧（没有则为 -1）。
 */
export function resolveMotion(m: Motion, has: (m: Motion) => boolean): {motion: Motion; pin: number} {
    let pin = -1;
    for (let i = 0; i < 8; i++) {
        if (has(m)) return {motion: m, pin};
        if (pin < 0 && FALLBACK_FRAME[m] !== undefined) pin = FALLBACK_FRAME[m]!;
        const next = (POSE_FALLBACK as Record<string, Motion | undefined>)[m];
        if (!next) break;
        m = next;
    }
    return {motion: 'stand', pin: -1};
}
