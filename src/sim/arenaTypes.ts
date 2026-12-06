import type { Faction, Kind } from './types';
import type {
    DamageChannel,
    DestructibleStructure,
    EnvironmentWind,
    NavalHullSpec,
    ProjectileArcMode,
    SanityProfile,
    ScaleTier,
    SurfaceKind,
    TheatreMode,
} from './schema/worldWindows';
export type {
    Faction,
    Kind,
    DamageChannel,
    DestructibleStructure,
    EnvironmentWind,
    NavalHullSpec,
    ProjectileArcMode,
    SanityProfile,
    ScaleTier,
    SurfaceKind,
    TheatreMode,
};
export const kinds: Kind[] = ['line_infantry','guard_grenadier','cuirassier','bannerman','field_cannon'];
export const scales = [1200, 2400, 3600] as const;
export const simulationScales = [...scales, 6000, 10000, 20000] as const;
export type Scale = typeof simulationScales[number];
export const TICKS = 30;
import type { Action, Motion } from './poses';
export type { Action, Motion };
/** 连队队形：线列火力最强（骑兵默认双排横队 en bataille），纵队行军快，方阵克骑兵但怕炮，散兵适合轻步兵掩护，楔形/菱形为骑兵可选突击阵。 */
export type Formation = 'line'|'column'|'square'|'battery'|'wedge'|'staff'|'skirmish'|'diamond';
export type BattalionFireMode = 'first'|'platoon'|'rank'|'free';
export type AmmoMode = 'auto'|'round'|'scatter'|'shell';
export type CommanderOrderId = 'rally_cry'|'grand_charge'|'grand_battery';
export interface CommanderOrderSlot {
    cooldownUntil: number;
    activeUntil: number;
}
export type CommanderOrderState = Record<CommanderOrderId, CommanderOrderSlot>;
export interface VeteranBonuses {
    moraleBonus?: number;
    reloadMult?: number;
    meleeBonus?: number;
}
export const COMMANDER_ORDER_SPEC: Record<CommanderOrderId, { cooldownTicks: number; durationTicks: number; label: string }> = {
    rally_cry: { cooldownTicks: 1350, durationTicks: 240, label: '帝国鹰旗 · 重整军心' },
    grand_charge: { cooldownTicks: 1800, durationTicks: 360, label: '全军总攻 · 刺刀冲锋鼓点' },
    grand_battery: { cooldownTicks: 1500, durationTicks: 450, label: '大炮兵集群 · 集中轰击' },
};
export type ChargePhase = 'idle'|'form'|'walk'|'trot'|'gallop'|'charge'|'impact'|'pursue'|'rally';
export type CavalryTask = 'none'|'counter'|'flank'|'pursue'|'threaten'|'battery'|'screen';
export type Order = 'hold'|'advance'|'assault'|'charge'|'reserve'|'rally';
export type Status = 'steady'|'shaken'|'rout'|'gone';
export type BayonetState = 'unfixed'|'fixing'|'fixed';
export type Trait = 'aggressive'|'cautious'|'cunning'|'steadfast';
export type Weather = 'clear'|'rain'|'fog';
export type Posture = 'attack'|'defend';

export interface CommandModel {
    ai: 'courier';
    player: 'instant' | 'courier';
}

export interface AiLogEntry {
    tick: number;
    faction: Faction;
    level: 'L1' | 'L2' | 'L3';
    unitKind: string;
    unitId: number;
    action: string;
    score: number;
    top3: Array<{ action: string; score: number }>;
    reasonType: 'condition' | 'patience' | 'emergency' | 'reflex';
    reason: string;
    data: Record<string, unknown>;
}

export interface HitLogEntry {
    tick: number;
    byCompany: number;
    angle: number;
}

export interface Soldier {
    body: {readonly a:number;readonly b:number;readonly mass:number};
    id: number; faction: Faction; kind: Kind; company: number; slot: number;
    x: number; y: number; vx: number; vy: number; hp: number;
    face: number; moving: boolean; pose: Action; hitAt: number; firedAt: number; fireAt: number;
    ammo:number; shotsFired:number; loadedAt:number; shotTarget:number; kneelUntil:number;
    stride: number; speed: number; cooldown: number; foe: number;
    aimTarget:number; aimX:number; aimY:number; rangeError:number; shotsOnTarget:number;
    /** 火炮朝向（弧度）、炮组人数（0～6）、转向/挂车状态与缴获标记。 */
    aim:number; crew:number; reaimUntil:number; reaimTargetAim:number; reaimKind:'none'|'traverse'|'limber'; captured:boolean;
    px:number; py:number; turnFrames:number; marchUntil:number; staff:boolean; officer:boolean; diedAt:number; escaped:boolean; general: boolean; jx: number; jy: number;
    /** R6-02 个体决策字段：I1/I3 混入敌兵指派、I2 自由射击个体目标、I3 近战受击记录。 */
    intruderFoe?: number;
    freeAimId?: number;
    meleeHitBy?: number;
    meleeHitAt?: number;
    /** R5-01 扩展窗口（可选）：实体体型层级、理智值与主伤害通道。 */
    scaleTier?: ScaleTier;
    sanity?: number;
    maxSanity?: number;
    damageChannel?: DamageChannel;
    /** 动作衔接与撞飞扩展接口（可选，不影响核心确定性数值）。 */
    air?: number;
    airVz?: number;
    knockVx?: number;
    knockVy?: number;
    knockSpin?: number;
    knockBounce?: number;
    knockStartedAt?: number;
    downUntil?: number;
    presentUntil?: number;
    lowerUntil?: number;
    recoilUntil?: number;
    commandUntil?: number;
    reloadDuration?: number;
    cooldownMax?: number;
}
export interface Company {
    objectiveParking?:import('./objectivePassage').ObjectiveParking;
    frontage?:number;
    slotGeometry?:{formation:Formation;files:number;capacity:number;offsets:[number,number][]};
    variant:import("./units/roster").Variant|null;
    id: number; faction: Faction; kind: Kind; name: string; members: Soldier[]; alive: number; peak: number;
    x: number; y: number; hx: number; hy: number; gx: number; gy: number; homeX: number; homeY: number;
    sector:0|1|2; brigade:number; corps:number; ammo:number; fatigue:number; smoke:number;
    fireMode:'first'|'rank'|'platoon'|'free'; firingSince:number; nextGroup:number; firstVolleyAt:number;
    sprintUntil:number; sprintReady:number;
    assaultStage:'idle'|'approach'|'signal'|'rush'|'melee'; assaultUntil:number; assaultReady:number; freshAtStart:boolean;
    cavalryDistances:Map<number,number>; lastHorse:number; leftSquare:number; formedSquareAt:number;
    chargeOpponent:number; lastMelee:number; contactId:number; contactAt:number; blownUntil:number;
    relocated:boolean; limbered:boolean; deployUntil:number; initialFront:number;
    vx:number; vy:number; capacity:number; lastShrink:number; margin:number; formation: Formation; formUntil: number; files: number; ranks: number;
    order: Order; status: Status; morale: number; base: number;
    target: number; forced: number; reloadAt: number;
    engaged: boolean; checkedAt: number; chargeAt: number;
    /** 0 一线 · 1 二线 · 2 近卫预备队 · 3 骑兵 · 4 炮兵 · 5 参谋部 · 6 据点守军 · 7 援军 */
    line: number;
    /** 所属营 id（-1 表示未编入营）与营内槽位；侧翼钩形转向角度与完成时间；最近伤亡记录。 */
    battalion: number; battalionSlot: number; refuseAngle: number; refuseUntil: number; recentLosses: number[];
    /** 骑兵冲锋状态机、战术任务、连续平滑速度、体力计数与追击/威慑状态。 */
    chargePhase: ChargePhase; cavTask: CavalryTask; cavSpeed: number; impactSpeed: number;
    chargeCount: number; restUntil: number; rallyStartAt: number;
    pursueStartX: number; pursueStartY: number; pursueStartTick: number;
    threatenUntil: number; threatenTarget: number;
    flankWaypoint: {x: number; y: number} | null;
    losses:number;volleys:number;routs:number;charges:number;captures:number;wooded:boolean;rallies:number;kills: number; underFire: number; speed: number; colors: number; rallied: number;
    /** 逐连独立入场标志：true 表示正沿部署/入场轨行军，进入地图且收到命令或接敌即解除。 */
    entering?: boolean;
    /** R6-02 自主决策与反射状态字段。 */
    bayonet: BayonetState;
    bayonetUntil: number;
    bayonetSafeSince: number;
    hitLog: HitLogEntry[];
    officerDeadAt: number;
    lastOrderTick: number;
    holdPosition?: boolean;
    closeVolleyAt: number;
    artilleryDuckUntil: number;
    artilleryThreatAt: number;
    terrainSeekAt: number;
    yieldState?: { origX: number; origY: number; origForm?: Formation; clearSince: number; active: boolean };
    withdrawState?: { origX: number; origY: number; origOrder: Order; targetX: number; targetY: number; reason: string; active: boolean };
    withdrawCooldownUntil?: number;
    reflexPending?: { kind: string; readyAt: number; targetId: number; data?: Record<string, unknown> };
    intruderHandlers?: Map<number, number[]>;
    /** R5-01 扩展窗口（可选）：数据驱动阵营 ID、体型、理智档案、伤害通道与海战舰体。 */
    factionId?: string;
    scaleTier?: ScaleTier;
    sanity?: number;
    maxSanity?: number;
    sanityProfile?: SanityProfile;
    suppressedUntil?: number;
    madnessReady?: number;
    damageChannel?: DamageChannel;
    navalHull?: NavalHullSpec;
    ammoMode?: AmmoMode;
    steadfastTicks?: number;
}
export interface Battalion {
    id: number; faction: Faction; kind: Kind; name: string; sector: 0|1|2; line: number;
    companies: number[]; skirmishers: number[];
    x: number; y: number; hx: number; hy: number; gx: number; gy: number; homeX: number; homeY: number;
    order: Order; fireMode: BattalionFireMode;
    target: number; targetCompany: number;
    fireSeq: number; nextFireAt: number; firingSince: number; firstVolleyCount: number;
    stoppedAt: number; aligned: boolean; closing: boolean;
    smoke: number; initialAmmo: number;
    refusedLeft: boolean; refusedRight: boolean;
    firstChargeAt: number;
    lastOrderTick: number;
    holdPosition?: boolean;
    terrainSeekAt: number;
    withdrawState?: { origX: number; origY: number; origOrder: Order; targetX: number; targetY: number; reason: string; active: boolean };
    withdrawCooldownUntil?: number;
    reflexTargetOverride?: { companyId: number; battalionId: number; until: number };
    losBlockedSince?: number;
    sidestepGoal?: { x: number; y: number; until: number };
    lastFiredTick?: number;
    assaultStartedAt?: number;
}
export interface General {
    faction: Faction; name: string; title: string; trait: Trait;
    unit: Soldier | null; company: number; alive: boolean;
    downAt: number; actingCommander: boolean; actingUnitId: number;
}
export interface Sample {tick:number; odds:number; eff:[number,number]; morale:[number,number]}
export interface TurningPoint {tick:number; kind:"decisive"|"swing"; delta:number; from:number; to:number; causes:News[]}
export interface News { odds:number; tick: number; text: string; faction: Faction | -1; x: number; y: number; weight: number }
export interface BattleEvent {
    endX?:number; endY?:number; struck?:boolean; battalion?:number; shotDist?:number; formation?:Formation;
    type: 'fire'|'hit'|'death'|'impact'|'bounce'|'slash'|'drum'|'tileImpact'|'shell'|'burst'|'eldritchWave'|'dust';
    x: number; y: number; dx: number; dy: number; faction: Faction; kind: Kind;
    explosive: boolean; unitId: number;
    /** R5-01 扩展窗口（可选）：伤害通道与命中介质表面（陆地/水面）。 */
    damageChannel?: DamageChannel;
    surface?: SurfaceKind;
}
/** 实心弹：先抛物线飞行，落地后沿弹道弹跳滚动，沿途犁倒一串人。 */
export interface Round {
    x: number; y: number; tx: number; ty: number; dx: number; dy: number;
    age: number; duration: number; roll: number; rolled: number; speed: number;
    gun: Soldier; faction: Faction; company: number;
    /** 飞行顶点高度、剩余能量（每撞一人递减）、已命中个体、已受士气冲击的连、上一帧高度；榴弹标记与引信倒计时。 */
    apex: number; energy: number; hit: Set<number>; touched: number[]; lastH: number;
    shell?: boolean; fuse?: number; landed?: boolean;
    /** R5-01 扩展窗口（可选）：曲射/攻城破墙与伤害通道标签。 */
    arcMode?: ProjectileArcMode;
    siegeDamage?: number;
    damageChannel?: DamageChannel;
}
export interface Reinforcement { faction: Faction; tick: number; arrived: boolean; count: number; name: string }

export const TRAITS: Record<Trait, { label: string; text: string }> = {
    aggressive: { label: '激进', text: '炮火准备短，频繁刺刀冲锋，骑兵求战心切' },
    cautious: { label: '谨慎', text: '长时间炮击，多一个炮兵连，只在敌军动摇时出击' },
    cunning: { label: '狡诈', text: '骑兵迂回侧翼，专挑薄弱处下手' },
    steadfast: { label: '坚毅', text: '步兵士气更高，伤亡惨重仍不易溃散' }
};
export const WEATHER: Record<Weather, { label: string; text: string }> = {
    clear: { label: '晴', text: '视野开阔，炮弹在硬地上弹跳得又远又狠' },
    rain: { label: '雨后泥泞', text: '三成火枪哑火，炮弹陷进泥里滚不远，行军变慢' },
    fog: { label: '晨雾', text: '视距缩短，炮兵很难远距离命中' }
};

/** R5-01 扩展窗口：SimWorld 与 Layout 共享的可选战场形态、风场与可破坏工事接口。 */
export interface WorldWindowFields {
    theatre?: TheatreMode;
    wind?: EnvironmentWind;
    structures?: DestructibleStructure[];
}

declare module './maps' {
    interface Layout {
        theatre?: TheatreMode;
        wind?: EnvironmentWind;
        structures?: DestructibleStructure[];
    }
}

declare module './world' {
    interface SimWorld {
        theatre?: TheatreMode;
        wind?: EnvironmentWind;
        structures?: DestructibleStructure[];
    }
}

declare module './scenario' {
    interface Scenario {
        commanderNames?: [string, string];
        veteranBonuses?: VeteranBonuses;
        sideShare?: [number, number];
    }
}
