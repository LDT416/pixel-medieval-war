/**
 * R6-01 薄壳总司令 Director：串联三层拿破仑式 AI 架构（感知 → L1 总司令 → L2 步/骑/炮战术官）。
 *
 * 硬约束：
 * - A1 无闹钟：零 w.tick > / >= / < 数字 或 deployEnd + 数字 触发。
 * - C5 冲锋决策唯一：独立连与营级冲锋全部经 src/sim/ai/assault.ts。
 * - E1/E3 信息诚实：不直接读取敌方 morale / ammo 等不可观测字段。
 * - R6-02 传令链：L1 命令全部经 commandChain.ts，将军阵亡空窗期不发 L1 命令。
 */
import {guard as isGuard, lineTroop as isLineTroop} from './units/abilities';
import type {Faction} from './arenaTypes';
import type {SimWorld} from './world';
import {sectorOf} from './maps';
import {CommandPlan} from './commandPlan';
import {ArmyPerception} from './ai/perception';
import {TheaterCommander} from './ai/theater';
import {BattalionTactician} from './ai/battalionAI';
import {CavalryCoordinator} from './ai/cavalryAI';
import {ArtilleryTactician} from './ai/artilleryAI';
import {evaluateCompanyAssault, executeCompanyAssault} from './ai/assault';

export class Director {
    readonly plan = new CommandPlan();
    readonly perception = new ArmyPerception();
    readonly theater = new TheaterCommander();
    readonly battalionAI = new BattalionTactician();
    readonly cavalryAI = new CavalryCoordinator();
    readonly artilleryAI = new ArtilleryTactician();

    /** 与 strategy.ts 炮兵前移兼容：由真实阶段切换写入，不再使用固定时间闹钟。 */
    cannonadeEnd: [number, number] = [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER];
    advanced: [boolean, boolean] = [false, false];

    reset(w: SimWorld) {
        this.plan.reset();
        this.perception.reset();
        this.theater.reset();
        this.battalionAI.reset();
        this.cavalryAI.reset();
        this.artilleryAI.reset();
        for (const f of [0, 1] as const) {
            this.cannonadeEnd[f] = w.posture[f] === 'attack' ? Number.MAX_SAFE_INTEGER : 0;
            this.advanced[f] = false;
            w.theaterIntent[f] = null;
        }
    }

    isBattalionEnveloping(battalionId: number): boolean {
        return this.battalionAI.isEnveloping(battalionId);
    }

    evaluateCavalry(w: SimWorld, f: Faction) {
        const intent = this.theater.getIntent(f);
        if (!intent) return;
        const snap = this.perception.get(f);
        this.cavalryAI.evaluate(w, f, intent, snap);
    }

    update(w: SimWorld) {
        for (const f of [0, 1] as const) {
            if (w.controller[f] !== 'ai' || w.broken[f] || w.legacySide === f || w.baselineSide === f) continue;

            // 1. 感知更新（E1 信息诚实唯一入口）
            const snap = this.perception.update(w, f);

            // 2. L1 总司令评估（写黑板 TheaterIntent，将军级命令经 R6-02 commandChain 传令兵下发）
            const intent = this.theater.evaluate(w, f, snap);
            w.theaterIntent[f] = intent;

            // 同步炮兵前移所需的阶段标志（非闹钟，完全跟随真实阶段）
            const enteredMain = intent.phase === 'main_assault' || intent.phase === 'decisive' ||
                intent.phase === 'exploit_pursuit' || intent.phase === 'counterattack';
            if (enteredMain && !this.advanced[f]) {
                this.advanced[f] = true;
                this.cannonadeEnd[f] = w.tick;
            }

            // 3. L2 步兵营战术官（含冲锋 assault.ts、包抄 envelop、后撤重整 withdraw()、反斜面 use_cover）
            this.battalionAI.updateFaction(w, f, intent, snap);

            // 4. L2 独立步兵连冲锋评估（统一走 assault.ts）
            if (!w.noAssault[f]) {
                for (const c of w.companies) {
                    if (c.faction !== f || c.battalion >= 0 || c.alive <= 0 || c.status !== 'steady') continue;
                    if (!isLineTroop(c) && !isGuard(c)) continue;
                    const isPin = intent.role === 'attack' && sectorOf(c.y, w.layout) === intent.feint && intent.phase === 'main_assault';
                    const ev = evaluateCompanyAssault(w, c, snap, isPin);
                    if (ev.decision === 'charge') executeCompanyAssault(w, c, ev);
                }
            }

            // 5. L2 骑兵统一分配（含 D1 写 bombard_square、D2 限 2 队 & 25% 预备队、D3 追击）
            this.cavalryAI.evaluate(w, f, intent, snap);

            // 6. L2 炮兵战术官（含 D1 200 帧内轰方阵、B2 集火决定点、cover_battery）
            this.artilleryAI.evaluate(w, f, intent, snap);
        }
    }
}
