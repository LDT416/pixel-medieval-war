import {artillery as isArtillery, guard as isGuard, lineTroop as isLineTroop, mounted as isMounted} from './units/abilities';
import type { Company, Faction } from './arenaTypes';
import type { SimWorld } from './world';
import { inRect, inWoods, layout, WIDTH } from './maps';
import { MUSKET, dist } from './combat';

const CANNONADE = { aggressive: 330, cunning: 560, steadfast: 650, cautious: 900 };
const ASSAULT = { aggressive: 58, cunning: 50, steadfast: 44, cautious: 36 };
const EAGER = { aggressive: 1, cunning: 1.1, steadfast: 1.7, cautious: 1.9 };

// 保留 4bfee38 的决策，仅适配逐方调用、大地图共用的统帅安全距离。
/** 两军各自的“总司令”：决定炮火准备多久、何时全线推进、骑兵何时出击、近卫军何时押上。 */
export class LegacyDirector {
    cannonadeEnd: [number, number] = [0, 0];
    secondWave: [number, number] = [0, 0];
    guardAt: [number, number] = [0, 0];
    advanced: [boolean, boolean] = [false, false];
    committed: [boolean, boolean] = [false, false];
    reset(w: SimWorld) {
        for (const f of [0, 1] as const) {
            const trait = w.generals[f].trait;
            this.cannonadeEnd[f] = w.posture[f] === 'attack' ? CANNONADE[trait] + w.rng.int(0, 240) : 0;
            this.secondWave[f] = 0;
            this.guardAt[f] = 3400 + w.rng.int(0, 2200) - (trait === 'aggressive' ? 800 : trait === 'cautious' ? -500 : 0);
            this.advanced[f] = this.committed[f] = false;
        }
    }
    update(w: SimWorld) {
        for (const f of [0, 1] as const) if (!w.broken[f]) this.army(w, f);
    }
    army(w: SimWorld, f: Faction) {
        if (w.controller[f] !== 'ai') return;
        const g = w.generals[f], trait = g.trait, attack = w.posture[f] === 'attack', face = f ? -1 : 1;
        const own = w.companies.filter(c => c.faction === f && c.status !== 'gone');
        const leader = g.alive ? g.title + g.name : '代理指挥官';
        // ---- 全线推进 ----
        if (attack && !this.advanced[f] && w.tick >= this.cannonadeEnd[f]) {
            this.advanced[f] = true; this.secondWave[f] = w.tick + 330;
            let x = 0, y = 0, n = 0;
            for (const c of own) if (c.line === 0) { w.applyAiIntent(c, {order: 'advance'}); x += c.x; y += c.y; n++; }
            w.say(`${leader}下令：全线推进！`, f, n ? x / n : WIDTH / 2, n ? y / n : 1600, 2);
        }
        if (this.secondWave[f] && w.tick >= this.secondWave[f]) {
            this.secondWave[f] = 0;
            for (const c of own) if (c.line === 1 && c.order === 'hold') w.applyAiIntent(c, {order: 'advance'});
        }
        // 攻方：重整好的连队再次投入进攻。
        if (attack && this.advanced[f] && !this.secondWave[f] && w.tick % 150 === 1)
            for (const c of own) if ((c.line <= 1 || c.line === 7) && c.order === 'hold' && c.status === 'steady' && c.morale > 50 && !isMounted(c)) w.applyAiIntent(c, {order: 'advance'});
        // 守方：敌军疲态尽显时转入全线反击。
        if (!attack && w.tick > 3600 && w.tick % 90 === 1) {
            const e = (1 - f) as Faction;
            if (w.armyMorale(e) < 38 || w.effective(f) > w.effective(e) * 1.35 || w.tick > 7800) {
                w.posture[f] = 'attack'; this.advanced[f] = true;
                for (const c of own) if (c.line !== 6 && c.line !== 5 && c.line !== 4 && !isMounted(c) && c.status !== 'rout') w.applyAiIntent(c, {order: 'advance'});
                w.say(f ? `${leader}挥舞帽子：全线前进！` : `${leader}下令：全线反击！`, f, w.frontline().x, w.frontline().y, 3);
            }
        }
        // ---- 刺刀冲锋 ----
        for (const c of own) {
            if (c.status !== 'steady' || (!isLineTroop(c) && !isGuard(c)) || c.line === 6) continue;
            if (c.order !== 'advance' && c.order !== 'hold') continue;
            const t = w.companies[c.target];
            if (!t || t.status === 'gone' || isMounted(t) || t.status === 'rout') continue;
            let limit = ASSAULT[trait] - (attack ? 0 : 10) + (isGuard(c) && this.committed[f] ? 22 : 0);
            if (inRect(layout.farm, t.x, t.y, 20)) limit -= 14;
            const d = dist(c, t);
            if (d < MUSKET + 40 && (t.morale < limit || t.alive < c.alive * .45)) {
                w.applyAiIntent(c, {order: 'assault', forced: t.id});
                if (isGuard(c) || w.rng.next() < .22) w.say(`${c.name}上刺刀，冲锋！`, f, c.x, c.y, isGuard(c) ? 2 : 1);
            }
        }
        // ---- 骑兵寻找战机 ----
        if (w.tick > (attack ? this.cannonadeEnd[f] + 150 : 800)) {
            for (const c of own) {
                if (!isMounted(c) || c.line === 5 || c.status !== 'steady' || c.order !== 'hold' || c.morale < 52) continue;
                if (w.rng.next() > .4) continue;
                let best: Company | undefined, bs = 0;
                for (const o of w.companies) {
                    if (o.faction === f || o.status === 'gone' || o.alive < 4 || o.line === 5) continue;
                    const d = dist(c, o);
                    if (d > 1600 || inWoods(o.x, o.y, 30) || inRect(layout.farm, o.x, o.y, 40)) continue;
                    if (o.formation === 'square' && o.formUntil <= w.tick) continue;
                    let s = o.status === 'rout' ? 2.4 : o.status === 'shaken' ? 2 : o.formUntil > w.tick ? 2.4 : 0;
                    if (isArtillery(o) && !w.companies.some(p => p.faction === o.faction && !isArtillery(p) && p.line !== 5 && p.status !== 'rout' && p.status !== 'gone' && dist(p, o) < 260)) s = Math.max(s, trait === 'cunning' ? 2.6 : 2);
                    if (isLineTroop(o) && o.formation === 'line' && w.tick - o.reloadAt > -40 && w.tick < o.reloadAt) s = Math.max(s, 1.15);
                    if (isMounted(o) && o.order === 'charge' && d < 700) s = Math.max(s, 1.8);
                    s *= 1 - d / 2200;
                    if (s > bs) { bs = s; best = o; }
                }
                if (best && bs >= EAGER[trait] * (1 - Math.min(.35, w.tick / 30000))) {
                    c.charges++;w.applyAiIntent(c, {order: 'charge', forced: best.id});
                    w.say(`${c.name}拔出马刀，向${best.name}发起冲锋！`, f, c.x, c.y, 2);
                }
            }
        }
        // ---- 近卫军 ----
        if (!this.committed[f]) {
            const theirs = w.armyMorale((1 - f) as Faction), ratio = w.effective(f) / Math.max(1, w.effective((1 - f) as Faction));
            if (w.tick > this.guardAt[f] || (theirs < 46 && w.tick > 1500) || (ratio < .72 && w.tick > 1700)) {
                this.committed[f] = true;
                let x = 0, y = 0, n = 0;
                for (const c of own) if (c.line === 2 && c.status !== 'rout') { w.applyAiIntent(c, {order: 'advance'}); c.base += 6; c.morale += 6; x += c.x; y += c.y; n++; }
                if (n) w.say(f ? '“近卫军，起立！”英军最后的预备队从麦田里站了起来' : `${leader}押上了最后的赌注：老近卫军出击！`, f, x / n, y / n, 3);
            }
        }
        // ---- 参谋部跟随主力 ----
        const staff = w.companies[g.company];
        if (staff && staff.status !== 'gone' && staff.status !== 'rout') {
            let x = 0, y = 0, n = 0;
            for (const c of own) if ((c.line === 0 || c.line === 1) && c.status !== 'rout') { x += c.x; y += c.y; n++; }
            if (n) { w.applyAiIntent(staff, {homeX: Math.min(WIDTH - 80, Math.max(80, x / n - face * 1080)), homeY: y / n}); }
        }
    }
}
