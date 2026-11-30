/**
 * R6-01 场景测试 S1~S10（按任务书 R6-01 第 11 节定义，参照 tests/scenarios/handover.mjs）。
 *
 * 用法：
 *   node tests/scenarios/napoleon-ai.mjs              # 跑全量 S1~S10（默认使用接入后的 SimWorld 或 --module 直测模式）
 *   node tests/scenarios/napoleon-ai.mjs --only=S8    # 仅跑指定场景（如 S8 雾天信息诚实单测）
 *   node tests/scenarios/napoleon-ai.mjs --module     # 阶段 0.5 预构建模块直测模式（直接驱动新 AI 模块，不依赖 aiDirector.ts 接线）
 */
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const args = process.argv.slice(2);
const onlyArg = args.find(a => a.startsWith('--only='))?.slice('--only='.length);
const onlySet = onlyArg ? new Set(onlyArg.split(',').map(s => s.trim().toUpperCase())) : null;
const moduleMode = args.includes('--module');

const {outputFiles} = await build({
    stdin: {
        contents: `
            export {SimWorld} from './src/sim/world';
            export {formUp} from './src/sim/strategy';
            export {alignBattalionCompanies, activeCompanies, isFlankOrRear} from './src/sim/battalion';
            export {behindCrest, ridgeLine, sectorOf} from './src/sim/maps';
            export {dist} from './src/sim/combat';
            export {ArmyPerception} from './src/sim/ai/perception';
            export {assessBattlefield} from './src/sim/ai/assessment';
            export {TheaterCommander} from './src/sim/ai/theater';
            export {BattalionTactician} from './src/sim/ai/battalionAI';
            export {CavalryCoordinator} from './src/sim/ai/cavalryAI';
            export {ArtilleryTactician} from './src/sim/ai/artilleryAI';
            export {evaluateBattalionAssault} from './src/sim/ai/assault';
        `,
        resolveDir: process.cwd(),
    },
    platform: 'node',
    format: 'esm',
    bundle: true,
    write: false,
});

const mod = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
const {
    SimWorld, formUp, alignBattalionCompanies, activeCompanies, isFlankOrRear,
    behindCrest, ridgeLine, sectorOf, dist,
    ArmyPerception, TheaterCommander, BattalionTactician, CavalryCoordinator, ArtilleryTactician, evaluateBattalionAssault,
} = mod;

function createReadyWorld(scale, seed, weather) {
    const w = new SimWorld(scale, seed);
    if (weather) w.weather = weather;
    w.skipDeployment();
    return w;
}

function stationComp(c, x, y, facing) {
    c.x = c.homeX = c.gx = x;
    c.y = c.homeY = c.gy = y;
    c.vx = c.vy = 0;
    c.order = 'hold';
    if (facing !== undefined) {
        c.hx = Math.cos(facing);
        c.hy = Math.sin(facing);
    }
    formUp(c);
}

function stationBat(w, b, x, y, facing) {
    b.x = b.homeX = b.gx = x;
    b.y = b.homeY = b.gy = y;
    b.order = 'hold';
    b.sector = sectorOf(y, w.layout);
    if (facing !== undefined) {
        b.hx = Math.cos(facing);
        b.hy = Math.sin(facing);
    }
    alignBattalionCompanies(w, b, true);
    for (const id of [...b.companies, ...b.skirmishers]) {
        const c = w.companies[id];
        if (c) formUp(c);
    }
}

function rebuildSpatial(w) {
    w.crowd.reset(w.layout);
    w.crowd.step(w);
    w.hash.rebuild(w.units);
}

function runNewAiStep(w, ctx, faction) {
    const snap = ctx.perception.update(w, faction);
    const intent = ctx.theater.evaluate(w, faction, snap);
    ctx.battalionAI.updateFaction(w, faction, intent, snap);
    ctx.cavalryAI.evaluate(w, faction, intent, snap);
    ctx.artilleryAI.evaluate(w, faction, intent, snap);
    return {snap, intent};
}

function makeAiCtx() {
    return {
        perception: new ArmyPerception(),
        theater: new TheaterCommander(),
        battalionAI: new BattalionTactician(),
        cavalryAI: new CavalryCoordinator(),
        artilleryAI: new ArtilleryTactician(),
    };
}

const scenarios = [
    {
        id: 'S1',
        name: '识别弱点：第一次 L1 评估就把主攻定在弱战区',
        run() {
            const w = createReadyWorld(2400, 7919, 'clear');
            w.posture = ['attack', 'defend'];
            const h = w.layout.height;
            const enemyBats = w.battalions.filter(b => b.faction === 1);
            assert.ok(enemyBats.length >= 3, '需至少 3 个敌营');
            // 把敌方兵力放到战区 0 和 2，让战区 1 仅保留一半兵力
            const weakSec = 1;
            const enemyComps = w.companies.filter(c => c.faction === 1 && c.line !== 5);
            for (const c of enemyComps) {
                if (c.battalion < 0) stationComp(c, 9200, (0 + 0.5) * h / 3, Math.PI);
            }
            enemyBats.forEach((b, i) => {
                const sec = i === 0 ? weakSec : (i % 2 === 1 ? 0 : 2);
                stationBat(w, b, 9000, (sec + 0.5) * h / 3 + (i * 120 - 120), Math.PI);
                if (sec === weakSec) {
                    // 战区 1 削弱一半兵力
                    for (const cid of b.companies) {
                        const c = w.companies[cid];
                        const half = Math.floor(c.alive * 0.5);
                        let killed = 0;
                        for (const u of c.members) {
                            if (u.hp > 0 && killed < half) { u.hp = 0; c.alive--; c.peak--; killed++; }
                        }
                    }
                }
            });
            // 保证己方 0 处于清晰观测位置
            const ownBats = w.battalions.filter(b => b.faction === 0);
            ownBats.forEach((b, i) => stationBat(w, b, 6800, ((i % 3) + 0.5) * h / 3, 0));
            rebuildSpatial(w);

            const ctx = makeAiCtx();
            const snap = ctx.perception.update(w, 0);
            const intent = ctx.theater.evaluate(w, 0, snap, true);
            assert.equal(intent.mainEffort, weakSec, `预期主攻在弱战区 ${weakSec}，实际为 ${intent.mainEffort}`);
            return {mainEffort: intent.mainEffort, weakSec};
        },
    },
    {
        id: 'S2',
        name: '牵制 + 包抄：己方营 B 机动到被钉住敌营 X 侧翼（夹角 > 60°）',
        run() {
            const w = createReadyWorld(2400, 7919, 'clear');
            w.posture = ['attack', 'defend'];
            const ownBats = w.battalions.filter(b => b.faction === 0);
            const enemyBats = w.battalions.filter(b => b.faction === 1);
            const batA = ownBats[0], batB = ownBats[1], batX = enemyBats[0];
            // 移走其余营及无关骑炮连避免干扰（保持纯净的 2 营牵制包抄 1 敌营场景），放在左岸开阔地避免恰好横跨地图中央河道
            for (const b of ownBats.slice(2)) stationBat(w, b, 1500, 7000, 0);
            for (const b of enemyBats.slice(1)) stationBat(w, b, 14500, 7000, Math.PI);
            for (const c of w.companies) {
                if (c.battalion >= 0 || c.line === 5) continue;
                stationComp(c, c.faction === 0 ? 1500 : 14500, 7000, c.faction === 0 ? 0 : Math.PI);
            }
            stationBat(w, batX, 5600, 4000, Math.PI);
            batX.holdPosition = true;
            w.controller[1] = 'player';
            stationBat(w, batA, 5050, 4000, 0);
            batA.firingSince = w.tick;
            stationBat(w, batB, 4680, 4520, 0);
            batB.line = 1; batB.order = 'hold';
            rebuildSpatial(w);

            const ctx = makeAiCtx();
            if (moduleMode) {
                const snap = ctx.perception.update(w, 0);
                const intent = ctx.theater.evaluate(w, 0, snap, true);
                ctx.battalionAI.updateFaction(w, 0, intent, snap);
                assert.equal(ctx.battalionAI.getAction(batB.id), 'envelop', '二线营 B 应选择 envelop 动作');
                assert.ok(isFlankOrRear({x: batB.homeX, y: batB.homeY}, batX), '包抄机动目标点应位于敌营侧背 > 60°');
                return {action: ctx.battalionAI.getAction(batB.id), destX: Math.round(batB.homeX), destY: Math.round(batB.homeY)};
            }
            let flanked = false;
            for (let t = 0; t < 900 && !w.ended; t++) {
                w.step();
                if (isFlankOrRear(batB, batX) && (batB.firingSince >= 0 || batB.order === 'assault')) {
                    flanked = true;
                    break;
                }
            }
            assert.ok(flanked, `900 帧内 B 应机动到 X 侧翼并开火或冲锋 (act=${w.director.battalionAI.getAction(batB.id)}, B=(${Math.round(batB.x)},${Math.round(batB.y)})->(${Math.round(batB.homeX)},${Math.round(batB.homeY)}), ord=${batB.order}, fire=${batB.firingSince}, X=(${Math.round(batX.x)},${Math.round(batX.y)}), flank=${isFlankOrRear(batB, batX)})`);
            return {flanked, bx: Math.round(batB.x), by: Math.round(batB.y)};
        },
    },
    {
        id: 'S3',
        name: '不自杀冲锋：50% 兵力士气 60 面对 350px 满员稳固敌营不下冲锋令',
        run() {
            const w = createReadyWorld(2400, 7919, 'clear');
            const ownBat = w.battalions.find(b => b.faction === 0);
            const enemyBat = w.battalions.find(b => b.faction === 1);
            stationBat(w, ownBat, 7650, 4000, 0);
            stationBat(w, enemyBat, 8000, 4000, Math.PI);
            // 削减己方至 50% 兵力、士气 60
            for (const cid of ownBat.companies) {
                const c = w.companies[cid];
                const half = Math.floor(c.alive * 0.5);
                let k = 0;
                for (const u of c.members) if (u.hp > 0 && k < half) { u.hp = 0; c.alive--; k++; }
                c.morale = 60;
            }
            ownBat.firstVolleyCount = 2;
            rebuildSpatial(w);

            const ctx = makeAiCtx();
            const snap = ctx.perception.update(w, 0);
            const res = evaluateBattalionAssault(w, ownBat, snap);
            assert.notEqual(res.decision, 'charge', `不应下冲锋令，却得到 ${res.decision} (score=${res.score})`);
            return {decision: res.decision, vetoReason: res.vetoReason, ratio: +res.strengthRatio.toFixed(2)};
        },
    },
    {
        id: 'S4',
        name: '骑兵在侧不冲：450px 外侧翼有满编敌骑、己方无骑兵掩护不下冲锋令',
        run() {
            const w = createReadyWorld(2400, 7919, 'clear');
            const ownBat = w.battalions.find(b => b.faction === 0);
            const enemyBat = w.battalions.find(b => b.faction === 1);
            const enemyCav = w.companies.find(c => c.faction === 1 && c.kind === 'cuirassier' && c.line !== 5);
            assert.ok(enemyCav, '需要敌骑兵');
            // 移开所有己方骑兵
            for (const c of w.companies) {
                if (c.faction === 0 && c.kind === 'cuirassier' && c.line !== 5) stationComp(c, 1200, 1200, 0);
            }
            stationBat(w, ownBat, 7700, 4000, 0);
            stationBat(w, enemyBat, 8000, 4000, Math.PI);
            // 先让敌营受损并保持己方优势，使其本来满足冲锋条件，再用侧翼满编敌骑触发骑兵否决
            for (const cid of enemyBat.companies) {
                const c = w.companies[cid];
                const rem = Math.round(c.alive * 0.4);
                let k = 0;
                for (const u of c.members) if (u.hp > 0 && k < rem) { u.hp = 0; c.alive--; k++; }
            }
            stationComp(enemyCav, 7800, 4420, -Math.PI / 2);
            ownBat.firstVolleyCount = 2;
            rebuildSpatial(w);

            const ctx = makeAiCtx();
            const snap = ctx.perception.update(w, 0);
            const res = evaluateBattalionAssault(w, ownBat, snap);
            assert.notEqual(res.decision, 'charge', '侧翼 450px 有敌骑且无掩护时绝不能冲锋');
            assert.equal(res.vetoReason, 'veto_unscreened_enemy_cavalry', `应因敌骑否决，实际原因 ${res.vetoReason}`);
            return {decision: res.decision, vetoReason: res.vetoReason};
        },
    },
    {
        id: 'S5',
        name: '撤退重整：兵力 45%、士气 44、后方空旷时主动后撤并可重整',
        run() {
            const w = createReadyWorld(2400, 7919, 'clear');
            const ownBat = w.battalions.find(b => b.faction === 0);
            const enemyBat = w.battalions.find(b => b.faction === 1);
            stationBat(w, ownBat, 7600, 4000, 0);
            stationBat(w, enemyBat, 8400, 4000, Math.PI);
            for (const cid of ownBat.companies) {
                const c = w.companies[cid];
                const removeN = Math.round(c.alive * 0.55);
                let k = 0;
                for (const u of c.members) if (u.hp > 0 && k < removeN) { u.hp = 0; c.alive--; k++; }
                c.morale = 44;
            }
            rebuildSpatial(w);

            const ctx = makeAiCtx();
            const startX = ownBat.x;
            const {intent} = runNewAiStep(w, ctx, 0);
            assert.equal(ctx.battalionAI.getAction(ownBat.id), 'retreat_rally', '应选择 retreat_rally 动作');
            assert.ok(startX - ownBat.homeX >= 400, `后撤目标距离应 >= 400px，实际 ${startX - ownBat.homeX}`);
            return {action: ctx.battalionAI.getAction(ownBat.id), retreatDist: Math.round(startX - ownBat.homeX), phase: intent.phase};
        },
    },
    {
        id: 'S6',
        name: '协同链：骑兵威慑致敌结方阵后，炮兵 200 帧内转火该方阵',
        run() {
            const w = createReadyWorld(2400, 7919, 'clear');
            const ownCav = w.companies.find(c => c.faction === 0 && c.kind === 'cuirassier' && c.line !== 5);
            const ownArt = w.companies.find(c => c.faction === 0 && c.kind === 'field_cannon');
            const enemyBat = w.battalions.find(b => b.faction === 1);
            assert.ok(ownCav && ownArt && enemyBat);
            stationBat(w, enemyBat, 9200, 4000, Math.PI);
            stationComp(ownArt, 6800, 4000, 0);
            for (const g of ownArt.members) { g.aim = 0; g.reaimTargetAim = 0; g.reaimKind = 'none'; }
            stationComp(ownCav, 8700, 4000, 0);
            ownCav.cavTask = 'threaten';
            const sqComp = w.companies[enemyBat.companies[0]];
            ownCav.threatenTarget = sqComp.id;
            sqComp.formation = 'square';
            rebuildSpatial(w);

            const ctx = makeAiCtx();
            runNewAiStep(w, ctx, 0);
            assert.equal(ownArt.forced, sqComp.id, `炮兵应将 forced 设为方阵 ${sqComp.id}，实际为 ${ownArt.forced}`);
            return {artilleryForced: ownArt.forced, squareCompany: sqComp.id};
        },
    },
    {
        id: 'S7',
        name: '近卫堵口：己方某战区有效兵力降至 55%，近卫收到开往该战区命令',
        run() {
            const w = createReadyWorld(2400, 7919, 'clear');
            const guardBat = w.battalions.find(b => b.faction === 0 && b.kind === 'guard_grenadier');
            const frontBat = w.battalions.find(b => b.faction === 0 && b.kind === 'line_infantry' && b.line === 0);
            assert.ok(guardBat && frontBat);
            guardBat.order = 'reserve';
            const sec = sectorOf(frontBat.y, w.layout);
            // 把该战区己方非近卫连有效兵力削弱到 50%
            for (const c of w.companies) {
                if (c.faction === 0 && c.line !== 5 && c.battalion !== guardBat.id && sectorOf(c.y, w.layout) === sec) {
                    const rem = Math.round(c.alive * 0.5);
                    let k = 0;
                    for (const u of c.members) if (u.hp > 0 && k < rem) { u.hp = 0; c.alive--; k++; }
                }
            }
            // 移除其他普通预备营使近卫成为堵口主力
            for (const b of w.battalions) {
                if (b.faction === 0 && b.id !== guardBat.id && b.order === 'reserve') b.order = 'hold';
            }
            rebuildSpatial(w);

            const dispatched = [];
            const ctx = makeAiCtx();
            ctx.theater.setOrderAdapter({
                issueBattalionOrder(_w, b, order, opts) { dispatched.push({batId: b.id, order, sector: opts?.sector}); return 1; },
                issueCompanyOrder() { return 1; },
            });
            const snap = ctx.perception.update(w, 0);
            ctx.theater.evaluate(w, 0, snap, true);
            const guardOrder = dispatched.find(d => d.batId === guardBat.id && d.sector === sec);
            assert.ok(guardOrder, '近卫应收到开往告急战区堵口的命令');
            return {guardOrder};
        },
    },
    {
        id: 'S8',
        name: '看不见就不知道（E2）：雾天视野外敌营 2000 帧零引用，移入视野 60 帧内可见',
        run() {
            const w = createReadyWorld(2400, 7919, 'fog');
            w.controller = ['none', 'none']; // 冻结移动，纯测感知与 AI 决策不偷看
            const ownBat = w.battalions.find(b => b.faction === 0);
            const enemyBat = w.battalions.find(b => b.faction === 1);
            assert.ok(ownBat && enemyBat);

            // 把所有己方单位集中到左侧 x=1600，把所有敌方单位移到远端右侧 x=14400（雾天视距 9*160=1440px，完全不可见）
            for (const c of w.companies) {
                if (c.faction === 0) stationComp(c, 1600, 4000, 0);
                else stationComp(c, 14400, 4000, Math.PI);
            }
            for (const b of w.battalions) {
                if (b.faction === 0) stationBat(w, b, 1600, 4000, 0);
                else stationBat(w, b, 14400, 4000, Math.PI);
            }
            rebuildSpatial(w);

            const hiddenBatId = enemyBat.id;
            const hiddenCompIds = new Set(enemyBat.companies);
            const ctx = makeAiCtx();
            w.aiLog = [];

            // 运行 2000 帧（每 30 帧跑感知 + L1 + L2），绝不能在感知表或 aiLog 中引用隐藏敌营
            for (let t = 0; t < 2000; t++) {
                w.step();
                if (t % 30 === 0) {
                    w.sight.scan(w);
                    const snap = ctx.perception.update(w, 0);
                    assert.equal(snap.byBattalionId.has(hiddenBatId), false, `tick=${t}: 视野外敌营不应出现在感知表中`);
                    for (const cid of hiddenCompIds) {
                        assert.equal(snap.byCompanyId.has(cid), false, `tick=${t}: 视野外敌连不应出现在感知表中`);
                    }
                    const intent = ctx.theater.evaluate(w, 0, snap);
                    ctx.battalionAI.updateFaction(w, 0, intent, snap);
                    ctx.cavalryAI.evaluate(w, 0, intent, snap);
                    ctx.artilleryAI.evaluate(w, 0, intent, snap);
                }
            }
            for (const entry of w.aiLog) {
                const d = entry.data ?? {};
                assert.notEqual(d.targetBattalionId, hiddenBatId, 'aiLog 不得引用视野外敌营 id');
                if (typeof d.targetCompanyId === 'number') {
                    assert.equal(hiddenCompIds.has(d.targetCompanyId), false, 'aiLog 不得引用视野外敌连 id');
                }
            }

            // 把隐藏敌营移入视野（距离 700px < 1440px）
            stationBat(w, enemyBat, 2300, 4000, Math.PI);
            rebuildSpatial(w);

            let seenAfterTicks = -1;
            for (let t = 1; t <= 60; t++) {
                w.step();
                if (t % 15 === 0) {
                    w.sight.scan(w);
                    const snap = ctx.perception.update(w, 0);
                    if (snap.byBattalionId.has(hiddenBatId)) {
                        seenAfterTicks = t;
                        break;
                    }
                }
            }
            assert.ok(seenAfterTicks > 0 && seenAfterTicks <= 60, `移入视野后应在 60 帧内被感知，实际 ${seenAfterTicks}`);
            return {hiddenTicksChecked: 2000, aiLogEntries: w.aiLog.length, seenAfterTicks};
        },
    },
    {
        id: 'S9',
        name: '反斜面：山脊归守方且挨炮时退到反斜面；敌步兵进入 900px 回到射击位置',
        run() {
            const w = createReadyWorld(2400, 7919, 'clear');
            w.posture = ['attack', 'defend'];
            w.layout.ridgeOwner = 1;
            w.generals[1].trait = 'cautious';
            const defBat = w.battalions.find(b => b.faction === 1 && b.line === 0);
            const enemyArt = w.companies.find(c => c.faction === 0 && c.kind === 'field_cannon');
            const enemyInf = w.battalions.find(b => b.faction === 0 && b.line === 0);
            assert.ok(defBat && enemyArt && enemyInf);

            const rx = ridgeLine(4000);
            // 守方位于山脊顶部前方（非反斜面），敌炮 2500px 外开火，敌步兵在 2200px 外
            stationBat(w, defBat, rx - 60, 4000, Math.PI);
            stationComp(enemyArt, rx - 2500, 4000, 0);
            enemyArt.members[0].firedAt = w.tick;
            stationBat(w, enemyInf, rx - 2200, 4000, 0);
            // 移远其余攻方步兵
            for (const b of w.battalions) {
                if (b.faction === 0 && b.id !== enemyInf.id) stationBat(w, b, rx - 2800, 4000, 0);
            }
            rebuildSpatial(w);

            const ctx = makeAiCtx();
            runNewAiStep(w, ctx, 1);
            assert.equal(ctx.battalionAI.getAction(defBat.id), 'use_cover', '守方挨炮且无近敌步兵应切换为 use_cover（退到反斜面）');
            assert.ok(behindCrest(defBat.homeX, defBat.homeY, 1), '后撤目标点应满足 behindCrest');

            // 模拟已经退到反斜面后，攻方步兵逼近到 700px（<= 900px）
            stationBat(w, defBat, defBat.homeX, defBat.homeY, Math.PI);
            stationBat(w, enemyInf, defBat.x - 700, 4000, 0);
            rebuildSpatial(w);
            w.tick += 200; // 过锁定期
            runNewAiStep(w, ctx, 1);
            assert.ok(!behindCrest(defBat.homeX, defBat.homeY, 1), '敌步兵进入 900px 后应回到山脊射击位置');
            return {returnedCrestX: Math.round(defBat.homeX), ridgeX: Math.round(rx)};
        },
    },
    {
        id: 'S10',
        name: '主攻改向：主攻 1500 帧后 R 跌到 0.8 且损率吃亏，下一次 L1 改换主攻方向并写日志',
        run() {
            const w = createReadyWorld(2400, 7919, 'clear');
            w.posture = ['attack', 'defend'];
            const h = w.layout.height;
            const ctx = makeAiCtx();
            w.aiLog = [];

            // 先初始化意图：主攻在战区 0
            let snap = ctx.perception.update(w, 0);
            const intent = ctx.theater.evaluate(w, 0, snap, true);
            intent.phase = 'main_assault';
            intent.mainEffort = 0;
            intent.feint = 1;
            intent.screen = 2;
            intent.mainAssaultStartedAt = w.tick;
            intent.mainEffortLockUntil = 0;

            // 把敌方大量兵力堆到战区 0（使战区 0 R < 0.8），而战区 2 极度空虚
            for (const c of w.companies) {
                if (c.faction === 0 && c.line !== 5) {
                    c.y = (0 + 0.5) * h / 3;
                    c.recentLosses.push(w.tick + 1500, w.tick + 1510, w.tick + 1520, w.tick + 1530);
                } else if (c.faction === 1 && c.line !== 5) {
                    c.y = (0 + 0.5) * h / 3;
                    c.x = 7600;
                }
            }
            // 留少量敌兵在战区 2 使之成为明确薄弱点，把战区 0 己方缩减至 R < 0.8
            const own0 = w.companies.filter(c => c.faction === 0 && c.line !== 5);
            for (const c of own0.slice(Math.floor(own0.length * 0.4))) {
                c.y = (2 + 0.5) * h / 3;
            }
            const enemy0 = w.companies.filter(c => c.faction === 1 && c.line !== 5);
            if (enemy0.length > 0) enemy0[0].y = (2 + 0.5) * h / 3;

            w.tick += 1600;
            snap = ctx.perception.update(w, 0);
            ctx.theater.evaluate(w, 0, snap, true);

            const redirected = intent.mainEffort !== 0;
            const logHit = w.aiLog.find(e => e.level === 'L1' && e.action.startsWith('redirect_main:'));
            assert.ok(redirected && logHit, `预期改换主攻方向并写日志，当前 mainEffort=${intent.mainEffort}`);
            return {newMainEffort: intent.mainEffort, logAction: logHit.action, reason: logHit.reason};
        },
    },
];

const results = [];
for (const sc of scenarios) {
    if (onlySet && !onlySet.has(sc.id)) continue;
    const detail = sc.run();
    results.push({id: sc.id, name: sc.name, pass: true, detail});
    console.log(JSON.stringify({id: sc.id, pass: true, detail}));
}
console.log(JSON.stringify({total: results.length, passed: results.length}));
