/**
 * R6-02 集中配置：所有新增阈值、反应时间常数、指挥半径、枪托系数与玩家自主开关只允许放在本文件。
 */

export const COMMAND_RADIUS = {
    /** 口头指挥半径（px）：将军附近副官喊话，不派传令兵，不会被截杀。 */
    verbal: 350,
    /** 口头指挥生效延迟（tick）。 */
    verbalDelayTicks: 20,
    /** 传令兵最大可派出半径（px）：超过此距离的命令进入待下达队列，将军须先移近。 */
    courierMax: 3200,
    /** 营级命令送达营长所在连后，传遍营内各连的延迟（tick）。 */
    battalionRelayTicks: 12,
    /** 将军阵亡后的指挥空窗期（tick），满此时间后由代理指挥官接任。 */
    generalDeadVacancyTicks: 300,
    /** 将军（参谋部）重新评估目标位置的间隔（tick）。 */
    generalReevalInterval: 150,
    /** 开局展开结束后首轮将军选位宽限帧（tick）。 */
    generalInitGraceTicks: 10,
    /** 将军纪律：通常位于己方一线后方最小距离（px，退却时除外）。 */
    generalBehindFrontMin: 600,
    /** 将军危险区：敌步兵威胁半径（px）。 */
    generalDangerInfDist: 800,
    /** 将军危险区：敌骑兵威胁半径（px）。 */
    generalDangerCavDist: 1500,
    /** 传令兵绕开可见敌营/敌连的安全净距（px，确保 S15 >= 300px）。 */
    courierAvoidEnemyDist: 420,
} as const;

export const REACTION_TICKS = {
    guard: 20,
    line: 30,
    other: 40,
    officerDeadPenalty: 60,
    officerReplaceTicks: 120,
    shakenPenalty: 30,
    heavySmokeThreshold: 0.6,
    heavySmokePenalty: 15,
} as const;

export const BAYONET = {
    /** 上刺刀耗时（tick）：期间可移动，不可装填。 */
    fixTicks: 45,
    /** 未上刺刀时白刃战（枪托格斗）的伤害与命中系数。 */
    unfixedMeleeMult: 0.6,
    /** 敌步兵进入此距离（px）自动触发上刺刀。 */
    autoFixInfantryDist: 150,
    /** 敌军全部离开此距离（px）且持续 unfixSafeTicks 后退下刺刀。 */
    unfixSafeDist: 600,
    unfixSafeTicks: 600,
} as const;

export const REFLEX = {
    // K1 遭侧后攻击转向还击
    hitLogWindow: 300,
    k1TriggerWindow: 150,
    k1MinHits: 3,
    k1FrontConeCos: 0.5, // cos(60°)
    k1BattalionOverrideTicks: 240,

    // K2 让路
    k2CorridorDist: 120,
    k2ExtraWidth: 20,
    k2ReturnTicks: 300,

    // K3 找有利地形
    k3EnemyClearDist: 900,
    k3OrderQuietTicks: 300,
    k3SearchRadius: 250,
    k3CooldownTicks: 1800,

    // K4 严重损失有序后撤
    k4LossWindow: 600,
    k4LossRatio: 0.30,
    k4LowStrengthRatio: 0.50,
    k4LowMorale: 45,
    k4WithdrawMin: 300,
    k4WithdrawMax: 600,
    k4RallyMorale: 60,

    // K5 躲避炮火
    k5ArtilleryWindow: 90,
    k5ArtilleryRadius: 120,
    k5EnemySafeDist: 700,
    k5KneelDuration: 360,

    // K6 敌骑来袭来不及结方阵
    k6CloseVolleyMin: 60,
    k6CloseVolleyMax: 100,

    // K7 敌步兵冲锋来袭
    k7ApproachDist: 200,
    k7CloseVolleyMin: 80,
    k7CloseVolleyMax: 120,
    k7CounterChargeMorale: 60,
    k7CounterChargeEnemyLoss: 0.15,
    k7CounterChargeDist: 60,
} as const;

export const SOLDIER_AI = {
    pollMod: 6,
    intruderPad: 20,
    maxHandlersPerIntruder: 3,
    maxSlotLeaveDist: 40,
    freeLineCos: Math.cos((30 * Math.PI) / 180),
    freeSquareCos: Math.cos((50 * Math.PI) / 180),
    priorityChargeDist: 150,
    priorityCloseDist: 200,
    stragglerDist: 120,
} as const;

export interface PlayerInitiativeConfig {
    k1FlankRetaliate: boolean;
    k2Yield: boolean;
    k3SeekTerrain: boolean;
    k4Withdraw: boolean;
    k5DodgeArtillery: boolean;
    k6AntiCavalry: boolean;
    k7AntiCharge: boolean;
    k8Bayonet: boolean;
    k9Standing: boolean;
}

/** 玩家部队默认启用 1、2、3 级反射及 K2、K5；K3、K4 只对 AI 部队默认开启。 */
export const playerInitiative: PlayerInitiativeConfig = {
    k1FlankRetaliate: true,
    k2Yield: true,
    k3SeekTerrain: false,
    k4Withdraw: false,
    k5DodgeArtillery: true,
    k6AntiCavalry: true,
    k7AntiCharge: true,
    k8Bayonet: true,
    k9Standing: true,
};
