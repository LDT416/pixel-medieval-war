import type { Company, Faction } from '../arenaTypes';
import type { SimWorld } from '../world';
import { WIDTH, HEIGHT, ridge, sectorOf } from '../maps';
import { artillery as isArtillery, mounted as isMounted } from '../units/abilities';
import { COMMAND_RADIUS } from './reflexConfig';
import { battalionLeaderCompany, logAiEvent } from './commandChain';
import { gunRange } from '../combat';

/**
 * 将军（参谋部）在后方机动选点（任务书 R6-02 第 3.3 节）：
 * 每 150 帧选一次目标位置，综合打分：
 * 1. 覆盖：3200px 内己方部队价值（待下达队列部队权重 x3，主攻方向与预备队权重 x1.5）
 * 2. 危险（扣分）：800px 内敌步兵、1500px 内敌骑兵、敌炮射界内
 * 3. 视野：高地 ridge() 加分
 * 4. 纪律：必须位于己方一线后方 >= 600px（退却时除外）
 */
export function updateGeneralAI(w: SimWorld, f: Faction) {
    if (w.controller[f] !== 'ai' || w.winner !== null) return;
    const g = w.generals[f];
    if (!g || !g.alive) return;
    const staff = w.companies[g.company];
    if (!staff || staff.alive <= 0 || staff.status === 'gone' || staff.status === 'rout') return;

    const queued = w.commandChain.queued.filter(q => q.faction === f);
    const needUrgentEval = queued.length > 0 && (w.tick % 30 === 0);
    if (!needUrgentEval && (w.tick - w.deployEnd) % COMMAND_RADIUS.generalReevalInterval !== 0 && w.tick > w.deployEnd + COMMAND_RADIUS.generalInitGraceTicks) {
        return;
    }

    const face = f ? -1 : 1;
    const retreating = w.broken[f];
    const plan = w.plans[f];
    const own = w.companies.filter(c => c.faction === f && c.line !== 5 && c.alive > 0 && c.status !== 'gone' && c.status !== 'rout');
    if (!own.length) return;

    const frontUnits = own.filter(c => c.line === 0 || c.line === 1);
    const refUnits = frontUnits.length ? frontUnits : own;
    // 己方一线最前与平均纵深
    let avgFrontX = 0;
    let leadFrontX = face > 0 ? -Infinity : Infinity;
    for (const c of refUnits) {
        avgFrontX += c.x;
        if ((c.x - leadFrontX) * face > 0) leadFrontX = c.x;
    }
    avgFrontX /= refUnits.length;

    // 确定待下达队列目标点（权重 x3）
    const queuedTargets: Array<{ x: number; y: number; weight: number }> = [];
    for (const q of queued) {
        if (q.unitKind === 'battalion') {
            const b = w.battalions[q.unitId];
            const leader = b ? battalionLeaderCompany(w, b) : null;
            if (leader) queuedTargets.push({ x: leader.x, y: leader.y, weight: 3 });
        } else {
            const c = w.companies[q.unitId];
            if (c && c.alive > 0 && c.status !== 'gone') queuedTargets.push({ x: c.x, y: c.y, weight: 3 });
        }
    }

    // 预收集可见敌军与敌炮用于危险评分
    const enemies = w.sight.visibleToArmy(w, f).filter(e => e.alive > 0 && e.status !== 'gone' && e.status !== 'rout' && e.line !== 5);
    const enemyInf = enemies.filter(e => !isMounted(e) && !isArtillery(e));
    const enemyCav = enemies.filter(e => isMounted(e));
    const enemyArt = enemies.filter(e => isArtillery(e));
    const gRange = gunRange(w);

    // 生成候选点：三个战区后方纵深 + 待下达目标后方 1800px + 当前站位 + 附近高地
    const safeBackX = (refX: number) =>
        Math.max(180, Math.min(WIDTH - 180, refX - face * (COMMAND_RADIUS.generalBehindFrontMin + 450)));

    const candidates: Array<{ x: number; y: number; label: string }> = [
        { x: staff.x, y: staff.y, label: '当前指挥位' },
    ];
    for (const sec of [0, 1, 2] as const) {
        const secUnits = own.filter(c => c.sector === sec);
        const secY = secUnits.length
            ? secUnits.reduce((s, c) => s + c.y, 0) / secUnits.length
            : (sec + 0.5) * HEIGHT / 3;
        const secFrontX = secUnits.length
            ? secUnits.reduce((s, c) => s + c.x, 0) / secUnits.length
            : avgFrontX;
        candidates.push({ x: safeBackX(secFrontX), y: Math.max(240, Math.min(HEIGHT - 240, secY)), label: ['左翼后方', '中央后方', '右翼后方'][sec] });
        candidates.push({
            x: Math.max(180, Math.min(WIDTH - 180, secFrontX - face * 1450)),
            y: Math.max(240, Math.min(HEIGHT - 240, secY)),
            label: ['左翼纵深', '中央纵深', '右翼纵深'][sec],
        });
    }
    for (const qt of queuedTargets) {
        const qx = Math.max(180, Math.min(WIDTH - 180, qt.x - face * 1000));
        const qy = Math.max(240, Math.min(HEIGHT - 240, qt.y));
        candidates.push({ x: qx, y: qy, label: '待下达部队附近' });
        // 如果队列点在另一翼且仍较远，加一个刚好进入 2600px 传令半径的近点，让将军直接朝它靠拢
        const dx = qt.x - staff.x, dy = qt.y - staff.y, d = Math.hypot(dx, dy);
        if (d > COMMAND_RADIUS.courierMax - 400) {
            const need = d - (COMMAND_RADIUS.courierMax - 600);
            const mx = Math.max(180, Math.min(WIDTH - 180, staff.x + (dx / d) * need));
            const my = Math.max(240, Math.min(HEIGHT - 240, staff.y + (dy / d) * need));
            candidates.push({ x: mx, y: my, label: '前出至传令半径内' });
        }
    }
    // 候选山脊观察点（位于我方后方）
    for (const r of w.layout.ridges) {
        const rx = Math.max(180, Math.min(WIDTH - 180, r.x - face * 120));
        if (retreating || (avgFrontX - rx) * face >= COMMAND_RADIUS.generalBehindFrontMin * 0.75) {
            candidates.push({ x: rx, y: Math.max(240, Math.min(HEIGHT - 240, r.y)), label: '后方高地' });
        }
    }

    const scoreCandidate = (pt: { x: number; y: number }): number => {
        let score = 0;

        // 1. 纪律：必须位于己方一线后方 >= 600px（退却时除外）
        if (!retreating) {
            // 按同侧附近一线计算最近一线深度，避免孤立后方连干扰
            const nearLine = refUnits.filter(c => Math.abs(c.y - pt.y) < 2800);
            const lineRef = nearLine.length ? nearLine : refUnits;
            const localFrontX = lineRef.reduce((s, c) => s + c.x, 0) / lineRef.length;
            const behind = (localFrontX - pt.x) * face;
            if (behind < COMMAND_RADIUS.generalBehindFrontMin) {
                score -= 220 + (COMMAND_RADIUS.generalBehindFrontMin - behind) * 0.35;
            }
        }

        // 2. 覆盖：3200px 内己方部队价值
        for (const c of own) {
            const d = Math.hypot(c.x - pt.x, c.y - pt.y);
            let wgt = Math.max(0.5, c.alive / 30);
            if (c.sector === plan.mainEffort || c.line === 1 || c.line === 2 || plan.reserve.includes(c.id)) {
                wgt *= 1.5;
            }
            if (d <= COMMAND_RADIUS.courierMax) {
                score += wgt * (12 + 4 * (1 - d / COMMAND_RADIUS.courierMax));
            } else {
                score -= wgt * 2;
            }
        }

        // 待下达命令部队权重 x3（强烈驱使将军骑马过去下令）
        for (const qt of queuedTargets) {
            const d = Math.hypot(qt.x - pt.x, qt.y - pt.y);
            if (d <= COMMAND_RADIUS.courierMax - 250) {
                score += 180 * qt.weight;
            } else {
                score -= (d - (COMMAND_RADIUS.courierMax - 250)) * 0.08 * qt.weight;
            }
        }

        // 3. 危险（扣分）
        for (const e of enemyInf) {
            const d = Math.hypot(e.x - pt.x, e.y - pt.y);
            if (d < COMMAND_RADIUS.generalDangerInfDist) {
                score -= 280 * (1 - d / COMMAND_RADIUS.generalDangerInfDist) + 80;
            }
        }
        for (const e of enemyCav) {
            const d = Math.hypot(e.x - pt.x, e.y - pt.y);
            if (d < COMMAND_RADIUS.generalDangerCavDist) {
                score -= 340 * (1 - d / COMMAND_RADIUS.generalDangerCavDist) + 100;
            }
        }
        for (const e of enemyArt) {
            const d = Math.hypot(e.x - pt.x, e.y - pt.y);
            if (d < gRange * 0.92) {
                // 检查是否在火炮朝向 ±15° 射界内
                const ang = Math.atan2(pt.y - e.y, pt.x - e.x);
                const gunAng = Math.atan2(e.hy, e.hx);
                let diff = ang - gunAng;
                while (diff > Math.PI) diff -= 2 * Math.PI;
                while (diff < -Math.PI) diff += 2 * Math.PI;
                if (Math.abs(diff) < 0.28) score -= 90;
                else score -= 20;
            }
        }

        // 4. 视野：高地加分
        score += ridge(pt.x, pt.y) * 45;

        // 5. 轻微粘性：无紧急队列且无危险时，避免微距频繁折返
        const moveD = Math.hypot(pt.x - staff.x, pt.y - staff.y);
        if (queuedTargets.length === 0) {
            score -= moveD * 0.008;
            // 鼓励将军在战斗推进中巡视有活力的战区（特别是主攻翼与濒危翼）
            const sec = sectorOf(pt.y, w.layout);
            const phaseSec = ((Math.floor((w.tick - w.deployEnd) / 900) + plan.mainEffort) % 3) as 0 | 1 | 2;
            if (sec === phaseSec) score += 28;
        }

        return score;
    };

    const scored = candidates.map(c => ({ ...c, score: scoreCandidate(c) })).sort((a, b) => b.score - a.score);
    const best = scored[0];
    if (!best) return;

    const curHomeDist = Math.hypot(best.x - staff.homeX, best.y - staff.homeY);
    if (curHomeDist > 60 || queuedTargets.length > 0) {
        w.applyAiIntent(staff, { homeX: best.x, homeY: best.y }, 'staff');
        if (queuedTargets.length > 0 || Math.hypot(best.x - staff.x, best.y - staff.y) > 400) {
            logAiEvent(w, {
                tick: w.tick,
                faction: f,
                level: 'L1',
                unitKind: 'general',
                unitId: f,
                action: 'general_reposition',
                score: +best.score.toFixed(1),
                top3: scored.slice(0, 3).map(s => ({ action: s.label, score: +s.score.toFixed(1) })),
                reasonType: queuedTargets.length > 0 ? 'emergency' : 'condition',
                reason: queuedTargets.length > 0 ? `前往${best.label}下达 ${queuedTargets.length} 条待发命令` : `移往${best.label}统筹指挥`,
                data: { x: Math.round(best.x), y: Math.round(best.y), sector: sectorOf(best.y, w.layout), queued: queuedTargets.length },
            });
        }
    }
}
