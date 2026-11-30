import {artillery as isArtillery, guard as isGuard, lineTroop as isLineTroop, mounted as isMounted} from './units/abilities';
import type { Company, Faction } from './arenaTypes';
import type { SimWorld } from './world';
import { WIDTH } from './maps';
import { CommandPlan } from './commandPlan';
import { activeCompanies } from './battalion';
import { evaluateCavalryAI } from './cavalry';
import { getCommanderPos, issueGeneralBattalionOrder, issueGeneralCompanyOrder } from './ai/commandChain';

const CANNONADE = { aggressive: 330, cunning: 560, steadfast: 650, cautious: 900 };
const ASSAULT = { aggressive: 58, cunning: 50, steadfast: 44, cautious: 36 };
const EAGER = { aggressive: 1, cunning: 1.1, steadfast: 1.7, cautious: 1.9 };

/** 两军各自的“总司令”：决定炮火准备多久、何时全线推进、骑兵何时出击、近卫军何时押上。 */
export class Director {
    readonly plan=new CommandPlan();
    cannonadeEnd: [number, number] = [0, 0];
    secondWave: [number, number] = [0, 0];
    advanced: [boolean, boolean] = [false, false];
    reset(w: SimWorld) {
        this.plan.reset();
        for (const f of [0, 1] as const) {
            const trait = w.generals[f].trait;
            this.cannonadeEnd[f] = w.posture[f] === 'attack' ? w.deployEnd+CANNONADE[trait] + w.rng.int(0, 240) : 0;
            this.secondWave[f] = 0;
            this.advanced[f]=false;
        }
    }
    update(w: SimWorld) {
        for (const f of [0, 1] as const) if (w.controller[f] === 'ai' && !w.broken[f] && w.legacySide!==f && w.baselineSide!==f){
            // 将军阵亡空窗期内不得下达任何 L1 命令（已在路上的传令兵照常送达）
            const cmd = getCommanderPos(w, f);
            if (!cmd || !cmd.active) continue;
            if((w.tick-w.deployEnd-1)%300===0)this.plan.review(w,f);
            this.army(w,f);
        }
    }
    private army(w: SimWorld, f: Faction) {
        const g = w.generals[f], attack = w.posture[f] === 'attack';
        const own = w.companies.filter(c => c.faction === f && c.alive>0 && c.status !== 'gone' && !w.logistics.isCommitted(c) && !w.lostSectors[f][c.sector]);
        const seen=w.sight.visibleToArmy(w,f);
        const plan=w.plans[f];
        const free=(c:Company)=>!this.plan.assigned(c,w.tick) && !plan.reserve.includes(c.id);
        const leader = g.alive ? g.title + g.name : '代理指挥官';
        // ---- 全线推进（严格经指挥链：口头/传令兵/待下达队列，严禁直接生效） ----
        const issueBattalionOrder = (b: typeof w.battalions[number], order: 'advance' | 'hold' | 'assault', target = -1) => {
            issueGeneralBattalionOrder(w, b, order, { target });
        };
        if (attack && !this.advanced[f] && w.tick >= this.cannonadeEnd[f]) {
            this.advanced[f] = true; this.secondWave[f] = w.tick + 1800;
            let x = 0, y = 0, n = 0;
            for (const b of w.battalions) if (b.faction === f && b.line === 0 && !w.lostSectors[f][b.sector]) {
                issueBattalionOrder(b, 'advance'); x += b.x; y += b.y; n++;
            }
            for (const c of own) if (c.battalion < 0 && c.line === 0 && free(c)) { issueGeneralCompanyOrder(w, c, 'advance'); x += c.x; y += c.y; n++; }
            w.say(`${leader}下令：全线推进！`, f, n ? x / n : WIDTH / 2, n ? y / n : 1600, 2);
        }
        if (this.secondWave[f] && w.tick >= this.secondWave[f]) {
            this.secondWave[f] = 0;
            for (const b of w.battalions) if (b.faction === f && b.line === 1 && (b.order === 'hold' || b.order === 'reserve') && !w.lostSectors[f][b.sector]) {
                issueBattalionOrder(b, 'advance');
            }
            for (const c of own) if (c.battalion < 0 && c.line === 1 && (c.order === 'hold' || c.order === 'reserve') && free(c)) issueGeneralCompanyOrder(w, c, 'advance');
        }
        // 梯次投入：二线营在中盘投入，近卫营与翼侧未交火营在深盘投入总攻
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
        // 攻方：重整好或待命的营再次投入进攻。
        if (attack && this.advanced[f] && !this.secondWave[f] && w.tick % 150 === 1) {
            for (const b of w.battalions) if (b.faction === f && (b.line <= 2 || b.line === 7) && (b.order === 'hold' || b.order === 'reserve') && !w.lostSectors[f][b.sector]) {
                const comps = activeCompanies(w, b);
                if (comps.length && comps.reduce((s, c) => s + c.morale, 0) / comps.length > 50) issueBattalionOrder(b, 'advance');
            }
            for (const c of own) if (c.battalion < 0 && free(c) && (c.line <= 1 || c.line === 7) && c.order === 'hold' && c.status === 'steady' && c.morale > 50 && !isMounted(c)) issueGeneralCompanyOrder(w, c, 'advance');
        }
        // 守方：敌军疲态尽显或久战后转入全线反击。
        if (!attack && w.tick > 3600 && w.tick % 90 === 1) {
            const visiblyWorn=seen.length>0 && seen.every(c=>c.status==='rout' || c.morale<38);
            if (visiblyWorn || w.tick > 16500) {
                w.posture[f] = 'attack'; this.advanced[f] = true;
                for (const b of w.battalions) if (b.faction === f && !w.lostSectors[f][b.sector] && activeCompanies(w, b).length) issueBattalionOrder(b, 'advance');
                for (const c of own) if (c.battalion < 0 && free(c) && c.line !== 6 && c.line !== 5 && c.line !== 4 && !isMounted(c) && c.status !== 'rout') issueGeneralCompanyOrder(w, c, 'advance');
                w.say(f ? `${leader}挥舞帽子：全线前进！` : `${leader}下令：全线反击！`, f, w.frontline().x, w.frontline().y, 3);
            }
        }
        // ---- 骑兵战术任务评估（任务书 14 D 节：6 种任务择优执行） ----
        evaluateCavalryAI(w, f, own, seen);
    }
}
