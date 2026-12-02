import { freshScenario, type Scenario } from '../../sim/scenario';
import type { MapPresetId } from '../../sim/maps';

export const CAMPAIGN_STORAGE_KEY = '1815-campaign-v1';

export type CampaignNodeKind = 'battle' | 'siege' | 'city' | 'crossing' | 'capital';
export type NodeStatus = 'locked' | 'available' | 'conquered' | 'failed';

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
  progress: CampaignProgress;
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
  return { chapterId, conquered: [], failed: [] };
}

export function loadProgress(chapterId = 'ch1_belgium_1815', urlParams?: CampaignUrlParams): CampaignProgress {
  if (urlParams?.progress) {
    return {
      chapterId,
      conquered: [...new Set(urlParams.progress)],
      failed: [],
    };
  }
  try {
    const raw = localStorage.getItem(CAMPAIGN_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CampaignProgress>;
      if (Array.isArray(parsed.conquered)) {
        return {
          chapterId: parsed.chapterId || chapterId,
          conquered: [...new Set(parsed.conquered.filter(x => typeof x === 'string'))],
          failed: Array.isArray(parsed.failed)
            ? [...new Set(parsed.failed.filter(x => typeof x === 'string'))]
            : [],
          lastPlayedNode: typeof parsed.lastPlayedNode === 'string' ? parsed.lastPlayedNode : undefined,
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

export function recordCampaignBattle(
  nodeId: string,
  won: boolean,
  chapter: ChapterData,
  current: CampaignProgress,
): CampaignVictoryDelta {
  const beforeConquered = new Set(current.conquered);
  const beforeUnlocked = new Set(
    chapter.nodes.filter(n => isNodeUnlocked(n, beforeConquered)).map(n => n.id),
  );

  const nextConquered = new Set(current.conquered);
  const nextFailed = new Set(current.failed);
  let newlyConquered = false;

  if (won) {
    if (!nextConquered.has(nodeId)) {
      nextConquered.add(nodeId);
      newlyConquered = true;
    }
    nextFailed.delete(nodeId);
  } else if (!nextConquered.has(nodeId)) {
    nextFailed.add(nodeId);
  }

  const next: CampaignProgress = {
    chapterId: chapter.id,
    conquered: [...nextConquered],
    failed: [...nextFailed],
    lastPlayedNode: nodeId,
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
    progress: next,
  };
}

export function nodeToScenario(node: CampaignNode): Scenario {
  const base = freshScenario('command');
  const side = node.scenario.playerSide === 1 ? 1 : 0;
  return {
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
  };
}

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
