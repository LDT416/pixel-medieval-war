import type { Faction, Kind } from './types';
export type { Faction, Kind };
export const kinds: Kind[] = ['line_infantry','guard_grenadier','cuirassier','bannerman','field_cannon'];
export const scales = [1200, 2400, 3600] as const;
export const simulationScales = [...scales, 6000, 10000, 20000] as const;
export type Scale = typeof simulationScales[number];
export const TICKS = 30;
/** 士兵动作。完整清单、含义和图集后备见 `poses.ts`（总则 17 第 6.1 节）。 */
export type Action = 'stand'|'march'|'run'|'aim'|'load'|'thrust'|'recoil'|'kneel'|'kneelLoad'
    |'present'|'fire'|'kneelAim'|'kneelFire'|'charge'|'parry'|'flee'
    |'knocked'|'down'|'getup'|'command'
    |'gallop'|'slash'|'rear'
    |'crewLoad'|'crewLay'|'crewFire'|'crewPush';
/** 连队队形：线列火力最强，纵队行军快，方阵克骑兵但怕炮，散兵适合轻步兵掩护，菱形用于骑兵冲锋。 */
export type Formation = 'line'|'column'|'square'|'battery'|'wedge'|'staff'|'skirmish'|'diamond';
export type BattalionFireMode = 'first'|'platoon'|'rank'|'free';
export type ChargePhase = 'idle'|'form'|'walk'|'trot'|'gallop'|'charge'|'impact'|'pursue'|'rally';
export type CavalryTask = 'none'|'counter'|'flank'|'pursue'|'threaten'|'battery'|'screen';
export type Order = 'hold'|'advance'|'assault'|'charge'|'reserve'|'rally';
export type Status = 'steady'|'shaken'|'rout'|'gone';
export type Trait = 'aggressive'|'cautious'|'cunning'|'steadfast';
export type Weather = 'clear'|'rain'|'fog';
export type Posture = 'attack'|'defend';

export type DrillPhase = 'march'|'halt'|'dress'|'present'|'aim'|'fire'|'load';
export type OrderCue = 'halt'|'present'|'fire'|'charge';
export interface Soldier {
    entryState?:'RESERVE'|'ACTIVE';
    duel?: {target: number; until: number};
    duelRestUntil?: number;
    nco?: boolean;
    commandUntil?: number;
    drillPose?: 'aim'|'present'|'command'|'fire'|'kneelAim'|'kneelFire';
    body: {readonly a:number;readonly b:number;readonly mass:number};
    id: number; faction: Faction; kind: Kind; company: number; slot: number;
    x: number; y: number; vx: number; vy: number; hp: number;
    face: number; moving: boolean; pose: Action; hitAt: number; firedAt: number; fireAt: number;
    ammo:number; shotsFired:number; loadedAt:number; shotTarget:number; kneelUntil:number;
    stride: number; speed: number; cooldown: number; foe: number;
    aimTarget:number; aimX:number; aimY:number; rangeError:number; shotsOnTarget:number;
    /** 火炮朝向（弧度）、炮组人数（0～6）、转向/挂车状态与缴获标记。 */
    gunId?:number; crewStation?:number; crewIds?:number[]; reloadWork?:number; readyRounds?:number; supplyRun?:{wagon:number;arrival:number};
    air?:number; knockVx?:number; knockVy?:number; downUntil?:number; launchAt?:number; flightTicks?:number;
    regrouping?:boolean; impactSource?:number; secondary?:boolean; rearUntil?:number; collisionPace?:number;
    aim:number; crew:number; reaimUntil:number; reaimTargetAim:number; reaimKind:'none'|'traverse'|'limber'; captured:boolean;
    px:number; py:number; turnFrames:number; marchUntil:number; staff:boolean; officer:boolean; diedAt:number; escaped:boolean; general: boolean; jx: number; jy: number;
    /** T19 owns the impact transform while R4 continues advancing the formation slot. */
    impactRoll?: number; theoreticalX?: number; theoreticalY?: number;
}
export interface Company {
    entryState?:'RESERVE'|'ACTIVE';
    objectiveParking?:import('./objectivePassage').ObjectiveParking;
    frontage?:number;
    slotGeometry?:{formation:Formation;files:number;capacity:number;offsets:[number,number][]};
    reserved?: {x: number; y: number; goalX:number; goalY:number; until: number};
    waitingSince?: number;
    idleSince?: number;
    idleReports?: number;
    localDrill?: {seen?:number;aimAt:number;releaseAt:number;target:number;officer:number;shooters:number[];mode:BattalionFireMode};
    officerId?: number;
    promotionAt?: number;
    lastPromotion?: {tick: number; previous: number; successor: number; delay: number; reason: 'death'|'departure'};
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
    /** 骑兵菱形冲锋状态机、战术任务、连续平滑速度、体力计数与追击/威慑状态。 */
    chargePhase: ChargePhase; cavTask: CavalryTask; cavSpeed: number; impactSpeed: number;
    chargeCount: number; restUntil: number; rallyStartAt: number;
    pursueStartX: number; pursueStartY: number; pursueStartTick: number;
    impactDx?:number; impactDy?:number; horseStamina?:number; threatCooldown?:Map<number,number>; chargeNewsAt?:number; gunCount?:number; disordered?:boolean; alignedSince?:number; displacedFraction?:number;
    threatenUntil: number; threatenTarget: number;
    flankWaypoint: {x: number; y: number} | null;
    losses:number; volleys:number; routs:number; charges:number; captures:number; wooded:boolean; rallies:number; kills: number; underFire: number; speed: number; colors: number; rallied: number;
}
export interface Battalion {
    wheeling?: boolean;
    wheelStart?: number;
    squareThreatAt?: number;
    commanderId?: number;
    drillPhase?: DrillPhase;
    cueOrder?: Order;
    fireAtWill?: boolean;
    pendingDrill?: {
        aimAt: number; releaseAt: number; mode: Exclude<BattalionFireMode,'free'>;
        groups: {company: number; target: number; officer: number; shooters: number[]}[];
    };
    lastRelease?: number;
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
}
export interface General { faction: Faction; name: string; title: string; trait: Trait; unit: Soldier | null; company: number; alive: boolean }
export interface Sample {tick:number; odds:number; eff:[number,number]; morale:[number,number]}
export interface TurningPoint {tick:number; kind:"decisive"|"swing"; delta:number; from:number; to:number; causes:News[]}
export interface News { odds:number; tick: number; text: string; faction: Faction | -1; x: number; y: number; weight: number }
export interface BattleEvent {
    strength?:number; targetId?:number; impactSpeed?:number;
    endX?:number; endY?:number; struck?:boolean; battalion?:number; shotDist?:number; formation?:Formation;
    order?: OrderCue; company?:number;
    type: 'order'|'fire'|'hit'|'death'|'impact'|'bounce'|'slash'|'drum'|'tileImpact'|'shell'|'burst'|'trample';
    x: number; y: number; dx: number; dy: number; faction: Faction; kind: Kind;
    explosive: boolean; unitId: number;
}
/** 实心弹：先抛物线飞行，落地后沿弹道弹跳滚动，沿途犁倒一串人。 */
export interface Round {
    x: number; y: number; tx: number; ty: number; dx: number; dy: number;
    age: number; duration: number; roll: number; rolled: number; speed: number;
    gun: Soldier; faction: Faction; company: number;
    /** 飞行顶点高度、剩余能量（每撞一人递减）、已命中个体、已受士气冲击的连、上一帧高度；榴弹标记与引信倒计时。 */
    apex: number; energy: number; hit: Set<number>; touched: number[]; lastH: number;
    shell?: boolean; fuse?: number; landed?: boolean;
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
