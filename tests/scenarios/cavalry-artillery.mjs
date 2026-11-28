/**
 * 任务书 14 场景测试 S5～S8：
 * - S5：一个骑兵连在 2500px 外，敌方步兵营正在和第三方对射、侧翼暴露。检查骑兵绕到侧翼冲锋，冲击时为菱形，速度 >= 200。
 * - S6：一个敌骑兵连以小跑朝己方骑兵移动，距离 1100px。检查己方不反冲锋，再将敌方目标切换为本方步兵验证正例。
 * - S7：一门炮朝东，敌人在其正北方。检查这门炮不开火，并在 G4 规定的时间（>= 150 tick）完成转向后才开火。
 * - S8：步兵用火枪集中射击一门炮。检查 crew 递减，装填时间相应变长。
 */
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const r = await build({
    stdin: { contents: "export * from './src/sim/world'; export { formUp, advance } from './src/sim/strategy'; export { alignBattalionCompanies } from './src/sim/battalion'; export { gunFire, crewOffset, refreshBattery } from './src/sim/artillery'; export { evaluateCavalryAI } from './src/sim/cavalry';", resolveDir: process.cwd() },
    bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent'
});
const { SimWorld, formUp, alignBattalionCompanies, gunFire, crewOffset, evaluateCavalryAI, advance, refreshBattery } =
    await import('data:text/javascript;base64,' + Buffer.from(r.outputFiles[0].text).toString('base64'));

function isolateWorld(seed = 505) {
    const w = new SimWorld(2400, seed);
    w.weather = 'clear';
    w.tick = w.deployEnd + 600;
    w.director.cannonadeEnd = [w.deployEnd, w.deployEnd];
    w.reinforcement = null;
    w.layout.woods = []; w.layout.farms = []; w.layout.farm = null; w.layout.ridgeOwner = -1; w.layout.ridges = [];
    w.crowd.reset(w.layout);
    for (const b of w.battalions) {
        b.order = 'hold'; b.skirmishers = [];
        b.x = b.homeX = b.gx = b.faction === 0 ? 300 : 15700;
        b.y = b.homeY = b.gy = 300;
        alignBattalionCompanies(w, b, true);
    }
    for (const c of w.companies) {
        c.order = 'hold'; c.forced = -1; c.status = 'steady';
        c.chargePhase = 'idle'; c.cavTask = 'none'; c.restUntil = 0;
        if (c.battalion < 0 || c.battalionSlot < 0) {
            c.x = c.homeX = c.gx = c.faction === 0 ? 300 : 15700;
            c.y = c.homeY = c.gy = 7600;
            formUp(c);
        } else {
            formUp(c);
        }
    }
    return w;
}

function placeCompany(c, x, y, hx, hy, form) {
    c.x = c.homeX = c.gx = x; c.y = c.homeY = c.gy = y;
    c.hx = hx; c.hy = hy; c.formation = form; c.formUntil = 0; c.morale = c.base = 75; c.status = 'steady';
    formUp(c);
    if (c.kind === 'field_cannon') {
        const a = Math.atan2(hy, hx);
        for (const g of c.members.filter(u => u.crewIds)) { g.aim = a; g.reaimTargetAim = a; g.reaimKind = 'none'; g.reaimUntil = 0; g.crew = 6; g.cooldown = 0; }
    }
}

function placeOneGun(w, battery, x, y, facing) {
    placeCompany(battery, x, y, facing, 0, 'battery');
    const gun = battery.members.find(u => u.crewIds);
    for (const u of battery.members) {
        if (u === gun) continue;
        if (u.gunId !== gun.id) { u.hp = 0; continue; }
        const [dx, dy] = crewOffset(u.crewStation, gun.aim);
        u.x = u.px = gun.x + dx;
        u.y = u.py = gun.y + dy;
    }
    battery.alive = 1 + gun.crewIds.length;
    return gun;
}

// ---- S5: 骑兵 2500px 外，敌步兵营正在对射且侧翼暴露 -> 绕侧翼菱形冲锋，冲击速度 >= 200 ----
function testS5() {
    const w = isolateWorld(501);
    const b0 = w.battalions.find(b => b.faction === 0 && b.kind === 'line_infantry');
    const b1 = w.battalions.find(b => b.faction === 1 && b.kind === 'line_infantry');
    const cav = w.companies.find(c => c.faction === 0 && c.kind === 'cuirassier' && c.line !== 5);
    // 双方步兵营正面 820px 对射
    b0.x = b0.homeX = b0.gx = 7600; b0.y = b0.homeY = b0.gy = 4000; b0.hx = 1; b0.hy = 0; b0.order = 'hold'; b0.firingSince = w.tick - 120; b0.stoppedAt = w.tick - 120; b0.aligned = true;
    b1.x = b1.homeX = b1.gx = 8420; b1.y = b1.homeY = b1.gy = 4000; b1.hx = -1; b1.hy = 0; b1.order = 'hold'; b1.firingSince = w.tick - 120; b1.stoppedAt = w.tick - 120; b1.aligned = true;
    alignBattalionCompanies(w, b0, true); alignBattalionCompanies(w, b1, true);
    for (const id of [...b0.companies, ...b1.companies]) { const c = w.companies[id]; c.formation = 'line'; formUp(c); }
    // 我方骑兵位于 2500px 外的斜后侧翼
    placeCompany(cav, 6800, 2100, 1, 0, 'column');
    w.hash.rebuild(w.units); w.sight.scan(w);

    let impact = null;
    for (let i = 0; i < 1200; i++) {
        w.step();
        impact = w.cavalryImpacts.find(imp => imp.company === cav.id);
        if (impact) break;
    }
    console.log('S5:', impact);
    assert.ok(impact, 'S5: 骑兵应完成对暴露侧翼步兵营的冲锋冲击');
    assert.equal(impact.formation, 'diamond', 'S5: 冲击时应为菱形队形');
    assert.ok(impact.speed >= 200, `S5: 冲击速度应 >= 200，实测 ${impact.speed.toFixed(1)}`);
}

// ---- S6: 敌骑兵连以小跑朝己方骑兵移动，距离 1100px -> 区分小跑经过、冲骑兵和冲步兵 ----
function testS6() {
    const w = isolateWorld(602);
    const c0 = w.companies.find(c => c.faction === 0 && c.kind === 'cuirassier' && c.line !== 5);
    const c1 = w.companies.find(c => c.faction === 1 && c.kind === 'cuirassier' && c.line !== 5);
    placeCompany(c0, 7000, 4000, 1, 0, 'diamond');
    placeCompany(c1, 8100, 4000, -1, 0, 'diamond');
    // 敌骑兵以小跑朝己方移动
    c1.order = 'hold'; c1.homeX = 6800; c1.homeY = 4000; c1.cavSpeed = 140; c1.vx = -140; c1.vy = 0;
    w.hash.rebuild(w.units); w.sight.scan(w);

    const foot = w.companies.find(c => !c.faction && c.kind === 'line_infantry');
    placeCompany(foot, 7050, 4000, 1, 0, 'line');
    evaluateCavalryAI(w, 0, [c0, foot], [c1]);
    assert.notEqual(c0.cavTask, 'counter', 'S6: 小跑经过时不应反冲锋');
    c1.order = 'charge'; c1.forced = c0.id;
    evaluateCavalryAI(w, 0, [c0, foot], [c1]);
    assert.notEqual(c0.cavTask, 'counter', 'S6: 骑兵之间不应因迎击循环触发反冲锋');
    c1.forced = foot.id;
    evaluateCavalryAI(w, 0, [c0, foot], [c1]);
    assert.equal(c0.cavTask, 'counter', 'S6: 敌骑朝本方步兵冲来时应迎击');
    console.log('S6: 三种反冲锋判定通过');
}

// ---- S7: 一门炮朝东，敌人在正北方 -> 不开火，经 G4 (>= 150 tick) 转向后才开火 ----
function testS7() {
    const w = isolateWorld(703);
    const bat = w.companies.find(c => c.faction === 0 && c.kind === 'field_cannon');
    const enemy = w.companies.find(c => c.faction === 1 && c.kind === 'line_infantry');
    // 只留第一门炮做精准单炮测试
    const gun = placeOneGun(w, bat, 8000, 4600, 1);
    placeCompany(enemy, 8000, 3200, 0, 1, 'line');  // 正北方 (角度 -90°)
    enemy.battalion = -1;
    gun.aim = 0; gun.reaimKind = 'none'; gun.reaimUntil = 0; gun.cooldown = 0;
    w.hash.rebuild(w.units); w.sight.scan(w);

    const before = w.artilleryStats.arcViolations;
    assert.equal(gunFire(w, gun, bat, enemy), false);
    assert.equal(w.artilleryStats.arcViolations, before + 1);
    assert.equal(w.rounds.length, 0);

    const startTick = w.tick;
    let firstFireTick = -1, sawLimber = false;
    for (let i = 0; i < 360; i++) {
        w.step();
        if (gun.reaimKind === 'limber') sawLimber = true;
        if (w.events.some(e => e.type === 'fire' && e.unitId === gun.id)) {
            firstFireTick = w.tick - startTick;
            break;
        }
    }
    console.log('S7:', { sawLimber, firstFireTick, finalAimDeg: +(gun.aim * 180 / Math.PI).toFixed(1) });
    assert.ok(sawLimber, 'S7: 正北偏角 90° > 30° 应触发挂车转向（G4）');
    assert.ok(firstFireTick >= 150, `S7: 挂车转向耗时应 >= 150 tick 后才开火，实测 ${firstFireTick}`);
}

// ---- S8: 步兵集中火枪射击一门炮 -> crew 递减，装填时间相应变长 ----
function testS8() {
    const w = isolateWorld(804);
    const bat = w.companies.find(c => c.faction === 1 && c.kind === 'field_cannon');
    const shooters = w.companies.filter(c => c.faction === 0 && c.kind === 'line_infantry').slice(0, 3);
    const gun = placeOneGun(w, bat, 8000, 4000, -1);
    gun.hp = 800;
    shooters.forEach((sc, idx) => {
        sc.battalion = -1;
        placeCompany(sc, 7550, 3900 + idx * 100, 1, 0, 'line');
        sc.forced = bat.id;
    });
    w.hash.rebuild(w.units); w.sight.scan(w);

    const before = w.ballistics.crewDeaths;
    for (let i = 0; i < 1200 && w.ballistics.crewDeaths === before; i++) w.step();
    assert.ok(gun.crewIds.some(id => w.units[id].hp <= 0), 'S8: 实体炮手应有减员');
    assert.ok(w.ballistics.crewDeaths > before, 'S8: 记录一次实体射线造成的炮手减员');

    function reloadWith(count) {
        const board = isolateWorld(804);
        const battery = board.companies.find(c => c.faction === 1 && c.kind === 'field_cannon');
        const target = board.companies.find(c => c.faction === 0 && c.kind === 'line_infantry');
        const piece = placeOneGun(board, battery, 8000, 4000, -1);
        placeCompany(target, piece.x - 400, piece.y, 1, 0, 'line');
        for (const id of piece.crewIds.slice(count)) board.units[id].hp = 0;
        board.hash.rebuild(board.units);
        assert.equal(gunFire(board, piece, battery, target), true, 'S8: 炮位能够开火');
        assert.equal(piece.crew, count);
        const initial = piece.cooldown;
        if (count === 6) {
            const crew = piece.crewIds.map(id => board.units[id]);
            for (const u of crew) u.x += 200;
            refreshBattery(board,battery);
            assert.equal(piece.crew,0);
            const work = piece.reloadWork;
            for (let i=0;i<5;i++) advance(board,piece);
            assert.equal(piece.reloadWork,work,'炮手离岗时装填进度暂停');
            for (const u of crew.slice(0,3)) u.x -= 200;
            refreshBattery(board,battery);
            assert.equal(piece.crew,3);
            advance(board,piece);
            assert.equal(piece.reloadWork,work-3,'三人返回炮位后从原有进度继续装填');
            const wagon=board.logistics.wagons.find(v=>v.faction===battery.faction && v.sector===battery.sector);
            wagon.stock=4;
            piece.readyRounds=0;
            refreshBattery(board,battery);
            assert.ok(piece.supplyRun.arrival>board.tick);
            assert.equal(wagon.stock,4);
            const nextPiece=battery.members.find(u=>u!==piece && u.crewIds);
            if(nextPiece){
                nextPiece.hp=100;
                nextPiece.readyRounds=0;
                refreshBattery(board,battery);
                assert.equal(nextPiece.supplyRun,undefined,'同一辆车不能同时响应第二门炮');
            }
            board.tick=piece.supplyRun.arrival;
            refreshBattery(board,battery);
            refreshBattery(board,battery);
            assert.equal(piece.readyRounds,4,'空弹堆只接收仓库的实际库存');
            assert.equal(wagon.stock,0,'同一批补给只扣一次库存');
        }
        return initial;
    }
    const full = reloadWith(6), reduced = reloadWith(3);
    console.log('S8:', {crewDeaths: w.ballistics.crewDeaths - before, full, reduced});
    assert.equal(reduced, 2 * full, 'S8: 同一随机状态与炮位，三人在岗装填时间为六人的两倍');
}

function movingSquare() {
    const w=isolateWorld(816);
    const riders=w.companies.find(c=>c.kind==='cuirassier' && c.line===3 && c.faction===0);
    const square=w.companies.find(c=>c.kind==='line_infantry' && c.faction===1);
    placeCompany(square,8000,4000,-1,0,'square');
    const horse=riders.members[0];
    const half=Math.ceil(square.capacity/4)*6.5;
    const gate=square.members.reduce((a,b)=>Math.abs(b.x-(square.x-half))+Math.abs(b.y-square.y)<Math.abs(a.x-(square.x-half))+Math.abs(a.y-square.y)?b:a);
    horse.x=horse.px=square.x-half-32;horse.y=horse.py=gate.y;
    riders.forced=square.id;riders.order='charge';
    horse.rearUntil=w.tick+12;
    w.hash.rebuild(w.units);
    advance(w,horse);
    assert.ok(horse.x<horse.px && horse.px-horse.x<3,'已停下的马也应随逼近的方阵逐步让开');
    assert.equal(horse.pose,'rear');
    const restoreX=horse.x;
    for(const u of square.members) if(Math.abs(u.y-horse.y)<26)u.downUntil=w.tick+30;
    w.hash.rebuild(w.units);
    advance(w,horse);
    assert.equal(horse.x,restoreX,'最近阵面有真实缺口时不再强制退让');
}
movingSquare();
testS5();
testS6();
testS7();
testS8();
console.log('All Task 14 scenarios (S5-S8) PASSED!');
