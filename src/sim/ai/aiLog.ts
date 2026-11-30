/**
 * R6-01 / R6-02 统一可解释 AI 决策日志助手。
 * 直接复用 src/sim/arenaTypes.ts 中的 AiLogEntry 与 SimWorld.aiLog，不重复定义冲突类型。
 */
import type {AiLogEntry} from '../arenaTypes';

export type {AiLogEntry};
export type AiLogLevel = AiLogEntry['level'];
export type AiLogReasonType = AiLogEntry['reasonType'];
export type AiScoreOption = {action: string; score: number};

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
