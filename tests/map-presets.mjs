import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const bundle = await build({
    stdin: {
        contents: `
            export * from './src/sim/world';
            export * from './src/sim/maps';
            export * from './src/sim/mapPresets';
            export * from './src/sim/scenario';
            export * from './src/sim/stateHash';
        `,
        resolveDir: process.cwd(),
    },
    platform: 'node',
    bundle: true,
    format: 'esm',
    write: false,
});

const {
    SimWorld,
    MAP_PRESETS,
    MAP_PRESET_IDS,
    freshScenario,
    validSandbox,
    isImpassable,
    stateHash,
} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

assert.equal(MAP_PRESETS.length, 12, 'expected 12 map presets');
assert.equal(MAP_PRESET_IDS.length, 12, 'expected 12 map preset ids');

const seenBiomes = new Set();
const seenHashes = new Set();
const presetHasImpassable = new Map();

for (const meta of MAP_PRESETS) {
    const scenario = { ...freshScenario('spectator'), map: meta.id };
    const sbScenario = { ...freshScenario('sandbox'), map: meta.id };
    assert.equal(validSandbox(sbScenario), true, `validSandbox rejected ${meta.id}`);

    const w1 = new SimWorld(1200, 18150618);
    w1.reset(1200, 18150618, scenario);
    const l = w1.layout;

    assert.equal(l.preset, meta.id, `layout.preset mismatch for ${meta.id}`);
    assert.equal(l.biome, meta.biome, `layout.biome mismatch for ${meta.id}`);
    seenBiomes.add(l.biome);
    presetHasImpassable.set(meta.id, l.zones.some(z => z.impassable));

    // Route B base map asset must exist on disk
    if (l.baseMapUrl) {
        const diskPath = path.join(process.cwd(), 'public', l.baseMapUrl.replace(/^\.\//, ''));
        assert.ok(fs.existsSync(diskPath), `missing Route B texture on disk: ${diskPath}`);
        const stat = fs.statSync(diskPath);
        assert.ok(stat.size > 50_000, `Route B texture unexpectedly tiny (${stat.size} bytes): ${diskPath}`);
    }

    // All objectives, farms, and bridges must be playable, and no objective may sit dead inside a blocking landmark
    for (const obj of l.objectives) {
        assert.equal(isImpassable(obj.x, obj.y, l), false, `${meta.id}: objective ${obj.name} is inside impassable zone`);
        for (const lm of l.landmarks) {
            if (!lm.blocking) continue;
            const r = lm.radius ?? 68;
            assert.ok(
                Math.hypot(obj.x - lm.x, obj.y - lm.y) >= r,
                `${meta.id}: objective ${obj.name} sits inside blocking landmark ${lm.name ?? lm.kind}`,
            );
        }
    }
    for (const farm of l.farms) {
        assert.equal(isImpassable(farm.x, farm.y, l), false, `${meta.id}: farm at (${farm.x},${farm.y}) is inside impassable zone`);
    }
    for (const br of l.bridges) {
        assert.equal(isImpassable(br.x, br.y, l), false, `${meta.id}: bridge is inside impassable zone`);
    }

    // All 10 asymmetric presets must carve non-rectangular impassable silhouettes & landmarks with solid building collisions
    if (meta.id !== 'campaign' && meta.id !== 'plain') {
        assert.ok(l.zones.some(z => z.impassable), `${meta.id}: expected impassable silhouette zones`);
        assert.ok(l.landmarks.length >= 3, `${meta.id}: expected >=3 historic landmarks`);
        for (const lm of l.landmarks) {
            if (lm.kind === 'farmhouse' || lm.kind === 'barracks') {
                assert.equal(lm.blocking, true, `${meta.id}: ${lm.kind} (${lm.name}) must have blocking: true`);
                assert.ok((lm.radius ?? 0) >= 75 && (lm.radius ?? 0) <= 96, `${meta.id}: ${lm.kind} (${lm.name}) radius must be 75..96`);
            } else if (lm.kind === 'church' || lm.kind === 'windmill') {
                assert.equal(lm.blocking, true, `${meta.id}: ${lm.kind} (${lm.name}) must have blocking: true`);
                assert.ok((lm.radius ?? 0) >= 60 && (lm.radius ?? 0) <= 72, `${meta.id}: ${lm.kind} (${lm.name}) radius must be 60..72`);
            } else if (lm.kind === 'starfort' || lm.kind === 'redoubt' || lm.kind === 'tents') {
                assert.equal(Boolean(lm.blocking), false, `${meta.id}: ${lm.kind} (${lm.name}) must remain non-blocking`);
            }
        }
    }

    // Toulon playtest regression guards
    if (meta.id === 'toulon_coast') {
        assert.equal(meta.defaultTime, 'morning', 'toulon_coast defaultTime must be morning');
        assert.equal(meta.defaultWeather, 'clear', 'toulon_coast defaultWeather must be clear');
        assert.equal(meta.defaultLight, 'golden', 'toulon_coast defaultLight must be golden');
        const starfort = l.landmarks.find(lm => lm.kind === 'starfort');
        assert.ok(starfort, 'toulon_coast must have starfort landmark');
        const stackedFarm = l.farms.find(f => Math.hypot(f.x - starfort.x, f.y - starfort.y) < 250);
        assert.equal(stackedFarm, undefined, 'toulon_coast must not stack a farmhouse on top of the Vauban starfort');
    }

    // Bruxelles Gates playtest overhaul guards
    if (meta.id === 'bruxelles_gates') {
        assert.equal(meta.biome, 'meadow', 'bruxelles_gates biome must be meadow');
        assert.equal(meta.defaultWeather, 'clear', 'bruxelles_gates defaultWeather must be clear');
        assert.equal(meta.defaultLight, 'golden', 'bruxelles_gates defaultLight must be golden');
        assert.equal(meta.defaultTime, 'morning', 'bruxelles_gates defaultTime must be morning');
        for (let i = 0; i < l.landmarks.length; i++) {
            for (let j = i + 1; j < l.landmarks.length; j++) {
                const d = Math.hypot(l.landmarks[i].x - l.landmarks[j].x, l.landmarks[i].y - l.landmarks[j].y);
                assert.ok(d >= 320, `bruxelles_gates landmarks ${l.landmarks[i].name} & ${l.landmarks[j].name} too close (${d.toFixed(1)}px)`);
            }
        }
    }

    // Zero units spawned inside impassable zones, and deterministic 60-tick replay
    const t0 = performance.now();
    for (let i = 0; i < 60; i++) w1.step();
    const dtMs = performance.now() - t0;
    const avgMs = dtMs / 60;
    assert.ok(avgMs < 25, `${meta.id}: tick too slow (${avgMs.toFixed(2)}ms/tick)`);

    let trapped = 0;
    for (const u of w1.units) {
        if (u.hp > 0 && isImpassable(u.x, u.y, l)) trapped++;
    }
    assert.equal(trapped, 0, `${meta.id}: ${trapped} live soldiers ended up inside impassable terrain`);

    // P0 Hougoumont walkthrough guard: ZERO live soldiers inside the central blocking farmhouse core after 60 ticks
    if (meta.id === 'hougoumont_estate') {
        const centralHouse = l.landmarks.find(lm => lm.kind === 'farmhouse' && lm.name === '乌古蒙主宅');
        assert.ok(centralHouse && centralHouse.blocking && centralHouse.radius === 96, 'hougoumont_estate central farmhouse must have blocking: true, radius: 96');
        let insideHouse = 0;
        for (const u of w1.units) {
            if (u.hp > 0 && Math.hypot(u.x - centralHouse.x, u.y - centralHouse.y) < centralHouse.radius * 0.65) {
                insideHouse++;
            }
        }
        assert.equal(insideHouse, 0, `hougoumont_estate: ${insideHouse} live soldiers stood inside central blocking farmhouse core`);
    }

    // All blocking landmarks across all presets must keep soldiers out of their solid core
    for (const lm of l.landmarks) {
        if (!lm.blocking) continue;
        const r = lm.radius ?? 68;
        let insideCore = 0;
        for (const u of w1.units) {
            if (u.hp > 0 && Math.hypot(u.x - lm.x, u.y - lm.y) < r * 0.65) insideCore++;
        }
        assert.equal(insideCore, 0, `${meta.id}: ${insideCore} live soldiers stood inside blocking landmark ${lm.name ?? lm.kind}`);
    }

    const h1 = stateHash(w1);
    const w2 = new SimWorld(1200, 18150618);
    w2.reset(1200, 18150618, scenario);
    for (let i = 0; i < 60; i++) w2.step();
    const h2 = stateHash(w2);
    assert.equal(h1, h2, `${meta.id}: determinism mismatch (${h1} !== ${h2})`);
    seenHashes.add(h1);

    console.log(
        `PASS ${meta.id.padEnd(18)} | biome=${l.biome.padEnd(8)} | ${l.width}x${l.height} | zones=${l.zones.length} landmarks=${l.landmarks.length} walls=${l.walls.length} | avg=${avgMs.toFixed(2)}ms/tick | hash=${h1}`,
    );
}

assert.ok(seenBiomes.size >= 6, `expected >=6 distinct biomes, got ${seenBiomes.size}`);
assert.equal(seenHashes.size, 12, 'expected all 12 presets to produce distinct world states');

// Verify all 8 Chapter 1 Belgium campaign nodes use 8 unique, valid, non-rectangular battlefields
const ch1Path = path.join(process.cwd(), 'public', 'campaign', 'chapters', 'ch1_belgium_1815.json');
const ch1 = JSON.parse(fs.readFileSync(ch1Path, 'utf8'));
assert.equal(ch1.nodes.length, 8, `expected 8 Chapter 1 campaign nodes, got ${ch1.nodes.length}`);

const ch1Maps = new Set();
for (const node of ch1.nodes) {
    const mapId = node.scenario?.map;
    assert.ok(MAP_PRESET_IDS.includes(mapId), `ch1 node ${node.id}: invalid map preset "${mapId}"`);
    assert.notEqual(mapId, 'campaign', `ch1 node ${node.id}: must not use generic 'campaign'`);
    assert.notEqual(mapId, 'plain', `ch1 node ${node.id}: must not use generic 'plain'`);
    assert.equal(presetHasImpassable.get(mapId), true, `ch1 node ${node.id}: map "${mapId}" must be non-rectangular`);
    assert.equal(ch1Maps.has(mapId), false, `ch1 node ${node.id}: duplicate map preset "${mapId}"`);
    ch1Maps.add(mapId);

    // Smoke-test actual campaign node launch (including command mode & historicalEntry)
    const nodeScenario = {
        ...freshScenario('command'),
        map: mapId,
        weather: node.scenario.weather ?? 'clear',
        time: node.scenario.time ?? 'morning',
        historicalEntry: !!node.scenario.historicalEntry,
    };
    const wc = new SimWorld(node.scenario.scale ?? 1200, node.scenario.seed ?? 1815);
    wc.reset(node.scenario.scale ?? 1200, node.scenario.seed ?? 1815, nodeScenario);
    for (let i = 0; i < 30; i++) wc.step();
    let trapped = 0;
    for (const u of wc.units) {
        if (u.hp > 0 && u.x >= 0 && u.x <= wc.layout.width && isImpassable(u.x, u.y, wc.layout)) trapped++;
    }
    assert.equal(trapped, 0, `ch1 node ${node.id} (${mapId}): ${trapped} soldiers trapped in impassable terrain`);
    console.log(`PASS CH1 ${node.id.padEnd(16)} -> ${mapId.padEnd(18)} | scale=${node.scenario.scale} hist=${nodeScenario.historicalEntry}`);
}
assert.equal(ch1Maps.size, 8, 'expected 8 unique maps across Chapter 1 nodes');

console.log('ALL 12 MAP PRESETS & 8 CHAPTER 1 CAMPAIGN NODES VERIFIED!');
