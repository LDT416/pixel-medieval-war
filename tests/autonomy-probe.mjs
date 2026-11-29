/**
 * R6-02 自主决策、传令兵与将军指挥半径 综合探针
 *
 * 用法：
 *   SEEDS=24 SCALE=2400 node tests/autonomy-probe.mjs
 *   OUT=docs/shots/R6-02/baseline.json SEEDS=24 SCALE=2400 node tests/autonomy-probe.mjs
 *   JOBS=4 SEEDS=24 SCALE=2400 node tests/autonomy-probe.mjs
 *
 * 种子规则：第 i 局（i = 0..SEEDS-1）取 seed = (i + 1) * 7919。
 *
 * 指标精确定义（分子 / 分母 / 采样条件）：
 * - G1 被动挨打（passiveEpisodesPerGame）：
 *     分子：全部局中“被动挨打片段”总数。
 *           采样对象：存活且非溃散、非白刃、非炮兵、非参谋部连队。
 *           若连队连续 >= 300 帧处于静默（期间未开火、相对起点位移 <= 50px、未变阵且 refuseAngle 未变化），
 *           且在此连续静默期内被同一可见、距离 <= RANGE.effective (1000px) 的敌连命中 >= 3 次，计 1 个片段并重置该窗口。
 *     分母：局数（SEEDS）。
 *     目标：<= 0.3 / 局，且比基线下降 >= 80%。
 *
 * - G2 侧后还击率（flankRetaliationRate）：
 *     分子：在触发后 240 帧内，受害连（或其所属营的任意活跃连）向该攻击来源连开火的事件数。
 *     分母：满足 K1 触发条件的全部事件数（非溃散、非白刃、非炮兵、非参谋部连队在 150 帧内被同一可见敌连命中 >= 3 次，
 *           且攻击来源在受害连正面 ±60° 以外 [dot < 0.5] 且距离 <= 1000px；同一 (受害连, 来源连) 结案前不重复计）。
 *     目标：>= 85%。
 *
 * - G3 传令不绕过（commandChainBypassed / couriersOver3200）：
 *     commandChainBypassed：全部局累计 w.commandChain.bypassed（基线未埋点时为 null，另报 baselineDirectBattalionIntents）。
 *     couriersOver3200：全部局中出发瞬间距本方将军 > 3200px 的传令兵总数。
 *     目标：均恒为 0。
 *
 * - G4 将军跑动（generalMobileGameRate）：
 *     分子：至少一方将军累计移动距离 >= 3000px 且到过 >= 2 个战区（按 y 划分 0/1/2）的局数。
 *     分母：局数（SEEDS）。
 *     另报：每局将军平均移动距离、待下达队列平均等待帧数、传令兵阵亡率（lost / (delivered + lost)）。
 *     目标：>= 70%。
 *
 * - G5 命令延迟（orderDelayTicks）：
 *     样本：全部局中将军命令从下达至生效的帧数（优先取 w.commandChain.deliveryDelays；基线取传令兵从派出到送达帧数）。
 *     报告完整分布：count, min, p10, p25, p50(median), p75, p90, max。
 *     目标：中位数在 60 ~ 480 帧之间。
 *
 * - G6 上刺刀迎敌（chargeCloseVolleyRate / chargeFixedBayonetRate）：
 *     分母：全部敌步兵冲锋接触事件数（敌步兵连在一次冲锋中处于 signal/rush 并进入接触距离 <= 85px 或由 signal/rush 切入 melee；
 *           同一次冲锋未回到 idle 前不重复计，同一对连队 300 帧内不重复计）。
 *     分子 1（closeVolley）：接触前 120 帧内（敌距 <= 180px 时）被冲锋方有开火或触发近距齐射的次数。
 *     分子 2（fixedBayonet）：接触瞬间被冲锋方 c.bayonet === 'fixed' 的次数。
 *     目标：近距齐射 >= 70%，接触时 fixed >= 80%。
 *
 * - G7 躲炮（artilleryKneelRate / artilleryStandUpRate）：
 *     K5 触发分母：处于 hold、非溃散、非白刃、非炮兵、非骑兵、非参谋部的连队，在最近 90 帧内 120px 内落下炮弹/榴弹或被炮弹命中，
 *                  且 700px 内无敌步兵/骑兵（同一连 300 帧内计 1 次）。
 *     跪下分子：触发后 90 帧内连队存活非移动步兵 >= 85% 处于跪姿（kneelUntil > tick 或 pose 为 kneel/kneelLoad）的次数。
 *     起立分母：成功进入躲炮跪姿的连队中，随后敌步兵/骑兵进入 700px 的次数。
 *     起立分子：敌进入 700px 后 60 帧内解除躲炮跪姿（跪姿比例 < 20% 或非 K5 跪姿）的次数。
 *     目标：跪下 >= 80%，起立 100%（60 帧内起立）。
 *
 * - G8 让路 / 堵塞片段（congestionEpisodesPerGame）：
 *     分子：全部局“堵塞片段”总数。
 *           定义：移动中的连队（非溃散、非白刃、非参谋部、非展开炮兵），真实目标距离 > 200px
 *           （取 max(hypot(gx-x, gy-y), 营/连 home 距离或 advance 目标停步距离) 避免临时避让点掩盖真实目标），
 *           连续 150 帧实际速度 < 正常速度(c.speed) * 0.10，且前方 120px 走廊内有友军连挡路。
 *           每连续满足 150 帧记 1 次并重置计数。
 *     分母：局数（SEEDS）。
 *     目标：比基线下降 >= 50%。
 *
 * - G9 不乱跑（squareLineFlipsPerGame / flipsPerSec / k3MaxPer1800Ticks）：
 *     squareLineFlipsPerGame：每局方阵与横队切换总次数（同 balance-probe）。
 *     flipsPerSec / poseTogglesPerSec：同 SimWorld.jitter。
 *     k3MaxPer1800Ticks：任意单连在任意 1800 帧滑窗内执行 K3 找地形的最大次数（目标 <= 1）。
 *
 * - G11 时长（avgBattleSec / avgBattleMin）：
 *     分子：全部局 endTick / 30 之和；分母：SEEDS。目标：>= 480s (8 分钟) 且 >= 基线 90%。
 */
import assert from 'node:assert/strict';
import { availableParallelism, cpus } from 'node:os';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { build } from 'esbuild';

function quantile(sorted, q) {
    if (!sorted.length) return 0;
    const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * q));
    return sorted[idx];
}

function summarizeDelays(delays) {
    const s = delays.slice().sort((a, b) => a - b);
    return {
        count: s.length,
        min: s[0] ?? 0,
        p10: quantile(s, 0.10),
        p25: quantile(s, 0.25),
        p50: quantile(s, 0.50),
        p75: quantile(s, 0.75),
        p90: quantile(s, 0.90),
        max: s[s.length - 1] ?? 0,
    };
}

if (isMainThread) {
    const SEEDS = Number(process.env.SEEDS ?? 24);
    const SCALE = Number(process.env.SCALE ?? 2400);
    const JOBS = Number(process.env.JOBS ?? Math.min(12, availableParallelism()));
    const OUT = process.env.OUT ?? '';

    assert.ok(Number.isInteger(SEEDS) && SEEDS > 0, 'SEEDS must be positive integer');
    assert.ok([1200, 2400, 3600].includes(SCALE), 'SCALE must be 1200, 2400, or 3600');
    assert.ok(Number.isInteger(JOBS) && JOBS > 0, 'JOBS must be positive integer');

    const bundle = await build({
        stdin: {
            contents: `
                export { SimWorld, TIMEOUT, PURSUIT } from './src/sim/world';
                export { RANGE } from './src/sim/scale';
                export { sectorOf } from './src/sim/maps';
                export { artillery as isArtillery, mounted as isMounted } from './src/sim/units/abilities';
            `,
            resolveDir: process.cwd(),
        },
        bundle: true,
        write: false,
        platform: 'node',
        format: 'esm',
        logLevel: 'silent',
    });
    const source = bundle.outputFiles[0].text;
    const chunks = Array.from({ length: Math.min(SEEDS, JOBS) }, () => []);
    for (let i = 0; i < SEEDS; i++) chunks[i % chunks.length].push((i + 1) * 7919);

    const t0 = performance.now();
    const rows = (await Promise.all(chunks.map(seeds => new Promise((resolve, reject) => {
        const worker = new Worker(new URL(import.meta.url), { workerData: { source, seeds, scale: SCALE } });
        const out = [];
        worker.on('message', row => {
            out.push(row);
            console.log(`seed ${row.seed}: ${row.battleSec.toFixed(0)}s winner=${row.winner} G1=${row.g1PassiveEpisodes} G2=${row.g2Responded}/${row.g2Triggers} G4mob=${row.g4Mobile ? 1 : 0}(${Math.round(row.g4MaxDist)}px) G6=${row.g6CloseVolley}/${row.g6Fixed}/${row.g6Charges} G7=${row.g7KneelOk}/${row.g7Triggers} G8=${row.g8CongestionEpisodes}`);
        });
        worker.once('error', reject);
        worker.once('exit', code => code ? reject(new Error('Worker exited with ' + code)) : resolve(out));
    })))).flat().sort((a, b) => a.seed - b.seed);

    const elapsedSec = +((performance.now() - t0) / 1000).toFixed(1);
    const sum = fn => rows.reduce((a, r) => a + fn(r), 0);

    const g1Total = sum(r => r.g1PassiveEpisodes);
    const g2Triggers = sum(r => r.g2Triggers);
    const g2Responded = sum(r => r.g2Responded);
    const hasCommandChain = rows.every(r => r.hasCommandChain);
    const g3Bypassed = hasCommandChain ? sum(r => r.g3Bypassed) : null;
    const g3Over3200 = sum(r => r.g3Over3200);
    const g3MaxDispatchDist = Math.max(0, ...rows.map(r => r.g3MaxDispatchDist));
    const g4MobileGames = sum(r => r.g4Mobile ? 1 : 0);
    const g4AllDists = rows.flatMap(r => r.g4GeneralDists);
    const g4AvgGeneralDist = +(g4AllDists.reduce((a, b) => a + b, 0) / Math.max(1, g4AllDists.length)).toFixed(1);
    const g4QueueWaits = rows.flatMap(r => r.g4QueueWaits);
    const g4AvgQueueWait = g4QueueWaits.length ? +(g4QueueWaits.reduce((a, b) => a + b, 0) / g4QueueWaits.length).toFixed(1) : 0;
    const couriersDelivered = sum(r => r.couriersDelivered);
    const couriersLost = sum(r => r.couriersLost);
    const g5Delays = rows.flatMap(r => r.g5Delays);
    const g6Charges = sum(r => r.g6Charges);
    const g6CloseVolley = sum(r => r.g6CloseVolley);
    const g6Fixed = sum(r => r.g6Fixed);
    const g7Triggers = sum(r => r.g7Triggers);
    const g7KneelOk = sum(r => r.g7KneelOk);
    const g7StandTriggers = sum(r => r.g7StandTriggers);
    const g7StandOk = sum(r => r.g7StandOk);
    const g8Total = sum(r => r.g8CongestionEpisodes);
    const g9SqFlips = sum(r => r.g9SquareLineFlips);
    const g9QuickFlips = sum(r => r.g9QuickFlips);
    const g9FlipsPerSec = +(sum(r => r.g9FlipsPerSec) / rows.length).toFixed(4);
    const g9TogglesPerSec = +(sum(r => r.g9TogglesPerSec) / rows.length).toFixed(4);
    const g9K3Max = Math.max(0, ...rows.map(r => r.g9K3MaxPer1800));
    const g11AvgSec = +(sum(r => r.battleSec) / rows.length).toFixed(1);
    const g12WorstP99 = Math.max(0, ...rows.map(r => r.stepP99Ms));
    const g12AvgMeanMs = +(sum(r => r.stepMeanMs) / rows.length).toFixed(3);

    const summary = {
        meta: {
            seeds: SEEDS,
            scale: SCALE,
            node: process.version,
            cpu: cpus()[0]?.model ?? 'unknown',
            elapsedSec,
            hasCommandChain,
        },
        G1: {
            passiveEpisodesTotal: g1Total,
            passiveEpisodesPerGame: +(g1Total / rows.length).toFixed(3),
            target: '<= 0.3 and -80% vs baseline',
        },
        G2: {
            responded: g2Responded,
            triggers: g2Triggers,
            flankRetaliationRate: g2Triggers ? +(g2Responded / g2Triggers).toFixed(4) : null,
            target: '>= 0.85',
        },
        G3: {
            bypassed: g3Bypassed,
            couriersOver3200: g3Over3200,
            maxDispatchDist: +g3MaxDispatchDist.toFixed(1),
            target: 'bypassed=0, over3200=0',
        },
        G4: {
            mobileGames: g4MobileGames,
            totalGames: rows.length,
            mobileGameRate: +(g4MobileGames / rows.length).toFixed(4),
            avgGeneralDistPx: g4AvgGeneralDist,
            avgQueueWaitTicks: g4AvgQueueWait,
            queuedCount: g4QueueWaits.length,
            courierLossRate: (couriersDelivered + couriersLost) ? +(couriersLost / (couriersDelivered + couriersLost)).toFixed(4) : 0,
            couriersDelivered,
            couriersLost,
            target: '>= 0.70',
        },
        G5: {
            delayTicks: summarizeDelays(g5Delays),
            target: 'p50 in [60, 480]',
        },
        G6: {
            charges: g6Charges,
            closeVolley: g6CloseVolley,
            closeVolleyRate: g6Charges ? +(g6CloseVolley / g6Charges).toFixed(4) : null,
            fixedBayonet: g6Fixed,
            fixedBayonetRate: g6Charges ? +(g6Fixed / g6Charges).toFixed(4) : null,
            target: 'closeVolley >= 0.70, fixed >= 0.80',
        },
        G7: {
            triggers: g7Triggers,
            kneelOk: g7KneelOk,
            kneelRate: g7Triggers ? +(g7KneelOk / g7Triggers).toFixed(4) : null,
            standTriggers: g7StandTriggers,
            standOk: g7StandOk,
            standUpRate: g7StandTriggers ? +(g7StandOk / g7StandTriggers).toFixed(4) : null,
            target: 'kneel >= 0.80, standUp within 60 ticks',
        },
        G8: {
            congestionEpisodesTotal: g8Total,
            congestionEpisodesPerGame: +(g8Total / rows.length).toFixed(3),
            target: '-50% vs baseline',
        },
        G9: {
            squareLineFlipsTotal: g9SqFlips,
            squareLineFlipsPerGame: +(g9SqFlips / rows.length).toFixed(2),
            quickFlipsTotal: g9QuickFlips,
            flipsPerSec: g9FlipsPerSec,
            poseTogglesPerSec: g9TogglesPerSec,
            k3MaxPer1800Ticks: g9K3Max,
            target: 'jitter/flips <= +10% vs baseline, k3 <= 1',
        },
        G11: {
            avgBattleSec: g11AvgSec,
            avgBattleMin: +(g11AvgSec / 60).toFixed(2),
            target: '>= 480s (8 min) and >= 90% baseline',
        },
        G12_2400: {
            avgMeanMs: g12AvgMeanMs,
            worstP99Ms: +g12WorstP99.toFixed(2),
        },
        perSeed: rows.map(r => ({
            seed: r.seed,
            winner: r.winner,
            battleSec: +r.battleSec.toFixed(1),
            g1: r.g1PassiveEpisodes,
            g2: [r.g2Responded, r.g2Triggers],
            g3: [r.g3Bypassed, r.g3Over3200],
            g4: { mobile: r.g4Mobile, dists: r.g4GeneralDists.map(Math.round), sectors: r.g4GeneralSectors },
            g5Med: summarizeDelays(r.g5Delays).p50,
            g6: [r.g6CloseVolley, r.g6Fixed, r.g6Charges],
            g7: [r.g7KneelOk, r.g7Triggers, r.g7StandOk, r.g7StandTriggers],
            g8: r.g8CongestionEpisodes,
        })),
    };

    const json = JSON.stringify(summary, null, 2);
    if (OUT) {
        mkdirSync(dirname(OUT), { recursive: true });
        writeFileSync(OUT, json + '\n', 'utf8');
        console.log('Saved report to ' + OUT);
    }
    console.log(json);
} else {
    const { SimWorld, TIMEOUT, PURSUIT, RANGE, sectorOf, isArtillery, isMounted } = await import(
        'data:text/javascript;base64,' + Buffer.from(workerData.source).toString('base64')
    );

    const runSeed = (seed, scale) => {
        const w = new SimWorld(scale, seed);
        const stepTimes = [];

        // G1 state per company: silence window & hit attribution
        const g1State = new Map();
        const getG1 = (c) => {
            let st = g1State.get(c.id);
            if (!st) {
                st = {
                    startTick: w.tick,
                    startX: c.x,
                    startY: c.y,
                    startForm: c.formation,
                    startRefuse: c.refuseAngle,
                    hitsBySrc: new Map(), // srcId -> { firstTick, count }
                };
                g1State.set(c.id, st);
            }
            return st;
        };
        let g1PassiveEpisodes = 0;

        // G2 state: flank/rear hits in 150-tick window + active response trackers
        const g2RecentHits = new Map(); // `${cid}:${srcId}` -> tick[]
        const g2Pending = new Map(); // `${cid}:${srcId}` -> { cid, batId, srcId, triggerTick, responded }
        let g2Triggers = 0, g2Responded = 0;

        // G3 courier spawn tracking
        const seenCouriers = new Map(); // courierId -> { spawnTick, dispatchDist }
        let g3Over3200 = 0, g3MaxDispatchDist = 0;
        const courierDelaysFallback = [];
        let prevDelivered = 0;

        // G4 general movement tracking
        const genPrev = [null, null];
        const genDist = [0, 0];
        const genSectors = [new Set(), new Set()];

        // G6 bayonet vs charge tracking
        const g6RecentFire = new Map(); // cid -> lastCloseFireTick
        const g6PairCooldown = new Map(); // `${attacker}:${defender}` -> tick
        const g6PrevStage = new Map(); // cid -> assaultStage
        const g6CountedCharge = new Set(); // cid currently counted in this assault
        let g6Charges = 0, g6CloseVolley = 0, g6Fixed = 0;

        // G7 artillery dodge tracking
        const g7ArtHitTick = new Map(); // cid -> lastArtilleryThreatTick
        const g7Cooldown = new Map(); // cid -> cooldownUntil
        const g7PendingKneel = new Map(); // cid -> { triggerTick }
        const g7Kneeling = new Map(); // cid -> { enteredTick, enemyCloseTick: -1 }
        let g7Triggers = 0, g7KneelOk = 0, g7StandTriggers = 0, g7StandOk = 0;

        // G8 congestion tracking
        const g8Streak = new Map(); // cid -> consecutive congested ticks
        const g8PrevPos = new Map(); // cid -> { x, y }
        let g8CongestionEpisodes = 0;

        // G9 square-line flip tracking
        const g9LastForm = new Map();
        const g9LastChange = new Map();
        let g9SquareLineFlips = 0, g9QuickFlips = 0;

        const resetG1 = (c) => {
            g1State.set(c.id, {
                startTick: w.tick,
                startX: c.x,
                startY: c.y,
                startForm: c.formation,
                startRefuse: c.refuseAngle,
                hitsBySrc: new Map(),
            });
        };

        while (!w.ended && w.tick <= TIMEOUT + PURSUIT) {
            const tStart = performance.now();
            w.step();
            stepTimes.push(performance.now() - tStart);

            if (w.tick <= w.deployEnd) {
                for (const f of [0, 1]) {
                    const staff = w.companies[w.generals[f].company];
                    if (staff) {
                        genPrev[f] = { x: staff.x, y: staff.y };
                        genSectors[f].add(sectorOf(staff.y, w.layout));
                    }
                }
                continue;
            }

            // ---- Track fire & hit events for G1, G2, G6, G7 ----
            const firedCompanies = new Set();
            const firedTargets = new Map(); // shooterCid -> Set<targetCid>
            const struckFires = [];
            const artLandings = [];

            for (let i = 0; i < w.events.length; i++) {
                const e = w.events[i];
                if (e.type === 'fire') {
                    const shooter = w.units[e.unitId];
                    if (!shooter) continue;
                    const sc = w.companies[shooter.company];
                    if (!sc) continue;
                    firedCompanies.add(sc.id);
                    if (shooter.shotTarget >= 0) {
                        let set = firedTargets.get(sc.id);
                        if (!set) { set = new Set(); firedTargets.set(sc.id, set); }
                        set.add(shooter.shotTarget);
                    }
                    if (!e.explosive && e.struck && e.endX !== undefined && e.endY !== undefined) {
                        struckFires.push({ cid: sc.id, faction: sc.faction, x: e.endX, y: e.endY });
                    }
                } else if (e.type === 'impact' || e.type === 'shell' || e.type === 'burst') {
                    artLandings.push({ x: e.x, y: e.y, faction: e.faction });
                }
            }

            // Attribute hit events to attacker company (same logic for baseline & post-change)
            const hitPairs = []; // { victimCid, attackerCid, explosive }
            for (let i = 0; i < w.events.length; i++) {
                const e = w.events[i];
                if (e.type !== 'hit') continue;
                const victim = w.units[e.unitId];
                if (!victim) continue;
                const vc = w.companies[victim.company];
                if (!vc) continue;
                if (e.explosive) {
                    g7ArtHitTick.set(vc.id, w.tick);
                    // Attribute to nearest visible enemy artillery within 1000px if any
                    let bestArt = -1, bestD = RANGE.effective;
                    for (const o of w.companies) {
                        if (o.faction === vc.faction || !isArtillery(o) || o.alive <= 0) continue;
                        const d = Math.hypot(o.x - vc.x, o.y - vc.y);
                        if (d <= bestD) { bestD = d; bestArt = o.id; }
                    }
                    if (bestArt >= 0) hitPairs.push({ victimCid: vc.id, attackerCid: bestArt, explosive: true });
                } else {
                    let matched = -1, bestD2 = 400; // 20px
                    for (let j = 0; j < struckFires.length; j++) {
                        const sf = struckFires[j];
                        if (sf.faction === vc.faction) continue;
                        const d2 = (sf.x - e.x) ** 2 + (sf.y - e.y) ** 2;
                        if (d2 < bestD2) { bestD2 = d2; matched = sf.cid; }
                    }
                    if (matched >= 0) hitPairs.push({ victimCid: vc.id, attackerCid: matched, explosive: false });
                }
            }

            // Record artillery shell/round landings near hold infantry for G7
            if (artLandings.length) {
                for (const c of w.companies) {
                    if (c.alive <= 0 || c.status === 'rout' || c.status === 'gone' || c.line === 5 || isArtillery(c) || isMounted(c)) continue;
                    for (let j = 0; j < artLandings.length; j++) {
                        const a = artLandings[j];
                        if (a.faction === c.faction) continue;
                        if (Math.hypot(a.x - c.x, a.y - c.y) <= 120) {
                            g7ArtHitTick.set(c.id, w.tick);
                            break;
                        }
                    }
                }
            }

            // Record G6 close fire before contact
            for (const cid of firedCompanies) {
                const c = w.companies[cid];
                if (!c || isArtillery(c) || isMounted(c) || c.line === 5) continue;
                for (const o of w.companies) {
                    if (o.faction === c.faction || o.alive <= 0 || o.status === 'rout' || o.status === 'gone') continue;
                    if ((o.order === 'assault' || o.order === 'charge') && Math.hypot(o.x - c.x, o.y - c.y) <= 180) {
                        g6RecentFire.set(c.id, w.tick);
                        break;
                    }
                }
            }

            // Process G1 & G2 hit attributions
            for (const hp of hitPairs) {
                const vc = w.companies[hp.victimCid];
                const ac = w.companies[hp.attackerCid];
                if (!vc || !ac || vc.alive <= 0 || vc.status === 'rout' || vc.status === 'gone' || vc.engaged || isArtillery(vc) || vc.line === 5) continue;
                const d = Math.hypot(ac.x - vc.x, ac.y - vc.y);
                if (d > RANGE.effective) continue;
                if (!w.sight.canSee(w, vc, ac)) continue;

                // G1: record hit in current silence window
                const st = getG1(vc);
                let rec = st.hitsBySrc.get(ac.id);
                if (!rec) { rec = { firstTick: w.tick, count: 0 }; st.hitsBySrc.set(ac.id, rec); }
                rec.count++;

                // G2: check if source is outside front ±60° (dot < 0.5) for firearm-equipped infantry companies
                const dot = ((ac.x - vc.x) * vc.hx + (ac.y - vc.y) * vc.hy) / Math.max(1, d);
                if (dot < 0.5 && !isMounted(vc) && vc.ammo > 0) {
                    const key = `${vc.id}:${ac.id}`;
                    let arr = g2RecentHits.get(key);
                    if (!arr) { arr = []; g2RecentHits.set(key, arr); }
                    arr.push(w.tick);
                    while (arr.length && arr[0] < w.tick - 150) arr.shift();
                    if (arr.length >= 3 && !g2Pending.has(key)) {
                        g2Triggers++;
                        g2Pending.set(key, {
                            cid: vc.id,
                            batId: vc.battalion,
                            srcId: ac.id,
                            triggerTick: w.tick,
                            responded: false,
                        });
                        arr.length = 0;
                    }
                }
            }

            // Evaluate G2 pending trackers
            for (const [key, tr] of g2Pending) {
                const vc = w.companies[tr.cid];
                const ac = w.companies[tr.srcId];
                let hitBack = false;
                if (vc && vc.alive > 0 && vc.status !== 'rout' && vc.status !== 'gone') {
                    // Check if vc or any company in vc's battalion fired at ac
                    const checkCids = [vc.id];
                    if (tr.batId >= 0 && w.battalions[tr.batId]) {
                        for (const id of w.battalions[tr.batId].companies) {
                            if (id !== vc.id) checkCids.push(id);
                        }
                    }
                    for (const cid of checkCids) {
                        const tset = firedTargets.get(cid);
                        if (tset && tset.has(tr.srcId)) { hitBack = true; break; }
                        // Also allow firing at another company in the same enemy battalion if attacker is in a battalion
                        if (tset && ac && ac.battalion >= 0) {
                            for (const tid of tset) {
                                if (w.companies[tid]?.battalion === ac.battalion) { hitBack = true; break; }
                            }
                        }
                        if (hitBack) break;
                    }
                }
                if (hitBack) {
                    g2Responded++;
                    g2Pending.delete(key);
                } else if (w.tick - tr.triggerTick >= 240) {
                    g2Pending.delete(key);
                }
            }

            // Per-company checks for G1, G6, G7, G8, G9
            for (const c of w.companies) {
                if (c.status === 'gone') continue;

                // G9 square/line flips
                const prevF = g9LastForm.get(c.id);
                if (prevF && prevF !== c.formation && (prevF === 'square' || c.formation === 'square')) {
                    g9SquareLineFlips++;
                    if (w.tick - (g9LastChange.get(c.id) ?? -1e9) < 120) g9QuickFlips++;
                    g9LastChange.set(c.id, w.tick);
                }
                g9LastForm.set(c.id, c.formation);

                if (c.alive <= 0 || c.status === 'rout') {
                    g1State.delete(c.id);
                    g8Streak.delete(c.id);
                    g7PendingKneel.delete(c.id);
                    g7Kneeling.delete(c.id);
                    continue;
                }

                // G1 check
                if (!c.engaged && !isArtillery(c) && c.line !== 5) {
                    const st = getG1(c);
                    const moved = Math.hypot(c.x - st.startX, c.y - st.startY) > 50;
                    const formChanged = c.formation !== st.startForm || Math.abs(c.refuseAngle - st.startRefuse) > 0.1;
                    if (firedCompanies.has(c.id) || moved || formChanged) {
                        resetG1(c);
                    } else {
                        for (const [srcId, rec] of st.hitsBySrc) {
                            if (rec.count >= 3 && w.tick - rec.firstTick >= 300) {
                                const src = w.companies[srcId];
                                if (src && src.alive > 0 && src.status !== 'gone' && Math.hypot(src.x - c.x, src.y - c.y) <= RANGE.effective) {
                                    g1PassiveEpisodes++;
                                    resetG1(c);
                                    break;
                                }
                            }
                        }
                    }
                } else {
                    g1State.delete(c.id);
                }

                // G6 check: enemy infantry assault entering contact (once per assault cycle)
                if (!isArtillery(c) && !isMounted(c) && c.line !== 5) {
                    const prevSt = g6PrevStage.get(c.id) ?? 'idle';
                    if (c.assaultStage === 'idle' || c.assaultStage === 'approach') {
                        g6CountedCharge.delete(c.id);
                    }
                    const enteringContact = !g6CountedCharge.has(c.id) && (
                        c.assaultStage === 'signal' || c.assaultStage === 'rush' ||
                        (c.assaultStage === 'melee' && (prevSt === 'rush' || prevSt === 'signal' || prevSt === 'approach'))
                    );
                    if (enteringContact) {
                        const defId = c.contactId >= 0 ? c.contactId : c.forced >= 0 ? c.forced : c.target;
                        const def = defId >= 0 ? w.companies[defId] : null;
                        if (def && def.faction !== c.faction && def.alive > 0 && def.status !== 'rout' && def.status !== 'gone' && !isArtillery(def) && !isMounted(def) && def.line !== 5) {
                            const d = Math.hypot(def.x - c.x, def.y - c.y);
                            if (d <= 85 || c.assaultStage === 'melee' || c.contactId === def.id) {
                                const pk = `${c.id}:${def.id}`;
                                const cd = g6PairCooldown.get(pk) ?? -1e9;
                                g6CountedCharge.add(c.id);
                                if (w.tick - cd >= 300) {
                                    g6PairCooldown.set(pk, w.tick);
                                    g6Charges++;
                                    const lastFire = g6RecentFire.get(def.id) ?? -1e9;
                                    if (w.tick - lastFire <= 120 || (def.closeVolleyAt && w.tick - def.closeVolleyAt <= 150)) {
                                        g6CloseVolley++;
                                    }
                                    if (def.bayonet === 'fixed') g6Fixed++;
                                }
                            }
                        }
                    }
                    g6PrevStage.set(c.id, c.assaultStage);
                }

                // G7 artillery dodge (check every 3 ticks for speed, exact enough within 90/60 tick windows)
                if (w.tick % 3 === 0 && !isArtillery(c) && !isMounted(c) && c.line !== 5 && !c.engaged) {
                    const lastArt = g7ArtHitTick.get(c.id) ?? -1e9;
                    const nearEnemy700 = w.companies.some(o =>
                        o.faction !== c.faction && o.alive > 0 && o.status !== 'rout' && o.status !== 'gone' && o.line !== 5 && !isArtillery(o) &&
                        Math.hypot(o.x - c.x, o.y - c.y) <= 700
                    );
                    const standingMembers = c.members.filter(u => u.hp > 0 && !u.escaped);
                    const kneelingCount = standingMembers.filter(u => u.kneelUntil > w.tick || u.pose === 'kneel' || u.pose === 'kneelLoad').length;
                    const kneelFrac = standingMembers.length ? kneelingCount / standingMembers.length : 0;

                    if (c.order === 'hold' && w.tick - lastArt <= 90 && !nearEnemy700 && !g7PendingKneel.has(c.id) && !g7Kneeling.has(c.id) && w.tick >= (g7Cooldown.get(c.id) ?? -1e9)) {
                        g7Triggers++;
                        g7PendingKneel.set(c.id, { triggerTick: w.tick });
                        g7Cooldown.set(c.id, w.tick + 300);
                    }

                    const pend = g7PendingKneel.get(c.id);
                    if (pend) {
                        if (nearEnemy700 || c.order !== 'hold') {
                            g7PendingKneel.delete(c.id);
                        } else if (kneelFrac >= 0.85) {
                            g7KneelOk++;
                            g7PendingKneel.delete(c.id);
                            g7Kneeling.set(c.id, { enteredTick: w.tick, enemyCloseTick: -1 });
                        } else if (w.tick - pend.triggerTick > 90) {
                            g7PendingKneel.delete(c.id);
                        }
                    }

                    const kn = g7Kneeling.get(c.id);
                    if (kn) {
                        if (kn.enemyCloseTick < 0) {
                            if (nearEnemy700) {
                                kn.enemyCloseTick = w.tick;
                                g7StandTriggers++;
                            } else if (w.tick - kn.enteredTick > 600 && kneelFrac < 0.2) {
                                g7Kneeling.delete(c.id);
                            }
                        } else {
                            if (kneelFrac < 0.35 || !c.artilleryDuckUntil || c.artilleryDuckUntil <= w.tick) {
                                if (kneelFrac < 0.5) {
                                    g7StandOk++;
                                    g7Kneeling.delete(c.id);
                                }
                            }
                            if (g7Kneeling.has(c.id) && w.tick - kn.enemyCloseTick > 60) {
                                g7Kneeling.delete(c.id);
                            }
                        }
                    }
                }

                // G8 congestion check (use real intended goal & actual displacement speed)
                const prevP = g8PrevPos.get(c.id);
                const actualSpeed = prevP ? Math.hypot(c.x - prevP.x, c.y - prevP.y) * 30 : Math.hypot(c.vx, c.vy);
                g8PrevPos.set(c.id, { x: c.x, y: c.y });
                if (!c.engaged && c.line !== 5 && !(isArtillery(c) && !c.limbered) && c.formation !== 'square') {
                    let goalX = c.gx, goalY = c.gy;
                    const bat = c.battalion >= 0 ? w.battalions[c.battalion] : null;
                    if (bat && bat.order === 'advance' && Math.hypot(bat.gx - bat.x, bat.gy - bat.y) > 200) {
                        goalX = c.x + (bat.gx - bat.x);
                        goalY = c.y + (bat.gy - bat.y);
                    } else if (c.order === 'hold' || c.order === 'reserve' || c.order === 'rally') {
                        if (Math.hypot(c.homeX - c.x, c.homeY - c.y) > Math.hypot(goalX - c.x, goalY - c.y)) {
                            goalX = c.homeX; goalY = c.homeY;
                        }
                    } else if (c.order === 'advance' && c.target >= 0) {
                        const tc = w.companies[c.target];
                        if (tc && tc.alive > 0 && Math.hypot(tc.x - c.x, tc.y - c.y) > 1050) {
                            goalX = tc.x; goalY = tc.y;
                        }
                    }
                    const goalDist = Math.hypot(goalX - c.x, goalY - c.y);
                    const effSpeed = Math.min(actualSpeed, Math.hypot(c.vx, c.vy));
                    if (goalDist > 200 && effSpeed < c.speed * 0.10) {
                        const dx = (goalX - c.x) / goalDist, dy = (goalY - c.y) / goalDist;
                        let blocked = false;
                        for (const other of w.companies) {
                            if (other === c || other.faction !== c.faction || other.alive <= 0 || other.status === 'rout' || other.status === 'gone') continue;
                            if (c.battalion >= 0 && other.battalion === c.battalion) continue;
                            const rx = other.x - c.x, ry = other.y - c.y;
                            const ahead = rx * dx + ry * dy;
                            if (ahead <= 4 || ahead > 120) continue;
                            const side = Math.abs(rx * dy - ry * dx);
                            const wCorridor = Math.min(120, (c.files + other.files) * 4 + 24);
                            if (side < wCorridor) { blocked = true; break; }
                        }
                        if (blocked) {
                            const next = (g8Streak.get(c.id) ?? 0) + 1;
                            if (next >= 150) {
                                g8CongestionEpisodes++;
                                g8Streak.set(c.id, 0);
                            } else {
                                g8Streak.set(c.id, next);
                            }
                        } else {
                            g8Streak.set(c.id, 0);
                        }
                    } else {
                        g8Streak.set(c.id, 0);
                    }
                } else {
                    g8Streak.set(c.id, 0);
                }
            }

            // G3 & G5 courier tracking
            const activeCourierIds = new Set();
            for (const m of w.logistics.couriers) {
                activeCourierIds.add(m.id);
                if (!seenCouriers.has(m.id)) {
                    const g = w.generals[m.faction];
                    const staff = w.companies[g.company];
                    const gx = g.unit && g.unit.hp > 0 ? g.unit.x : staff?.x ?? m.x;
                    const gy = g.unit && g.unit.hp > 0 ? g.unit.y : staff?.y ?? m.y;
                    const targetC = w.companies[m.company];
                    const d = targetC ? Math.hypot(targetC.x - gx, targetC.y - gy) : 0;
                    if (d > g3MaxDispatchDist) g3MaxDispatchDist = d;
                    if (d > 3200 + 25) g3Over3200++;
                    seenCouriers.set(m.id, { spawnTick: w.tick, dispatchDist: d });
                }
            }
            if (w.logistics.delivered > prevDelivered) {
                for (const [id, info] of seenCouriers) {
                    if (!activeCourierIds.has(id)) {
                        courierDelaysFallback.push(w.tick - info.spawnTick);
                        seenCouriers.delete(id);
                    }
                }
                prevDelivered = w.logistics.delivered;
            } else {
                for (const id of [...seenCouriers.keys()]) {
                    if (!activeCourierIds.has(id)) seenCouriers.delete(id);
                }
            }

            // G4 general movement tracking
            for (const f of [0, 1]) {
                const g = w.generals[f];
                const staff = w.companies[g.company];
                if (!staff || staff.alive <= 0 || staff.status === 'gone') continue;
                const p = genPrev[f];
                if (p) genDist[f] += Math.hypot(staff.x - p.x, staff.y - p.y);
                genPrev[f] = { x: staff.x, y: staff.y };
                genSectors[f].add(sectorOf(staff.y, w.layout));
            }
        }

        // G9 K3 max frequency in any 1800-tick window per company
        let g9K3MaxPer1800 = 0;
        if (Array.isArray(w.aiLog)) {
            const byUnit = new Map();
            for (const entry of w.aiLog) {
                if (entry.action !== 'seek_terrain') continue;
                const k = `${entry.unitKind}:${entry.unitId}`;
                let arr = byUnit.get(k);
                if (!arr) { arr = []; byUnit.set(k, arr); }
                arr.push(entry.tick);
            }
            for (const arr of byUnit.values()) {
                arr.sort((a, b) => a - b);
                let l = 0;
                for (let r = 0; r < arr.length; r++) {
                    while (arr[r] - arr[l] >= 1800) l++;
                    if (r - l + 1 > g9K3MaxPer1800) g9K3MaxPer1800 = r - l + 1;
                }
            }
        }

        stepTimes.sort((a, b) => a - b);
        const stepP99Ms = stepTimes[Math.min(stepTimes.length - 1, Math.floor(stepTimes.length * 0.99))] ?? 0;
        const stepMeanMs = stepTimes.reduce((a, b) => a + b, 0) / Math.max(1, stepTimes.length);
        const hasCommandChain = Boolean(w.commandChain);
        const g5Delays = hasCommandChain && Array.isArray(w.commandChain.deliveryDelays)
            ? w.commandChain.deliveryDelays
            : courierDelaysFallback;
        const g4QueueWaits = hasCommandChain && Array.isArray(w.commandChain.queueWaits)
            ? w.commandChain.queueWaits
            : [];
        const jitter = w.jitter;

        return {
            seed,
            winner: w.winner,
            battleSec: (w.endTick > 0 ? w.endTick : w.tick) / 30,
            hasCommandChain,
            g1PassiveEpisodes,
            g2Triggers,
            g2Responded,
            g3Bypassed: hasCommandChain ? w.commandChain.bypassed : null,
            g3Over3200,
            g3MaxDispatchDist,
            g4Mobile: (genDist[0] >= 3000 && genSectors[0].size >= 2) || (genDist[1] >= 3000 && genSectors[1].size >= 2),
            g4MaxDist: Math.max(genDist[0], genDist[1]),
            g4GeneralDists: genDist,
            g4GeneralSectors: [genSectors[0].size, genSectors[1].size],
            g4QueueWaits,
            couriersDelivered: w.logistics.delivered,
            couriersLost: w.logistics.lost,
            g5Delays,
            g6Charges,
            g6CloseVolley,
            g6Fixed,
            g7Triggers,
            g7KneelOk,
            g7StandTriggers,
            g7StandOk,
            g8CongestionEpisodes,
            g9SquareLineFlips,
            g9QuickFlips,
            g9FlipsPerSec: jitter.flipsPerSec,
            g9TogglesPerSec: jitter.poseTogglesPerSec,
            g9K3MaxPer1800,
            stepMeanMs,
            stepP99Ms,
        };
    };

    for (const seed of workerData.seeds) {
        parentPort.postMessage(runSeed(seed, workerData.scale));
    }
}
