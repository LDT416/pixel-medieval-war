/**
 * R6-02 场景测试集（S1 ~ S15）
 * 使用 station() 固定布阵；K 类场景关闭该方将军与 L1 命令，证明是部队自主反应。
 *
 * 用法：
 *   node tests/scenarios/autonomy.mjs
 *   ONLY=S13,S14,S15 node tests/scenarios/autonomy.mjs
 */
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
    stdin: {
        contents: `
            export { SimWorld } from './src/sim/world';
            export { formUp, setFormation } from './src/sim/strategy';
            export { alignBattalionCompanies, activeCompanies } from './src/sim/battalion';
            export { issueGeneralBattalionOrder, issueGeneralCompanyOrder, getCommanderPos } from './src/sim/ai/commandChain';
            export { COMMAND_RADIUS } from './src/sim/ai/reflexConfig';
            export { ridge, behindCrest, ridgeLine } from './src/sim/maps';
        `,
        resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    logLevel: 'silent',
});

const sim = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const { SimWorld, formUp, alignBattalionCompanies, activeCompanies, issueGeneralBattalionOrder, issueGeneralCompanyOrder, getCommanderPos, COMMAND_RADIUS } = sim;

function stationCompany(c, x, y, hx = c.faction ? -1 : 1, hy = 0, order = 'hold') {
    c.x = c.homeX = c.gx = x;
    c.y = c.homeY = c.gy = y;
    c.hx = hx; c.hy = hy;
    c.vx = c.vy = 0;
    c.order = order;
    c.forced = -1;
    c.target = -1;
    c.entering = false;
    formUp(c, false);
}

function stationBattalion(w, b, x, y, hx = b.faction ? -1 : 1, hy = 0, order = 'hold') {
    b.x = b.homeX = b.gx = x;
    b.y = b.homeY = b.gy = y;
    b.hx = hx; b.hy = hy;
    b.order = order;
    b.stoppedAt = w.tick;
    b.aligned = true;
    b.closing = false;
    for (const id of b.companies) {
        const c = w.companies[id];
        if (!c) continue;
        c.order = order;
        c.forced = -1;
        c.target = -1;
        c.entering = false;
        c.vx = c.vy = 0;
    }
    alignBattalionCompanies(w, b, true);
    for (const id of b.companies) {
        const c = w.companies[id];
        if (c) formUp(c, false);
    }
}

function makeWorld(scale = 1200, seed = 42, plain = false) {
    const w = new SimWorld(scale, seed);
    if (plain) {
        w.layout.woods = [];
        w.layout.farms = [];
        w.layout.farm = null;
        w.layout.ridgeOwner = -1;
        w.layout.ridges = [];
    }
    w.skipDeployment();
    w.weather = 'clear';
    return w;
}

function detachCompany(w, c) {
    if (c.battalion >= 0 && w.battalions[c.battalion]) {
        const b = w.battalions[c.battalion];
        b.companies = b.companies.filter(id => id !== c.id);
        b.skirmishers = b.skirmishers.filter(id => id !== c.id);
    }
    c.battalion = -1;
    c.battalionSlot = -1;
}

function removeOtherCompanies(w, keepIds) {
    const keep = new Set(keepIds);
    for (const c of w.companies) {
        if (keep.has(c.id)) continue;
        c.alive = 0;
        c.peak = 0;
        c.status = 'gone';
        for (const u of c.members) { u.hp = 0; u.escaped = true; }
    }
    w.alive = [0, 0];
    for (const c of w.companies) if (c.status !== 'gone') w.alive[c.faction] += c.alive;
    w.crowd.reset(w.layout);
    w.hash.rebuild(w.units);
}

const scenarios = [];

/** 关闭指定阵营将军与 L1 指挥，用于验证 K 类场景完全由部队自主反应触发。 */
function disableGeneralL1(w, faction) {
    const g = w.generals[faction];
    g.alive = false;
    g.downAt = w.tick;
    g.actingCommander = false;
    if (g.unit) g.unit.hp = 0;
    const staff = w.companies[g.company];
    if (staff) {
        staff.alive = 0;
        staff.peak = 0;
        staff.status = 'gone';
        for (const u of staff.members) { u.hp = 0; u.escaped = true; }
    }
    // 禁止测试期间 L1 代理接任插手
    g.downAt = 9999999;
}

function angleDeg(hx1, hy1, hx2, hy2) {
    const dot = Math.max(-1, Math.min(1, hx1 * hx2 + hy1 * hy2));
    return (Math.acos(dot) * 180) / Math.PI;
}

// 辅助：跑 S1 或 S12（侧面挨打，可选先击毙军官）
function runFlankHitScenario(killOfficer) {
    const w = makeWorld(2400, 7919, true);
    const defender = w.companies.find(c => c.faction === 0 && c.kind === 'line_infantry' && c.alive >= 25);
    const attacker = w.companies.find(c => c.faction === 1 && c.kind === 'line_infantry' && c.alive >= 25);
    assert.ok(defender && attacker, 'need two line infantry companies');
    removeOtherCompanies(w, [defender.id, attacker.id]);
    detachCompany(w, defender);
    detachCompany(w, attacker);
    disableGeneralL1(w, 0);
    disableGeneralL1(w, 1);

    // 独立连 hold 朝东；敌连在其正北 300px 朝南开火
    stationCompany(defender, 5000, 4000, 1, 0, 'hold');
    stationCompany(attacker, 5000, 3700, 0, 1, 'hold');
    w.setController(1, 'player');
    w.issue(1, { kind: 'face', unitKind: 'company', units: [attacker.id], facing: Math.PI / 2 });
    if (killOfficer) {
        for (const u of defender.members) {
            if (u.officer) { u.hp = 0; u.diedAt = w.tick; defender.alive--; }
        }
        defender.members = defender.members.filter(u => u.hp > 0);
        defender.officerDeadAt = w.tick;
    } else {
        // S1 军官存活对照：将连军官置于后排中央，避免在正北第一枪就被流弹爆头变成 S12
        for (const u of defender.members) u.officer = false;
        const rearCenter = defender.members[Math.floor(defender.members.length * 0.75)];
        if (rearCenter) rearCenter.officer = true;
    }
    w.crowd.step(w);
    w.hash.rebuild(w.units);
    w.sight.scan(w);

    let triggerTick = -1;
    let turn45Tick = -1;
    let fireTick = -1;
    for (let i = 0; i < 420; i++) {
        w.step();
        if (triggerTick < 0 && defender.hitLog.filter(h => h.byCompany === attacker.id && h.tick >= w.tick - 150).length >= 3) {
            triggerTick = w.tick;
        }
        if (triggerTick >= 0) {
            const turned = angleDeg(1, 0, defender.hx, defender.hy);
            if (turn45Tick < 0 && turned >= 45) turn45Tick = w.tick;
            for (const e of w.events) {
                if (e.type === 'fire' && e.faction === 0 && w.units[e.unitId]?.company === defender.id) {
                    if (fireTick < 0) fireTick = w.tick;
                }
            }
            if (turn45Tick >= 0 && fireTick >= 0) break;
        }
    }
    assert.ok(triggerTick >= 0, `attacker must land >= 3 hits to trigger K1 (hits=${defender.hitLog.length}, attVol=${attacker.volleys})`);
    return {
        triggerTick,
        turn45Delay: turn45Tick >= 0 ? turn45Tick - triggerTick : -1,
        fireDelay: fireTick >= 0 ? fireTick - triggerTick : -1,
    };
}

let s1CachedResult = null;

// ---- S1 侧面挨打 ----
scenarios.push({
    id: 'S1',
    name: '侧面挨打（无将军：反应时间 + 90 帧内转向 >= 45°，240 帧内开火）',
    run() {
        const res = runFlankHitScenario(false);
        s1CachedResult = res;
        assert.ok(res.turn45Delay >= 0 && res.turn45Delay <= 30 + 90, `S1 turn45Delay=${res.turn45Delay} must be <= 120`);
        assert.ok(res.fireDelay >= 0 && res.fireDelay <= 240, `S1 fireDelay=${res.fireDelay} must be <= 240`);
        return res;
    },
});

// ---- S2 背后挨打 ----
scenarios.push({
    id: 'S2',
    name: '背后挨打（无将军：240 帧内转向 >= 150° 并开火）',
    run() {
        const w = makeWorld(2400, 7919, true);
        const defender = w.companies.find(c => c.faction === 0 && c.kind === 'line_infantry' && c.alive >= 25);
        const attacker = w.companies.find(c => c.faction === 1 && c.kind === 'line_infantry' && c.alive >= 25);
        assert.ok(defender && attacker);
        removeOtherCompanies(w, [defender.id, attacker.id]);
        detachCompany(w, defender);
        detachCompany(w, attacker);
        disableGeneralL1(w, 0);
        disableGeneralL1(w, 1);

        // 独立连 hold 朝东；敌连在正西（身后）300px 朝东开火
        stationCompany(defender, 5000, 4000, 1, 0, 'hold');
        stationCompany(attacker, 4700, 4000, 1, 0, 'hold');
        w.setController(1, 'player');
        w.issue(1, { kind: 'face', unitKind: 'company', units: [attacker.id], facing: 0 });
        w.crowd.step(w);
        w.hash.rebuild(w.units);
        w.sight.scan(w);

        let triggerTick = -1, turn150Tick = -1, fireTick = -1;
        for (let i = 0; i < 420; i++) {
            w.step();
            if (triggerTick < 0 && defender.hitLog.filter(h => h.byCompany === attacker.id && h.tick >= w.tick - 150).length >= 3) {
                triggerTick = w.tick;
            }
            if (triggerTick >= 0) {
                const turned = angleDeg(1, 0, defender.hx, defender.hy);
                if (turn150Tick < 0 && turned >= 150) turn150Tick = w.tick;
                for (const e of w.events) {
                    if (e.type === 'fire' && e.faction === 0 && w.units[e.unitId]?.company === defender.id) {
                        if (fireTick < 0) fireTick = w.tick;
                    }
                }
                if (turn150Tick >= 0 && fireTick >= 0) break;
            }
        }
        assert.ok(triggerTick >= 0, 'attacker must trigger K1');
        const turn150Delay = turn150Tick >= 0 ? turn150Tick - triggerTick : -1;
        const fireDelay = fireTick >= 0 ? fireTick - triggerTick : -1;
        assert.ok(turn150Delay >= 0 && turn150Delay <= 240, `S2 turn150Delay=${turn150Delay} must be <= 240`);
        assert.ok(fireDelay >= 0 && fireDelay <= 240, `S2 fireDelay=${fireDelay} must be <= 240`);
        return { triggerTick, turn150Delay, fireDelay };
    },
});

// ---- S3 营被背后打 ----
scenarios.push({
    id: 'S3',
    name: '营被背后打（无将军：300 帧内全营向其开火，营朝向豁免生效）',
    run() {
        const w = makeWorld(2400, 7919);
        const defBat = w.battalions.find(b => b.faction === 0 && activeCompanies(w, b).length >= 3);
        const attBat = w.battalions.find(b => b.faction === 1 && activeCompanies(w, b).length >= 3);
        assert.ok(defBat && attBat, 'need two 3-company battalions');
        removeOtherCompanies(w, [...defBat.companies, ...attBat.companies]);
        disableGeneralL1(w, 0);
        disableGeneralL1(w, 1);

        // 3 连横队营朝东正面无敌；敌营在其身后 350px 朝东开火
        stationBattalion(w, defBat, 5000, 4000, 1, 0, 'hold');
        stationBattalion(w, attBat, 4650, 4000, 1, 0, 'hold');
        w.controller[1] = 'player';
        w.issue(1, { kind: 'face', unitKind: 'battalion', units: [attBat.id], facing: 0 });
        for (const id of attBat.companies) {
            const c = w.companies[id];
            if (c) c.forced = defBat.companies[1];
        }
        w.crowd.step(w);
        w.hash.rebuild(w.units);
        w.sight.scan(w);

        let triggerTick = -1;
        const firedComps = new Set();
        let allFiredTick = -1;
        for (let i = 0; i < 480; i++) {
            w.step();
            if (triggerTick < 0) {
                for (const id of defBat.companies) {
                    const c = w.companies[id];
                    if (c && c.hitLog.length >= 3) { triggerTick = w.tick; break; }
                }
            }
            if (triggerTick >= 0) {
                for (const e of w.events) {
                    if (e.type === 'fire' && e.faction === 0) {
                        const cid = w.units[e.unitId]?.company;
                        if (defBat.companies.includes(cid)) firedComps.add(cid);
                    }
                }
                if (firedComps.size >= activeCompanies(w, defBat).length && allFiredTick < 0) {
                    allFiredTick = w.tick;
                    break;
                }
            }
        }
        assert.ok(triggerTick >= 0, 'enemy battalion must hit defending battalion from behind');
        const delay = allFiredTick >= 0 ? allFiredTick - triggerTick : -1;
        assert.ok(delay >= 0 && delay <= 300, `S3 all-battalion fire delay=${delay} (firedComps=${firedComps.size}/${activeCompanies(w, defBat).length}) must be <= 300`);
        return { triggerTick, allFiredDelay: delay, firedComps: firedComps.size, batHx: +defBat.hx.toFixed(2) };
    },
});

// ---- S4 敌兵混入 ----
scenarios.push({
    id: 'S4',
    name: '敌兵混入（3 名敌兵放进己方横队内：120 帧内消灭或逐出，离槽 > 40px 士兵 <= 9 人）',
    run() {
        const w = makeWorld(2400, 7919, true);
        const friendly = w.companies.find(c => c.faction === 0 && c.kind === 'line_infantry' && c.alive >= 25);
        const enemyComp = w.companies.find(c => c.faction === 1 && c.kind === 'line_infantry' && c.alive >= 10);
        assert.ok(friendly && enemyComp, 'need friendly and enemy infantry');
        removeOtherCompanies(w, [friendly.id, enemyComp.id]);
        detachCompany(w, friendly);
        detachCompany(w, enemyComp);
        disableGeneralL1(w, 0);
        disableGeneralL1(w, 1);

        stationCompany(friendly, 5000, 4000, 1, 0, 'hold');
        // 把敌连主体放到远处，仅取 3 名敌兵放进己方横队内部（且敌方士兵不主动盯着某特定人，模拟混入）
        stationCompany(enemyComp, 5000, 4000, -1, 0, 'hold');
        const intruders = enemyComp.members.slice(0, 3);
        for (let i = 3; i < enemyComp.members.length; i++) {
            enemyComp.members[i].hp = 0;
            enemyComp.members[i].escaped = true;
        }
        enemyComp.members = intruders;
        enemyComp.alive = 3;
        enemyComp.peak = 3;
        intruders[0].x = 4995; intruders[0].y = 3960; intruders[0].foe = -1;
        intruders[1].x = 4995; intruders[1].y = 4000; intruders[1].foe = -1;
        intruders[2].x = 4995; intruders[2].y = 4040; intruders[2].foe = -1;
        // 敌兵不被冻结，允许其被刺/被射后自然溃逃被逐出（但已关掉双方将军 L1）

        // 记录我方每名士兵的初始槽位
        const initSlots = new Map(friendly.members.map(u => [u.id, { x: u.x, y: u.y }]));
        w.crowd.step(w);
        w.hash.rebuild(w.units);
        w.sight.scan(w);

        let maxFarFromSlot = 0;
        let clearedTick = -1;
        for (let i = 0; i < 120; i++) {
            w.step();
            let farCount = 0;
            for (const u of friendly.members) {
                if (u.hp <= 0) continue;
                const s0 = initSlots.get(u.id);
                if (s0 && Math.hypot(u.x - s0.x, u.y - s0.y) > 40) farCount++;
            }
            if (farCount > maxFarFromSlot) maxFarFromSlot = farCount;
            const remainingInside = intruders.filter(e =>
                e.hp > 0 && Math.abs(e.x - friendly.x) <= 60 && Math.abs(e.y - friendly.y) <= 130
            ).length;
            if (remainingInside === 0 && clearedTick < 0) {
                clearedTick = w.tick;
                break;
            }
        }
        const aliveLeft = intruders.filter(e => e.hp > 0).length;
        assert.ok(clearedTick >= 0, `S4 intruders must be eliminated/expelled within 120 ticks, aliveLeft=${aliveLeft}`);
        assert.ok(maxFarFromSlot <= 9, `S4 max soldiers >40px from slot must be <= 9, got ${maxFarFromSlot}`);
        return { clearedTick, aliveLeft, maxFarFromSlot, bayonet: friendly.bayonet };
    },
});

// ---- S5 自由开火挑目标 ----
scenarios.push({
    id: 'S5',
    name: '自由开火挑目标（free 模式：120 帧内 >= 60% 射击打向 120px 冲来的 B，B 消失后转回 400px 的 A）',
    run() {
        const w = makeWorld(2400, 7919, true);
        const shooter = w.companies.find(c => c.faction === 0 && c.kind === 'line_infantry' && c.alive >= 25);
        const enemies = w.companies.filter(c => c.faction === 1 && c.kind === 'line_infantry' && c.alive >= 20);
        assert.ok(shooter && enemies.length >= 2, 'need shooter and 2 enemy companies');
        const enemyA = enemies[0], enemyB = enemies[1];
        removeOtherCompanies(w, [shooter.id, enemyA.id, enemyB.id]);
        detachCompany(w, shooter);
        detachCompany(w, enemyA);
        detachCompany(w, enemyB);
        disableGeneralL1(w, 0);
        disableGeneralL1(w, 1);

        stationCompany(shooter, 5000, 4000, 1, 0, 'hold');
        // 设为 free 自由开火模式（使用玩家 fireMode 或直接 free + shaken）
        w.setController(0, 'player');
        w.issue(0, { kind: 'fireMode', unitKind: 'company', units: [shooter.id], fireMode: 'free' });
        shooter.fireMode = 'free';
        shooter.firingSince = 0;

        // A 在 400px 静止，B 在 135px 朝己方冲锋（仅保留 8 人小队便于更快消失后检验转回 A）
        stationCompany(enemyA, 5400, 4000, -1, 0, 'hold');
        stationCompany(enemyB, 5135, 4000, -1, 0, 'assault');
        for (let i = 8; i < enemyB.members.length; i++) {
            enemyB.members[i].hp = 0; enemyB.members[i].escaped = true;
        }
        enemyB.members = enemyB.members.slice(0, 8);
        enemyB.alive = 8;
        enemyB.forced = shooter.id;
        enemyB.assaultStage = 'rush';
        w.controller[1] = 'none'; // 保持 B 在 120px 处冲锋态势（不让它把 shooter 拉进白刃），专注测自由开火挑目标

        w.crowd.step(w);
        w.hash.rebuild(w.units);
        w.sight.scan(w);

        let shotsA = 0, shotsB = 0;
        for (let i = 0; i < 120; i++) {
            w.step();
            for (const e of w.events) {
                if (e.type === 'fire' && e.faction === 0) {
                    const u = w.units[e.unitId];
                    if (u && u.company === shooter.id) {
                        if (u.shotTarget === enemyB.id) shotsB++;
                        else if (u.shotTarget === enemyA.id) shotsA++;
                    }
                }
            }
        }
        const total1 = shotsA + shotsB;
        const shareB = total1 ? shotsB / total1 : 0;
        assert.ok(total1 > 0 && shareB >= 0.60, `S5 >= 60% shots must hit B, got ${shotsB}/${total1} (${(shareB * 100).toFixed(1)}%)`);

        // 清除 B，验证随后转回打 A
        for (const u of enemyB.members) { u.hp = 0; u.escaped = true; }
        enemyB.alive = 0; enemyB.status = 'gone';
        w.hash.rebuild(w.units);
        let shotsAAfter = 0;
        for (let i = 0; i < 210; i++) {
            w.step();
            for (const e of w.events) {
                if (e.type === 'fire' && e.faction === 0) {
                    const u = w.units[e.unitId];
                    if (u && u.company === shooter.id && u.shotTarget === enemyA.id) shotsAAfter++;
                }
            }
        }
        assert.ok(shotsAAfter > 0, `S5 after B is gone, must switch back to A (shotsAAfter=${shotsAAfter})`);
        return { shotsB, shotsA, shareB: +(shareB * 100).toFixed(1), shotsAAfter };
    },
});

// ---- S6 让路 ----
scenarios.push({
    id: 'S6',
    name: '让路（无将军：驻守连挡在推进营路线上，推进营多花时间 <= 120 帧，驻守连 300 帧内归位）',
    run() {
        const runTrial = (withBlocker) => {
            const w = makeWorld(2400, 7919, true);
            const advBat = w.battalions.find(b => b.faction === 0 && activeCompanies(w, b).length >= 2);
            const blocker = w.companies.find(c => c.faction === 0 && c.kind === 'line_infantry' && c.battalion !== advBat.id && c.alive >= 20);
            const enemyFar = w.companies.find(c => c.faction === 1 && c.kind === 'line_infantry' && c.alive >= 20);
            assert.ok(advBat && blocker && enemyFar);
            const keep = withBlocker ? [...advBat.companies, blocker.id, enemyFar.id] : [...advBat.companies, enemyFar.id];
            removeOtherCompanies(w, keep);
            detachCompany(w, blocker);
            detachCompany(w, enemyFar);
            disableGeneralL1(w, 0);
            disableGeneralL1(w, 1);
            w.controller[1] = 'none';

            stationBattalion(w, advBat, 4000, 4000, 1, 0, 'advance');
            if (withBlocker) stationCompany(blocker, 4250, 4000, 1, 0, 'hold');
            stationCompany(enemyFar, 6200, 4000, -1, 0, 'hold');
            w.crowd.step(w);
            w.hash.rebuild(w.units);
            w.sight.scan(w);

            let reachedTick = -1;
            let yieldedMaxShift = 0;
            let passedTick = -1;
            let returnedTick = -1;
            for (let i = 0; i < 900; i++) {
                w.step();
                if (reachedTick < 0 && advBat.x >= 4700) reachedTick = w.tick;
                if (withBlocker) {
                    const shift = Math.hypot(blocker.x - 4250, blocker.y - 4000);
                    if (shift > yieldedMaxShift) yieldedMaxShift = shift;
                    if (passedTick < 0 && advBat.x >= 4450) passedTick = w.tick;
                    if (passedTick >= 0 && returnedTick < 0 && shift <= 30) returnedTick = w.tick;
                }
                if (reachedTick >= 0 && (!withBlocker || returnedTick >= 0)) break;
            }
            return { reachedTick, yieldedMaxShift: +yieldedMaxShift.toFixed(1), passedTick, returnDelay: returnedTick >= 0 && passedTick >= 0 ? returnedTick - passedTick : -1 };
        };

        const control = runTrial(false);
        const blocked = runTrial(true);
        assert.ok(control.reachedTick > 0 && blocked.reachedTick > 0, `both trials must reach target (ctrl=${control.reachedTick}, blk=${blocked.reachedTick})`);
        const extraTicks = blocked.reachedTick - control.reachedTick;
        assert.ok(extraTicks <= 120, `S6 advancing battalion extra ticks=${extraTicks} must be <= 120`);
        assert.ok(blocked.yieldedMaxShift >= 30, `S6 blocker must actually yield aside, maxShift=${blocked.yieldedMaxShift}`);
        assert.ok(blocked.returnDelay >= 0 && blocked.returnDelay <= 300, `S6 blocker returnDelay=${blocked.returnDelay} must be <= 300`);
        return { controlTicks: control.reachedTick, blockedTicks: blocked.reachedTick, extraTicks, yieldedMaxShift: blocked.yieldedMaxShift, returnDelay: blocked.returnDelay };
    },
});

// ---- S7 找高地 ----
scenarios.push({
    id: 'S7',
    name: '找高地（无将军：AI 驻守连 600 帧内移到更高山脊；有敌炮时移到反斜面）',
    run() {
        // Part A: 无敌炮 -> 移到更高山脊
        const w1 = makeWorld(1200, 7919);
        const comp1 = w1.companies.find(c => c.faction === 0 && c.kind === 'line_infantry' && c.alive >= 20);
        const enemyFar1 = w1.companies.find(c => c.faction === 1 && c.kind === 'line_infantry' && c.alive >= 20);
        assert.ok(comp1 && enemyFar1);
        removeOtherCompanies(w1, [comp1.id, enemyFar1.id]);
        detachCompany(w1, comp1); detachCompany(w1, enemyFar1);
        disableGeneralL1(w1, 0); disableGeneralL1(w1, 1);
        w1.controller[1] = 'none';
        w1.layout.ridgeOwner = 0;
        w1.layout.ridgeX = 5000;
        w1.layout.ridgeWidth = 360;
        w1.layout.ridges = [{ x: 5000, y: 4000, width: 360, length: 1800 }];

        // 放在山脊下西侧 200px 处
        const startX = sim.ridgeLine(4000) - 200;
        stationCompany(comp1, startX, 4000, 1, 0, 'hold');
        comp1.lastOrderTick = -400;
        stationCompany(enemyFar1, 9500, 4000, -1, 0, 'hold');
        w1.crowd.step(w1); w1.hash.rebuild(w1.units); w1.sight.scan(w1);
        const initRidge = sim.ridge(comp1.x, comp1.y);
        for (let i = 0; i < 600; i++) w1.step();
        const finalRidge = sim.ridge(comp1.x, comp1.y);
        assert.ok(finalRidge > initRidge + 0.05, `S7a must move up onto ridge: init=${initRidge.toFixed(3)} -> final=${finalRidge.toFixed(3)}`);

        // Part B: 对面有敌炮 -> 移到反斜面
        const w2 = makeWorld(1200, 7919);
        const comp2 = w2.companies.find(c => c.faction === 0 && c.kind === 'line_infantry' && c.alive >= 20);
        const enemyGun = w2.companies.find(c => c.faction === 1 && c.kind === 'field_cannon' && c.alive >= 2);
        assert.ok(comp2 && enemyGun, 'need infantry and enemy cannon');
        removeOtherCompanies(w2, [comp2.id, enemyGun.id]);
        detachCompany(w2, comp2);
        disableGeneralL1(w2, 0); disableGeneralL1(w2, 1);
        w2.controller[1] = 'none';
        w2.layout.ridgeOwner = 0;
        w2.layout.ridgeX = 5000;
        w2.layout.ridgeWidth = 360;
        w2.layout.ridges = [{ x: 5000, y: 4000, width: 360, length: 1800 }];

        // 放在山脊正斜面偏前（尚未处于反斜面）
        const frontX = sim.ridgeLine(4000) + 40;
        stationCompany(comp2, frontX, 4000, 1, 0, 'hold');
        comp2.lastOrderTick = -400;
        stationCompany(enemyGun, 7500, 4000, -1, 0, 'hold');
        w2.crowd.step(w2); w2.hash.rebuild(w2.units); w2.sight.scan(w2);
        assert.equal(sim.behindCrest(comp2.x, comp2.y, 0), false, 'S7b starts in front of crest');
        for (let i = 0; i < 600; i++) w2.step();
        const onReverse = sim.behindCrest(comp2.x, comp2.y, 0);
        assert.equal(onReverse, true, `S7b with enemy artillery must move behind crest (x=${comp2.x.toFixed(0)}, ridgeX=${sim.ridgeLine(4000).toFixed(0)})`);

        return { initRidge: +initRidge.toFixed(3), finalRidge: +finalRidge.toFixed(3), onReverseSlope: onReverse };
    },
});

// ---- S8 打惨后撤 ----
scenarios.push({
    id: 'S8',
    name: '打惨后撤（无将军：600 帧内损失 35% 士气 44，不溃散、保持队形后撤 >= 300px，士气 >= 60 返回）',
    run() {
        const w = makeWorld(2400, 7919, true);
        const comp = w.companies.find(c => c.faction === 0 && c.kind === 'line_infantry' && c.alive >= 30);
        const enemyFar = w.companies.find(c => c.faction === 1 && c.kind === 'line_infantry' && c.alive >= 20);
        assert.ok(comp && enemyFar);
        removeOtherCompanies(w, [comp.id, enemyFar.id]);
        detachCompany(w, comp); detachCompany(w, enemyFar);
        disableGeneralL1(w, 0); disableGeneralL1(w, 1);
        w.controller[1] = 'none';

        stationCompany(comp, 5000, 4000, 1, 0, 'hold');
        stationCompany(enemyFar, 7200, 4000, -1, 0, 'hold');
        // 模拟 600 帧内损失 35%，当前士气 44
        const killCount = Math.ceil(comp.alive * 0.36);
        for (let i = 0; i < killCount; i++) {
            const u = comp.members[comp.members.length - 1 - i];
            u.hp = 0; u.diedAt = w.tick; comp.alive--; comp.losses++;
            comp.recentLosses.push(w.tick);
        }
        comp.members = comp.members.filter(u => u.hp > 0);
        comp.morale = 44;
        w.crowd.step(w); w.hash.rebuild(w.units); w.sight.scan(w);

        let routed = false;
        let maxRetreatDist = 0;
        let keptLine = true;
        let facedEast = true;
        let returned = false;
        for (let i = 0; i < 1500; i++) {
            w.step();
            if (comp.status === 'rout') routed = true;
            const dBack = 5000 - comp.x;
            if (dBack > maxRetreatDist) maxRetreatDist = dBack;
            if (comp.withdrawState?.active) {
                if (comp.formation !== 'line') keptLine = false;
                if (comp.hx < 0.5) facedEast = false;
            }
            if (maxRetreatDist >= 300 && !comp.withdrawState?.active && Math.hypot(comp.x - 5000, comp.y - 4000) <= 60) {
                returned = true;
                break;
            }
        }
        assert.equal(routed, false, 'S8 must NOT rout during orderly withdraw');
        assert.equal(keptLine, true, 'S8 must keep line formation during withdraw');
        assert.equal(facedEast, true, 'S8 must stay facing enemy during withdraw');
        assert.ok(maxRetreatDist >= 300, `S8 must withdraw >= 300px, got ${maxRetreatDist.toFixed(1)}`);
        assert.equal(returned, true, `S8 must return to original position after morale >= 60 (morale=${comp.morale.toFixed(1)}, x=${comp.x.toFixed(0)})`);
        return { maxRetreatDist: +maxRetreatDist.toFixed(1), routed, keptLine, facedEast, returned, finalMorale: +comp.morale.toFixed(1) };
    },
});

// ---- S9 躲炮 ----
scenarios.push({
    id: 'S9',
    name: '躲炮（无将军：挨炮击 90 帧内全连跪下，敌步兵进入 700px 后 60 帧内起立）',
    run() {
        const w = makeWorld(2400, 7919, true);
        const comp = w.companies.find(c => c.faction === 0 && c.kind === 'line_infantry' && c.alive >= 25);
        const enemyInf = w.companies.find(c => c.faction === 1 && c.kind === 'line_infantry' && c.alive >= 20);
        assert.ok(comp && enemyInf);
        removeOtherCompanies(w, [comp.id, enemyInf.id]);
        detachCompany(w, comp); detachCompany(w, enemyInf);
        disableGeneralL1(w, 0); disableGeneralL1(w, 1);
        w.controller[1] = 'none';

        stationCompany(comp, 5000, 4000, 1, 0, 'hold');
        stationCompany(enemyInf, 8500, 4000, -1, 0, 'hold'); // > 700px 远
        w.crowd.step(w); w.hash.rebuild(w.units); w.sight.scan(w);

        // 模拟一颗敌方实心弹落在本连 80px 内
        comp.artilleryThreatAt = w.tick;
        let kneelTick = -1;
        for (let i = 0; i < 90; i++) {
            w.step();
            const kneeling = comp.members.filter(u => u.hp > 0 && (u.kneelUntil > w.tick || u.pose === 'kneel' || u.pose === 'kneelLoad')).length;
            if (kneeling >= comp.alive && kneelTick < 0) {
                kneelTick = w.tick;
                break;
            }
        }
        assert.ok(kneelTick >= 0 && kneelTick <= 90, `S9 whole company must kneel within 90 ticks, got ${kneelTick}`);

        // 把敌步兵移入 600px (< 700px)，验证 60 帧内起立
        const enterTick = w.tick;
        stationCompany(enemyInf, 5600, 4000, -1, 0, 'hold');
        w.hash.rebuild(w.units); w.sight.scan(w);
        let standTick = -1;
        for (let i = 0; i < 60; i++) {
            w.step();
            const kneeling = comp.members.filter(u => u.hp > 0 && (u.kneelUntil > w.tick || u.pose === 'kneel')).length;
            if (kneeling === 0 && comp.artilleryDuckUntil <= w.tick) {
                standTick = w.tick - enterTick;
                break;
            }
        }
        assert.ok(standTick >= 0 && standTick <= 60, `S9 must stand up within 60 ticks after enemy enters 700px, got ${standTick}`);
        return { kneelTick, standTick };
    },
});

// ---- S10 迎击冲锋 ----
scenarios.push({
    id: 'S10',
    name: '迎击冲锋（无将军：80~120px 打出近距齐射，接触时 bayonet === fixed）',
    run() {
        const w = makeWorld(1200, 7919);
        const defender = w.companies.find(c => c.faction === 0 && c.kind === 'line_infantry' && c.alive >= 20);
        const attacker = w.companies.find(c => c.faction === 1 && c.kind === 'line_infantry' && c.alive >= 20);
        assert.ok(defender && attacker);
        removeOtherCompanies(w, [defender.id, attacker.id]);
        detachCompany(w, defender);
        detachCompany(w, attacker);
        disableGeneralL1(w, 0);
        disableGeneralL1(w, 1);

        stationCompany(defender, 5000, 4000, 1, 0, 'hold');
        stationCompany(attacker, 5260, 4000, -1, 0, 'assault');
        attacker.forced = defender.id;
        attacker.assaultStage = 'approach';
        w.crowd.step(w);
        w.hash.rebuild(w.units);
        w.sight.scan(w);

        let closeVolleyDist = -1;
        let contactBayonet = '';
        for (let i = 0; i < 360; i++) {
            w.step();
            const d = Math.hypot(attacker.x - defender.x, attacker.y - defender.y);
            if (closeVolleyDist < 0 && defender.closeVolleyAt === w.tick) {
                closeVolleyDist = d;
            }
            if (d <= 65 || defender.engaged || attacker.assaultStage === 'melee') {
                contactBayonet = defender.bayonet;
                break;
            }
        }
        assert.ok(closeVolleyDist >= 70 && closeVolleyDist <= 135, `S10 close volley must occur around 80~120px, got ${closeVolleyDist.toFixed(1)}`);
        assert.equal(contactBayonet, 'fixed', `S10 defender bayonet at contact must be fixed, got ${contactBayonet}`);
        return { closeVolleyDist: +closeVolleyDist.toFixed(1), contactBayonet };
    },
});

// ---- S11 骑兵来不及结阵 ----
scenarios.push({
    id: 'S11',
    name: '骑兵来不及结阵（无将军：200px 敌骑全速冲来，不变阵且 60~100px 近距齐射）',
    run() {
        const w = makeWorld(2400, 7919);
        const defender = w.companies.find(c => c.faction === 0 && c.kind === 'line_infantry' && c.alive >= 20);
        const cav = w.companies.find(c => c.faction === 1 && c.kind === 'cuirassier' && c.alive >= 12);
        assert.ok(defender && cav, 'need line infantry and cuirassier');
        removeOtherCompanies(w, [defender.id, cav.id]);
        detachCompany(w, defender);
        disableGeneralL1(w, 0);
        disableGeneralL1(w, 1);

        stationCompany(defender, 5000, 4000, 1, 0, 'hold');
        stationCompany(cav, 5200, 4000, -1, 0, 'charge');
        cav.forced = defender.id;
        cav.chargePhase = 'charge';
        cav.cavSpeed = 235;
        cav.vx = -235; cav.vy = 0;
        w.crowd.step(w);
        w.hash.rebuild(w.units);
        w.sight.scan(w);

        let formedSquare = false;
        let closeVolleyDist = -1;
        for (let i = 0; i < 120; i++) {
            w.step();
            if (defender.formation === 'square') formedSquare = true;
            const d = Math.hypot(cav.x - defender.x, cav.y - defender.y);
            if (closeVolleyDist < 0 && defender.closeVolleyAt === w.tick) {
                closeVolleyDist = d;
            }
            if (d <= 55 || defender.engaged) break;
        }
        assert.equal(formedSquare, false, 'S11 defender must NOT form square when cavalry arrives too fast');
        assert.ok(closeVolleyDist >= 50 && closeVolleyDist <= 120, `S11 close volley must occur around 60~100px, got ${closeVolleyDist.toFixed(1)}`);
        return { formedSquare, closeVolleyDist: +closeVolleyDist.toFixed(1), bayonet: defender.bayonet };
    },
});

// ---- S12 军官阵亡 ----
scenarios.push({
    id: 'S12',
    name: '军官阵亡（无将军：反应比 S1 慢 >= 40 帧，仍在 300 帧内还击）',
    run() {
        const s1 = s1CachedResult ?? runFlankHitScenario(false);
        const s12 = runFlankHitScenario(true);
        const deltaTurn = s12.turn45Delay - s1.turn45Delay;
        assert.ok(deltaTurn >= 40, `S12 turn delay (${s12.turn45Delay}) must be >= 40 ticks slower than S1 (${s1.turn45Delay}), delta=${deltaTurn}`);
        assert.ok(s12.fireDelay >= 0 && s12.fireDelay <= 300, `S12 fireDelay=${s12.fireDelay} must be <= 300`);
        return { s1Turn45: s1.turn45Delay, s12Turn45: s12.turn45Delay, deltaTurn, s12FireDelay: s12.fireDelay };
    },
});

// ---- S13 传令范围 ----
scenarios.push({
    id: 'S13',
    name: '传令范围（>3200px 入待下达队列，将军移近后才派出，到达前预备营不动）',
    run() {
        const w = makeWorld(2400, 7919);
        const staff = w.companies[w.generals[0].company];
        const reserveBat = w.battalions.find(b => b.faction === 0 && activeCompanies(w, b).length >= 2);
        const enemyBat = w.battalions.find(b => b.faction === 1 && activeCompanies(w, b).length >= 2);
        assert.ok(staff && reserveBat && enemyBat, 'need staff, reserve battalion and enemy battalion');

        // 清理无关连避免干扰，只留参谋部、右翼预备营和远处敌营
        const keep = [staff.id, ...reserveBat.companies, ...enemyBat.companies];
        removeOtherCompanies(w, keep);

        // 将军在左翼后方 (3000, 1200)，预备营在右翼 (3000, 6200) -> 距离 5000px > 3200px
        stationCompany(staff, 3000, 1200, 1, 0, 'hold');
        stationBattalion(w, reserveBat, 3000, 6200, 1, 0, 'reserve');
        stationBattalion(w, enemyBat, 9500, 6200, -1, 0, 'hold');
        w.crowd.step(w);
        w.hash.rebuild(w.units);

        // 固定敌方不行动、关闭无关随机推进
        w.controller[1] = 'none';
        w.posture[0] = 'defend';
        const initBatX = reserveBat.x, initBatY = reserveBat.y;
        const initDist = Math.hypot(reserveBat.x - staff.x, reserveBat.y - staff.y);
        assert.ok(initDist >= 4900, `initial dist should be ~5000px, got ${initDist}`);

        // 下达投入命令
        const res = issueGeneralBattalionOrder(w, reserveBat, 'advance', { reason: 'S13 右翼预备营投入' });
        assert.equal(res, 'queued', 'order at 5000px must enter pending queue');
        assert.ok(w.commandChain.queued.some(q => q.unitKind === 'battalion' && q.unitId === reserveBat.id), 'order in queued list');
        assert.ok(w.aiLog.some(e => e.action === 'order_queued' && e.unitId === reserveBat.id), 'order_queued logged in aiLog');
        assert.equal(w.logistics.couriers.filter(m => m.battalionId === reserveBat.id).length, 0, 'no courier spawned while > 3200px');

        let dispatchedAt = -1;
        let dispatchDist = -1;
        let deliveredAt = -1;
        let movedBeforeDelivery = false;

        for (let i = 0; i < 1800 && deliveredAt < 0; i++) {
            w.step();
            const courier = w.logistics.couriers.find(m => m.battalionId === reserveBat.id);
            if (courier && dispatchedAt < 0) {
                dispatchedAt = w.tick;
                dispatchDist = Math.hypot(reserveBat.x - staff.x, reserveBat.y - staff.y);
            }
            if (reserveBat.order === 'advance') {
                deliveredAt = w.tick;
                break;
            }
            if (Math.hypot(reserveBat.x - initBatX, reserveBat.y - initBatY) > 15) {
                movedBeforeDelivery = true;
            }
        }

        assert.ok(dispatchedAt > 0, 'general must move closer and dispatch courier');
        assert.ok(dispatchDist <= COMMAND_RADIUS.courierMax + 50, `courier dispatched only within 3200px, got ${dispatchDist}`);
        assert.ok(deliveredAt > dispatchedAt, 'order must take courier travel time before taking effect');
        assert.equal(movedBeforeDelivery, false, 'reserve battalion must not move before courier arrives');
        assert.equal(w.commandChain.bypassed, 0, 'zero bypassed L1 orders');

        // 顺带验证 commandModel.player === 'courier' 生效
        w.commandModel.player = 'courier';
        w.controller[0] = 'player';
        stationCompany(staff, 3000, 1200, 1, 0, 'hold');
        stationBattalion(w, reserveBat, 3000, 3000, 1, 0, 'hold');
        w.issue(0, { kind: 'move', unitKind: 'battalion', units: [reserveBat.id], x: 4000, y: 3000 });
        w.step();
        assert.ok(w.logistics.couriers.some(m => m.battalionId === reserveBat.id && m.playerCommand), 'player courier mode dispatches courier');

        return { initDist: Math.round(initDist), dispatchDist: Math.round(dispatchDist), dispatchedAt, deliveredAt, travelTicks: deliveredAt - dispatchedAt };
    },
});

// ---- S14 将军阵亡 ----
scenarios.push({
    id: 'S14',
    name: '将军阵亡（300 帧空窗期无将军命令生效，之后代理指挥官接任，期间部队照常战斗）',
    run() {
        const w = makeWorld(1200, 15838);
        const g0 = w.generals[0];
        const staff0 = w.companies[g0.company];
        const bat0 = w.battalions.find(b => b.faction === 0 && activeCompanies(w, b).length >= 2);
        const bat1 = w.battalions.find(b => b.faction === 1 && activeCompanies(w, b).length >= 2);
        assert.ok(g0.unit && staff0 && bat0 && bat1, 'need units for S14');

        removeOtherCompanies(w, [staff0.id, ...bat0.companies, ...bat1.companies]);
        stationCompany(staff0, 2800, 4000, 1, 0, 'hold');
        stationBattalion(w, bat0, 4000, 4000, 1, 0, 'hold');
        stationBattalion(w, bat1, 4600, 4000, -1, 0, 'hold');
        w.crowd.step(w);
        w.hash.rebuild(w.units);
        w.sight.scan(w);

        // 击毙 0 方将军
        const downTick = w.tick;
        g0.unit.hp = 0;
        w.generalDown(g0.unit, '炮弹');
        assert.equal(g0.alive, false);
        assert.equal(g0.downAt, downTick);

        const deliveredBefore = w.commandChain.stats.courierDelivered + w.commandChain.stats.verbalDelivered;
        let l1IssuedDuringVacancy = 0;
        let firedDuringVacancy = 0;

        // 推进 295 帧空窗期：尝试下令必须被拒，部队必须持续自主交火
        for (let i = 0; i < 295; i++) {
            w.step();
            if (i % 60 === 30) {
                const r = issueGeneralBattalionOrder(w, bat0, 'advance');
                if (r !== 'skipped') l1IssuedDuringVacancy++;
            }
            for (const e of w.events) {
                if (e.type === 'fire' && e.faction === 0) firedDuringVacancy++;
            }
        }
        const deliveredAt295 = w.commandChain.stats.courierDelivered + w.commandChain.stats.verbalDelivered;
        assert.equal(l1IssuedDuringVacancy, 0, 'no L1 order may be issued during 300-tick vacancy');
        assert.equal(deliveredAt295, deliveredBefore, 'no L1 order delivered during vacancy');
        assert.equal(g0.actingCommander, false, 'acting commander not assumed before 300 ticks');
        assert.ok(firedDuringVacancy > 0, `troops must keep fighting without general, fired=${firedDuringVacancy}`);

        // 推进超过 300 帧：代理指挥官接任，可重新下达命令
        for (let i = 0; i < 20; i++) w.step();
        assert.equal(g0.actingCommander, true, 'acting commander assumed after 300 ticks');
        const cmdPos = getCommanderPos(w, 0);
        assert.ok(cmdPos && cmdPos.active, 'acting commander is active');
        const afterRes = issueGeneralBattalionOrder(w, bat0, 'advance');
        assert.notEqual(afterRes, 'skipped', 'acting commander can issue orders');

        return { downTick, firedDuringVacancy, actingCommander: g0.actingCommander, afterRes };
    },
});

// ---- S15 传令兵绕路 ----
scenarios.push({
    id: 'S15',
    name: '传令兵绕路（直线上有可见敌营，传令兵路线与敌营最近距离 >= 300px）',
    run() {
        const w = makeWorld(1200, 23757);
        const staff0 = w.companies[w.generals[0].company];
        const friendly = w.companies.find(c => c.faction === 0 && c.line === 0 && c.alive > 10);
        const enemyBat = w.battalions.find(b => b.faction === 1 && activeCompanies(w, b).length >= 2);
        assert.ok(staff0 && friendly && enemyBat, 'need units for S15');

        removeOtherCompanies(w, [staff0.id, friendly.id, ...enemyBat.companies]);
        detachCompany(w, friendly);
        // 将军在 (3000, 4000)，目标友军在 (5600, 4000)（距离 2600px <= 3200px），敌营正堵在直线中点 (4300, 4000)
        stationCompany(staff0, 3000, 4000, 1, 0, 'hold');
        stationCompany(friendly, 5600, 4000, 1, 0, 'hold');
        stationBattalion(w, enemyBat, 4300, 4000, -1, 0, 'hold');
        w.controller[1] = 'none';
        w.posture[0] = 'defend';
        w.plans[0].phases = [];
        w.layout.objectives = [];
        w.crowd.step(w);
        w.hash.rebuild(w.units);
        w.sight.scan(w);

        const res = issueGeneralCompanyOrder(w, friendly, 'advance');
        assert.equal(res, 'courier', 'must dispatch courier');
        const courier = w.logistics.couriers.find(m => m.company === friendly.id);
        assert.ok(courier, 'courier exists');

        let minEnemyDist = Infinity;
        let delivered = false;
        const deliveredBefore = w.logistics.delivered;
        for (let i = 0; i < 900; i++) {
            w.step();
            const m = w.logistics.couriers.find(x => x.id === courier.id);
            if (!m) {
                delivered = w.logistics.delivered > deliveredBefore && friendly.order === 'advance';
                break;
            }
            const dBat = Math.hypot(m.x - enemyBat.x, m.y - enemyBat.y);
            if (dBat < minEnemyDist) minEnemyDist = dBat;
        }
        assert.equal(delivered, true, `courier must safely reach target company (lost=${w.logistics.lost}, delivered=${w.logistics.delivered}, order=${friendly.order}, minD=${minEnemyDist.toFixed(1)}, active=${w.logistics.couriers.length})`);
        assert.ok(minEnemyDist >= 300, `courier min distance to enemy battalion must be >= 300px, got ${minEnemyDist.toFixed(1)}`);
        return { minEnemyDist: +minEnemyDist.toFixed(1), delivered };
    },
});

const only = process.env.ONLY ? new Set(process.env.ONLY.split(',').map(s => s.trim())) : null;
let passed = 0, failed = 0;
for (const sc of scenarios) {
    if (only && !only.has(sc.id)) continue;
    try {
        const res = sc.run();
        passed++;
        console.log(`PASS ${sc.id} ${sc.name}: ${JSON.stringify(res)}`);
    } catch (err) {
        failed++;
        console.error(`FAIL ${sc.id} ${sc.name}:`, err?.message ?? err);
    }
}
console.log(JSON.stringify({ passed, failed, total: passed + failed }));
if (failed > 0) process.exit(1);
