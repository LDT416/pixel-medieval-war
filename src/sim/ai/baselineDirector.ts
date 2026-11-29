/**
 * 冻结的 R6-01 阶段 0 基线 AI（commit 2073801 的 Director + CommandPlan + evaluateCavalryAI + meetsAssaultConditions 完整快照）。
 * 仅用于 F1 对战测试（新 AI vs 基线 AI），不得在此文件中引入新 AI 逻辑。
 */
import {artillery as isArtillery, guard as isGuard, lineTroop as isLineTroop, mounted as isMounted} from '../units/abilities';
import type {Battalion, CavalryTask, Company, Faction} from '../arenaTypes';
import type {Sector} from '../maps';
import type {SimWorld} from '../world';
import {HEIGHT, WIDTH, inRect, inWoods} from '../maps';
import {dist} from '../combat';
import {activeCompanies, isFlankOrRear, recentLossFraction} from '../battalion';
import {impactDirectionMult} from '../cavalry';
import {setFormation} from '../strategy';

const CANNONADE = {aggressive: 330, cunning: 560, steadfast: 650, cautious: 900};
const NAMES = ['左翼', '中央', '右翼'];
const SECTORS = [0, 1, 2] as const;

const foot = (c: Company) => isLineTroop(c) || isGuard(c);
const active = (c: Company) => c.alive > 0 && c.status !== 'rout' && c.status !== 'gone';

type Task = {until: number; purpose: 'point' | 'reserve' | 'screen'};

/** 冻结的旧版冲锋条件快照（与 2073801 版 battalion.ts:meetsAssaultConditions 完全一致）。 */
function baselineMeetsAssaultConditions(w: SimWorld, b: Battalion, tBat: Battalion | null, tComp: Company): boolean {
    const comps = activeCompanies(w, b);
    if (!comps.length) return false;
    const ownMorale = comps.reduce((s, c) => s + c.morale * c.alive, 0) / Math.max(1, comps.reduce((s, c) => s + c.alive, 0));

    let tMorale = tComp.morale, tShaken = tComp.status === 'shaken' || tComp.status === 'rout', tAmmo = tComp.ammo;
    let tHeading = {x: tComp.x, y: tComp.y, hx: tComp.hx, hy: tComp.hy};
    let lossFrac = recentLossFraction(w, tComp);

    if (tBat) {
        const eComps = activeCompanies(w, tBat);
        if (eComps.length) {
            const eAlive = eComps.reduce((s, c) => s + c.alive, 0);
            tMorale = eComps.reduce((s, c) => s + c.morale * c.alive, 0) / Math.max(1, eAlive);
            tShaken = tMorale < 40 || eComps.filter(c => c.status === 'shaken').length >= Math.ceil(eComps.length * 0.5);
            tAmmo = eComps.reduce((s, c) => s + c.ammo, 0);
            tHeading = {x: tBat.x, y: tBat.y, hx: tBat.hx, hy: tBat.hy};
            lossFrac = recentLossFraction(w, tBat);
        }
    }
    if (tMorale < 40 || tShaken) return true;
    if (lossFrac > 0.15) return true;
    if (tAmmo <= 0) return true;
    if (isFlankOrRear(b, tHeading)) return true;
    if (b.firingSince >= 0 && w.tick - b.firingSince >= 900 && ownMorale >= tMorale + 15) return true;
    return false;
}

/** 冻结的旧版 CommandPlan（与 2073801 版 src/sim/commandPlan.ts 完全一致）。 */
export class BaselineCommandPlan {
    private nextPhase = [0, 0];
    private tasks = new Map<number, Task>();
    private used = new Set<number>();
    private squareUntil = new Map<number, number>();

    reset() {
        this.nextPhase = [0, 0];
        this.tasks.clear();
        this.used.clear();
        this.squareUntil.clear();
    }

    assigned(c: Company, tick: number) { return (this.tasks.get(c.id)?.until ?? -1) > tick; }
    wantsSquare(c: Company, tick: number) { return (this.squareUntil.get(c.id) ?? -1) > tick; }

    private assign(w: SimWorld, c: Company, purpose: Task['purpose'], order: 'hold' | 'advance' | 'charge', target = -1, point?: {x: number; y: number}) {
        const id = w.logistics.dispatch(w, c, order, target, point);
        if (id < 0) return false;
        this.tasks.set(c.id, {purpose, until: w.tick + (purpose === 'point' ? 2700 : 900)});
        return true;
    }

    review(w: SimWorld, f: Faction) {
        if (w.controller[f] !== 'ai') return;
        const plan = w.plans[f], own = w.companies.filter(c => c.faction === f && c.line !== 5), enemy = w.sight.visibleToArmy(w, f).filter(c => active(c) && c.line !== 5);
        const friendly = own.filter(c => active(c) && !w.lostSectors[f][c.sector] && !w.logistics.isCommitted(c));
        const available = friendly.filter(c => !c.engaged && !this.assigned(c, w.tick));
        const ready = plan.reserve.map(id => w.companies[id]).filter(c => c && available.includes(c) && !this.used.has(c.id));
        const points = w.layout.objectives;
        const missing = points.filter(p => p.owner !== f && plan.destinations.some(d => d.role === 'garrison' && d.objectiveId === p.id));
        const urgent = SECTORS.map(sector => {
            const group = own.filter(c => c.sector === sector), initial = group.reduce((a, c) => a + c.peak, 0);
            return {sector, remaining: initial ? group.reduce((a, c) => a + (active(c) ? c.alive : 0), 0) / initial : 1};
        }).sort((a, b) => a.remaining - b.remaining)[0];
        const danger = missing[0]?.sector ?? (urgent.remaining < .60 ? urgent.sector : null);
        const troops = enemy.filter(c => c.sector === plan.mainEffort);
        const target = troops.find(c => foot(c)) ?? troops[0];
        const opening = w.tick - w.deployEnd;
        let stage = this.nextPhase[f];
        while (stage < plan.phases.length && opening >= plan.phases[stage].trigger) {
            const phase = plan.phases[stage++];
            w.say(w.generals[f].name + '开始' + phase.name + '，主攻方向为' + NAMES[plan.mainEffort], f, target?.x ?? w.layout.width / 2, (plan.mainEffort + .5) * w.layout.height / 3, 2);
            if (target && phase.orders === 'advance') {
                for (const b of w.battalions) if (b.faction === f && b.sector === plan.mainEffort && b.line === 0 && b.order === 'hold') {
                    w.applyAiIntent(b, {order: 'advance'});
                    for (const id of b.companies) { const c = w.companies[id]; if (c && active(c)) w.logistics.dispatch(w, c, 'advance', target.id); }
                }
                for (const c of available.filter(c => c.battalion < 0 && c.sector === plan.mainEffort && c.line === 0 && c.order === 'hold')) w.logistics.dispatch(w, c, 'advance', target.id);
            }
        }
        this.nextPhase[f] = stage;
        const commit = danger !== null || (stage >= plan.phases.length && opening > 7000);
        if (commit && ready.length) {
            const sector = danger ?? plan.mainEffort;
            const point = missing[0] ?? points.find(p => p.sector === sector);
            const contact = enemy.filter(c => c.sector === sector).sort((a, b) => dist(a, point ?? ready[0]) - dist(b, point ?? ready[0]))[0];
            const c = ready.sort((a, b) => dist(a, point ?? target ?? a) - dist(b, point ?? target ?? b))[0];
            if (c.battalion >= 0 && w.battalions[c.battalion]) {
                const b = w.battalions[c.battalion];
                const ord: 'hold' | 'advance' = contact ? 'advance' : 'hold';
                w.applyAiIntent(b, point && !contact ? {order: ord, homeX: point.x, homeY: point.y} : {order: ord});
                if (point && !contact) { b.stoppedAt = -1; b.aligned = false; }
                for (const id of b.companies) {
                    const m = w.companies[id];
                    if (m && active(m)) { this.assign(w, m, 'reserve', ord, contact?.id ?? -1, contact ? undefined : point); this.used.add(m.id); }
                }
                plan.reserveAt ??= w.tick;
                w.say(w.generals[f].name + '投入' + b.name + '，增援' + NAMES[sector], f, b.x, b.y, 3);
            } else if (this.assign(w, c, 'reserve', point && danger !== null ? 'hold' : 'advance', point && danger !== null ? -1 : contact?.id ?? -1, point)) {
                this.used.add(c.id); plan.reserveAt ??= w.tick;
                w.say(w.generals[f].name + '投入' + c.name + '，增援' + NAMES[sector], f, c.x, c.y, 3);
            }
        }
        if (target) {
            const batteries = troops.filter(c => isArtillery(c));
            for (const c of available.filter(c => isArtillery(c) && c.sector === plan.mainEffort)) {
                const aim = batteries.length > 1 ? batteries.reduce((a, b) => dist(c, a) < dist(c, b) ? a : b) : target;
                if (c.forced !== aim.id && dist(c, aim) < 5800) w.logistics.dispatch(w, c, 'hold', aim.id);
            }
        }
        for (const sector of SECTORS) {
            const horse = enemy.filter(c => isMounted(c) && c.alive >= 12 && c.sector === sector && c.order === 'charge');
            if (horse.length >= 2) for (const c of friendly.filter(c => c.line === 1 && c.sector === sector && c.id % 2 === 0)) {
                if (horse.filter(h => dist(h, c) < 420).length >= 2) this.squareUntil.set(c.id, w.tick + 260);
            }
            const point = points.find(p => p.sector === sector && p.owner !== f && (plan.role === 'attack' || missing.includes(p)));
            if (!point || w.lostSectors[f][sector] || !opening || friendly.some(c => foot(c) && dist(c, point) < 135)) continue;
            const c = available.filter(c => c.battalion < 0 && c.sector === sector && foot(c) && c.line !== 6 && (!plan.reserve.includes(c.id) || this.used.has(c.id)) && c.status === 'steady' && !this.assigned(c, w.tick))
                .sort((a, b) => dist(a, point) - dist(b, point))[0];
            if (c && dist(c, point) < 1950 && !enemy.some(e => dist(e, c) < 250) && this.assign(w, c, 'point', 'hold', -1, point)) {
                w.say(c.name + '受令前往' + point.name, f, c.x, c.y, 1);
            }
        }
        if (plan.breakthrough === null) {
            const taken = points.find(p => p.owner === f && friendly.some(c => c.captures > 0 && dist(c, p) < 230));
            const broken = w.lostSectors[1 - f].findIndex(Boolean);
            if (taken || broken >= 0) plan.breakthrough = taken?.sector ?? broken as Sector;
        }
    }
}

/** 冻结的旧版骑兵 AI 快照（与 2073801 版 src/sim/cavalry.ts:evaluateCavalryAI 完全一致）。 */
function baselineEvaluateCavalryAI(w: SimWorld, f: Faction, own: Company[], seen: Company[], cannonadeEnd: number) {
    if (w.controller[f] !== 'ai') return;
    const face = f ? -1 : 1;
    const attack = w.posture[f] === 'attack';
    const readyAt = attack ? cannonadeEnd + 60 : w.deployEnd + 180;
    if (w.tick < readyAt) return;

    const cavs = own.filter(c => isMounted(c) && c.line !== 5 && c.status !== 'rout' && c.status !== 'gone' && c.alive >= 4);
    if (!cavs.length) return;

    const frontFoot = own.filter(c => (isLineTroop(c) || isGuard(c)) && c.line <= 1 && c.status !== 'rout');
    const frontX = frontFoot.length ? frontFoot.reduce((s, c) => s + c.x, 0) / frontFoot.length : WIDTH * 0.5 - face * 1000;
    const minFootY = frontFoot.length ? Math.min(...frontFoot.map(c => c.y)) : HEIGHT * 0.3;
    const maxFootY = frontFoot.length ? Math.max(...frontFoot.map(c => c.y)) : HEIGHT * 0.7;

    const enemyCav: Company[] = [];
    const enemyGuns: Company[] = [];
    const enemyRout: Company[] = [];
    const enemyFootGuard: Company[] = [];
    const enemyCover: Company[] = [];
    for (const o of seen) {
        if (o.faction === f || o.status === 'gone') continue;
        if (o.status === 'rout') {
            if (o.alive >= 3 && o.line !== 5) enemyRout.push(o);
            continue;
        }
        if (isMounted(o)) {
            if (o.line !== 5 && o.alive >= 3) enemyCav.push(o);
            if (o.alive >= 6) enemyCover.push(o);
        } else if (isArtillery(o)) {
            if (o.alive > 0 && o.members.some(g => g.hp > 0 && g.crew > 0)) enemyGuns.push(o);
        } else if (isLineTroop(o) || isGuard(o)) {
            if (o.alive >= 6) {
                enemyFootGuard.push(o);
                if (o.line === 1 && o.firingSince < 0) enemyCover.push(o);
            }
        }
    }
    const enemyBats = w.battalions.filter(eb => eb.faction !== f).map(eb => ({eb, comps: activeCompanies(w, eb)})).filter(x => x.comps.length > 0);
    const unguardedGuns = enemyGuns.filter(g => !inWoods(g.x, g.y, 20) && !enemyFootGuard.some(p => dist(p, g) <= 400));

    let leftScreenIdx = 0;
    let rightScreenIdx = 0;
    const assignScreenSlot = (c: Company) => {
        const wing = c.id % 2 ? 1 : -1;
        const idx = wing < 0 ? leftScreenIdx++ : rightScreenIdx++;
        const row = idx % 2;
        const col = Math.floor(idx / 2);
        const offsetOut = 640 + row * 280 + col * 90;
        const patrolX = Math.max(220, Math.min(WIDTH - 220, frontX - face * (140 + col * 260 + row * 90)));
        const patrolY = wing < 0
            ? Math.max(220, minFootY - offsetOut)
            : Math.min(HEIGHT - 220, maxFootY + offsetOut);
        w.applyAiIntent(c, {homeX: patrolX, homeY: patrolY});
    };

    for (const c of cavs) {
        if (c.chargePhase === 'rally' || c.order === 'rally' || c.chargePhase === 'pursue' || c.chargePhase === 'impact') continue;
        if (c.order === 'charge' && (c.chargePhase === 'gallop' || c.chargePhase === 'charge')) continue;
        if (w.tick < c.restUntil) {
            c.cavTask = 'screen';
            assignScreenSlot(c);
            continue;
        }
        const busyThreaten = c.cavTask === 'threaten' && c.threatenTarget >= 0;

        let bestTask: CavalryTask = 'screen';
        let bestScore = 0;
        let bestTarget: Company | null = null;
        let bestWaypoint: {x: number; y: number} | null = null;

        for (const o of enemyCav) {
            const d = dist(c, o);
            if (d > 1200) continue;
            const sp = Math.hypot(o.vx, o.vy);
            const approaching = sp > 10 && ((c.x - o.x) * o.vx + (c.y - o.y) * o.vy) > 0;
            const towardLine = sp > 10 && ((frontX - o.x) * o.vx) > 0;
            if (approaching || towardLine || o.order === 'charge') {
                const score = 4.2 - d / 1400;
                if (score > bestScore) { bestScore = score; bestTask = 'counter'; bestTarget = o; bestWaypoint = null; }
            }
        }
        if (busyThreaten && bestTask !== 'counter') continue;

        for (const o of unguardedGuns) {
            const d = dist(c, o);
            if (d > 2600) continue;
            const score = 3.4 - d / 2600;
            if (score > bestScore) { bestScore = score; bestTask = 'battery'; bestTarget = o; bestWaypoint = null; }
        }

        for (const o of enemyRout) {
            const d = dist(c, o);
            if (d > 2000 || inWoods(o.x, o.y, 20)) continue;
            const score = 3.1 - d / 2200 + (c.variant === 'hussar' ? 0.5 : 0);
            if (score > bestScore) { bestScore = score; bestTask = 'pursue'; bestTarget = o; bestWaypoint = null; }
        }

        for (const {eb, comps: eComps} of enemyBats) {
            const dueling = eb.firingSince >= 0 || eb.stoppedAt >= 0;
            if (!dueling) continue;
            const dBat = dist(c, eb);
            if (dBat > 3200) continue;
            const endComp = dist(c, eComps[0]) <= dist(c, eComps[eComps.length - 1]) ? eComps[0] : eComps[eComps.length - 1];
            if (inWoods(endComp.x, endComp.y, 25) || inRect(w.layout.farm, endComp.x, endComp.y, 35)) continue;
            if (endComp.formation === 'square' && endComp.formUntil <= w.tick) continue;
            const tx = -eb.hy, ty = eb.hx;
            const sideSign = ((c.x - eb.x) * tx + (c.y - eb.y) * ty) >= 0 ? 1 : -1;
            const flankPt = {
                x: Math.max(160, Math.min(WIDTH - 160, endComp.x + tx * sideSign * 420 - eb.hx * 220)),
                y: Math.max(160, Math.min(HEIGHT - 160, endComp.y + ty * sideSign * 420 - eb.hy * 220))
            };
            const covered = enemyCover.some(p => p.battalion !== eb.id && dist(p, flankPt) < 1500);
            if (!covered) {
                const score = 3.6 - dBat / 3400;
                if (score > bestScore) {
                    bestScore = score; bestTask = 'flank'; bestTarget = endComp;
                    const curArc = impactDirectionMult(c, endComp).arc;
                    bestWaypoint = curArc === 'front' ? flankPt : null;
                }
            }
        }

        if (w.tick >= c.assaultReady && cavs.length >= 2) {
            for (const {eb, comps: eComps} of enemyBats) {
                if (eb.firingSince >= 0) continue;
                const lead = eComps[Math.floor(eComps.length / 2)];
                if (lead.formation === 'square') continue;
                const d = dist(c, lead);
                if (d > 1800 || d < 420) continue;
                if (inWoods(lead.x, lead.y, 30) || inRect(w.layout.farm, lead.x, lead.y, 40)) continue;
                const coCav = cavs.some(other => other !== c && dist(other, lead) < 1800);
                if (!coCav) continue;
                const score = 2.15 - d / 2600;
                if (score > bestScore) { bestScore = score; bestTask = 'threaten'; bestTarget = lead; bestWaypoint = null; }
            }
        }

        if (c.order === 'charge' && c.forced >= 0 && bestTarget && bestTarget.id === c.forced) continue;

        if (bestTask !== 'screen' && bestTarget && bestScore > 0.8) {
            c.cavTask = bestTask;
            w.cavalryTaskCounts[bestTask] = (w.cavalryTaskCounts[bestTask] ?? 0) + 1;
            if (bestTask === 'threaten') {
                w.applyAiIntent(c, {order: 'hold'});
                c.chargePhase = 'idle';
                c.threatenTarget = bestTarget.id;
                c.threatenUntil = 0;
                c.flankWaypoint = null;
                if (c.formation !== 'diamond') setFormation(w, c, 'diamond');
            } else {
                w.applyAiIntent(c, {order: 'charge', forced: bestTarget.id});
                c.flankWaypoint = bestWaypoint;
                c.threatenTarget = -1;
                c.chargePhase = c.formation === 'diamond' && c.formUntil <= w.tick
                    ? (dist(c, bestTarget) > 1200 ? 'walk' : dist(c, bestTarget) > 500 ? 'trot' : 'gallop')
                    : 'form';
                if (c.formation !== 'diamond') setFormation(w, c, 'diamond');
                if (bestTask === 'counter') w.say(`${c.name}迎击敌骑，发起反冲锋！`, f, c.x, c.y, 2);
                else if (bestTask === 'flank') w.say(`${c.name}迂回侧翼，向${bestTarget.name}发起冲锋！`, f, c.x, c.y, 2);
                else if (bestTask === 'battery') w.say(`${c.name}直扑敌炮兵阵地！`, f, c.x, c.y, 2);
            }
        } else {
            c.cavTask = 'screen';
            w.cavalryTaskCounts.screen = (w.cavalryTaskCounts.screen ?? 0) + 1;
            w.applyAiIntent(c, {order: 'hold'});
            c.chargePhase = 'idle';
            c.flankWaypoint = null;
            assignScreenSlot(c);
        }
    }
}

/** 冻结的旧版总司令（与 2073801 版 src/sim/aiDirector.ts 完全一致）。 */
export class BaselineDirector {
    readonly plan = new BaselineCommandPlan();
    cannonadeEnd: [number, number] = [0, 0];
    secondWave: [number, number] = [0, 0];
    advanced: [boolean, boolean] = [false, false];

    reset(w: SimWorld) {
        this.plan.reset();
        for (const f of [0, 1] as const) {
            const trait = w.generals[f].trait;
            this.cannonadeEnd[f] = w.posture[f] === 'attack' ? w.deployEnd + CANNONADE[trait] + w.rng.int(0, 240) : 0;
            this.secondWave[f] = 0;
            this.advanced[f] = false;
        }
    }

    update(w: SimWorld) {
        for (const f of [0, 1] as const) if (w.controller[f] === 'ai' && !w.broken[f] && w.legacySide !== f) {
            this.updateSide(w, f);
        }
    }

    updateSide(w: SimWorld, f: Faction) {
        if (w.controller[f] !== 'ai' || w.broken[f]) return;
        if ((w.tick - w.deployEnd - 1) % 300 === 0) this.plan.review(w, f);
        this.army(w, f);
    }

    army(w: SimWorld, f: Faction) {
        const g = w.generals[f], attack = w.posture[f] === 'attack', face = f ? -1 : 1;
        const own = w.companies.filter(c => c.faction === f && c.alive > 0 && c.status !== 'gone' && !w.logistics.isCommitted(c) && !w.lostSectors[f][c.sector]);
        const seen = w.sight.visibleToArmy(w, f);
        const plan = w.plans[f];
        const free = (c: Company) => !this.plan.assigned(c, w.tick) && !plan.reserve.includes(c.id);
        const leader = g.alive ? g.title + g.name : '代理指挥官';

        const issueBattalionOrder = (b: Battalion, order: 'advance' | 'hold' | 'assault', target = -1) => {
            w.applyAiIntent(b, {order});
            if (order === 'advance') b.closing = false;
            for (const id of b.companies) {
                const c = w.companies[id];
                if (c && c.alive > 0 && c.status !== 'rout' && c.status !== 'gone') w.logistics.dispatch(w, c, order, target);
            }
        };

        if (attack && !this.advanced[f] && w.tick >= this.cannonadeEnd[f]) {
            this.advanced[f] = true; this.secondWave[f] = w.tick + 1800;
            let x = 0, y = 0, n = 0;
            for (const b of w.battalions) if (b.faction === f && b.line === 0 && !w.lostSectors[f][b.sector]) {
                issueBattalionOrder(b, 'advance'); x += b.x; y += b.y; n++;
            }
            for (const c of own) if (c.battalion < 0 && c.line === 0 && free(c)) { w.logistics.dispatch(w, c, 'advance'); x += c.x; y += c.y; n++; }
            w.say(`${leader}下令：全线推进！`, f, n ? x / n : WIDTH / 2, n ? y / n : 1600, 2);
        }
        if (this.secondWave[f] && w.tick >= this.secondWave[f]) {
            this.secondWave[f] = 0;
            for (const b of w.battalions) if (b.faction === f && b.line === 1 && (b.order === 'hold' || b.order === 'reserve') && !w.lostSectors[f][b.sector]) {
                issueBattalionOrder(b, 'advance');
            }
            for (const c of own) if (c.battalion < 0 && c.line === 1 && (c.order === 'hold' || c.order === 'reserve') && free(c)) w.logistics.dispatch(w, c, 'advance');
        }
        if (w.tick > w.deployEnd + 2700 && w.tick % 240 === 1) {
            const anyFrontEngaged = w.battalions.some(b => b.faction === f && b.firingSince >= 0);
            if (anyFrontEngaged || w.tick > w.deployEnd + 4500) {
                for (const b of w.battalions) if (b.faction === f && !w.lostSectors[f][b.sector]) {
                    const dueLine1 = b.line === 1 && (b.order === 'reserve' || b.order === 'hold');
                    const dueGuard = b.line === 2 && w.tick > w.deployEnd + 4800 && (b.order === 'reserve' || b.order === 'hold');
                    const dueIdleFront = b.line === 0 && b.order === 'hold' && b.firstVolleyCount === 0 && w.tick > w.deployEnd + 3600;
                    if (!dueLine1 && !dueGuard && !dueIdleFront) continue;
                    const comps = activeCompanies(w, b);
                    if (comps.length && comps.reduce((s, c) => s + c.morale, 0) / comps.length > 46) {
                        issueBattalionOrder(b, 'advance');
                        if (b.line === 2) w.say(`${leader}投入${b.name}参加总攻！`, f, b.x, b.y, 2);
                    }
                }
            }
        }
        if (attack && this.advanced[f] && !this.secondWave[f] && w.tick % 150 === 1) {
            for (const b of w.battalions) if (b.faction === f && (b.line <= 2 || b.line === 7) && (b.order === 'hold' || b.order === 'reserve') && !w.lostSectors[f][b.sector]) {
                const comps = activeCompanies(w, b);
                if (comps.length && comps.reduce((s, c) => s + c.morale, 0) / comps.length > 50) issueBattalionOrder(b, 'advance');
            }
            for (const c of own) if (c.battalion < 0 && free(c) && (c.line <= 1 || c.line === 7) && c.order === 'hold' && c.status === 'steady' && c.morale > 50 && !isMounted(c)) w.logistics.dispatch(w, c, 'advance');
        }
        if (!attack && w.tick > 3600 && w.tick % 90 === 1) {
            const visiblyWorn = seen.length > 0 && seen.every(c => c.status === 'rout' || c.morale < 38);
            if (visiblyWorn || w.tick > 16500) {
                w.posture[f] = 'attack'; this.advanced[f] = true;
                for (const b of w.battalions) if (b.faction === f && !w.lostSectors[f][b.sector] && activeCompanies(w, b).length) issueBattalionOrder(b, 'advance');
                for (const c of own) if (c.battalion < 0 && free(c) && c.line !== 6 && c.line !== 5 && c.line !== 4 && !isMounted(c) && c.status !== 'rout') w.logistics.dispatch(w, c, 'advance');
                w.say(f ? `${leader}挥舞帽子：全线前进！` : `${leader}下令：全线反击！`, f, w.frontline().x, w.frontline().y, 3);
            }
        }
        if (!w.noAssault[f]) {
            for (const b of w.battalions) {
                if (b.faction !== f || w.lostSectors[f][b.sector]) continue;
                const comps = activeCompanies(w, b);
                if (!comps.length) continue;
                if (b.order === 'assault' || b.order === 'rally' || b.order === 'reserve') continue;
                if (comps.some(c => c.engaged || c.formation === 'square' || w.tick < c.assaultReady)) { b.closing = false; continue; }
                const avgMorale = comps.reduce((s, c) => s + c.morale, 0) / comps.length;
                if (avgMorale < 42) { b.closing = false; continue; }
                const tComp = b.targetCompany >= 0 ? w.companies[b.targetCompany] : undefined;
                const tBat = b.target >= 0 ? w.battalions[b.target] : null;
                if (!tComp || tComp.faction === f || tComp.alive <= 0 || tComp.status === 'gone' || tComp.status === 'rout' || tComp.line === 5 || isMounted(tComp)) { b.closing = false; continue; }
                const tPos = (tBat && activeCompanies(w, tBat).length > 0) ? tBat : tComp;
                const d = dist(b, tPos);
                const commitClose = b.closing && avgMorale >= 38 && d <= 1300;
                const cond = commitClose || baselineMeetsAssaultConditions(w, b, tBat, tComp);
                const readyToCharge = b.firstVolleyCount >= 1 || d <= 220 || isFlankOrRear(b, tBat ?? tComp);
                if (cond && readyToCharge && d <= 400) {
                    w.applyAiIntent(b, {order: 'assault'}); b.closing = false;
                    const firstTime = b.firstChargeAt < 0;
                    if (firstTime) b.firstChargeAt = w.tick;
                    w.assaultOrders.push({tick: w.tick, battalion: b.id, company: comps[0].id, dist: d, sinceFirstFire: b.firingSince >= 0 ? w.tick - b.firingSince : 0});
                    for (const c of comps) {
                        w.applyAiIntent(c, {order: 'assault', forced: tComp.id}); c.charges++;
                        c.freshAtStart = tComp.alive === tComp.peak && tComp.morale > 60;
                    }
                    if (b.kind === 'guard_grenadier' || w.rng.next() < 0.35) w.say(`${b.name}上刺刀，全营冲锋！`, f, b.x, b.y, b.kind === 'guard_grenadier' ? 2 : 1);
                } else if (cond && readyToCharge && d > 400 && d <= 1250 && (b.firingSince >= 0 || b.order === 'advance')) {
                    b.closing = true;
                    if (b.order === 'hold') { w.applyAiIntent(b, {order: 'advance'}); for (const c of comps) w.applyAiIntent(c, {order: 'advance'}); }
                } else {
                    b.closing = false;
                }
            }
            for (const c of own) {
                if (c.battalion >= 0 || c.status !== 'steady' || (!isLineTroop(c) && !isGuard(c)) || c.line === 6 || c.formation === 'skirmish') continue;
                if (w.tick < c.assaultReady || c.engaged || c.formation === 'square') continue;
                if (c.order !== 'advance' && c.order !== 'hold') continue;
                const t = c.target >= 0 ? w.companies[c.target] : undefined;
                if (!t || t.faction === f || t.alive <= 0 || t.status === 'gone' || t.status === 'rout' || t.line === 5 || isMounted(t)) continue;
                const d = dist(c, t);
                if (d > 400) continue;
                const cond = t.morale < 40 || t.status === 'shaken' || recentLossFraction(w, t) > 0.15 || t.ammo <= 0 || isFlankOrRear(c, t) || (c.firingSince >= 0 && w.tick - c.firingSince >= 900 && c.morale >= t.morale + 15);
                if (cond) {
                    w.applyAiIntent(c, {order: 'assault', forced: t.id}); c.charges++;
                    w.assaultOrders.push({tick: w.tick, battalion: -1, company: c.id, dist: d, sinceFirstFire: c.firingSince >= 0 ? w.tick - c.firingSince : 0});
                    c.freshAtStart = t.alive === t.peak && t.morale > 60;
                    if (isGuard(c) || w.rng.next() < .22) w.say(`${c.name}上刺刀，冲锋！`, f, c.x, c.y, isGuard(c) ? 2 : 1);
                }
            }
        }
        baselineEvaluateCavalryAI(w, f, own, seen, this.cannonadeEnd[f]);
        const staff = w.companies[g.company];
        if (staff && staff.status !== 'gone' && staff.status !== 'rout') {
            let x = 0, y = 0, n = 0;
            for (const c of own) if ((c.line === 0 || c.line === 1) && c.status !== 'rout') { x += c.x; y += c.y; n++; }
            if (n) { w.applyAiIntent(staff, {homeX: Math.min(WIDTH - 80, Math.max(80, x / n - face * 1080)), homeY: y / n}); }
        }
    }
}
