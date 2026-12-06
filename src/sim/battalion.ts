import {applyIntent, commandIntent, setFrontage, setIntentCoords} from './commands';
import {artillery as isArtillery, guard as isGuard, lineTroop as isLineTroop, mounted as isMounted} from './units/abilities';
import type {Battalion, Company, Soldier} from './arenaTypes';
import type {SimWorld} from './world';
import {WIDTH, HEIGHT, behindCrest, inRect, inWoods, layout, movementAt} from './maps';
import {RANGE, PACE} from './scale';
import {dist, shake, battalionFireWindow, skirmishFire, VOLLEY_AIM_TICKS, BASE_RELOAD_CYCLE, GUARD_RELOAD_MULT, effectiveMusketRange, edgeDistanceToTarget} from './combat';
import {formationTicks} from './units/roster';
import {setFormation, reassignNearestSlots} from './strategy';
import {stepBattalionAutonomy} from './ai/reflex';

const LINE_SPACING = 13;
const COMPANY_GAP = 16; // 营内相邻两连侧翼净间距（≤ 30px）

export function isSkirmisherCompany(c: Company): boolean {
    return c.variant === 'voltigeur' || c.variant === 'rifles';
}

export function activeCompanies(w: SimWorld, b: Battalion): Company[] {
    const out: Company[] = [];
    for (const id of b.companies) {
        const c = w.companies[id];
        if (c && c.battalion === b.id && c.alive > 0 && c.status !== 'rout' && c.status !== 'gone') out.push(c);
    }
    return out;
}

export function companyHalfWidth(c: Company): number {
    const effFiles = Math.max(1, c.files - 2 * c.margin);
    if (c.frontage && (c.formation === 'line' || c.formation === 'column' || c.formation === 'battery')) {
        const denom = Math.max(1, c.files - 1);
        return Math.max(12, c.frontage * 0.5 * Math.max(1, effFiles - 1) / denom);
    }
    return Math.max(12, (effFiles - 1) * LINE_SPACING * 0.5);
}

/** 计算营内各活跃连沿横队切向 (-hy, hx) 的中心偏移，保证相邻侧翼间隙稳定在 COMPANY_GAP。 */
export function battalionOffsets(comps: Company[]): number[] {
    if (!comps.length) return [];
    const widths = comps.map(c => companyHalfWidth(c) * 2);
    const total = widths.reduce((s, v) => s + v, 0) + COMPANY_GAP * Math.max(0, comps.length - 1);
    const offsets: number[] = [];
    let cursor = -total * 0.5;
    for (let i = 0; i < comps.length; i++) {
        offsets.push(cursor + widths[i] * 0.5);
        cursor += widths[i] + COMPANY_GAP;
    }
    return offsets;
}

/** 测量营内相邻横队连对的连续性：间隙 ≤ 30px 且前后错位 ≤ 40px。 */
export function measureBattalionContinuity(w: SimWorld, b: Battalion): {ok: number; total: number; maxGap: number; maxSkew: number} {
    const comps = activeCompanies(w, b).filter(c => c.formation === 'line' && Math.abs(c.refuseAngle) < 0.1);
    if (comps.length < 2) return {ok: 0, total: 0, maxGap: 0, maxSkew: 0};
    const tx = -b.hy, ty = b.hx;
    let ok = 0, maxGap = 0, maxSkew = 0;
    for (let i = 0; i < comps.length - 1; i++) {
        const a = comps[i], b2 = comps[i + 1];
        const dx = b2.x - a.x, dy = b2.y - a.y;
        const lat = Math.abs(dx * tx + dy * ty);
        const gap = Math.max(0, lat - companyHalfWidth(a) - companyHalfWidth(b2));
        const skew = Math.abs(dx * b.hx + dy * b.hy);
        if (gap > maxGap) maxGap = gap;
        if (skew > maxSkew) maxSkew = skew;
        if (gap <= 30 && skew <= 40) ok++;
    }
    return {ok, total: comps.length - 1, maxGap, maxSkew};
}

/** 按营中心和朝向把营内各连的 homeX/homeY 与当前位置严格对齐（布阵时调用）。 */
export function alignBattalionCompanies(w: SimWorld, b: Battalion, moveNow = false) {
    const comps = activeCompanies(w, b);
    if (!comps.length) return;
    const offsets = battalionOffsets(comps);
    const tx = -b.hy, ty = b.hx;
    for (let i = 0; i < comps.length; i++) {
        const c = comps[i];
        c.battalionSlot = i;
        const px = Math.max(120, Math.min(WIDTH - 120, b.x + tx * offsets[i]));
        const py = Math.max(120, Math.min(HEIGHT - 120, b.y + ty * offsets[i]));
        applyIntent(c, {homeX:px, homeY:py});
        if (moveNow) {
            c.x = c.gx = px; c.y = c.gy = py;
            c.hx = b.hx; c.hy = b.hy;
        }
    }
    // 轻步兵/来复枪散兵连放在营前 400px
    const skirms = b.skirmishers.map(id => w.companies[id]).filter(c => c && c.alive > 0 && c.status !== 'gone');
    for (let i = 0; i < skirms.length; i++) {
        const sc = skirms[i];
        const lat = (i - (skirms.length - 1) * 0.5) * 260;
        const sx = Math.max(120, Math.min(WIDTH - 120, b.x + b.hx * 400 + tx * lat));
        const sy = Math.max(120, Math.min(HEIGHT - 120, b.y + b.hy * 400 + ty * lat));
        applyIntent(sc, {homeX:sx, homeY:sy});
        if (moveNow) {
            sc.x = sc.gx = sx; sc.y = sc.gy = sy;
            sc.hx = b.hx; sc.hy = b.hy;
            sc.formation = 'skirmish';
        }
    }
}

/** 选定营的目标（优先敌营，也可敌连），目标距离按营中心计算。 */
export function pickBattalionTarget(w: SimWorld, b: Battalion, comps: Company[]): {battalion: Battalion | null; company: Company | null; d: number} {
    const anySees = (o: Company) => comps.some(c => w.sight.canSee(w, c, o));
    // R6-02 K1：营遭背后/中间连受击时的朝向豁免，直接把真实攻击者纳入目标选择（跳过 fwdDot < -0.15 限制）
    if (b.reflexTargetOverride && b.reflexTargetOverride.until > w.tick) {
        const oc = w.companies[b.reflexTargetOverride.companyId];
        if (oc && oc.faction !== b.faction && oc.alive > 0 && oc.status !== 'gone' && oc.line !== 5 && anySees(oc) && dist(b, oc) <= RANGE.effective + 120) {
            const tb = oc.battalion >= 0 ? w.battalions[oc.battalion] : null;
            if (tb && activeCompanies(w, tb).length > 0) return {battalion: tb, company: oc, d: dist(b, tb)};
            return {battalion: null, company: oc, d: dist(b, oc)};
        }
        b.reflexTargetOverride = undefined;
    }
    // 检查强制目标
    for (const c of comps) {
        if (c.forced >= 0) {
            const f = w.companies[c.forced];
            if (f && f.faction !== b.faction && f.alive > 0 && f.status !== 'gone' && f.line !== 5 && anySees(f)) {
                const tb = f.battalion >= 0 ? w.battalions[f.battalion] : null;
                if (tb && activeCompanies(w, tb).length > 0) return {battalion: tb, company: f, d: dist(b, tb)};
                return {battalion: null, company: f, d: dist(b, f)};
            }
        }
    }
    const face = b.faction ? -1 : 1;
    const reach = w.weather === 'fog' ? 1500 : 7500;
    let bestBat: Battalion | null = null, bestComp: Company | null = null, bestScore = Infinity, bestDist = Infinity;

    for (const eb of w.battalions) {
        if (eb.faction === b.faction) continue;
        const eComps = activeCompanies(w, eb);
        if (!eComps.length) continue;
        const d = dist(b, eb);
        if (d > reach) continue;
        // 步兵营主战线不调头去追已绕到己方身后的部队（侧后交由端连钩形拒止或预备队处理）
        const fwdDot = ((eb.x - b.x) * face) / Math.max(1, d);
        if (fwdDot < -0.15 && d > 260) continue;
        const seenComp = eComps.find(ec => anySees(ec) && !(d > 260 && behindCrest(ec.x, ec.y, ec.faction)));
        if (!seenComp) continue;
        // 当前已锁定目标给予强黏性加成，并对偏离正面角度施加惩罚，杜绝全营左右摆头踱步
        const sticky = eb.id === b.target ? -240 : 0;
        const offAxisPen = (1 - Math.max(0, fwdDot)) * 320;
        const score = d + Math.abs(eb.y - b.y) * 0.85 + offAxisPen + (eb.kind === 'guard_grenadier' ? -30 : 0) + sticky;
        if (score < bestScore) {
            bestScore = score; bestDist = d; bestBat = eb; bestComp = seenComp;
        }
    }
    // 也检查非营敌连（炮兵、守军、独立步兵）；忽略游走骑兵作为步兵营主朝向目标（除非正面极近且全场无敌步炮）
    for (const o of w.companies) {
        if (o.faction === b.faction || o.battalion >= 0 || o.alive <= 0 || o.status === 'gone' || o.line === 5) continue;
        if (isMounted(o)) {
            if (o.status === 'rout' || bestBat !== null) continue;
            const dCav = dist(b, o);
            const cavFwd = ((o.x - b.x) * face) / Math.max(1, dCav);
            if (dCav > 700 || cavFwd < 0.25) continue;
        }
        const d = dist(b, o);
        if (d > reach || !anySees(o)) continue;
        const fwdDot = ((o.x - b.x) * face) / Math.max(1, d);
        if (fwdDot < -0.15 && d > 260) continue;
        if (!isMounted(o) && d > 260 && behindCrest(o.x, o.y, o.faction)) continue;
        const pen = o.status === 'rout' ? 1.8 : isMounted(o) ? 1.85 : 1.05;
        const sticky = b.target < 0 && o.id === b.targetCompany ? -200 : 0;
        const offAxisPen = (1 - Math.max(0, fwdDot)) * 320;
        const score = (d + Math.abs(o.y - b.y) * 0.85 + offAxisPen) * pen + sticky;
        if (score < bestScore) {
            bestScore = score; bestDist = d; bestBat = null; bestComp = o;
        }
    }
    // 若正面扇区完全找不到任何可见敌军（残局双方错身而过），兜底搜索全场最近可见敌营，避免双方背对背发呆至超时
    if (!bestBat && !bestComp) {
        for (const eb of w.battalions) {
            if (eb.faction === b.faction) continue;
            const eComps = activeCompanies(w, eb);
            if (!eComps.length) continue;
            const d = dist(b, eb);
            if (d > reach) continue;
            const seenComp = eComps.find(ec => anySees(ec));
            if (!seenComp) continue;
            if (d < bestScore) { bestScore = d; bestDist = d; bestBat = eb; bestComp = seenComp; }
        }
    }
    return {battalion: bestBat, company: bestComp, d: bestDist};
}

/** 计算某营近 300 tick 的伤亡占 300 tick 前兵力的比例（保留 600 tick 供 K4 严重损失后撤统计）。 */
export function recentLossFraction(w: SimWorld, target: Battalion | Company): number {
    const cutoff300 = w.tick - 300;
    const cutoff600 = w.tick - 600;
    if ('companies' in target) {
        let alive = 0, lost = 0;
        for (const id of target.companies) {
            const c = w.companies[id];
            if (!c) continue;
            alive += c.alive;
            while (c.recentLosses.length && c.recentLosses[0] < cutoff600) c.recentLosses.shift();
            for (let i = c.recentLosses.length - 1; i >= 0; i--) {
                if (c.recentLosses[i] < cutoff300) break;
                lost++;
            }
        }
        return lost / Math.max(1, alive + lost);
    }
    while (target.recentLosses.length && target.recentLosses[0] < cutoff600) target.recentLosses.shift();
    let lost = 0;
    for (let i = target.recentLosses.length - 1; i >= 0; i--) {
        if (target.recentLosses[i] < cutoff300) break;
        lost++;
    }
    return lost / Math.max(1, target.alive + lost);
}

/** 判定攻击方是否位于目标侧面或后方（与目标朝向夹角 > 60°）。 */
export function isFlankOrRear(attacker: {x: number; y: number}, target: {x: number; y: number; hx: number; hy: number}): boolean {
    const dx = attacker.x - target.x, dy = attacker.y - target.y;
    const d = Math.hypot(dx, dy);
    if (d < 1) return false;
    const dot = (dx * target.hx + dy * target.hy) / d;
    return dot < 0.5; // cos(60°) = 0.5
}

/** 检测侧翼 60°～120° 方向、距离 < 800px 的敌军，触发端连钩形转向（D5）。 */
function updateFlankRefusal(w: SimWorld, b: Battalion, comps: Company[], isAi: boolean) {
    if (comps.length < 2) {
        b.refusedLeft = false; b.refusedRight = false;
        for (const c of comps) c.refuseAngle = 0;
        return;
    }
    const left = comps[0], right = comps[comps.length - 1];
    // 清除中间连的拒止角度
    for (let i = 1; i < comps.length - 1; i++) comps[i].refuseAngle = 0;
    const tx = -b.hy, ty = b.hx;
    const leftMaxDist = b.refusedLeft ? 920 : 660;
    const rightMaxDist = b.refusedRight ? 920 : 660;
    let leftThreat: Company | null = null, leftDist = leftMaxDist;
    let rightThreat: Company | null = null, rightDist = rightMaxDist;

    for (const o of w.companies) {
        if (o.faction === b.faction || o.alive <= 0 || o.status === 'gone' || o.status === 'rout' || o.line === 5) continue;
        const dCenter = dist(b, o);
        const dLeft = dist(left, o), dRight = dist(right, o);
        if (Math.min(dCenter, dLeft, dRight) >= 920) continue;
        if (!w.sight.canSee(w, left, o) && !w.sight.canSee(w, right, o)) continue;
        // 带迟滞的侧翼角度判定（进入需 |dot| <= 0.44，退出需 |dot| > 0.62），防止端连钩形折转反复伸缩踱步
        const dx = o.x - b.x, dy = o.y - b.y, len = Math.hypot(dx, dy);
        if (len < 1) continue;
        const dotH = (dx * b.hx + dy * b.hy) / len;
        const side = dx * tx + dy * ty;
        if (side < 0) {
            const wdx = o.x - left.x, wdy = o.y - left.y, wlen = Math.max(1, Math.hypot(wdx, wdy));
            const wingDotH = (wdx * b.hx + wdy * b.hy) / wlen;
            const dotLim = b.refusedLeft ? 0.62 : 0.44;
            const maxWingDot = (b.target >= 0 && o.battalion === b.target) ? 0.25 : 0.50;
            if (Math.abs(dotH) <= dotLim && wingDotH <= maxWingDot && dLeft < leftDist) { leftDist = dLeft; leftThreat = o; }
        } else if (side > 0) {
            const wdx = o.x - right.x, wdy = o.y - right.y, wlen = Math.max(1, Math.hypot(wdx, wdy));
            const wingDotH = (wdx * b.hx + wdy * b.hy) / wlen;
            const dotLim = b.refusedRight ? 0.62 : 0.44;
            const maxWingDot = (b.target >= 0 && o.battalion === b.target) ? 0.25 : 0.50;
            if (Math.abs(dotH) <= dotLim && wingDotH <= maxWingDot && dRight < rightDist) { rightDist = dRight; rightThreat = o; }
        }
    }

    const baseAng = Math.atan2(b.hy, b.hx);
    if (!leftThreat && left.reflexPending?.kind === 'k1_active') {
        const k1t = w.companies[left.reflexPending.targetId];
        if (k1t && k1t.alive > 0 && k1t.status !== 'gone' && dist(left, k1t) <= RANGE.effective) leftThreat = k1t;
    }
    if (!rightThreat && right.reflexPending?.kind === 'k1_active') {
        const k1t = w.companies[right.reflexPending.targetId];
        if (k1t && k1t.alive > 0 && k1t.status !== 'gone' && dist(right, k1t) <= RANGE.effective) rightThreat = k1t;
    }
    if (leftThreat) {
        const want = Math.atan2(leftThreat.y - left.y, leftThreat.x - left.x);
        let diff = want - baseAng;
        while (diff > Math.PI) diff -= 2 * Math.PI;
        while (diff < -Math.PI) diff += 2 * Math.PI;
        if (!b.refusedLeft) {
            left.refuseUntil = w.tick + formationTicks(left, 'line', left.status === 'shaken');
        }
        b.refusedLeft = true;
        left.refuseAngle = diff;
        if (isAi) w.applyAiIntent(left, {target: leftThreat.id});
        else left.target = leftThreat.id;
    } else {
        b.refusedLeft = false;
        left.refuseAngle = 0;
    }

    if (rightThreat) {
        const want = Math.atan2(rightThreat.y - right.y, rightThreat.x - right.x);
        let diff = want - baseAng;
        while (diff > Math.PI) diff -= 2 * Math.PI;
        while (diff < -Math.PI) diff += 2 * Math.PI;
        if (!b.refusedRight) {
            right.refuseUntil = w.tick + formationTicks(right, 'line', right.status === 'shaken');
        }
        b.refusedRight = true;
        right.refuseAngle = diff;
        if (isAi) w.applyAiIntent(right, {target: rightThreat.id});
        else right.target = rightThreat.id;
    } else {
        b.refusedRight = false;
        right.refuseAngle = 0;
    }
}

/** 驱动配属给本营的轻步兵/来复枪散兵连（E1/E2）。 */
function updateBattalionSkirmishers(w: SimWorld, b: Battalion, comps: Company[]) {
    if (!b.skirmishers.length) return;
    const tx = -b.hy, ty = b.hx;
    const skirms = b.skirmishers.map(id => w.companies[id]).filter(c => c && c.alive > 0 && c.status !== 'gone' && c.status !== 'rout');
    if (!skirms.length) return;

    for (let i = 0; i < skirms.length; i++) {
        const sc = skirms[i];
        if (sc.entering) continue;
        if (sc.formation !== 'skirmish' && sc.formation !== 'square') setFormation(w, sc, 'skirmish');
        // 检查敌步兵/敌骑兵威胁，或本营当前停下准备对射/发起冲锋时退回营后让出火线（带迟滞阈值防 600px 边界来回踱步）
        const curFwd = (sc.x - b.x) * b.hx + (sc.y - b.y) * b.hy;
        const alreadyBack = curFwd <= 140;
        const scEffRange = effectiveMusketRange(sc);
        const infThreatDist = alreadyBack ? Math.round(scEffRange * 0.68) : Math.round(scEffRange * 0.48);
        const cavThreatDist = alreadyBack ? 1120 : 860;
        const batStopped = b.stoppedAt >= 0 && Math.hypot(b.gx - b.x, b.gy - b.y) <= 42;
        const batEngaging = batStopped || b.firingSince >= 0 || b.order === 'assault';
        let retreat = batEngaging;
        if (!retreat) {
            for (const o of w.companies) {
                if (o.faction === sc.faction || o.alive <= 0 || o.status === 'gone' || o.status === 'rout' || o.line === 5) continue;
                if (!w.sight.canSee(w, sc, o)) continue;
                const d = dist(sc, o);
                if (isMounted(o) ? d <= cavThreatDist : (isLineTroop(o) || isGuard(o)) && d <= infThreatDist) {
                    retreat = true; break;
                }
            }
        }
        const lat = (i - (skirms.length - 1) * 0.5) * 260 + (retreat ? (i % 2 === 0 ? -180 : 180) : 0);
        const fwd = retreat || !comps.length ? -240 : (sc.variant === 'rifles' ? 520 : 460);
        const px = Math.max(120, Math.min(WIDTH - 120, b.x + b.hx * fwd + tx * lat));
        const py = Math.max(120, Math.min(HEIGHT - 120, b.y + b.hy * fwd + ty * lat));
        applyIntent(sc, {homeX:px, homeY:py, order:'hold'});
        setIntentCoords(sc, px, py);
        // 散兵在推进前出时保持在营前，或已进入延长射程且未长途赶路时自由点射骚扰
        const distToGoal = Math.hypot(px - sc.x, py - sc.y);
        const catchingUp = !retreat && distToGoal > 180 && (curFwd < 260 || curFwd > fwd + 120);
        if (!catchingUp && commandIntent(b)?.fireMode !== 'holdFire' && sc.formation === 'skirmish' && !sc.engaged && sc.ammo > 0 && w.tick >= sc.reloadAt) {
            skirmishFire(w, sc);
        }
    }
}

/** 营级大脑（决策层仅 AI，操典与执行层 AI/玩家 100% 共享）：每 6 帧对齐协同，每帧检查 3 tick 齐射窗口。 */
export function updateBattalions(w: SimWorld) {
    for (let bi = 0; bi < w.battalions.length; bi++) {
        const b = w.battalions[bi];
        const controller = w.controller[b.faction];
        const fullUpdate = (w.tick + bi) % 6 === 0;
        const comps = activeCompanies(w, b);
        if (controller === 'none') {
            if (fullUpdate && comps.length) {
                b.x = comps.reduce((sum, c) => sum + c.x, 0) / comps.length;
                b.y = comps.reduce((sum, c) => sum + c.y, 0) / comps.length;
            }
            continue;
        }
        if (!comps.length) {
            if (fullUpdate) updateBattalionSkirmishers(w, b, comps);
            else b.nextFireAt = w.tick + 18;
            continue;
        }
        const readyComps = comps.filter(c => !c.entering);
        if (!readyComps.length) {
            if (fullUpdate) {
                b.x = comps.reduce((sum, c) => sum + c.x, 0) / comps.length;
                b.y = comps.reduce((sum, c) => sum + c.y, 0) / comps.length;
                b.hx = comps[0].hx; b.hy = comps[0].hy;
            }
            continue;
        }
        const isAi = controller === 'ai';
        const bIntent = commandIntent(b);
        if (b.targetCompany < 0 && readyComps.length > 0 && !fullUpdate) {
            const pickedInit = pickBattalionTarget(w, b, readyComps);
            if (isAi) w.applyAiIntent(b, {target: pickedInit.battalion?.id ?? -1, targetCompany: pickedInit.company?.id ?? -1});
            else { b.target = pickedInit.battalion?.id ?? -1; b.targetCompany = pickedInit.company?.id ?? -1; }
        }
        const wantFire = w.tick >= b.nextFireAt && b.order !== 'assault' && b.order !== 'rally';
        if (!fullUpdate && !wantFire) continue;

        if (fullUpdate) {
            // 1. 硝烟消散（共享）
            b.smoke = Math.max(0, b.smoke - (w.weather === 'fog' ? 0.012 : 0.024));
            for (const c of readyComps) c.smoke = Math.max(c.smoke, b.smoke);

            // 2. 营级命令同步与 K9 独连归并（营内只剩最后 1 连且同战区有其他友营时并入或回旅）
            if (isAi) {
                if (readyComps.length === 1 && b.companies.length >= 2 && w.tick > w.deployEnd + 600) {
                    const lone = readyComps[0];
                    if (!lone.engaged && lone.order !== 'assault' && lone.order !== 'rally') {
                        let bestBat: Battalion | null = null, bestD = 1600;
                        for (const ob of w.battalions) {
                            if (ob.id === b.id || ob.faction !== b.faction || ob.sector !== b.sector || ob.companies.length >= 5) continue;
                            const oComps = activeCompanies(w, ob);
                            if (oComps.length < 2) continue;
                            const dBat = dist(lone, ob);
                            if (dBat < bestD) { bestD = dBat; bestBat = ob; }
                        }
                        if (bestBat) {
                            b.companies = b.companies.filter(id => id !== lone.id);
                            bestBat.companies.push(lone.id);
                            lone.battalion = bestBat.id;
                            lone.battalionSlot = bestBat.companies.length - 1;
                            continue;
                        }
                    }
                }
                if (!b.withdrawState?.active) {
                    const assaultCount = readyComps.filter(c => c.order === 'assault').length;
                    const advanceCount = readyComps.filter(c => c.order === 'advance').length;
                    const rallyCount = readyComps.filter(c => c.order === 'rally').length;
                    if (rallyCount >= Math.ceil(readyComps.length * 0.5)) { w.applyAiIntent(b, {order: 'rally'}, 'relay'); b.closing = false; }
                    else if (assaultCount > 0) { w.applyAiIntent(b, {order: 'assault'}, 'relay'); b.closing = false; }
                    else if (advanceCount >= Math.ceil(readyComps.length * 0.5) && b.order !== 'advance') { w.applyAiIntent(b, {order: 'advance'}, 'relay'); }
                }
            }

            const combatCompanyCount = w.scenario.mode === 'sandbox'
                ? w.companies.reduce((n, c) => n + (c.line !== 5 && c.status !== 'gone' && c.peak > 0 ? 1 : 0), 0)
                : 99;
            const sandboxDuel = isAi && w.scenario.mode === 'sandbox' && combatCompanyCount <= 4;

            // 2b. R6-02 营级自主改善（K4 严重损失有序后撤 + K3 整营找有利地形）；沙盒小规模双 AI 决斗跳过以防互撤出射程僵死
            if (isAi && !sandboxDuel) {
                const bRefStart = w.profile ? performance.now() : 0;
                stepBattalionAutonomy(w, b, readyComps);
                if (w.profile) w.profile.reflex = (w.profile.reflex ?? 0) + (performance.now() - bRefStart);
            } else if (sandboxDuel && !w.broken[b.faction]) {
                b.withdrawCooldownUntil = Math.max(b.withdrawCooldownUntil ?? 0, w.tick + 120);
                if (b.withdrawState?.active) b.withdrawState = undefined;
                if (b.order === 'rally' && readyComps.length > 0) {
                    w.applyAiIntent(b, {order: 'advance'}, 'local');
                    for (const c of readyComps) if (c.order === 'rally') w.applyAiIntent(c, {order: 'advance'}, 'local');
                }
            }

            // 3. 目标探测（共享；玩家不写 AI 日志）
            const prevTarget = b.target;
            const picked = pickBattalionTarget(w, b, readyComps);
            if (isAi) {
                w.applyAiIntent(b, {target: picked.battalion?.id ?? -1, targetCompany: picked.company?.id ?? -1});
            } else {
                b.target = picked.battalion?.id ?? -1;
                b.targetCompany = picked.company?.id ?? -1;
            }
            if (prevTarget >= 0 && b.target >= 0 && b.target !== prevTarget && b.stoppedAt < 0 && b.firstVolleyCount > 0) {
                b.firingSince = -1;
            }
            const tPos = picked.battalion ?? picked.company;
            const d = picked.d;

            // 4. 更新营朝向（共享；玩家明确指定 move/hold 朝向时直接转向目标朝向，避免先拐向走完再二次调头）
            if (sandboxDuel && tPos && b.order === 'hold' && d > 380 && !b.withdrawState?.active) {
                w.applyAiIntent(b, {order: 'advance'}, 'local');
            }
            const face = b.faction ? -1 : 1;
            const enveloping = isAi && !sandboxDuel && w.director.isBattalionEnveloping(b.id);
            const playerCoordOrder = !isAi && (bIntent?.movement === 'move' || bIntent?.movement === 'hold' || bIntent?.movement === 'retreat');
            const playerAttack = !isAi && bIntent?.movement === 'attack';
            const batEffRange = readyComps.reduce<number>((mx, c) => Math.max(mx, effectiveMusketRange(c)), RANGE.effective);
            const batEdgeDist = picked.company ? battalionEdgeDistance(w, readyComps, picked.battalion, picked.company) : d;
            let ax = tPos ? tPos.x - b.x : face, ay = tPos ? tPos.y - b.y : 0;
            let maxTurn = playerAttack ? 0.24 : 0.08;
            if (playerCoordOrder) {
                const distHome = Math.hypot(b.homeX - b.x, b.homeY - b.y);
                if (bIntent?.facing !== undefined && distHome <= 950) {
                    ax = Math.cos(bIntent.facing); ay = Math.sin(bIntent.facing); maxTurn = distHome <= 160 ? 0.45 : 0.32;
                } else if (distHome > 45) {
                    ax = b.homeX - b.x; ay = b.homeY - b.y; maxTurn = 0.24;
                } else if (bIntent?.facing !== undefined) {
                    ax = Math.cos(bIntent.facing); ay = Math.sin(bIntent.facing); maxTurn = 0.45;
                } else if (b.order === 'hold' && tPos && batEdgeDist <= batEffRange + 180) {
                    ax = tPos.x - b.x; ay = tPos.y - b.y; maxTurn = 0.12;
                } else {
                    ax = b.hx; ay = b.hy;
                }
            } else if (enveloping && Math.hypot(b.homeX - b.x, b.homeY - b.y) > 90) {
                ax = b.homeX - b.x; ay = b.homeY - b.y; maxTurn = 0.18;
            } else if (!isAi && bIntent?.facing !== undefined && b.order === 'hold') {
                ax = Math.cos(bIntent.facing); ay = Math.sin(bIntent.facing); maxTurn = 0.24;
            } else if (b.order === 'rally' || b.order === 'reserve' || (!tPos || d > 2800)) {
                ax = face; ay = 0;
            }
            const al = Math.hypot(ax, ay) || 1; ax /= al; ay /= al;
            let want = Math.atan2(ay, ax);
            // R6-02 K1：营遭背后打且触发 reflexTargetOverride 时，或玩家主动攻击目标，或 R6-01 envelop 包抄机动中，豁免 ±55° 限制
            const k1RearOverride = !!(b.reflexTargetOverride && b.reflexTargetOverride.until > w.tick);
            if (k1RearOverride) maxTurn = Math.max(maxTurn, 0.22);
            else if (enveloping) maxTurn = Math.max(maxTurn, 0.18);
            // 非玩家手动指定朝向/进攻目标、非近距交火/白刃冲锋/K1 背后豁免/envelop 包抄时，远距行军限制偏角不超过正面 ±55°
            const hasExplicitPlayerFacing = !isAi && (playerCoordOrder || playerAttack || bIntent?.facing !== undefined);
            const inCloseEngagement = !!(tPos && batEdgeDist <= batEffRange * 1.15);
            if (!hasExplicitPlayerFacing && !k1RearOverride && !enveloping && !inCloseEngagement && !(b.order === 'assault' && d < 360)) {
                const frontAng = face > 0 ? 0 : Math.PI;
                let offFront = want - frontAng;
                while (offFront > Math.PI) offFront -= 2 * Math.PI;
                while (offFront < -Math.PI) offFront += 2 * Math.PI;
                const MAX_BAT_YAW = 0.96; // ~55 deg
                if (Math.abs(offFront) > MAX_BAT_YAW) {
                    want = frontAng + Math.sign(offFront) * MAX_BAT_YAW;
                }
            }
            const cur = Math.atan2(b.hy, b.hx);
            let delta = want - cur;
            while (delta > Math.PI) delta -= 2 * Math.PI;
            while (delta < -Math.PI) delta += 2 * Math.PI;
            // 90° 真车轮转（Wheel）纪律：大横队营按外翼线速度约束角速度，消除转向 J 形尾巴与 S 形折弯
            const wheelOffsets = battalionOffsets(readyComps);
            let batHalfWidth = 0;
            let batTurnSpeed = Infinity;
            const wheelRunBoost = !isAi && bIntent?.run ? 1.35 : 1;
            let totalLineFiles = 0;
            for (let i = 0; i < readyComps.length; i++) {
                const rc = readyComps[i];
                const edge = Math.abs(wheelOffsets[i]) + companyHalfWidth(rc);
                if (edge > batHalfWidth) batHalfWidth = edge;
                if (rc.formation === 'line') totalLineFiles += rc.files;
                let sp = rc.assaultStage === 'rush' ? PACE.footRush : b.closing ? rc.speed * 1.25 : rc.speed * wheelRunBoost;
                if (rc.formation === 'square') sp *= 0.55;
                sp *= movementAt(rc.x, rc.y) * (1 - PACE.maxFatiguePenalty * rc.fatigue);
                if (sp < batTurnSpeed) batTurnSpeed = sp;
            }
            if (!Number.isFinite(batTurnSpeed)) batTurnSpeed = PACE.footMarch;
            const isWideLine = readyComps.some(rc => rc.formation === 'line') && (batHalfWidth * 2 > 240 || totalLineFiles >= 20);
            if (isWideLine) {
                const wheelLimit = (batTurnSpeed * 6 / 30) / Math.max(80, batHalfWidth) * 1.15;
                maxTurn = Math.min(maxTurn, Math.max(0.03, wheelLimit));
            }
            // R6-02 K1、玩家指定背后目标或残局近距背向遇敌：执行线列操典“原地向后转（About-Face）”：
            // 反转营内连序与朝向基准，使每个连原地掉头，避免两端连横穿 500px 绕圈互换位置。
            if ((k1RearOverride || playerAttack || inCloseEngagement) && Math.abs(delta) > 2.0) {
                b.companies.reverse();
                b.hx = -b.hx; b.hy = -b.hy;
                b.refusedLeft = false; b.refusedRight = false;
                for (const c of readyComps) {
                    c.refuseAngle = 0;
                    c.hx = b.hx; c.hy = b.hy;
                    reassignNearestSlots(c);
                }
                const newCur = Math.atan2(b.hy, b.hx);
                delta = want - newCur;
                while (delta > Math.PI) delta -= 2 * Math.PI;
                while (delta < -Math.PI) delta += 2 * Math.PI;
                const turn = newCur + Math.max(-maxTurn, Math.min(maxTurn, delta));
                b.hx = Math.cos(turn); b.hy = Math.sin(turn);
            } else {
                // 停稳对射锁向纪律：一旦停稳整队（b.stoppedAt >= 0 && b.aligned），目标偏离当前正面 < 22°（0.38 rad）时
                // 营朝向完全锁死岿然不动（仅士兵举枪微调 u.aim），彻底消灭一边装弹一边顺时针旋转 40° 的偏转漂移病！
                const stoppedFireLock = b.stoppedAt >= 0 && b.aligned && !playerCoordOrder && bIntent?.facing === undefined && !k1RearOverride && !enveloping && b.order !== 'assault';
                const deadzone = stoppedFireLock ? 0.38 : (!hasExplicitPlayerFacing ? 0.02 : 0);
                const turn = Math.abs(delta) < deadzone ? cur : cur + Math.max(-maxTurn, Math.min(maxTurn, delta));
                b.hx = Math.cos(turn); b.hy = Math.sin(turn);
            }

            // 5. AI 刺刀冲锋决策已唯一收敛至 src/sim/ai/assault.ts（R6-01 C5）；此处仅维护非 AI 或方阵/白刃下的 closing 复位
            const guardBat = b.kind === 'guard_grenadier';
            const anySquare = readyComps.some(c => c.formation === 'square');
            const anyEngaged = readyComps.some(c => c.engaged);
            if (!isAi || anySquare || anyEngaged) {
                b.closing = false;
            }
            const isPinBat = isAi && !sandboxDuel && w.director.battalionAI.getAction(b.id) === 'pin';
            const sandboxClosePhase = sandboxDuel && b.firingSince >= 0 && w.tick - b.firingSince >= 1800;
            const stopDist = sandboxDuel ? (sandboxClosePhase ? 230 : 340) : b.closing ? 340 : isPinBat ? 940 : (guardBat && b.firstVolleyCount === 0 ? 560 : 855);

            // 6. 机动与停步整队坐标（AI & 玩家共享）
            if (playerCoordOrder) {
                b.gx = b.homeX; b.gy = b.homeY;
                const distHome = Math.hypot(b.homeX - b.x, b.homeY - b.y);
                if (distHome <= 220 && bIntent?.width !== undefined) {
                    const finalFacing = bIntent.facing ?? Math.atan2(b.hy, b.hx);
                    const perCompWidth = Math.max(26, (bIntent.width - COMPANY_GAP * Math.max(0, readyComps.length - 1)) / Math.max(1, readyComps.length));
                    for (const c of readyComps) {
                        if (c.formation !== 'line' && c.formation !== 'square') setFormation(w, c, 'line');
                        setFrontage(c, perCompWidth, finalFacing);
                        setIntentCoords(c, c.homeX, c.homeY, finalFacing, true);
                    }
                    setIntentCoords(b, b.homeX, b.homeY, bIntent.facing, true);
                }
                const facingReady = bIntent?.facing === undefined || Math.abs(delta) < 0.14;
                if (distHome <= 22 && facingReady) {
                    b.x = b.homeX; b.y = b.homeY;
                    if (b.order === 'advance') applyIntent(b, {order: 'hold', homeX: b.homeX, homeY: b.homeY});
                    if (b.stoppedAt < 0) { b.stoppedAt = w.tick; b.aligned = false; }
                } else {
                    b.stoppedAt = -1; b.aligned = false;
                }
            } else if (enveloping && b.order !== 'assault' && b.order !== 'rally') {
                // R6-01 C2 包抄机动：严格沿 L2 计算的侧翼航路点移动，不被 advance 的直线 855px 停步逻辑劫持
                b.gx = b.homeX; b.gy = b.homeY;
                if (Math.hypot(b.gx - b.x, b.gy - b.y) <= 32) {
                    if (b.stoppedAt < 0) { b.stoppedAt = w.tick; b.aligned = false; }
                } else {
                    b.stoppedAt = -1; b.aligned = false;
                }
            } else if (b.order === 'assault' && tPos) {
                b.stoppedAt = -1; b.aligned = false;
                if (b.assaultStartedAt === undefined) b.assaultStartedAt = w.tick;
                b.gx = tPos.x - (tPos.x - b.x) / Math.max(1, d) * 30;
                b.gy = tPos.y - (tPos.y - b.y) / Math.max(1, d) * 30;
                const stalledAssault = !anyEngaged && (d > 480 || (w.tick - b.assaultStartedAt > 180 && d > 150));
                if (stalledAssault && isAi) {
                    // 冲锋目标已远去或受阻逾 180 帧未能接敌：切回正常横队推进对射，避免卡死在 rush 状态被动挨打
                    w.applyAiIntent(b, {order: 'advance'}, 'local');
                    b.assaultStartedAt = undefined;
                    for (const c of readyComps) { w.applyAiIntent(c, {order:'advance', forced:-1}, 'local'); c.assaultStage = 'idle'; }
                } else if (picked.company && (picked.company.status === 'rout' || picked.company.status === 'gone') && !anyEngaged && d < 260) {
                    b.assaultStartedAt = undefined;
                    if (isAi) {
                        w.applyAiIntent(b, {order: 'hold', homeX:b.x, homeY:b.y});
                        for (const c of readyComps) { w.applyAiIntent(c, {order:'hold', forced:-1}); c.assaultStage = 'idle'; }
                    } else {
                        applyIntent(b, {order: 'hold', homeX:b.x, homeY:b.y});
                        for (const c of readyComps) { applyIntent(c, {order:'hold', forced:-1}); c.assaultStage = 'idle'; }
                    }
                }
            } else {
                b.assaultStartedAt = undefined;
                if (b.order === 'advance') {
                if (tPos) {
                    if (playerAttack) {
                        // 玩家进攻指令（非刺刀冲锋）：严格按前缘射程 0.94× 急刹停步、1.06× 迟滞恢复前出，绝不绕目标转圈！
                        b.sidestepGoal = undefined;
                        const haltThresh = b.stoppedAt >= 0 ? batEffRange * 1.06 : batEffRange * 0.94;
                        if (batEdgeDist <= haltThresh) {
                            if (b.stoppedAt < 0) { b.stoppedAt = w.tick; b.aligned = false; }
                            b.gx = b.x; b.gy = b.y;
                            b.homeX = b.x; b.homeY = b.y;
                        } else if (!anySquare) {
                            b.stoppedAt = -1; b.aligned = false;
                            const moveD = Math.max(0, batEdgeDist - batEffRange * 0.88);
                            const invD = 1 / Math.max(1, d);
                            b.gx = Math.max(160, Math.min(WIDTH - 160, b.x + (tPos.x - b.x) * invD * moveD));
                            b.gy = Math.max(160, Math.min(HEIGHT - 160, b.y + (tPos.y - b.y) * invD * moveD));
                        } else {
                            b.gx = b.x; b.gy = b.y;
                        }
                    } else {
                    const hasSidestep = !!(b.sidestepGoal && w.tick < b.sidestepGoal.until && Math.hypot(b.sidestepGoal.x - b.x, b.sidestepGoal.y - b.y) > 25 && !anySquare);
                    if (hasSidestep) {
                        b.gx = b.sidestepGoal!.x; b.gy = b.sidestepGoal!.y;
                    } else if (b.stoppedAt < 0) {
                        b.sidestepGoal = undefined;
                        const inFireRange = d <= stopDist + (sandboxDuel ? 20 : 55) || (!sandboxDuel && !b.closing && !(guardBat && b.firstVolleyCount === 0) && batEdgeDist <= batEffRange * 0.94);
                        let sidestepY = 0;
                        for (const fb of w.battalions) {
                            if (fb === b || fb.faction !== b.faction || !activeCompanies(w, fb).length) continue;
                            const fx = fb.x - b.x, fy = fb.y - b.y;
                            const ahead = fx * b.hx + fy * b.hy;
                            const side = -fx * b.hy + fy * b.hx;
                            const maxAhead = inFireRange ? 260 : 420;
                            const maxSide = inFireRange ? 180 : 320;
                            if (ahead > 30 && ahead < maxAhead && Math.abs(side) < maxSide) {
                                // 使用死区 + 营 ID 破平，杜绝 side 过零时左右反复横跳踱步
                                const dir = Math.abs(side) < 60 ? (b.id < fb.id ? -1 : 1) : (side > 0 ? -1 : 1);
                                sidestepY = dir * 240;
                                break;
                            }
                        }
                        const txDir = -b.hy, tyDir = b.hx;
                        const sideOutOfBounds = sidestepY !== 0 && (b.y + tyDir * sidestepY < 200 || b.y + tyDir * sidestepY > HEIGHT - 200);
                        if (inFireRange && (sidestepY === 0 || sideOutOfBounds)) {
                            b.stoppedAt = w.tick; b.aligned = false;
                            b.gx = b.x; b.gy = b.y;
                            b.homeX = b.x; b.homeY = b.y;
                        } else {
                            const moveD = Math.max(0, d - stopDist);
                            b.gx = Math.max(160, Math.min(WIDTH - 160, b.x + (tPos.x - b.x) / d * moveD + txDir * sidestepY));
                            b.gy = Math.max(160, Math.min(HEIGHT - 160, b.y + (tPos.y - b.y) / d * moveD + tyDir * sidestepY));
                        }
                    } else {
                        const needMove = k1RearOverride && batEdgeDist <= batEffRange
                            ? false
                            : (sandboxDuel ? d > stopDist + 45 : b.closing ? d > 385 : (guardBat && b.firstVolleyCount === 0 ? d > 640 : batEdgeDist > batEffRange * 1.06));
                        if (needMove && !anySquare) {
                            b.sidestepGoal = undefined;
                            b.stoppedAt = -1; b.aligned = false;
                            const moveD = Math.max(0, d - stopDist);
                            b.gx = b.x + (tPos.x - b.x) / Math.max(1, d) * moveD;
                            b.gy = b.y + (tPos.y - b.y) / Math.max(1, d) * moveD;
                        } else {
                            b.sidestepGoal = undefined;
                            b.gx = b.x; b.gy = b.y;
                        }
                    }
                    }
                } else {
                    b.stoppedAt = -1; b.aligned = false;
                    b.gx = Math.max(150, Math.min(WIDTH - 150, b.x + face * 300));
                    b.gy = b.y;
                }
            } else if (b.order === 'hold') {
                b.gx = b.homeX; b.gy = b.homeY;
                if (Math.hypot(b.gx - b.x, b.gy - b.y) <= 25 && b.stoppedAt < 0) {
                    b.stoppedAt = w.tick; b.aligned = false;
                }
            } else if (b.order === 'rally' || b.order === 'reserve') {
                b.stoppedAt = -1; b.aligned = false;
                b.gx = b.homeX; b.gy = b.homeY;
                if (b.order === 'rally' && Math.hypot(b.homeX - b.x, b.homeY - b.y) < 60) {
                    const avgM = readyComps.reduce((s, c) => s + c.morale, 0) / readyComps.length;
                    if (avgM > 55) {
                        if (isAi) w.applyAiIntent(b, {order:'hold'});
                        else applyIntent(b, {order:'hold'});
                    }
                }
            }
            }

            // 7. 队形决定：尊重玩家手动变阵，默认接近展开横队
            const explicitForm = !isAi ? bIntent?.formation : undefined;
            for (const c of readyComps) {
                if (c.formation === 'square') continue;
                if (explicitForm) {
                    if (c.formation !== explicitForm) setFormation(w, c, explicitForm);
                    continue;
                }
                const sheltered = inRect(layout.farm, c.x, c.y, 20) || inWoods(c.x, c.y);
                const nearMoveGoal = !isAi && bIntent?.movement === 'move' && Math.hypot(b.gx - b.x, b.gy - b.y) <= 220;
                const batUnderHit = readyComps.some(rc => rc.hitLog.length >= 2);
                const goalDist = Math.hypot(b.gx - b.x, b.gy - b.y);
                const wantCol = !playerCoordOrder && !sheltered && !nearMoveGoal && !batUnderHit && ((b.order === 'advance' && d > 2100 && goalDist > 200) || (enveloping && (c.formation === 'column' ? goalDist > 420 : goalDist > 980)));
                const wantForm = wantCol ? 'column' : 'line';
                if (c.formation !== wantForm) setFormation(w, c, wantForm);
            }

            // 8. 移动营中心（以营内最慢连的速度协调推进，并检查滞后防止撕裂横队）
            const offsets = battalionOffsets(readyComps);
            const tx = -b.hy, ty = b.hx;
            let maxLag = 0, minSpeed = Infinity;
            const runBoost = !isAi && bIntent?.run ? 1.35 : 1;
            for (let i = 0; i < readyComps.length; i++) {
                const c = readyComps[i];
                c.battalionSlot = i;
                const ex = b.x + tx * offsets[i], ey = b.y + ty * offsets[i];
                const parking = c.objectiveParking;
                const separate = parking && (b.order==='hold'||b.order==='reserve') &&
                    parking.battalionX===b.homeX && parking.battalionY===b.homeY && !w.logistics.isCommitted(c);
                const lag = separate ? 0 : Math.hypot(c.x - ex, c.y - ey);
                if (lag > maxLag) maxLag = lag;
                let sp = c.assaultStage === 'rush' ? PACE.footRush : b.closing ? c.speed * 1.25 : c.speed * runBoost;
                if (c.formation === 'square') sp *= 0.55;
                sp *= movementAt(c.x, c.y) * (1 - PACE.maxFatiguePenalty * c.fatigue);
                if (c.formUntil > w.tick && c.formation !== 'column') sp *= 0.35;
                if (sp < minSpeed) minSpeed = sp;
            }
            const activeSidestep = !!(b.sidestepGoal && w.tick < b.sidestepGoal.until);
            const waiting = playerCoordOrder || activeSidestep || enveloping ? false : w.marchCohesion.shouldWait(w,b,readyComps,offsets);
            const transit = b.order === 'hold' || b.order === 'reserve' || b.order === 'rally' || (b.order === 'advance' && (!tPos || playerCoordOrder));
            let stepX = b.gx, stepY = b.gy;
            if (transit && !anySquare && !anyEngaged && !waiting && Math.hypot(stepX-b.x,stepY-b.y)>(playerCoordOrder?520:24)) {
                const next=w.marchRoutes.waypoint(b.id,b.x,b.y,stepX,stepY,w.tick,w.companies,b.faction);
                if (next) { stepX=next.x; stepY=next.y; }
            }
            const gd = Math.hypot(stepX - b.x, stepY - b.y);
            const lagCap = playerCoordOrder || b.order === 'assault' ? 900 : (activeSidestep || enveloping) ? 260 : 130;
            if (gd > 0.5 && !anySquare && !anyEngaged && !waiting && maxLag < lagCap) {
                const damp = playerCoordOrder || enveloping ? 1 : (maxLag > 75 ? Math.max(0.45, (130 - maxLag) / 55) : 1);
                const step = Math.min(gd, minSpeed * damp * 6 / 30);
                if (gd <= step) {
                    b.x = Math.max(120, Math.min(WIDTH - 120, stepX));
                    b.y = Math.max(120, Math.min(HEIGHT - 120, stepY));
                } else {
                    b.x = Math.max(120, Math.min(WIDTH - 120, b.x + (stepX - b.x) / gd * step));
                    b.y = Math.max(120, Math.min(HEIGHT - 120, b.y + (stepY - b.y) / gd * step));
                }
            } else if (anyEngaged) {
                b.x = readyComps.reduce((s, c) => s + c.x, 0) / readyComps.length;
                b.y = readyComps.reduce((s, c) => s + c.y, 0) / readyComps.length;
            }

            // 9. 侧翼暴露钩形转向（D5）：玩家指定显式朝向到位前暂不折转，以免干扰玩家布阵
            if (isAi || (b.stoppedAt >= 0 && b.aligned && bIntent?.facing === undefined)) {
                updateFlankRefusal(w, b, readyComps, isAi);
            } else {
                b.refusedLeft = false; b.refusedRight = false;
                for (const c of readyComps) c.refuseAngle = 0;
            }

            // 10. 给营内各连下发统一的目标位置、朝向与命令（保证紧密对齐不散架）
            const anchorX = playerCoordOrder && b.stoppedAt >= 0 ? b.homeX : b.x;
            const anchorY = playerCoordOrder && b.stoppedAt >= 0 ? b.homeY : b.y;
            for (let i = 0; i < readyComps.length; i++) {
                const c = readyComps[i];
                if (w.logistics.isCommitted(c) || c.yieldState?.active) continue;
                applyIntent(c, {order:b.order});
                const parking=c.objectiveParking;
                if(parking){
                    if((b.order==='hold'||b.order==='reserve') && b.homeX===parking.battalionX && b.homeY===parking.battalionY){
                        c.homeX=parking.x;c.homeY=parking.y;
                        continue;
                    }
                    c.objectiveParking=undefined;
                }
                if (b.order === 'assault') {
                    if (picked.company && c.forced < 0) applyIntent(c, {forced:picked.company.id});
                }
                let hxGoal: number, hyGoal: number;
                if (Math.abs(c.refuseAngle) > 0.1) {
                    const sign = i === 0 ? -1 : 1;
                    const hw = companyHalfWidth(c);
                    const pivotOffset = offsets[i] - sign * hw;
                    const px = anchorX + tx * pivotOffset, py = anchorY + ty * pivotOffset;
                    const ang = Math.atan2(b.hy, b.hx) + c.refuseAngle;
                    const nhx = Math.cos(ang), nhy = Math.sin(ang);
                    const ntx = -nhy, nty = nhx;
                    hxGoal = Math.max(80, Math.min(WIDTH - 80, px + ntx * sign * hw));
                    hyGoal = Math.max(80, Math.min(HEIGHT - 80, py + nty * sign * hw));
                } else {
                    hxGoal = Math.max(80, Math.min(WIDTH - 80, anchorX + tx * offsets[i]));
                    hyGoal = Math.max(80, Math.min(HEIGHT - 80, anchorY + ty * offsets[i]));
                }
                applyIntent(c, {homeX: hxGoal, homeY: hyGoal});
                if (!isAi) setIntentCoords(c, hxGoal, hyGoal, Math.atan2(b.hy, b.hx) + c.refuseAngle);
            }

            // 11. 检查停步整队完成（停稳后只要 formUntil <= w.tick 或停步 >= 36 tick 立刻完成整队，绝不拖延卡火！）
            if (b.stoppedAt >= 0 && !b.aligned) {
                const wantForm = explicitForm ?? 'line';
                const allFormReady = readyComps.every(c => (c.formation === wantForm || c.formation === 'line' || c.formation === 'column') && c.formUntil <= w.tick);
                const atBays = readyComps.every(c => !c.objectiveParking || Math.hypot(c.x - c.homeX, c.y - c.homeY) < 24);
                const facingOk = !isAi && bIntent?.facing !== undefined ? Math.abs(delta) < 0.14 : true;
                if (atBays && facingOk && (allFormReady || (k1RearOverride && Math.abs(delta) < 0.7) || w.tick - b.stoppedAt >= 36)) {
                    b.aligned = true;
                }
            }

            // 12. 同步轻步兵/来复枪散兵连
            updateBattalionSkirmishers(w, b, readyComps);
        }

        // ---- 营级射击操典（AI 与玩家 100% 共享，每帧检查保证精确 3 tick 齐射窗口） ----
        if (wantFire) {
            fireBattalion(w, b, readyComps);
        }
    }
}

function pickCompanyAimTarget(w: SimWorld, c: Company, tBat: Battalion | null, fallback: Company): Company {
    if (!tBat) {
        if (w.hasEldritch) {
            let best = fallback;
            let bestScore = Math.hypot(fallback.x - c.x, (fallback.y - c.y) * 2.2) - (fallback.scaleTier === 'titan' ? 180 : 0);
            for (const o of w.companies) {
                if (o.faction === c.faction || o.alive <= 0 || o.status === 'gone' || o.status === 'rout' || o.line === 5) continue;
                if (!w.sight.canSee(w, c, o)) continue;
                const d = dist(c, o);
                if (d > RANGE.effective) continue;
                const score = Math.hypot(o.x - c.x, (o.y - c.y) * 2.2) - (o.scaleTier === 'titan' ? 180 : 0);
                if (score < bestScore) { bestScore = score; best = o; }
            }
            return best;
        }
        return fallback;
    }
    const eComps = activeCompanies(w, tBat);
    if (!eComps.length) return fallback;
    let best = eComps[0], bd = dist(c, best);
    for (let i = 1; i < eComps.length; i++) {
        const d = dist(c, eComps[i]);
        if (d < bd) { bd = d; best = eComps[i]; }
    }
    return best;
}

function battalionEdgeDistance(w: SimWorld, comps: Company[], tBat: Battalion | null, tComp: Company | null): number {
    const targetComps = tBat ? activeCompanies(w, tBat) : (tComp ? [tComp] : []);
    if (!comps.length || !targetComps.length) return Infinity;
    let minD = Infinity;
    for (let i = 0; i < comps.length; i++) {
        const c = comps[i];
        for (let j = 0; j < targetComps.length; j++) {
            const ed = edgeDistanceToTarget(c, targetComps[j]);
            if (ed < minD) minD = ed;
        }
    }
    return minD;
}

function fireBattalion(w: SimWorld, b: Battalion, comps: Company[]) {
    const bIntent = commandIntent(b);
    if (!w.autoFire || bIntent?.fireMode === 'holdFire') { b.nextFireAt = w.tick + 12; return; }
    const tBat = b.target >= 0 ? w.battalions[b.target] : null;
    const tComp = b.targetCompany >= 0 ? w.companies[b.targetCompany] : null;
    if (!tComp || tComp.alive <= 0 || tComp.status === 'gone') { b.nextFireAt = w.tick + 1; return; }
    const tPos = (tBat && activeCompanies(w, tBat).length > 0) ? tBat : tComp;
    const d = dist(b, tPos);
    const edgeD = battalionEdgeDistance(w, comps, tBat, tComp);
    const batEffRange = comps.reduce<number>((mx, c) => Math.max(mx, effectiveMusketRange(c)), RANGE.effective);
    const guardBat = b.kind === 'guard_grenadier';
    const underHit = comps.some(c => c.hitLog.length >= 3);
    const playerAttack = w.controller[b.faction] === 'player' && bIntent?.movement === 'attack';
    const maxFireDist = guardBat && b.firstVolleyCount === 0 && !underHit && !playerAttack ? 600 : batEffRange + 40;
    if (edgeD > maxFireDist) { b.nextFireAt = w.tick + 12; return; }

    // C5：行进中不开火；D2：停下整队完成前不开火（容许 <= 42px 微调不卡火）
    const moving = Math.hypot(b.gx - b.x, b.gy - b.y) > 42;
    if (moving || !b.aligned) { b.nextFireAt = w.tick + 6; return; }

    const k1BatOverride = !!(b.reflexTargetOverride && b.reflexTargetOverride.until > w.tick);
    // 朝向校验：至少大致面敌（dot >= 0.55），避免背对敌军放空枪
    const toDx = tPos.x - b.x, toDy = tPos.y - b.y;
    const toLen = Math.max(1, Math.hypot(toDx, toDy));
    let maxFaceDot = (toDx * b.hx + toDy * b.hy) / toLen;
    if (maxFaceDot < 0.55) {
        for (const c of comps) {
            const tc = pickCompanyAimTarget(w, c, tBat, tComp);
            const cdx = tc.x - c.x, cdy = tc.y - c.y, cd = Math.max(1, Math.hypot(cdx, cdy));
            const cDot = (cdx * c.hx + cdy * c.hy) / cd;
            if (cDot > maxFaceDot) maxFaceDot = cDot;
        }
    }
    if (maxFaceDot < 0.55 && !k1BatOverride) { b.nextFireAt = w.tick + 6; return; }

    // 筛选本营参与横队齐射的连（不含方阵、散兵、白刃中、钩形转向端连，以及正在为 K6/K7 留弹等待近距齐射的连）
    const lineComps = comps.filter(c =>
        !c.engaged && c.formation !== 'square' && c.formation !== 'skirmish' && c.ammo > 0 &&
        Math.abs(c.refuseAngle) < 0.1 && c.assaultStage !== 'rush' &&
        c.reflexPending?.kind !== 'k6_wait_volley' && c.reflexPending?.kind !== 'k7_wait_volley'
    );
    if (!lineComps.length) { b.nextFireAt = w.tick + 12; return; }

    // 射击纪律：保持基线纪律——若目标连内部确实混入我方白刃/冲阵士兵则停火，避免营内相邻横队连因贴近敌阵而互相误判禁射
    const isMixedTarget = (c: Company, tc: Company) => {
        const dT = dist(c, tc);
        const reach = Math.min(Math.max(24, tc.ranks * 16 + 10), Math.max(18, dT - 36));
        let mixed = false;
        w.hash.visit(tc.x, tc.y, reach, o => { if (!mixed && o.faction === b.faction && (o.company !== c.id || c.engaged)) mixed = true; });
        return mixed;
    };
    const checkTarget = tComp;
    if (isMixedTarget(lineComps[0], checkTarget) && !underHit) {
        w.ballistics.discipline.heldFire++;
        b.nextFireAt = w.tick + 15;
        return;
    }
    const companyTargetMap = new Map<number, Company>();
    const clearLineComps = lineComps.filter(c => {
        let tc = pickCompanyAimTarget(w, c, tBat, tComp);
        const cRange = effectiveMusketRange(c);
        if (isMixedTarget(c, tc) || edgeDistanceToTarget(c, tc) > cRange + 40) {
            if (!underHit) return false;
            let alt: Company | null = null, altD: number = cRange;
            for (let i = c.hitLog.length - 1; i >= 0; i--) {
                const hc = w.companies[c.hitLog[i].byCompany];
                if (!hc || hc.faction === c.faction || hc.alive <= 0 || hc.status === 'gone' || hc.line === 5) continue;
                const dH = edgeDistanceToTarget(c, hc);
                if (dH <= altD && w.sight.canSee(w, c, hc) && !isMixedTarget(c, hc)) { altD = dH; alt = hc; break; }
            }
            if (!alt) return false;
            tc = alt;
        }
        const cdx = tc.x - c.x, cdy = tc.y - c.y, cd = Math.max(1, Math.hypot(cdx, cdy));
        const ux = cdx / cd, uy = cdy / cd;
        for (const fc of w.companies) {
            if (fc.faction !== b.faction || (fc.battalion === b.id && fc.battalionSlot >= 0) || fc.alive <= 0 || fc.status === 'gone' || fc.status === 'rout' || fc.line === 5) continue;
            if (fc.alive < 6 || (fc.formation === 'skirmish' && fc.battalion === b.id)) continue;
            const ox = fc.x - c.x, oy = fc.y - c.y;
            const along = ox * ux + oy * uy;
            if (along <= 15 || along >= cd - 20) continue;
            const perp = Math.abs(ox * uy - oy * ux);
            if (perp < companyHalfWidth(c) + companyHalfWidth(fc) + 22) return false;
        }
        companyTargetMap.set(c.id, tc);
        return true;
    });
    if (!clearLineComps.length) {
        w.ballistics.discipline.heldFire++;
        b.nextFireAt = w.tick + 10;
        if (w.controller[b.faction] === 'ai' && comps.some(c => c.hitLog.length >= 2) && !b.sidestepGoal) {
            if (b.losBlockedSince === undefined) b.losBlockedSince = w.tick;
            else if (w.tick - b.losBlockedSince >= 90) {
                const sideDir = (b.id % 2 === 0 ? 1 : -1);
                const tx = -b.hy * sideDir, ty = b.hx * sideDir;
                const sx = Math.max(160, Math.min(WIDTH - 160, b.x + tx * 220 - b.hx * 80));
                const sy = Math.max(160, Math.min(HEIGHT - 160, b.y + ty * 220 - b.hy * 80));
                b.sidestepGoal = { x: sx, y: sy, until: w.tick + 180 };
                if (b.order === 'hold') { b.homeX = sx; b.homeY = sy; }
                b.losBlockedSince = undefined;
            }
        }
        return;
    }
    b.losBlockedSince = undefined;
    const stalledFire = (b.lastFiredTick !== undefined && (w.tick - b.lastFiredTick >= Math.max(240, Math.round(BASE_RELOAD_CYCLE * 1.2))))
        || (b.lastFiredTick === undefined && b.stoppedAt >= 0 && b.aligned && w.tick - b.stoppedAt >= 90);

    const avgMorale = clearLineComps.reduce((s, c) => s + c.morale * c.alive, 0) / Math.max(1, clearLineComps.reduce((s, c) => s + c.alive, 0));
    const totalAmmo = comps.reduce((s, c) => s + c.ammo, 0);
    const livingAmmoCap = Math.max(1, comps.reduce((s, c) => s + c.alive * 40, 0));
    const avgFatigue = clearLineComps.reduce((s, c) => s + c.fatigue, 0) / clearLineComps.length;
    const cycle = Math.round(BASE_RELOAD_CYCLE * (guardBat ? GUARD_RELOAD_MULT : 1) * (1 + 0.15 * avgFatigue + (w.weather === 'rain' ? 0.15 : 0)));

    const forcedMode = bIntent?.fireMode;
    const first = b.firingSince < 0;
    const isFree = forcedMode === 'free' || (!forcedMode && !first && (avgMorale < 40 || totalAmmo < livingAmmoCap * 0.25));

    const isReadyShooter = (c: Company, u: Soldier) => {
        if (u.loadedAt > w.tick || u.fireAt > w.tick) return false;
        if (!u.moving) return true;
        const compHalted = Math.hypot(c.vx, c.vy) < (k1BatOverride ? 14 : 12) && Math.hypot(c.gx - c.x, c.gy - c.y) <= (k1BatOverride ? 48 : 42);
        return compHalted && (stalledFire || k1BatOverride || Math.hypot(u.vx, u.vy) < 12);
    };

    if (isFree) {
        // C3 自由射击：交由 stepSoldierAI 按每名士兵个人射界独立瞄准开火
        b.fireMode = 'free';
        if (b.firingSince < 0) b.firingSince = w.tick;
        for (const c of clearLineComps) {
            c.fireMode = 'free';
            if (c.target < 0) c.target = (companyTargetMap.get(c.id) ?? tComp).id;
        }
        b.lastFiredTick = w.tick;
        b.nextFireAt = w.tick + 12;
        return;
    }

    if ((first && forcedMode !== 'platoon' && forcedMode !== 'rank') || forcedMode === 'volley') {
        // C1 首轮齐射（或玩家指定全营齐射）：全营所有装填完毕且停稳的射手在同一个 3 tick 窗口内爆发整排火光墙。
        const batch: {c: Company; t: Company; shooters: Soldier[]}[] = [];
        let totalReady = 0, totalEligible = 0;
        for (const c of clearLineComps) {
            const targetForC = pickCompanyAimTarget(w, c, tBat, tComp);
            const eligible = c.members.filter(u => u.hp > 0 && u.ammo > 0 && (c.formation !== 'column' || u.slot < c.files * 2) && (c.ranks < 4 || Math.floor(u.slot / Math.max(1, c.files)) % c.ranks < 3));
            const ready = eligible.filter(u => isReadyShooter(c, u));
            totalEligible += eligible.length;
            totalReady += ready.length;
            if (ready.length) batch.push({c, t: targetForC, shooters: ready});
        }
        const firstRatio = stalledFire ? 0.35 : d <= 240 ? 0.45 : 0.70;
        if (totalReady < Math.max(1, Math.ceil(totalEligible * firstRatio))) {
            b.nextFireAt = w.tick + 3;
            return;
        }
        b.fireMode = 'first';
        if (first) b.firingSince = w.tick;
        b.firstVolleyCount++;
        b.smoke = Math.min(1, b.smoke + 0.16);
        for (const item of batch) {
            const maxRank = item.shooters.reduce((mx, s) => Math.max(mx, Math.floor(s.slot / Math.max(1, item.c.files)) % Math.max(1, item.c.ranks)), 0);
            const kneelCap = Math.min(2, maxRank);
            for (const u of item.c.members) {
                const rank = Math.floor(u.slot / Math.max(1, item.c.files)) % Math.max(1, item.c.ranks);
                if (rank < kneelCap) u.kneelUntil = Math.max(u.kneelUntil, w.tick + VOLLEY_AIM_TICKS + 24, u.loadedAt > w.tick ? u.loadedAt : 0);
            }
            battalionFireWindow(w, item.c, item.t, item.shooters, 'first', b.id, guardBat && first);
        }
        b.fireSeq = 0;
        b.lastFiredTick = w.tick;
        b.nextFireAt = w.tick + VOLLEY_AIM_TICKS + cycle + 16;
        return;
    }

    // C2 后续射击：尊重玩家显式指定的排/列射，默认英军分排轮射（platoon），法军分列轮射（rank）
    const mode = forcedMode === 'platoon' || forcedMode === 'rank' ? forcedMode : (b.faction === 1 ? 'platoon' : 'rank');
    b.fireMode = mode;

    if (mode === 'platoon') {
        if (clearLineComps.length === 1) {
            // 真单营统一主力连：按左/中/右三排面（platoonGroups = 3，列数 < 9 时退化为 2）滚筒式轮射，
            // 既还原历史英军“薄红线”从左至右的波浪齐射，又与法军三排轮射保持 1/3 火力节拍完全对称，彻底消除 1/3 干看戏！
            const c = clearLineComps[0];
            const files = Math.max(1, c.files);
            const platoonGroups = files >= 9 ? 3 : 2;
            const grp = b.fireSeq % platoonGroups;
            const groupOf = (u: Soldier) => Math.min(platoonGroups - 1, Math.floor(((u.slot % files) * platoonGroups) / files));
            const eligibleOf = (g: number) => c.members.filter(u =>
                u.hp > 0 && u.ammo > 0 && groupOf(u) === g &&
                (c.formation !== 'column' || u.slot < files * 2) &&
                (c.ranks < 4 || Math.floor(u.slot / files) % c.ranks < 3)
            );
            let activeGrp = grp;
            let eligible = eligibleOf(activeGrp);
            if (!eligible.length) {
                for (let step = 1; step < platoonGroups; step++) {
                    const cand = (grp + step) % platoonGroups;
                    const eCand = eligibleOf(cand);
                    if (eCand.length) { activeGrp = cand; eligible = eCand; break; }
                }
            }
            if (!eligible.length) { b.nextFireAt = w.tick + 6; return; }
            const ready = eligible.filter(u => isReadyShooter(c, u));
            const soonReady = eligible.filter(u => u.loadedAt <= w.tick + 32 && u.fireAt <= w.tick).length;
            const minPlatoon = (stalledFire && underHit)
                ? Math.max(1, Math.ceil(soonReady * 0.35))
                : Math.max(1, Math.ceil(soonReady * 0.80));
            if (!ready.length || ready.length < minPlatoon) {
                if (stalledFire || soonReady === 0) b.fireSeq = (activeGrp + 1) % platoonGroups;
                b.nextFireAt = w.tick + 3;
                return;
            }
            const targetForC = companyTargetMap.get(c.id) ?? pickCompanyAimTarget(w, c, tBat, tComp);
            const maxRank = ready.reduce((mx, s) => Math.max(mx, Math.floor(s.slot / files) % Math.max(1, c.ranks)), 0);
            const kneelCap = Math.min(2, maxRank);
            for (const u of c.members) {
                if (groupOf(u) !== activeGrp) continue;
                const rank = Math.floor(u.slot / files) % Math.max(1, c.ranks);
                if (rank < kneelCap) u.kneelUntil = Math.max(u.kneelUntil, w.tick + VOLLEY_AIM_TICKS + 24, u.loadedAt > w.tick ? u.loadedAt : 0);
            }
            battalionFireWindow(w, c, targetForC, ready, 'platoon', b.id, false);
            b.lastFiredTick = w.tick;
            b.smoke = Math.min(1, b.smoke + 0.06);
            b.fireSeq = (activeGrp + 1) % platoonGroups;
            const activeGroups = Array.from({ length: platoonGroups }, (_, g) => eligibleOf(g).length > 0 ? 1 : 0).reduce((a: number, v: number) => a + v, 0);
            b.nextFireAt = w.tick + Math.max(VOLLEY_AIM_TICKS + 8, Math.round(cycle / Math.max(1, activeGroups)));
            return;
        }
        const idx = b.fireSeq % clearLineComps.length;
        const c = clearLineComps[idx];
        const totalBatEligible = clearLineComps.reduce((s, co) => s + co.members.filter(u => u.hp > 0 && u.ammo > 0 && (co.formation !== 'column' || u.slot < co.files * 2) && (co.ranks < 4 || Math.floor(u.slot / Math.max(1, co.files)) % co.ranks < 3)).length, 0);
        const eligible = c.members.filter(u => u.hp > 0 && u.ammo > 0 && (c.formation !== 'column' || u.slot < c.files * 2) && (c.ranks < 4 || Math.floor(u.slot / Math.max(1, c.files)) % c.ranks < 3));
        const ready = eligible.filter(u => isReadyShooter(c, u));
        const fireList: {c: Company; ready: Soldier[]}[] = [{c, ready}];
        let sumReady = ready.length, sumEligible = eligible.length;
        let advanceSeq = 1;
        if (sumEligible < Math.max(10, Math.floor(totalBatEligible * 0.14)) && clearLineComps.length > 1) {
            const c2 = clearLineComps[(idx + 1) % clearLineComps.length];
            const e2 = c2.members.filter(u => u.hp > 0 && u.ammo > 0 && (c2.formation !== 'column' || u.slot < c2.files * 2) && (c2.ranks < 4 || Math.floor(u.slot / Math.max(1, c2.files)) % c2.ranks < 3));
            const r2 = e2.filter(u => isReadyShooter(c2, u));
            fireList.push({c: c2, ready: r2});
            sumReady += r2.length; sumEligible += e2.length; advanceSeq = 2;
        }
        const minPlatoon = (stalledFire && underHit) ? Math.max(4, Math.ceil(sumEligible * 0.35)) : Math.max(6, Math.ceil(sumEligible * 0.72));
        if (sumReady < Math.min(sumEligible, minPlatoon)) {
            if (stalledFire) b.fireSeq = (idx + 1) % clearLineComps.length;
            b.nextFireAt = w.tick + 3;
            return;
        }
        for (const item of fireList) {
            if (!item.ready.length) continue;
            const targetForC = companyTargetMap.get(item.c.id) ?? pickCompanyAimTarget(w, item.c, tBat, tComp);
            const maxRank = item.ready.reduce((mx, s) => Math.max(mx, Math.floor(s.slot / Math.max(1, item.c.files)) % Math.max(1, item.c.ranks)), 0);
            const kneelCap = Math.min(2, maxRank);
            for (const u of item.c.members) {
                const rank = Math.floor(u.slot / Math.max(1, item.c.files)) % Math.max(1, item.c.ranks);
                if (rank < kneelCap) u.kneelUntil = Math.max(u.kneelUntil, w.tick + VOLLEY_AIM_TICKS + 24, u.loadedAt > w.tick ? u.loadedAt : 0);
            }
            battalionFireWindow(w, item.c, targetForC, item.ready, 'platoon', b.id, false);
            b.lastFiredTick = w.tick;
        }
        b.smoke = Math.min(1, b.smoke + 0.05);
        b.fireSeq = (idx + advanceSeq) % clearLineComps.length;
        const platoonGroups = Math.max(1, Math.ceil(clearLineComps.length / advanceSeq));
        b.nextFireAt = w.tick + Math.max(VOLLEY_AIM_TICKS + 8, Math.round(cycle / platoonGroups));
    } else {
        const ranks = Math.max(1, clearLineComps[0].ranks);
        const rankCounts = new Array<number>(ranks).fill(0);
        let totalBatEligible = 0;
        for (const c of clearLineComps) {
            for (const u of c.members) {
                if (u.hp > 0 && u.ammo > 0 && (c.formation !== 'column' || u.slot < c.files * 2)) {
                    const ur = Math.floor(u.slot / Math.max(1, c.files)) % Math.max(1, c.ranks);
                    if (ur < ranks) { rankCounts[ur]++; totalBatEligible++; }
                }
            }
        }
        const thinTailThresh = Math.max(3, Math.floor(totalBatEligible * 0.12));
        const mergeTail = ranks >= 2 && rankCounts[ranks - 1] > 0 && rankCounts[ranks - 1] < thinTailThresh && rankCounts[ranks - 2] > 0;
        const substantiveRanks = rankCounts.filter((n, idx) => n > 0 && !(mergeTail && idx === ranks - 1)).length;
        const activeRankCount = Math.max(1, substantiveRanks);
        const rank = b.fireSeq % ranks;
        if (rankCounts[rank] === 0 || (mergeTail && rank === ranks - 1)) {
            b.fireSeq = (rank + 1) % ranks;
            b.nextFireAt = w.tick + 1;
            return;
        }
        const batch: {c: Company; t: Company; shooters: Soldier[]}[] = [];
        let totalReady = 0, totalEligible = 0, totalSoonReady = 0;
        for (const c of clearLineComps) {
            const targetForC = pickCompanyAimTarget(w, c, tBat, tComp);
            const cFiles = Math.max(1, c.files);
            const cRanks = Math.max(1, c.ranks);
            const inThisRank = (u: Soldier) => {
                const ur = Math.floor(u.slot / cFiles) % cRanks;
                if (ur === rank) return true;
                if (mergeTail && rank === ranks - 2 && ur === ranks - 1) return true;
                return false;
            };
            const eligible = c.members.filter(u => u.hp > 0 && u.ammo > 0 && (c.formation !== 'column' || u.slot < cFiles * 2) && inThisRank(u));
            const ready = eligible.filter(u => isReadyShooter(c, u));
            // 阵亡递补（后排升入前排）造成的装弹相位错位兵：若已装填完毕闲置 >= 30 tick 且在当前排之前，允许随本排顺带齐射，避免白白空等一整轮
            const promotedExtra = c.members.filter(u => {
                if (u.hp <= 0 || u.ammo <= 0 || (c.formation === 'column' && u.slot >= cFiles * 2)) return false;
                const ur = Math.floor(u.slot / cFiles) % cRanks;
                return ur < rank && u.loadedAt <= w.tick - 30 && isReadyShooter(c, u);
            });
            totalEligible += eligible.length;
            totalReady += ready.length;
            totalSoonReady += eligible.filter(u => u.loadedAt <= w.tick + 32 && u.fireAt <= w.tick).length;
            const combined = promotedExtra.length ? [...ready, ...promotedExtra] : ready;
            if (combined.length) batch.push({c, t: targetForC, shooters: combined});
        }
        const minRankReady = (underHit && stalledFire)
            ? Math.max(1, Math.ceil(totalSoonReady * 0.35))
            : Math.max(1, Math.ceil(totalSoonReady * 0.80));
        if (!totalReady || totalReady < minRankReady) {
            if (stalledFire || totalSoonReady === 0) b.fireSeq = (rank + 1) % ranks;
            b.nextFireAt = w.tick + 3;
            return;
        }
        for (const item of batch) {
            const cFiles = Math.max(1, item.c.files);
            const cRanks = Math.max(1, item.c.ranks);
            const maxShotRank = item.shooters.reduce((mx, s) => Math.max(mx, Math.floor(s.slot / cFiles) % cRanks), rank);
            for (const u of item.c.members) {
                const r = Math.floor(u.slot / cFiles) % cRanks;
                if (r < maxShotRank || (cRanks >= 3 && r === 0)) {
                    u.kneelUntil = Math.max(u.kneelUntil, w.tick + VOLLEY_AIM_TICKS + 24, u.loadedAt > w.tick ? u.loadedAt : 0);
                }
            }
            battalionFireWindow(w, item.c, companyTargetMap.get(item.c.id) ?? item.t, item.shooters, 'rank', b.id, false);
            b.lastFiredTick = w.tick;
        }
        b.smoke = Math.min(1, b.smoke + 0.06);
        b.fireSeq = (rank + 1) % ranks;
        const firedCount = batch.reduce((s, it) => s + it.shooters.length, 0);
        const waitCycle = activeRankCount > 1
            ? Math.min(Math.round(cycle / activeRankCount), Math.round(cycle * (firedCount / Math.max(1, totalBatEligible))))
            : cycle;
        b.nextFireAt = w.tick + Math.max(VOLLEY_AIM_TICKS + 8, waitCycle);
    }
}
