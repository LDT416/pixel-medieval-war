/**
 * R6-01 第 9 节：将领性格决策权重表，以及全 AI 唯一的耐心/冷却/承诺锁定时间常数定义处（满足 A1）。
 * 所有其他 src/sim/ai/** 模块不得自行定义耐心、冷却、锁定或阶段时长阈值常数。
 */
import type {Trait} from '../arenaTypes';

export interface GeneralPersonality {
    readonly trait: Trait;
    /** 火力准备完成所需的决定点可见减员门槛（0~1） */
    readonly prepLossThreshold: number;
    /** 火力准备完成所需的决定点平均动摇门槛（0~1） */
    readonly prepWaverThreshold: number;
    /** 火力准备耐心兜底帧数（reasonType='patience'，仅用于火力准备→主攻） */
    readonly prepPatienceTicks: number;
    /** 主攻发起/维持所偏好的决定点局部兵力比 */
    readonly preferredMainRatio: number;
    /** 包抄动作（envelop）的效用加分 */
    readonly envelopBonus: number;
    /** 刺刀冲锋（assault.ts）得分倍率 */
    readonly chargeScoreMult: number;
    /** 主动后撤重整（retreat_rally）的兵力比例阈值 */
    readonly retreatStrengthThreshold: number;
    /** 主动后撤重整的士气阈值 */
    readonly retreatMoraleThreshold: number;
    /** 近卫投入是否要求必须先观测到敌方预备队已投入 */
    readonly guardRequiresEnemyReserveSeen: boolean;
    /** 守方是否使用反斜面防御 */
    readonly useReverseSlope: boolean;
    /** 守方反斜面偏好加分（cautious 最高） */
    readonly reverseSlopeBonus: number;
    /** 选主攻方向时对开阔地形的权重 */
    readonly opennessWeight: number;
    /** 选主攻方向时对无依托端头/侧翼的权重 */
    readonly flankWeaknessWeight: number;
    /** 选主攻方向时对薄弱兵力的权重 */
    readonly weaknessWeight: number;
}

export const PERSONALITIES: Readonly<Record<Trait, GeneralPersonality>> = {
    aggressive: {
        trait: 'aggressive',
        prepLossThreshold: 0.05,
        prepWaverThreshold: 0.24,
        prepPatienceTicks: 1650,
        preferredMainRatio: 1.35,
        envelopBonus: -12,
        chargeScoreMult: 1.60,
        retreatStrengthThreshold: 0.51,
        retreatMoraleThreshold: 46,
        guardRequiresEnemyReserveSeen: false,
        useReverseSlope: false,
        reverseSlopeBonus: 0,
        opennessWeight: 0.22,
        flankWeaknessWeight: 0.18,
        weaknessWeight: 0.55,
    },
    cunning: {
        trait: 'cunning',
        prepLossThreshold: 0.08,
        prepWaverThreshold: 0.30,
        prepPatienceTicks: 2100,
        preferredMainRatio: 1.55,
        envelopBonus: 42,
        chargeScoreMult: 1.05,
        retreatStrengthThreshold: 0.61,
        retreatMoraleThreshold: 50,
        guardRequiresEnemyReserveSeen: true,
        useReverseSlope: true,
        reverseSlopeBonus: 8,
        opennessWeight: 0.14,
        flankWeaknessWeight: 0.32,
        weaknessWeight: 0.65,
    },
    steadfast: {
        trait: 'steadfast',
        prepLossThreshold: 0.08,
        prepWaverThreshold: 0.30,
        prepPatienceTicks: 2400,
        preferredMainRatio: 1.45,
        envelopBonus: 2,
        chargeScoreMult: 0.90,
        retreatStrengthThreshold: 0.58,
        retreatMoraleThreshold: 48,
        guardRequiresEnemyReserveSeen: false,
        useReverseSlope: true,
        reverseSlopeBonus: 14,
        opennessWeight: 0.12,
        flankWeaknessWeight: 0.20,
        weaknessWeight: 0.60,
    },
    cautious: {
        trait: 'cautious',
        prepLossThreshold: 0.12,
        prepWaverThreshold: 0.34,
        prepPatienceTicks: 2700,
        preferredMainRatio: 1.65,
        envelopBonus: 0,
        chargeScoreMult: 0.55,
        retreatStrengthThreshold: 0.66,
        retreatMoraleThreshold: 52,
        guardRequiresEnemyReserveSeen: true,
        useReverseSlope: true,
        reverseSlopeBonus: 34,
        opennessWeight: 0.10,
        flankWeaknessWeight: 0.22,
        weaknessWeight: 0.68,
    },
};

export function getPersonality(trait: Trait): GeneralPersonality {
    return PERSONALITIES[trait] ?? PERSONALITIES.cunning;
}

/**
 * 全 AI 唯一的周期、冷却、承诺锁定、协同 TTL 常数表（A1 硬约束）。
 */
export const AI_TIMING = {
    /** L1 总司令常规评估周期（帧） */
    l1EvalInterval: 300,
    /** L2 战术官（步兵营/骑兵/炮兵）常规评估周期（帧） */
    l2EvalInterval: 30,
    /** 感知历史窗口：判定近期开火、近期可见减员、历史对比（帧） */
    perceptionWindowTicks: 300,
    /** 感知火力频率对比的历史回望窗口（帧） */
    fireRateHistoryTicks: 600,
    /** L1 主攻受挫评估所需最短主攻持续时间（帧） */
    mainStallMinTicks: 1500,
    /** L1 主攻改向后的方向锁定期（帧） */
    mainRedirectLockTicks: 1800,
    /** L1 预备队两次投入间的最短调度间隔（帧），避免单帧倾巢而出 */
    reserveDispatchCooldown: 180,
    /** L2 当前动作惯性加分 */
    inertiaBonus: 15,
    /** L2 承诺锁定期：推进 / 对射 / 牵制 */
    lockAdvanceFire: 120,
    /** L2 承诺锁定期：包抄 / 补缺口 / 利用掩体 / 结方阵 / 折钩 */
    lockManeuver: 180,
    /** L2 承诺锁定期：换防 / 夺点 */
    lockReliefObjective: 240,
    /** L2 承诺锁定期：后撤重整 */
    lockRetreatRally: 300,
    /** 包抄触发：敌营正面被己方钉住对射的最短时间（帧） */
    envelopPinMinTicks: 600,
    /** 跨兵种请求有效期：轰方阵（帧） */
    bombardSquareTtl: 240,
    /** 跨兵种请求有效期：侧翼钉住（帧） */
    flankPinnedTtl: 360,
    /** 跨兵种请求有效期：火力准备（帧） */
    prepFireTtl: 360,
    /** 跨兵种请求有效期：掩护炮兵（帧） */
    coverBatteryTtl: 360,
    /** 骑兵威慑牵制持续时长下限与上限（帧） */
    threatenMinTicks: 200,
    threatenMaxTicks: 400,
    /** 骑兵追击最长持续帧数 */
    pursueMaxTicks: 360,
    /** 骑兵威慑任务结束后的冷却（帧） */
    threatenCooldownTicks: 900,
    /** 守方局部反击后返回原阵位的最长时间（帧） */
    localCounterMaxTicks: 420,
    /** 火力准备至少持续的炮击检验时间（帧，待大炮群完成转向轰出准备齐射） */
    prepMinBombardTicks: 780,
    /** 火力准备后期先遣牵制营出击前置时间（帧，让牵制营在 T_main 附近准点建立有效射程对射） */
    feintLeadTicks: 300,
    /** 主攻后掩护战区接敌前出的最短观察间隔（帧） */
    screenCommitMinTicks: 360,
    /** 火力准备期等待决定点集结的最大延长帧数 */
    prepConcentrateWaitTicks: 1350,
    /** C6 震荡检测滑动窗口与单对动作最大允许来回切换次数 */
    oscillationWindowTicks: 1200,
    oscillationMaxPairSwitches: 4,
} as const;
