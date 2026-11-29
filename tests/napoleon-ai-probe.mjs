/**
 * R6-01 拿破仑级 AI 指挥验收探针（严格按任务书 R6-01 第 11 节口径）。
 *
 * 用法：
 *   SEEDS=24 SCALE=2400 node tests/napoleon-ai-probe.mjs [--out docs/shots/R6-AI/baseline.json]
 *   环境变量：
 *     SEEDS=24 (默认 24，种子取 (i+1)*7919, i=0..SEEDS-1)
 *     SCALE=2400 (默认 2400)
 *     JOBS=6 (worker 并发数)
 *     OUT=docs/shots/R6-AI/baseline.json (可选输出 JSON 路径，或用 --out)
 *     SKIP_A2=0 (设为 1 可跳过 A2 反事实二次跑，默认 0 即执行完整 A2)
 *
 * 统一基础口径（严禁擅改）：
 *   - 战区：按单位当前 y 坐标划分 sector = clamp(floor(y / (layout.height / 3)), 0, 2)，不用 c.sector。
 *   - 兵力值：步兵每人 1，骑兵每骑 1.5，火炮每门 10；只计存活、未溃散（status!=='rout' && status!=='gone'）、line!==5 的单位。
 *   - 局部兵力比 R(f, s) = 己方战区 s 兵力值 / max(1, 敌方战区 s 兵力值)（探针使用真实数据）。
 *   - 主攻开始时刻 T_main = aiLog 中该方 L1 进入主攻阶段（action==='phase:main_assault' || action==='main_assault'）的帧；
 *     阶段 0 基线尚无 aiLog 时，回退为 director.advanced[f] 首次变 true 的帧（并在 tMainSource 标明 baseline_fallback）。
 *   - 决定点战区 = T_main 时刻黑板 w.theaterIntent[f].mainEffort（基线回退 w.plans[f].mainEffort）。
 *   - 攻方局 = 开局（deployEnd 时）w.posture[f] === 'attack' 的一方（双方进攻则两方均计入）。
 *
 * 指标分子 / 分母定义：
 *   - A2 对敌情敏感（反事实测试）：
 *       分子 = 非雾天攻方局中，在 deployEnd 削弱守方战区 (origMainEffort+1)%3 内每连 35% 士兵（hp=0 并同步下调 peak/alive）后，
 *              第二次运行 T_main 时 mainEffort 等于该削弱战区的局数；
 *       分母 = 非雾天有效攻方局数（雾天局单列，不计入分母）。
 *   - A3 阶段切换有理由：
 *       patienceRatio = aiLog 中 L1 阶段切换（action.startsWith('phase:')）且 reasonType==='patience' 条数 / L1 阶段切换总条数；
 *       withDataRatio = 带非空 data 对象的条数 / L1 阶段切换总条数。
 *   - A4 守方反击时机正确：
 *       分子 = 守方发起全线反击时刻满足（真实数据：攻方在反击战区或全线平均士气 < 45，或攻方任一战区已失守）的局数；
 *       分母 = 发生守方全线反击的总次数。
 *   - B1 决定点集中：
 *       分子 = 攻方局中 T_main 时 R(f, mainEffort) >= 1.4 的局数；分母 = 进入 T_main 的攻方局数；同时报 R 均值。
 *   - B2 大炮群：
 *       分子 = 攻方局中 T_main 时，己方 >= 50% 可用火炮（hp>0 && crew>0 && !captured）位于决定点战区或在过去 600 帧内对决定点战区开过火的局数；
 *       分母 = 进入 T_main 且有可用火炮的攻方局数。
 *   - B3 牵制有效：
 *       对每个进入 T_main 的攻方局，在 [T_main, min(endTick, T_main+3000)] 每 30 帧采样：
 *       条件1：>= 60% 样本里牵制战区 feint 至少有 1 个己方步兵营处于对射（firingSince>=0 且目标在 RANGE.effective 内）；
 *       条件2：该时段己方在 feint 战区的阵亡数 <= mainEffort 战区阵亡数的 60%。
 *       分子 = 同时满足条件 1 和 2 的攻方局数；分母 = 进入 T_main 的攻方局数。
 *   - B4 预备队投向：
 *       validRatio = 预备队投入日志中（exploit 且目标战区为决定点或突破战区，或 plug 且投入时真实 R<0.7 或刚失守要点）的次数 / 预备队投入总次数；
 *       keptAtTMainRatio = T_main 时仍保留 >=1 个未投入预备营或近卫营的攻方局数 / 进入 T_main 的攻方局数。
 *   - B5 近卫时机：
 *       分子 = 近卫投入时刻满足真实条件（(R>=1.2 且该战区敌平均士气<50) 或己方该战区有效兵力<60%，且若在 T_main 前则必须为 plug）的次数；
 *       分母 = 近卫投入总次数。
 *   - C1 冲锋质量：
 *       分母 = 全部 w.assaultOrders 次数；
 *       badRate = (己方兵力/目标兵力 < 0.7 && 目标士气 >= 45 && !isFlankOrRear) / 总冲锋次数；
 *       unscreenedRate = (600px 内未溃散敌骑 >= 12 骑 && 800px 内无己方未溃散骑兵) / 总冲锋次数；
 *       successRate = (600 帧内目标溃散或减员 >= 25%) / 总冲锋次数。
 *   - C2 包抄：
 *       分子 = 至少发生 1 次几何独立核验有效包抄（己方营 A 对敌营 X isFlankOrRear 为真且正在开火或冲锋，同时另一己方营 B 正面对射 X）的局数；
 *       分母 = 总局数。
 *   - C3 后撤重整：
 *       avgPerBattle = 全部主动后撤次数（下令 rally 时未溃散、非战区失守/全军溃败） / 总局数；
 *       reengagedRate = 主动后撤后重新投入并再次开火的次数 / 总主动后撤次数。
 *   - C4 反斜面：
 *       在山脊归守方（layout.ridgeOwner === defender）的局中：
 *       hideRate = 敌方首发炮击后 600 帧时处于 behindCrest 的守方未交战一线步兵营数 / 该时刻守方未交战一线步兵营总数（及达标 >=50% 局占比）；
 *       returnRate = 敌步兵进入 900px 后 300 帧内回到可射击位置的反斜面营数 / 触发逼近的反斜面营总数。
 *   - C6 不抽搐：
 *       switchesPer1000 = 所有步兵营总动作切换次数 / (总活跃营帧数 / 1000)；
 *       oscillationViolations = 任一营在任意 1200 帧窗口内两动作 A<->B 来回切换 > 6 次的营次数。
 *   - D1 逼方阵 → 轰方阵：
 *       分子 = 至少发生 1 次（骑兵威慑致敌结方阵后 200 帧内，己方炮兵连以该方阵为 forced 并开火）的局数；分母 = 总局数。
 *   - D2 骑兵分配：
 *       overstackRate = 每 30 帧采样中存在同一非溃散目标被 >2 支己方骑兵中队同时冲锋（追击除外）的样本数 / 总有效采样数；
 *       reserveKeptBattleRate = 决战阶段前始终保留 >=25% 骑兵未投入攻击任务的阵营局数 / 有骑兵的阵营局数。
 *   - D3 追击：
 *       分子 = 敌战区失守且己方 3000px 内有可用骑兵（>=12 骑未溃散）时，300 帧内派出追击的事件数；
 *       分母 = 敌战区失守且己方有可用骑兵的总事件数。
 *   - F2 会战时长：24 局平均 endTick/30 秒（及分钟）、p50/min/max。
 *   - F5 性格分组统计：按 4 种将领性格统计冲锋次数均值、包抄次数均值、守方反斜面比例。
 */
import assert from 'node:assert/strict';
import {availableParallelism} from 'node:os';
import {mkdirSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {build} from 'esbuild';

const args = process.argv.slice(2);
function argValue(flag) {
    const idx = args.indexOf(flag);
    return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : undefined;
}

if (isMainThread) {
    const SEEDS = Number(process.env.SEEDS ?? 24);
    const SCALE = Number(process.env.SCALE ?? 2400);
    const JOBS = Number(process.env.JOBS ?? Math.min(6, availableParallelism()));
    const SKIP_A2 = process.env.SKIP_A2 === '1' || args.includes('--skip-a2');
    const OUT = argValue('--out') ?? process.env.OUT ?? '';

    assert.ok(Number.isInteger(SEEDS) && SEEDS > 0, 'SEEDS 必须为正整数');
    assert.ok(Number.isInteger(SCALE) && SCALE > 0, 'SCALE 必须为正整数');

    const bundle = await build({
        stdin: {
            contents: `
                export {SimWorld, TIMEOUT, PURSUIT} from './src/sim/world';
                export {behindCrest} from './src/sim/maps';
                export {RANGE} from './src/sim/scale';
                export {activeCompanies, isFlankOrRear} from './src/sim/battalion';
                export {dist} from './src/sim/combat';
                export {artillery as isArtillery, mounted as isMounted, lineTroop as isLineTroop, guard as isGuard} from './src/sim/units/abilities';
            `,
            resolveDir: process.cwd(),
        },
        bundle: true,
        write: false,
        platform: 'node',
        format: 'esm',
    });
    const source = bundle.outputFiles[0].text;
    const seeds = Array.from({length: SEEDS}, (_, i) => (i + 1) * 7919);
    const chunks = Array.from({length: Math.min(SEEDS, JOBS)}, () => []);
    seeds.forEach((s, i) => chunks[i % chunks.length].push(s));

    const t0 = Date.now();
    const battles = (await Promise.all(chunks.map(chunk => new Promise((res, rej) => {
        const w = new Worker(new URL(import.meta.url), {workerData: {source, seeds: chunk, scale: SCALE, skipA2: SKIP_A2}});
        const out = [];
        w.on('message', msg => { out.push(msg); });
        w.once('error', rej);
        w.once('exit', code => code ? rej(new Error('worker exit ' + code)) : res(out));
    })))).flat().sort((a, b) => a.seed - b.seed);

    const summary = aggregate(battles, {seeds: SEEDS, scale: SCALE, elapsedSec: +((Date.now() - t0) / 1000).toFixed(2), skipA2: SKIP_A2});
    const payload = {meta: summary.meta, metrics: summary.metrics, byTrait: summary.byTrait, battles};
    if (OUT) {
        const full = resolve(process.cwd(), OUT);
        mkdirSync(dirname(full), {recursive: true});
        writeFileSync(full, JSON.stringify(payload, null, 2), 'utf8');
    }
    console.log(JSON.stringify({meta: payload.meta, metrics: payload.metrics, byTrait: payload.byTrait}, null, 2));
} else {
    const mod = await import('data:text/javascript;base64,' + Buffer.from(workerData.source).toString('base64'));
    const {SimWorld, TIMEOUT, PURSUIT, behindCrest, RANGE, activeCompanies, isFlankOrRear, dist, isArtillery, isMounted, isLineTroop, isGuard} = mod;

    const sectorOfY = (y, h) => Math.min(2, Math.max(0, Math.floor(y / (h / 3))));
    const isFoot = c => isLineTroop(c) || isGuard(c);

    function unitStrength(c) {
        if (!c || c.alive <= 0 || c.status === 'rout' || c.status === 'gone' || c.line === 5) return 0;
        if (isArtillery(c)) return c.alive * 10;
        if (isMounted(c)) return c.alive * 1.5;
        return c.alive;
    }

    function sectorStrength(w, faction, sector) {
        let sum = 0;
        const h = w.layout.height;
        for (const c of w.companies) {
            if (c.faction === faction && sectorOfY(c.y, h) === sector) sum += unitStrength(c);
        }
        return sum;
    }

    function ratioR(w, faction, sector) {
        return sectorStrength(w, faction, sector) / Math.max(1, sectorStrength(w, 1 - faction, sector));
    }

    function sectorAvgMorale(w, faction, sector) {
        let sum = 0, cnt = 0;
        const h = w.layout.height;
        for (const c of w.companies) {
            if (c.faction === faction && c.line !== 5 && c.alive > 0 && c.status !== 'gone' && (sector < 0 || sectorOfY(c.y, h) === sector)) {
                sum += c.morale * c.alive;
                cnt += c.alive;
            }
        }
        return cnt > 0 ? sum / cnt : 0;
    }

    function sectorEffFraction(w, faction, sector) {
        let eff = 0, peak = 0;
        const h = w.layout.height;
        for (const c of w.companies) {
            if (c.faction === faction && c.line !== 5 && sectorOfY(c.y, h) === sector) {
                peak += c.peak;
                if (c.status !== 'rout' && c.status !== 'gone') eff += c.alive;
            }
        }
        return peak > 0 ? eff / peak : 1;
    }

    function getAiLog(w) {
        return Array.isArray(w.aiLog) ? w.aiLog : [];
    }

    function getMainEffort(w, f) {
        if (w.theaterIntent && w.theaterIntent[f] && typeof w.theaterIntent[f].mainEffort === 'number') {
            return w.theaterIntent[f].mainEffort;
        }
        return w.plans[f].mainEffort;
    }

    function getFeint(w, f) {
        if (w.theaterIntent && w.theaterIntent[f] && typeof w.theaterIntent[f].feint === 'number') {
            return w.theaterIntent[f].feint;
        }
        return w.plans[f].feint;
    }

    function detectTMain(w, f, seenLogStart) {
        const log = getAiLog(w);
        for (let i = seenLogStart; i < log.length; i++) {
            const e = log[i];
            if (e.faction === f && e.level === 'L1' && (e.action === 'phase:main_assault' || e.action === 'main_assault')) {
                return {tick: e.tick, source: 'aiLog', mainEffort: getMainEffort(w, f), feint: getFeint(w, f)};
            }
        }
        if (log.length === 0 && w.director?.advanced?.[f]) {
            return {tick: w.tick, source: 'baseline_fallback', mainEffort: getMainEffort(w, f), feint: getFeint(w, f)};
        }
        return null;
    }

    function detectDecisive(w, f, seenLogStart) {
        const log = getAiLog(w);
        for (let i = seenLogStart; i < log.length; i++) {
            const e = log[i];
            if (e.faction === f && e.level === 'L1' && (e.action === 'phase:decisive' || e.action === 'decisive')) {
                return e.tick;
            }
        }
        return -1;
    }

    function makeDetRng(seed) {
        let s = (seed >>> 0) || 1;
        return () => {
            s = (s + 0x6D2B79F5) >>> 0;
            let t = Math.imul(s ^ (s >>> 15), 1 | s);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    function runCounterfactualA2(scale, seed, attacker, origMainEffort) {
        const weakSector = (origMainEffort + 1) % 3;
        const defender = 1 - attacker;
        const w = new SimWorld(scale, seed);
        while (!w.ended && w.tick < w.deployEnd) w.step();
        if (w.ended) return {weakSector, secondMainEffort: -1, matched: false, tMain: -1};

        // 在 deployEnd 时削弱守方 weakSector 内每个连随机 35% 士兵，视为“本来就弱”
        const rng = makeDetRng(seed ^ (attacker ? 0x51a251a2 : 0xa2a2a2a2));
        const h = w.layout.height;
        for (const c of w.companies) {
            if (c.faction !== defender || c.line === 5 || c.alive <= 0) continue;
            if (sectorOfY(c.y, h) !== weakSector) continue;
            const liveUnits = c.members.filter(u => u.hp > 0);
            const removeN = Math.round(liveUnits.length * 0.35);
            if (removeN <= 0) continue;
            // Fisher-Yates 洗牌前 removeN 个
            for (let i = 0; i < removeN; i++) {
                const j = i + Math.floor(rng() * (liveUnits.length - i));
                const tmp = liveUnits[i]; liveUnits[i] = liveUnits[j]; liveUnits[j] = tmp;
                const u = liveUnits[i];
                u.hp = 0; u.moving = false; u.vx = 0; u.vy = 0;
                c.ammo = Math.max(0, c.ammo - u.ammo);
                u.ammo = 0;
                c.alive = Math.max(0, c.alive - 1);
                c.peak = Math.max(1, c.peak - 1);
                w.alive[defender] = Math.max(0, w.alive[defender] - 1);
                w.start[defender] = Math.max(0, w.start[defender] - 1);
            }
        }
        for (const b of w.battalions) {
            if (b.faction === defender) {
                b.initialAmmo = b.companies.reduce((s, id) => s + (w.companies[id]?.ammo ?? 0), 0);
            }
        }
        w.hash.rebuild(w.units);

        // 重置开局主攻方向选择只在运行时生效；继续推进到攻方 T_main
        const maxTick = w.deployEnd + 14000;
        let tMainInfo = null;
        let logIdx = getAiLog(w).length;
        while (!w.ended && w.tick < maxTick) {
            w.step();
            const curLog = getAiLog(w);
            if (!tMainInfo) {
                tMainInfo = detectTMain(w, attacker, logIdx);
            }
            logIdx = curLog.length;
            if (tMainInfo) break;
        }
        const secondMainEffort = tMainInfo ? tMainInfo.mainEffort : getMainEffort(w, attacker);
        return {weakSector, secondMainEffort, matched: secondMainEffort === weakSector, tMain: tMainInfo ? tMainInfo.tick : -1};
    }

    function runBattle(scale, seed, skipA2) {
        const w = new SimWorld(scale, seed);
        const h = w.layout.height;
        const initPosture = [...w.posture];
        const traits = [w.generals[0].trait, w.generals[1].trait];
        const weather = w.weather;
        const ridgeOwner = w.layout.ridgeOwner;

        const tMain = [null, null]; // {tick, source, mainEffort, feint, R, b2FocusRatio, b2Pass, keptReserve}
        const tDecisive = [-1, -1];
        const gunLastFire = new Map(); // unitId -> {tick, sector}
        const feintSamples = [[0, 0], [0, 0]]; // [active, total]
        const feintWindowLosses = [[0, 0, 0], [0, 0, 0]]; // faction -> sector losses in [T_main, T_main+3000]

        let prevLogLen = 0;
        let prevAssaultLen = 0;
        const prevLostSectors = [[false, false, false], [false, false, false]];
        const prevGuardCommitted = new Set();
        const prevReserveCommitted = new Set();
        const prevOrderByBat = new Map();
        const prevFormationByComp = new Map();
        const prevPosture = [...w.posture];

        // 指标收集器
        const counterattacks = []; // {faction, tick, valid, attackerMorale, attackerSectorLost}
        const reserveCommits = []; // {faction, tick, kind, sector, valid, R}
        const guardCommits = []; // {faction, tick, kind, sector, beforeTMain, valid, R, enemyMorale, ownEffFrac}
        const assaults = []; // {faction, tick, bad, unscreened, checkAt, tBatId, tCompId, startAlive, succeeded, done}
        const flankPairs = [new Set(), new Set()]; // per faction unique "batId->enemyBatId"
        const activeRetreats = []; // {faction, tick, unitKind, unitId, reengaged, startVolleys, batId, compIds}
        const batSwitches = new Map(); // batId -> {lastAction, history: [{tick, action}], activeTicks}
        const squareEvents = []; // {tick, attacker, targetCompId, targetBatId, bombarded}
        let d2Samples = 0, d2OverstackedSamples = 0;
        const d2MinReserveFrac = [1, 1];
        const d2HadCav = [false, false];
        const d3Events = []; // {tick, pursuer, sector, deadline, pursued}

        // C4 反斜面跟踪
        let firstEnemyCannonTick = -1;
        let c4CheckedHide = false;
        let c4HideTotal = 0, c4HideCount = 0;
        const c4HiddenBats = new Map(); // batId -> {approachTick: -1, returned: false, done: false}
        const defenderSide = ridgeOwner >= 0 && initPosture[ridgeOwner] === 'defend' ? ridgeOwner : -1;

        // 初始记录
        for (const c of w.companies) prevFormationByComp.set(c.id, c.formation);

        while (!w.ended && w.tick <= TIMEOUT + PURSUIT) {
            w.step();

            // 1. 监听本帧事件：炮兵开火（B2/C4/D1）、阵亡（B3）
            for (const ev of w.events) {
                if (ev.type === 'fire' && ev.kind === 'field_cannon') {
                    const gun = w.units[ev.unitId];
                    const comp = gun ? w.companies[gun.company] : null;
                    if (gun && comp) {
                        let targetSec = -1;
                        let targetCompId = -1;
                        // 优先查刚发射的弹道落点，其次 aimTarget / forced / target
                        const recentRound = w.rounds.find(r => r.gun === gun && r.age === 0);
                        if (recentRound) {
                            targetSec = sectorOfY(recentRound.ty, h);
                        }
                        if (gun.aimTarget >= 0 && w.companies[gun.aimTarget]) {
                            targetCompId = gun.aimTarget;
                            if (targetSec < 0) targetSec = sectorOfY(w.companies[gun.aimTarget].y, h);
                        } else if (comp.forced >= 0 && w.companies[comp.forced]) {
                            targetCompId = comp.forced;
                            if (targetSec < 0) targetSec = sectorOfY(w.companies[comp.forced].y, h);
                        } else if (comp.target >= 0 && w.companies[comp.target]) {
                            targetCompId = comp.target;
                            if (targetSec < 0) targetSec = sectorOfY(w.companies[comp.target].y, h);
                        }
                        if (targetSec >= 0) gunLastFire.set(gun.id, {tick: w.tick, sector: targetSec, targetCompId});
                        if (defenderSide >= 0 && ev.faction !== defenderSide && firstEnemyCannonTick < 0) {
                            firstEnemyCannonTick = w.tick;
                        }
                        // D1：检查是否轰击被逼结阵的方阵
                        if (comp.forced >= 0) {
                            for (const sq of squareEvents) {
                                if (sq.bombarded || sq.attacker !== comp.faction || w.tick - sq.tick > 200) continue;
                                const fc = w.companies[comp.forced];
                                if (comp.forced === sq.targetCompId || (sq.targetBatId >= 0 && fc && fc.battalion === sq.targetBatId && fc.formation === 'square')) {
                                    sq.bombarded = true;
                                }
                            }
                        }
                    }
                } else if (ev.type === 'death') {
                    const f = ev.faction;
                    const tm = tMain[f];
                    if (tm && w.tick >= tm.tick && w.tick <= tm.tick + 3000) {
                        feintWindowLosses[f][sectorOfY(ev.y, h)]++;
                    }
                }
            }

            const log = getAiLog(w);

            // 2. 检测 T_main 与 T_decisive（两方）
            for (const f of [0, 1]) {
                if (initPosture[f] === 'attack' && !tMain[f] && w.tick > w.deployEnd) {
                    const found = detectTMain(w, f, prevLogLen);
                    if (found) {
                        const me = found.mainEffort;
                        const R = ratioR(w, f, me);
                        // B2 大炮群统计
                        let totalGuns = 0, focusedGuns = 0;
                        for (const c of w.companies) {
                            if (c.faction !== f || !isArtillery(c) || c.alive <= 0 || c.status === 'rout' || c.status === 'gone') continue;
                            const inMe = sectorOfY(c.y, h) === me;
                            for (const g of c.members) {
                                if (g.hp <= 0 || g.crew <= 0 || g.captured) continue;
                                totalGuns++;
                                const last = gunLastFire.get(g.id);
                                if (inMe || (last && w.tick - last.tick <= 600 && last.sector === me)) focusedGuns++;
                            }
                        }
                        const b2Ratio = totalGuns > 0 ? focusedGuns / totalGuns : null;
                        // B4 T_main 时是否保留 >= 1 个未投入预备营或近卫营
                        const keptReserve = w.battalions.some(b =>
                            b.faction === f && (b.line === 1 || b.line === 2 || b.kind === 'guard_grenadier') &&
                            b.order === 'reserve' && activeCompanies(w, b).length > 0
                        );
                        tMain[f] = {
                            tick: found.tick,
                            source: found.source,
                            mainEffort: me,
                            feint: found.feint,
                            R,
                            totalGuns,
                            focusedGuns,
                            b2Ratio,
                            b2Pass: b2Ratio !== null ? b2Ratio >= 0.5 : null,
                            keptReserve,
                        };
                    }
                }
                if (tDecisive[f] < 0) {
                    const td = detectDecisive(w, f, prevLogLen);
                    if (td >= 0) tDecisive[f] = td;
                }
            }

            // 3. 解析新增 aiLog（A4 守方反击 / B4 预备队 / B5 近卫 / C3 主动后撤 / C6 动作切换）
            for (let i = prevLogLen; i < log.length; i++) {
                const e = log[i];
                if (e.level === 'L1') {
                    if (e.action === 'counterattack' || e.action === 'phase:counterattack') {
                        const enemy = 1 - e.faction;
                        const sec = typeof e.data?.sector === 'number' ? e.data.sector : -1;
                        const mor = sectorAvgMorale(w, enemy, sec);
                        const lost = w.lostSectors[enemy].some(Boolean);
                        counterattacks.push({faction: e.faction, tick: e.tick, valid: mor < 45 || lost, attackerMorale: mor, attackerSectorLost: lost});
                    } else if (e.action === 'commit_reserve_exploit' || e.action === 'commit_reserve_plug' || e.action === 'commit_reserve') {
                        const kind = e.action === 'commit_reserve_exploit' ? 'exploit' : e.action === 'commit_reserve_plug' ? 'plug' : (e.data?.kind ?? 'unknown');
                        const sec = typeof e.data?.sector === 'number' ? e.data.sector : getMainEffort(w, e.faction);
                        const R = ratioR(w, e.faction, sec);
                        const enemy = 1 - e.faction;
                        const enemyBrokenInSec = w.lostSectors[enemy][sec] || w.battalions.some(eb => eb.faction === enemy && sectorOfY(eb.y, h) === sec && eb.companies.some(cid => w.companies[cid]?.status === 'rout'));
                        const lostObj = w.layout.objectives.some(o => o.sector === sec && o.owner !== e.faction);
                        const valid = kind === 'exploit'
                            ? (sec === getMainEffort(w, e.faction) || enemyBrokenInSec || R >= 1.3)
                            : kind === 'plug'
                                ? (R < 0.7 || lostObj)
                                : false;
                        reserveCommits.push({faction: e.faction, tick: e.tick, kind, sector: sec, valid, R});
                        if (e.unitKind === 'battalion' && e.unitId >= 0) prevReserveCommitted.add(e.unitId);
                    } else if (e.action === 'commit_guard' || e.action === 'commit_guard_exploit' || e.action === 'commit_guard_plug') {
                        const kind = e.action === 'commit_guard_plug' ? 'plug' : (e.data?.kind ?? 'exploit');
                        const sec = typeof e.data?.sector === 'number' ? e.data.sector : getMainEffort(w, e.faction);
                        const R = ratioR(w, e.faction, sec);
                        const enemyMor = sectorAvgMorale(w, 1 - e.faction, sec);
                        const ownEff = sectorEffFraction(w, e.faction, sec);
                        const beforeTMain = initPosture[e.faction] === 'attack' && (!tMain[e.faction] || e.tick < tMain[e.faction].tick);
                        const condOk = (R >= 1.2 && enemyMor < 50) || ownEff < 0.6;
                        const valid = condOk && (!beforeTMain || kind === 'plug');
                        guardCommits.push({faction: e.faction, tick: e.tick, kind, sector: sec, beforeTMain, valid, R, enemyMorale: enemyMor, ownEffFrac: ownEff});
                        if (e.unitKind === 'battalion' && e.unitId >= 0) prevGuardCommitted.add(e.unitId);
                    }
                } else if (e.level === 'L2' && e.unitKind === 'battalion' && e.unitId >= 0) {
                    let rec = batSwitches.get(e.unitId);
                    if (!rec) { rec = {lastAction: null, history: [], activeTicks: 0}; batSwitches.set(e.unitId, rec); }
                    if (rec.lastAction !== null && rec.lastAction !== e.action) {
                        rec.history.push({tick: e.tick, from: rec.lastAction, to: e.action});
                    }
                    rec.lastAction = e.action;
                    if (e.action === 'retreat_rally') {
                        const b = w.battalions[e.unitId];
                        if (b) {
                            const comps = activeCompanies(w, b);
                            if (comps.length > 0) {
                                activeRetreats.push({
                                    faction: e.faction, tick: e.tick, unitKind: 'battalion', unitId: b.id,
                                    reengaged: false, startVolleys: comps.reduce((s, c) => s + c.volleys, 0),
                                    batId: b.id, compIds: [...b.companies]
                                });
                            }
                        }
                    }
                }
            }
            prevLogLen = log.length;

            // 3b. 基线回退检测（无 aiLog 时）：守方反击、近卫/预备队投入、主动后撤
            if (log.length === 0) {
                for (const f of [0, 1]) {
                    if (prevPosture[f] === 'defend' && w.posture[f] === 'attack') {
                        const enemy = 1 - f;
                        const mor = sectorAvgMorale(w, enemy, -1);
                        const lost = w.lostSectors[enemy].some(Boolean);
                        counterattacks.push({faction: f, tick: w.tick, valid: mor < 45 || lost, attackerMorale: mor, attackerSectorLost: lost});
                    }
                    prevPosture[f] = w.posture[f];
                }
                for (const b of w.battalions) {
                    const comps = activeCompanies(w, b);
                    if (!comps.length) continue;
                    const prevOrd = prevOrderByBat.get(b.id);
                    if (prevOrd !== undefined && prevOrd !== b.order) {
                        if (prevOrd === 'reserve' && (b.order === 'advance' || b.order === 'assault')) {
                            const sec = sectorOfY(b.y, h);
                            const R = ratioR(w, b.faction, sec);
                            if (b.kind === 'guard_grenadier' || b.line === 2) {
                                if (!prevGuardCommitted.has(b.id)) {
                                    prevGuardCommitted.add(b.id);
                                    const enemyMor = sectorAvgMorale(w, 1 - b.faction, sec);
                                    const ownEff = sectorEffFraction(w, b.faction, sec);
                                    const beforeTMain = initPosture[b.faction] === 'attack' && (!tMain[b.faction] || w.tick < tMain[b.faction].tick);
                                    const condOk = (R >= 1.2 && enemyMor < 50) || ownEff < 0.6;
                                    guardCommits.push({faction: b.faction, tick: w.tick, kind: 'unknown', sector: sec, beforeTMain, valid: condOk && !beforeTMain, R, enemyMorale: enemyMor, ownEffFrac: ownEff});
                                }
                            } else if (!prevReserveCommitted.has(b.id)) {
                                prevReserveCommitted.add(b.id);
                                reserveCommits.push({faction: b.faction, tick: w.tick, kind: 'unknown', sector: sec, valid: false, R});
                            }
                        }
                        if (b.order === 'rally' && !w.broken[b.faction] && !w.lostSectors[b.faction][b.sector]) {
                            activeRetreats.push({
                                faction: b.faction, tick: w.tick, unitKind: 'battalion', unitId: b.id,
                                reengaged: false, startVolleys: comps.reduce((s, c) => s + c.volleys, 0),
                                batId: b.id, compIds: [...b.companies]
                            });
                        }
                        // 基线 C6 动作切换按 order 变化
                        let rec = batSwitches.get(b.id);
                        if (!rec) { rec = {lastAction: prevOrd, history: [], activeTicks: 0}; batSwitches.set(b.id, rec); }
                        rec.history.push({tick: w.tick, from: prevOrd, to: b.order});
                        rec.lastAction = b.order;
                    }
                    prevOrderByBat.set(b.id, b.order);
                }
            }

            // 4. C1：监听新增冲锋命令
            for (let i = prevAssaultLen; i < w.assaultOrders.length; i++) {
                const ao = w.assaultOrders[i];
                const b = ao.battalion >= 0 ? w.battalions[ao.battalion] : null;
                const c = w.companies[ao.company];
                if (!c) continue;
                const f = c.faction;
                const attackerPos = b ?? c;
                const ownAlive = b ? activeCompanies(w, b).reduce((s, m) => s + m.alive, 0) : c.alive;
                const tCompId = b && b.targetCompany >= 0 ? b.targetCompany : (c.forced >= 0 ? c.forced : c.target);
                const tComp = tCompId >= 0 ? w.companies[tCompId] : null;
                const tBat = (b && b.target >= 0) ? w.battalions[b.target] : (tComp && tComp.battalion >= 0 ? w.battalions[tComp.battalion] : null);
                if (!tComp) continue;
                const tComps = tBat ? activeCompanies(w, tBat) : (tComp.alive > 0 && tComp.status !== 'gone' ? [tComp] : []);
                const tAlive = tComps.reduce((s, m) => s + m.alive, 0);
                const tMorale = tAlive > 0 ? tComps.reduce((s, m) => s + m.morale * m.alive, 0) / tAlive : 0;
                const tHeading = (tBat && tComps.length > 0) ? tBat : tComp;
                const flankOrRear = isFlankOrRear(attackerPos, tHeading);
                const bad = (ownAlive / Math.max(1, tAlive) < 0.7) && tMorale >= 45 && !flankOrRear;

                let enemyCavNear = 0;
                let ownCavNear = false;
                for (const o of w.companies) {
                    if (!isMounted(o) || o.line === 5 || o.alive <= 0 || o.status === 'rout' || o.status === 'gone') continue;
                    const d = dist(attackerPos, o);
                    if (o.faction !== f && d <= 600) enemyCavNear += o.alive;
                    if (o.faction === f && d <= 800) ownCavNear = true;
                }
                const unscreened = enemyCavNear >= 12 && !ownCavNear;
                assaults.push({
                    faction: f, tick: w.tick, bad, unscreened,
                    checkAt: w.tick + 600, tBatId: tBat?.id ?? -1, tCompId: tComp.id,
                    startAlive: Math.max(1, tAlive), succeeded: false, done: false
                });
            }
            prevAssaultLen = w.assaultOrders.length;

            // 5. D1：检测新结方阵（由敌骑威慑引发）
            for (const c of w.companies) {
                const prevForm = prevFormationByComp.get(c.id);
                if (prevForm !== 'square' && c.formation === 'square' && c.alive > 0 && c.status !== 'rout' && c.status !== 'gone') {
                    const attacker = 1 - c.faction;
                    const cavNear = w.companies.some(hComp =>
                        hComp.faction === attacker && isMounted(hComp) && hComp.line !== 5 &&
                        hComp.alive > 0 && hComp.status !== 'rout' && hComp.status !== 'gone' &&
                        dist(hComp, c) <= 650
                    );
                    if (cavNear) {
                        squareEvents.push({tick: w.tick, attacker, targetCompId: c.id, targetBatId: c.battalion, bombarded: false});
                    }
                }
                prevFormationByComp.set(c.id, c.formation);
            }

            // 6. D3：检测敌战区失守
            for (const loser of [0, 1]) {
                for (const sec of [0, 1, 2]) {
                    if (!prevLostSectors[loser][sec] && w.lostSectors[loser][sec]) {
                        prevLostSectors[loser][sec] = true;
                        const pursuer = 1 - loser;
                        const secCenter = {x: w.layout.width * 0.5, y: (sec + 0.5) * h / 3};
                        const hasCav = w.companies.some(c =>
                            c.faction === pursuer && isMounted(c) && c.line !== 5 && c.alive >= 12 &&
                            c.status !== 'rout' && c.status !== 'gone' &&
                            (dist(c, secCenter) <= 3000 || w.companies.some(e => e.faction === loser && e.alive > 0 && sectorOfY(e.y, h) === sec && dist(c, e) <= 3000))
                        );
                        if (hasCav) {
                            d3Events.push({tick: w.tick, pursuer, sector: sec, deadline: w.tick + 300, pursued: false});
                        }
                    }
                }
            }
            for (const ev of d3Events) {
                if (ev.pursued || w.tick > ev.deadline) continue;
                const pursuing = w.companies.some(c =>
                    c.faction === ev.pursuer && isMounted(c) && c.line !== 5 && c.alive > 0 &&
                    c.status !== 'rout' && c.status !== 'gone' &&
                    (c.cavTask === 'pursue' || c.chargePhase === 'pursue' || (c.order === 'charge' && c.forced >= 0 && w.companies[c.forced]?.status === 'rout'))
                );
                if (pursuing) ev.pursued = true;
            }

            // 7. C4：反斜面检验
            if (defenderSide >= 0 && firstEnemyCannonTick >= 0) {
                if (!c4CheckedHide && w.tick >= firstEnemyCannonTick + 600) {
                    c4CheckedHide = true;
                    const attacker = 1 - defenderSide;
                    for (const b of w.battalions) {
                        if (b.faction !== defenderSide || b.line !== 0) continue;
                        const comps = activeCompanies(w, b);
                        if (!comps.length) continue;
                        const engaged = comps.some(c => c.engaged);
                        const enemyFootClose = w.companies.some(e => e.faction === attacker && isFoot(e) && e.alive > 0 && e.status !== 'rout' && e.status !== 'gone' && dist(b, e) < 1200);
                        if (engaged || enemyFootClose) continue;
                        c4HideTotal++;
                        if (behindCrest(b.x, b.y, defenderSide)) {
                            c4HideCount++;
                            c4HiddenBats.set(b.id, {approachTick: -1, returned: false, done: false});
                        }
                    }
                }
                if (c4HiddenBats.size > 0 && w.tick % 15 === 0) {
                    const attacker = 1 - defenderSide;
                    for (const [bid, st] of c4HiddenBats) {
                        if (st.done) continue;
                        const b = w.battalions[bid];
                        if (!b || !activeCompanies(w, b).length) { st.done = true; continue; }
                        if (st.approachTick < 0) {
                            const near = w.companies.some(e => e.faction === attacker && isFoot(e) && e.alive > 0 && e.status !== 'rout' && e.status !== 'gone' && dist(b, e) <= 900);
                            if (near) st.approachTick = w.tick;
                        } else {
                            const backUp = !behindCrest(b.x, b.y, defenderSide) || b.firingSince >= st.approachTick;
                            if (backUp) { st.returned = true; st.done = true; }
                            else if (w.tick >= st.approachTick + 300) { st.done = true; }
                        }
                    }
                }
            }

            // 8. 每 30 帧采样：B3 牵制、C1 冲锋追踪、C2 包抄、C3 重整返场、C6 活跃帧、D2 骑兵分配
            if (w.tick > w.deployEnd && w.tick % 30 === 0) {
                // B3 牵制对射采样
                for (const f of [0, 1]) {
                    const tm = tMain[f];
                    if (tm && w.tick >= tm.tick && w.tick <= tm.tick + 3000) {
                        feintSamples[f][1]++;
                        const feintSec = tm.feint;
                        const activePin = w.battalions.some(b => {
                            if (b.faction !== f || sectorOfY(b.y, h) !== feintSec || b.firingSince < 0) return false;
                            if (!activeCompanies(w, b).length) return false;
                            const tgt = b.target >= 0 ? w.battalions[b.target] : (b.targetCompany >= 0 ? w.companies[b.targetCompany] : null);
                            return tgt ? dist(b, tgt) <= RANGE.effective : false;
                        });
                        if (activePin) feintSamples[f][0]++;
                    }
                }

                // C1 冲锋 600 帧结果追踪
                for (const a of assaults) {
                    if (a.done) continue;
                    const tBat = a.tBatId >= 0 ? w.battalions[a.tBatId] : null;
                    const tComp = a.tCompId >= 0 ? w.companies[a.tCompId] : null;
                    const curComps = tBat ? activeCompanies(w, tBat) : (tComp && tComp.alive > 0 && tComp.status !== 'rout' && tComp.status !== 'gone' ? [tComp] : []);
                    const curAlive = curComps.reduce((s, c) => s + c.alive, 0);
                    if (curComps.length === 0 || (a.startAlive - curAlive) / a.startAlive >= 0.25) {
                        a.succeeded = true; a.done = true;
                    } else if (w.tick >= a.checkAt) {
                        a.done = true;
                    }
                }

                // C2 包抄几何核验
                for (const f of [0, 1]) {
                    const ownBats = w.battalions.filter(b => b.faction === f && activeCompanies(w, b).length > 0);
                    const enemyBats = w.battalions.filter(eb => eb.faction !== f && activeCompanies(w, eb).length > 0);
                    for (const eb of enemyBats) {
                        const frontPinners = ownBats.filter(b =>
                            b.firingSince >= 0 &&
                            (b.target === eb.id || (b.targetCompany >= 0 && eb.companies.includes(b.targetCompany))) &&
                            dist(b, eb) <= RANGE.effective + 120 &&
                            !isFlankOrRear(b, eb)
                        );
                        if (!frontPinners.length) continue;
                        for (const fl of ownBats) {
                            if (frontPinners.length === 1 && frontPinners[0].id === fl.id) continue;
                            const targetingEb = fl.target === eb.id || (fl.targetCompany >= 0 && eb.companies.includes(fl.targetCompany));
                            if (!targetingEb) continue;
                            const firingOrCharging = (fl.firingSince >= 0 && dist(fl, eb) <= RANGE.effective + 120) || fl.order === 'assault';
                            if (firingOrCharging && isFlankOrRear(fl, eb)) {
                                flankPairs[f].add(`${fl.id}->${eb.id}`);
                            }
                        }
                    }
                }

                // C3 主动后撤后是否重新投入开火
                for (const r of activeRetreats) {
                    if (r.reengaged || w.tick < r.tick + 90) continue;
                    const curVolleys = r.compIds.reduce((s, id) => s + (w.companies[id]?.volleys ?? 0), 0);
                    const b = r.batId >= 0 ? w.battalions[r.batId] : null;
                    if (curVolleys > r.startVolleys && (!b || b.order !== 'rally')) {
                        r.reengaged = true;
                    }
                }

                // C6 活跃步兵营帧数累计
                for (const b of w.battalions) {
                    if (activeCompanies(w, b).length > 0) {
                        let rec = batSwitches.get(b.id);
                        if (!rec) { rec = {lastAction: null, history: [], activeTicks: 0}; batSwitches.set(b.id, rec); }
                        rec.activeTicks += 30;
                    }
                }

                // D2 骑兵分配与预备队保留
                for (const f of [0, 1]) {
                    const cavs = w.companies.filter(c => c.faction === f && isMounted(c) && c.line !== 5 && c.alive > 0 && c.status !== 'rout' && c.status !== 'gone');
                    if (!cavs.length) continue;
                    d2HadCav[f] = true;
                    d2Samples++;
                    const targetCounts = new Map();
                    let totalRiders = 0, reserveRiders = 0;
                    for (const c of cavs) {
                        totalRiders += c.alive;
                        const isAttacking = c.order === 'charge' || c.cavTask === 'flank' || c.cavTask === 'battery' || c.cavTask === 'counter' || c.cavTask === 'pursue' || c.cavTask === 'threaten';
                        if (!isAttacking || c.cavTask === 'screen' || c.cavTask === 'none') reserveRiders += c.alive;
                        if (c.order === 'charge' && c.cavTask !== 'pursue' && c.chargePhase !== 'pursue' && c.forced >= 0) {
                            const tgt = w.companies[c.forced];
                            if (tgt && tgt.status !== 'rout') {
                                const key = tgt.battalion >= 0 ? `b:${tgt.battalion}` : `c:${tgt.id}`;
                                targetCounts.set(key, (targetCounts.get(key) ?? 0) + 1);
                            }
                        }
                    }
                    if ([...targetCounts.values()].some(v => v > 2)) d2OverstackedSamples++;
                    const beforeDecisive = tDecisive[f] < 0 && (!tMain[f] || w.tick < tMain[f].tick + 4500);
                    if (beforeDecisive && totalRiders > 0) {
                        const frac = reserveRiders / totalRiders;
                        if (frac < d2MinReserveFrac[f]) d2MinReserveFrac[f] = frac;
                    }
                }
            }
        }

        // 结算尚未到期的冲锋
        for (const a of assaults) {
            if (a.done) continue;
            const tBat = a.tBatId >= 0 ? w.battalions[a.tBatId] : null;
            const tComp = a.tCompId >= 0 ? w.companies[a.tCompId] : null;
            const curComps = tBat ? activeCompanies(w, tBat) : (tComp && tComp.alive > 0 && tComp.status !== 'rout' && tComp.status !== 'gone' ? [tComp] : []);
            const curAlive = curComps.reduce((s, c) => s + c.alive, 0);
            if (curComps.length === 0 || (a.startAlive - curAlive) / a.startAlive >= 0.25) a.succeeded = true;
            a.done = true;
        }

        // A3 统计
        const log = getAiLog(w);
        const phaseSwitches = log.filter(e => e.level === 'L1' && typeof e.action === 'string' && e.action.startsWith('phase:'));
        const a3Total = phaseSwitches.length;
        const a3Patience = phaseSwitches.filter(e => e.reasonType === 'patience').length;
        const a3WithData = phaseSwitches.filter(e => e.data && typeof e.data === 'object' && Object.keys(e.data).length > 0).length;

        // C6 统计：每 1000 帧切换次数 + 1200 帧内两动作来回切换 > 6 次
        let totalSwitches = 0, totalActiveBatTicks = 0, oscillationViolations = 0;
        for (const rec of batSwitches.values()) {
            totalSwitches += rec.history.length;
            totalActiveBatTicks += rec.activeTicks;
            // 检查任意 1200 帧窗口内是否有同一无序动作对来回切换 > 6 次
            let violated = false;
            for (let i = 0; i < rec.history.length && !violated; i++) {
                const startTick = rec.history[i].tick;
                const pairCounts = new Map();
                for (let j = i; j < rec.history.length && rec.history[j].tick - startTick <= 1200; j++) {
                    const a = rec.history[j].from, b = rec.history[j].to;
                    const key = a < b ? `${a}<->${b}` : `${b}<->${a}`;
                    const cnt = (pairCounts.get(key) ?? 0) + 1;
                    pairCounts.set(key, cnt);
                    if (cnt > 6) { violated = true; break; }
                }
            }
            if (violated) oscillationViolations++;
        }

        // A2 反事实测试
        const a2Results = [];
        if (!skipA2) {
            for (const f of [0, 1]) {
                if (initPosture[f] !== 'attack') continue;
                const origMe = tMain[f]?.mainEffort ?? w.plans[f].mainEffort;
                const res = runCounterfactualA2(scale, seed, f, origMe);
                a2Results.push({faction: f, fog: weather === 'fog', origMainEffort: origMe, ...res});
            }
        }

        // 整理攻方局 B1/B2/B3/B4
        const attackerSides = [];
        for (const f of [0, 1]) {
            if (initPosture[f] !== 'attack') continue;
            const tm = tMain[f];
            const feintAct = feintSamples[f][0], feintTot = feintSamples[f][1];
            const feintLoss = tm ? feintWindowLosses[f][tm.feint] : 0;
            const mainLoss = tm ? feintWindowLosses[f][tm.mainEffort] : 0;
            const b3PinOk = feintTot > 0 && feintAct / feintTot >= 0.6;
            const b3LossOk = feintLoss <= mainLoss * 0.6;
            attackerSides.push({
                faction: f,
                trait: traits[f],
                tMain: tm,
                b3: {feintAct, feintTot, feintLoss, mainLoss, pass: !!tm && b3PinOk && b3LossOk},
            });
        }

        // C4 反斜面汇总
        const c4Approached = [...c4HiddenBats.values()].filter(v => v.approachTick >= 0);
        const c4Returned = c4Approached.filter(v => v.returned).length;

        return {
            seed,
            weather,
            winner: w.winner,
            endTick: w.endTick >= 0 ? w.endTick : w.tick,
            durationSec: +((w.endTick >= 0 ? w.endTick : w.tick) / 30).toFixed(1),
            initPosture,
            traits,
            ridgeOwner,
            defenderSide,
            a2Results,
            a3: {total: a3Total, patience: a3Patience, withData: a3WithData},
            a4: counterattacks,
            attackerSides,
            b4ReserveCommits: reserveCommits,
            b5GuardCommits: guardCommits,
            c1: {
                total: assaults.length,
                bad: assaults.filter(a => a.bad).length,
                unscreened: assaults.filter(a => a.unscreened).length,
                succeeded: assaults.filter(a => a.succeeded).length,
                byFaction: [0, 1].map(f => assaults.filter(a => a.faction === f).length),
            },
            c2: {
                count: flankPairs[0].size + flankPairs[1].size,
                byFaction: [flankPairs[0].size, flankPairs[1].size],
            },
            c3: {
                total: activeRetreats.length,
                reengaged: activeRetreats.filter(r => r.reengaged).length,
            },
            c4: {
                applicable: defenderSide >= 0 && c4CheckedHide && c4HideTotal > 0,
                hideCount: c4HideCount,
                hideTotal: c4HideTotal,
                approached: c4Approached.length,
                returned: c4Returned,
            },
            c6: {
                switches: totalSwitches,
                activeBatTicks: totalActiveBatTicks,
                oscillationViolations,
            },
            d1: {
                squareEvents: squareEvents.length,
                bombarded: squareEvents.filter(s => s.bombarded).length,
            },
            d2: {
                samples: d2Samples,
                overstacked: d2OverstackedSamples,
                hadCav: d2HadCav,
                minReserveFrac: d2MinReserveFrac,
            },
            d3: {
                events: d3Events.length,
                pursued: d3Events.filter(e => e.pursued).length,
            },
        };
    }

    for (const seed of workerData.seeds) {
        parentPort.postMessage(runBattle(workerData.scale, seed, workerData.skipA2));
    }
}

function pct(num, den) {
    return den > 0 ? +(num / den * 100).toFixed(2) : null;
}
function avg(arr) {
    return arr.length ? +(arr.reduce((s, v) => s + v, 0) / arr.length).toFixed(3) : null;
}
function median(arr) {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return +(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2).toFixed(3);
}

function aggregate(battles, meta) {
    const n = battles.length;
    const allAttackers = battles.flatMap(b => b.attackerSides);
    const validAttackers = allAttackers.filter(a => a.tMain !== null);

    // A2
    const allA2 = battles.flatMap(b => b.a2Results);
    const a2NonFog = allA2.filter(r => !r.fog);
    const a2Fog = allA2.filter(r => r.fog);

    // A3
    const a3Total = battles.reduce((s, b) => s + b.a3.total, 0);
    const a3Patience = battles.reduce((s, b) => s + b.a3.patience, 0);
    const a3WithData = battles.reduce((s, b) => s + b.a3.withData, 0);

    // A4
    const allA4 = battles.flatMap(b => b.a4);

    // B1
    const rValues = validAttackers.map(a => a.tMain.R);
    const b1Pass = validAttackers.filter(a => a.tMain.R >= 1.4).length;

    // B2
    const b2Eligible = validAttackers.filter(a => a.tMain.b2Pass !== null);
    const b2Pass = b2Eligible.filter(a => a.tMain.b2Pass).length;

    // B3
    const b3Pass = validAttackers.filter(a => a.b3.pass).length;

    // B4
    const allResCommits = battles.flatMap(b => b.b4ReserveCommits);
    const b4Valid = allResCommits.filter(r => r.valid).length;
    const b4Kept = validAttackers.filter(a => a.tMain.keptReserve).length;

    // B5
    const allGuardCommits = battles.flatMap(b => b.b5GuardCommits);
    const b5Valid = allGuardCommits.filter(g => g.valid).length;

    // C1
    const c1Total = battles.reduce((s, b) => s + b.c1.total, 0);
    const c1Bad = battles.reduce((s, b) => s + b.c1.bad, 0);
    const c1Unscreened = battles.reduce((s, b) => s + b.c1.unscreened, 0);
    const c1Succeeded = battles.reduce((s, b) => s + b.c1.succeeded, 0);

    // C2
    const c2Battles = battles.filter(b => b.c2.count > 0).length;
    const c2Total = battles.reduce((s, b) => s + b.c2.count, 0);

    // C3
    const c3Total = battles.reduce((s, b) => s + b.c3.total, 0);
    const c3Reengaged = battles.reduce((s, b) => s + b.c3.reengaged, 0);

    // C4
    const c4App = battles.filter(b => b.c4.applicable);
    const c4HideCount = c4App.reduce((s, b) => s + b.c4.hideCount, 0);
    const c4HideTotal = c4App.reduce((s, b) => s + b.c4.hideTotal, 0);
    const c4HideBattlesPass = c4App.filter(b => b.c4.hideCount / Math.max(1, b.c4.hideTotal) >= 0.5).length;
    const c4Approached = c4App.reduce((s, b) => s + b.c4.approached, 0);
    const c4Returned = c4App.reduce((s, b) => s + b.c4.returned, 0);

    // C6
    const c6Switches = battles.reduce((s, b) => s + b.c6.switches, 0);
    const c6ActiveTicks = battles.reduce((s, b) => s + b.c6.activeBatTicks, 0);
    const c6Osc = battles.reduce((s, b) => s + b.c6.oscillationViolations, 0);

    // D1
    const d1Battles = battles.filter(b => b.d1.bombarded > 0).length;
    const d1Bombarded = battles.reduce((s, b) => s + b.d1.bombarded, 0);
    const d1Squares = battles.reduce((s, b) => s + b.d1.squareEvents, 0);

    // D2
    const d2Samples = battles.reduce((s, b) => s + b.d2.samples, 0);
    const d2Over = battles.reduce((s, b) => s + b.d2.overstacked, 0);
    let d2CavSides = 0, d2KeptSides = 0;
    for (const b of battles) {
        for (const f of [0, 1]) {
            if (!b.d2.hadCav[f]) continue;
            d2CavSides++;
            if (b.d2.minReserveFrac[f] >= 0.25) d2KeptSides++;
        }
    }

    // D3
    const d3Events = battles.reduce((s, b) => s + b.d3.events, 0);
    const d3Pursued = battles.reduce((s, b) => s + b.d3.pursued, 0);

    // F2
    const durations = battles.map(b => b.durationSec);
    const avgDurSec = avg(durations);

    // F5 按将领性格分组
    const traitList = ['aggressive', 'cunning', 'steadfast', 'cautious'];
    const byTrait = {};
    for (const tr of traitList) {
        let sides = 0, charges = 0, flanks = 0, defHide = 0, defHideTot = 0;
        for (const b of battles) {
            for (const f of [0, 1]) {
                if (b.traits[f] !== tr) continue;
                sides++;
                charges += b.c1.byFaction[f];
                flanks += b.c2.byFaction[f];
                if (b.defenderSide === f && b.c4.applicable) {
                    defHide += b.c4.hideCount;
                    defHideTot += b.c4.hideTotal;
                }
            }
        }
        byTrait[tr] = {
            sides,
            avgCharges: sides ? +(charges / sides).toFixed(2) : null,
            avgFlanks: sides ? +(flanks / sides).toFixed(2) : null,
            defenderReverseSlopePct: pct(defHide, defHideTot),
        };
    }

    const tMainSources = validAttackers.reduce((acc, a) => {
        acc[a.tMain.source] = (acc[a.tMain.source] ?? 0) + 1;
        return acc;
    }, {});

    return {
        meta: {...meta, battles: n, attackerSides: allAttackers.length, validTMainSides: validAttackers.length, tMainSources},
        metrics: {
            A2_counterfactual: {
                nonFogMatched: a2NonFog.filter(r => r.matched).length,
                nonFogTotal: a2NonFog.length,
                nonFogPct: pct(a2NonFog.filter(r => r.matched).length, a2NonFog.length),
                fogMatched: a2Fog.filter(r => r.matched).length,
                fogTotal: a2Fog.length,
            },
            A3_phaseReasons: {
                total: a3Total,
                patience: a3Patience,
                patiencePct: pct(a3Patience, a3Total),
                withDataPct: pct(a3WithData, a3Total),
            },
            A4_defenderCounterattack: {
                valid: allA4.filter(x => x.valid).length,
                total: allA4.length,
                validPct: pct(allA4.filter(x => x.valid).length, allA4.length),
            },
            B1_mainEffortConcentration: {
                pass: b1Pass,
                total: validAttackers.length,
                passPct: pct(b1Pass, validAttackers.length),
                avgR: avg(rValues),
                medianR: median(rValues),
            },
            B2_grandBattery: {
                pass: b2Pass,
                total: b2Eligible.length,
                passPct: pct(b2Pass, b2Eligible.length),
                avgFocusPct: avg(b2Eligible.map(a => a.tMain.b2Ratio * 100)),
            },
            B3_effectiveFeint: {
                pass: b3Pass,
                total: validAttackers.length,
                passPct: pct(b3Pass, validAttackers.length),
            },
            B4_reserveUsage: {
                validCommits: b4Valid,
                totalCommits: allResCommits.length,
                validCommitPct: pct(b4Valid, allResCommits.length),
                keptAtTMain: b4Kept,
                keptAtTMainTotal: validAttackers.length,
                keptAtTMainPct: pct(b4Kept, validAttackers.length),
            },
            B5_guardTiming: {
                valid: b5Valid,
                total: allGuardCommits.length,
                validPct: pct(b5Valid, allGuardCommits.length),
            },
            C1_assaultQuality: {
                total: c1Total,
                bad: c1Bad,
                badPct: pct(c1Bad, c1Total),
                unscreened: c1Unscreened,
                unscreenedPct: pct(c1Unscreened, c1Total),
                succeeded: c1Succeeded,
                successPct: pct(c1Succeeded, c1Total),
            },
            C2_envelopment: {
                battlesWithFlank: c2Battles,
                battles: n,
                battlePct: pct(c2Battles, n),
                totalEvents: c2Total,
            },
            C3_retreatRally: {
                total: c3Total,
                avgPerBattle: +(c3Total / Math.max(1, n)).toFixed(2),
                reengaged: c3Reengaged,
                reengagedPct: pct(c3Reengaged, c3Total),
            },
            C4_reverseSlope: {
                applicableBattles: c4App.length,
                hideCount: c4HideCount,
                hideTotal: c4HideTotal,
                hidePct: pct(c4HideCount, c4HideTotal),
                hideBattlesPassPct: pct(c4HideBattlesPass, c4App.length),
                approached: c4Approached,
                returned: c4Returned,
                returnPct: pct(c4Returned, c4Approached),
            },
            C6_noOscillation: {
                switches: c6Switches,
                activeBatTicks: c6ActiveTicks,
                switchesPer1000Ticks: c6ActiveTicks > 0 ? +(c6Switches / (c6ActiveTicks / 1000)).toFixed(2) : 0,
                oscillationViolations: c6Osc,
            },
            D1_squareBombard: {
                battlesWithChain: d1Battles,
                battles: n,
                battlePct: pct(d1Battles, n),
                bombarded: d1Bombarded,
                squareEvents: d1Squares,
            },
            D2_cavalryAllocation: {
                overstackedSamples: d2Over,
                totalSamples: d2Samples,
                overstackPct: pct(d2Over, d2Samples),
                reserveKeptSides: d2KeptSides,
                totalCavSides: d2CavSides,
                reserveKeptPct: pct(d2KeptSides, d2CavSides),
            },
            D3_pursuit: {
                pursued: d3Pursued,
                events: d3Events,
                pursuitPct: pct(d3Pursued, d3Events),
            },
            F2_duration: {
                avgSec: avgDurSec,
                avgMin: avgDurSec !== null ? +(avgDurSec / 60).toFixed(2) : null,
                medianSec: median(durations),
                minSec: durations.length ? Math.min(...durations) : null,
                maxSec: durations.length ? Math.max(...durations) : null,
            },
        },
        byTrait,
    };
}
