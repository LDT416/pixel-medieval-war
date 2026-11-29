/**
 * R6-01 / R6-02 统一可解释 AI 决策日志结构与写入函数。
 * 兼容 L1（总司令）、L2（营/骑/炮战术官）、L3（连/个体反射）。
 */
import type {Faction} from '../arenaTypes';

export type AiLogLevel = 'L1' | 'L2' | 'L3';
export type AiLogReasonType = 'condition' | 'patience' | 'emergency' | 'reflex';
export type AiLogUnitKind = 'army' | 'battalion' | 'company' | 'soldier';

export interface AiScoreOption {
    action: string;
    score: number;
}

export interface AiLogEntry {
    tick: number;
    faction: Faction;
    level: AiLogLevel;
    unitKind: AiLogUnitKind;
    unitId: number;
    action: string;
    score: number;
    top3: AiScoreOption[];
    reasonType: AiLogReasonType;
    reason: string;
    data: Record<string, number | string | boolean | null>;
}

export interface AiLogSink {
    aiLog?: AiLogEntry[];
}

export function ensureAiLog(sink: AiLogSink): AiLogEntry[] {
    if (!sink.aiLog) sink.aiLog = [];
    return sink.aiLog;
}

export function recordAiLog(sink: AiLogSink, entry: AiLogEntry): AiLogEntry {
    const log = ensureAiLog(sink);
    const normalized: AiLogEntry = {
        ...entry,
        score: Number.isFinite(entry.score) ? Math.round(entry.score * 100) / 100 : 0,
        top3: entry.top3.slice(0, 3).map(o => ({
            action: o.action,
            score: Number.isFinite(o.score) ? Math.round(o.score * 100) / 100 : 0,
        })),
        data: {...entry.data},
    };
    log.push(normalized);
    return normalized;
}
