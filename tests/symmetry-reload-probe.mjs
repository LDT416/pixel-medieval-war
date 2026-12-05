/**
 * 对称性、全面战争长装弹节奏与转身物理专项验证探针：
 * 1. 对称性对照：法军(3排/排齐射) vs 联军(2排/排轮射) 在镜像互换位置、多距离(180/300/450/650px)
 *    下对射，验证双方命中率、击杀效率与战损偏差均 <= 10%，绝无单边挨打；
 * 2. 全面战争长装弹：实测线列(9.5-11.5s)、近卫(7.5-9.0s)、来复枪(11-13s)、炮兵装弹秒数，
 *    并验证 motionFor.ts 在整个漫长装弹期内稳定返回 load/kneelLoad，绝不站桩发呆；
 * 3. 转身物理：短距后退(<115px)保持面敌倒走(retreat)；长距后撤(>=120px)或持续背向>0.5s
 *    自动平滑转身正向行军(u.aim 对齐速度方向)，驻停后转回面敌；溃逃(rout)强制背离敌军全速奔逃。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const r = await build({
    stdin: {
        contents: `
            export * from './src/sim/world';
            export { formUp, setFormation, rout } from './src/sim/strategy';
            export { alignBattalionCompanies, activeCompanies } from './src/sim/battalion';
            export { volley, gunFire } from './src/sim/combat';
            export { desiredMotion, motionFor } from './src/client/renderer3d/motionFor';
        `,
        resolveDir: resolve(process.cwd()),
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    logLevel: 'silent',
});

const {
    SimWorld,
    formUp,
    alignBattalionCompanies,
    rout,
    desiredMotion,
    motionFor,
} = await import('data:text/javascript;base64,' + Buffer.from(r.outputFiles[0].text).toString('base64'));

function setupCleanWorld(seed) {
    const w = new SimWorld(1200, seed);
    w.weather = 'clear';
    w.skipDeployment();
    w.reinforcement = null;
    w.layout.woods = [];
    w.layout.farms = [];
    w.layout.farm = null;
    w.layout.ridgeOwner = -1;
    w.layout.ridges = [];
    w.crowd.reset(w.layout);
    w.controller = ['player', 'player'];
    return w;
}

function isolateCompanies(w, keepIds) {
    for (const c of w.companies) {
        if (keepIds.has(c.id)) continue;
        c.alive = 0;
        c.peak = 0;
        c.status = 'gone';
        for (const u of c.members) {
            u.hp = 0;
            u.escaped = true;
        }
    }
    w.alive = [0, 0];
    for (const c of w.companies) if (c.status !== 'gone') w.alive[c.faction] += c.alive;
}

function normalizeEqualStrength(c, targetCount = 32) {
    while (c.members.length > targetCount) {
        const dropped = c.members.pop();
        dropped.hp = 0;
        dropped.escaped = true;
    }
    c.alive = c.members.length;
    c.peak = c.members.length;
    c.capacity = c.members.length;
    c.base = 66;
    c.morale = 66;
    c.ammo = 0;
    for (const u of c.members) {
        u.hp = 100;
        u.ammo = 40;
        c.ammo += 40;
        u.speed = 64;
    }
}

function runSymmetryDuel({ mode, distPx, swapSides, seed, ticks = 1500, kind = 'line_infantry' }) {
    const w = setupCleanWorld(seed);
    const b0 = w.battalions.find(b => b.faction === 0 && b.kind === kind);
    const b1 = w.battalions.find(b => b.faction === 1 && b.kind === kind);
    assert.ok(b0 && b1, `missing battalion for ${kind}`);

    const xLeft = 6000;
    const xRight = 6000 + distPx;

    if (mode === 'battalion') {
        const cIds0 = b0.companies.slice(0, 3);
        const cIds1 = b1.companies.slice(0, 3);
        b0.companies = cIds0;
        b1.companies = cIds1;
        isolateCompanies(w, new Set([...cIds0, ...cIds1]));

        const setupBat = (b, x, hx) => {
            b.x = b.homeX = b.gx = x;
            b.y = b.homeY = b.gy = 4000;
            b.hx = hx;
            b.hy = 0;
            b.order = 'hold';
            b.stoppedAt = w.tick;
            b.aligned = true;
            b.nextFireAt = w.tick;
            for (const id of b.companies) {
                const c = w.companies[id];
                c.formation = 'line';
                c.order = 'hold';
                normalizeEqualStrength(c, 30);
                formUp(c, false);
            }
            alignBattalionCompanies(w, b, true);
            for (const id of b.companies) formUp(w.companies[id], false);
            w.issue(b.faction, { kind: 'hold', unitKind: 'battalion', units: [b.id], facing: hx > 0 ? 0 : Math.PI });
        };
        setupBat(b0, swapSides ? xRight : xLeft, swapSides ? -1 : 1);
        setupBat(b1, swapSides ? xLeft : xRight, swapSides ? 1 : -1);
    } else {
        const c0 = w.companies[b0.companies[0]];
        const c1 = w.companies[b1.companies[0]];
        isolateCompanies(w, new Set([c0.id, c1.id]));
        c0.battalion = -1;
        c1.battalion = -1;
        const setupCo = (c, x, hx) => {
            c.x = c.homeX = c.gx = x;
            c.y = c.homeY = c.gy = 4000;
            c.hx = hx;
            c.hy = 0;
            c.formation = 'line';
            c.order = 'hold';
            normalizeEqualStrength(c, 32);
            formUp(c, false);
            w.issue(c.faction, { kind: 'hold', unitKind: 'company', units: [c.id], facing: hx > 0 ? 0 : Math.PI });
        };
        setupCo(c0, swapSides ? xRight : xLeft, swapSides ? -1 : 1);
        setupCo(c1, swapSides ? xLeft : xRight, swapSides ? 1 : -1);
    }

    w.alive = [0, 0];
    for (const c of w.companies) if (c.status !== 'gone') w.alive[c.faction] += c.alive;
    const start = [...w.alive];
    w.hash.rebuild(w.units);
    w.sight.scan(w);

    const sent = [0, 0];
    const hits = [0, 0];
    const kills = [0, 0];

    for (let t = 1; t <= ticks && !w.ended; t++) {
        w.step();
        for (const e of w.events) {
            if (e.type === 'fire' && !e.explosive) {
                sent[e.faction]++;
                if (e.struck) hits[e.faction]++;
            }
            if (e.type === 'death' && !e.explosive) {
                kills[1 - e.faction]++;
            }
        }
    }
    const losses = [start[0] - w.alive[0], start[1] - w.alive[1]];
    return { sent, hits, kills, losses, start };
}

function relDiff(a, b) {
    const denom = Math.max(1e-9, Math.max(a, b));
    return Math.abs(a - b) / denom;
}

// ============================================================================
// 1. 战斗对称性测试（法 vs 英 与 英 vs 法 镜像互换）
// ============================================================================
const batDists = [180, 300, 450, 650];
const seeds = [11, 23, 37, 53, 71];
const batAgg = { sent: [0, 0], hits: [0, 0], kills: [0, 0], losses: [0, 0] };
const sideAgg = { sent: [0, 0], hits: [0, 0], kills: [0, 0], losses: [0, 0] };
const perDistReport = [];

for (const d of batDists) {
    const dAgg = { sent: [0, 0], hits: [0, 0], kills: [0, 0], losses: [0, 0] };
    for (const seed of seeds) {
        for (const swapSides of [false, true]) {
            const res = runSymmetryDuel({ mode: 'battalion', distPx: d, swapSides, seed, ticks: 1500 });
            for (const f of [0, 1]) {
                batAgg.sent[f] += res.sent[f];
                batAgg.hits[f] += res.hits[f];
                batAgg.kills[f] += res.kills[f];
                batAgg.losses[f] += res.losses[f];
                dAgg.sent[f] += res.sent[f];
                dAgg.hits[f] += res.hits[f];
                dAgg.kills[f] += res.kills[f];
                dAgg.losses[f] += res.losses[f];
                const posIdx = swapSides ? 1 - f : f;
                sideAgg.sent[posIdx] += res.sent[f];
                sideAgg.hits[posIdx] += res.hits[f];
                sideAgg.kills[posIdx] += res.kills[f];
                sideAgg.losses[posIdx] += res.losses[f];
            }
        }
    }
    const hr0 = dAgg.hits[0] / Math.max(1, dAgg.sent[0]);
    const hr1 = dAgg.hits[1] / Math.max(1, dAgg.sent[1]);
    perDistReport.push({
        distPx: d,
        sent: dAgg.sent,
        hits: dAgg.hits,
        hitRatePct: [+(hr0 * 100).toFixed(2), +(hr1 * 100).toFixed(2)],
        kills: dAgg.kills,
        losses: dAgg.losses,
        lossDiffPct: +(relDiff(dAgg.losses[0], dAgg.losses[1]) * 100).toFixed(2),
    });
}

const batHitRate = [batAgg.hits[0] / batAgg.sent[0], batAgg.hits[1] / batAgg.sent[1]];
const batKillPerShot = [batAgg.kills[0] / batAgg.sent[0], batAgg.kills[1] / batAgg.sent[1]];
const batHitRateDiff = relDiff(batHitRate[0], batHitRate[1]);
const batKillEffDiff = relDiff(batKillPerShot[0], batKillPerShot[1]);
const batKillsDiff = relDiff(batAgg.kills[0], batAgg.kills[1]);
const batLossDiff = relDiff(batAgg.losses[0], batAgg.losses[1]);
const mirrorPosDiff = relDiff(sideAgg.losses[0], sideAgg.losses[1]);

console.log('[1A Battalion Symmetry]', JSON.stringify({
    batAgg,
    hitRatePct: [+(batHitRate[0] * 100).toFixed(2), +(batHitRate[1] * 100).toFixed(2)],
    hitRateDiffPct: +(batHitRateDiff * 100).toFixed(2),
    killEffDiffPct: +(batKillEffDiff * 100).toFixed(2),
    killsDiffPct: +(batKillsDiff * 100).toFixed(2),
    lossDiffPct: +(batLossDiff * 100).toFixed(2),
    mirrorPosLossDiffPct: +(mirrorPosDiff * 100).toFixed(2),
    perDistReport,
}));

assert.ok(batHitRateDiff <= 0.10, `Battalion hitRate diff ${(batHitRateDiff * 100).toFixed(2)}% > 10%`);
assert.ok(batKillEffDiff <= 0.10, `Battalion kill/shot diff ${(batKillEffDiff * 100).toFixed(2)}% > 10%`);
assert.ok(batKillsDiff <= 0.10, `Battalion kills diff ${(batKillsDiff * 100).toFixed(2)}% > 10%`);
assert.ok(batLossDiff <= 0.10, `Battalion loss diff ${(batLossDiff * 100).toFixed(2)}% > 10%`);
assert.ok(mirrorPosDiff <= 0.10, `Mirror left/right loss diff ${(mirrorPosDiff * 100).toFixed(2)}% > 10%`);
for (const row of perDistReport) {
    assert.ok(row.losses[0] > 0 && row.losses[1] > 0, `No one-sided zero loss at ${row.distPx}px`);
}

// 1B. 单连对照（300px / 500px 独立连法 vs 英镜像互换）
const coAgg = { sent: [0, 0], hits: [0, 0], kills: [0, 0], losses: [0, 0] };
for (const d of [300, 500]) {
    for (const seed of seeds) {
        for (const swapSides of [false, true]) {
            const res = runSymmetryDuel({ mode: 'company', distPx: d, swapSides, seed, ticks: 1500 });
            for (const f of [0, 1]) {
                coAgg.sent[f] += res.sent[f];
                coAgg.hits[f] += res.hits[f];
                coAgg.kills[f] += res.kills[f];
                coAgg.losses[f] += res.losses[f];
            }
        }
    }
}
const coHitDiff = relDiff(coAgg.hits[0] / coAgg.sent[0], coAgg.hits[1] / coAgg.sent[1]);
const coKillEffDiff = relDiff(coAgg.kills[0] / coAgg.sent[0], coAgg.kills[1] / coAgg.sent[1]);
const coLossDiff = relDiff(coAgg.losses[0], coAgg.losses[1]);
console.log('[1B Company Symmetry]', JSON.stringify({
    coAgg,
    hitRatePct: [+(100 * coAgg.hits[0] / coAgg.sent[0]).toFixed(2), +(100 * coAgg.hits[1] / coAgg.sent[1]).toFixed(2)],
    hitDiffPct: +(coHitDiff * 100).toFixed(2),
    killEffDiffPct: +(coKillEffDiff * 100).toFixed(2),
    lossDiffPct: +(coLossDiff * 100).toFixed(2),
}));
assert.ok(coHitDiff <= 0.10, `Company hitRate diff ${(coHitDiff * 100).toFixed(2)}% > 10%`);
assert.ok(coKillEffDiff <= 0.10, `Company kill/shot diff ${(coKillEffDiff * 100).toFixed(2)}% > 10%`);
assert.ok(coLossDiff <= 0.10, `Company loss diff ${(coLossDiff * 100).toFixed(2)}% > 10%`);

// ============================================================================
// 2. 全面战争长装弹节奏 + motionFor 全程装弹状态验证
// ============================================================================
const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'public/art/soldiers/regiments.json'), 'utf8'));
const atlas = { counts: Object.fromEntries(manifest.motions.map((m, i) => [m, manifest.counts[i]])) };

function measureReload(kind, variant = null) {
    const w = setupCleanWorld(1815);
    let shooter = w.companies.find(c => c.faction === 0 && c.kind === kind && (variant === null ? !c.variant : c.variant === variant));
    if (!shooter) shooter = w.companies.find(c => c.kind === kind && (variant === null ? !c.variant : c.variant === variant));
    const target = w.companies.find(c => c.faction === 1 - shooter.faction && c.kind === 'line_infantry');
    assert.ok(shooter && target, `missing unit for ${kind}/${variant}`);

    isolateCompanies(w, new Set([shooter.id, target.id]));
    shooter.battalion = -1;
    target.battalion = -1;
    shooter.x = shooter.homeX = shooter.gx = 6000;
    shooter.y = shooter.homeY = shooter.gy = 4000;
    shooter.hx = 1;
    shooter.hy = 0;
    shooter.order = 'hold';
    shooter.formation = variant === 'rifles' ? 'skirmish' : 'line';
    shooter.fatigue = 0;
    target.x = target.homeX = target.gx = 6400;
    target.y = target.homeY = target.gy = 4000;
    target.hx = -1;
    target.hy = 0;
    target.order = 'hold';
    target.formation = 'line';
    target.ammo = 0;
    for (const u of target.members) { u.hp = 1000; u.ammo = 0; }
    for (const u of shooter.members) { u.hp = 1000; u.shotsFired = 0; }
    formUp(shooter, false);
    formUp(target, false);
    w.hash.rebuild(w.units);
    w.sight.scan(w);

    const reloadTicksList = [];
    const trackedLoadFrames = new Map();
    let badStandTicks = 0;
    let loadTicksTotal = 0;

    for (let t = 1; t <= 420; t++) {
        w.step();
        for (const u of shooter.members) {
            if (u.hp <= 0) continue;
            if (u.firedAt === w.tick && u.loadedAt > w.tick) {
                reloadTicksList.push(u.loadedAt - w.tick);
                trackedLoadFrames.set(u.id, { firedAt: u.firedAt, loadedAt: u.loadedAt, frames: [] });
            }
            const tr = trackedLoadFrames.get(u.id);
            if (tr && w.tick >= tr.firedAt + 10 && w.tick < tr.loadedAt) {
                loadTicksTotal++;
                const dm = desiredMotion(u, shooter, w.tick);
                const rm = motionFor(u, shooter, w.tick, atlas);
                if (dm !== 'load' && dm !== 'kneelLoad') badStandTicks++;
                if (rm.motion !== 'load' && rm.motion !== 'kneelLoad') badStandTicks++;
                tr.frames.push(rm.frame);
            }
        }
        if (reloadTicksList.length >= 10 && w.tick > Math.max(...shooter.members.map(u => u.loadedAt)) + 5) break;
    }

    assert.ok(reloadTicksList.length > 0, `no shots fired for ${kind}/${variant}`);
    const avgTicks = reloadTicksList.reduce((a, b) => a + b, 0) / reloadTicksList.length;
    const minTicks = Math.min(...reloadTicksList);
    const maxTicks = Math.max(...reloadTicksList);
    const avgSec = avgTicks / 30;
    assert.equal(badStandTicks, 0, `${kind}/${variant}: motionFor dropped out of load/kneelLoad for ${badStandTicks} ticks`);
    assert.ok(loadTicksTotal > 100, `${kind}/${variant}: expected sustained reload duration ticks`);
    return {
        kind,
        variant,
        samples: reloadTicksList.length,
        minSec: +(minTicks / 30).toFixed(2),
        avgSec: +avgSec.toFixed(2),
        maxSec: +(maxTicks / 30).toFixed(2),
        loadTicksTotal,
        badStandTicks,
    };
}

const lineReload = measureReload('line_infantry', null);
const guardReload = measureReload('guard_grenadier', null);
const rifleReload = measureReload('line_infantry', 'rifles');

console.log('[2 Reload Timings]', JSON.stringify({ lineReload, guardReload, rifleReload }));
assert.ok(lineReload.avgSec >= 9.5 && lineReload.avgSec <= 11.5, `Line reload ${lineReload.avgSec}s outside [9.5, 11.5]`);
assert.ok(guardReload.avgSec >= 7.5 && guardReload.avgSec <= 9.0, `Guard reload ${guardReload.avgSec}s outside [7.5, 9.0]`);
assert.ok(rifleReload.avgSec >= 11.0 && rifleReload.avgSec <= 13.0, `Rifle reload ${rifleReload.avgSec}s outside [11.0, 13.0]`);

// 2B. 炮兵装弹节奏核对（实心弹 13-15s、霰弹 6-7.3s、榴弹 14-16s）
function measureArtilleryReload(variant, distPx) {
    const w = setupCleanWorld(1816);
    let bat = variant === 'howitzer'
        ? w.companies.find(c => c.kind === 'field_cannon' && c.variant === 'howitzer')
        : w.companies.find(c => c.kind === 'field_cannon' && !c.variant);
    if (!bat) {
        bat = w.companies.find(c => c.kind === 'field_cannon');
        if (bat) bat.variant = variant ?? undefined;
    }
    const target = bat ? w.companies.find(c => c.faction === 1 - bat.faction && c.kind === 'line_infantry') : undefined;
    assert.ok(bat && target, `missing artillery ${variant}`);
    isolateCompanies(w, new Set([bat.id, target.id]));
    bat.battalion = -1; target.battalion = -1;
    bat.x = bat.homeX = bat.gx = 6000; bat.y = bat.homeY = bat.gy = 4000;
    bat.hx = 1; bat.hy = 0; bat.limbered = false; bat.deployUntil = 0; bat.order = 'hold';
    target.x = target.homeX = target.gx = 6000 + distPx; target.y = target.homeY = target.gy = 4000;
    target.hx = -1; target.hy = 0; target.order = 'hold'; target.ammo = 0;
    for (const g of bat.members) { g.aim = 0; g.crew = 6; g.cooldown = 0; g.hp = 1000; }
    for (const u of target.members) { u.hp = 1000; u.ammo = 0; }
    formUp(bat, false); formUp(target, false);
    w.hash.rebuild(w.units); w.sight.scan(w);
    const cds = [];
    for (let t = 1; t <= 120; t++) {
        w.step();
        for (const g of bat.members) {
            if (g.firedAt === w.tick && g.cooldown > 50) cds.push(g.cooldown);
        }
        if (cds.length >= 6) break;
    }
    assert.ok(cds.length > 0, `artillery ${variant}@${distPx}px did not fire`);
    const avg = cds.reduce((a, b) => a + b, 0) / cds.length;
    return { variant: variant ?? '12lb', distPx, samples: cds.length, avgSec: +(avg / 30).toFixed(2) };
}
const artRound = measureArtilleryReload(null, 1800);
const artCanister = measureArtilleryReload(null, 200);
const artHowitzer = measureArtilleryReload('howitzer', 1800);
console.log('[2B Artillery Reload]', JSON.stringify({ artRound, artCanister, artHowitzer }));
assert.ok(artRound.avgSec >= 12.5 && artRound.avgSec <= 15.5, `12lb roundshot ${artRound.avgSec}s out of range`);
assert.ok(artCanister.avgSec >= 5.5 && artCanister.avgSec <= 7.8, `canister ${artCanister.avgSec}s out of range`);
assert.ok(artHowitzer.avgSec >= 13.5 && artHowitzer.avgSec <= 16.5, `howitzer ${artHowitzer.avgSec}s out of range`);

// ============================================================================
// 3. 短距倒走 vs 长距自动转身 + 驻停回转面敌 + 溃逃朝向
// ============================================================================
// 3A. 短距战术微调 (< 115px -> 80px 后撤)：保持面敌倒退 (pose === 'retreat', cos(u.aim) > 0.7)
{
    const w = setupCleanWorld(301);
    const c = w.companies.find(x => x.faction === 0 && x.kind === 'line_infantry' && !x.variant);
    isolateCompanies(w, new Set([c.id]));
    c.battalion = -1;
    c.x = c.homeX = c.gx = 6000;
    c.y = c.homeY = c.gy = 4000;
    c.hx = 1;
    c.hy = 0;
    c.formation = 'line';
    c.order = 'hold';
    formUp(c, false);
    for (const u of c.members) u.aim = 0;
    w.hash.rebuild(w.units);

    assert.ok(w.issue(0, { kind: 'move', unitKind: 'company', units: [c.id], x: 5920, y: 4000, facing: 0 }).ok);
    let sawRetreatBackpedal = 0;
    let turnedWrong = 0;
    for (let t = 1; t <= 45; t++) {
        w.step();
        for (const u of c.members) {
            if (u.hp > 0 && u.moving && u.vx < -5) {
                if (u.pose === 'retreat' && Math.cos(u.aim) > 0.7) sawRetreatBackpedal++;
                if (Math.cos(u.aim) < 0) turnedWrong++;
            }
        }
    }
    console.log('[3A Short Backstep 80px]', { sawRetreatBackpedal, turnedWrong });
    assert.ok(sawRetreatBackpedal > 20, `expected short tactical backstep retreat frames, got ${sawRetreatBackpedal}`);
    assert.equal(turnedWrong, 0, 'short 80px backstep should stay facing enemy');
}

// 3B. 长距后撤 (>= 140px -> 420px，含营级编制)：自动转身面向行进方向正向行军，到达驻停后转回面敌
{
    const w = setupCleanWorld(302);
    const b = w.battalions.find(x => x.faction === 0 && x.kind === 'line_infantry');
    isolateCompanies(w, new Set(b.companies));
    b.x = b.homeX = b.gx = 6000;
    b.y = b.homeY = b.gy = 4000;
    b.hx = 1;
    b.hy = 0;
    b.order = 'hold';
    b.stoppedAt = w.tick;
    b.aligned = true;
    for (const id of b.companies) {
        const c = w.companies[id];
        c.formation = 'line';
        c.order = 'hold';
        for (const u of c.members) u.aim = 0;
    }
    alignBattalionCompanies(w, b, true);
    for (const id of b.companies) formUp(w.companies[id], false);
    w.hash.rebuild(w.units);

    assert.ok(w.issue(0, { kind: 'move', unitKind: 'battalion', units: [b.id], x: 5580, y: 4000, facing: 0 }).ok);
    let forwardMarchSamples = 0;
    for (let t = 1; t <= 260; t++) {
        w.step();
        if (t >= 30 && t <= 160) {
            for (const id of b.companies) {
                for (const u of w.companies[id].members) {
                    if (u.hp > 0 && u.moving && u.vx < -10) {
                        if (Math.cos(u.aim) < -0.7 && (u.pose === 'march' || u.pose === 'run')) {
                            forwardMarchSamples++;
                        }
                    }
                }
            }
        }
    }
    // 驻停后再跑 40 tick 确保转身面敌
    for (let t = 1; t <= 40; t++) w.step();
    const members = b.companies.flatMap(id => w.companies[id].members.filter(u => u.hp > 0));
    const facingEastAfterStop = members.filter(u => Math.cos(u.aim) > 0.85).length;
    console.log('[3B Long Withdrawal 420px]', {
        batX: +b.x.toFixed(1),
        forwardMarchSamples,
        facingEastAfterStop,
        total: members.length,
    });
    assert.ok(forwardMarchSamples > 500, `expected soldiers to turn around and march forward during 420px withdrawal, got ${forwardMarchSamples}`);
    assert.equal(facingEastAfterStop, members.length, 'after halting at destination, all soldiers should face enemy (East) again');
}

// 3C. 溃逃强制转身背离敌军方向全速奔逃，绝不倒着逃跑
{
    const w = setupCleanWorld(303);
    const c0 = w.companies.find(x => x.faction === 0 && x.kind === 'line_infantry' && !x.variant);
    const c1 = w.companies.find(x => x.faction === 1 && x.kind === 'line_infantry' && !x.variant);
    isolateCompanies(w, new Set([c0.id, c1.id]));
    c0.x = c0.homeX = c0.gx = 6000; c0.y = 4000; c0.hx = 1; c0.hy = 0; c0.morale = 10; formUp(c0, false);
    c1.x = c1.homeX = c1.gx = 6500; c1.y = 4000; c1.hx = -1; c1.hy = 0; c1.morale = 10; formUp(c1, false);
    for (const u of c0.members) { u.aim = 0; u.face = 1; }
    for (const u of c1.members) { u.aim = Math.PI; u.face = -1; }
    w.crowd.reset(w.layout);
    w.hash.rebuild(w.units);
    w.sight.scan(w);
    const startX = new Map([...c0.members, ...c1.members].map(u => [u.id, u.x]));

    rout(w, c0, true);
    rout(w, c1, true);
    for (let t = 1; t <= 12; t++) w.step();

    for (const u of c0.members) {
        if (u.hp <= 0) continue;
        assert.equal(desiredMotion(u, c0, w.tick), 'flee');
        assert.ok(Math.cos(u.aim) < -0.7, `f0 routing soldier must face away (West), cos=${Math.cos(u.aim)}`);
        assert.equal(u.face, -1, 'f0 routing soldier u.face must be -1');
        const dispDot = (u.x - startX.get(u.id)) * Math.cos(u.aim);
        assert.ok(dispDot > 15, `f0 routing soldier displacement must align with facing (dispDot=${dispDot.toFixed(1)}, vx=${u.vx.toFixed(1)}, vy=${u.vy.toFixed(1)})`);
    }
    for (const u of c1.members) {
        if (u.hp <= 0) continue;
        assert.equal(desiredMotion(u, c1, w.tick), 'flee');
        assert.ok(Math.cos(u.aim) > 0.7, `f1 routing soldier must face away (East), cos=${Math.cos(u.aim)}`);
        assert.equal(u.face, 1, 'f1 routing soldier u.face must be +1');
        const dispDot = (u.x - startX.get(u.id)) * Math.cos(u.aim);
        assert.ok(dispDot > 15, `f1 routing soldier displacement must align with facing (dispDot=${dispDot.toFixed(1)}, vx=${u.vx.toFixed(1)}, vy=${u.vy.toFixed(1)})`);
    }
    console.log('[3C Rout Flee Facing]', { f0Alive: c0.alive, f1Alive: c1.alive, ok: true });
}

console.log('ALL SYMMETRY, TOTAL-WAR RELOAD & TURN-AROUND CHECKS PASSED!');
