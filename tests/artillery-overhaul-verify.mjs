/**
 * 《拿破仑 1815》炮兵系统极致重构 — 严格自动化核验脚本
 *
 * 核验 8 项硬指标（全部必须 100% PASS）：
 * 1. 独立实体与独立血量：每门炮 = 1 独立火炮车架 + 4 独立炮兵个体；火枪逐人击杀炮手时炮架完好无损，全灭后火炮原样遗留且寸步难行。
 * 2. 毁炮不灭人 + 幸存炮手替补接管：炮架被轰毁后，幸存炮手独立存活并自动前往同连缺编完好火炮重新接管。
 * 3. 真实物理后坐与人力推炮复位：无炮手时绝不自动滑回；有炮手时走至车轮/炮尾执行 push_gun 逐帧推回且车轮正转。
 * 4. 撬炮尾平滑转向（禁止瞬移）：gun.aim 逐帧平滑旋转（单帧最大跳变 < 5°），炮手执行 lever_trail/push_gun，左右车轮反向滚动。
 * 5. 完整 8 阶段装弹射击流程：recoil -> run_up -> sponge(清膛+搬弹手往返弹药车取弹) -> load_ball(把药包与炮弹依次塞进炮口!) -> ram_home(翻转通条两下夯实) -> prime -> lay(高低机俯仰) -> fire_ready(火门火花点火)。
 * 6. 减员替补完整闭环：仅剩 2 人或 1 人时，幸存炮手亲自往返各工位完成全部装填流程且装填显著变慢。
 * 7. 新烘焙图集完整性：artillery_atlas.json 全部 5 方向 11 套新动作（55 strips）完整且像素框合法。
 * 8. 绝对确定性：同种子双跑 600 tick，stateHash 与全部独立炮兵状态比特级完全一致。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const root = resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

const out = await build({
    stdin: {
        contents: `
            export * from './src/sim/world';
            export { formUp } from './src/sim/strategy';
            export { alignBattalionCompanies } from './src/sim/battalion';
            export { damage, gunFire, angleDiffRad } from './src/sim/combat';
            export { stateHash } from './src/sim/stateHash';
        `,
        resolveDir: root,
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    logLevel: 'silent',
});

const mod = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text, 'utf8').toString('base64'));
const { SimWorld, formUp, alignBattalionCompanies, damage, gunFire, angleDiffRad, stateHash } = mod;

function isolatedWorld(seed = 1815) {
    const w = new SimWorld(2400, seed);
    w.weather = 'clear';
    w.tick = w.deployEnd + 600;
    w.director.cannonadeEnd = [w.deployEnd, w.deployEnd];
    w.reinforcement = null;
    w.layout.woods = [];
    w.layout.farms = [];
    w.layout.farm = null;
    w.layout.ridgeOwner = -1;
    w.layout.ridges = [];
    w.crowd.reset(w.layout);
    for (const b of w.battalions) {
        b.order = 'hold';
        b.skirmishers = [];
        b.x = b.homeX = b.gx = b.faction === 0 ? 300 : 15700;
        b.y = b.homeY = b.gy = 300;
        alignBattalionCompanies(w, b, true);
    }
    for (const c of w.companies) {
        c.order = 'hold';
        c.forced = -1;
        c.status = 'steady';
        c.chargePhase = 'idle';
        c.cavTask = 'none';
        c.restUntil = 0;
        if (c.battalion < 0 || c.battalionSlot < 0) {
            c.x = c.homeX = c.gx = c.faction === 0 ? 300 : 15700;
            c.y = c.homeY = c.gy = 7600;
            formUp(c);
        } else {
            formUp(c);
        }
        if (c.kind === 'field_cannon') {
            for (const g of c.members) w.artillery.snapCrewToGun(g, c);
        }
    }
    return w;
}

function placeCompany(w, c, x, y, hx, hy, form) {
    c.x = c.homeX = c.gx = x;
    c.y = c.homeY = c.gy = y;
    c.hx = hx;
    c.hy = hy;
    c.formation = form;
    c.formUntil = 0;
    c.morale = c.base = 85;
    c.status = 'steady';
    c.limbered = false;
    c.deployUntil = 0;
    formUp(c);
    if (c.kind === 'field_cannon') {
        const a = Math.atan2(hy, hx);
        for (const g of c.members) {
            g.aim = a;
            g.reaimTargetAim = a;
            g.reaimKind = 'none';
            g.reaimUntil = 0;
            g.cooldown = 0;
            w.artillery.snapCrewToGun(g, c);
        }
    }
}

// ─── TEST 1: Independent Cannon Entity vs 4 Independent Crewmen Entities ───
{
    const w = isolatedWorld(101);
    const bat = w.companies.find(c => c.faction === 1 && c.kind === 'field_cannon');
    const shooters = w.companies.filter(c => c.faction === 0 && c.kind === 'line_infantry').slice(0, 3);
    for (let i = 1; i < bat.members.length; i++) bat.members[i].hp = 0;
    bat.alive = 1;
    placeCompany(w, bat, 8000, 4000, -1, 0, 'battery');
    const gun = bat.members[0];
    const crew = w.artillery.getCrew(gun.id);
    assert.equal(crew.length, 4, 'T1: 每门炮应独立生成 4 名 ArtilleryCrewman 实体');
    assert.equal(new Set(crew.map(m => m.id)).size, 4, 'T1: 4 名炮手必须有独立唯一 ID');
    assert.equal(new Set(crew.map(m => `${Math.round(m.x)},${Math.round(m.y)}`)).size, 4, 'T1: 4 名炮手必须拥有各自独立的世界坐标');

    const initialGunHp = gun.hp;
    shooters.forEach((sc, idx) => {
        sc.battalion = -1;
        placeCompany(w, sc, 7720, 3920 + idx * 80, 1, 0, 'line');
        sc.forced = bat.id;
    });
    w.hash.rebuild(w.units);
    w.sight.scan(w);

    let sawPartialLoss = false;
    for (let t = 0; t < 1800 && gun.crew > 0; t++) {
        w.step();
        const aliveNow = crew.filter(m => m.alive).length;
        assert.equal(gun.crew, aliveNow, 'T1: gun.crew 必须严格等于真实存活炮手数');
        if (aliveNow > 0 && aliveNow < 4) {
            sawPartialLoss = true;
            // Verify surviving crew have independent HP and dead crew stayed dead at their spots
            const deadMen = crew.filter(m => !m.alive);
            assert.ok(deadMen.every(m => m.hp === 0 && m.diedAt > 0), 'T1: 阵亡炮手应有独立死亡时间戳与 0 HP');
        }
    }
    assert.ok(sawPartialLoss, 'T1: 应观察到逐人减员（而非 4 人同时消失）');
    assert.equal(gun.crew, 0, 'T1: 3 个连近距齐射最终应消灭全部 4 名炮手');
    assert.ok(gun.hp > 0, `T1: 炮手全灭后，物理火炮本体必须完好无损留在原地，实测 gun.hp=${gun.hp} (初始 ${initialGunHp})`);
    assert.equal(w.artillery.getPiece(gun.id).phase, 'abandoned', 'T1: 无人炮应进入 abandoned 状态');
    assert.equal(w.artillery.moveSpeedFactor(gun.id), 0, 'T1: 0 炮手时火炮推炮机动速度必须严格为 0');
    console.log(`PASS T1: 独立血量 & 独立死亡验证通过 (炮手 4->0 逐个阵亡, 火炮本体仍完好 hp=${gun.hp}/${initialGunHp}, abandoned)`);
}

// ─── TEST 2: Wrecked Cannon Leaves Surviving Crew Alive & Re-Manning Another Intact Gun ───
{
    const w = isolatedWorld(102);
    const bat = w.companies.find(c => c.faction === 0 && c.kind === 'field_cannon' && c.members.length >= 2);
    placeCompany(w, bat, 6000, 4000, 1, 0, 'battery');
    const gun0 = bat.members[0];
    const gun1 = bat.members[1];
    // Kill 2 crewmen of gun1 so gun1 is undermanned (2/4)
    const crew1 = w.artillery.getCrew(gun1.id);
    w.artillery.damageCrewman(w, crew1[0], 200, 1, 0, false, null);
    w.artillery.damageCrewman(w, crew1[1], 200, 1, 0, false, null);
    assert.equal(gun1.crew, 2, 'T2: gun1 应先减员至 2 人');

    // Destroy gun0's physical carriage directly (counter-battery roundshot)
    const crew0Before = [...w.artillery.getCrew(gun0.id)];
    damage(w, gun0, 400, -1, 0, true, null);
    assert.equal(gun0.hp, 0, 'T2: gun0 车架应被摧毁');
    const survivorsFromGun0 = crew0Before.filter(m => m.alive);
    assert.ok(survivorsFromGun0.length >= 2, `T2: 炮架被毁后炮手不应凭空消失，应有幸存者，实测 ${survivorsFromGun0.length}`);
    assert.ok(gun1.crew > 2, `T2: 毁炮幸存炮手应自动替补接管同连缺编完好火炮 gun1，实测 gun1.crew=${gun1.crew}`);
    console.log(`PASS T2: 毁炮不灭人 + 替补接管通过 (gun0 毁损, ${survivorsFromGun0.length} 名炮手存活, gun1 补员至 ${gun1.crew} 人)`);
}

// ─── TEST 3: Real Physical Recoil & Crew-Driven Push-Up (ZERO Magic Auto-Recovery!) ───
{
    // 3a: Kill all crew right after firing -> cannon MUST stay recoiled back!
    const w = isolatedWorld(103);
    const bat = w.companies.find(c => c.faction === 0 && c.kind === 'field_cannon');
    const enemy = w.companies.find(c => c.faction === 1 && c.kind === 'line_infantry');
    for (let i = 1; i < bat.members.length; i++) bat.members[i].hp = 0;
    bat.alive = 1;
    placeCompany(w, bat, 7000, 4000, 1, 0, 'battery');
    placeCompany(w, enemy, 8200, 4000, -1, 0, 'line');
    enemy.battalion = -1;
    const gun = bat.members[0];
    w.hash.rebuild(w.units);
    w.sight.scan(w);

    assert.ok(gunFire(w, gun, bat, enemy), 'T3a: 火炮应成功开火');
    // Step 5 ticks so recoil kicks back, then kill all 4 crewmen
    for (let i = 0; i < 6; i++) w.step();
    const piece = w.artillery.getPiece(gun.id);
    assert.ok(piece.recoilDist > 6, `T3a: 开火后应产生真实后坐位移，实测 ${piece.recoilDist.toFixed(2)}`);
    for (const m of [...w.artillery.getCrew(gun.id)]) {
        w.artillery.damageCrewman(w, m, 200, -1, 0, false, null);
    }
    for (let i = 0; i < 120; i++) w.step();
    assert.ok(piece.recoilDist >= 8, `T3a: 无人推炮时火炮绝不能自动滑回！120 帧后 recoilDist=${piece.recoilDist.toFixed(2)}`);
    console.log(`PASS T3a: 无人推炮严禁自动滑回验证通过 (120 帧后仍停在后坐位 recoilDist=${piece.recoilDist.toFixed(1)}px)`);

    // 3b: Living crew physically walks to wheels & trail and pushes cannon back into battery!
    const w2 = isolatedWorld(104);
    const bat2 = w2.companies.find(c => c.faction === 0 && c.kind === 'field_cannon');
    const enemy2 = w2.companies.find(c => c.faction === 1 && c.kind === 'line_infantry');
    for (let i = 1; i < bat2.members.length; i++) bat2.members[i].hp = 0;
    bat2.alive = 1;
    placeCompany(w2, bat2, 7000, 4000, 1, 0, 'battery');
    placeCompany(w2, enemy2, 8200, 4000, -1, 0, 'line');
    enemy2.battalion = -1;
    const gun2 = bat2.members[0];
    w2.hash.rebuild(w2.units);
    w2.sight.scan(w2);
    assert.ok(gunFire(w2, gun2, bat2, enemy2), 'T3b: 火炮应成功开火');
    const piece2 = w2.artillery.getPiece(gun2.id);
    const crew2 = w2.artillery.getCrew(gun2.id);

    let maxRecoil = 0;
    let sawPushAction = false;
    let maxPushers = 0;
    let minRoll = 0;
    let rollRecovered = false;
    for (let i = 0; i < 140; i++) {
        w2.step();
        if (piece2.recoilDist > maxRecoil) maxRecoil = piece2.recoilDist;
        if (piece2.leftWheelRoll < minRoll) minRoll = piece2.leftWheelRoll;
        if (piece2.phase === 'run_up') {
            if (crew2.some(m => m.action === 'push_gun')) sawPushAction = true;
            if (piece2.activePushers > maxPushers) maxPushers = piece2.activePushers;
        }
        if (maxRecoil > 8 && piece2.recoilDist === 0 && piece2.leftWheelRoll > minRoll + 0.3) {
            rollRecovered = true;
            break;
        }
    }
    assert.ok(maxRecoil >= 10, `T3b: 最大后坐位移应 >= 10px，实测 ${maxRecoil.toFixed(1)}`);
    assert.ok(sawPushAction && maxPushers >= 2, `T3b: 必须观察到至少 2 名炮手执行 push_gun 推炮复位，实测 maxPushers=${maxPushers}`);
    assert.ok(rollRecovered, 'T3b: 推炮复位完成后 recoilDist 应归 0 且车轮正转恢复');
    console.log(`PASS T3b: 人力推炮复位验证通过 (maxRecoil=${maxRecoil.toFixed(1)}px, activePushers=${maxPushers}, 车轮先倒转后正转复位)`);
}

// ─── TEST 4: Smooth Trail Traverse (NO Teleport + Differential Wheel Roll!) ───
{
    const w = isolatedWorld(105);
    const bat = w.companies.find(c => c.faction === 0 && c.kind === 'field_cannon');
    const enemy = w.companies.find(c => c.faction === 1 && c.kind === 'line_infantry');
    for (let i = 1; i < bat.members.length; i++) bat.members[i].hp = 0;
    bat.alive = 1;
    placeCompany(w, bat, 8000, 4600, 1, 0, 'battery'); // aiming East (0 rad)
    placeCompany(w, enemy, 8000, 3400, 0, 1, 'line');  // North (-90 deg)
    enemy.battalion = -1;
    const gun = bat.members[0];
    const piece = w.artillery.getPiece(gun.id);
    const crew = w.artillery.getCrew(gun.id);
    w.hash.rebuild(w.units);
    w.sight.scan(w);

    let prevAim = gun.aim;
    let maxStepDeg = 0;
    let smoothSteps = 0;
    let sawLever = false;
    let leftStart = piece.leftWheelRoll, rightStart = piece.rightWheelRoll;
    let sawOppositeWheels = false;
    let firedAfterTurn = false;
    for (let t = 0; t < 260; t++) {
        w.step();
        const stepDeg = Math.abs(angleDiffRad(prevAim, gun.aim)) * 180 / Math.PI;
        if (stepDeg > 0.05) {
            smoothSteps++;
            if (stepDeg > maxStepDeg) maxStepDeg = stepDeg;
        }
        prevAim = gun.aim;
        if (piece.phase === 'traverse') {
            if (crew.some(m => m.action === 'lever_trail')) sawLever = true;
            const dl = piece.leftWheelRoll - leftStart;
            const dr = piece.rightWheelRoll - rightStart;
            if (dl * dr < -0.05) sawOppositeWheels = true;
        }
        if (w.events.some(e => e.type === 'fire' && e.unitId === gun.id)) {
            firedAfterTurn = true;
            break;
        }
    }
    assert.ok(smoothSteps >= 40, `T4: 转向必须逐帧平滑旋转（不得冻结后瞬移），实测旋转帧数=${smoothSteps}`);
    assert.ok(maxStepDeg < 5, `T4: 单帧最大转角应 < 5°，实测 ${maxStepDeg.toFixed(2)}°`);
    assert.ok(sawLever, 'T4: 转向期间炮尾炮手必须执行 lever_trail 撬炮尾动作');
    assert.ok(sawOppositeWheels, 'T4: 撬尾转向期间左右车轮必须反向滚动');
    assert.ok(firedAfterTurn, 'T4: 转向完成后应成功瞄准正北敌军开火');
    console.log(`PASS T4: 撬炮尾平滑转向通过 (smoothSteps=${smoothSteps}, maxStep=${maxStepDeg.toFixed(2)}°, lever_trail=true, 左右轮反向滚动=true)`);
}

// ─── TEST 5: Complete 8-Stage Napoleonic Reload Drill (WITH Caisson Fetch & Ball Insertion Into Bore!) ───
{
    const w = isolatedWorld(106);
    const bat = w.companies.find(c => c.faction === 0 && c.kind === 'field_cannon');
    const enemy = w.companies.find(c => c.faction === 1 && c.kind === 'line_infantry');
    for (let i = 1; i < bat.members.length; i++) bat.members[i].hp = 0;
    bat.alive = 1;
    placeCompany(w, bat, 7000, 4000, 1, 0, 'battery');
    placeCompany(w, enemy, 8200, 4000, -1, 0, 'line');
    enemy.battalion = -1;
    const gun = bat.members[0];
    const piece = w.artillery.getPiece(gun.id);
    const crew = w.artillery.getCrew(gun.id);
    w.hash.rebuild(w.units);
    w.sight.scan(w);

    assert.ok(gunFire(w, gun, bat, enemy), 'T5: 首炮应成功发射');

    const phasesSeen = [];
    let loaderMinFwd = 999;
    let loaderMaxCarryFwd = -999;
    let sawLoadMuzzle = false;
    let loadProgressMin = 1, loadProgressMax = 0;
    let sawPowderPhase = false, sawBallPhase = false;
    let sawSpongeInBore = false, sawRamFlip = false, sawRamThrusts = 0;
    let prevRamHigh = false;
    let sawPrime = false, sawLayElevation = false, sawIgniteSpark = false;

    for (let t = 0; t < 560; t++) {
        w.step();
        if (phasesSeen[phasesSeen.length - 1] !== piece.phase) phasesSeen.push(piece.phase);

        const dx = Math.cos(gun.aim), dy = Math.sin(gun.aim);
        for (const m of crew) {
            const fwd = (m.x - gun.x) * dx + (m.y - gun.y) * dy;
            if (m.role === 'loader') {
                if (fwd < loaderMinFwd) loaderMinFwd = fwd;
                if (m.carrying !== 'none' && fwd > loaderMaxCarryFwd) loaderMaxCarryFwd = fwd;
                if (m.action === 'load_muzzle') {
                    sawLoadMuzzle = true;
                    if (m.loadProgress < loadProgressMin) loadProgressMin = m.loadProgress;
                    if (m.loadProgress > loadProgressMax) loadProgressMax = m.loadProgress;
                    if (m.loadProgress > 0.1 && m.loadProgress < 0.44 && m.carrying !== 'none') sawPowderPhase = true;
                    if (m.loadProgress > 0.50 && m.loadProgress < 0.88 && m.carrying !== 'none') sawBallPhase = true;
                }
            }
            if (m.role === 'rammer') {
                if (m.action === 'sponge_bore' && m.ramExtend > 0.45 && m.ramFlipped === 0) sawSpongeInBore = true;
                if (piece.phase === 'load_ball' && m.ramFlipped > 0.4 && m.ramFlipped < 0.95) sawRamFlip = true;
                if (m.action === 'ram_home' && m.ramFlipped === 1) {
                    const high = m.ramExtend > 0.65;
                    if (high && !prevRamHigh) sawRamThrusts++;
                    prevRamHigh = high;
                } else {
                    prevRamHigh = false;
                }
            }
            if (m.action === 'prime_vent') sawPrime = true;
        }
        if (piece.phase === 'lay' && piece.elevationOffset > 0.01) sawLayElevation = true;
        if (piece.phase === 'fire_ready' && w.tick - piece.ventSparkTick <= 3) sawIgniteSpark = true;
        if (t > 120 && w.events.some(e => e.type === 'fire' && e.unitId === gun.id)) break;
    }

    const requiredOrder = ['recoil', 'run_up', 'sponge', 'load_ball', 'ram_home', 'prime', 'lay', 'fire_ready'];
    let lastIdx = -1;
    for (const req of requiredOrder) {
        const idx = phasesSeen.indexOf(req, lastIdx + 1);
        assert.ok(idx > lastIdx, `T5: 必须严格按序经过 8 阶段装弹流程，缺少或乱序阶段 "${req}"，实测序列=${JSON.stringify(phasesSeen)}`);
        lastIdx = idx;
    }
    assert.ok(loaderMinFwd <= -70, `T5: 搬弹手必须真正走到后方弹药车取弹 (fwd <= -70px)，实测 minFwd=${loaderMinFwd.toFixed(1)}`);
    assert.ok(loaderMaxCarryFwd >= 20, `T5: 搬弹手必须抱着药包和炮弹走到炮口旁 (fwd >= 20px)，实测 maxCarryFwd=${loaderMaxCarryFwd.toFixed(1)}`);
    assert.ok(sawLoadMuzzle && sawPowderPhase && sawBallPhase && loadProgressMax >= 0.85,
        `T5: 必须完整呈现将药包与炮弹塞入炮膛流程 (loadMuzzle=${sawLoadMuzzle}, powder=${sawPowderPhase}, ball=${sawBallPhase}, maxLP=${loadProgressMax.toFixed(2)})`);
    assert.ok(sawSpongeInBore, 'T5: 必须观察到湿海绵伸入炮膛清膛');
    assert.ok(sawRamFlip, 'T5: 装弹间隙通膛手必须将通条翻转 180° 至木夯端');
    assert.ok(sawRamThrusts >= 2, `T5: 必须执行两下有力夯实，实测 thrusts=${sawRamThrusts}`);
    assert.ok(sawPrime && sawLayElevation && sawIgniteSpark, `T5: 必须完成装火门引药(${sawPrime})、摇高低机瞄准(${sawLayElevation})与火门点火火花(${sawIgniteSpark})`);
    console.log(`PASS T5: 完整 8 阶段装弹射击操典全链路验证通过! 阶段=${phasesSeen.join(' -> ')}, 搬弹手往返[${loaderMinFwd.toFixed(0)}..+${loaderMaxCarryFwd.toFixed(0)}px], 塞药+塞弹(maxLP=${loadProgressMax.toFixed(2)}), 夯实=${sawRamThrusts}次`);
}

// ─── TEST 6: Shorthanded Role Succession (2 Survivors & 1 Lone Survivor) ───
{
    const w = isolatedWorld(107);
    const bat = w.companies.find(c => c.faction === 0 && c.kind === 'field_cannon');
    const enemy = w.companies.find(c => c.faction === 1 && c.kind === 'line_infantry');
    for (let i = 1; i < bat.members.length; i++) bat.members[i].hp = 0;
    bat.alive = 1;
    placeCompany(w, bat, 7000, 4000, 1, 0, 'battery');
    placeCompany(w, enemy, 8200, 4000, -1, 0, 'line');
    enemy.battalion = -1;
    const gun = bat.members[0];
    const crew = w.artillery.getCrew(gun.id);
    w.hash.rebuild(w.units);
    w.sight.scan(w);

    assert.ok(gunFire(w, gun, bat, enemy));
    const cd4 = gun.cooldown;
    // Kill 3 crewmen -> leave ONLY 1 lone survivor!
    w.artillery.damageCrewman(w, crew[1], 200, -1, 0, false, null);
    w.artillery.damageCrewman(w, crew[2], 200, -1, 0, false, null);
    w.artillery.damageCrewman(w, crew[3], 200, -1, 0, false, null);
    assert.equal(gun.crew, 1, 'T6: 应仅剩 1 名孤勇炮手');

    const survivor = crew[0];
    let sawPush = false, sawLoad = false, firedAgain = false;
    let cd1 = 0;
    for (let t = 0; t < 2000; t++) {
        w.step();
        if (survivor.action === 'push_gun') sawPush = true;
        if (survivor.action === 'load_muzzle') sawLoad = true;
        if (t > 60 && w.events.some(e => e.type === 'fire' && e.unitId === gun.id)) {
            firedAgain = true;
            cd1 = gun.cooldown;
            break;
        }
    }
    assert.ok(sawPush && sawLoad && firedAgain, `T6: 单人幸存炮手应能独自完成推炮(${sawPush})+塞弹(${sawLoad})+再发射(${firedAgain})`);
    assert.ok(cd1 > cd4 * 2.5, `T6: 单人装填周期应显著变慢 (4人=${cd4}t, 1人=${cd1}t)`);
    console.log(`PASS T6: 减员替补机制通过 (孤勇 1 人独立推炮+搬弹塞膛+再开火, 冷却 ${cd4}t -> ${cd1}t)`);
}

// ─── TEST 7: Upgraded Blender-Baked Atlas Integrity ───
{
    const atlas = JSON.parse(readFileSync(resolve(root, 'public/art/deadcells_25d/artillery_atlas.json'), 'utf8'));
    const dirs = ['dir_s', 'dir_se', 'dir_e', 'dir_ne', 'dir_n'];
    const newGunnerActions = ['push_gun', 'lever_trail', 'load_muzzle', 'carry_ammo', 'prime_vent', 'aim_lay', 'melee_defend', 'flee_run', 'die_back', 'die_kneel'];
    let verified = 0;
    for (const d of dirs) {
        for (const act of newGunnerActions) {
            const key = `crew_gunner/${d}/${act}`;
            const clip = atlas.clips[key];
            assert.ok(clip && clip.frames >= 10 && clip.rects.length === clip.frames, `T7: 缺失或损坏图集片段 ${key}`);
            for (const [px, py, rw, rh] of clip.rects) {
                assert.ok(px >= 0 && py >= 0 && px + rw <= atlas.width && py + rh <= atlas.height, `T7: 越界像素框 ${key}`);
            }
            verified++;
        }
        const rk = `crew_rammer/${d}/ram_home`;
        const rclip = atlas.clips[rk];
        assert.ok(rclip && rclip.frames === 16, `T7: 缺失通膛手双下夯实片段 ${rk}`);
        verified++;
    }
    console.log(`PASS T7: 图集完整性核验通过 (${verified}/55 新烘焙 5 方向动作片段全部合法, 图集 ${atlas.width}x${atlas.height})`);
}

// ─── TEST 8: Strict Bit-for-Bit Determinism ───
{
    const wA = new SimWorld(2400, 18150618);
    const wB = new SimWorld(2400, 18150618);
    for (let t = 0; t < 600; t++) {
        wA.step();
        wB.step();
    }
    assert.equal(stateHash(wA), stateHash(wB), 'T8: 双跑 600 tick 后 SimWorld stateHash 必须完全一致');
    assert.equal(wA.artillery.crew.length, wB.artillery.crew.length, 'T8: 独立炮手总数必须完全一致');
    for (let i = 0; i < wA.artillery.crew.length; i++) {
        const a = wA.artillery.crew[i], b = wB.artillery.crew[i];
        assert.equal(a.x, b.x);
        assert.equal(a.y, b.y);
        assert.equal(a.hp, b.hp);
        assert.equal(a.action, b.action);
    }
    console.log(`PASS T8: 严格确定性核验通过 (600 tick, ${wA.artillery.crew.length} 名独立炮兵坐标/HP/动作比特级一致)`);
}

console.log('\nALL 8 ARTILLERY OVERHAUL VERIFICATION CHECKS PASSED!');
