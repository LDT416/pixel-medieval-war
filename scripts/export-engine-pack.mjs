#!/usr/bin/env node
/**
 * Build and validate export/napoleon-engine-pack.json for Godot 4 migration.
 * Usage: npm run export:engine
 */

import { build } from 'esbuild';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outPath = resolve(rootDir, 'export', 'napoleon-engine-pack.json');

const compiled = await build({
  entryPoints: [resolve(rootDir, 'src/sim/exportEnginePack.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  logLevel: 'silent',
});

const moduleUrl =
  'data:text/javascript;base64,' +
  Buffer.from(compiled.outputFiles[0].text, 'utf8').toString('base64');

const { buildEnginePack, validateEnginePack } = await import(moduleUrl);

const pack = buildEnginePack({
  exportedAt: new Date().toISOString(),
});

mkdirSync(dirname(outPath), { recursive: true });
const jsonText = JSON.stringify(pack, null, 2) + '\n';
writeFileSync(outPath, jsonText, 'utf8');

// Read back from disk and perform full JSON Schema self-check
const parsed = JSON.parse(readFileSync(outPath, 'utf8'));
const check = validateEnginePack(parsed);
const bytes = statSync(outPath).size;

if (!check.ok) {
  console.error('[export:engine] Schema self-check FAILED:');
  for (const err of check.errors) console.error('  - ' + err);
  process.exit(1);
}

console.log('[export:engine] Generated & verified:', outPath);
console.log(
  `[export:engine] schemaVersion=${check.summary.schemaVersion} | size=${(bytes / 1024).toFixed(1)} KB | ` +
    `factions=${check.summary.factions} | units=${check.summary.units} | weapons=${check.summary.weapons} | ` +
    `formations=${check.summary.formations} | scenarios=${check.summary.scenarios} | ` +
    `expUnits=${check.summary.experimentalUnits} | expStructures=${check.summary.experimentalStructures} | ` +
    `replayCommands=${check.summary.replayCommands} | checkpoints=${check.summary.replayCheckpoints} | ` +
    `replayVerified=${check.summary.replayVerified} | hash=${parsed.replayBenchmark.finalStateHash}`,
);
