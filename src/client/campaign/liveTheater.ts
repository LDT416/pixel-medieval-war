import type { CampaignNode, ChapterData } from './campaignState';

export type TheaterFaction = 'france' | 'coalition';
export type TheaterSubFaction = 'france' | 'britain' | 'prussia' | 'austria';
export type TheaterSpeed = 0 | 1 | 2 | 4;
export type ArmyState = 'idle' | 'marching' | 'fighting' | 'retreating';
export type TheaterOutcome = 'ongoing' | 'france_victory' | 'coalition_victory';
export type MarshalDirective = 'hold' | 'advance' | 'rally' | 'manual';
export type RecruitKind = 'infantry' | 'cavalry' | 'artillery' | 'garrison' | 'rest';

export type ArmyRole =
  | 'player'
  | 'north_marshal'
  | 'rhine_marshal'
  | 'south_marshal'
  | 'wellington'
  | 'howard'
  | 'blucher'
  | 'gneisenau'
  | 'schwarzenberg'
  | 'radetzky';

export interface CityEconomyState {
  nodeId: string;
  owner: TheaterFaction;
  subFaction: TheaterSubFaction;
  garrison: number;
  maxGarrison: number;
  taxPerDay: number;
  manpowerPerDay: number;
}

export interface ArmyUnit {
  id: string;
  name: string;
  shortName: string;
  commander: string;
  commanderTitle: string;
  commanderId: string;
  portrait: string;
  faction: TheaterFaction;
  subFaction: TheaterSubFaction;
  isPlayer: boolean;
  aiControlled: boolean;
  directive: MarshalDirective;
  role: ArmyRole;
  men: number;
  maxMen: number;
  morale: number;
  unitMix: { infantry: number; cavalry: number; artillery: number };
  commanderBonus: number;
  speedKmh: number;
  nodeId: string;
  targetNodeId: string | null;
  freeTarget: [number, number] | null;
  inField: boolean;
  route: string[];
  legFrom: string | null;
  legTo: string | null;
  legProgress: number;
  legDurationHours: number;
  legPoints: [number, number][];
  lon: number;
  lat: number;
  heading: number;
  state: ArmyState;
  battleId: string | null;
  aiCooldownHours: number;
}

export interface LiveBattle {
  id: string;
  nodeId: string;
  isRoadClash: boolean;
  lon: number;
  lat: number;
  frArmies: string[];
  coArmies: string[];
  frGarrison: number;
  coGarrison: number;
  frMen: number;
  coMen: number;
  frInitialMen: number;
  coInitialMen: number;
  frLosses: number;
  coLosses: number;
  progress: number;
  startedHour: number;
  active: boolean;
  winner?: TheaterFaction;
}

export type TelegraphKind =
  | 'battle'
  | 'capture_fr'
  | 'capture_co'
  | 'alert'
  | 'march'
  | 'victory';

export interface TheaterTelegraph {
  id: number;
  hour: number;
  timeLabel: string;
  nodeId: string;
  kind: TelegraphKind;
  text: string;
}

export interface LiveTheaterSnapshot {
  elapsedHours: number;
  dateLabel: string;
  timeLabel: string;
  clockText: string;
  speed: TheaterSpeed;
  outcome: TheaterOutcome;
  treasury: number;
  manpower: number;
  dailyTax: number;
  dailyManpower: number;
  owners: Record<string, TheaterFaction>;
  subOwners: Record<string, TheaterSubFaction>;
  garrisons: Record<string, number>;
  globalDirective: MarshalDirective;
  frTowns: number;
  coTowns: number;
  totalTowns: number;
  armies: {
    id: string;
    name: string;
    shortName: string;
    commander: string;
    faction: TheaterFaction;
    subFaction: TheaterSubFaction;
    isPlayer: boolean;
    directive: MarshalDirective;
    freeTarget: [number, number] | null;
    inField: boolean;
    men: number;
    maxMen: number;
    morale: number;
    nodeId: string;
    targetNodeId: string | null;
    state: ArmyState;
    battleId: string | null;
    lon: number;
    lat: number;
  }[];
  activeBattles: {
    id: string;
    nodeId: string;
    isRoadClash: boolean;
    lon: number;
    lat: number;
    frArmies: string[];
    coArmies: string[];
    frMen: number;
    coMen: number;
    progress: number;
    startedHour: number;
  }[];
  telegraphCount: number;
  telegraphs: TheaterTelegraph[];
}

export interface LiveTheaterCallbacks {
  onTownOwnerChange?: (nodeId: string, newOwner: TheaterFaction) => void;
  onBattleStarted?: (battle: LiveBattle) => void;
  onBattleEnded?: (battle: LiveBattle, winner: TheaterFaction) => void;
  onTelegraph?: (entry: TheaterTelegraph) => void;
  onOutcomeChange?: (outcome: TheaterOutcome) => void;
}

interface RoadEdge {
  from: string;
  to: string;
  points: [number, number][];
  distanceKm: number;
}

const FALLBACK_FRENCH_TOWNS = new Set([
  'paris',
  'lille',
  'reims',
  'metz',
  'strasbourg',
  'nantes',
  'lyon',
  'marseille',
  'charleroi',
  'gilly',
]);

const REAL_SECONDS_TO_GAME_HOURS = 1.5; // 1x: 1 real sec = 1.5 game hours (16s = 1 day)
const MAX_TELEGRAPHS = 40;
const TREASURY_CAP = 99999;
const MANPOWER_CAP = 25000;
const TOWN_SNAP_KM = 42;
const TOWN_STATION_KM = 48;
const TOWN_RECRUIT_KM = 65;
const FIELD_INTERCEPT_KM = 46;
const DIRECT_FIELD_MARCH_KM = 180;
const ENEMY_CAPITALS = ['bruxelles', 'berlin', 'vienna'] as const;

const RECRUIT_COSTS: Record<
  RecruitKind,
  { goldCost: number; manpowerCost: number; amount: number; label: string }
> = {
  infantry: { goldCost: 120, manpowerCost: 300, amount: 300, label: '线列步兵团' },
  cavalry: { goldCost: 160, manpowerCost: 180, amount: 180, label: '帝国重骑兵队' },
  artillery: { goldCost: 180, manpowerCost: 100, amount: 100, label: '十二磅炮兵连' },
  rest: { goldCost: 80, manpowerCost: 120, amount: 260, label: '休整补员' },
  garrison: { goldCost: 90, manpowerCost: 200, amount: 200, label: '城防守备队' },
};

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function geoDistanceKm(a: [number, number], b: [number, number]): number {
  const meanLatRad = ((a[1] + b[1]) * 0.5 * Math.PI) / 180;
  const dx = (b[0] - a[0]) * Math.cos(meanLatRad) * 111.32;
  const dy = (b[1] - a[1]) * 110.57;
  return Math.hypot(dx, dy);
}

function polylineLengthKm(points: [number, number][]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += geoDistanceKm(points[i - 1], points[i]);
  }
  return Math.max(0.5, total);
}

export function sampleRoadPolyline(
  points: [number, number][],
  t: number,
): { lon: number; lat: number; heading: number } {
  if (!points.length) return { lon: 4.35, lat: 49.35, heading: 0 };
  if (points.length === 1) return { lon: points[0][0], lat: points[0][1], heading: 0 };
  const clamped = clamp(t, 0, 1);
  const segLengths: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const len = Math.max(1e-5, geoDistanceKm(points[i - 1], points[i]));
    segLengths.push(len);
    total += len;
  }
  let target = clamped * total;
  for (let i = 0; i < segLengths.length; i++) {
    const len = segLengths[i];
    if (target <= len || i === segLengths.length - 1) {
      const local = clamp(target / len, 0, 1);
      const a = points[i];
      const b = points[i + 1];
      const lon = a[0] + (b[0] - a[0]) * local;
      const lat = a[1] + (b[1] - a[1]) * local;
      // Map XZ plane: +X is East (+lon), -Z is North (+lat)
      const heading = Math.atan2((b[0] - a[0]) * 0.65, -(b[1] - a[1]));
      return { lon, lat, heading };
    }
    target -= len;
  }
  const last = points[points.length - 1];
  return { lon: last[0], lat: last[1], heading: 0 };
}

export function formatTheaterClock(elapsedHours: number): {
  month: number;
  day: number;
  hour: number;
  minute: number;
  dateLabel: string;
  timeLabel: string;
  clockText: string;
} {
  const totalMinutes = Math.max(0, Math.floor(elapsedHours * 60));
  const totalHoursFromDay15 = 6 + Math.floor(totalMinutes / 60);
  const daysElapsed = Math.floor(totalHoursFromDay15 / 24);
  const hour = totalHoursFromDay15 % 24;
  const minute = totalMinutes % 60;
  // Proper 1815 calendar rollover starting from June 15 (June=30, July=31, Aug=31, Sep=30...)
  const monthLengths = [30, 31, 31, 30, 31, 30, 31];
  let monthIdx = 0;
  let day = 15 + daysElapsed;
  while (monthIdx < monthLengths.length - 1 && day > monthLengths[monthIdx]) {
    day -= monthLengths[monthIdx];
    monthIdx++;
  }
  const month = 6 + monthIdx;
  const pad = (n: number) => (n < 10 ? '0' + n : '' + n);
  const dateLabel = `1815年${month}月${day}日`;
  const timeLabel = `${pad(hour)}:${pad(minute)}`;
  return {
    month,
    day,
    hour,
    minute,
    dateLabel,
    timeLabel,
    clockText: `${dateLabel} · ${timeLabel}`,
  };
}

export function formatMenCompact(men: number): string {
  const n = Math.max(0, Math.round(men));
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
  return String(n);
}

export class LiveTheaterEngine {
  readonly chapter: ChapterData;
  private readonly nodeById = new Map<string, CampaignNode>();
  private readonly adj = new Map<string, RoadEdge[]>();
  private readonly edgeByKey = new Map<string, RoadEdge>();
  private readonly callbacks: LiveTheaterCallbacks;

  elapsedHours = 0;
  speed: TheaterSpeed = 1;
  outcome: TheaterOutcome = 'ongoing';
  owners: Record<string, TheaterFaction> = {};
  subOwners: Record<string, TheaterSubFaction> = {};
  garrisons: Record<string, number> = {};
  treasury = 1200;
  manpower = 2400;
  globalDirective: MarshalDirective = 'hold';
  armies: ArmyUnit[] = [];
  battles: LiveBattle[] = [];
  telegraphs: TheaterTelegraph[] = [];
  private nextBattleSeq = 1;
  private nextTelegraphId = 1;
  private rngState = 18150615;
  private outcomeDismissed = false;

  constructor(chapter: ChapterData, callbacks: LiveTheaterCallbacks = {}) {
    this.chapter = chapter;
    this.callbacks = callbacks;
    for (const n of chapter.nodes) {
      this.nodeById.set(n.id, n);
      this.adj.set(n.id, []);
    }
    for (const r of chapter.roads) {
      const fromNode = this.nodeById.get(r.from);
      const toNode = this.nodeById.get(r.to);
      if (!fromNode || !toNode) continue;
      const forwardPts: [number, number][] =
        r.points.length >= 2
          ? r.points.map(p => [p[0], p[1]])
          : [
              [fromNode.lon, fromNode.lat],
              [toNode.lon, toNode.lat],
            ];
      const reversePts: [number, number][] = [...forwardPts].reverse();
      const dist = polylineLengthKm(forwardPts);
      const fwd: RoadEdge = { from: r.from, to: r.to, points: forwardPts, distanceKm: dist };
      const rev: RoadEdge = { from: r.to, to: r.from, points: reversePts, distanceKm: dist };
      this.adj.get(r.from)!.push(fwd);
      this.adj.get(r.to)!.push(rev);
      this.edgeByKey.set(`${r.from}->${r.to}`, fwd);
      this.edgeByKey.set(`${r.to}->${r.from}`, rev);
    }
    this.reset();
  }

  private rand(): number {
    // Fast deterministic LCG for lively variance without harsh jumps
    this.rngState = (this.rngState * 1664525 + 1013904223) >>> 0;
    return this.rngState / 4294967296;
  }

  private resolveStartNode(preferred: string, fallbackIndex: number): string {
    if (this.nodeById.has(preferred)) return preferred;
    const nodes = this.chapter.nodes;
    if (!nodes.length) return preferred;
    return nodes[fallbackIndex % nodes.length].id;
  }

  private findNearestNode(lon: number, lat: number): { node: CampaignNode; distanceKm: number } {
    let best = this.chapter.nodes[0];
    let bestDist = Infinity;
    for (const n of this.chapter.nodes) {
      const d = geoDistanceKm([lon, lat], [n.lon, n.lat]);
      if (d < bestDist) {
        bestDist = d;
        best = n;
      }
    }
    return { node: best, distanceKm: bestDist };
  }

  reset(): void {
    this.elapsedHours = 0;
    this.speed = 1;
    this.outcome = 'ongoing';
    this.outcomeDismissed = false;
    this.battles = [];
    this.telegraphs = [];
    this.nextBattleSeq = 1;
    this.nextTelegraphId = 1;
    this.rngState = 18150615;
    this.treasury = 1200;
    this.manpower = 2400;
    this.globalDirective = 'hold';

    this.owners = {};
    this.subOwners = {};
    this.garrisons = {};
    for (const n of this.chapter.nodes) {
      const inferredSub: TheaterSubFaction =
        n.initialSubFaction ??
        (n.initialOwner === 'france' || FALLBACK_FRENCH_TOWNS.has(n.id) ? 'france' : 'britain');
      const owner: TheaterFaction =
        n.initialOwner ?? (inferredSub === 'france' ? 'france' : 'coalition');
      this.owners[n.id] = owner;
      this.subOwners[n.id] =
        owner === 'france' ? 'france' : inferredSub === 'france' ? 'britain' : inferredSub;
      this.garrisons[n.id] = n.baseGarrison ?? 450;
    }

    const pos = (id: string) => {
      const n = this.nodeById.get(id) ?? this.chapter.nodes[0];
      return { lon: n?.lon ?? 4.35, lat: n?.lat ?? 49.35 };
    };

    const mkArmy = (
      cfg: {
        id: string;
        name: string;
        shortName: string;
        commander: string;
        commanderTitle: string;
        commanderId: string;
        portrait: string;
        faction: TheaterFaction;
        subFaction: TheaterSubFaction;
        isPlayer: boolean;
        aiControlled: boolean;
        directive: MarshalDirective;
        role: ArmyRole;
        men: number;
        maxMen: number;
        unitMix: { infantry: number; cavalry: number; artillery: number };
        nodeId: string;
        commanderBonus: number;
        speedKmh: number;
        aiCooldownHours: number;
      },
      fallbackIdx: number,
    ): ArmyUnit => {
      const resolvedNodeId = this.resolveStartNode(cfg.nodeId, fallbackIdx);
      const p = pos(resolvedNodeId);
      return {
        ...cfg,
        nodeId: resolvedNodeId,
        morale: cfg.isPlayer ? 94 : 88,
        targetNodeId: null,
        freeTarget: null,
        inField: false,
        route: [],
        legFrom: null,
        legTo: null,
        legProgress: 0,
        legDurationHours: 1,
        legPoints: [[p.lon, p.lat]],
        lon: p.lon,
        lat: p.lat,
        heading: cfg.faction === 'france' ? 0 : Math.PI,
        state: 'idle',
        battleId: null,
      };
    };

    this.armies = [
      // ==================== 法兰西帝国 4 路大军 ====================
      mkArmy(
        {
          id: 'fr_imperial',
          name: '帝国大军团主力',
          shortName: '瓦卢瓦主力',
          commander: '克洛蒂尔德 · 德 · 瓦卢瓦',
          commanderTitle: '帝国大军团最高统帅',
          commanderId: 'commander_fr_01',
          portrait: 'campaign/art/portraits/commander_fr_01.webp',
          faction: 'france',
          subFaction: 'france',
          isPlayer: true,
          aiControlled: false,
          directive: 'manual',
          role: 'player',
          men: 3200,
          maxMen: 3600,
          unitMix: { infantry: 0.6, cavalry: 0.25, artillery: 0.15 },
          nodeId: 'reims',
          commanderBonus: 1.14,
          speedKmh: 34,
          aiCooldownHours: 999,
        },
        0,
      ),
      mkArmy(
        {
          id: 'fr_north',
          name: '北方突击军团',
          shortName: '内伊北军',
          commander: '米歇尔 · 内伊元帅',
          commanderTitle: '帝国北方战线元帅',
          commanderId: 'commander_fr_01',
          portrait: 'art/portraits_icon/portrait_officer_fr.png',
          faction: 'france',
          subFaction: 'france',
          isPlayer: false,
          aiControlled: true,
          directive: 'hold',
          role: 'north_marshal',
          men: 2200,
          maxMen: 2600,
          unitMix: { infantry: 0.56, cavalry: 0.32, artillery: 0.12 },
          nodeId: 'lille',
          commanderBonus: 1.09,
          speedKmh: 32,
          aiCooldownHours: 0.6,
        },
        1,
      ),
      mkArmy(
        {
          id: 'fr_rhine',
          name: '莱茵近卫军团',
          shortName: '圣西尔莱茵军',
          commander: '埃莱娜 · 德 · 圣西尔',
          commanderTitle: '帝国莱茵战线元帅',
          commanderId: 'commander_fr_02',
          portrait: 'campaign/art/portraits/commander_fr_02.webp',
          faction: 'france',
          subFaction: 'france',
          isPlayer: false,
          aiControlled: true,
          directive: 'hold',
          role: 'rhine_marshal',
          men: 2300,
          maxMen: 2700,
          unitMix: { infantry: 0.64, cavalry: 0.18, artillery: 0.18 },
          nodeId: 'metz',
          commanderBonus: 1.11,
          speedKmh: 30,
          aiCooldownHours: 0.85,
        },
        2,
      ),
      mkArmy(
        {
          id: 'fr_south',
          name: '阿尔卑斯与南线军团',
          shortName: '缪拉南军',
          commander: '若阿尚 · 缪拉元帅',
          commanderTitle: '帝国骑兵与南线元帅',
          commanderId: 'commander_fr_01',
          portrait: 'campaign/art/portraits/commander_fr_01.webp',
          faction: 'france',
          subFaction: 'france',
          isPlayer: false,
          aiControlled: true,
          directive: 'hold',
          role: 'south_marshal',
          men: 1950,
          maxMen: 2400,
          unitMix: { infantry: 0.54, cavalry: 0.34, artillery: 0.12 },
          nodeId: 'lyon',
          commanderBonus: 1.08,
          speedKmh: 33,
          aiCooldownHours: 1.0,
        },
        3,
      ),

      // ==================== 反法同盟 6 路大军（英荷 2 + 普 2 + 奥 2） ====================
      mkArmy(
        {
          id: 'co_wellington',
          name: '英荷低地主力军团',
          shortName: '威灵顿英军',
          commander: '格蕾丝 · 韦尔斯利',
          commanderTitle: '英荷联军总司令',
          commanderId: 'officer_gb_01',
          portrait: 'campaign/art/portraits/commander_gb_01.webp',
          faction: 'coalition',
          subFaction: 'britain',
          isPlayer: false,
          aiControlled: true,
          directive: 'advance',
          role: 'wellington',
          men: 2600,
          maxMen: 2900,
          unitMix: { infantry: 0.66, cavalry: 0.2, artillery: 0.14 },
          nodeId: 'bruxelles',
          commanderBonus: 1.11,
          speedKmh: 29,
          aiCooldownHours: 1.1,
        },
        4,
      ),
      mkArmy(
        {
          id: 'co_howard',
          name: '大不列颠北海远征军',
          shortName: '霍华德远征军',
          commander: '维多利亚 · 霍华德',
          commanderTitle: '皇家近卫远征司令',
          commanderId: 'officer_gb_02',
          portrait: 'campaign/art/portraits/commander_gb_02.webp',
          faction: 'coalition',
          subFaction: 'britain',
          isPlayer: false,
          aiControlled: true,
          directive: 'advance',
          role: 'howard',
          men: 1750,
          maxMen: 2100,
          unitMix: { infantry: 0.6, cavalry: 0.28, artillery: 0.12 },
          nodeId: 'amsterdam',
          commanderBonus: 1.06,
          speedKmh: 30,
          aiCooldownHours: 1.5,
        },
        5,
      ),
      mkArmy(
        {
          id: 'co_blucher',
          name: '普鲁士下莱茵军团',
          shortName: '布吕歇尔普军',
          commander: '布吕歇尔元帅',
          commanderTitle: '普鲁士下莱茵元帅',
          commanderId: 'officer_pr_01',
          portrait: 'campaign/art/portraits/commander_pr_01.webp',
          faction: 'coalition',
          subFaction: 'prussia',
          isPlayer: false,
          aiControlled: true,
          directive: 'advance',
          role: 'blucher',
          men: 2450,
          maxMen: 2800,
          unitMix: { infantry: 0.62, cavalry: 0.26, artillery: 0.12 },
          nodeId: 'cologne',
          commanderBonus: 1.1,
          speedKmh: 31,
          aiCooldownHours: 0.85,
        },
        6,
      ),
      mkArmy(
        {
          id: 'co_gneisenau',
          name: '普鲁士萨克森主力',
          shortName: '格奈森瑙普军',
          commander: '格奈森瑙将军',
          commanderTitle: '普鲁士总参谋长',
          commanderId: 'officer_pr_02',
          portrait: 'campaign/art/portraits/commander_pr_02.webp',
          faction: 'coalition',
          subFaction: 'prussia',
          isPlayer: false,
          aiControlled: true,
          directive: 'advance',
          role: 'gneisenau',
          men: 2300,
          maxMen: 2600,
          unitMix: { infantry: 0.64, cavalry: 0.22, artillery: 0.14 },
          nodeId: 'leipzig',
          commanderBonus: 1.08,
          speedKmh: 28,
          aiCooldownHours: 1.9,
        },
        7,
      ),
      mkArmy(
        {
          id: 'co_schwarzenberg',
          name: '奥地利多瑙主力军团',
          shortName: '施瓦岑贝格奥军',
          commander: '施瓦岑贝格亲王',
          commanderTitle: '哈布斯堡帝国元帅',
          commanderId: 'officer_au_01',
          portrait: 'campaign/art/portraits/commander_au_01.webp',
          faction: 'coalition',
          subFaction: 'austria',
          isPlayer: false,
          aiControlled: true,
          directive: 'advance',
          role: 'schwarzenberg',
          men: 2450,
          maxMen: 2800,
          unitMix: { infantry: 0.65, cavalry: 0.2, artillery: 0.15 },
          nodeId: 'munich',
          commanderBonus: 1.09,
          speedKmh: 27,
          aiCooldownHours: 1.35,
        },
        8,
      ),
      mkArmy(
        {
          id: 'co_radetzky',
          name: '奥地利北意军团',
          shortName: '拉德茨基意军',
          commander: '拉德茨基元帅',
          commanderTitle: '伦巴第战区司令',
          commanderId: 'officer_au_01',
          portrait: 'campaign/art/portraits/commander_au_01.webp',
          faction: 'coalition',
          subFaction: 'austria',
          isPlayer: false,
          aiControlled: true,
          directive: 'advance',
          role: 'radetzky',
          men: 1850,
          maxMen: 2200,
          unitMix: { infantry: 0.62, cavalry: 0.24, artillery: 0.14 },
          nodeId: 'milan',
          commanderBonus: 1.07,
          speedKmh: 29,
          aiCooldownHours: 1.65,
        },
        9,
      ),
    ];

    const hqNode = this.resolveStartNode('reims', 0);
    this.pushTelegraph(
      hqNode,
      'alert',
      '欧陆总动员！帝国大军团集结兰斯与莱茵前沿，英荷、普鲁士与奥地利三路反法同盟正全线压境！',
    );
  }

  setSpeed(speed: TheaterSpeed): void {
    this.speed = speed;
  }

  continueAfterOutcome(): void {
    this.outcomeDismissed = true;
    this.outcome = 'ongoing';
    if (this.speed === 0) this.speed = 1;
  }

  getNodeName(nodeId: string): string {
    return this.nodeById.get(nodeId)?.name ?? nodeId;
  }

  getArmy(id: string): ArmyUnit | undefined {
    return this.armies.find(a => a.id === id);
  }

  getPlayerArmy(): ArmyUnit {
    return this.armies.find(a => a.isPlayer) ?? this.armies[0];
  }

  getBattle(id: string): LiveBattle | undefined {
    return this.battles.find(b => b.id === id);
  }

  getActiveBattles(): LiveBattle[] {
    return this.battles.filter(b => b.active);
  }

  getBattleAtNode(nodeId: string): LiveBattle | undefined {
    return this.battles.find(b => b.active && !b.isRoadClash && b.nodeId === nodeId);
  }

  getRoadEdge(from: string, to: string): RoadEdge | undefined {
    return this.edgeByKey.get(`${from}->${to}`);
  }

  getDailyIncome(): { tax: number; manpower: number } {
    let tax = 0;
    let manpower = 0;
    for (const n of this.chapter.nodes) {
      if (this.owners[n.id] === 'france') {
        tax += n.taxPerDay ?? 80;
        manpower += n.manpowerPerDay ?? 110;
      }
    }
    return { tax, manpower };
  }

  getCityState(nodeId: string): CityEconomyState | null {
    const node = this.nodeById.get(nodeId);
    if (!node) return null;
    const owner = this.owners[nodeId] ?? 'coalition';
    const subFaction = this.subOwners[nodeId] ?? (owner === 'france' ? 'france' : 'britain');
    const baseGarrison = node.baseGarrison ?? 450;
    const maxGarrison = baseGarrison + 400;
    const garrison = Math.round(this.garrisons[nodeId] ?? baseGarrison);
    return {
      nodeId,
      owner,
      subFaction,
      garrison,
      maxGarrison,
      taxPerDay: node.taxPerDay ?? 80,
      manpowerPerDay: node.manpowerPerDay ?? 110,
    };
  }

  isArmyAtTown(armyId: string, nodeId: string): boolean {
    const army = this.getArmy(armyId);
    const node = this.nodeById.get(nodeId);
    if (!army || !node) return false;
    if (army.state === 'fighting' || army.state === 'retreating') return false;
    if (!army.inField && army.state === 'idle' && army.nodeId === nodeId) return true;
    return geoDistanceKm([army.lon, army.lat], [node.lon, node.lat]) <= TOWN_STATION_KM;
  }

  recruitAtTown(
    nodeId: string,
    kind: RecruitKind,
    preferredArmyId?: string,
  ): { ok: boolean; reason?: string; goldCost?: number; manpowerCost?: number; added?: number } {
    const node = this.nodeById.get(nodeId);
    if (!node) return { ok: false, reason: '目标城镇不存在' };
    if (this.owners[nodeId] !== 'france') {
      return { ok: false, reason: `${node.name}尚未归属法兰西帝国，无法在此征募` };
    }
    if (this.getBattleAtNode(nodeId)) {
      return { ok: false, reason: `${node.name}正处于围城激战状态，无法征兵整编` };
    }

    const spec = RECRUIT_COSTS[kind];
    if (!spec) return { ok: false, reason: '未知的征募类型' };

    if (kind === 'garrison') {
      const baseGarrison = node.baseGarrison ?? 450;
      const maxGarrison = baseGarrison + 400;
      const currentGarrison = Math.round(this.garrisons[nodeId] ?? baseGarrison);
      if (currentGarrison >= maxGarrison) {
        return { ok: false, reason: `${node.name}城防守备队已达上限（${maxGarrison}人）` };
      }
      if (this.treasury < spec.goldCost) {
        return {
          ok: false,
          reason: `帝国国库不足（需 ${spec.goldCost} 金法郎，当前 ${Math.floor(this.treasury)}）`,
        };
      }
      if (this.manpower < spec.manpowerCost) {
        return {
          ok: false,
          reason: `后备兵源不足（需 ${spec.manpowerCost} 人力，当前 ${Math.floor(this.manpower)}）`,
        };
      }
      const added = Math.min(spec.amount, maxGarrison - currentGarrison);
      this.treasury -= spec.goldCost;
      this.manpower -= spec.manpowerCost;
      this.garrisons[nodeId] = currentGarrison + added;
      this.pushTelegraph(
        nodeId,
        'march',
        `🏰 城防扩编：${node.name}增编守备队 +${added} 人（现守军 ${Math.round(this.garrisons[nodeId])} 人）。`,
      );
      return { ok: true, goldCost: spec.goldCost, manpowerCost: spec.manpowerCost, added };
    }

    const canRecruitArmy = (a: ArmyUnit): boolean => {
      if (a.faction !== 'france') return false;
      if (a.state === 'fighting' || a.state === 'retreating') return false;
      return (
        this.isArmyAtTown(a.id, nodeId) ||
        geoDistanceKm([a.lon, a.lat], [node.lon, node.lat]) <= TOWN_RECRUIT_KM
      );
    };

    let targetArmy: ArmyUnit | undefined;
    if (preferredArmyId) {
      const preferred = this.getArmy(preferredArmyId);
      if (preferred && canRecruitArmy(preferred)) {
        targetArmy = preferred;
      }
    }
    if (!targetArmy) {
      const player = this.getPlayerArmy();
      if (player && canRecruitArmy(player)) {
        targetArmy = player;
      }
    }
    if (!targetArmy) {
      targetArmy = this.armies.find(canRecruitArmy);
    }
    if (!targetArmy) {
      return {
        ok: false,
        reason: `请先派遣我方军团进驻${node.name}后再进行征募整编`,
      };
    }

    if (this.treasury < spec.goldCost) {
      return {
        ok: false,
        reason: `帝国国库不足（需 ${spec.goldCost} 金法郎，当前 ${Math.floor(this.treasury)}）`,
      };
    }
    if (this.manpower < spec.manpowerCost) {
      return {
        ok: false,
        reason: `后备兵源不足（需 ${spec.manpowerCost} 人力，当前 ${Math.floor(this.manpower)}）`,
      };
    }

    if (kind === 'rest') {
      const missingMen = Math.max(0, targetArmy.maxMen - targetArmy.men);
      if (missingMen < 1 && targetArmy.morale >= 99) {
        return { ok: false, reason: `${targetArmy.shortName}兵员与士气均已满编` };
      }
      this.treasury -= spec.goldCost;
      this.manpower -= spec.manpowerCost;
      const beforeMen = targetArmy.men;
      targetArmy.men = Math.min(targetArmy.maxMen, targetArmy.men + spec.amount);
      targetArmy.morale = Math.min(100, targetArmy.morale + 22);
      const added = Math.round(targetArmy.men - beforeMen);
      this.pushTelegraph(
        nodeId,
        'march',
        `🎖️ 休整补员：${targetArmy.shortName}在${node.name}完成补给（+${added} 人，士气升至 ${Math.round(targetArmy.morale)}）。`,
      );
      return { ok: true, goldCost: spec.goldCost, manpowerCost: spec.manpowerCost, added };
    }

    const hardCap = targetArmy.isPlayer ? 4500 : 3400;
    const currentMen = Math.round(targetArmy.men);
    if (currentMen >= hardCap) {
      return { ok: false, reason: `${targetArmy.shortName}已达最大扩编上限（${hardCap}人）` };
    }

    const added = Math.min(spec.amount, hardCap - currentMen);
    this.treasury -= spec.goldCost;
    this.manpower -= spec.manpowerCost;

    const prevMen = Math.max(1, targetArmy.men);
    targetArmy.men = Math.min(hardCap, targetArmy.men + added);
    if (targetArmy.men > targetArmy.maxMen) {
      targetArmy.maxMen = Math.min(hardCap, Math.round(targetArmy.men));
    }

    const wInf = targetArmy.unitMix.infantry * prevMen + (kind === 'infantry' ? added : 0);
    const wCav = targetArmy.unitMix.cavalry * prevMen + (kind === 'cavalry' ? added : 0);
    const wArt = targetArmy.unitMix.artillery * prevMen + (kind === 'artillery' ? added : 0);
    const sum = Math.max(1, wInf + wCav + wArt);
    targetArmy.unitMix = {
      infantry: Number((wInf / sum).toFixed(3)),
      cavalry: Number((wCav / sum).toFixed(3)),
      artillery: Number((wArt / sum).toFixed(3)),
    };
    targetArmy.morale = Math.min(100, targetArmy.morale + 4);

    this.pushTelegraph(
      nodeId,
      'march',
      `🎺 城镇征兵：${targetArmy.shortName}在${node.name}征募${spec.label} +${added} 人（总兵力 ${Math.round(targetArmy.men)}）。`,
    );

    return { ok: true, goldCost: spec.goldCost, manpowerCost: spec.manpowerCost, added };
  }

  getRemainingPolyline(army: ArmyUnit): [number, number][] {
    if (army.state !== 'marching' && army.state !== 'retreating') return [];
    const pts: [number, number][] = [[army.lon, army.lat]];
    if (army.freeTarget) {
      pts.push([army.freeTarget[0], army.freeTarget[1]]);
      return pts;
    }
    if (army.legTo && army.legPoints.length >= 2) {
      const segCount = army.legPoints.length - 1;
      const startIdx = Math.min(segCount, Math.max(1, Math.ceil(army.legProgress * segCount)));
      for (let i = startIdx; i < army.legPoints.length; i++) {
        pts.push(army.legPoints[i]);
      }
    }
    let prev = army.legTo ?? army.nodeId;
    for (let i = 1; i < army.route.length; i++) {
      const next = army.route[i];
      const edge = this.getRoadEdge(prev, next);
      if (edge) {
        for (let k = 1; k < edge.points.length; k++) {
          pts.push(edge.points[k]);
        }
      } else {
        const n = this.nodeById.get(next);
        if (n) pts.push([n.lon, n.lat]);
      }
      prev = next;
    }
    return pts;
  }

  findShortestRoute(fromId: string, toId: string): string[] {
    if (fromId === toId) return [];
    const visited = new Set<string>([fromId]);
    const prev = new Map<string, string>();
    const queue: string[] = [fromId];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur === toId) break;
      for (const edge of this.adj.get(cur) ?? []) {
        if (!visited.has(edge.to)) {
          visited.add(edge.to);
          prev.set(edge.to, cur);
          queue.push(edge.to);
        }
      }
    }
    if (!prev.has(toId)) return [];
    const path: string[] = [];
    let cur: string | undefined = toId;
    while (cur && cur !== fromId) {
      path.push(cur);
      cur = prev.get(cur);
    }
    return path.reverse();
  }

  private findNearestOwnedTown(
    fromId: string,
    faction: TheaterFaction,
    excludeId?: string,
  ): string | null {
    const visited = new Set<string>([fromId]);
    const queue: string[] = [fromId];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur !== excludeId && this.owners[cur] === faction) {
        return cur;
      }
      for (const edge of this.adj.get(cur) ?? []) {
        if (!visited.has(edge.to)) {
          visited.add(edge.to);
          queue.push(edge.to);
        }
      }
    }
    return null;
  }

  private startLeg(
    army: ArmyUnit,
    fromId: string,
    toId: string,
    speedMultiplier = 1,
  ): boolean {
    const edge = this.getRoadEdge(fromId, toId);
    if (!edge) return false;
    army.freeTarget = null;
    army.inField = false;
    army.legFrom = fromId;
    army.legTo = toId;
    army.legPoints = edge.points;
    army.legProgress = 0;
    army.legDurationHours = clamp(edge.distanceKm / (army.speedKmh * speedMultiplier), 1.2, 7.5);
    const sample = sampleRoadPolyline(edge.points, 0);
    army.lon = sample.lon;
    army.lat = sample.lat;
    army.heading = sample.heading;
    return true;
  }

  private dispatchArmyTo(
    army: ArmyUnit,
    targetNodeId: string,
    mode: 'marching' | 'retreating' = 'marching',
  ): boolean {
    const destNode = this.nodeById.get(targetNodeId);
    if (!destNode) return false;
    if (army.state === 'fighting') return false;

    const speedMul = mode === 'retreating' ? 1.15 : 1;

    // Handle armies currently in open field (idle in field OR mid-free-march)
    if (army.inField || army.freeTarget !== null) {
      army.freeTarget = null;
      const directDist = geoDistanceKm([army.lon, army.lat], [destNode.lon, destNode.lat]);
      if (directDist < DIRECT_FIELD_MARCH_KM) {
        army.legFrom = army.nodeId;
        army.legTo = targetNodeId;
        army.legPoints = [
          [army.lon, army.lat],
          [destNode.lon, destNode.lat],
        ];
        army.legProgress = 0;
        army.legDurationHours = clamp(directDist / (army.speedKmh * speedMul), 0.5, 7.5);
        army.heading = sampleRoadPolyline(army.legPoints, 0).heading;
        army.route = [targetNodeId];
        army.targetNodeId = targetNodeId;
        army.state = mode;
        return true;
      }

      const nearest = this.findNearestNode(army.lon, army.lat);
      const entryNode = nearest.node;
      const rest =
        entryNode.id === targetNodeId ? [] : this.findShortestRoute(entryNode.id, targetNodeId);
      const entryDist = Math.max(8, nearest.distanceKm);
      army.legFrom = army.nodeId;
      army.legTo = entryNode.id;
      army.legPoints = [
        [army.lon, army.lat],
        [entryNode.lon, entryNode.lat],
      ];
      army.legProgress = 0;
      army.legDurationHours = clamp(entryDist / (army.speedKmh * speedMul), 0.5, 7.5);
      army.heading = sampleRoadPolyline(army.legPoints, 0).heading;
      army.route = [entryNode.id, ...rest];
      army.targetNodeId = targetNodeId;
      army.state = mode;
      return true;
    }

    if (army.state === 'marching' && army.legFrom && army.legTo) {
      // Mid-march smooth redirection along roads
      if (targetNodeId === army.legFrom) {
        const oldFrom = army.legFrom;
        const oldTo = army.legTo;
        const revEdge = this.getRoadEdge(oldTo, oldFrom);
        if (revEdge) {
          army.legFrom = oldTo;
          army.legTo = oldFrom;
          army.legPoints = revEdge.points;
          army.legProgress = clamp(1 - army.legProgress, 0, 1);
          army.legDurationHours = clamp(revEdge.distanceKm / (army.speedKmh * speedMul), 1.2, 7.5);
          army.route = [oldFrom];
          army.targetNodeId = oldFrom;
          army.state = mode;
          return true;
        }
      }
      if (targetNodeId === army.legTo) {
        army.route = [army.legTo];
        army.targetNodeId = army.legTo;
        army.state = mode;
        return true;
      }
      const fromNext = this.findShortestRoute(army.legTo, targetNodeId);
      const fromBack = this.findShortestRoute(army.legFrom, targetNodeId);
      if (army.legProgress < 0.45 && fromBack.length > 0 && fromBack.length < fromNext.length) {
        const oldFrom = army.legFrom;
        const oldTo = army.legTo;
        const revEdge = this.getRoadEdge(oldTo, oldFrom);
        if (revEdge) {
          army.legFrom = oldTo;
          army.legTo = oldFrom;
          army.legPoints = revEdge.points;
          army.legProgress = clamp(1 - army.legProgress, 0, 1);
          army.legDurationHours = clamp(revEdge.distanceKm / (army.speedKmh * speedMul), 1.2, 7.5);
          army.route = [oldFrom, ...fromBack];
          army.targetNodeId = targetNodeId;
          army.state = mode;
          return true;
        }
      }
      army.route = [army.legTo, ...fromNext];
      army.targetNodeId = targetNodeId;
      army.state = mode;
      return true;
    }

    if (army.nodeId === targetNodeId) {
      const active = this.getBattleAtNode(targetNodeId);
      if (active) {
        this.joinBattle(active, army);
        return true;
      }
      return false;
    }

    const route = this.findShortestRoute(army.nodeId, targetNodeId);
    if (!route.length) return false;
    army.route = route;
    army.targetNodeId = targetNodeId;
    army.state = mode;
    return this.startLeg(army, army.nodeId, route[0], speedMul);
  }

  orderArmy(
    armyId: string,
    targetNodeId: string,
  ): { ok: boolean; reason?: string; etaHours?: number } {
    const army = this.getArmy(armyId);
    if (!army) return { ok: false, reason: '未找到指定部队' };
    if (army.faction !== 'france') return { ok: false, reason: '无法直接指挥敌方军团' };
    if (!this.nodeById.has(targetNodeId)) {
      return { ok: false, reason: '目标城镇不存在' };
    }
    if (army.state === 'fighting') {
      return { ok: false, reason: `${army.shortName}正在前线激战，点击战区气泡可亲临指挥` };
    }
    if (army.state === 'retreating') {
      return { ok: false, reason: `${army.shortName}正在后撤重整，抵达安全据点后即可重新出击` };
    }
    if (army.state === 'idle' && !army.inField && army.nodeId === targetNodeId) {
      return { ok: false, reason: `${army.shortName}已驻防${this.getNodeName(targetNodeId)}` };
    }
    const preview = this.previewRoute(armyId, targetNodeId);
    const ok = this.dispatchArmyTo(army, targetNodeId, 'marching');
    if (ok) {
      army.aiControlled = false;
      army.directive = 'manual';
      army.aiCooldownHours = 999;
      const destName = this.getNodeName(targetNodeId);
      const verb = this.owners[targetNodeId] === 'france' ? '进驻' : '进攻';
      this.pushTelegraph(
        targetNodeId,
        'march',
        `军令下达：${army.shortName}（${Math.round(army.men)}人）正${verb}${destName}！`,
      );
    }
    return { ok, etaHours: preview?.etaHours };
  }

  orderArmyToGeo(
    armyId: string,
    lon: number,
    lat: number,
  ): { ok: boolean; reason?: string; etaHours?: number; snappedNodeId?: string } {
    const army = this.getArmy(armyId);
    if (!army) return { ok: false, reason: '未找到指定部队' };
    if (army.faction !== 'france') return { ok: false, reason: '无法直接指挥敌方军团' };
    if (army.state === 'fighting') {
      return { ok: false, reason: `${army.shortName}正在前线激战，无法脱离接触` };
    }
    if (army.state === 'retreating') {
      return { ok: false, reason: `${army.shortName}正在后撤重整，抵达安全据点后即可重新出击` };
    }

    const nearest = this.findNearestNode(lon, lat);
    if (nearest.distanceKm <= TOWN_SNAP_KM) {
      const res = this.orderArmy(armyId, nearest.node.id);
      return { ...res, snappedNodeId: nearest.node.id };
    }

    const distKm = Math.max(8, geoDistanceKm([army.lon, army.lat], [lon, lat]));
    const etaHours = clamp(distKm / army.speedKmh, 0.5, 16);

    army.aiControlled = false;
    army.directive = 'manual';
    army.aiCooldownHours = 999;
    army.freeTarget = [lon, lat];
    army.inField = true;
    army.targetNodeId = null;
    army.route = [];
    army.legFrom = army.nodeId;
    army.legTo = null;
    army.legPoints = [
      [army.lon, army.lat],
      [lon, lat],
    ];
    army.legProgress = 0;
    army.legDurationHours = etaHours;
    army.heading = sampleRoadPolyline(army.legPoints, 0).heading;
    army.nodeId = this.findNearestNode(army.lon, army.lat).node.id;
    army.state = 'marching';

    this.pushTelegraph(
      nearest.node.id,
      'march',
      `自由行军：${army.shortName}（${Math.round(army.men)}人）正开拔前往${nearest.node.name}一带原野！`,
    );

    return { ok: true, etaHours };
  }

  orderPlayerArmy(targetNodeId: string): { ok: boolean; reason?: string; etaHours?: number } {
    return this.orderArmy(this.getPlayerArmy().id, targetNodeId);
  }

  setMarshalDirective(
    armyId: string,
    directive: MarshalDirective,
  ): { ok: boolean; reason?: string } {
    const army = this.getArmy(armyId);
    if (!army) return { ok: false, reason: '未找到指定军团' };
    if (army.faction !== 'france' || army.isPlayer) {
      return { ok: false, reason: '仅可为帝国元帅军团下达战区指令' };
    }
    army.directive = directive;
    if (directive === 'manual') {
      army.aiControlled = false;
      army.aiCooldownHours = 999;
    } else {
      army.aiControlled = true;
      army.aiCooldownHours = 0.15;
    }

    const directiveText: Record<MarshalDirective, string> = {
      hold: `🛡️ 战区指令：${army.shortName} 转入【固守战线】，重点协防我方边境要塞与危急战区。`,
      advance: `⚔️ 战区指令：${army.shortName} 转入【全线进攻】，将沿战区轴线主动推进攻城！`,
      rally: `🦅 战区指令：${army.shortName} 转入【向主帅靠拢】，将火速集结至帝国主力附近策应！`,
      manual: `🧭 战区指令：${army.shortName} 切换为【手动微操】，等待统帅亲自点选路线。`,
    };
    this.pushTelegraph(army.nodeId, 'march', directiveText[directive]);
    return { ok: true };
  }

  setAllMarshalsDirective(directive: MarshalDirective): void {
    this.globalDirective = directive;
    for (const army of this.armies) {
      if (army.faction !== 'france' || army.isPlayer) continue;
      army.directive = directive;
      if (directive === 'manual') {
        army.aiControlled = false;
        army.aiCooldownHours = 999;
      } else {
        army.aiControlled = true;
        army.aiCooldownHours = 0.15;
      }
    }
    const labels: Record<MarshalDirective, string> = {
      hold: '🛡️ 全军战区总令：所有帝国元帅军团转入【固守战线】态势！',
      advance: '⚔️ 全军战区总令：所有帝国元帅军团转入【全线进攻】态势！',
      rally: '🦅 全军战区总令：所有帝国元帅军团【向主帅靠拢】集结策应！',
      manual: '🧭 全军战区总令：所有帝国元帅军团切换为【手动微操】模式。',
    };
    this.pushTelegraph(this.getPlayerArmy().nodeId, 'march', labels[directive]);
  }

  setArmyAiControlled(armyId: string, enabled: boolean): void {
    const army = this.getArmy(armyId);
    if (!army || army.faction !== 'france' || army.isPlayer) return;
    army.aiControlled = enabled;
    army.directive = enabled
      ? this.globalDirective === 'manual'
        ? 'hold'
        : this.globalDirective
      : 'manual';
    army.aiCooldownHours = enabled ? 0.25 : 999;
  }

  haltArmy(armyId: string): { ok: boolean; reason?: string } {
    const army = this.getArmy(armyId);
    if (!army || army.faction !== 'france') return { ok: false, reason: '无法下达停止命令' };
    if (army.state === 'fighting') return { ok: false, reason: '正在激战中无法原地停军' };
    if (army.state === 'retreating') return { ok: false, reason: '正在撤退重整中' };
    if (army.state === 'idle') return { ok: false, reason: `${army.shortName}已在原地待命` };

    const nearest = this.findNearestNode(army.lon, army.lat);
    army.aiControlled = false;
    army.directive = 'manual';
    army.aiCooldownHours = 999;
    army.state = 'idle';
    army.freeTarget = null;
    army.route = [];
    army.targetNodeId = null;
    army.legFrom = null;
    army.legTo = null;
    army.legProgress = 0;
    army.nodeId = nearest.node.id;

    if (nearest.distanceKm <= TOWN_SNAP_KM) {
      army.inField = false;
      army.lon = nearest.node.lon;
      army.lat = nearest.node.lat;
      return { ok: true, reason: `${army.shortName}已就地驻防${nearest.node.name}` };
    }

    army.inField = true;
    return { ok: true, reason: `${army.shortName}已在${nearest.node.name}一带原野原地扎营待命` };
  }

  previewRoute(
    armyId: string,
    targetNodeId: string,
  ): {
    points: [number, number][];
    etaHours: number;
    targetOwner: TheaterFaction;
    willAttack: boolean;
  } | null {
    const army = this.getArmy(armyId);
    const destNode = this.nodeById.get(targetNodeId);
    if (!army || !destNode) return null;
    if (army.state === 'fighting' || army.state === 'retreating') return null;

    const targetOwner = this.owners[targetNodeId] ?? 'coalition';
    const enemyAtTarget = this.armies.some(
      a =>
        a.faction !== army.faction &&
        !a.inField &&
        a.nodeId === targetNodeId &&
        a.state !== 'retreating',
    );
    const willAttack = targetOwner !== army.faction || enemyAtTarget;

    // Preview from open field (idle in field or mid-free-march)
    if (army.inField || army.freeTarget !== null) {
      const directDist = geoDistanceKm([army.lon, army.lat], [destNode.lon, destNode.lat]);
      if (directDist < DIRECT_FIELD_MARCH_KM) {
        return {
          points: [
            [army.lon, army.lat],
            [destNode.lon, destNode.lat],
          ],
          etaHours: clamp(directDist / army.speedKmh, 0.5, 7.5),
          targetOwner,
          willAttack,
        };
      }
      const nearest = this.findNearestNode(army.lon, army.lat);
      const entryNode = nearest.node;
      const points: [number, number][] = [
        [army.lon, army.lat],
        [entryNode.lon, entryNode.lat],
      ];
      let totalHours = clamp(Math.max(8, nearest.distanceKm) / army.speedKmh, 0.5, 7.5);
      if (entryNode.id !== targetNodeId) {
        const route = this.findShortestRoute(entryNode.id, targetNodeId);
        if (!route.length) return null;
        let prev = entryNode.id;
        for (const next of route) {
          const edge = this.getRoadEdge(prev, next);
          if (edge) {
            for (let k = 1; k < edge.points.length; k++) points.push(edge.points[k]);
            totalHours += clamp(edge.distanceKm / army.speedKmh, 1.2, 7.5);
          }
          prev = next;
        }
      }
      return { points, etaHours: totalHours, targetOwner, willAttack };
    }

    const points: [number, number][] = [[army.lon, army.lat]];
    let totalHours = 0;

    let startNode = army.nodeId;
    if (army.state === 'marching' && army.legFrom && army.legTo) {
      if (targetNodeId === army.legTo) {
        const segCount = Math.max(1, army.legPoints.length - 1);
        const startIdx = Math.min(segCount, Math.max(1, Math.ceil(army.legProgress * segCount)));
        for (let i = startIdx; i < army.legPoints.length; i++) points.push(army.legPoints[i]);
        totalHours = Math.max(0.2, (1 - army.legProgress) * army.legDurationHours);
        return { points, etaHours: totalHours, targetOwner, willAttack };
      }
      if (targetNodeId === army.legFrom) {
        const rev = this.getRoadEdge(army.legTo, army.legFrom);
        if (rev) {
          const segCount = Math.max(1, rev.points.length - 1);
          const startIdx = Math.min(
            segCount,
            Math.max(1, Math.ceil((1 - army.legProgress) * segCount)),
          );
          for (let i = startIdx; i < rev.points.length; i++) points.push(rev.points[i]);
          totalHours = Math.max(0.2, army.legProgress * army.legDurationHours);
          return { points, etaHours: totalHours, targetOwner, willAttack };
        }
      }
      startNode = army.legTo;
      const segCount = Math.max(1, army.legPoints.length - 1);
      const startIdx = Math.min(segCount, Math.max(1, Math.ceil(army.legProgress * segCount)));
      for (let i = startIdx; i < army.legPoints.length; i++) points.push(army.legPoints[i]);
      totalHours += Math.max(0.2, (1 - army.legProgress) * army.legDurationHours);
    }

    if (startNode !== targetNodeId) {
      const route = this.findShortestRoute(startNode, targetNodeId);
      if (!route.length) return null;
      let prev = startNode;
      for (const next of route) {
        const edge = this.getRoadEdge(prev, next);
        if (edge) {
          for (let k = 1; k < edge.points.length; k++) points.push(edge.points[k]);
          totalHours += clamp(edge.distanceKm / army.speedKmh, 1.2, 7.5);
        }
        prev = next;
      }
    }

    if (points.length < 2) return null;
    return {
      points,
      etaHours: totalHours,
      targetOwner,
      willAttack,
    };
  }

  tick(realDtSeconds: number): void {
    if (this.speed === 0 || realDtSeconds <= 0) return;
    const clampedDt = Math.min(realDtSeconds, 0.12);
    const dh = clampedDt * REAL_SECONDS_TO_GAME_HOURS * this.speed;
    this.elapsedHours += dh;

    // 0. Accumulate Imperial economy & peaceful garrison regeneration
    const income = this.getDailyIncome();
    this.treasury = Math.min(TREASURY_CAP, this.treasury + (income.tax / 24) * dh);
    this.manpower = Math.min(MANPOWER_CAP, this.manpower + (income.manpower / 24) * dh);
    for (const n of this.chapter.nodes) {
      const baseG = n.baseGarrison ?? 450;
      const curG = this.garrisons[n.id] ?? baseG;
      if (curG < baseG && !this.getBattleAtNode(n.id)) {
        this.garrisons[n.id] = Math.min(baseG, curG + (baseG * 0.22 / 24) * dh);
      }
    }

    // 1. Move marching / retreating armies (road legs & Mount & Blade free-march)
    for (const army of this.armies) {
      if (army.state === 'marching' || army.state === 'retreating') {
        this.stepArmyMarch(army, dh);
      }
    }

    // 2. Detect open-field & head-on road interceptions between opposing armies
    this.detectFieldAndRoadClashes();

    // 3. Replenish idle armies & evaluate marshal / coalition AI
    for (const army of this.armies) {
      if (army.state === 'idle') {
        if (this.owners[army.nodeId] === army.faction) {
          const regenMul = army.inField ? 0.35 : 1;
          army.men = Math.min(army.maxMen, army.men + 18 * regenMul * dh);
          army.morale = Math.min(96, army.morale + 2.5 * regenMul * dh);
        }
        if (army.aiControlled) {
          army.aiCooldownHours -= dh;
          if (army.aiCooldownHours <= 0) {
            this.evaluateArmyAI(army);
          }
        }
      }
    }

    // 4. Advance all active live battles
    for (const battle of this.battles) {
      if (battle.active) {
        this.stepBattle(battle, dh);
      }
    }

    // 5. Check Grand Europe theater victory / defeat
    this.checkOutcome();
  }

  private stepArmyMarch(army: ArmyUnit, dh: number): void {
    // Free-march anywhere on the Europe map
    if (army.freeTarget !== null && !army.legTo) {
      army.legProgress += dh / Math.max(0.25, army.legDurationHours);
      if (army.legProgress >= 1) {
        const [destLon, destLat] = army.freeTarget;
        army.lon = destLon;
        army.lat = destLat;
        army.freeTarget = null;
        army.legFrom = null;
        army.legTo = null;
        army.legProgress = 0;
        const nearest = this.findNearestNode(destLon, destLat);
        army.nodeId = nearest.node.id;
        if (nearest.distanceKm <= TOWN_SNAP_KM) {
          army.inField = false;
          army.lon = nearest.node.lon;
          army.lat = nearest.node.lat;
          this.handleArmyArrival(army, nearest.node.id);
        } else {
          army.inField = true;
          army.state = 'idle';
        }
        return;
      }

      const sample = sampleRoadPolyline(army.legPoints, army.legProgress);
      army.lon = sample.lon;
      army.lat = sample.lat;
      army.heading = sample.heading;
      army.nodeId = this.findNearestNode(army.lon, army.lat).node.id;

      if (army.state === 'marching') {
        for (const b of this.battles) {
          if (!b.active) continue;
          if (geoDistanceKm([b.lon, b.lat], [army.lon, army.lat]) <= FIELD_INTERCEPT_KM) {
            this.joinBattle(b, army);
            return;
          }
        }
      }
      return;
    }

    if (!army.legTo) {
      army.state = 'idle';
      return;
    }

    army.legProgress += dh / Math.max(0.25, army.legDurationHours);
    if (army.legProgress >= 1) {
      const arrived = army.legTo;
      const destNode = this.nodeById.get(arrived)!;
      army.nodeId = arrived;
      army.lon = destNode.lon;
      army.lat = destNode.lat;
      army.inField = false;
      army.freeTarget = null;
      army.legFrom = null;
      army.legTo = null;
      army.legProgress = 0;
      if (army.route[0] === arrived) {
        army.route.shift();
      }
      this.handleArmyArrival(army, arrived);
    } else {
      const sample = sampleRoadPolyline(army.legPoints, army.legProgress);
      army.lon = sample.lon;
      army.lat = sample.lat;
      army.heading = sample.heading;
      if (army.inField) {
        army.nodeId = this.findNearestNode(army.lon, army.lat).node.id;
      }

      // Check if marching army runs into an ongoing field/road clash nearby
      if (army.state === 'marching') {
        for (const b of this.battles) {
          if (!b.active || !b.isRoadClash) continue;
          if (geoDistanceKm([b.lon, b.lat], [army.lon, army.lat]) <= FIELD_INTERCEPT_KM) {
            this.joinBattle(b, army);
            return;
          }
        }
      }
    }
  }

  private handleArmyArrival(army: ArmyUnit, nodeId: string): void {
    army.inField = false;
    army.freeTarget = null;

    // Retreating armies ignore combat until they reach safe haven
    if (army.state === 'retreating') {
      if (army.route.length > 0) {
        this.startLeg(army, nodeId, army.route[0], 1.15);
      } else {
        army.state = 'idle';
        army.targetNodeId = null;
        army.aiCooldownHours = 2.6 + this.rand() * 1.6;
      }
      return;
    }

    // 1. Is there already an active town battle here? Join immediately as reinforcements!
    const existing = this.getBattleAtNode(nodeId);
    if (existing) {
      this.joinBattle(existing, army);
      return;
    }

    // 2. Are there enemy armies stationed here OR is the town enemy-owned?
    const enemyIdle = this.armies.filter(
      a =>
        a.faction !== army.faction &&
        a.state === 'idle' &&
        !a.inField &&
        a.nodeId === nodeId,
    );
    const isEnemyTown = this.owners[nodeId] !== army.faction;

    if (enemyIdle.length > 0 || isEnemyTown) {
      const friendlyIdle = this.armies.filter(
        a =>
          a.id !== army.id &&
          a.faction === army.faction &&
          a.state === 'idle' &&
          !a.inField &&
          a.nodeId === nodeId,
      );
      this.startBattle(nodeId, false, army.lon, army.lat, [army, ...friendlyIdle], enemyIdle);
      return;
    }

    // 3. Friendly safe town: continue route if more hops remain, else idle
    if (army.route.length > 0) {
      this.startLeg(army, nodeId, army.route[0]);
    } else {
      army.state = 'idle';
      army.targetNodeId = null;
      army.aiCooldownHours = 2.2 + this.rand() * 1.8;
    }
  }

  private detectFieldAndRoadClashes(): void {
    const activeArmies = this.armies.filter(
      a => a.state !== 'fighting' && a.state !== 'retreating',
    );
    for (let i = 0; i < activeArmies.length; i++) {
      const a = activeArmies[i];
      if (a.state === 'fighting' || a.state === 'retreating') continue;
      for (let j = i + 1; j < activeArmies.length; j++) {
        const b = activeArmies[j];
        if (b.state === 'fighting' || b.state === 'retreating') continue;
        if (a.faction === b.faction) continue;

        const oppositeSameRoad =
          a.state === 'marching' &&
          b.state === 'marching' &&
          a.legFrom !== null &&
          a.legTo !== null &&
          b.legFrom !== null &&
          b.legTo !== null &&
          a.legFrom === b.legTo &&
          a.legTo === b.legFrom &&
          a.legProgress + b.legProgress >= 0.94;

        const distKm = geoDistanceKm([a.lon, a.lat], [b.lon, b.lat]);
        if (!oppositeSameRoad && distKm > FIELD_INTERCEPT_KM) continue;

        const midLon = (a.lon + b.lon) * 0.5;
        const midLat = (a.lat + b.lat) * 0.5;
        const nearest = this.findNearestNode(midLon, midLat);

        // If clash happens right on top of a town where one side is garrisoned, resolve as town battle
        const townBattle =
          nearest.distanceKm <= TOWN_SNAP_KM &&
          ((!a.inField && a.state === 'idle' && a.nodeId === nearest.node.id) ||
            (!b.inField && b.state === 'idle' && b.nodeId === nearest.node.id));

        if (townBattle) {
          const existing = this.getBattleAtNode(nearest.node.id);
          if (existing) {
            this.joinBattle(existing, a);
            this.joinBattle(existing, b);
            break;
          }
        }

        const battleLon = townBattle ? nearest.node.lon : midLon;
        const battleLat = townBattle ? nearest.node.lat : midLat;

        const sideA: ArmyUnit[] = [a];
        const sideB: ArmyUnit[] = [b];
        for (const other of activeArmies) {
          if (
            other.id === a.id ||
            other.id === b.id ||
            other.state === 'fighting' ||
            other.state === 'retreating'
          ) {
            continue;
          }
          if (geoDistanceKm([other.lon, other.lat], [battleLon, battleLat]) <= FIELD_INTERCEPT_KM) {
            if (other.faction === a.faction) sideA.push(other);
            else sideB.push(other);
          }
        }

        this.startBattle(nearest.node.id, !townBattle, battleLon, battleLat, sideA, sideB);
        break;
      }
    }
  }

  private startBattle(
    nodeId: string,
    isRoadClash: boolean,
    lon: number,
    lat: number,
    sideA: ArmyUnit[],
    sideB: ArmyUnit[],
  ): LiveBattle {
    const all = [...sideA, ...sideB];
    const frArmies = all.filter(a => a.faction === 'france');
    const coArmies = all.filter(a => a.faction === 'coalition');

    let frGarrison = 0;
    let coGarrison = 0;
    if (!isRoadClash) {
      const townOwner = this.owners[nodeId];
      const baseGarrison = this.nodeById.get(nodeId)?.baseGarrison ?? 450;
      const townGarrison = Math.max(120, Math.round(this.garrisons[nodeId] ?? baseGarrison));
      if (townOwner === 'france') {
        frGarrison = frArmies.length === 0 ? townGarrison : Math.round(townGarrison * 0.45);
      } else {
        coGarrison = coArmies.length === 0 ? townGarrison : Math.round(townGarrison * 0.45);
      }
    }

    const frMen = frArmies.reduce((s, a) => s + a.men, 0) + frGarrison;
    const coMen = coArmies.reduce((s, a) => s + a.men, 0) + coGarrison;
    const initRatio = frMen / Math.max(1, frMen + coMen);
    const initialProgress = clamp(50 + (initRatio - 0.5) * 18, 36, 64);

    const battle: LiveBattle = {
      id: `live_battle_${this.nextBattleSeq++}`,
      nodeId,
      isRoadClash,
      lon,
      lat,
      frArmies: frArmies.map(a => a.id),
      coArmies: coArmies.map(a => a.id),
      frGarrison,
      coGarrison,
      frMen,
      coMen,
      frInitialMen: frMen,
      coInitialMen: coMen,
      frLosses: 0,
      coLosses: 0,
      progress: initialProgress,
      startedHour: this.elapsedHours,
      active: true,
    };

    for (const a of all) {
      a.state = 'fighting';
      a.battleId = battle.id;
      if (!isRoadClash) {
        a.nodeId = nodeId;
        a.lon = lon;
        a.lat = lat;
        a.inField = false;
        a.freeTarget = null;
        a.legFrom = null;
        a.legTo = null;
        a.route = [];
        a.targetNodeId = null;
      }
    }

    this.battles.push(battle);

    const townName = this.getNodeName(nodeId);
    const frTitle = frArmies.length ? frArmies.map(a => a.shortName).join('+') : `${townName}守备队`;
    const coTitle = coArmies.length ? coArmies.map(a => a.shortName).join('+') : `${townName}守备队`;
    const isFrenchTownUnderAttack = !isRoadClash && this.owners[nodeId] === 'france';
    this.pushTelegraph(
      nodeId,
      isFrenchTownUnderAttack ? 'alert' : 'battle',
      isRoadClash
        ? `⚔️ 野战遭遇！${frTitle} 与 ${coTitle} 在${townName}原野迎面激战！`
        : isFrenchTownUnderAttack
          ? `🔥 告急！${coTitle} 猛攻我军${townName}防线，${frTitle} 正奋力迎敌！`
          : `⚔️ ${townName}会战打响！${frTitle}（${formatMenCompact(frMen)}）进攻 ${coTitle}（${formatMenCompact(coMen)}）！`,
    );

    this.callbacks.onBattleStarted?.(battle);
    return battle;
  }

  private joinBattle(battle: LiveBattle, army: ArmyUnit): void {
    const list = army.faction === 'france' ? battle.frArmies : battle.coArmies;
    if (list.includes(army.id)) return;
    list.push(army.id);
    army.state = 'fighting';
    army.battleId = battle.id;
    army.lon = battle.lon;
    army.lat = battle.lat;
    if (!battle.isRoadClash) {
      army.nodeId = battle.nodeId;
      army.inField = false;
      army.freeTarget = null;
      army.legFrom = null;
      army.legTo = null;
      army.route = [];
      army.targetNodeId = null;
    }
    if (army.faction === 'france') {
      battle.frInitialMen += army.men;
    } else {
      battle.coInitialMen += army.men;
    }
    this.recomputeBattleMen(battle);
    this.pushTelegraph(
      battle.nodeId,
      'battle',
      `⚡ 援军抵达！${army.shortName}（${Math.round(army.men)}人）火速投入${this.getNodeName(battle.nodeId)}战场！`,
    );
  }

  private recomputeBattleMen(battle: LiveBattle): void {
    let fr = battle.frGarrison;
    for (const id of battle.frArmies) {
      const a = this.getArmy(id);
      if (a) fr += a.men;
    }
    let co = battle.coGarrison;
    for (const id of battle.coArmies) {
      const a = this.getArmy(id);
      if (a) co += a.men;
    }
    battle.frMen = Math.max(0, fr);
    battle.coMen = Math.max(0, co);
  }

  private stepBattle(battle: LiveBattle, dh: number): void {
    const frUnits = battle.frArmies.map(id => this.getArmy(id)).filter((a): a is ArmyUnit => !!a);
    const coUnits = battle.coArmies.map(id => this.getArmy(id)).filter((a): a is ArmyUnit => !!a);

    const node = this.nodeById.get(battle.nodeId);
    const fortBonus =
      node?.cityTier === 'capital'
        ? 1.2
        : node?.kind === 'siege' || node?.cityTier === 'fortress' || node?.kind === 'city'
          ? 1.15
          : 1.08;
    const townOwner = this.owners[battle.nodeId];

    let frPower = battle.frGarrison * 0.72;
    for (const a of frUnits) {
      frPower += a.men * (0.62 + 0.38 * (a.morale / 100)) * a.commanderBonus;
    }
    let coPower = battle.coGarrison * 0.72;
    for (const a of coUnits) {
      coPower += a.men * (0.62 + 0.38 * (a.morale / 100)) * a.commanderBonus;
    }
    if (!battle.isRoadClash) {
      if (townOwner === 'france') frPower *= fortBonus;
      else coPower *= fortBonus;
    }

    const totalPower = Math.max(1, frPower + coPower);
    const frShare = frPower / totalPower;
    const coShare = coPower / totalPower;

    // Subtle organic battlefield ebb and flow
    const seedNum = Number(battle.id.replace(/\D+/g, '')) || 1;
    const wave = Math.sin(this.elapsedHours * 1.45 + seedNum * 1.73) * 0.07;

    // Calibrated for REAL_SECONDS_TO_GAME_HOURS = 1.5 (~10-14 real seconds at 1x)
    const intensity = clamp(Math.sqrt(totalPower) * 0.75, 22, 72);
    const frLossThisTick = intensity * (0.65 + coShare * 0.85) * dh;
    const coLossThisTick = intensity * (0.65 + frShare * 0.85) * dh;

    this.applySideCasualties(frUnits, battle, 'france', frLossThisTick, coShare - frShare, dh);
    this.applySideCasualties(coUnits, battle, 'coalition', coLossThisTick, frShare - coShare, dh);
    this.recomputeBattleMen(battle);

    const advantage = frShare - 0.5;
    const decisivePush =
      Math.abs(advantage) < 0.045
        ? (advantage >= 0 ? 1 : -1) * 2.1
        : advantage * 16.5;
    battle.progress = clamp(battle.progress + (decisivePush + wave * 4.5) * dh, 0, 100);

    if (battle.progress >= 100 || battle.coMen <= 110) {
      this.finishBattle(battle, 'france', false);
    } else if (battle.progress <= 0 || battle.frMen <= 110) {
      this.finishBattle(battle, 'coalition', false);
    }
  }

  private applySideCasualties(
    units: ArmyUnit[],
    battle: LiveBattle,
    faction: TheaterFaction,
    totalLoss: number,
    disadvantage: number,
    dh: number,
  ): void {
    const garrison = faction === 'france' ? battle.frGarrison : battle.coGarrison;
    const unitMen = units.reduce((s, u) => s + u.men, 0);
    const pool = Math.max(1, unitMen + garrison);

    if (garrison > 0) {
      const gLoss = Math.min(garrison, totalLoss * (garrison / pool));
      if (faction === 'france') {
        battle.frGarrison = Math.max(0, battle.frGarrison - gLoss);
        battle.frLosses += gLoss;
      } else {
        battle.coGarrison = Math.max(0, battle.coGarrison - gLoss);
        battle.coLosses += gLoss;
      }
      if (!battle.isRoadClash && this.owners[battle.nodeId] === faction) {
        this.garrisons[battle.nodeId] = Math.max(0, (this.garrisons[battle.nodeId] ?? 0) - gLoss);
      }
    }

    for (const u of units) {
      const share = u.men / pool;
      const floor = Math.max(180, Math.round(u.maxMen * 0.14));
      const actualLoss = Math.min(Math.max(0, u.men - floor), totalLoss * share);
      u.men = Math.max(floor, u.men - actualLoss);
      if (faction === 'france') battle.frLosses += actualLoss;
      else battle.coLosses += actualLoss;
      const moraleDrain = (1.1 + Math.max(0, disadvantage) * 5.2) * dh;
      u.morale = clamp(u.morale - moraleDrain, 24, 100);
    }
  }

  private finishBattle(
    battle: LiveBattle,
    winner: TheaterFaction,
    playerDirected: boolean,
  ): void {
    if (!battle.active) return;
    battle.active = false;
    battle.winner = winner;
    battle.progress = winner === 'france' ? 100 : 0;

    const townName = this.getNodeName(battle.nodeId);
    const node = this.nodeById.get(battle.nodeId);
    const prevOwner = this.owners[battle.nodeId];
    let capturedTown = false;

    const winIds = winner === 'france' ? battle.frArmies : battle.coArmies;
    const loseIds = winner === 'france' ? battle.coArmies : battle.frArmies;

    if (!battle.isRoadClash && prevOwner !== winner) {
      this.owners[battle.nodeId] = winner;
      if (winner === 'france') {
        this.subOwners[battle.nodeId] = 'france';
        this.treasury = Math.min(TREASURY_CAP, this.treasury + 140);
      } else {
        const winningCoalitionArmy = winIds
          .map(id => this.getArmy(id))
          .find((a): a is ArmyUnit => !!a && a.faction === 'coalition');
        const fallbackSub: TheaterSubFaction =
          node?.initialSubFaction && node.initialSubFaction !== 'france'
            ? node.initialSubFaction
            : 'britain';
        this.subOwners[battle.nodeId] = winningCoalitionArmy?.subFaction ?? fallbackSub;
      }
      this.garrisons[battle.nodeId] = Math.round((node?.baseGarrison ?? 450) * 0.45);
      capturedTown = true;
      this.callbacks.onTownOwnerChange?.(battle.nodeId, winner);
    }

    for (const id of winIds) {
      const u = this.getArmy(id);
      if (!u) continue;
      u.battleId = null;
      u.morale = clamp(u.morale + 10, 45, 100);
      if (battle.isRoadClash) {
        // Road/field clash victor resumes advancing if marching, else holds position in field
        if (u.freeTarget !== null || (u.legFrom && u.legTo)) {
          u.state = 'marching';
        } else {
          u.state = 'idle';
          u.nodeId = this.findNearestNode(u.lon, u.lat).node.id;
        }
      } else {
        u.state = 'idle';
        u.inField = false;
        u.freeTarget = null;
        u.nodeId = battle.nodeId;
        if (node) {
          u.lon = node.lon;
          u.lat = node.lat;
        }
        u.legFrom = null;
        u.legTo = null;
        u.route = [];
        u.targetNodeId = null;
        u.aiCooldownHours = 2.0 + this.rand() * 1.6;
      }
    }

    for (const id of loseIds) {
      const u = this.getArmy(id);
      if (!u) continue;
      u.battleId = null;
      const floor = Math.max(220, Math.round(u.maxMen * 0.16));
      u.men = Math.max(floor, u.men);
      u.morale = clamp(u.morale - 22, 26, 85);

      const safeTown = this.findNearestOwnedTown(
        battle.isRoadClash && u.legFrom ? u.legFrom : battle.nodeId,
        u.faction,
        battle.isRoadClash ? undefined : battle.nodeId,
      );

      if (battle.isRoadClash && !u.inField && u.freeTarget === null && u.legFrom && u.legTo) {
        const backTown = u.legFrom;
        const revEdge = this.getRoadEdge(u.legTo, backTown);
        if (revEdge) {
          u.legFrom = u.legTo;
          u.legTo = backTown;
          u.legPoints = revEdge.points;
          u.legProgress = clamp(1 - u.legProgress, 0, 1);
          u.legDurationHours = clamp(revEdge.distanceKm / (u.speedKmh * 1.15), 1.0, 6.2);
          const extra =
            safeTown && safeTown !== backTown ? this.findShortestRoute(backTown, safeTown) : [];
          u.route = [backTown, ...extra];
          u.targetNodeId = safeTown ?? backTown;
          u.state = 'retreating';
          continue;
        }
      }

      u.state = 'idle';
      u.freeTarget = null;
      u.legFrom = null;
      u.legTo = null;
      u.route = [];
      u.targetNodeId = null;
      if (!battle.isRoadClash) {
        u.inField = false;
        u.nodeId = battle.nodeId;
      } else {
        u.inField = true;
        u.nodeId = this.findNearestNode(u.lon, u.lat).node.id;
      }

      if (safeTown && (u.inField || safeTown !== battle.nodeId)) {
        this.dispatchArmyTo(u, safeTown, 'retreating');
      } else {
        u.aiCooldownHours = 3.2;
      }
    }

    const prefix = playerDirected ? '🎖️ 统帅亲临督战！' : '';
    if (winner === 'france') {
      this.pushTelegraph(
        battle.nodeId,
        capturedTown ? 'capture_fr' : 'battle',
        capturedTown
          ? `${prefix}捷报！法军攻克${townName}（缴获军资 +140 金法郎），三色鹰旗已在城头升起！`
          : `${prefix}${townName}战局告捷！我军击退来犯联军，稳守防线！`,
      );
    } else {
      this.pushTelegraph(
        battle.nodeId,
        capturedTown ? 'capture_co' : 'alert',
        capturedTown
          ? `${prefix}失守警报！反法同盟攻陷${townName}，我军残部正沿官道后撤重整！`
          : `${prefix}${townName}强攻受挫，联军守住了阵地，我军撤回重整。`,
      );
    }

    this.callbacks.onBattleEnded?.(battle, winner);
    this.checkOutcome();
  }

  resolvePlayerBattle(
    battleId: string,
    playerWon: boolean,
    frLossRatio?: number,
    coLossRatio?: number,
  ): boolean {
    const battle = this.getBattle(battleId);
    if (!battle || !battle.active) return false;

    const frRatio = clamp(frLossRatio ?? (playerWon ? 0.17 : 0.42), 0.05, 0.72);
    const coRatio = clamp(coLossRatio ?? (playerWon ? 0.46 : 0.16), 0.05, 0.75);

    for (const id of battle.frArmies) {
      const a = this.getArmy(id);
      if (!a) continue;
      const loss = a.men * frRatio;
      const floor = Math.max(240, Math.round(a.maxMen * 0.18));
      a.men = Math.max(floor, a.men - loss);
      battle.frLosses += loss;
    }
    for (const id of battle.coArmies) {
      const a = this.getArmy(id);
      if (!a) continue;
      const loss = a.men * coRatio;
      const floor = Math.max(220, Math.round(a.maxMen * 0.16));
      a.men = Math.max(floor, a.men - loss);
      battle.coLosses += loss;
    }
    const frGLoss = battle.frGarrison * frRatio;
    const coGLoss = battle.coGarrison * coRatio;
    battle.frGarrison = Math.max(0, battle.frGarrison - frGLoss);
    battle.coGarrison = Math.max(0, battle.coGarrison - coGLoss);
    if (!battle.isRoadClash) {
      const owner = this.owners[battle.nodeId];
      const loss = owner === 'france' ? frGLoss : coGLoss;
      this.garrisons[battle.nodeId] = Math.max(0, (this.garrisons[battle.nodeId] ?? 0) - loss);
    }
    this.recomputeBattleMen(battle);

    this.finishBattle(battle, playerWon ? 'france' : 'coalition', true);
    return true;
  }

  /** 若玩家直接通过据点卷宗而非实时交战气泡出战并获胜，同步更新据点归属 */
  applyStandaloneBattleResult(nodeId: string, won: boolean): void {
    const node = this.nodeById.get(nodeId);
    if (!node) return;
    if (won && this.owners[nodeId] !== 'france') {
      this.owners[nodeId] = 'france';
      this.subOwners[nodeId] = 'france';
      this.treasury = Math.min(TREASURY_CAP, this.treasury + 140);
      this.garrisons[nodeId] = Math.round((node.baseGarrison ?? 450) * 0.45);
      this.callbacks.onTownOwnerChange?.(nodeId, 'france');
      this.pushTelegraph(
        nodeId,
        'capture_fr',
        `🎖️ 统帅亲征告捷！法军正式攻占${node.name}（缴获军资 +140 金法郎）！`,
      );
      this.checkOutcome();
    }
  }

  buildBattleNode(battleId: string, chapter: ChapterData): CampaignNode | null {
    const battle = this.getBattle(battleId);
    if (!battle) return null;
    const base = chapter.nodes.find(n => n.id === battle.nodeId) ?? chapter.nodes[0];
    if (!base) return null;

    const totalMen = battle.frMen + battle.coMen;
    const scale = totalMen >= 3400 ? 3600 : totalMen >= 1850 ? 2400 : 1200;
    const rawFr = battle.frMen / Math.max(1, battle.frMen + battle.coMen);
    const clampedFr = Math.max(0.24, Math.min(0.76, rawFr));

    const frUnits = battle.frArmies.map(id => this.getArmy(id)).filter((a): a is ArmyUnit => !!a);
    const coUnits = battle.coArmies.map(id => this.getArmy(id)).filter((a): a is ArmyUnit => !!a);

    const frLead = frUnits.find(a => a.isPlayer) ?? frUnits[0];
    const coLead = coUnits[0];
    const clock = formatTheaterClock(this.elapsedHours);

    const frLabel = frUnits.length
      ? frUnits.map(a => `${a.shortName}(${Math.round(a.men)}人)`).join('、')
      : `${base.name}守备队(${Math.round(battle.frGarrison)}人)`;
    const coLabel = coUnits.length
      ? coUnits.map(a => `${a.shortName}(${Math.round(a.men)}人)`).join('、')
      : `${base.name}守备队(${Math.round(battle.coGarrison)}人)`;

    const frCommanderName = frLead?.commander ?? chapter.playerCommander.name;
    const coCommanderName =
      coLead?.commander ?? chapter.commanders[base.enemyCommander]?.name ?? base.enemyLabel;

    return {
      ...base,
      dateLabel: `${clock.month} 月 ${clock.day} 日 · ${clock.timeLabel}`,
      enemyLabel: coUnits.length ? coUnits.map(a => a.shortName).join(' + ') : base.enemyLabel,
      playerCommander: frLead?.commanderId ?? base.playerCommander,
      enemyCommander: coLead?.commanderId ?? base.enemyCommander,
      brief: `【前线实时战报 · ${clock.clockText}】${frLabel} 正与 ${coLabel} 在${base.name}爆发激战（当前战局指数 ${Math.round(battle.progress)}%）。你已火速接管前线野战指挥权，率部夺取决定性胜利，结果将立即回写欧陆大战略沙盘！`,
      scenario: {
        ...base.scenario,
        scale,
        seed:
          (base.scenario.seed + Math.floor(this.elapsedHours * 37) + battle.frArmies.length * 131) >>>
          0,
        sideShare: [+clampedFr.toFixed(3), +(1 - clampedFr).toFixed(3)],
      },
      liveBattleId: battle.id,
      liveCommanderNames: [frCommanderName, coCommanderName],
    };
  }

  private getFrontlineSets(faction: TheaterFaction): {
    friendlyFrontline: Set<string>;
    enemyFrontline: Set<string>;
  } {
    const friendlyFrontline = new Set<string>();
    const enemyFrontline = new Set<string>();
    for (const n of this.chapter.nodes) {
      const edges = this.adj.get(n.id) ?? [];
      if (this.owners[n.id] === faction) {
        if (edges.some(e => this.owners[e.to] !== faction)) {
          friendlyFrontline.add(n.id);
        }
      } else {
        if (edges.some(e => this.owners[e.to] === faction)) {
          enemyFrontline.add(n.id);
        }
      }
    }
    return { friendlyFrontline, enemyFrontline };
  }

  private evaluateArmyAI(army: ArmyUnit): void {
    army.aiCooldownHours = 2.4 + this.rand() * 2.0;

    if (army.faction === 'france') {
      this.evaluateFrenchMarshalAI(army);
    } else {
      this.evaluateCoalitionAI(army);
    }
  }

  private evaluateFrenchMarshalAI(army: ArmyUnit): void {
    if (army.directive === 'manual') return;

    const activeBattles = this.getActiveBattles();
    const { friendlyFrontline, enemyFrontline } = this.getFrontlineSets('france');

    // Directive: RALLY — march toward the Emperor's army or join the Emperor's battle
    if (army.directive === 'rally') {
      const player = this.getPlayerArmy();
      if (player) {
        if (player.battleId) {
          const pb = this.getBattle(player.battleId);
          if (pb && pb.active && pb.nodeId !== army.nodeId) {
            this.dispatchArmyTo(army, pb.nodeId, 'marching');
            return;
          }
        }
        const rallyNode = player.targetNodeId ?? player.nodeId;
        const route = this.findShortestRoute(army.nodeId, rallyNode);
        if (army.inField || route.length > 1) {
          this.dispatchArmyTo(army, rallyNode, 'marching');
          return;
        }
        // Within 1 hop of the Emperor: assist any adjacent battle involving France
        for (const b of activeBattles) {
          const r = this.findShortestRoute(army.nodeId, b.nodeId);
          if (r.length === 1 && (b.frArmies.length > 0 || this.owners[b.nodeId] === 'france')) {
            this.dispatchArmyTo(army, b.nodeId, 'marching');
            return;
          }
        }
      }
      return;
    }

    // Priority 1 (both hold & advance): Reinforce threatened friendly battles within 3 hops
    let bestBattleTarget: { nodeId: string; score: number } | null = null;
    for (const b of activeBattles) {
      const route = this.findShortestRoute(army.nodeId, b.nodeId);
      if (route.length === 0 || route.length > 3) continue;
      const frInvolved = b.frArmies.length > 0 || this.owners[b.nodeId] === 'france';
      if (!frInvolved) continue;
      let score = 100 - route.length * 16 + (65 - b.progress) * 0.6;
      if (this.owners[b.nodeId] === 'france') score += 18;
      if (b.nodeId === 'paris') score += 40;
      if (b.frArmies.includes(this.getPlayerArmy().id)) score += 22;
      if (!bestBattleTarget || score > bestBattleTarget.score) {
        bestBattleTarget = { nodeId: b.nodeId, score };
      }
    }
    if (bestBattleTarget && bestBattleTarget.score >= 68) {
      this.dispatchArmyTo(army, bestBattleTarget.nodeId, 'marching');
      return;
    }

    // Priority 2: Intercept enemies marching directly toward French towns
    const holdKeyTowns: Record<string, string[]> = {
      north_marshal: ['lille', 'paris', 'reims'],
      rhine_marshal: ['metz', 'strasbourg', 'reims', 'paris'],
      south_marshal: ['lyon', 'marseille', 'strasbourg'],
    };
    const myDefenseList = holdKeyTowns[army.role] ?? ['paris', 'lille', 'metz', 'strasbourg', 'lyon'];

    for (const enemy of this.armies) {
      if (enemy.faction !== 'coalition' || enemy.state !== 'marching' || !enemy.legTo) continue;
      if (this.owners[enemy.legTo] !== 'france') continue;
      const route = this.findShortestRoute(army.nodeId, enemy.legTo);
      if (route.length > 0 && route.length <= 2) {
        if (
          army.directive === 'hold' ||
          enemy.legTo === 'paris' ||
          route.length === 1 ||
          myDefenseList.includes(enemy.legTo)
        ) {
          this.dispatchArmyTo(army, enemy.legTo, 'marching');
          return;
        }
      }
    }

    // Rest if heavily depleted in a friendly town
    if (army.men < army.maxMen * 0.42 && this.owners[army.nodeId] === 'france') {
      return;
    }

    // Directive: HOLD — garrison undefended frontline French towns & counter-attack only safe targets
    if (army.directive === 'hold') {
      // Find best undefended frontline French town in our sector
      let bestGuard: { nodeId: string; score: number } | null = null;
      for (const nodeId of friendlyFrontline) {
        const alreadyDefended = this.armies.some(
          a =>
            a.id !== army.id &&
            a.faction === 'france' &&
            (a.nodeId === nodeId || a.targetNodeId === nodeId),
        );
        if (alreadyDefended) continue;
        if (army.nodeId === nodeId && !army.inField) {
          bestGuard = { nodeId, score: 999 };
          break;
        }
        const route = this.findShortestRoute(army.nodeId, nodeId);
        if (!route.length || route.length > 3) continue;
        let score = 70 - route.length * 14;
        const idx = myDefenseList.indexOf(nodeId);
        if (idx >= 0) score += 30 - idx * 6;
        if (nodeId === 'paris') score += 25;
        if (!bestGuard || score > bestGuard.score) {
          bestGuard = { nodeId, score };
        }
      }
      if (bestGuard && bestGuard.nodeId !== army.nodeId) {
        this.dispatchArmyTo(army, bestGuard.nodeId, 'marching');
        return;
      }

      // Opportunistic safe counter-attack against a weak adjacent enemy frontline town
      if (army.men >= army.maxMen * 0.72) {
        for (const edge of this.adj.get(army.nodeId) ?? []) {
          if (this.owners[edge.to] === 'france') continue;
          const enemyMen = this.armies
            .filter(
              a =>
                a.faction === 'coalition' &&
                !a.inField &&
                a.nodeId === edge.to &&
                a.state !== 'retreating',
            )
            .reduce((s, a) => s + a.men, 0);
          const garrison = this.garrisons[edge.to] ?? 450;
          if (army.men > (enemyMen + garrison) * 1.4) {
            this.dispatchArmyTo(army, edge.to, 'marching');
            return;
          }
        }
      }
      return;
    }

    // Directive: ADVANCE — aggressively push into enemy frontline along theater axis
    const advanceAxes: Record<string, string[]> = {
      north_marshal: ['bruxelles', 'amsterdam', 'hanover', 'cologne', 'berlin'],
      rhine_marshal: ['cologne', 'mainz', 'frankfurt', 'leipzig', 'berlin', 'prague'],
      south_marshal: ['milan', 'munich', 'vienna', 'prague', 'frankfurt'],
    };
    const axis = advanceAxes[army.role] ?? [];

    let bestTarget: string | null = null;
    let bestScore = -Infinity;
    for (const node of this.chapter.nodes) {
      if (this.owners[node.id] === 'france') continue;
      const route = this.findShortestRoute(army.nodeId, node.id);
      if (!route.length) continue;

      let score = 68 - route.length * 14;
      if (enemyFrontline.has(node.id)) score += 22;
      const axisIdx = axis.indexOf(node.id);
      if (axisIdx >= 0) score += 28 - axisIdx * 4;
      if (node.cityTier === 'capital') score += 10;

      const enemyMenThere = this.armies
        .filter(
          a =>
            a.faction === 'coalition' &&
            !a.inField &&
            a.nodeId === node.id &&
            a.state !== 'retreating',
        )
        .reduce((s, a) => s + a.men, 0);
      if (enemyMenThere === 0) score += 12;
      else if (enemyMenThere > army.men * 1.45) score -= 18;

      const friendlyAlreadyHeading = this.armies.some(
        a =>
          a.id !== army.id &&
          a.faction === 'france' &&
          !a.isPlayer &&
          a.targetNodeId === node.id,
      );
      if (friendlyAlreadyHeading && enemyMenThere < 1800) score -= 16;

      score += (this.rand() - 0.5) * 8;
      if (score > bestScore) {
        bestScore = score;
        bestTarget = node.id;
      }
    }

    if (bestTarget) {
      this.dispatchArmyTo(army, bestTarget, 'marching');
    }
  }

  private evaluateCoalitionAI(army: ArmyUnit): void {
    const activeBattles = this.getActiveBattles();
    const { enemyFrontline } = this.getFrontlineSets('coalition');

    // Priority 1: Reinforce active coalition battle within 3 hops
    let bestBattleTarget: { nodeId: string; score: number } | null = null;
    for (const b of activeBattles) {
      const route = this.findShortestRoute(army.nodeId, b.nodeId);
      if (route.length === 0 || route.length > 3) continue;
      const coInvolved = b.coArmies.length > 0 || this.owners[b.nodeId] === 'coalition';
      if (!coInvolved) continue;
      const coProg = 100 - b.progress;
      let score = 96 - route.length * 16 + (65 - coProg) * 0.62;
      if (this.subOwners[b.nodeId] === army.subFaction) score += 24;
      if (
        b.nodeId === 'bruxelles' ||
        b.nodeId === 'berlin' ||
        b.nodeId === 'vienna'
      ) {
        score += 22;
      }
      if (!bestBattleTarget || score > bestBattleTarget.score) {
        bestBattleTarget = { nodeId: b.nodeId, score };
      }
    }
    if (bestBattleTarget && bestBattleTarget.score >= 70) {
      this.dispatchArmyTo(army, bestBattleTarget.nodeId, 'marching');
      return;
    }

    // Priority 2: Counter-attack French armies marching toward coalition towns
    for (const enemy of this.armies) {
      if (enemy.faction !== 'france' || enemy.state !== 'marching' || !enemy.legTo) continue;
      if (this.owners[enemy.legTo] !== 'coalition') continue;
      const route = this.findShortestRoute(army.nodeId, enemy.legTo);
      if (route.length > 0 && route.length <= 2) {
        if (this.subOwners[enemy.legTo] === army.subFaction || route.length === 1) {
          this.dispatchArmyTo(army, enemy.legTo, 'marching');
          return;
        }
      }
    }

    // Rest if heavily depleted in a safe coalition town
    if (army.men < army.maxMen * 0.42 && this.owners[army.nodeId] === 'coalition') {
      return;
    }

    // Priority 3: Coordinated offensives into French border fortresses & Paris
    const coalitionAxes: Record<string, string[]> = {
      wellington: ['lille', 'reims', 'paris', 'metz'],
      howard: ['lille', 'reims', 'paris', 'bruxelles'],
      blucher: ['metz', 'reims', 'lille', 'paris', 'strasbourg'],
      gneisenau: ['metz', 'strasbourg', 'reims', 'paris', 'cologne'],
      schwarzenberg: ['strasbourg', 'metz', 'lyon', 'paris', 'reims'],
      radetzky: ['lyon', 'marseille', 'strasbourg', 'paris'],
    };
    const prefs = coalitionAxes[army.role] ?? ['lille', 'metz', 'strasbourg', 'lyon', 'reims', 'paris'];

    let bestNode: string | null = null;
    let bestScore = -Infinity;

    for (const node of this.chapter.nodes) {
      if (this.owners[node.id] === 'coalition') continue;
      const route = this.findShortestRoute(army.nodeId, node.id);
      if (!route.length) continue;

      let score = 62 - route.length * 14;
      if (enemyFrontline.has(node.id)) score += 20;
      const prefIdx = prefs.indexOf(node.id);
      if (prefIdx >= 0) score += 26 - prefIdx * 4;
      if (node.id === 'paris') score += 12;

      const enemyMenThere = this.armies
        .filter(
          a =>
            a.faction === 'france' &&
            !a.inField &&
            a.nodeId === node.id &&
            a.state !== 'retreating',
        )
        .reduce((s, a) => s + a.men, 0);
      if (enemyMenThere === 0) score += 12;
      else if (enemyMenThere > army.men * 1.45) score -= 18;

      const friendlyAlreadyHeading = this.armies.some(
        a => a.id !== army.id && a.faction === 'coalition' && a.targetNodeId === node.id,
      );
      if (friendlyAlreadyHeading && enemyMenThere < 1800) score -= 14;

      score += (this.rand() - 0.5) * 8;
      if (score > bestScore) {
        bestScore = score;
        bestNode = node.id;
      }
    }

    if (bestNode) {
      this.dispatchArmyTo(army, bestNode, 'marching');
    }
  }

  private checkOutcome(): void {
    if (this.outcomeDismissed) return;
    let frTowns = 0;
    const total = this.chapter.nodes.length;
    for (const n of this.chapter.nodes) {
      if (this.owners[n.id] === 'france') frTowns++;
    }
    const capturedCapitals = ENEMY_CAPITALS.filter(id => this.owners[id] === 'france').length;

    let next: TheaterOutcome = 'ongoing';
    if (
      frTowns === total ||
      frTowns >= 15 ||
      (frTowns >= 13 && capturedCapitals >= 2)
    ) {
      next = 'france_victory';
    } else if (
      frTowns === 0 ||
      (this.nodeById.has('paris') && this.owners['paris'] !== 'france' && frTowns <= 2)
    ) {
      next = 'coalition_victory';
    }

    if (next !== this.outcome) {
      this.outcome = next;
      this.speed = 0;
      if (next === 'france_victory') {
        const winNode = this.nodeById.has('berlin')
          ? 'berlin'
          : this.nodeById.has('bruxelles')
            ? 'bruxelles'
            : this.chapter.nodes[0].id;
        this.pushTelegraph(
          winNode,
          'victory',
          '🏆 欧陆霸业达成！法兰西帝国雄鹰旗帜席卷全欧，反法同盟各大首都相继易手！',
        );
      } else if (next === 'coalition_victory') {
        const loseNode = this.nodeById.has('paris') ? 'paris' : this.chapter.nodes[0].id;
        this.pushTelegraph(
          loseNode,
          'alert',
          '☠️ 帝国崩盘！巴黎与本土核心防线相继失守，法兰西百日王朝宣告覆灭！',
        );
      }
      this.callbacks.onOutcomeChange?.(next);
    }
  }

  private pushTelegraph(nodeId: string, kind: TelegraphKind, text: string): void {
    const clock = formatTheaterClock(this.elapsedHours);
    const entry: TheaterTelegraph = {
      id: this.nextTelegraphId++,
      hour: this.elapsedHours,
      timeLabel: `${clock.month}/${clock.day} ${clock.timeLabel}`,
      nodeId,
      kind,
      text,
    };
    this.telegraphs.unshift(entry);
    if (this.telegraphs.length > MAX_TELEGRAPHS) {
      this.telegraphs.length = MAX_TELEGRAPHS;
    }
    this.callbacks.onTelegraph?.(entry);
  }

  getTownCounts(): { frTowns: number; coTowns: number; totalTowns: number } {
    let frTowns = 0;
    const totalTowns = this.chapter.nodes.length;
    for (const n of this.chapter.nodes) {
      if (this.owners[n.id] === 'france') frTowns++;
    }
    return { frTowns, coTowns: totalTowns - frTowns, totalTowns };
  }

  getSnapshot(): LiveTheaterSnapshot {
    const clock = formatTheaterClock(this.elapsedHours);
    const counts = this.getTownCounts();
    const income = this.getDailyIncome();
    const garrisons: Record<string, number> = {};
    for (const [k, v] of Object.entries(this.garrisons)) {
      garrisons[k] = Math.round(v);
    }
    return {
      elapsedHours: Number(this.elapsedHours.toFixed(2)),
      dateLabel: clock.dateLabel,
      timeLabel: clock.timeLabel,
      clockText: clock.clockText,
      speed: this.speed,
      outcome: this.outcome,
      treasury: Math.round(this.treasury),
      manpower: Math.round(this.manpower),
      dailyTax: income.tax,
      dailyManpower: income.manpower,
      owners: { ...this.owners },
      subOwners: { ...this.subOwners },
      garrisons,
      globalDirective: this.globalDirective,
      ...counts,
      armies: this.armies.map(a => ({
        id: a.id,
        name: a.name,
        shortName: a.shortName,
        commander: a.commander,
        faction: a.faction,
        subFaction: a.subFaction,
        isPlayer: a.isPlayer,
        directive: a.directive,
        freeTarget: a.freeTarget
          ? [Number(a.freeTarget[0].toFixed(5)), Number(a.freeTarget[1].toFixed(5))]
          : null,
        inField: a.inField,
        men: Math.round(a.men),
        maxMen: a.maxMen,
        morale: Math.round(a.morale),
        nodeId: a.nodeId,
        targetNodeId: a.targetNodeId,
        state: a.state,
        battleId: a.battleId,
        lon: Number(a.lon.toFixed(5)),
        lat: Number(a.lat.toFixed(5)),
      })),
      activeBattles: this.getActiveBattles().map(b => ({
        id: b.id,
        nodeId: b.nodeId,
        isRoadClash: b.isRoadClash,
        lon: Number(b.lon.toFixed(5)),
        lat: Number(b.lat.toFixed(5)),
        frArmies: [...b.frArmies],
        coArmies: [...b.coArmies],
        frMen: Math.round(b.frMen),
        coMen: Math.round(b.coMen),
        progress: Math.round(b.progress),
        startedHour: Number(b.startedHour.toFixed(2)),
      })),
      telegraphCount: this.telegraphs.length,
      telegraphs: this.telegraphs.slice(0, 15).map(t => ({ ...t })),
    };
  }
}
