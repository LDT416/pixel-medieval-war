/**
 * R5-01 Architecture Foundation: Future Worldview & Theatre Extension Contracts.
 *
 * Pure TypeScript data schemas & registry helpers with ZERO DOM/WebGL/random/clock dependencies.
 * Every interface defined here is strictly JSON-serializable for cross-engine export (Godot 4)
 * and deterministic simulation replay.
 */

import type { Faction, Formation, Kind, Weather } from '../arenaTypes';
import type { Variant } from '../units/roster';

// ============================================================================
// 1. Theatre, Wind & Atmosphere Windows (Land / Siege / Naval / Eldritch)
// ============================================================================

export type TheatreMode = 'land' | 'siege' | 'naval';

export const SUPPORTED_THEATRES: readonly TheatreMode[] = ['land', 'siege', 'naval'] as const;

export interface EnvironmentWind {
  /** Normalized or unnormalized X direction component in world space. */
  dirX: number;
  /** Normalized or unnormalized Y direction component in world space. */
  dirY: number;
  /** Base wind speed in world units per second (drives smoke drift & naval sailing speed). */
  speed: number;
  /** Gust turbulence factor in [0, 1]. */
  gustiness: number;
}

export const DEFAULT_WIND: Readonly<EnvironmentWind> = Object.freeze({
  dirX: 0.866,
  dirY: 0.5,
  speed: 24,
  gustiness: 0.25,
});

export type BuiltinThemePreset =
  | 'golden'
  | 'storm'
  | 'fog'
  | 'eldritch_eclipse'
  | 'abyssal_fog'
  | 'siege_dusk'
  | 'high_seas';

export interface AtmospherePresetSpec {
  id: string;
  name: string;
  theatre: TheatreMode;
  era: FactionEra;
  fogColor: string;
  fogDensity: number;
  sunColor: string;
  ambientColor: string;
  /** Optional post-processing sanity distortion intensity in [0, 1] for Eldritch mode. */
  sanityDistortion?: number;
  experimental?: boolean;
}

// ============================================================================
// 2. Data-Driven Faction Archetypes (Blackpowder vs Cthulhu & Multi-Faction)
// ============================================================================

export type FactionEra = 'napoleonic' | 'victorian' | 'eldritch';

export type PsychologyModel = 'morale' | 'sanity_immune' | 'hive_mind';

export interface FactionSpec {
  /** Unique string ID, e.g. 'france_1815' | 'coalition_1815' | 'cthulhu_cult' | 'deep_ones'. */
  id: string;
  name: string;
  shortName?: string;
  era: FactionEra;
  primaryColor: string;
  accentColor: string;
  psychologyModel: PsychologyModel;
  /** Default lighting/atmosphere preset, e.g. 'golden' | 'storm' | 'eldritch_eclipse'. */
  defaultThemePreset: string;
  /** Optional legacy 0/1 slot binding for 1815 compatibility. */
  legacySlot?: Faction;
  experimental?: boolean;
}

export type FactionArchetype = FactionSpec;

// ============================================================================
// 3. Damage Channels, Sanity & Multi-Scale Entity Specs (Cthulhu Window)
// ============================================================================

export type DamageChannel =
  | 'kinetic'
  | 'explosive'
  | 'canister'
  | 'melee'
  | 'fire'
  | 'silver_blessed'
  | 'eldritch_psychic'
  | 'acid';

export const DAMAGE_CHANNELS: readonly DamageChannel[] = [
  'kinetic',
  'explosive',
  'canister',
  'melee',
  'fire',
  'silver_blessed',
  'eldritch_psychic',
  'acid',
] as const;

export type ScaleTier = 'human' | 'cavalry' | 'artillery' | 'monster' | 'titan' | 'ship';

export const SCALE_TIERS: readonly ScaleTier[] = [
  'human',
  'cavalry',
  'artillery',
  'monster',
  'titan',
  'ship',
] as const;

export interface SanityProfile {
  /** Max sanity pool for human units (disabled or morale-linked in 1815 land battles). */
  maxSanity: number;
  /** Resistance against eldritch psychic & fear aura erosion in [0, 1]. */
  horrorResist: number;
  /** When true, sanity drops cascade directly into company morale shocks. */
  sanityLinkedToMorale: boolean;
  /** Radius of outgoing fear aura (non-zero for eldritch horrors). */
  fearAuraRadius?: number;
  /** Sanity/morale drained per second inside fearAuraRadius. */
  fearDps?: number;
}

export interface EntityScaleSpec {
  scaleTier: ScaleTier;
  /** Collision footprint radius in world pixels (soldier ~4.5, titan/tentacle ~40+). */
  footprintRadius: number;
  /** Visual render scale multiplier. */
  renderScale: number;
  /** Eldritch fear aura radius (human units inside lose sanity/morale). */
  fearAuraRadius?: number;
  /** Sanity/morale erosion per second inside fear aura. */
  fearDps?: number;
  /** Human sanity ceiling (reserved; inactive or morale-linked in 1815 mode). */
  maxSanity?: number;
  /** Optional resistance to horror effects in [0, 1]. */
  horrorResist?: number;
}

// ============================================================================
// 4. Destructible Fortifications (Siege Warfare Window)
// ============================================================================

export type StructureKind =
  | 'starfort_wall'
  | 'gate'
  | 'bastion'
  | 'tower'
  | 'earthwork'
  | 'farm_stone';

export const STRUCTURE_KINDS: readonly StructureKind[] = [
  'starfort_wall',
  'gate',
  'bastion',
  'tower',
  'earthwork',
  'farm_stone',
] as const;

export type BreachState = 'intact' | 'damaged' | 'breached' | 'rubble';

export interface DestructibleStructure {
  id: string;
  kind: StructureKind;
  x: number;
  y: number;
  width: number;
  depth: number;
  height: number;
  heading: number;
  hp: number;
  maxHp: number;
  armor: number;
  /** Once true, pathfinding opens a passable breach through this obstacle. */
  breached: boolean;
  /** Range & defense bonus granted to defenders stationed atop or behind the wall. */
  elevationBonus: number;
  /** Optional detailed structural integrity stage. */
  breachState?: BreachState;
  /** Optional pathfinding flag indicating whether destroying this creates a breach corridor. */
  breachable?: boolean;
  /** Optional outward wall surface normal vector for ricochet & breach alignment. */
  wallNormal?: { x: number; y: number };
  /** Optional owning faction ID from FactionSpec. */
  factionId?: string;
}

// ============================================================================
// 5. Naval Hulls & Broadside Slots (Naval Warfare Window)
// ============================================================================

export type SurfaceKind = 'ground' | 'water';

export type ProjectileArcMode = 'direct' | 'mortar' | 'broadside';

export type ShipClass =
  | 'frigate'
  | 'ship_of_the_line'
  | 'ironclad'
  | 'gunboat'
  | 'kraken_beast';

export type BroadsideSide = 'port' | 'starboard' | 'bow' | 'stern';

export interface BroadsidePortSpec {
  side: BroadsideSide;
  guns: number;
  arcDeg: number;
  weaponId?: string;
}

export interface NavalHullSpec {
  shipClass: ShipClass;
  length: number;
  beam: number;
  turnRate: number;
  windEfficiency: number;
  broadsidePorts: BroadsidePortSpec[];
  surface: 'water';
  /** Optional buoyancy/draft factor for water displacement & splash feedback. */
  buoyancy?: number;
  /** Optional onboard marine/gunner complement for boarding actions. */
  crewCapacity?: number;
}

// ============================================================================
// 6. Structured Catalog Schemas (JSON Data-Driven Core)
// ============================================================================

export type UnitRole =
  | 'line_infantry'
  | 'light_infantry'
  | 'guard_infantry'
  | 'heavy_cavalry'
  | 'light_cavalry'
  | 'lancer_cavalry'
  | 'field_artillery'
  | 'howitzer_artillery'
  | 'horse_artillery'
  | 'command_support'
  | 'eldritch_swarm'
  | 'eldritch_titan'
  | 'naval_warship';

export interface CatalogUnitSpec {
  psychologyModel?: PsychologyModel;
  id: string;
  baseKind: Kind;
  variant: Variant | null;
  name: string;
  shortName: string;
  factionNames?: Record<string, string>;
  factionIds: string[];
  role: UnitRole;
  theatre: TheatreMode;
  hp: number;
  morale: number;
  speed: number;
  value: number;
  capacity: number;
  ammoPerSoldier: number;
  goldCost: number;
  weapons: string[];
  allowedFormations: Formation[];
  formationChangeTicks: number;
  squareTicks: number;
  setupTicks?: number;
  paceMult?: number;
  travelFatigueMult?: number;
  restRecoveryMult?: number;
  portraitKey: string;
  entityScale: EntityScaleSpec;
  sanity?: SanityProfile;
  navalHull?: NavalHullSpec;
  damageResistances?: Partial<Record<DamageChannel, number>>;
  experimental?: boolean;
}

export interface CatalogWeaponSpec {
  id: string;
  name: string;
  shotKind: 'musket' | 'round' | 'scatter' | 'shell' | 'melee' | 'psychic' | 'acid' | 'broadside';
  damageChannel: DamageChannel;
  arcMode: ProjectileArcMode;
  surfaceImpact: SurfaceKind;
  range: number;
  effectiveRange: number;
  minRange: number;
  damageMin: number;
  damageMax: number;
  reloadTicksMin: number;
  reloadTicksMax: number;
  armorPenetration: number;
  siegeDamage: number;
  pellets?: number;
  spreadRad?: number;
  projectileSpeed?: number;
  bounceRoll?: number;
  fuseTicksMin?: number;
  fuseTicksMax?: number;
  blastRadius?: number;
  experimental?: boolean;
}

export interface CatalogFormationSpec {
  id: Formation;
  name: string;
  lateralSpacing: number;
  depthSpacing: number;
  defaultRanks: number;
  maxFiles?: number;
  allowedRoles: UnitRole[];
  firepowerMult: number;
  chargeDefenseMult: number;
  artilleryVulnerabilityMult: number;
  speedMult: number;
}

export interface CatalogWeatherSpec {
  id: Weather;
  label: string;
  description: string;
  misfireChance: number;
  bounceRollMult: number;
  movementSpeedMult: number;
  artilleryRangeCap: number | null;
  spreadMult: number;
  defaultWind: EnvironmentWind;
}

export interface CatalogScenarioPlacement {
  factionId: string;
  factionSlot: Faction;
  unitId: string;
  baseKind: Kind;
  variant: Variant | null;
  x: number;
  y: number;
  facing?: number;
  width?: number;
}

export interface CatalogScenarioPreset {
  id: string;
  name: string;
  description: string;
  theatre: TheatreMode;
  mode: 'spectator' | 'command' | 'sandbox';
  map: 'campaign' | 'plain';
  controls: ['ai' | 'player' | 'none', 'ai' | 'player' | 'none'];
  weather: Weather | 'random';
  light: string;
  scale: number;
  historicalEntry: boolean;
  wind: EnvironmentWind;
  placements: CatalogScenarioPlacement[];
  structures?: DestructibleStructure[];
}

export interface ExperimentalWindowsCatalog {
  description: string;
  activeByDefault: false;
  factions: FactionSpec[];
  units: CatalogUnitSpec[];
  weapons: CatalogWeaponSpec[];
  structures: DestructibleStructure[];
  atmospherePresets: AtmospherePresetSpec[];
}

export interface GameCatalog {
  schemaVersion: string;
  gameId: string;
  defaultTheatre: TheatreMode;
  defaultWind: EnvironmentWind;
  factions: FactionSpec[];
  units: CatalogUnitSpec[];
  weapons: CatalogWeaponSpec[];
  formations: CatalogFormationSpec[];
  weathers: CatalogWeatherSpec[];
  atmospherePresets: AtmospherePresetSpec[];
  scenarios: CatalogScenarioPreset[];
  experimentalWindows: ExperimentalWindowsCatalog;
}

// ============================================================================
// 7. Pure Data-Driven Registry Skeleton
// ============================================================================

export class WorldRegistry {
  private readonly factions = new Map<string, FactionSpec>();
  private readonly units = new Map<string, CatalogUnitSpec>();
  private readonly weapons = new Map<string, CatalogWeaponSpec>();
  private readonly structures = new Map<string, DestructibleStructure>();
  private readonly atmospheres = new Map<string, AtmospherePresetSpec>();

  registerFaction(spec: FactionSpec): void {
    this.factions.set(spec.id, spec);
  }

  registerUnit(spec: CatalogUnitSpec): void {
    this.units.set(spec.id, spec);
  }

  registerWeapon(spec: CatalogWeaponSpec): void {
    this.weapons.set(spec.id, spec);
  }

  registerStructure(spec: DestructibleStructure): void {
    this.structures.set(spec.id, spec);
  }

  registerAtmosphere(spec: AtmospherePresetSpec): void {
    this.atmospheres.set(spec.id, spec);
  }

  getFaction(id: string): FactionSpec | undefined {
    return this.factions.get(id);
  }

  getFactionByLegacySlot(slot: Faction): FactionSpec | undefined {
    for (const f of this.factions.values()) {
      if (f.legacySlot === slot && !f.experimental) return f;
    }
    return undefined;
  }

  getUnit(id: string): CatalogUnitSpec | undefined {
    return this.units.get(id);
  }

  getWeapon(id: string): CatalogWeaponSpec | undefined {
    return this.weapons.get(id);
  }

  getStructure(id: string): DestructibleStructure | undefined {
    return this.structures.get(id);
  }

  getAtmosphere(id: string): AtmospherePresetSpec | undefined {
    return this.atmospheres.get(id);
  }

  listFactions(includeExperimental = false): FactionSpec[] {
    return [...this.factions.values()].filter(f => includeExperimental || !f.experimental);
  }

  listUnits(includeExperimental = false): CatalogUnitSpec[] {
    return [...this.units.values()].filter(u => includeExperimental || !u.experimental);
  }

  listWeapons(includeExperimental = false): CatalogWeaponSpec[] {
    return [...this.weapons.values()].filter(w => includeExperimental || !w.experimental);
  }

  listStructures(): DestructibleStructure[] {
    return [...this.structures.values()];
  }

  listAtmospheres(includeExperimental = false): AtmospherePresetSpec[] {
    return [...this.atmospheres.values()].filter(a => includeExperimental || !a.experimental);
  }
}

export function createDefaultWind(overrides?: Partial<EnvironmentWind>): EnvironmentWind {
  return {
    dirX: overrides?.dirX ?? DEFAULT_WIND.dirX,
    dirY: overrides?.dirY ?? DEFAULT_WIND.dirY,
    speed: overrides?.speed ?? DEFAULT_WIND.speed,
    gustiness: overrides?.gustiness ?? DEFAULT_WIND.gustiness,
  };
}
