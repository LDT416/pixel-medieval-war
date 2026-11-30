/**
 * Cross-Engine Data Exporter (Godot 4 Bridge).
 *
 * Pure TypeScript inside src/sim/ — strictly ZERO browser-global / RNG / wall-clock references.
 * Produces a versioned, self-contained JSON pack containing:
 * - Full 1815 factions, units, weapons, formations, weather, atmosphere, and scenario presets
 * - Future extension schemas & templates (Blackpowder vs Cthulhu, Siege Warfare, Naval Warfare)
 * - A verified deterministic seed + commandLog + checkpoints replay benchmark
 */

import { TICKS, TRAITS, WEATHER, scales, type Scale } from './arenaTypes';
import { MOTIONS, POSE_FALLBACK, POSE_META, type Motion, type PoseSpec } from './poses';
import type { CommandRecord } from './commands';
import { loadCatalog, validateCatalog } from './data/catalogLoader';
import { CAMPAIGN_SIZE } from './maps';
import { PACE, RANGE } from './scale';
import { freshScenario, type Scenario } from './scenario';
import {
  DAMAGE_CHANNELS,
  DEFAULT_WIND,
  SCALE_TIERS,
  STRUCTURE_KINDS,
  SUPPORTED_THEATRES,
  type AtmospherePresetSpec,
  type CatalogFormationSpec,
  type CatalogScenarioPreset,
  type CatalogUnitSpec,
  type CatalogWeaponSpec,
  type CatalogWeatherSpec,
  type DamageChannel,
  type EnvironmentWind,
  type ExperimentalWindowsCatalog,
  type FactionSpec,
  type ScaleTier,
  type StructureKind,
  type TheatreMode,
} from './schema/worldWindows';
import { SimWorld } from './world';

export const ENGINE_PACK_SCHEMA_VERSION = '1.0.0' as const;

export interface ReplayCheckpoint {
  tick: number;
  stateHash: string;
  alive: [number, number];
  dead: [number, number];
  armyMorale: [number, number];
}

export interface ReplayBenchmark {
  id: string;
  description: string;
  seed: number;
  scale: Scale;
  ticksPerSecond: number;
  totalTicks: number;
  scenario: Scenario;
  commandLog: CommandRecord[];
  checkpoints: ReplayCheckpoint[];
  finalStateHash: string;
  replayVerified: boolean;
}

export interface EngineCoordinateConvention {
  simAxes: '2d_top_down_pixels_x_right_y_down';
  godotAxes: '3d_right_handed_x_right_y_up_z_forward';
  pixelsPerMeter: number;
  facingZeroAxis: '+X (East)';
  mapCampaignPixels: { width: number; height: number };
}

export interface EnginePack {
  schemaVersion: typeof ENGINE_PACK_SCHEMA_VERSION;
  engineTarget: 'godot-4';
  project: {
    id: string;
    title: string;
    ticksPerSecond: number;
    exportedAt: string;
  };
  coordinateConvention: EngineCoordinateConvention;
  simulationConstants: {
    ticksPerSecond: number;
    scales: readonly number[];
    pace: typeof PACE;
    range: typeof RANGE;
    campaignSize: typeof CAMPAIGN_SIZE;
    traits: typeof TRAITS;
    weatherLabels: typeof WEATHER;
  };
  worldWindows: {
    defaultTheatre: TheatreMode;
    defaultWind: EnvironmentWind;
    supportedTheatres: readonly TheatreMode[];
    damageChannels: readonly DamageChannel[];
    scaleTiers: readonly ScaleTier[];
    structureKinds: readonly StructureKind[];
  };
  factions: FactionSpec[];
  units: CatalogUnitSpec[];
  weapons: CatalogWeaponSpec[];
  formations: CatalogFormationSpec[];
  weathers: CatalogWeatherSpec[];
  atmospherePresets: AtmospherePresetSpec[];
  scenarios: CatalogScenarioPreset[];
  animationSpec: {
    version: '1.0.0';
    directions: readonly ['right', 'left', 'front_diag', 'back_diag'];
    motions: Record<Motion, PoseSpec>;
    fallback: Record<Motion, Motion>;
  };
  experimentalWindows: ExperimentalWindowsCatalog;
  replayBenchmark: ReplayBenchmark;
}

export interface EnginePackValidationResult {
  ok: boolean;
  errors: string[];
  summary: {
    schemaVersion: string;
    factions: number;
    units: number;
    weapons: number;
    formations: number;
    scenarios: number;
    experimentalUnits: number;
    experimentalStructures: number;
    replayCommands: number;
    replayCheckpoints: number;
    replayVerified: boolean;
  };
}

export interface BuildReplayBenchmarkOptions {
  seed?: number;
  scale?: Scale;
  postDeployTicks?: number;
  checkpointInterval?: number;
}

/**
 * Run a deterministic mini-battle with scripted player orders, verify full JSON round-trip
 * replay parity tick-by-tick, and return the golden benchmark payload for cross-engine alignment.
 */
export function buildDeterministicReplayBenchmark(
  options: BuildReplayBenchmarkOptions = {},
): ReplayBenchmark {
  const seed = options.seed ?? 18150618;
  const scale: Scale = options.scale ?? 1200;
  const postDeployTicks = options.postDeployTicks ?? 240;
  const checkpointInterval = options.checkpointInterval ?? 60;

  const scenario = freshScenario('sandbox');
  scenario.controls = ['player', 'ai'];
  scenario.map = 'plain';
  scenario.weather = 'clear';
  scenario.light = 'golden';
  scenario.placements = [
    { faction: 0, kind: 'line_infantry', variant: null, x: 0.43, y: 0.45, facing: 0, width: 220 },
    { faction: 0, kind: 'cuirassier', variant: null, x: 0.41, y: 0.36, facing: 0 },
    { faction: 0, kind: 'field_cannon', variant: null, x: 0.39, y: 0.54, facing: 0 },
    { faction: 1, kind: 'line_infantry', variant: null, x: 0.57, y: 0.45, facing: Math.PI, width: 220 },
    { faction: 1, kind: 'cuirassier', variant: 'hussar', x: 0.59, y: 0.36, facing: Math.PI },
    { faction: 1, kind: 'field_cannon', variant: 'howitzer', x: 0.61, y: 0.54, facing: Math.PI },
  ];

  const world = new SimWorld(scale, seed);
  world.reset(scale, seed, scenario);

  const frenchCompanies = world.companies.filter(c => c.faction === 0);
  const infantry = frenchCompanies.find(c => c.kind === 'line_infantry');
  const cavalry = frenchCompanies.find(c => c.kind === 'cuirassier');
  const artillery = frenchCompanies.find(c => c.kind === 'field_cannon');

  const t0 = world.deployEnd + 1;
  if (infantry) {
    world.issue({
      tick: t0,
      faction: 0,
      source: 'player',
      unitKind: 'company',
      units: [infantry.id],
      kind: 'move',
      x: Math.round(world.layout.width * 0.47),
      y: Math.round(world.layout.height * 0.45),
      facing: 0,
      width: 240,
    });
    world.issue({
      tick: t0 + 45,
      faction: 0,
      source: 'player',
      unitKind: 'company',
      units: [infantry.id],
      kind: 'fireMode',
      fireMode: 'free',
    });
  }
  if (cavalry) {
    world.issue({
      tick: t0 + 10,
      faction: 0,
      source: 'player',
      unitKind: 'company',
      units: [cavalry.id],
      kind: 'formation',
      formation: 'diamond',
    });
    world.issue({
      tick: t0 + 30,
      faction: 0,
      source: 'player',
      unitKind: 'company',
      units: [cavalry.id],
      kind: 'move',
      x: Math.round(world.layout.width * 0.50),
      y: Math.round(world.layout.height * 0.34),
      facing: 0.15,
      run: true,
    });
  }
  if (artillery) {
    world.issue({
      tick: t0 + 20,
      faction: 0,
      source: 'player',
      unitKind: 'company',
      units: [artillery.id],
      kind: 'face',
      facing: -0.05,
    });
    world.issue({
      tick: t0 + 120,
      faction: 0,
      source: 'player',
      unitKind: 'company',
      units: [artillery.id],
      kind: 'halt',
    });
  }

  const totalTicks = world.deployEnd + postDeployTicks;
  const checkpoints: ReplayCheckpoint[] = [];

  for (let t = 1; t <= totalTicks && !world.ended; t++) {
    world.step();
    if (world.tick % checkpointInterval === 0 || world.tick === totalTicks || world.ended) {
      checkpoints.push({
        tick: world.tick,
        stateHash: world.stateHash(),
        alive: [world.alive[0], world.alive[1]],
        dead: [world.dead[0], world.dead[1]],
        armyMorale: [
          Math.round(world.armyMorale(0) * 100) / 100,
          Math.round(world.armyMorale(1) * 100) / 100,
        ],
      });
    }
  }

  const serializedLog: CommandRecord[] = JSON.parse(JSON.stringify(world.commandLog));
  const serializedScenario: Scenario = JSON.parse(JSON.stringify(scenario));
  const finalStateHash = world.stateHash();
  const completedTicks = world.tick;

  // Deterministic replay verification pass
  const replayWorld = SimWorld.replay(seed, scale, serializedLog, serializedScenario);
  const checkpointMap = new Map(checkpoints.map(cp => [cp.tick, cp]));
  let replayVerified = true;

  for (let t = 1; t <= completedTicks && !replayWorld.ended; t++) {
    replayWorld.step();
    const expected = checkpointMap.get(replayWorld.tick);
    if (expected && replayWorld.stateHash() !== expected.stateHash) {
      replayVerified = false;
      break;
    }
  }
  if (replayWorld.tick !== completedTicks || replayWorld.stateHash() !== finalStateHash) {
    replayVerified = false;
  }

  return {
    id: 'waterloo_determinism_baseline_v1',
    description: '4v4 combined-arms deterministic replay sample with JSON round-trip stateHash verification.',
    seed,
    scale,
    ticksPerSecond: TICKS,
    totalTicks: completedTicks,
    scenario: serializedScenario,
    commandLog: serializedLog,
    checkpoints,
    finalStateHash,
    replayVerified,
  };
}

export interface BuildEnginePackOptions {
  /** Caller-provided ISO timestamp string (keeps wall-clock access outside src/sim/). */
  exportedAt?: string;
  replayOptions?: BuildReplayBenchmarkOptions;
}

/** Assemble the complete Godot 4 cross-engine migration data pack. */
export function buildEnginePack(options: BuildEnginePackOptions = {}): EnginePack {
  const catalog = loadCatalog();
  const replayBenchmark = buildDeterministicReplayBenchmark(options.replayOptions);

  return {
    schemaVersion: ENGINE_PACK_SCHEMA_VERSION,
    engineTarget: 'godot-4',
    project: {
      id: catalog.gameId,
      title: '《拿破仑 1815》跨引擎数据包',
      ticksPerSecond: TICKS,
      exportedAt: options.exportedAt ?? 'deterministic',
    },
    coordinateConvention: {
      simAxes: '2d_top_down_pixels_x_right_y_down',
      godotAxes: '3d_right_handed_x_right_y_up_z_forward',
      pixelsPerMeter: 16,
      facingZeroAxis: '+X (East)',
      mapCampaignPixels: { ...CAMPAIGN_SIZE },
    },
    simulationConstants: {
      ticksPerSecond: TICKS,
      scales: [...scales],
      pace: { ...PACE },
      range: { ...RANGE },
      campaignSize: { ...CAMPAIGN_SIZE },
      traits: structuredClone(TRAITS),
      weatherLabels: structuredClone(WEATHER),
    },
    worldWindows: {
      defaultTheatre: catalog.defaultTheatre,
      defaultWind: { ...DEFAULT_WIND, ...catalog.defaultWind },
      supportedTheatres: [...SUPPORTED_THEATRES],
      damageChannels: [...DAMAGE_CHANNELS],
      scaleTiers: [...SCALE_TIERS],
      structureKinds: [...STRUCTURE_KINDS],
    },
    factions: catalog.factions,
    units: catalog.units,
    weapons: catalog.weapons,
    formations: catalog.formations,
    weathers: catalog.weathers,
    atmospherePresets: catalog.atmospherePresets,
    scenarios: catalog.scenarios,
    animationSpec: {
      version: '1.0.0',
      directions: ['right', 'left', 'front_diag', 'back_diag'] as const,
      motions: structuredClone(POSE_META) as Record<Motion, PoseSpec>,
      fallback: { ...POSE_FALLBACK },
    },
    experimentalWindows: catalog.experimentalWindows,
    replayBenchmark,
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Strict self-check validator for exported napoleon-engine-pack.json files. */
export function validateEnginePack(raw: unknown): EnginePackValidationResult {
  const errors: string[] = [];
  const emptySummary = {
    schemaVersion: '',
    factions: 0,
    units: 0,
    weapons: 0,
    formations: 0,
    scenarios: 0,
    experimentalUnits: 0,
    experimentalStructures: 0,
    replayCommands: 0,
    replayCheckpoints: 0,
    replayVerified: false,
  };

  if (!isRecord(raw)) {
    return { ok: false, errors: ['Engine pack root must be an object'], summary: emptySummary };
  }

  if (raw.schemaVersion !== ENGINE_PACK_SCHEMA_VERSION) {
    errors.push(`Expected schemaVersion "${ENGINE_PACK_SCHEMA_VERSION}", got "${String(raw.schemaVersion)}"`);
  }
  if (raw.engineTarget !== 'godot-4') {
    errors.push(`Unexpected engineTarget: ${String(raw.engineTarget)}`);
  }

  // Re-validate catalog core + experimental windows
  const catalogCheck = validateCatalog({
    schemaVersion: raw.schemaVersion,
    gameId: isRecord(raw.project) ? raw.project.id : '',
    defaultTheatre: isRecord(raw.worldWindows) ? raw.worldWindows.defaultTheatre : '',
    defaultWind: isRecord(raw.worldWindows) ? raw.worldWindows.defaultWind : null,
    factions: raw.factions,
    units: raw.units,
    weapons: raw.weapons,
    formations: raw.formations,
    weathers: raw.weathers,
    atmospherePresets: raw.atmospherePresets,
    scenarios: raw.scenarios,
    experimentalWindows: raw.experimentalWindows,
  });
  errors.push(...catalogCheck.errors);

  const formations = Array.isArray(raw.formations) ? raw.formations : [];
  const formationIds = new Set(formations.map(f => (isRecord(f) ? String(f.id) : '')));
  for (const requiredFormation of ['line', 'column', 'square', 'skirmish', 'diamond', 'battery']) {
    if (!formationIds.has(requiredFormation)) {
      errors.push(`Missing required formation "${requiredFormation}"`);
    }
  }

  const scenarios = Array.isArray(raw.scenarios) ? raw.scenarios : [];
  if (scenarios.length < 2) {
    errors.push('Expected at least 2 scenario presets (historical + sandbox)');
  }

  if (!isRecord(raw.animationSpec) || !isRecord(raw.animationSpec.motions)) {
    errors.push('Missing animationSpec.motions section');
  } else {
    for (const m of MOTIONS) {
      if (!Object.hasOwn(raw.animationSpec.motions, m)) {
        errors.push(`Missing animationSpec motion "${m}"`);
      }
    }
  }

  // Validate replay benchmark
  let replayCommands = 0;
  let replayCheckpoints = 0;
  let replayVerified = false;
  if (!isRecord(raw.replayBenchmark)) {
    errors.push('Missing replayBenchmark section');
  } else {
    const rb = raw.replayBenchmark;
    replayVerified = rb.replayVerified === true;
    replayCommands = Array.isArray(rb.commandLog) ? rb.commandLog.length : 0;
    replayCheckpoints = Array.isArray(rb.checkpoints) ? rb.checkpoints.length : 0;
    if (!replayVerified) errors.push('replayBenchmark.replayVerified must be true');
    if (replayCheckpoints < 2) errors.push('replayBenchmark must contain at least 2 checkpoints');
    if (typeof rb.finalStateHash !== 'string' || rb.finalStateHash.length !== 8) {
      errors.push('replayBenchmark.finalStateHash must be an 8-char hex FNV-1a hash');
    }
  }

  const exp = isRecord(raw.experimentalWindows) ? raw.experimentalWindows : null;
  return {
    ok: errors.length === 0,
    errors,
    summary: {
      schemaVersion: String(raw.schemaVersion ?? ''),
      factions: Array.isArray(raw.factions) ? raw.factions.length : 0,
      units: Array.isArray(raw.units) ? raw.units.length : 0,
      weapons: Array.isArray(raw.weapons) ? raw.weapons.length : 0,
      formations: formations.length,
      scenarios: scenarios.length,
      experimentalUnits: exp && Array.isArray(exp.units) ? exp.units.length : 0,
      experimentalStructures: exp && Array.isArray(exp.structures) ? exp.structures.length : 0,
      replayCommands,
      replayCheckpoints,
      replayVerified,
    },
  };
}
