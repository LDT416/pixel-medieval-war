import { freshScenario, type Scenario } from '../../sim/scenario';
import type { MapPresetId } from '../../sim/maps';

export const CAMPAIGN_STORAGE_KEY = '1815-campaign-v1';

export type CampaignNodeKind = 'battle' | 'siege' | 'city' | 'crossing' | 'capital';
export type NodeStatus = 'locked' | 'available' | 'conquered' | 'failed';
/** 战役节点评定勋章：3=帝国金鹰、2=荣誉军团银星、1=铁十字 */
export type CampaignMedalRank = 1 | 2 | 3;

export interface CampaignVeteranBonus {
  id: string;
  name: string;
  titleFr: string;
  desc: string;
  effectSummary: string;
  requirement: string;
  unlocked: boolean;
  moraleBonus?: number;
  reloadSpeedMul?: number;
  meleePowerMul?: number;
  artilleryAccuracyBonus?: number;
}

export interface CampaignVeteranSummary {
  active: CampaignVeteranBonus[];
  moraleBonus: number;
  reloadSpeedMul: number;
  meleePowerMul: number;
  artilleryAccuracyBonus: number;
}

export interface CampaignCommander {
  id?: string;
  name: string;
  title: string;
  portrait: string;
}

export interface CampaignScenarioConfig {
  map: MapPresetId;
  scale: number;
  weather: 'clear' | 'rain' | 'fog' | 'random';
  time: 'morning' | 'noon' | 'evening';
  historicalEntry: boolean;
  playerSide: 0 | 1;
  seed: number;
  sideShare?: [number, number];
}

export interface CampaignNode {
  id: string;
  name: string;
  nameFr: string;
  kind: CampaignNodeKind;
  date: string;
  dateLabel: string;
  lon: number;
  lat: number;
  labelOffset?: [number, number];
  prereq: string[];
  prereqMode?: 'all' | 'any';
  region: string;
  enemyLabel: string;
  token: string;
  vignette: string;
  enemyCommander: string;
  playerCommander: string;
  brief: string;
  scenario: CampaignScenarioConfig;
  /** 实时大战略战区关联的交战 ID（可选，不影响常规战役存档） */
  liveBattleId?: string;
  /** 实时大战略动态参战双方统帅名称 [法方统帅, 联军统帅]（可选） */
  liveCommanderNames?: [string, string];
  /** 欧洲大战略城市扩展字段（可选，向后兼容） */
  initialOwner?: 'france' | 'coalition';
  initialSubFaction?: 'france' | 'britain' | 'prussia' | 'austria';
  taxPerDay?: number;
  manpowerPerDay?: number;
  baseGarrison?: number;
  cityTier?: 'capital' | 'metropolis' | 'fortress' | 'town';
}

export interface CampaignRoad {
  from: string;
  to: string;
  points: [number, number][];
}

export interface ChapterData {
  id: string;
  chapterNumber: number;
  title: string;
  titleFr: string;
  subtitle: string;
  coordinateSource: string;
  defaultFocus: { lon: number; lat: number; zoom: number };
  playerCommander: CampaignCommander;
  playerReserveCommander: CampaignCommander;
  commanders: Record<string, CampaignCommander>;
  roads: CampaignRoad[];
  regions: Record<string, { name: string; polygon: [number, number][] }>;
  futureChapters: { name: string; nameFr: string; lon: number; lat: number }[];
  seaLabels: { name: string; nameFr: string; lon: number; lat: number }[];
  riverLabels: { name: string; nameFr: string; lon: number; lat: number }[];
  nodes: CampaignNode[];
}

export interface ProjectionSpec {
  projection: 'geoBonne';
  parallel: number;
  rotate: [number, number];
  scale: number;
  translate: [number, number];
  width: number;
  height: number;
  framePad: number;
  bounds: { lonMin: number; lonMax: number; latMin: number; latMax: number };
  ch1Detail: {
    width: number;
    height: number;
    rect: { x: number; y: number; width: number; height: number };
    zoom: number;
    bounds: { lonMin: number; lonMax: number; latMin: number; latMax: number };
  };
}

export interface BordersGeoJSON {
  type: 'FeatureCollection';
  features: {
    type: 'Feature';
    properties: {
      id: string;
      name: string;
      nameFr: string;
      faction: 'france' | 'coalition' | 'neutral';
      chapter?: string;
      labelLon: number;
      labelLat: number;
    };
    geometry: {
      type: 'Polygon' | 'MultiPolygon';
      coordinates: number[][][] | number[][][][];
    };
  }[];
}

export interface CampaignProgress {
  chapterId: string;
  conquered: string[];
  failed: string[];
  lastPlayedNode?: string;
  /** 各据点最高获颁勋章（3=帝国金鹰、2=荣誉军团银星、1=铁十字），向后兼容旧存档 */
  medals?: Record<string, CampaignMedalRank>;
}

export interface CampaignUrlParams {
  viewCampaign: boolean;
  focus: string | null;
  hover: string | null;
  brief: string | null;
  progress: string[] | null;
  skipIntro: boolean;
}

export interface CampaignVictoryDelta {
  nodeId: string;
  won: boolean;
  newlyConquered: boolean;
  newlyUnlockedNodes: string[];
  newlyOpenedRoads: CampaignRoad[];
  medal?: CampaignMedalRank;
  progress: CampaignProgress;
}

const DEFAULT_COMMANDERS: Record<string, CampaignCommander> = {
  commander_fr_01: {
    id: 'commander_fr_01',
    name: '克洛蒂尔德 · 德 · 瓦卢瓦',
    title: '北方军团前锋指挥官',
    portrait: 'campaign/art/portraits/commander_fr_01.webp',
  },
  commander_fr_02: {
    id: 'commander_fr_02',
    name: '埃莱娜 · 德 · 圣西尔',
    title: '帝国老近卫掷弹元帅',
    portrait: 'campaign/art/portraits/commander_fr_02.webp',
  },
  officer_gb_01: {
    name: '格蕾丝 · 韦尔斯利',
    title: '反法同盟前线指挥官',
    portrait: 'campaign/art/portraits/commander_gb_01.webp',
  },
  officer_gb_02: {
    name: '维多利亚 · 霍华德',
    title: '大不列颠皇家近卫司令',
    portrait: 'campaign/art/portraits/commander_gb_02.webp',
  },
};

let activeChapterCache: ChapterData | null = null;

export function registerActiveChapter(chapter: ChapterData): void {
  activeChapterCache = chapter;
}

function sanitizeMedals(raw: unknown): Record<string, CampaignMedalRank> {
  const out: Record<string, CampaignMedalRank> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === 1 || v === 2 || v === 3) out[k] = v;
  }
  return out;
}

export function parseCampaignUrlParams(search = location.search): CampaignUrlParams {
  const sp = new URLSearchParams(search);
  const progressRaw = sp.get('progress');
  const progress = progressRaw !== null
    ? progressRaw.split(',').map(s => s.trim()).filter(Boolean)
    : null;
  return {
    viewCampaign: sp.get('view') === 'campaign',
    focus: sp.get('focus'),
    hover: sp.get('hover'),
    brief: sp.get('brief'),
    progress,
    skipIntro: sp.get('skipIntro') === '1' || sp.get('skipIntro') === 'true',
  };
}

export function defaultProgress(chapterId = 'ch1_belgium_1815'): CampaignProgress {
  return { chapterId, conquered: [], failed: [], medals: {} };
}

export function loadProgress(chapterId = 'ch1_belgium_1815', urlParams?: CampaignUrlParams): CampaignProgress {
  if (urlParams?.progress) {
    const conquered = [...new Set(urlParams.progress)];
    const medals: Record<string, CampaignMedalRank> = {};
    for (const id of conquered) medals[id] = 3;
    return {
      chapterId,
      conquered,
      failed: [],
      medals,
    };
  }
  try {
    const raw = localStorage.getItem(CAMPAIGN_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CampaignProgress>;
      if (Array.isArray(parsed.conquered)) {
        const conquered = [...new Set(parsed.conquered.filter(x => typeof x === 'string'))];
        const medals = sanitizeMedals(parsed.medals);
        return {
          chapterId: parsed.chapterId || chapterId,
          conquered,
          failed: Array.isArray(parsed.failed)
            ? [...new Set(parsed.failed.filter(x => typeof x === 'string'))]
            : [],
          lastPlayedNode: typeof parsed.lastPlayedNode === 'string' ? parsed.lastPlayedNode : undefined,
          medals,
        };
      }
    }
  } catch {
    /* ignore malformed storage */
  }
  return defaultProgress(chapterId);
}

export function saveProgress(progress: CampaignProgress): void {
  try {
    localStorage.setItem(CAMPAIGN_STORAGE_KEY, JSON.stringify(progress));
  } catch {
    /* ignore quota errors */
  }
}

export function resetProgress(chapterId = 'ch1_belgium_1815'): CampaignProgress {
  const fresh = defaultProgress(chapterId);
  try {
    localStorage.removeItem(CAMPAIGN_STORAGE_KEY);
  } catch {
    /* ignore */
  }
  return fresh;
}

export function isNodeUnlocked(node: CampaignNode, conqueredSet: ReadonlySet<string>): boolean {
  if (!node.prereq.length) return true;
  if (node.prereqMode === 'any') {
    return node.prereq.some(id => conqueredSet.has(id));
  }
  return node.prereq.every(id => conqueredSet.has(id));
}

export function getNodeStatus(node: CampaignNode, progress: CampaignProgress): NodeStatus {
  const conqueredSet = new Set(progress.conquered);
  if (conqueredSet.has(node.id)) return 'conquered';
  if (!isNodeUnlocked(node, conqueredSet)) return 'locked';
  if (progress.failed.includes(node.id)) return 'failed';
  return 'available';
}

export function getNodeMedal(progress: CampaignProgress, nodeId: string): CampaignMedalRank | 0 {
  const rank = progress.medals?.[nodeId];
  if (rank === 1 || rank === 2 || rank === 3) return rank;
  // 兼容旧存档：已克复但未记录星级的节点默认视为已颁 1 级铁十字勋章
  return progress.conquered.includes(nodeId) ? 1 : 0;
}

export function getCampaignMedalStats(progress: CampaignProgress): {
  totalStars: number;
  goldEagles: number;
  awardedNodes: number;
} {
  let totalStars = 0;
  let goldEagles = 0;
  let awardedNodes = 0;
  for (const id of progress.conquered) {
    const rank = getNodeMedal(progress, id);
    if (rank > 0) {
      awardedNodes += 1;
      totalStars += rank;
      if (rank === 3) goldEagles += 1;
    }
  }
  return { totalStars, goldEagles, awardedNodes };
}

export function getCampaignVeteranBonuses(progress: CampaignProgress): CampaignVeteranBonus[] {
  const conqueredCount = progress.conquered.length;
  const { goldEagles } = getCampaignMedalStats(progress);
  return [
    {
      id: 'sambre_veterans',
      name: '桑布尔老兵',
      titleFr: 'Vétérans de la Sambre',
      desc: '经桑布尔渡河血火历练，全军行伍更为坚韧。',
      effectSummary: '全军士气 +6',
      requirement: '攻克 1 处要地',
      unlocked: conqueredCount >= 1,
      moraleBonus: 6,
    },
    {
      id: 'old_guard_drill',
      name: '老近卫操典',
      titleFr: 'Règlement de la Vieille Garde',
      desc: '各营推行老近卫军齐射装填操典，火力衔接更密。',
      effectSummary: '装弹速度 +8%',
      requirement: '攻克 3 处要地',
      unlocked: conqueredCount >= 3,
      reloadSpeedMul: 1.08,
    },
    {
      id: 'austerlitz_bayonet',
      name: '奥斯特里茨刺刀',
      titleFr: 'Baïonnettes d’Austerlitz',
      desc: '白刃冲锋锐气重燃，近战突击更具决胜威力。',
      effectSummary: '近战威力 +10%',
      requirement: '攻克 5 处要地',
      unlocked: conqueredCount >= 5,
      meleePowerMul: 1.1,
    },
    {
      id: 'imperial_eagle_corps',
      name: '帝国金鹰军团',
      titleFr: 'Corps de l’Aigle Impérial',
      desc: '屡获帝国金鹰嘉奖，炮兵校射与军心皆臻化境。',
      effectSummary: '士气 +4 · 炮兵精度 +8%',
      requirement: '获颁 3 枚帝国金鹰',
      unlocked: goldEagles >= 3,
      moraleBonus: 4,
      artilleryAccuracyBonus: 0.08,
    },
  ];
}

export function summarizeVeteranBonuses(progress: CampaignProgress): CampaignVeteranSummary {
  const active = getCampaignVeteranBonuses(progress).filter(b => b.unlocked);
  let moraleBonus = 0;
  let reloadSpeedMul = 1;
  let meleePowerMul = 1;
  let artilleryAccuracyBonus = 0;
  for (const bonus of active) {
    if (bonus.moraleBonus) moraleBonus += bonus.moraleBonus;
    if (bonus.reloadSpeedMul) reloadSpeedMul *= bonus.reloadSpeedMul;
    if (bonus.meleePowerMul) meleePowerMul *= bonus.meleePowerMul;
    if (bonus.artilleryAccuracyBonus) artilleryAccuracyBonus += bonus.artilleryAccuracyBonus;
  }
  return {
    active,
    moraleBonus,
    reloadSpeedMul: Number(reloadSpeedMul.toFixed(4)),
    meleePowerMul: Number(meleePowerMul.toFixed(4)),
    artilleryAccuracyBonus: Number(artilleryAccuracyBonus.toFixed(4)),
  };
}

export function resolveNodeCommanders(
  node: CampaignNode,
  chapter?: ChapterData,
): [CampaignCommander, CampaignCommander] {
  const src = chapter ?? activeChapterCache;
  const playerCmd =
    node.playerCommander === 'commander_fr_02'
      ? (src?.playerReserveCommander ?? DEFAULT_COMMANDERS.commander_fr_02)
      : (src?.playerCommander ?? DEFAULT_COMMANDERS.commander_fr_01);
  const enemyCmd = src?.commanders[node.enemyCommander] ?? DEFAULT_COMMANDERS[node.enemyCommander] ?? {
    name: node.enemyLabel,
    title: '反法同盟前线指挥官',
    portrait: 'campaign/art/portraits/commander_gb_01.webp',
  };
  return [playerCmd, enemyCmd];
}

export function recordCampaignBattle(
  nodeId: string,
  won: boolean,
  chapter: ChapterData,
  current: CampaignProgress,
  medalRank?: CampaignMedalRank,
): CampaignVictoryDelta {
  registerActiveChapter(chapter);
  const beforeConquered = new Set(current.conquered);
  const beforeUnlocked = new Set(
    chapter.nodes.filter(n => isNodeUnlocked(n, beforeConquered)).map(n => n.id),
  );

  const nextConquered = new Set(current.conquered);
  const nextFailed = new Set(current.failed);
  const nextMedals: Record<string, CampaignMedalRank> = { ...sanitizeMedals(current.medals) };
  let newlyConquered = false;
  let awardedMedal: CampaignMedalRank | undefined;

  if (won) {
    const previouslyFailed = nextFailed.has(nodeId);
    if (!nextConquered.has(nodeId)) {
      nextConquered.add(nodeId);
      newlyConquered = true;
    }
    nextFailed.delete(nodeId);
    const earned: CampaignMedalRank = medalRank ?? (previouslyFailed ? 2 : 3);
    const prevRank = nextMedals[nodeId] ?? 0;
    const bestRank = Math.max(prevRank, earned) as CampaignMedalRank;
    nextMedals[nodeId] = bestRank;
    awardedMedal = bestRank;
  } else if (!nextConquered.has(nodeId)) {
    nextFailed.add(nodeId);
  }

  const next: CampaignProgress = {
    chapterId: chapter.id,
    conquered: [...nextConquered],
    failed: [...nextFailed],
    lastPlayedNode: nodeId,
    medals: nextMedals,
  };
  saveProgress(next);

  const newlyUnlockedNodes = chapter.nodes
    .filter(n => !beforeUnlocked.has(n.id) && isNodeUnlocked(n, nextConquered))
    .map(n => n.id);

  const newlyOpenedRoads = won
    ? chapter.roads.filter(r => r.from === nodeId && (newlyUnlockedNodes.includes(r.to) || isNodeUnlocked(chapter.nodes.find(n => n.id === r.to)!, nextConquered)))
    : [];

  return {
    nodeId,
    won,
    newlyConquered,
    newlyUnlockedNodes,
    newlyOpenedRoads,
    medal: awardedMedal,
    progress: next,
  };
}

export type CampaignScenario = Scenario & {
  commanderNames?: [string, string];
  veteranBonuses?: CampaignVeteranSummary;
};

export function nodeToScenario(
  node: CampaignNode,
  chapter?: ChapterData,
  progress?: CampaignProgress,
): CampaignScenario {
  const base = freshScenario('command');
  const side = node.scenario.playerSide === 1 ? 1 : 0;
  const effectiveProgress = progress ?? loadProgress(chapter?.id ?? activeChapterCache?.id ?? 'ch1_belgium_1815');
  const [playerCmd, enemyCmd] = resolveNodeCommanders(node, chapter);
  const scenario: CampaignScenario = {
    ...base,
    mode: 'command',
    controls: side === 1 ? ['ai', 'player'] : ['player', 'ai'],
    map: node.scenario.map,
    scale: node.scenario.scale,
    weather: node.scenario.weather,
    time: node.scenario.time,
    historicalEntry: node.scenario.historicalEntry,
    light: 'auto',
    free: false,
    placements: [],
    orders: [],
    sideShare: node.scenario.sideShare,
    commanderNames: node.liveCommanderNames
      ? (side === 1 ? [node.liveCommanderNames[1], node.liveCommanderNames[0]] : [node.liveCommanderNames[0], node.liveCommanderNames[1]])
      : (side === 1 ? [enemyCmd.name, playerCmd.name] : [playerCmd.name, enemyCmd.name]),
    veteranBonuses: summarizeVeteranBonuses(effectiveProgress),
  };
  return scenario;
}

export const MEDAL_LABEL: Record<CampaignMedalRank, string> = {
  3: '帝国金鹰',
  2: '荣誉军团银星',
  1: '铁十字',
};

export const KIND_LABEL: Record<CampaignNodeKind, string> = {
  battle: '野战会战',
  siege: '要塞攻城',
  city: '占领城市',
  crossing: '渡口争夺',
  capital: '首都决战',
};

export const WEATHER_LABEL: Record<CampaignScenarioConfig['weather'], string> = {
  clear: '晴朗',
  rain: '雨战',
  fog: '晨雾',
  random: '多变',
};

export const TIME_LABEL: Record<CampaignScenarioConfig['time'], string> = {
  morning: '清晨斜阳',
  noon: '正午炽日',
  evening: '暮色黄昏',
};
