import type { CampaignNode, ChapterData } from './campaignState';

export type TheaterFaction = 'france' | 'coalition';
export type TheaterSubFaction = 'france' | 'britain' | 'prussia';
export type TheaterSpeed = 0 | 1 | 2 | 4;
export type ArmyState = 'idle' | 'marching' | 'fighting' | 'retreating';
export type TheaterOutcome = 'ongoing' | 'france_victory' | 'coalition_victory';

export type ArmyRole =
  | 'player'
  | 'west_wing'
  | 'east_wing'
  | 'wellington'
  | 'blucher'
  | 'vanguard';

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
  role: ArmyRole;
  men: number;
  maxMen: number;
  morale: number;
  unitMix: { infantry: number; cavalry: number; artillery: number };
  commanderBonus: number;
  speedKmh: number;
  nodeId: string;
  targetNodeId: string | null;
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
  owners: Record<string, TheaterFaction>;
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

const INITIAL_FRENCH_TOWNS = new Set(['charleroi', 'gilly']);
const GARRISON_SOLO = 350;
const GARRISON_ASSIST = 160;
const REAL_SECONDS_TO_GAME_HOURS = 0.5; // 1x: 1 real sec = 0.5 game hour
const MAX_TELEGRAPHS = 40;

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
  if (!points.length) return { lon: 4.4445, lat: 50.4108, heading: 0 };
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
      const heading = Math.atan2((b[0] - a[0]) * 0.64, -(b[1] - a[1]));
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
      const forwardPts: [number, number][] = r.points.length >= 2
        ? r.points.map(p => [p[0], p[1]])
        : [[fromNode.lon, fromNode.lat], [toNode.lon, toNode.lat]];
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
    // Fast deterministic-ish LCG for lively variance without harsh jumps
    this.rngState = (this.rngState * 1664525 + 1013904223) >>> 0;
    return this.rngState / 4294967296;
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

    this.owners = {};
    for (const n of this.chapter.nodes) {
      this.owners[n.id] = INITIAL_FRENCH_TOWNS.has(n.id) ? 'france' : 'coalition';
    }

    const pos = (id: string) => {
      const n = this.nodeById.get(id) ?? this.chapter.nodes[0];
      return { lon: n.lon, lat: n.lat };
    };

    const mkArmy = (cfg: {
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
      role: ArmyRole;
      men: number;
      unitMix: { infantry: number; cavalry: number; artillery: number };
      nodeId: string;
      commanderBonus: number;
      speedKmh: number;
      aiCooldownHours: number;
    }): ArmyUnit => {
      const p = pos(cfg.nodeId);
      return {
        ...cfg,
        maxMen: cfg.men,
        morale: cfg.isPlayer ? 94 : 88,
        targetNodeId: null,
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
      mkArmy({
        id: 'fr_imperial',
        name: '帝国北方主力军团',
        shortName: '瓦卢瓦主力',
        commander: '克洛蒂尔德 · 德 · 瓦卢瓦',
        commanderTitle: '帝国北方军团总司令',
        commanderId: 'commander_fr_01',
        portrait: 'campaign/art/portraits/commander_fr_01.webp',
        faction: 'france',
        subFaction: 'france',
        isPlayer: true,
        aiControlled: false,
        role: 'player',
        men: 2400,
        unitMix: { infantry: 0.62, cavalry: 0.24, artillery: 0.14 },
        nodeId: 'charleroi',
        commanderBonus: 1.13,
        speedKmh: 7.2,
        aiCooldownHours: 999,
      }),
      mkArmy({
        id: 'fr_left',
        name: '左翼突击军团',
        shortName: '内伊左翼',
        commander: '米歇尔 · 内伊元帅',
        commanderTitle: '左翼骑步突击元帅',
        commanderId: 'commander_fr_01',
        portrait: 'art/portraits_icon/portrait_officer_fr.png',
        faction: 'france',
        subFaction: 'france',
        isPlayer: false,
        aiControlled: true,
        role: 'west_wing',
        men: 1650,
        unitMix: { infantry: 0.56, cavalry: 0.34, artillery: 0.10 },
        nodeId: 'charleroi',
        commanderBonus: 1.08,
        speedKmh: 6.8,
        aiCooldownHours: 0.3,
      }),
      mkArmy({
        id: 'fr_right',
        name: '右翼近卫军团',
        shortName: '圣西尔右翼',
        commander: '埃莱娜 · 德 · 圣西尔',
        commanderTitle: '老近卫掷弹元帅',
        commanderId: 'commander_fr_02',
        portrait: 'campaign/art/portraits/commander_fr_02.webp',
        faction: 'france',
        subFaction: 'france',
        isPlayer: false,
        aiControlled: true,
        role: 'east_wing',
        men: 1750,
        unitMix: { infantry: 0.66, cavalry: 0.18, artillery: 0.16 },
        nodeId: 'gilly',
        commanderBonus: 1.1,
        speedKmh: 6.6,
        aiCooldownHours: 0.55,
      }),
      mkArmy({
        id: 'co_wellington',
        name: '英荷主力军团',
        shortName: '韦尔斯利主力',
        commander: '格蕾丝 · 韦尔斯利',
        commanderTitle: '反法同盟前线总司令',
        commanderId: 'officer_gb_01',
        portrait: 'campaign/art/portraits/commander_gb_01.webp',
        faction: 'coalition',
        subFaction: 'britain',
        isPlayer: false,
        aiControlled: true,
        role: 'wellington',
        men: 2250,
        unitMix: { infantry: 0.68, cavalry: 0.20, artillery: 0.12 },
        nodeId: 'mont-saint-jean',
        commanderBonus: 1.11,
        speedKmh: 6.4,
        aiCooldownHours: 0.65,
      }),
      mkArmy({
        id: 'co_blucher',
        name: '普鲁士下莱茵军团',
        shortName: '布吕歇尔普军',
        commander: '布吕歇尔元帅',
        commanderTitle: '普鲁士下莱茵元帅',
        commanderId: 'officer_gb_02',
        portrait: 'campaign/art/portraits/commander_pr_01.webp',
        faction: 'coalition',
        subFaction: 'prussia',
        isPlayer: false,
        aiControlled: true,
        role: 'blucher',
        men: 2050,
        unitMix: { infantry: 0.64, cavalry: 0.24, artillery: 0.12 },
        nodeId: 'namur',
        commanderBonus: 1.09,
        speedKmh: 6.7,
        aiCooldownHours: 0.4,
      }),
      mkArmy({
        id: 'co_orange',
        name: '联军机动前锋',
        shortName: '霍华德前锋',
        commander: '维多利亚 · 霍华德',
        commanderTitle: '皇家近卫先锋司令',
        commanderId: 'officer_gb_02',
        portrait: 'campaign/art/portraits/commander_gb_02.webp',
        faction: 'coalition',
        subFaction: 'britain',
        isPlayer: false,
        aiControlled: true,
        role: 'vanguard',
        men: 1450,
        unitMix: { infantry: 0.58, cavalry: 0.32, artillery: 0.10 },
        nodeId: 'quatre-bras',
        commanderBonus: 1.05,
        speedKmh: 7.4,
        aiCooldownHours: 0.22,
      }),
    ];

    this.pushTelegraph(
      'charleroi',
      'alert',
      '黎明战报：帝国北方军团已渡过桑布尔河稳固沙勒罗瓦与吉利，英普两路联军正全线南下逼近！',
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
    return this.battles.find(b => b.active && b.nodeId === nodeId);
  }

  getRoadEdge(from: string, to: string): RoadEdge | undefined {
    return this.edgeByKey.get(`${from}->${to}`);
  }

  getRemainingPolyline(army: ArmyUnit): [number, number][] {
    if (army.state !== 'marching' && army.state !== 'retreating') return [];
    const pts: [number, number][] = [[army.lon, army.lat]];
    if (army.legFrom && army.legTo && army.legPoints.length >= 2) {
      // Append remaining vertices of current leg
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

  private startLeg(army: ArmyUnit, fromId: string, toId: string): boolean {
    const edge = this.getRoadEdge(fromId, toId);
    if (!edge) return false;
    army.legFrom = fromId;
    army.legTo = toId;
    army.legPoints = edge.points;
    army.legProgress = 0;
    army.legDurationHours = clamp(edge.distanceKm / army.speedKmh, 1.15, 4.0);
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
    if (!this.nodeById.has(targetNodeId)) return false;
    if (army.state === 'fighting') return false;

    if (army.state === 'marching' && army.legFrom && army.legTo) {
      // Mid-march smooth redirection
      if (targetNodeId === army.legFrom) {
        const oldFrom = army.legFrom;
        const oldTo = army.legTo;
        const revEdge = this.getRoadEdge(oldTo, oldFrom);
        if (revEdge) {
          army.legFrom = oldTo;
          army.legTo = oldFrom;
          army.legPoints = revEdge.points;
          army.legProgress = clamp(1 - army.legProgress, 0, 1);
          army.legDurationHours = clamp(revEdge.distanceKm / army.speedKmh, 1.15, 4.0);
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
      // Reverse if turning back saves a full hop and we haven't gone far
      if (
        army.legProgress < 0.45 &&
        fromBack.length > 0 &&
        fromBack.length < fromNext.length
      ) {
        const oldFrom = army.legFrom;
        const oldTo = army.legTo;
        const revEdge = this.getRoadEdge(oldTo, oldFrom);
        if (revEdge) {
          army.legFrom = oldTo;
          army.legTo = oldFrom;
          army.legPoints = revEdge.points;
          army.legProgress = clamp(1 - army.legProgress, 0, 1);
          army.legDurationHours = clamp(revEdge.distanceKm / army.speedKmh, 1.15, 4.0);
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
      // Already at target: if an active battle exists here, join it!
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
    return this.startLeg(army, army.nodeId, route[0]);
  }

  orderArmy(armyId: string, targetNodeId: string): { ok: boolean; reason?: string; etaHours?: number } {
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
    if (army.state === 'idle' && army.nodeId === targetNodeId) {
      return { ok: false, reason: `${army.shortName}已驻防${this.getNodeName(targetNodeId)}` };
    }
    const preview = this.previewRoute(armyId, targetNodeId);
    const ok = this.dispatchArmyTo(army, targetNodeId, 'marching');
    if (ok) {
      // Take manual command once the player issues a direct order
      army.aiControlled = false;
      army.aiCooldownHours = 999;
      const destName = this.getNodeName(targetNodeId);
      const verb = this.owners[targetNodeId] === 'france' ? '增援' : '进攻';
      this.pushTelegraph(
        targetNodeId,
        'march',
        `军令下达：${army.shortName}（${Math.round(army.men)}人）沿官道${verb}${destName}！`,
      );
      // Allow HOI4-style pause planning: keep paused if paused, march immediately if running!
    }
    return { ok, etaHours: preview?.etaHours };
  }

  orderPlayerArmy(targetNodeId: string): { ok: boolean; reason?: string; etaHours?: number } {
    return this.orderArmy(this.getPlayerArmy().id, targetNodeId);
  }

  setArmyAiControlled(armyId: string, enabled: boolean): void {
    const army = this.getArmy(armyId);
    if (!army || army.faction !== 'france' || army.isPlayer) return;
    army.aiControlled = enabled;
    army.aiCooldownHours = enabled ? 0.35 : 999;
  }

  haltArmy(armyId: string): { ok: boolean; reason?: string } {
    const army = this.getArmy(armyId);
    if (!army || army.faction !== 'france') return { ok: false, reason: '无法下达停止命令' };
    if (army.state === 'fighting') return { ok: false, reason: '正在激战中无法原地停军' };
    if (army.state === 'retreating') return { ok: false, reason: '正在撤退重整中' };
    if (army.state === 'idle') return { ok: false, reason: `${army.shortName}已在原地待命` };
    if (army.legTo) {
      // Stop at the nearest endpoint along the current road leg
      const targetStop = army.legProgress < 0.4 && army.legFrom ? army.legFrom : army.legTo;
      army.aiControlled = false;
      this.dispatchArmyTo(army, targetStop, 'marching');
      return { ok: true, reason: `${army.shortName}将在${this.getNodeName(targetStop)}停止并原地驻防` };
    }
    army.state = 'idle';
    army.route = [];
    army.targetNodeId = null;
    return { ok: true };
  }

  previewRoute(
    armyId: string,
    targetNodeId: string,
  ): { points: [number, number][]; etaHours: number; targetOwner: TheaterFaction; willAttack: boolean } | null {
    const army = this.getArmy(armyId);
    if (!army || !this.nodeById.has(targetNodeId)) return null;
    if (army.state === 'fighting' || army.state === 'retreating') return null;

    const points: [number, number][] = [[army.lon, army.lat]];
    let totalHours = 0;

    let startNode = army.nodeId;
    if (army.state === 'marching' && army.legFrom && army.legTo) {
      if (targetNodeId === army.legTo) {
        const segCount = Math.max(1, army.legPoints.length - 1);
        const startIdx = Math.min(segCount, Math.max(1, Math.ceil(army.legProgress * segCount)));
        for (let i = startIdx; i < army.legPoints.length; i++) points.push(army.legPoints[i]);
        totalHours = Math.max(0.2, (1 - army.legProgress) * army.legDurationHours);
        const targetOwner = this.owners[targetNodeId] ?? 'coalition';
        const enemyAtTarget = this.armies.some(a => a.faction !== army.faction && a.nodeId === targetNodeId && a.state !== 'retreating');
        return { points, etaHours: totalHours, targetOwner, willAttack: targetOwner !== army.faction || enemyAtTarget };
      }
      if (targetNodeId === army.legFrom) {
        const rev = this.getRoadEdge(army.legTo, army.legFrom);
        if (rev) {
          const segCount = Math.max(1, rev.points.length - 1);
          const startIdx = Math.min(segCount, Math.max(1, Math.ceil((1 - army.legProgress) * segCount)));
          for (let i = startIdx; i < rev.points.length; i++) points.push(rev.points[i]);
          totalHours = Math.max(0.2, army.legProgress * army.legDurationHours);
          const targetOwner = this.owners[targetNodeId] ?? 'coalition';
          const enemyAtTarget = this.armies.some(a => a.faction !== army.faction && a.nodeId === targetNodeId && a.state !== 'retreating');
          return { points, etaHours: totalHours, targetOwner, willAttack: targetOwner !== army.faction || enemyAtTarget };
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
          totalHours += clamp(edge.distanceKm / army.speedKmh, 1.15, 4.0);
        }
        prev = next;
      }
    }

    if (points.length < 2) return null;
    const targetOwner = this.owners[targetNodeId] ?? 'coalition';
    const enemyAtTarget = this.armies.some(a => a.faction !== army.faction && a.nodeId === targetNodeId && a.state !== 'retreating');
    return {
      points,
      etaHours: totalHours,
      targetOwner,
      willAttack: targetOwner !== army.faction || enemyAtTarget,
    };
  }

  tick(realDtSeconds: number): void {
    if (this.speed === 0 || realDtSeconds <= 0) return;
    const clampedDt = Math.min(realDtSeconds, 0.12);
    const dh = clampedDt * REAL_SECONDS_TO_GAME_HOURS * this.speed;
    this.elapsedHours += dh;

    // 1. Move marching / retreating armies along road polylines
    for (const army of this.armies) {
      if (army.state === 'marching' || army.state === 'retreating') {
        this.stepArmyMarch(army, dh);
      }
    }

    // 2. Detect head-on highway clashes between opposing marching armies
    this.detectRoadClashes();

    // 3. Replenish idle armies in friendly towns & run AI evaluation
    for (const army of this.armies) {
      if (army.state === 'idle') {
        if (this.owners[army.nodeId] === army.faction) {
          army.men = Math.min(army.maxMen, army.men + 45 * dh);
          army.morale = Math.min(96, army.morale + 4.5 * dh);
        }
        if (army.aiControlled) {
          army.aiCooldownHours -= dh;
          if (army.aiCooldownHours <= 0) {
            this.evaluateArmyAI(army);
          }
        }
      }
    }

    // 4. Advance all active live battles (auto-resolve if player doesn't intervene)
    for (const battle of this.battles) {
      if (battle.active) {
        this.stepBattle(battle, dh);
      }
    }

    // 5. Check theater victory / collapse
    this.checkOutcome();
  }

  private stepArmyMarch(army: ArmyUnit, dh: number): void {
    if (!army.legFrom || !army.legTo) {
      army.state = 'idle';
      return;
    }
    army.legProgress += dh / Math.max(0.3, army.legDurationHours);
    if (army.legProgress >= 1) {
      const arrived = army.legTo;
      const destNode = this.nodeById.get(arrived)!;
      army.nodeId = arrived;
      army.lon = destNode.lon;
      army.lat = destNode.lat;
      army.legFrom = null;
      army.legTo = null;
      army.legProgress = 0;
      army.route.shift();
      this.handleArmyArrival(army, arrived);
    } else {
      const sample = sampleRoadPolyline(army.legPoints, army.legProgress);
      army.lon = sample.lon;
      army.lat = sample.lat;
      army.heading = sample.heading;

      // Check if marching army runs into an ongoing road clash on the same road
      if (army.state === 'marching') {
        for (const b of this.battles) {
          if (!b.active || !b.isRoadClash) continue;
          const dist = Math.hypot((b.lon - army.lon) * 0.64, b.lat - army.lat);
          if (dist < 0.022) {
            this.joinBattle(b, army);
            return;
          }
        }
      }
    }
  }

  private handleArmyArrival(army: ArmyUnit, nodeId: string): void {
    // Retreating armies ignore combat until they reach safe haven
    if (army.state === 'retreating') {
      if (army.route.length > 0) {
        this.startLeg(army, nodeId, army.route[0]);
      } else {
        army.state = 'idle';
        army.targetNodeId = null;
        army.aiCooldownHours = 2.2 + this.rand() * 1.4;
      }
      return;
    }

    // 1. Is there already an active town battle here? Join immediately as reinforcements!
    const existing = this.getBattleAtNode(nodeId);
    if (existing) {
      this.joinBattle(existing, army);
      return;
    }

    // 2. Are there enemy armies idling here OR is the town enemy-owned?
    const enemyIdle = this.armies.filter(
      a => a.faction !== army.faction && a.state === 'idle' && a.nodeId === nodeId,
    );
    const isEnemyTown = this.owners[nodeId] !== army.faction;

    if (enemyIdle.length > 0 || isEnemyTown) {
      const friendlyIdle = this.armies.filter(
        a => a.id !== army.id && a.faction === army.faction && a.state === 'idle' && a.nodeId === nodeId,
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
      army.aiCooldownHours = 1.5 + this.rand() * 1.3;
    }
  }

  private detectRoadClashes(): void {
    const marching = this.armies.filter(a => a.state === 'marching' && a.legFrom && a.legTo);
    for (let i = 0; i < marching.length; i++) {
      const a = marching[i];
      if (a.state !== 'marching') continue;
      for (let j = i + 1; j < marching.length; j++) {
        const b = marching[j];
        if (b.state !== 'marching' || a.faction === b.faction) continue;
        const oppositeSameRoad = a.legFrom === b.legTo && a.legTo === b.legFrom;
        if (!oppositeSameRoad) continue;
        if (a.legProgress + b.legProgress >= 0.94) {
          const midLon = (a.lon + b.lon) * 0.5;
          const midLat = (a.lat + b.lat) * 0.5;
          // Assign battle to the closer endpoint town for map preset & UI naming
          const fr = a.faction === 'france' ? a : b;
          const closerNode = fr.legProgress >= 0.5 ? fr.legTo! : fr.legFrom!;
          const frList = a.faction === 'france' ? [a] : [b];
          const coList = a.faction === 'coalition' ? [a] : [b];
          this.startBattle(closerNode, true, midLon, midLat, frList, coList);
          break;
        }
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
      if (townOwner === 'france') {
        frGarrison = frArmies.length === 0 ? GARRISON_SOLO : GARRISON_ASSIST;
      } else {
        coGarrison = coArmies.length === 0 ? GARRISON_SOLO : GARRISON_ASSIST;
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
        ? `⚔️ 遭遇战爆发！${frTitle} 与 ${coTitle} 在${townName}官道迎面激战！`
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
    const fortBonus = node?.kind === 'siege' || node?.kind === 'city' ? 1.16 : 1.08;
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
    const wave = Math.sin(this.elapsedHours * 2.9 + seedNum * 1.73) * 0.07;

    // Casualties per game hour: noticeable but preserves army core for ~12-18s real @ 1x
    const intensity = clamp(Math.sqrt(totalPower) * 1.45, 38, 125);
    const frLossThisTick = intensity * (0.65 + coShare * 0.85) * dh;
    const coLossThisTick = intensity * (0.65 + frShare * 0.85) * dh;

    this.applySideCasualties(frUnits, battle, 'france', frLossThisTick, coShare - frShare, dh);
    this.applySideCasualties(coUnits, battle, 'coalition', coLossThisTick, frShare - coShare, dh);
    this.recomputeBattleMen(battle);

    // Push progress toward decisive winner in ~6-9 game hours (12-18s real @ 1x)
    const advantage = frShare - 0.5;
    const decisivePush =
      Math.abs(advantage) < 0.045
        ? (advantage >= 0 ? 1 : -1) * 4.4
        : advantage * 34;
    battle.progress = clamp(
      battle.progress + (decisivePush + wave * 9.5) * dh,
      0,
      100,
    );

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
    }

    for (const u of units) {
      const share = u.men / pool;
      const floor = Math.max(180, Math.round(u.maxMen * 0.14));
      const actualLoss = Math.min(Math.max(0, u.men - floor), totalLoss * share);
      u.men = Math.max(floor, u.men - actualLoss);
      if (faction === 'france') battle.frLosses += actualLoss;
      else battle.coLosses += actualLoss;
      const moraleDrain = (2.0 + Math.max(0, disadvantage) * 9.5) * dh;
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
    const prevOwner = this.owners[battle.nodeId];
    let capturedTown = false;

    if (!battle.isRoadClash && prevOwner !== winner) {
      this.owners[battle.nodeId] = winner;
      capturedTown = true;
      this.callbacks.onTownOwnerChange?.(battle.nodeId, winner);
    }

    const winIds = winner === 'france' ? battle.frArmies : battle.coArmies;
    const loseIds = winner === 'france' ? battle.coArmies : battle.frArmies;

    for (const id of winIds) {
      const u = this.getArmy(id);
      if (!u) continue;
      u.battleId = null;
      u.morale = clamp(u.morale + 10, 45, 100);
      if (battle.isRoadClash) {
        // Road clash victor resumes advancing along road!
        if (u.legFrom && u.legTo) {
          u.state = 'marching';
        } else {
          u.state = 'idle';
          u.nodeId = battle.nodeId;
          const n = this.nodeById.get(battle.nodeId);
          if (n) {
            u.lon = n.lon;
            u.lat = n.lat;
          }
        }
      } else {
        u.state = 'idle';
        u.nodeId = battle.nodeId;
        const n = this.nodeById.get(battle.nodeId);
        if (n) {
          u.lon = n.lon;
          u.lat = n.lat;
        }
        u.legFrom = null;
        u.legTo = null;
        u.route = [];
        u.targetNodeId = null;
        u.aiCooldownHours = 1.6 + this.rand() * 1.4;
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

      if (battle.isRoadClash && u.legFrom && u.legTo) {
        // Retreat straight back to legFrom
        const backTown = u.legFrom;
        const revEdge = this.getRoadEdge(u.legTo, backTown);
        if (revEdge) {
          u.legFrom = u.legTo;
          u.legTo = backTown;
          u.legPoints = revEdge.points;
          u.legProgress = clamp(1 - u.legProgress, 0, 1);
          u.legDurationHours = clamp(revEdge.distanceKm / (u.speedKmh * 1.15), 1.0, 3.2);
          const extra = safeTown && safeTown !== backTown
            ? this.findShortestRoute(backTown, safeTown)
            : [];
          u.route = [backTown, ...extra];
          u.targetNodeId = safeTown ?? backTown;
          u.state = 'retreating';
          continue;
        }
      }

      u.state = 'idle';
      u.nodeId = battle.nodeId;
      u.legFrom = null;
      u.legTo = null;
      u.route = [];
      u.targetNodeId = null;
      if (safeTown && safeTown !== battle.nodeId) {
        this.dispatchArmyTo(u, safeTown, 'retreating');
      } else {
        u.aiCooldownHours = 3.0;
      }
    }

    const prefix = playerDirected ? '🎖️ 统帅亲临督战！' : '';
    if (winner === 'france') {
      this.pushTelegraph(
        battle.nodeId,
        capturedTown ? 'capture_fr' : 'battle',
        capturedTown
          ? `${prefix}捷报！法军在${townName}击溃联军，三色鹰旗已升起在${townName}上空！`
          : `${prefix}${townName}战局告捷！我军击退来犯联军，稳守防线！`,
      );
    } else {
      this.pushTelegraph(
        battle.nodeId,
        capturedTown ? 'capture_co' : 'alert',
        capturedTown
          ? `${prefix}失守警报！联军攻陷${townName}，我军残部正沿官道后撤重整！`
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
    battle.frGarrison = Math.max(0, battle.frGarrison * (1 - frRatio));
    battle.coGarrison = Math.max(0, battle.coGarrison * (1 - coRatio));
    this.recomputeBattleMen(battle);

    this.finishBattle(battle, playerWon ? 'france' : 'coalition', true);
    return true;
  }

  /** 若玩家直接通过据点卷宗而非实时交战气泡出战并获胜，同步更新据点归属 */
  applyStandaloneBattleResult(nodeId: string, won: boolean): void {
    if (!this.nodeById.has(nodeId)) return;
    if (won && this.owners[nodeId] !== 'france') {
      this.owners[nodeId] = 'france';
      this.callbacks.onTownOwnerChange?.(nodeId, 'france');
      this.pushTelegraph(
        nodeId,
        'capture_fr',
        `🎖️ 统帅亲征告捷！法军正式攻占${this.getNodeName(nodeId)}！`,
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
    const coCommanderName = coLead?.commander ?? chapter.commanders[base.enemyCommander]?.name ?? base.enemyLabel;

    return {
      ...base,
      dateLabel: `6 月 ${clock.day} 日 · ${clock.timeLabel}`,
      enemyLabel: coUnits.length ? coUnits.map(a => a.shortName).join(' + ') : base.enemyLabel,
      playerCommander: frLead?.commanderId ?? base.playerCommander,
      enemyCommander: coLead?.commanderId ?? base.enemyCommander,
      brief: `【前线实时战报 · ${clock.clockText}】${frLabel} 正与 ${coLabel} 在${base.name}爆发激战（当前战局指数 ${Math.round(battle.progress)}%）。你已火速接管前线野战指挥权，率部夺取决定性胜利，结果将立即回写欧陆大战略沙盘！`,
      scenario: {
        ...base.scenario,
        scale,
        seed: (base.scenario.seed + Math.floor(this.elapsedHours * 37) + battle.frArmies.length * 131) >>> 0,
        sideShare: [+clampedFr.toFixed(3), +(1 - clampedFr).toFixed(3)],
      },
      liveBattleId: battle.id,
      liveCommanderNames: [frCommanderName, coCommanderName],
    };
  }

  private evaluateArmyAI(army: ArmyUnit): void {
    army.aiCooldownHours = 1.6 + this.rand() * 1.4;

    const myFaction = army.faction;
    const enemyFaction: TheaterFaction = myFaction === 'france' ? 'coalition' : 'france';
    const activeBattles = this.getActiveBattles();

    // If heavily depleted and in safe friendly town, rest briefly unless an adjacent battle/home needs help
    const urgentlyThreatened =
      myFaction === 'france' &&
      activeBattles.some(
        b =>
          (b.nodeId === 'charleroi' || b.nodeId === 'gilly') &&
          this.owners[b.nodeId] === 'france',
      );
    if (army.men < army.maxMen * 0.42 && this.owners[army.nodeId] === myFaction && !urgentlyThreatened) {
      return;
    }

    // Priority 1: Reinforce an active battle involving friendly forces (within 2 hops)
    let bestBattleTarget: { nodeId: string; score: number } | null = null;
    for (const b of activeBattles) {
      const route = this.findShortestRoute(army.nodeId, b.nodeId);
      if (route.length === 0 || route.length > 2) continue;
      const mySideInvolved =
        (myFaction === 'france' && (b.frArmies.length > 0 || this.owners[b.nodeId] === 'france')) ||
        (myFaction === 'coalition' && (b.coArmies.length > 0 || this.owners[b.nodeId] === 'coalition'));
      if (!mySideInvolved) continue;
      const myProg = myFaction === 'france' ? b.progress : 100 - b.progress;
      let score = 95 - route.length * 18 + (65 - myProg) * 0.65;
      if (myFaction === 'france' && (b.nodeId === 'charleroi' || b.nodeId === 'gilly')) {
        score += 32;
      }
      if (!bestBattleTarget || score > bestBattleTarget.score) {
        bestBattleTarget = { nodeId: b.nodeId, score };
      }
    }
    if (bestBattleTarget && bestBattleTarget.score >= 70) {
      this.dispatchArmyTo(army, bestBattleTarget.nodeId, 'marching');
      return;
    }

    // Priority 2: Counter-attack enemy marching directly toward one of our towns
    for (const enemy of this.armies) {
      if (enemy.faction !== enemyFaction || enemy.state !== 'marching' || !enemy.legTo) continue;
      if (this.owners[enemy.legTo] !== myFaction) continue;
      const route = this.findShortestRoute(army.nodeId, enemy.legTo);
      if (route.length > 0 && route.length <= 2) {
        // Right wing strongly guards charleroi/gilly; everyone defends threatened hubs
        if (army.role === 'east_wing' || route.length === 1 || enemy.legTo === 'charleroi') {
          this.dispatchArmyTo(army, enemy.legTo, 'marching');
          return;
        }
      }
    }

    // Priority 3: Score all enemy-held towns (prefer adjacent frontline targets + historical axis!)
    const rolePreferred: Record<ArmyRole, string[]> = {
      player: [],
      west_wing: ['quatre-bras', 'hougoumont', 'mont-saint-jean', 'bruxelles'],
      east_wing: ['ligny', 'namur', 'gilly', 'charleroi', 'mont-saint-jean'],
      wellington: ['hougoumont', 'quatre-bras', 'charleroi', 'gilly', 'ligny'],
      blucher: ['ligny', 'gilly', 'charleroi', 'quatre-bras'],
      vanguard: ['charleroi', 'gilly', 'ligny', 'quatre-bras'],
    };
    const prefs = rolePreferred[army.role];

    let bestNode: string | null = null;
    let bestScore = -Infinity;

    for (const node of this.chapter.nodes) {
      if (this.owners[node.id] === myFaction) continue;
      const route = this.findShortestRoute(army.nodeId, node.id);
      if (!route.length) continue;

      let score = 60 - route.length * 16;
      const prefIdx = prefs.indexOf(node.id);
      if (prefIdx >= 0) score += 26 - prefIdx * 5;

      // Prefer less-crowded enemy targets or weakly defended hubs
      const enemyMenThere = this.armies
        .filter(a => a.faction === enemyFaction && a.nodeId === node.id && a.state !== 'retreating')
        .reduce((s, a) => s + a.men, 0);
      if (enemyMenThere === 0) score += 12;
      else if (enemyMenThere > army.men * 1.45) score -= 18;

      // Avoid stacking two friendly AI armies on the exact same distant march unless battling
      const friendlyAlreadyHeading = this.armies.some(
        a => a.id !== army.id && a.faction === myFaction && !a.isPlayer && a.targetNodeId === node.id,
      );
      if (friendlyAlreadyHeading && enemyMenThere < 1500) score -= 16;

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
    let next: TheaterOutcome = 'ongoing';
    if (
      frTowns === total ||
      (this.owners['bruxelles'] === 'france' &&
        this.owners['mont-saint-jean'] === 'france' &&
        frTowns >= 6)
    ) {
      next = 'france_victory';
    } else if (frTowns === 0) {
      next = 'coalition_victory';
    }

    if (next !== this.outcome) {
      this.outcome = next;
      this.speed = 0;
      if (next === 'france_victory') {
        this.pushTelegraph(
          'bruxelles',
          'victory',
          '🏆 欧陆大胜！法兰西雄鹰旗帜已插遍比利时战区，反法同盟野战军全面溃败！',
        );
      } else if (next === 'coalition_victory') {
        this.pushTelegraph(
          'charleroi',
          'alert',
          '☠️ 战线崩盘！法军在比利时的全部桥头堡均已失守，巴黎防线危在旦夕！',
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
    return {
      elapsedHours: Number(this.elapsedHours.toFixed(2)),
      dateLabel: clock.dateLabel,
      timeLabel: clock.timeLabel,
      clockText: clock.clockText,
      speed: this.speed,
      outcome: this.outcome,
      owners: { ...this.owners },
      ...counts,
      armies: this.armies.map(a => ({
        id: a.id,
        name: a.name,
        shortName: a.shortName,
        commander: a.commander,
        faction: a.faction,
        subFaction: a.subFaction,
        isPlayer: a.isPlayer,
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
