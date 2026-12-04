/**
 * 步兵贴脸交战与白刃杀伤专项基准测试（Point-Blank & Bayonet Melee Lethality Probe）。
 * 用法：node tests/pointblank-probe.mjs
 *
 * 量化对比：
 * 1) 不同贴脸距离（45 / 80 / 120 / 180 / 300 / 600 px）下的开火率、被 heldFire 拦截率、命中率、单发致死率、伤亡曲线（3s/6s/10s/15s/20s）与击杀速度（kills/sec）；
 * 2) 营级并排交火（Battalion line vs line）贴脸齐射效率与 heldFire；
 * 3) 贴脸刺刀冲锋 / 白刃格斗（assault vs hold / assault vs assault）的近距齐射、白刃挥刺次数、单次伤害效率与肉搏击杀率。
 */
import { build } from 'esbuild';
import { resolve } from 'node:path';

const r = await build({
    stdin: {
        contents: `
            export * from './src/sim/world';
            export { formUp, setFormation } from './src/sim/strategy';
            export { alignBattalionCompanies, activeCompanies } from './src/sim/battalion';
        `,
        resolveDir: resolve(process.cwd()),
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    logLevel: 'silent',
});

const { SimWorld, formUp, alignBattalionCompanies } = await import(
    'data:text/javascript;base64,' + Buffer.from(r.outputFiles[0].text).toString('base64')
);

function setupIsolatedWorld(seed = 42) {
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

function runScenario({
    label,
    mode = 'company',
    kind0 = 'line_infantry',
    kind1 = 'line_infantry',
    distPx,
    order0 = 'hold',
    order1 = 'hold',
    ticks = 600,
    seed = 42,
    holdFire = false,
}) {
    const w = setupIsolatedWorld(seed);
    const b0 = w.battalions.find(b => b.faction === 0 && b.kind === kind0) ?? w.battalions.find(b => b.faction === 0);
    const b1 = w.battalions.find(b => b.faction === 1 && b.kind === kind1) ?? w.battalions.find(b => b.faction === 1);

    let keepIds;
    if (mode === 'battalion') {
        keepIds = new Set([...b0.companies, ...b1.companies]);
    } else {
        keepIds = new Set([b0.companies[0], b1.companies[0]]);
    }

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

    const x0 = 6000;
    const x1 = 6000 + distPx;

    if (mode === 'battalion') {
        b0.x = b0.homeX = b0.gx = x0; b0.y = b0.homeY = b0.gy = 4000; b0.hx = 1; b0.hy = 0;
        b0.order = order0; b0.stoppedAt = w.tick; b0.aligned = true; b0.nextFireAt = w.tick;
        b1.x = b1.homeX = b1.gx = x1; b1.y = b1.homeY = b1.gy = 4000; b1.hx = -1; b1.hy = 0;
        b1.order = order1; b1.stoppedAt = w.tick; b1.aligned = true; b1.nextFireAt = w.tick;
        alignBattalionCompanies(w, b0, true);
        alignBattalionCompanies(w, b1, true);
        for (const id of [...b0.companies, ...b1.companies]) {
            const c = w.companies[id];
            c.formation = 'line';
            c.order = c.faction === 0 ? order0 : order1;
            if (order0 === 'assault' && c.faction === 0) c.forced = b1.companies[0];
            if (order1 === 'assault' && c.faction === 1) c.forced = b0.companies[0];
            formUp(c, false);
        }
    } else {
        const c0 = w.companies[b0.companies[0]];
        const c1 = w.companies[b1.companies[0]];
        c0.battalion = -1; c1.battalion = -1;
        c0.x = c0.homeX = c0.gx = x0; c0.y = c0.homeY = c0.gy = 4000; c0.hx = 1; c0.hy = 0;
        c1.x = c1.homeX = c1.gx = x1; c1.y = c1.homeY = c1.gy = 4000; c1.hx = -1; c1.hy = 0;
        c0.order = order0; c1.order = order1;
        c0.formation = 'line'; c1.formation = 'line';
        if (order0 === 'assault') { c0.forced = c1.id; c0.bayonet = 'fixed'; }
        if (order1 === 'assault') { c1.forced = c0.id; c1.bayonet = 'fixed'; }
        if (holdFire) {
            for (const u of [...c0.members, ...c1.members]) u.ammo = 0;
            c0.ammo = c1.ammo = 0;
        }
        formUp(c0, false);
        formUp(c1, false);
    }

    w.hash.rebuild(w.units);
    w.sight.scan(w);

    const startAlive = [...w.alive];
    const startTotal = startAlive[0] + startAlive[1];
    const curve = {};
    const sampleSec = new Set([3, 6, 10, 15, 20]);
    let meleeSwings = 0;
    let firstKillTick = -1;

    for (let t = 1; t <= ticks && !w.ended; t++) {
        w.step();
        for (const e of w.events) {
            if (e.type === 'slash') meleeSwings++;
            if (e.type === 'death' && firstKillTick < 0) firstKillTick = t;
        }
        if (t % 30 === 0 && sampleSec.has(t / 30)) {
            const deadNow = startTotal - (w.alive[0] + w.alive[1]);
            curve[`${t / 30}s`] = deadNow;
        }
    }

    const totalDead = startTotal - (w.alive[0] + w.alive[1]);
    const elapsedSec = Math.max(1 / 30, (w.ended ? w.endTick - w.deployEnd : ticks) / 30);
    const m = w.ballistics.stats.musket;
    const d = w.ballistics.discipline;

    return {
        label,
        start: `${startAlive[0]}v${startAlive[1]}`,
        end: `${w.alive[0]}v${w.alive[1]}`,
        dead: totalDead,
        deadPct: +(100 * totalDead / Math.max(1, startTotal)).toFixed(1),
        firstKillSec: firstKillTick >= 0 ? +(firstKillTick / 30).toFixed(2) : null,
        killsPerSec: +(totalDead / elapsedSec).toFixed(2),
        musketSent: m.sent,
        musketHits: m.hits,
        musketKills: m.kills,
        musketFriendly: m.friendly,
        hitRatePct: +(100 * m.hits / Math.max(1, m.sent)).toFixed(1),
        lethalityPct: +(100 * m.kills / Math.max(1, m.hits)).toFixed(1),
        meleeSwings,
        meleeKills: w.ballistics.meleeKills,
        heldFire: d.heldFire,
        laneChecks: d.checks,
        curve,
    };
}

const scenarios = [
    { label: '1.Co 45px Hold vs Hold (20s)', mode: 'company', distPx: 45, order0: 'hold', order1: 'hold', ticks: 600 },
    { label: '2.Co 80px Hold vs Hold (20s)', mode: 'company', distPx: 80, order0: 'hold', order1: 'hold', ticks: 600 },
    { label: '3.Co 120px Hold vs Hold (20s)', mode: 'company', distPx: 120, order0: 'hold', order1: 'hold', ticks: 600 },
    { label: '4.Co 180px Hold vs Hold (20s)', mode: 'company', distPx: 180, order0: 'hold', order1: 'hold', ticks: 600 },
    { label: '5.Co 300px Hold vs Hold (20s)', mode: 'company', distPx: 300, order0: 'hold', order1: 'hold', ticks: 600 },
    { label: '6.Co 600px Hold vs Hold (20s)', mode: 'company', distPx: 600, order0: 'hold', order1: 'hold', ticks: 600 },
    { label: '7.Bat 90px Hold vs Hold (20s)', mode: 'battalion', distPx: 90, order0: 'hold', order1: 'hold', ticks: 600 },
    { label: '8.Bat 180px Hold vs Hold (20s)', mode: 'battalion', distPx: 180, order0: 'hold', order1: 'hold', ticks: 600 },
    { label: '9.Bat 450px Hold vs Hold (20s)', mode: 'battalion', distPx: 450, order0: 'hold', order1: 'hold', ticks: 600 },
    { label: '10.Co 70px Assault vs Hold (20s)', mode: 'company', distPx: 70, order0: 'assault', order1: 'hold', ticks: 600 },
    { label: '11.Co 90px Assault vs Assault (20s)', mode: 'company', distPx: 90, order0: 'assault', order1: 'assault', ticks: 600 },
    { label: '12.Co 24px Pure Bayonet Melee (20s)', mode: 'company', distPx: 24, order0: 'assault', order1: 'assault', ticks: 600, holdFire: true },
];

const results = scenarios.map(s => runScenario(s));
console.log('=== POINT-BLANK INFANTRY ENGAGEMENT BENCHMARK ===');
for (const row of results) {
    console.log(JSON.stringify(row));
}
