/**
 * 士兵视觉动作状态机与流畅选帧器。
 *
 * 职责：
 * 1. 将 sim 中的 u.pose / 连队状态映射为渲染用 Motion，并在图集缺动作时自动经 POSE_FALLBACK 安全回退；
 * 2. 自动补全关键衔接过渡，杜绝硬切跳帧：
 *    - march / run / charge -> stand：停步收脚过渡（4 tick）
 *    - stand / march -> aim：自动先播 present（举枪 4 帧），再平滑转入 aim
 *    - aim -> 开火瞬间：强制播放 fire（4 帧闪光后坐，同一批齐射火光帧严格对齐 3 tick 窗口）
 *    - load / aim -> stand：自动播 lower（收枪回扛 3 帧），再平稳归位
 *    - run -> charge -> thrust：保持步态相位连续不跳脚
 * 3. 个体微差异：行走/待机起始相位按 u.id 错开 0~2 帧，相邻阵亡士兵错开 3 种死亡姿态；
 * 4. 预留 air / knocked / down / getup 与军官 command 渲染接口。
 */

import type { Company, Soldier } from '../../sim/arenaTypes';
import { deathVariantFor, hdTransition, POSE_META, resolveMotion, type Motion } from '../../sim/poses';
import { PACE } from '../../sim/scale';
import type { HDClips } from './soldierSheets';

export interface MotionAtlasView {
    readonly counts: Readonly<Record<string, number>>;
}

/** 步兵开火后坐回弹窗口（tick），保证齐射闪焰与端枪后坐清晰后再平滑转入通条装弹。 */
const FIRE_RECOIL_TICKS = 10;

export interface MotionTrack {
    lastRaw: Motion;
    enteredAt: number;
    /** 上一个自然动作（用于检测 march->stand / stand->aim / load->stand 等衔接）。 */
    prevStable: Motion;
    /** 正在播的自动衔接动作（present / lower / stop）。 */
    bridge: Motion | 'stop' | null;
    bridgeStart: number;
    bridgeDur: number;
    /** 停步收脚时冻结的起始帧。 */
    stopStartFrame: number;
    /** 动作起始相位微偏移（0~2 帧，防同营动作完全机械同步）。 */
    jitter: number;
    /** 防抖候选动作（过滤装弹期间 1-2 tick 微移闪过 march 的抽搐）。 */
    pendingRaw: Motion;
    pendingSince: number;
}

export interface ResolvedMotion {
    motion: Motion;
    frame: number;
    transitionFrames?: number[];
    /** 供渲染层读取的额外垂直高度（被撞飞 air 高度，单位：身高倍率）。 */
    air: number;
    /** 供渲染层读取的空中倾角（弧度）。 */
    tilt: number;
}

const tracks = new WeakMap<Soldier, MotionTrack>();

function getTrack(u: Soldier, tick: number, initial: Motion): MotionTrack {
    let tr = tracks.get(u);
    if (!tr) {
        const hash = Math.imul(u.id ^ 0x45d9f3b, 0x119de1f3) >>> 0;
        tr = {
            lastRaw: initial,
            enteredAt: tick,
            prevStable: initial,
            bridge: null,
            bridgeStart: -999,
            bridgeDur: 0,
            stopStartFrame: 0,
            jitter: hash % 3,
            pendingRaw: initial,
            pendingSince: tick,
        };
        tracks.set(u, tr);
    }
    return tr;
}

/** 计算当前 tick 下士兵语义上应当处于的原始动作（尚未经过图集回退）。 */
export function desiredMotion(u: Soldier, c: Company, tick: number): Motion {
    // 滞空抛物线最高优先级（同时覆盖存活被撞飞士兵与刚被炮弹炸飞的滞空阵亡士兵）
    if ((u.air ?? 0) > 0.02 || (u.airVz ?? 0) > 0.01) return 'knocked';
    if (u.hp <= 0) return deathVariantFor(u.id);
    if (u.downUntil !== undefined && u.downUntil > tick) {
        return u.downUntil - tick <= 12 ? 'getup' : 'down';
    }
    if (c.status === 'rout') return 'flee';

    // 军官在营/连发出齐射或冲锋口令的短窗口内自动挥刀号令
    if (u.officer && !u.general && u.kind !== 'field_cannon' && u.commandUntil !== undefined && u.commandUntil > tick) {
        return 'command';
    }

    // 步兵受击短暂踉跄（不打断近战开火或倒地）
    if (
        u.recoilUntil !== undefined &&
        u.recoilUntil > tick &&
        u.kind !== 'field_cannon' &&
        u.kind !== 'cuirassier' &&
        u.pose !== 'fire' &&
        u.pose !== 'kneelFire' &&
        u.pose !== 'thrust'
    ) {
        return 'recoil';
    }

    const isFootShooter =
        u.kind !== 'field_cannon' &&
        u.kind !== 'cuirassier' &&
        u.kind !== 'bannerman';

    // 步兵开火瞬间优先进入 10 tick 的 fire / kneelFire（确保齐射火光与后坐回弹清晰可见）
    const sinceFire = tick - u.firedAt;
    if (sinceFire >= 0 && sinceFire < FIRE_RECOIL_TICKS && isFootShooter) {
        if (u.pose === 'kneel' || u.pose === 'kneelAim' || u.pose === 'kneelFire' || u.pose === 'kneelLoad' || u.kneelUntil > tick) {
            return 'kneelFire';
        }
        return 'fire';
    }

    // 步兵在漫长装弹期内给予稳定优先级，保持返回 'load' / 'kneelLoad'：
    // 不仅防立正发呆站桩，也屏蔽队列整队微调时极短暂微速位移引发的 march 硬切闪烁
    if (isFootShooter && u.ammo > 0 && u.loadedAt > tick) {
        if (u.pose === 'stand' || u.pose === 'kneel' || u.pose === 'load' || u.pose === 'kneelLoad') {
            return u.kneelUntil > tick ? 'kneelLoad' : 'load';
        }
        if (u.pose === 'march' && Math.hypot(u.vx, u.vy) < 16 && Math.hypot(c.vx, c.vy) < 10) {
            return u.kneelUntil > tick ? 'kneelLoad' : 'load';
        }
    }

    return u.pose;
}

/**
 * 综合状态机、自然衔接过渡与图集回退，返回最终 (motion, frame, air, tilt)。
 * 对所有 29+3 种动作保证零报错、零越界。
 */
export function motionFor(
    u: Soldier,
    c: Company,
    tick: number,
    atlas: MotionAtlasView,
    clips?: HDClips,
): ResolvedMotion {
    let raw = desiredMotion(u, c, tick);
    const tr = getTrack(u, tick, raw);

    // 装弹防鬼畜抖动：装弹期若仅因 1~2 tick 微移闪过 march，不立刻硬切打断通条装弹
    if (raw !== tr.pendingRaw) {
        tr.pendingRaw = raw;
        tr.pendingSince = tick;
    }
    const reloadingLocked =
        (tr.lastRaw === 'load' || tr.lastRaw === 'kneelLoad') &&
        u.ammo > 0 &&
        u.loadedAt > tick;
    if (reloadingLocked && raw === 'march' && tick - tr.pendingSince < 3) {
        raw = u.kneelUntil > tick ? 'kneelLoad' : 'load';
    }

    // 检测动作切换并触发自然过渡衔接
    if (raw !== tr.lastRaw) {
        const prev = tr.lastRaw;
        const loadPostureShift =
            (prev === 'kneelLoad' && raw === 'load') || (prev === 'load' && raw === 'kneelLoad');
        tr.prevStable = prev;
        tr.lastRaw = raw;
        if (!loadPostureShift) {
            tr.enteredAt = tick;
        }

        const isFoot = u.kind === 'line_infantry' || u.kind === 'guard_grenadier';
        if (
            u.hp <= 0 ||
            raw === 'flee' ||
            raw === 'fire' ||
            raw === 'kneelFire' ||
            raw === 'thrust' ||
            raw === 'parry' ||
            raw === 'recoil' ||
            raw === 'knocked' ||
            raw === 'down' ||
            raw === 'getup'
        ) {
            // 高优先级战斗/撞飞/倒地/起身/死亡动作立即响应，不延迟
            tr.bridge = null;
        } else if (loadPostureShift || ((prev === 'fire' || prev === 'kneelFire') && (raw === 'load' || raw === 'kneelLoad'))) {
            // 开火后坐 -> 放枪倒药装弹，或装弹中途起身/跪姿切换：无缝续播不插硬桥
            tr.bridge = null;
        } else if (isFoot && raw === 'kneelAim' && !prev.startsWith('kneel') && clips) {
            tr.bridge = 'kneel';
            tr.bridgeStart = tick;
            tr.bridgeDur = 8;
        } else if (isFoot && (raw === 'aim' || raw === 'kneelAim') && (prev === 'load' || prev === 'kneelLoad')) {
            // 装弹完毕引火 -> 举枪瞄准：自动插播流畅举枪过渡 present（6 tick）
            tr.bridge = 'present';
            tr.bridgeStart = tick;
            tr.bridgeDur = 6;
        } else if (isFoot && raw === 'aim' && (prev === 'stand' || prev === 'march' || prev === 'retreat' || prev === 'run')) {
            // 扛枪/站立 -> 瞄准：自动插播举枪起势 present（8 tick）
            tr.bridge = 'present';
            tr.bridgeStart = tick;
            tr.bridgeDur = 8;
        } else if (
            isFoot &&
            raw === 'stand' &&
            (prev === 'load' || prev === 'kneelLoad' || prev === 'aim' || prev === 'kneelAim' || prev === 'fire' || prev === 'kneelFire' || prev === 'kneel')
        ) {
            // 装填/跪姿/瞄准 -> 站立：自动插播收枪回扛 lower（6 tick）
            tr.bridge = 'lower';
            tr.bridgeStart = tick;
            tr.bridgeDur = 6;
        } else if (isFoot && raw === 'stand' && (prev === 'march' || prev === 'run' || prev === 'charge' || prev === 'retreat')) {
            // 行进 -> 站立：停步收脚过渡（4 tick，把迈出的脚自然收归立正）
            const marchCount = Math.max(1, atlas.counts.march ?? POSE_META.march.frames);
            tr.bridge = 'stop';
            tr.bridgeStart = tick;
            tr.bridgeDur = 4;
            tr.stopStartFrame = Math.floor((u.stride * marchCount) / PACE.strideLength) % marchCount;
        } else {
            tr.bridge = null;
        }
    }

    // 决定最终激活的语义动作
    let wanted: Motion = raw;
    let stopT = -1;
    if (tr.bridge !== null) {
        const age = tick - tr.bridgeStart;
        if (age >= 0 && age < tr.bridgeDur) {
            if (tr.bridge === 'stop') {
                wanted = 'march';
                stopT = age / tr.bridgeDur;
            } else {
                wanted = tr.bridge;
            }
        } else {
            tr.bridge = null;
        }
    }

    // 图集回退解析
    const motion = resolveMotion(wanted, atlas.counts);
    const count = Math.max(1, atlas.counts[motion] ?? 1);

    // 帧号计算
    let fr = 0;
    if (stopT >= 0 && motion === 'march') {
        // 停步收脚：从当前迈步帧顺滑插值回最接近的立正帧（0 或 count/2）
        const half = Math.floor(count / 2);
        const start = tr.stopStartFrame % count;
        const target = Math.abs(start - half) < Math.min(start, count - start) ? half : 0;
        const delta = target - start;
        fr = ((Math.round(start + delta * stopT) % count) + count) % count;
    } else if (motion === 'die' || motion === 'dieForward' || motion === 'dieKneel') {
        fr = Math.min(count - 1, Math.max(0, Math.floor((tick - u.diedAt) / 2)));
    } else if (motion === 'fire' || motion === 'kneelFire') {
        // 齐射同步关键：直接用 tick - u.firedAt，不加个体 jitter，保证火光帧(frame 1)落在 firedAt+2..4 窗口并完整演绎 10-tick 后坐回弹
        const age = Math.max(0, tick - u.firedAt);
        fr = count === 4
            ? (age < 2 ? 0 : age < 5 ? 1 : age < 8 ? 2 : 3)
            : Math.min(count - 1, Math.floor((age * count) / FIRE_RECOIL_TICKS));
    } else if (motion === 'present') {
        const dur = tr.bridge === 'present' ? Math.max(1, tr.bridgeDur) : 8;
        const age = Math.max(0, tick - (tr.bridge === 'present' ? tr.bridgeStart : tr.enteredAt));
        fr = Math.min(count - 1, Math.floor((age * count) / dur));
    } else if (motion === 'lower') {
        const age = Math.max(0, tick - (tr.bridge === 'lower' ? tr.bridgeStart : tr.enteredAt));
        fr = Math.min(count - 1, Math.floor((age * count) / 6));
    } else if (motion === 'kneel') {
        const age = Math.max(0, tick - tr.enteredAt);
        fr = Math.min(count - 1, Math.floor(age / 2));
    } else if (motion === 'knocked') {
        const age = Math.max(0, tick - tr.enteredAt);
        fr = Math.floor(age / 2) % count;
    } else if (motion === 'down') {
        const age = Math.max(0, tick - tr.enteredAt);
        fr = Math.floor(age / 8) % count;
    } else if (motion === 'getup') {
        const rem = u.downUntil !== undefined ? Math.max(0, u.downUntil - tick) : 0;
        const prog =
            u.downUntil !== undefined
                ? Math.max(0, Math.min(1, (12 - rem) / 12))
                : Math.min(1, Math.max(0, tick - tr.enteredAt) / 12);
        fr = Math.min(count - 1, Math.floor(prog * count));
    } else if (motion === 'recoil' || motion === 'parry' || motion === 'command' || motion === 'rear') {
        const age = Math.max(0, tick - tr.enteredAt);
        const stepDiv = motion === 'recoil' ? 2 : motion === 'command' ? 3 : 2;
        fr = Math.min(count - 1, Math.floor(age / stepDiv));
    } else if (motion === 'march' || motion === 'run' || motion === 'charge' || motion === 'flee' || motion === 'retreat' || motion === 'gallop' || motion === 'crewPush') {
        // 骑兵步幅远大于步兵：小跑 2.2x、冲锋 3.0x，杜绝马腿高频抽搐
        const strideLen =
            u.kind === 'cuirassier'
                ? motion === 'gallop' || motion === 'charge' || motion === 'run' || motion === 'flee'
                    ? PACE.strideLength * 3.0
                    : PACE.strideLength * 2.2
                : PACE.strideLength;
        const strideFrames = (u.stride * count) / strideLen;
        fr = (Math.max(0, Math.floor(strideFrames)) + tr.jitter) % count;
    } else if (motion === 'load' || motion === 'kneelLoad') {
        // 通枪管完整装弹周期：紧接 10-tick 开火后坐 -> 放枪倒药(0..1) -> 循环通条捣实火药(2..count-2) -> 引火举枪预备(count-1)
        const loadedAt = Number.isFinite(u.loadedAt) ? u.loadedAt : tick + 40;
        const age = Math.max(0, tick - (u.firedAt + FIRE_RECOIL_TICKS));
        const total = Math.max(40, loadedAt - (u.firedAt + FIRE_RECOIL_TICKS));
        const rem = Math.max(0, loadedAt - tick);
        if (count >= 8) {
            if (age < 12) fr = Math.min(1, Math.floor(age / 6));
            else if (rem <= 12) fr = count - 1;
            else fr = 2 + (Math.floor((age - 12) / 6) % (count - 3));
        } else {
            fr = Math.min(count - 1, Math.floor((age * count) / total));
        }
    } else if (motion === 'thrust' || motion === 'slash') {
        fr = Math.max(0, Math.floor((tick - tr.enteredAt + tr.jitter) / 3)) % count;
    } else if (motion === 'crewFire') {
        fr = Math.min(count - 1, Math.max(0, Math.floor((tick - u.firedAt) / 2)));
    } else {
        // stand / aim / kneelAim / down / crewLoad / crewLay
        fr = Math.max(0, Math.floor((tick + tr.jitter * 4) / 6)) % count;
    }

    const air = Math.max(0, u.air ?? 0);
    const ku = u as Soldier & { knockSpin?: number; knockStartedAt?: number };
    const isAirborne = air > 0.02 || (u.airVz ?? 0) > 0.01;
    const tilt = isAirborne
        ? Math.max(0, tick - (ku.knockStartedAt ?? tr.enteredAt)) *
          (ku.knockSpin ?? ((u.knockVx ?? 0) >= 0 ? 0.34 : -0.34))
        : 0;

    const name = hdTransition(tr.prevStable, raw);
    const clip = name && clips?.[name];
    const age = tick - tr.enteredAt;
    const ticks = name === 'run_to_present' ? 8 : name === 'run_to_stand' ? 4 : 6;
    if (clip && age >= 0 && age < ticks && clip.count > 0) {
        return { motion: raw, frame: Math.min(clip.count - 1, Math.floor(age * clip.count / ticks)),
            transitionFrames: clip.frames, air, tilt };
    }
    return { motion, frame: fr, air, tilt };
}
