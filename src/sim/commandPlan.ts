/**
 * R6-01 薄壳 CommandPlan：保留对外兼容接口（assigned / wantsSquare），
 * 实际战略决策已完全迁入 src/sim/ai/theater.ts + blackboard.ts，零定时闹钟。
 */
import type {Company, Faction} from './arenaTypes';
import type {SimWorld} from './world';

export class CommandPlan {
    private squareUntil = new Map<number, number>();

    reset() {
        this.squareUntil.clear();
    }

    assigned(_c: Company, _tick: number): boolean {
        return false;
    }

    wantsSquare(c: Company, tick: number): boolean {
        return (this.squareUntil.get(c.id) ?? -1) > tick;
    }

    markSquare(companyId: number, untilTick: number) {
        this.squareUntil.set(companyId, untilTick);
    }

    review(_w: SimWorld, _f: Faction) {
        // 由 Director -> TheaterCommander 统一驱动，此处保留空壳兼容。
    }
}
