/**
 * Pure TypeScript loader and validator for src/sim/data/catalog.json.
 * Zero DOM/Node/WebGL/random/clock dependencies.
 */

import rawCatalog from './catalog.json';
import {
  DAMAGE_CHANNELS,
  SCALE_TIERS,
  STRUCTURE_KINDS,
  SUPPORTED_THEATRES,
  WorldRegistry,
  type CatalogUnitSpec,
  type CatalogWeaponSpec,
  type FactionSpec,
  type GameCatalog,
} from '../schema/worldWindows';
import type { Faction } from '../arenaTypes';

export interface CatalogValidationResult {
  ok: boolean;
  errors: string[];
}

export interface LoadCatalogOptions {
  /** When true, also register experimentalWindows (Cthulhu/Siege/Naval) templates into the returned registry. */
  includeExperimental?: boolean;
}

const REQUIRED_1815_UNIT_IDS = [
  'line_infantry',
  'voltigeur',
  'guard_grenadier',
  'cuirassier',
  'lancer',
  'hussar',
  'field_cannon',
  'howitzer',
  'horse_battery',
] as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Validate a GameCatalog payload against the R5-01 schema invariants. */
export function validateCatalog(raw: unknown): CatalogValidationResult {
  const errors: string[] = [];
  if (!isRecord(raw)) {
    return { ok: false, errors: ['Catalog root must be a JSON object'] };
  }

  if (typeof raw.schemaVersion !== 'string' || !raw.schemaVersion.length) {
    errors.push('Missing or invalid schemaVersion');
  }
  if (!SUPPORTED_THEATRES.includes(raw.defaultTheatre as (typeof SUPPORTED_THEATRES)[number])) {
    errors.push(`Invalid defaultTheatre: ${String(raw.defaultTheatre)}`);
  }

  if (!isRecord(raw.defaultWind) || !isFiniteNumber(raw.defaultWind.dirX) || !isFiniteNumber(raw.defaultWind.dirY) ||
      !isFiniteNumber(raw.defaultWind.speed) || !isFiniteNumber(raw.defaultWind.gustiness)) {
    errors.push('Invalid defaultWind vector');
  }

  const factions = Array.isArray(raw.factions) ? raw.factions : [];
  if (factions.length < 2) errors.push('Expected at least 2 core 1815 factions');
  const factionIds = new Set<string>();
  for (const f of factions) {
    if (!isRecord(f) || typeof f.id !== 'string' || typeof f.name !== 'string') {
      errors.push('Malformed faction entry');
      continue;
    }
    factionIds.add(f.id);
  }

  const weapons = Array.isArray(raw.weapons) ? raw.weapons : [];
  const weaponIds = new Set<string>();
  for (const w of weapons) {
    if (!isRecord(w) || typeof w.id !== 'string') {
      errors.push('Malformed weapon entry');
      continue;
    }
    if (!DAMAGE_CHANNELS.includes(w.damageChannel as (typeof DAMAGE_CHANNELS)[number])) {
      errors.push(`Weapon "${w.id}" has unsupported damageChannel "${String(w.damageChannel)}"`);
    }
    weaponIds.add(w.id);
  }

  const units = Array.isArray(raw.units) ? raw.units : [];
  const unitIds = new Set<string>();
  for (const u of units) {
    if (!isRecord(u) || typeof u.id !== 'string') {
      errors.push('Malformed unit entry');
      continue;
    }
    unitIds.add(u.id);
    if (!isRecord(u.entityScale) || !SCALE_TIERS.includes(u.entityScale.scaleTier as (typeof SCALE_TIERS)[number])) {
      errors.push(`Unit "${u.id}" missing valid entityScale.scaleTier`);
    }
    if (Array.isArray(u.weapons)) {
      for (const wid of u.weapons) {
        if (typeof wid !== 'string' || !weaponIds.has(wid)) {
          errors.push(`Unit "${u.id}" references unknown weapon "${String(wid)}"`);
        }
      }
    }
  }

  for (const reqId of REQUIRED_1815_UNIT_IDS) {
    if (!unitIds.has(reqId)) {
      errors.push(`Missing required 1815 unit "${reqId}" in catalog`);
    }
  }

  // Validate experimental windows (Cthulhu / Siege / Naval templates)
  if (!isRecord(raw.experimentalWindows)) {
    errors.push('Missing experimentalWindows block');
  } else {
    const exp = raw.experimentalWindows;
    if (exp.activeByDefault !== false) {
      errors.push('experimentalWindows.activeByDefault must be false');
    }
    const expUnits = Array.isArray(exp.units) ? exp.units : [];
    const expWeapons = Array.isArray(exp.weapons) ? exp.weapons : [];
    const expStructures = Array.isArray(exp.structures) ? exp.structures : [];
    const allExpWeaponIds = new Set([...weaponIds]);
    for (const ew of expWeapons) {
      if (isRecord(ew) && typeof ew.id === 'string') {
        allExpWeaponIds.add(ew.id);
        if (!DAMAGE_CHANNELS.includes(ew.damageChannel as (typeof DAMAGE_CHANNELS)[number])) {
          errors.push(`Experimental weapon "${ew.id}" has invalid damageChannel`);
        }
      }
    }

    let hasFearAura = false;
    let hasNavalHull = false;
    for (const eu of expUnits) {
      if (!isRecord(eu) || typeof eu.id !== 'string') {
        errors.push('Malformed experimental unit');
        continue;
      }
      if (isRecord(eu.entityScale) && isFiniteNumber(eu.entityScale.fearAuraRadius) && eu.entityScale.fearAuraRadius > 0) {
        hasFearAura = true;
      }
      if (isRecord(eu.navalHull) && eu.navalHull.surface === 'water' && Array.isArray(eu.navalHull.broadsidePorts) && eu.navalHull.broadsidePorts.length > 0) {
        hasNavalHull = true;
      }
      if (Array.isArray(eu.weapons)) {
        for (const wid of eu.weapons) {
          if (typeof wid !== 'string' || !allExpWeaponIds.has(wid)) {
            errors.push(`Experimental unit "${eu.id}" references unknown weapon "${String(wid)}"`);
          }
        }
      }
    }
    if (!hasFearAura) errors.push('experimentalWindows.units must include a Cthulhu fearAuraRadius template');
    if (!hasNavalHull) errors.push('experimentalWindows.units must include a NavalHullSpec broadsidePorts template');

    let hasSiegeStructure = false;
    for (const st of expStructures) {
      if (isRecord(st) && STRUCTURE_KINDS.includes(st.kind as (typeof STRUCTURE_KINDS)[number]) && isFiniteNumber(st.maxHp) && typeof st.breached === 'boolean') {
        hasSiegeStructure = true;
      }
    }
    if (!hasSiegeStructure) errors.push('experimentalWindows.structures must include a DestructibleStructure template');
  }

  return { ok: errors.length === 0, errors };
}

/** Return a fresh validated clone of the bundled 1815 + future-theatre GameCatalog. */
export function loadCatalog(): GameCatalog {
  const result = validateCatalog(rawCatalog);
  if (!result.ok) {
    throw new Error('Invalid catalog.json: ' + result.errors.join('; '));
  }
  return structuredClone(rawCatalog as unknown as GameCatalog);
}

/** Build a populated WorldRegistry from catalog.json (experimental templates opt-in). */
export function createCatalogRegistry(options: LoadCatalogOptions = {}): WorldRegistry {
  const catalog = loadCatalog();
  const registry = new WorldRegistry();

  for (const faction of catalog.factions) registry.registerFaction(faction);
  for (const weapon of catalog.weapons) registry.registerWeapon(weapon);
  for (const unit of catalog.units) registry.registerUnit(unit);
  for (const preset of catalog.atmospherePresets) registry.registerAtmosphere(preset);

  if (options.includeExperimental) {
    for (const faction of catalog.experimentalWindows.factions) registry.registerFaction(faction);
    for (const weapon of catalog.experimentalWindows.weapons) registry.registerWeapon(weapon);
    for (const unit of catalog.experimentalWindows.units) registry.registerUnit(unit);
    for (const structure of catalog.experimentalWindows.structures) registry.registerStructure(structure);
    for (const preset of catalog.experimentalWindows.atmospherePresets) registry.registerAtmosphere(preset);
  }

  return registry;
}

const defaultRegistry = createCatalogRegistry({ includeExperimental: false });

export function getUnitCatalogEntry(id: string): CatalogUnitSpec | undefined {
  return defaultRegistry.getUnit(id);
}

export function getWeaponCatalogEntry(id: string): CatalogWeaponSpec | undefined {
  return defaultRegistry.getWeapon(id);
}

export function getFactionByLegacySlot(slot: Faction): FactionSpec | undefined {
  return defaultRegistry.getFactionByLegacySlot(slot);
}
