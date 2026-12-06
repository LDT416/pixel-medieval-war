import type { AmmoMode, Company, Faction, Soldier } from './arenaTypes';
import type { SimWorld } from './world';
import { WIDTH, HEIGHT, isImpassable } from './maps';
import { artillery as isArtillery } from './units/abilities';
import { commandIntent } from './commands';
import { angleDiffRad, emit, shake } from './combat';

/**
 * 独立火炮物理实体 + 独立 4 人炮组个体仿真模块（100% 确定性，仅使用 w.rng）。
 *
 * 核心设计：
 * 1. 火炮本体（gun: Soldier, kind === 'field_cannon'）与炮兵个体（ArtilleryCrewman）彻底解耦：
 *    - 每门炮独立拥有车架结构耐久（gun.hp）、物理后坐位移（recoilDist）、左右独立车轮滚转角、高低机俯仰角与弹药状态。
 *    - 每门炮配备 4 名独立炮兵实体（通膛手 rammer / 搬弹装填手 loader / 点火手 igniter / 炮长 officer），
 *      每人拥有独立血量（hp/maxHp）、独立世界坐标 (x,y)、独立朝向、独立受击与死亡倒地尸体、独立近战自卫与溃逃！
 * 2. 真实物理推炮与撬尾转向：
 *    - 开火后炮架真实向后滑动 recoilDist，不会自动滑回；必须由存活炮手亲自走到车轮与炮尾推炮（push_gun）才能推回炮位！
 *    - 炮组全灭时火炮保持原样遗留在原地（若在后坐中则永远停在后坐位），可被同连毁炮幸存炮手重新接管，或被敌军缴获/钉死。
 *    - 撬炮尾转向（traverse / limber）不再冻结后瞬移，而是在炮手撬尾推轮过程中平滑旋转 gun.aim，左右车轮反向滚动。
 *    - 炮组减员直接按存活推炮人数衰减机动与推炮速度；0 人时火炮无法移动。
 * 3. 完整 8 阶段拿破仑 1815 装弹与射击操典状态机：
 *    recoil → run_up(推炮复位) → sponge(湿海绵清膛 + 搬弹手往返弹药车取药包与炮弹) →
 *    load_ball(将发射药包与炮弹依次塞入炮膛!) → ram_home(翻转通条两下猛力夯实) →
 *    prime(通针刺破药包与装火门引药) → lay(炮长俯身瞄准摇高低机) → fire_ready(举火绳点火击发)。
 *    减员时幸存炮手自动按替补规则亲自往返各工位完成全部流程。
 */

export type CrewRole = 'rammer' | 'loader' | 'igniter' | 'officer';

export type CrewAction =
    | 'idle'
    | 'march'
    | 'push_gun'
    | 'lever_trail'
    | 'sponge_bore'
    | 'carry_ammo'
    | 'load_muzzle'
    | 'ram_home'
    | 'prime_vent'
    | 'aim_lay'
    | 'aim_ignite'
    | 'observe_order'
    | 'melee_defend'
    | 'flee_run'
    | 'die_back'
    | 'die_kneel';

export type AmmoCarryKind = 'none' | 'cartridge_ball' | 'cartridge_canister' | 'cartridge_shell';

export type DrillPhase =
    | 'ready'
    | 'recoil'
    | 'run_up'
    | 'sponge'
    | 'load_ball'
    | 'ram_home'
    | 'prime'
    | 'lay'
    | 'fire_ready'
    | 'traverse'
    | 'manhandle'
    | 'limbered'
    | 'abandoned'
    | 'wrecked';

export interface ArtilleryCrewman {
    id: number;
    faction: Faction;
    company: number;
    gunId: number;
    role: CrewRole;
    slotIndex: number;
    hp: number;
    maxHp: number;
    x: number;
    y: number;
    px: number;
    py: number;
    vx: number;
    vy: number;
    aim: number;
    stride: number;
    action: CrewAction;
    actionPhase: number;
    carrying: AmmoCarryKind;
    /** 0..1 during load_muzzle: 0..0.44 powder cartridge enters bore, 0.44..0.90 iron ball/shell enters bore. */
    loadProgress: number;
    /** 0..1 sponge/rammer plunge depth into the 3D barrel bore. */
    ramExtend: number;
    /** 0 = wet wool sponge toward muzzle, 1 = turned oak rammer head toward muzzle. */
    ramFlipped: number;
    /** Whether this crewman currently holds the sponge/rammer staff in 3D. */
    holdsRammer: boolean;
    /** Whether this crewman currently holds the glowing 3D linstock. */
    holdsLinstock: boolean;
    /** Whether this crewman currently grips the 3D trail handspike. */
    holdsHandspike: boolean;
    alive: boolean;
    diedAt: number;
    deathVariant: 0 | 1;
    hitAt: number;
    routed: boolean;
    escaped: boolean;
    meleeFoe: number;
    meleeCooldown: number;
    air: number;
    airVz: number;
    knockVx: number;
    knockVy: number;
}

export interface ArtilleryPieceState {
    gunId: number;
    company: number;
    faction: Faction;
    phase: DrillPhase;
    phaseProgress: number;
    /** Current physical backward recoil displacement in sim pixels (1 world meter = 20 sim px). */
    recoilDist: number;
    recoilVel: number;
    /** Accumulated wheel rotation in radians (independent left/right for true trail traverse!). */
    leftWheelRoll: number;
    rightWheelRoll: number;
    /** Subtle barrel elevation adjustment (radians) while gunner turns the brass elevation screw. */
    elevationOffset: number;
    /** Tick of breech vent ignition spark right before / at firing. */
    ventSparkTick: number;
    /** Current ordnance type being fetched/loaded into the bore. */
    loadedAmmo: AmmoCarryKind;
    /** Smooth traverse state (replaces instant aim teleport!). */
    reaimStartAim: number;
    reaimStartTick: number;
    reaimTotalTicks: number;
    /** Number of surviving crewmen physically pushing wheels/trail right now. */
    activePushers: number;
    /** Whether gun is currently loaded and ready to fire. */
    loaded: boolean;
    /** Whether gun was captured/spiked by enemy. */
    spiked: boolean;
    /** Nominal crew complement for this piece (4 by default; respects test overrides). */
    initialCrewCount: number;
    /** Last known synced crew count to detect external test overrides (e.g. gun.crew = 6). */
    lastSyncedCrew: number;
    /** Last carriage position used to integrate true forward/backward wheel rolling. */
    lastX: number;
    lastY: number;
    /** Current visual drill progress 0..1 across sponge -> load_ball -> ram_home -> prime -> lay -> fire_ready. */
    drillProgress: number;
}

export const DEFAULT_CREW_PER_GUN = 4;
export const CREWMAN_MAX_HP = 95;
export const CREWMAN_RADIUS = 5.2;
export const CREWMAN_HEIGHT = 1.0;

/** 1 world meter = 20 sim px (renderer SCALE = 0.05). */
export const SIM_PER_METER = 20;
export const RECOIL_MAX_PX = 21.0; // 1.05 m dramatic, weighty 12-pounder cannon recoil!
const WHEEL_RADIUS_PX = 19.5;      // 0.725 * 1.35 * 20
const HALF_TRACK_PX = 17.5;        // 0.62 * 1.35 * 20
const CAISSON_BACK_PX = 84;        // ~4.2m behind datum right at the rear caisson chest
const CREW_WALK_SPEED = 50;        // sim px/sec (brisk hustle around the gun)
const CREW_RUN_SPEED = 86;         // sim px/sec (double-time hustle between caisson, wheels & muzzle)

const ROLE_ORDER: readonly CrewRole[] = ['rammer', 'loader', 'igniter', 'officer'];

/** Standing ready stations (gun-local sim px: +fwd toward muzzle, +right to gun's right). */
const READY_STATIONS: readonly { fwd: number; right: number }[] = [
    { fwd: 30, right: 21 },   // 0: rammer (right of muzzle)
    { fwd: -46, right: -21 }, // 1: loader (left flank toward caisson)
    { fwd: -20, right: -22 }, // 2: igniter (left of breech/vent)
    { fwd: -52, right: 24 },  // 3: officer (rear right observing)
];

/** Pushing stations (right behind left/right wheels & trail handspike!). */
const PUSH_STATIONS: readonly { fwd: number; right: number; handspike: boolean }[] = [
    { fwd: -9, right: 22, handspike: false },   // right wheel rim
    { fwd: -9, right: -22, handspike: false },  // left wheel rim
    { fwd: -50, right: -11, handspike: true },  // left trail / handspike
    { fwd: -50, right: 12, handspike: true },   // right trail / handspike
];

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : v > hi ? hi : v;
}

function moveCrewToward(
    m: ArtilleryCrewman,
    tx: number,
    ty: number,
    speedPxPerSec: number,
    layout: SimWorld['layout'],
): { dist: number; moved: boolean } {
    const dx = tx - m.x;
    const dy = ty - m.y;
    const d = Math.hypot(dx, dy);
    if (d <= 0.6) {
        m.vx = 0;
        m.vy = 0;
        return { dist: d, moved: false };
    }
    const step = Math.min(d, speedPxPerSec / 30);
    const nx = clamp(m.x + (dx / d) * step, 8, WIDTH - 8);
    const ny = clamp(m.y + (dy / d) * step, 8, HEIGHT - 8);
    if (!isImpassable(nx, ny, layout)) {
        m.vx = (nx - m.x) * 30;
        m.vy = (ny - m.y) * 30;
        m.x = nx;
        m.y = ny;
        m.stride += step;
    } else {
        m.vx = 0;
        m.vy = 0;
    }
    return { dist: Math.hypot(tx - m.x, ty - m.y), moved: step > 0.15 };
}

function turnToward(cur: number, want: number, rate: number): number {
    const diff = angleDiffRad(cur, want);
    if (Math.abs(diff) <= rate) return want;
    return cur + Math.sign(diff) * rate;
}

export function ammoKindForGun(c: Company, targetDist = 800): AmmoCarryKind {
    const mode: AmmoMode = commandIntent(c)?.ammoMode ?? c.ammoMode ?? 'auto';
    if (mode === 'scatter' || (mode === 'auto' && targetDist < 260)) return 'cartridge_canister';
    if (mode === 'shell' || (mode === 'auto' && c.variant === 'howitzer')) return 'cartridge_shell';
    return 'cartridge_ball';
}

export class ArtillerySystem {
    pieces = new Map<number, ArtilleryPieceState>();
    crew: ArtilleryCrewman[] = [];
    crewByGun = new Map<number, ArtilleryCrewman[]>();
    private nextCrewId = 100000;

    reset() {
        this.pieces.clear();
        this.crew.length = 0;
        this.crewByGun.clear();
        this.nextCrewId = 100000;
    }

    /** Register a newly spawned cannon and create its 4 independent ArtilleryCrewman entities. */
    registerGun(w: SimWorld, gun: Soldier, c: Company, crewCount = DEFAULT_CREW_PER_GUN): ArtilleryPieceState {
        const existing = this.pieces.get(gun.id);
        if (existing) return existing;
        const count = Math.max(1, crewCount);
        const piece: ArtilleryPieceState = {
            gunId: gun.id,
            company: c.id,
            faction: gun.faction,
            phase: c.limbered ? 'limbered' : 'ready',
            phaseProgress: 0,
            recoilDist: 0,
            recoilVel: 0,
            leftWheelRoll: 0,
            rightWheelRoll: 0,
            elevationOffset: 0,
            ventSparkTick: -999,
            loadedAmmo: ammoKindForGun(c),
            reaimStartAim: gun.aim,
            reaimStartTick: -999,
            reaimTotalTicks: 0,
            activePushers: 0,
            loaded: true,
            spiked: false,
            initialCrewCount: count,
            lastSyncedCrew: count,
            lastX: gun.x,
            lastY: gun.y,
            drillProgress: 1,
        };
        this.pieces.set(gun.id, piece);
        const list: ArtilleryCrewman[] = [];
        this.crewByGun.set(gun.id, list);

        const dx = Math.cos(gun.aim);
        const dy = Math.sin(gun.aim);
        const rx = -dy;
        const ry = dx;
        for (let i = 0; i < count; i++) {
            const role = ROLE_ORDER[i % ROLE_ORDER.length];
            const st = READY_STATIONS[i % READY_STATIONS.length];
            const extraBack = i >= 4 ? -16 * (i - 3) : 0;
            const cx = clamp(gun.x + dx * (st.fwd + extraBack) + rx * st.right, 8, WIDTH - 8);
            const cy = clamp(gun.y + dy * (st.fwd + extraBack) + ry * st.right, 8, HEIGHT - 8);
            const man: ArtilleryCrewman = {
                id: this.nextCrewId++,
                faction: gun.faction,
                company: c.id,
                gunId: gun.id,
                role,
                slotIndex: i,
                hp: CREWMAN_MAX_HP,
                maxHp: CREWMAN_MAX_HP,
                x: cx,
                y: cy,
                px: cx,
                py: cy,
                vx: 0,
                vy: 0,
                aim: gun.aim,
                stride: (i * 3.7) % 12,
                action: 'idle',
                actionPhase: 0,
                carrying: 'none',
                loadProgress: 0,
                ramExtend: 0,
                ramFlipped: 0,
                holdsRammer: role === 'rammer',
                holdsLinstock: role === 'igniter',
                holdsHandspike: false,
                alive: true,
                diedAt: -999,
                deathVariant: ((gun.id + i) & 1) as 0 | 1,
                hitAt: -999,
                routed: false,
                escaped: false,
                meleeFoe: -1,
                meleeCooldown: 0,
                air: 0,
                airVz: 0,
                knockVx: 0,
                knockVy: 0,
            };
            this.crew.push(man);
            list.push(man);
        }
        gun.crew = count;
        piece.lastSyncedCrew = count;
        return piece;
    }

    /** Snap a gun's crewmen cleanly around it after deployment or formUp teleport. */
    snapCrewToGun(gun: Soldier, c: Company) {
        const piece = this.pieces.get(gun.id);
        const list = this.crewByGun.get(gun.id);
        if (!piece || !list) return;
        piece.lastX = gun.x;
        piece.lastY = gun.y;
        const dx = Math.cos(gun.aim);
        const dy = Math.sin(gun.aim);
        const rx = -dy;
        const ry = dx;
        for (let i = 0; i < list.length; i++) {
            const m = list[i];
            if (!m.alive) continue;
            const st = c.limbered ? PUSH_STATIONS[i % PUSH_STATIONS.length] : READY_STATIONS[i % READY_STATIONS.length];
            const extraBack = i >= 4 ? -16 * (i - 3) : 0;
            m.x = m.px = clamp(gun.x + dx * (st.fwd + extraBack) + rx * st.right, 8, WIDTH - 8);
            m.y = m.py = clamp(gun.y + dy * (st.fwd + extraBack) + ry * st.right, 8, HEIGHT - 8);
            m.vx = m.vy = 0;
            m.aim = gun.aim;
        }
    }

    getPiece(gunId: number): ArtilleryPieceState | undefined {
        return this.pieces.get(gunId);
    }

    getCrew(gunId: number): readonly ArtilleryCrewman[] {
        return this.crewByGun.get(gunId) ?? [];
    }

    /** Count active living non-routed crewmen serving a gun. */
    activeCrewCount(gunId: number): number {
        const list = this.crewByGun.get(gunId);
        if (!list) return 0;
        let n = 0;
        for (const m of list) if (m.alive && !m.routed && !m.escaped) n++;
        return n;
    }

    /** Movement speed multiplier based on real living crew pushing the gun (0 crew = CANNOT MOVE!). */
    moveSpeedFactor(gunId: number): number {
        const alive = this.activeCrewCount(gunId);
        if (alive <= 0) return 0;
        if (alive === 1) return 0.28;
        if (alive === 2) return 0.62;
        if (alive === 3) return 0.86;
        return 1.0;
    }

    /** Trigger physical recoil impulse & drill reset when a cannon fires. */
    onCannonFired(w: SimWorld, gun: Soldier, c: Company, ammoKind: AmmoCarryKind) {
        const piece = this.pieces.get(gun.id) ?? this.registerGun(w, gun, c, Math.max(1, gun.crew || DEFAULT_CREW_PER_GUN));
        piece.recoilVel = 4.25;
        piece.phase = 'recoil';
        piece.phaseProgress = 0;
        piece.drillProgress = 0;
        piece.loaded = false;
        piece.ventSparkTick = w.tick;
        piece.loadedAmmo = ammoKind;
        piece.elevationOffset = 0;
    }

    /** Start smooth crew-driven trail traverse / limber turn (replaces instant aim teleport!). */
    beginReaim(w: SimWorld, gun: Soldier, targetAim: number, kind: 'traverse' | 'limber', durationTicks: number) {
        const piece = this.pieces.get(gun.id);
        gun.reaimTargetAim = targetAim;
        gun.reaimKind = kind;
        gun.reaimUntil = w.tick + durationTicks;
        if (piece) {
            piece.reaimStartAim = gun.aim;
            piece.reaimStartTick = w.tick;
            piece.reaimTotalTicks = Math.max(1, durationTicks);
            piece.phase = 'traverse';
            piece.phaseProgress = 0;
        }
    }

    /**
     * Apply direct physical damage to ONE specific independent ArtilleryCrewman.
     * The cannon carriage (gun.hp) is NOT harmed by hits to a crewman!
     */
    damageCrewman(
        w: SimWorld,
        m: ArtilleryCrewman,
        amount: number,
        dx: number,
        dy: number,
        explosive: boolean,
        by: Company | null,
        fromMelee = false,
    ): boolean {
        if (!m.alive || m.hp <= 0) return false;
        const c = w.companies[m.company];
        if (!c) return false;
        if (!fromMelee && (!by || by.faction !== m.faction)) {
            c.underFire = Math.max(c.underFire, w.tick + 240);
        }
        if (explosive && (!by || by.faction !== m.faction)) {
            c.artilleryThreatAt = w.tick;
        }

        m.hp = Math.max(0, m.hp - amount);
        m.hitAt = w.tick;
        // Emit hit event at THIS crewman's exact world coordinates
        const gunUnit = w.units[m.gunId];
        if (gunUnit) {
            emit(w, 'hit', gunUnit, dx, dy, explosive, m.x, m.y);
        }
        if (m.hp > 0) {
            shake(c, 1.4);
            return false;
        }

        // Individual crewman dies right where he stands!
        m.alive = false;
        m.diedAt = w.tick;
        m.vx = 0;
        m.vy = 0;
        m.carrying = 'none';
        m.holdsRammer = false;
        m.holdsLinstock = false;
        m.holdsHandspike = false;
        m.action = m.deathVariant === 0 ? 'die_back' : 'die_kneel';
        m.actionPhase = 0;
        if (explosive || fromMelee) {
            const len = Math.hypot(dx, dy) || 1;
            const impulse = explosive ? 38 : 16;
            m.knockVx = (dx / len) * impulse;
            m.knockVy = (dy / len) * impulse;
            if (explosive) m.airVz = 0.22;
        }
        if (gunUnit) {
            emit(w, 'death', gunUnit, dx, dy, explosive, m.x, m.y);
        }
        if (by && by.faction !== m.faction) by.kills++;
        shake(c, 4.4);

        // Sync gun.crew count and check for silenced gun (cannon itself stays intact!)
        if (gunUnit && gunUnit.hp > 0) {
            const remaining = this.activeCrewCount(gunUnit.id);
            gunUnit.crew = remaining;
            const piece = this.pieces.get(gunUnit.id);
            if (piece) piece.lastSyncedCrew = remaining;
            if (remaining === 0) {
                w.artilleryStats.silencedGuns++;
                if (piece) piece.phase = 'abandoned';
                w.say(`${c.name}一门火炮的炮组全部阵亡，陷入哑火`, c.faction, gunUnit.x, gunUnit.y, 1);
            }
        }
        return true;
    }

    /**
     * Called when a physical cannon carriage is destroyed (gun.hp <= 0).
     * Surviving crewmen DO NOT vanish — they take blast shock and independently survive/re-assign!
     */
    onCannonWrecked(w: SimWorld, gun: Soldier, dx: number, dy: number, by: Company | null) {
        const piece = this.pieces.get(gun.id);
        if (piece) {
            piece.phase = 'wrecked';
            piece.recoilVel = 0;
        }
        const list = this.crewByGun.get(gun.id);
        if (!list) return;
        const c = w.companies[gun.company];
        for (const m of list) {
            if (!m.alive) continue;
            // Blast shock / flying splinters: hurts crewmen moderately without instakilling everyone
            const shock = w.rng.int(18, 42);
            const awayX = m.x - gun.x;
            const awayY = m.y - gun.y;
            const len = Math.hypot(awayX, awayY) || 1;
            m.knockVx = (awayX / len) * 28;
            m.knockVy = (awayY / len) * 28;
            m.airVz = 0.16;
            this.damageCrewman(w, m, shock, dx || awayX / len, dy || awayY / len, true, by);
        }
        // Surviving crewmen from this wrecked cannon try to reinforce an undermanned intact gun in the same battery!
        if (c) this.reassignStrandedCrew(c);
    }

    /** Surviving crewmen from wrecked guns walk over to re-man intact/abandoned guns in the same battery! */
    private reassignStrandedCrew(c: Company) {
        const intactGuns = c.members.filter(g => g.hp > 0 && !g.captured);
        if (!intactGuns.length) return;
        for (const g of c.members) {
            if (g.hp > 0) continue;
            const list = this.crewByGun.get(g.id);
            if (!list || !list.length) continue;
            for (let i = list.length - 1; i >= 0; i--) {
                const m = list[i];
                if (!m.alive || m.routed) continue;
                // Find intact gun with fewest active crewmen (< initialCrewCount)
                let bestGun: Soldier | null = null;
                let bestCount = 99;
                for (const cand of intactGuns) {
                    const cnt = this.activeCrewCount(cand.id);
                    const p = this.pieces.get(cand.id);
                    const cap = p?.initialCrewCount ?? DEFAULT_CREW_PER_GUN;
                    if (cnt < cap && cnt < bestCount) {
                        bestCount = cnt;
                        bestGun = cand;
                    }
                }
                if (!bestGun) break;
                list.splice(i, 1);
                m.gunId = bestGun.id;
                const destList = this.crewByGun.get(bestGun.id)!;
                destList.push(m);
                bestGun.crew = this.activeCrewCount(bestGun.id);
                const dp = this.pieces.get(bestGun.id);
                if (dp) {
                    dp.lastSyncedCrew = bestGun.crew;
                    if (dp.phase === 'abandoned' && bestGun.crew > 0) dp.phase = dp.recoilDist > 0.5 ? 'run_up' : 'ready';
                }
            }
        }
    }

    /** Ensure every cannon has a registered piece + crew, and respect external test overrides of gun.crew. */
    private ensureSynced(w: SimWorld) {
        for (const c of w.companies) {
            if (!isArtillery(c)) continue;
            for (const gun of c.members) {
                let piece = this.pieces.get(gun.id);
                if (!piece) {
                    piece = this.registerGun(w, gun, c, Math.max(1, gun.crew || DEFAULT_CREW_PER_GUN));
                    continue;
                }
                if (c.status === 'gone' || (gun.hp <= 0 && c.alive <= 0)) {
                    if (piece.phase !== 'wrecked') piece.phase = 'wrecked';
                    const deadList = this.crewByGun.get(gun.id);
                    if (deadList) {
                        for (let k = 0; k < deadList.length; k++) {
                            if (deadList[k].alive) { deadList[k].alive = false; deadList[k].escaped = true; }
                        }
                    }
                    continue;
                }
                if (gun.hp <= 0) {
                    if (piece.phase !== 'wrecked') piece.phase = 'wrecked';
                    continue;
                }
                // Detect if an automated test (e.g. S8) explicitly overrode gun.crew externally
                const active = this.activeCrewCount(gun.id);
                if (gun.crew !== piece.lastSyncedCrew && gun.crew > active) {
                    const extra = gun.crew - active;
                    const list = this.crewByGun.get(gun.id)!;
                    const dx = Math.cos(gun.aim), dy = Math.sin(gun.aim);
                    const rx = -dy, ry = dx;
                    for (let k = 0; k < extra; k++) {
                        const idx = list.length;
                        const st = READY_STATIONS[idx % READY_STATIONS.length];
                        const back = -12 * Math.floor(idx / 4);
                        const cx = clamp(gun.x + dx * (st.fwd + back) + rx * st.right, 8, WIDTH - 8);
                        const cy = clamp(gun.y + dy * (st.fwd + back) + ry * st.right, 8, HEIGHT - 8);
                        const man: ArtilleryCrewman = {
                            id: this.nextCrewId++,
                            faction: gun.faction,
                            company: c.id,
                            gunId: gun.id,
                            role: ROLE_ORDER[idx % ROLE_ORDER.length],
                            slotIndex: idx,
                            hp: CREWMAN_MAX_HP,
                            maxHp: CREWMAN_MAX_HP,
                            x: cx, y: cy, px: cx, py: cy, vx: 0, vy: 0,
                            aim: gun.aim, stride: 0, action: 'idle', actionPhase: 0,
                            carrying: 'none', loadProgress: 0, ramExtend: 0, ramFlipped: 0,
                            holdsRammer: false, holdsLinstock: false, holdsHandspike: false,
                            alive: true, diedAt: -999, deathVariant: ((gun.id + idx) & 1) as 0 | 1,
                            hitAt: -999, routed: false, escaped: false,
                            meleeFoe: -1, meleeCooldown: 0, air: 0, airVz: 0, knockVx: 0, knockVy: 0,
                        };
                        this.crew.push(man);
                        list.push(man);
                    }
                    piece.initialCrewCount = Math.max(piece.initialCrewCount, gun.crew);
                    piece.lastSyncedCrew = gun.crew;
                } else {
                    gun.crew = active;
                    piece.lastSyncedCrew = active;
                }
            }
        }
    }

    /** Find the closest living enemy crewman along a projectile ray (for Ballistics.traceRay). */
    traceCrewRay(
        x: number,
        y: number,
        dx: number,
        dy: number,
        range: number,
        height: (s: number) => number,
        skipFaction = -1,
    ): { crewman: ArtilleryCrewman; s: number } | null {
        let best: { crewman: ArtilleryCrewman; s: number } | null = null;
        for (let i = 0; i < this.crew.length; i++) {
            const m = this.crew[i];
            if (!m.alive || m.escaped) continue;
            if (skipFaction >= 0 && m.faction === skipFaction) continue;
            const ox = m.x - x;
            const oy = m.y - y;
            const s = ox * dx + oy * dy;
            if (s <= 2 || s > range || (best && s >= best.s)) continue;
            const perp = Math.abs(ox * dy - oy * dx);
            if (perp > CREWMAN_RADIUS) continue;
            const h = height(s);
            if (h <= 0 || h > CREWMAN_HEIGHT) continue;
            best = { crewman: m, s };
        }
        return best;
    }

    /** Check if a sweeping roundshot segment hits any independent crewmen. */
    gatherCrewOnSegment(
        x0: number,
        y0: number,
        ux: number,
        uy: number,
        len: number,
        h0: number,
        h1: number,
        hitIds: Set<number>,
    ): { crewman: ArtilleryCrewman; s: number }[] {
        const out: { crewman: ArtilleryCrewman; s: number }[] = [];
        for (let i = 0; i < this.crew.length; i++) {
            const m = this.crew[i];
            if (!m.alive || m.escaped || hitIds.has(m.id)) continue;
            const ox = m.x - x0;
            const oy = m.y - y0;
            const s = ox * ux + oy * uy;
            if (s < 0 || s > len) continue;
            if (Math.abs(ox * uy - oy * ux) > CREWMAN_RADIUS + 1.8) continue;
            const h = h0 + (h1 - h0) * (s / Math.max(0.01, len));
            if (h > CREWMAN_HEIGHT) continue;
            out.push({ crewman: m, s });
        }
        out.sort((a, b) => a.s - b.s);
        return out;
    }

    /** Per-tick simulation of all cannons and independent crewmen! */
    step(w: SimWorld) {
        this.ensureSynced(w);

        // 1. Update airborne/knockback physics for all crewmen (living or dying)
        for (let i = 0; i < this.crew.length; i++) {
            const m = this.crew[i];
            m.px = m.x;
            m.py = m.y;
            if (m.meleeCooldown > 0) m.meleeCooldown--;
            if (m.air > 0.005 || m.airVz > 0 || Math.abs(m.knockVx) > 0.4 || Math.abs(m.knockVy) > 0.4) {
                const nx = clamp(m.x + m.knockVx / 30, 8, WIDTH - 8);
                const ny = clamp(m.y + m.knockVy / 30, 8, HEIGHT - 8);
                if (!isImpassable(nx, ny, w.layout)) {
                    m.x = nx;
                    m.y = ny;
                }
                m.knockVx *= 0.86;
                m.knockVy *= 0.86;
                if (m.air > 0 || m.airVz > 0) {
                    const nextAir = m.air + m.airVz;
                    m.airVz -= 0.036;
                    if (nextAir <= 0) {
                        m.air = 0;
                        m.airVz = 0;
                    } else {
                        m.air = nextAir;
                    }
                }
            }
            if (!m.alive) {
                m.actionPhase = Math.min(1, (w.tick - m.diedAt) / 24);
            }
        }

        // 2. Step each cannon piece and orchestrate its surviving crewmen!
        for (const c of w.companies) {
            if (!isArtillery(c)) continue;
            if (w.tick % 30 === 0) this.reassignStrandedCrew(c);

            const routing = c.status === 'rout';
            for (const gun of c.members) {
                const piece = this.pieces.get(gun.id);
                const list = this.crewByGun.get(gun.id);
                if (!piece || !list) continue;

                // Track physical carriage displacement for true wheel rotation (auto-snap crew after deploy/formUp jump)
                const moveDx = gun.x - piece.lastX;
                const moveDy = gun.y - piece.lastY;
                piece.lastX = gun.x;
                piece.lastY = gun.y;
                if (Math.hypot(moveDx, moveDy) > 150) {
                    this.snapCrewToGun(gun, c);
                    continue;
                }

                const aliveCrew = list.filter(m => m.alive && !m.escaped);

                // If battery routed: crewmen abandon the intact cannon and FLEE!
                if (routing) {
                    for (const m of aliveCrew) {
                        m.routed = true;
                        m.carrying = 'none';
                        m.holdsRammer = false;
                        m.holdsLinstock = false;
                        m.holdsHandspike = false;
                        const fleeX = c.faction === 0 ? 40 : WIDTH - 40;
                        const fleeY = clamp(m.y + ((m.id % 5) - 2) * 35, 60, HEIGHT - 60);
                        moveCrewToward(m, fleeX, fleeY, CREW_RUN_SPEED, w.layout);
                        m.aim = Math.atan2(m.vy || 0, m.vx || (c.faction === 0 ? -1 : 1));
                        m.action = 'flee_run';
                        m.actionPhase = (m.stride * 0.08) % 1;
                        if ((c.faction === 0 && m.x <= 60) || (c.faction === 1 && m.x >= WIDTH - 60)) {
                            m.escaped = true;
                        }
                    }
                    gun.crew = 0;
                    piece.lastSyncedCrew = 0;
                    if (gun.hp > 0) piece.phase = 'abandoned';
                    continue;
                }

                // Clear rout flag if battery rallied
                for (const m of aliveCrew) m.routed = false;
                gun.crew = aliveCrew.length;
                piece.lastSyncedCrew = aliveCrew.length;

                // Wrecked cannon: any un-reassigned survivors fight nearby foes or hold cover
                if (gun.hp <= 0) {
                    piece.phase = 'wrecked';
                    for (const m of aliveCrew) {
                        m.carrying = 'none';
                        m.holdsRammer = false;
                        m.holdsLinstock = false;
                        m.holdsHandspike = false;
                        if (this.stepCrewMeleeDefense(w, m, c)) continue;
                        m.action = 'idle';
                        m.vx = m.vy = 0;
                    }
                    continue;
                }

                // Abandoned / captured / unmanned gun: carriage stays physically frozen right where it is!
                if (aliveCrew.length === 0 || gun.captured) {
                    piece.phase = 'abandoned';
                    piece.activePushers = 0;
                    if (gun.captured) piece.spiked = true;
                    // Recoil velocity still decays by ground friction even if everyone died right after firing!
                    if (piece.recoilVel > 0.02) {
                        const prev = piece.recoilDist;
                        piece.recoilDist = Math.min(RECOIL_MAX_PX, piece.recoilDist + piece.recoilVel);
                        const delta = piece.recoilDist - prev;
                        piece.leftWheelRoll -= delta / WHEEL_RADIUS_PX;
                        piece.rightWheelRoll -= delta / WHEEL_RADIUS_PX;
                        piece.recoilVel *= 0.80;
                    } else {
                        piece.recoilVel = 0;
                    }
                    continue;
                }

                // Check if any crewman must defend against close-quarters enemy cavalry/infantry!
                const freeCrew: ArtilleryCrewman[] = [];
                for (const m of aliveCrew) {
                    if (this.stepCrewMeleeDefense(w, m, c)) {
                        m.carrying = 'none';
                        m.holdsRammer = false;
                        m.holdsLinstock = false;
                        m.holdsHandspike = false;
                    } else {
                        freeCrew.push(m);
                    }
                }
                if (freeCrew.length === 0) continue;

                // Integrate recoil velocity (Stage 1: violent backward kick on fire!)
                if (piece.recoilVel > 0.03) {
                    const prev = piece.recoilDist;
                    piece.recoilDist = Math.min(RECOIL_MAX_PX, piece.recoilDist + piece.recoilVel);
                    const delta = piece.recoilDist - prev;
                    piece.leftWheelRoll -= delta / WHEEL_RADIUS_PX;
                    piece.rightWheelRoll -= delta / WHEEL_RADIUS_PX;
                    piece.recoilVel *= 0.80;
                } else {
                    piece.recoilVel = 0;
                }

                const dx = Math.cos(gun.aim);
                const dy = Math.sin(gun.aim);
                const rx = -dy;
                const ry = dx;

                // Integrate forward/backward wheel rolling from carriage movement
                const moveAlong = moveDx * dx + moveDy * dy;
                const moveDist = Math.hypot(moveDx, moveDy);
                if (moveDist > 0.01) {
                    const signedMove = c.limbered ? moveDist : moveAlong;
                    piece.leftWheelRoll += signedMove / WHEEL_RADIUS_PX;
                    piece.rightWheelRoll += signedMove / WHEEL_RADIUS_PX;
                }

                // ─── CASE A: LIMBERED / MANHANDLING MOVEMENT (REAL WHEEL & TRAIL PUSHING!) ───
                const isMovingCarriage = c.limbered || moveDist > 0.08 || gun.moving;
                if (isMovingCarriage) {
                    piece.phase = c.limbered ? 'limbered' : 'manhandle';
                    piece.phaseProgress = (w.tick % 36) / 36;
                    const moveAng = moveDist > 0.05
                        ? Math.atan2(moveDy, moveDx)
                        : (Math.hypot(c.hx, c.hy) > 0.01 ? Math.atan2(c.hy, c.hx) : gun.aim);
                    const mdx = Math.cos(moveAng);
                    const mdy = Math.sin(moveAng);
                    const mrx = -mdy;
                    const mry = mdx;
                    // Smoothly align carriage along travel direction when limbered
                    if (c.limbered && moveDist > 0.05) {
                        gun.aim = turnToward(gun.aim, moveAng, 0.12);
                    }
                    let pushers = 0;
                    for (let idx = 0; idx < freeCrew.length; idx++) {
                        const m = freeCrew[idx];
                        const st = PUSH_STATIONS[idx % PUSH_STATIONS.length];
                        const extraBack = idx >= 4 ? -16 * (idx - 3) : 0;
                        const tx = gun.x + mdx * (st.fwd + extraBack) + mrx * st.right;
                        const ty = gun.y + mdy * (st.fwd + extraBack) + mry * st.right;
                        const res = moveCrewToward(m, tx, ty, CREW_RUN_SPEED, w.layout);
                        m.aim = turnToward(m.aim, moveAng, 0.25);
                        m.carrying = 'none';
                        m.holdsRammer = false;
                        m.holdsLinstock = false;
                        m.holdsHandspike = st.handspike && moveDist > 0.02;
                        if (moveDist > 0.02 || res.moved) {
                            m.action = 'push_gun';
                            m.stride += moveDist * 0.9;
                            m.actionPhase = (m.stride * 0.06) % 1;
                            if (res.dist < 24) pushers++;
                        } else {
                            m.action = 'idle';
                            m.actionPhase = ((w.tick + m.id) % 48) / 48;
                        }
                    }
                    piece.activePushers = pushers;
                    continue;
                }

                // ─── CASE B: SMOOTH CREW-DRIVEN TRAIL TRAVERSE / SLEW (NO INSTANT TELEPORT!) ───
                if (gun.reaimKind !== 'none') {
                    piece.phase = 'traverse';
                    const remTicks = Math.max(0, gun.reaimUntil - w.tick);
                    const total = Math.max(1, piece.reaimTotalTicks);
                    piece.phaseProgress = clamp(1 - remTicks / total, 0, 1);

                    const diff = angleDiffRad(gun.aim, gun.reaimTargetAim);
                    const turnSign = diff >= 0 ? 1 : -1;

                    // Position crew physically on the trail handspike & opposite wheel rims!
                    let traversePushers = 0;
                    for (let idx = 0; idx < freeCrew.length; idx++) {
                        const m = freeCrew[idx];
                        m.carrying = 'none';
                        m.holdsRammer = false;
                        m.holdsLinstock = false;
                        if (idx === 0 || idx === 3) {
                            // Trail heavers on the pushing side of the trail!
                            const trailFwd = idx === 0 ? -54 : -44;
                            const trailSide = turnSign * 14;
                            const tx = gun.x + dx * trailFwd + rx * trailSide;
                            const ty = gun.y + dy * trailFwd + ry * trailSide;
                            const res = moveCrewToward(m, tx, ty, CREW_WALK_SPEED, w.layout);
                            // Face perpendicular to trail (pushing trail opposite muzzle swing)
                            const pushTrailAng = Math.atan2(-turnSign * ry, -turnSign * rx);
                            m.aim = turnToward(m.aim, pushTrailAng, 0.25);
                            m.holdsHandspike = idx === 0;
                            m.action = res.dist > 14 ? 'march' : 'lever_trail';
                            m.actionPhase = ((w.tick * 0.06 + idx * 0.25) % 1);
                            if (res.dist <= 22) traversePushers++;
                        } else if (idx === 1) {
                            // Outer wheel pusher (rolls wheel forward)
                            const tx = gun.x + dx * (-8) + rx * (-turnSign * 22);
                            const ty = gun.y + dy * (-8) + ry * (-turnSign * 22);
                            const res = moveCrewToward(m, tx, ty, CREW_WALK_SPEED, w.layout);
                            m.aim = turnToward(m.aim, gun.aim, 0.25);
                            m.holdsHandspike = false;
                            m.action = res.dist > 14 ? 'march' : 'push_gun';
                            m.actionPhase = ((w.tick * 0.055) % 1);
                            if (res.dist <= 22) traversePushers++;
                        } else {
                            // Inner wheel counter-pusher (rolls opposite wheel backward)
                            const tx = gun.x + dx * 12 + rx * (turnSign * 22);
                            const ty = gun.y + dy * 12 + ry * (turnSign * 22);
                            const res = moveCrewToward(m, tx, ty, CREW_WALK_SPEED, w.layout);
                            m.aim = turnToward(m.aim, gun.aim + Math.PI, 0.25);
                            m.holdsHandspike = false;
                            m.action = res.dist > 14 ? 'march' : 'push_gun';
                            m.actionPhase = ((w.tick * 0.055 + 0.5) % 1);
                            if (res.dist <= 22) traversePushers++;
                        }
                    }
                    piece.activePushers = traversePushers;

                    // Smoothly rotate gun.aim toward reaimTargetAim while crew is pushing!
                    if (Math.abs(diff) > 0.002) {
                        const rate = remTicks > 0 ? Math.abs(diff) / Math.max(1, remTicks) : Math.abs(diff);
                        const stepAng = Math.sign(diff) * Math.min(Math.abs(diff), Math.max(0.004, rate));
                        gun.aim += stepAng;
                        // Differential wheel roll: outer wheel rolls forward, inner wheel rolls backward!
                        const arcPx = stepAng * HALF_TRACK_PX;
                        piece.leftWheelRoll += arcPx / WHEEL_RADIUS_PX;
                        piece.rightWheelRoll -= arcPx / WHEEL_RADIUS_PX;
                    }
                    continue;
                }

                // ─── CASE C: DEPLOYED 8-STAGE FIRING & RELOAD DRILL! ───
                this.stepDeployedDrill(w, gun, c, piece, freeCrew);
            }
        }
    }

    /** Close-quarters self-defense when enemy cavalry/infantry rush the battery. */
    private stepCrewMeleeDefense(w: SimWorld, m: ArtilleryCrewman, c: Company): boolean {
        let foe: Soldier | null = null;
        let bestD = 34;
        w.hash.visit(m.x, m.y, 36, o => {
            if (o.faction === m.faction || o.hp <= 0 || isArtillery(o)) return;
            const d = Math.hypot(o.x - m.x, o.y - m.y);
            if (d < bestD) {
                bestD = d;
                foe = o;
            }
        });
        if (!foe) {
            m.meleeFoe = -1;
            return false;
        }
        const enemy = foe as Soldier;
        m.meleeFoe = enemy.id;
        m.aim = turnToward(m.aim, Math.atan2(enemy.y - m.y, enemy.x - m.x), 0.35);
        if (bestD > 14) {
            moveCrewToward(m, enemy.x, enemy.y, CREW_WALK_SPEED, w.layout);
        } else {
            m.vx = m.vy = 0;
        }
        m.action = 'melee_defend';
        m.actionPhase = ((w.tick + m.id * 3) % 18) / 18;
        if (m.meleeCooldown <= 0 && bestD <= 18) {
            m.meleeCooldown = w.rng.int(22, 34);
            // Gunner swings short briquet sabre / rammer in desperate defense
            const enemyDmg = w.rng.int(10, 22);
            const edx = enemy.x - m.x, edy = enemy.y - m.y;
            const el = Math.hypot(edx, edy) || 1;
            enemy.hp = Math.max(0, enemy.hp - enemyDmg);
            enemy.hitAt = w.tick;
            emit(w, 'slash', enemy, edx / el, edy / el, false, m.x, m.y);
            if (enemy.hp <= 0) {
                enemy.diedAt = w.tick;
                enemy.moving = false;
                enemy.vx = enemy.vy = 0;
                w.alive[enemy.faction]--;
                w.dead[enemy.faction]++;
                const ec = w.companies[enemy.company];
                if (ec) {
                    ec.ammo -= enemy.ammo;
                    ec.alive--;
                    ec.losses++;
                    ec.recentLosses.push(w.tick);
                }
                c.kills++;
                w.ballistics.meleeKills++;
                emit(w, 'death', enemy, edx / el, edy / el, false);
            }
        }
        return true;
    }

    /**
     * Execute the full 8-stage 1815 Napoleonic artillery firing & reload drill:
     *   1. recoil     : violent backward slide, crew braces clear
     *   2. run_up     : crew physically pushes wheels & trail to roll cannon back into battery!
     *   3. sponge     : #1 wet-sponges bore + #2 walks to caisson, picks up powder & ball, walks to muzzle!
     *   4. load_ball  : #2 PHYSICALLY SHOVES powder cartridge then iron cannonball into the muzzle! #1 flips rammer 180°!
     *   5. ram_home   : #1 delivers 2 powerful full-body ramming thrusts deep into the bore!
     *   6. prime      : #3 pricks cartridge through touchhole & primes vent!
     *   7. lay        : #4 stoops behind breech sighting & cranking elevation screw, then raises saber!
     *   8. fire_ready : #3 steps back clear of wheel & lowers glowing linstock onto breech vent -> SPARK -> BOOM!
     */
    private stepDeployedDrill(
        w: SimWorld,
        gun: Soldier,
        c: Company,
        piece: ArtilleryPieceState,
        crew: ArtilleryCrewman[],
    ) {
        const dx = Math.cos(gun.aim);
        const dy = Math.sin(gun.aim);
        const rx = -dy;
        const ry = dx;
        const fireAge = w.tick - gun.firedAt;

        // Current physical carriage center (shifted backward by recoilDist!)
        const carX = gun.x - dx * piece.recoilDist;
        const carY = gun.y - dy * piece.recoilDist;
        // Exact muzzle & breech points in sim space
        const muzzleFwd = c.variant === 'howitzer' ? 23 : 26;
        const muzzleX = carX + dx * muzzleFwd;
        const muzzleY = carY + dy * muzzleFwd;
        const breechX = carX - dx * 15;
        const breechY = carY - dy * 15;

        // Role succession: pick best available crewman for each of the 4 stations!
        const pickRole = (preferred: CrewRole, fallbackIdx: number): ArtilleryCrewman => {
            return crew.find(m => m.role === preferred) ?? crew[fallbackIdx % crew.length];
        };
        const rammer = pickRole('rammer', 0);
        const loader = crew.length >= 2 ? (crew.find(m => m.role === 'loader' && m !== rammer) ?? crew.find(m => m !== rammer)!) : rammer;
        const igniter = crew.length >= 3
            ? (crew.find(m => m.role === 'igniter' && m !== rammer && m !== loader) ?? crew.find(m => m !== rammer && m !== loader)!)
            : (crew.length === 2 ? loader : rammer);
        const officer = crew.length >= 4
            ? (crew.find(m => m.role === 'officer' && m !== rammer && m !== loader && m !== igniter) ?? crew[crew.length - 1])
            : igniter;

        // Helper: move a crewman to a gun-local station and face a target angle
        const placeAt = (
            m: ArtilleryCrewman,
            baseX: number,
            baseY: number,
            fwd: number,
            right: number,
            faceAng: number,
            workAction: CrewAction,
            workPhase: number,
            speed = CREW_WALK_SPEED,
            arriveDist = 9,
        ): boolean => {
            const tx = baseX + dx * fwd + rx * right;
            const ty = baseY + dy * fwd + ry * right;
            const res = moveCrewToward(m, tx, ty, speed, w.layout);
            if (res.dist > arriveDist) {
                const walkAng = Math.atan2(ty - m.y, tx - m.x);
                m.aim = turnToward(m.aim, walkAng, 0.28);
                m.action = m.carrying !== 'none' ? 'carry_ammo' : 'march';
                m.actionPhase = (m.stride * 0.06) % 1;
                return false;
            }
            m.aim = turnToward(m.aim, faceAng, 0.28);
            m.action = workAction;
            m.actionPhase = workPhase;
            return true;
        };

        // Reset transient per-tick prop flags
        for (const m of crew) {
            m.holdsHandspike = false;
            m.ramExtend = 0;
            m.loadProgress = 0;
        }
        // Only the designated rammer carries the 3D sponge/rammer staff (unless busy carrying ammo when shorthanded)
        for (const m of crew) {
            m.holdsRammer = m === rammer && m.carrying === 'none';
            m.holdsLinstock = m === igniter && m !== rammer;
        }

        // ─── STAGE 1: RECOIL (0..14 ticks after fire) ───
        if (fireAge >= 0 && fireAge < 15 && piece.recoilVel > 0.04) {
            piece.phase = 'recoil';
            piece.phaseProgress = clamp(fireAge / 15, 0, 1);
            piece.activePushers = 0;
            piece.elevationOffset = 0;
            for (let i = 0; i < crew.length; i++) {
                const m = crew[i];
                const st = READY_STATIONS[m.slotIndex % READY_STATIONS.length];
                // Step slightly back/outward away from recoiling wheels!
                const clearRight = st.right + Math.sign(st.right || 1) * 6;
                const clearFwd = st.fwd - (m === igniter ? 10 : 3);
                const act: CrewAction = m === igniter ? 'aim_ignite' : m === officer ? 'observe_order' : 'idle';
                const ph = m === igniter ? clamp(0.5 + (fireAge / 15) * 0.5, 0.5, 1) : (fireAge / 15);
                placeAt(m, gun.x, gun.y, clearFwd, clearRight, gun.aim, act, ph, CREW_WALK_SPEED, 14);
                m.carrying = 'none';
            }
            return;
        }

        // ─── STAGE 2: RUN_UP (CREW PHYSICALLY PUSHES CANNON BACK INTO BATTERY!) ───
        if (piece.recoilDist > 0.25) {
            piece.phase = 'run_up';
            piece.phaseProgress = clamp(1 - piece.recoilDist / RECOIL_MAX_PX, 0, 1);
            let pushers = 0;
            for (let i = 0; i < crew.length; i++) {
                const m = crew[i];
                const st = PUSH_STATIONS[i % PUSH_STATIONS.length];
                // Crew stands physically at the recoiled carriage's wheels & trail!
                const arrived = placeAt(m, carX, carY, st.fwd, st.right, gun.aim, 'push_gun', (w.tick * 0.065 + i * 0.25) % 1, CREW_RUN_SPEED, 14);
                m.carrying = 'none';
                m.holdsRammer = false;
                m.holdsLinstock = false;
                m.holdsHandspike = st.handspike && arrived;
                if (arrived) pushers++;
            }
            piece.activePushers = pushers;
            if (pushers > 0) {
                // Cannon ONLY rolls forward while crewmen are physically pushing (~2.0s weighty heave for 4 crewmen!)
                const pushDelta = Math.min(piece.recoilDist, 0.08 + 0.068 * pushers);
                piece.recoilDist -= pushDelta;
                piece.leftWheelRoll += pushDelta / WHEEL_RADIUS_PX;
                piece.rightWheelRoll += pushDelta / WHEEL_RADIUS_PX;
                // Crew boots stride forward in lockstep with the rolling wheels!
                for (let i = 0; i < crew.length; i++) {
                    const m = crew[i];
                    if (m.action === 'push_gun') {
                        m.x = clamp(m.x + dx * pushDelta, 8, WIDTH - 8);
                        m.y = clamp(m.y + dy * pushDelta, 8, HEIGHT - 8);
                        m.stride += pushDelta;
                    }
                }
            }
            return;
        }
        piece.recoilDist = 0;
        piece.activePushers = 0;

        // ─── READY / WAITING FOR TARGET (loaded & cooldown === 0) ───
        if (gun.cooldown <= 0 && piece.loaded) {
            piece.phase = 'ready';
            piece.phaseProgress = 0;
            piece.elevationOffset = 0;
            for (const m of crew) {
                const st = READY_STATIONS[m.slotIndex % READY_STATIONS.length];
                m.carrying = 'none';
                const lookAng = m === rammer
                    ? Math.atan2(muzzleY - m.y, muzzleX - m.x)
                    : m === igniter
                        ? Math.atan2(breechY - m.y, breechX - m.x)
                        : gun.aim;
                const act: CrewAction = m === officer && ((w.tick + gun.id * 17) % 150 < 45) ? 'observe_order' : 'idle';
                placeAt(m, gun.x, gun.y, st.fwd, st.right, lookAng, act, ((w.tick * 0.03 + m.id * 0.17) % 1));
            }
            return;
        }

        // Compute normalized progress across stages 3..8 synchronized with gun.cooldown!
        const totalCycle = Math.max(120, (gun.cooldownMax ?? 410) - 74);
        const p = clamp(1 - gun.cooldown / totalCycle, 0, 1);
        piece.drillProgress = p;
        const ammoKind = ammoKindForGun(c, gun.aimTarget >= 0 ? Math.hypot(gun.aimX - gun.x, gun.aimY - gun.y) : 800);
        piece.loadedAmmo = ammoKind;

        // ─── STAGE 3: SPONGE (0.00..0.26) — #1 wet-sponges bore + #2 walks to caisson & carries ammo to muzzle! ───
        if (p < 0.26) {
            const sub = p / 0.26;
            piece.phase = 'sponge';
            piece.phaseProgress = sub;
            piece.elevationOffset = 0;

            // #1 Rammer: wet sponge into bore (two scrubbing plunges!)
            const toMuzzle = Math.atan2(muzzleY - rammer.y, muzzleX - rammer.x);
            const ramReady = placeAt(rammer, gun.x, gun.y, 29, 19, toMuzzle, 'sponge_bore', sub);
            rammer.holdsRammer = true;
            rammer.ramFlipped = 0; // wet wool sponge toward muzzle!
            rammer.ramExtend = ramReady ? (0.5 - 0.5 * Math.cos(4 * Math.PI * sub)) * Math.sin(Math.PI * sub) : 0;

            // #2 Loader: physically walks back to the rear caisson, picks up powder bag + cannonball, walks forward to muzzle!
            if (loader !== rammer) {
                if (sub < 0.45) {
                    // Walking back to caisson chest to grab charge & ball
                    const backT = sub / 0.45;
                    const fwd = -42 + (-CAISSON_BACK_PX - (-42)) * backT;
                    loader.carrying = backT > 0.85 ? ammoKind : 'none';
                    placeAt(loader, gun.x, gun.y, fwd, -17, gun.aim + Math.PI, 'march', (w.tick * 0.08) % 1, CREW_RUN_SPEED, 4);
                } else {
                    // Carrying visible powder bag + cannonball forward along left flank to muzzle!
                    const carryT = (sub - 0.45) / 0.55;
                    const fwd = -CAISSON_BACK_PX + (28 - (-CAISSON_BACK_PX)) * carryT;
                    loader.carrying = ammoKind;
                    placeAt(loader, gun.x, gun.y, fwd, -19, gun.aim, 'carry_ammo', (w.tick * 0.08) % 1, CREW_RUN_SPEED, 4);
                }
            }

            // #3 Igniter: steps to breech & thumbs the touchhole!
            if (igniter !== rammer && igniter !== loader) {
                const toBreech = Math.atan2(breechY - igniter.y, breechX - igniter.x);
                placeAt(igniter, gun.x, gun.y, -14, -18, toBreech, 'prime_vent', sub);
            }

            // #4 Officer: observes target with spyglass
            if (officer !== rammer && officer !== loader && officer !== igniter) {
                placeAt(officer, gun.x, gun.y, -48, 24, gun.aim, 'observe_order', sub);
            }
            return;
        }

        // ─── STAGE 4: LOAD_BALL (0.26..0.50) — CORE HIGHLIGHT: STUFFING POWDER BAG + CANNONBALL INTO MUZZLE!! ───
        if (p < 0.50) {
            const sub = (p - 0.26) / 0.24;
            piece.phase = 'load_ball';
            piece.phaseProgress = sub;
            piece.elevationOffset = 0;

            // Loader (or lone survivor!) stands right at the muzzle, hoists & SHOVES powder bag then cannonball INTO bore!
            const loadActor = loader;
            const toMuzzle = Math.atan2(muzzleY - loadActor.y, muzzleX - loadActor.x);
            if (loadActor === rammer && sub < 0.35) {
                // Lone survivor quickly grabs ammo from caisson side if he didn't have a separate loader
                const fetchT = sub / 0.35;
                const fwd = fetchT < 0.5 ? (28 - 110 * (fetchT * 2)) : (-82 + 110 * ((fetchT - 0.5) * 2));
                loadActor.carrying = fetchT >= 0.45 ? ammoKind : 'none';
                loadActor.holdsRammer = false;
                placeAt(loadActor, gun.x, gun.y, fwd, -19, fetchT < 0.5 ? gun.aim + Math.PI : gun.aim, 'carry_ammo', (w.tick * 0.09) % 1, CREW_RUN_SPEED * 1.4, 5);
            } else {
                const loadSub = loadActor === rammer ? (sub - 0.35) / 0.65 : sub;
                loadActor.holdsRammer = false;
                // Ensure loader stands RIGHT beside the bronze muzzle mouth before shoving powder & iron ball into bore!
                const animCycle = loadSub < 0.45 ? (loadSub / 0.45) : Math.min(1, (loadSub - 0.45) / 0.50);
                const atMuzzle = placeAt(loadActor, gun.x, gun.y, 31, -17, toMuzzle, 'load_muzzle', animCycle, CREW_RUN_SPEED * 1.15, 7);
                loadActor.carrying = loadSub < 0.92 ? ammoKind : 'none';
                loadActor.loadProgress = atMuzzle ? clamp(loadSub, 0, 1) : 0;
            }

            // #1 Rammer steps slightly clear and smoothly FLIPS his 3D staff 180° from wet sponge to wooden rammer head!
            if (rammer !== loadActor) {
                const toMuzzleR = Math.atan2(muzzleY - rammer.y, muzzleX - rammer.x);
                placeAt(rammer, gun.x, gun.y, 33, 24, toMuzzleR, 'idle', sub);
                rammer.holdsRammer = true;
                rammer.ramFlipped = clamp((sub - 0.15) / 0.55, 0, 1);
                rammer.ramExtend = 0;
            }

            // #3 Igniter keeps thumb sealed over touchhole!
            if (igniter !== rammer && igniter !== loadActor) {
                const toBreech = Math.atan2(breechY - igniter.y, breechX - igniter.x);
                placeAt(igniter, gun.x, gun.y, -14, -18, toBreech, 'prime_vent', 0.5);
            }

            // #4 Officer watches loading & checks target
            if (officer !== rammer && officer !== loadActor && officer !== igniter) {
                placeAt(officer, gun.x, gun.y, -48, 24, gun.aim, 'idle', sub);
            }
            return;
        }

        // ─── STAGE 5: RAM_HOME (0.50..0.72) — #1 DRIVES WOODEN RAMMER HOME WITH 2 POWERFUL THRUSTS! ───
        if (p < 0.72) {
            const sub = (p - 0.50) / 0.22;
            piece.phase = 'ram_home';
            piece.phaseProgress = sub;
            piece.elevationOffset = 0;

            const toMuzzle = Math.atan2(muzzleY - rammer.y, muzzleX - rammer.x);
            const ramReady = placeAt(rammer, gun.x, gun.y, 30, 18, toMuzzle, 'ram_home', sub, CREW_RUN_SPEED);
            rammer.carrying = 'none';
            rammer.holdsRammer = true;
            rammer.ramFlipped = 1; // wooden rammer head pointing into the bore!
            // Double forceful ramming thrust curve matching Blender ram_home keyframes!
            const t1 = Math.exp(-Math.pow((sub - 0.28) / 0.13, 2));
            const t2 = Math.exp(-Math.pow((sub - 0.70) / 0.13, 2));
            rammer.ramExtend = ramReady ? Math.min(1, t1 + t2) : 0;

            // #2 Loader returns from muzzle back toward rear left ready station
            if (loader !== rammer) {
                loader.carrying = 'none';
                placeAt(loader, gun.x, gun.y, -46, -21, gun.aim, 'idle', sub, CREW_WALK_SPEED);
            }

            // #3 Igniter holds breech station
            if (igniter !== rammer && igniter !== loader) {
                const toBreech = Math.atan2(breechY - igniter.y, breechX - igniter.x);
                placeAt(igniter, gun.x, gun.y, -15, -18, toBreech, 'prime_vent', sub * 0.4);
            }

            if (officer !== rammer && officer !== loader && officer !== igniter) {
                placeAt(officer, gun.x, gun.y, -44, 20, gun.aim, 'idle', sub);
            }
            return;
        }

        // ─── STAGE 6: PRIME (0.72..0.84) — #3 PRICKS POWDER CARTRIDGE & PRIMES TOUCHHOLE! ───
        if (p < 0.84) {
            const sub = (p - 0.72) / 0.12;
            piece.phase = 'prime';
            piece.phaseProgress = sub;
            piece.elevationOffset = 0;

            // #1 Rammer withdraws clear of muzzle blast!
            const toMuzzle = Math.atan2(muzzleY - rammer.y, muzzleX - rammer.x);
            placeAt(rammer, gun.x, gun.y, 26, 25, toMuzzle, 'idle', sub);
            rammer.ramFlipped = clamp(1 - sub * 1.4, 0, 1);

            if (loader !== rammer) {
                loader.carrying = 'none';
                placeAt(loader, gun.x, gun.y, -46, -21, gun.aim, 'idle', sub);
            }

            const toBreech = Math.atan2(breechY - igniter.y, breechX - igniter.x);
            placeAt(igniter, gun.x, gun.y, -15, -18, toBreech, 'prime_vent', sub);

            if (officer !== igniter && officer !== rammer && officer !== loader) {
                placeAt(officer, gun.x, gun.y, -35, 8, gun.aim, 'idle', sub);
            }
            return;
        }

        // ─── STAGE 7: LAY (0.84..0.94) — #4 SIGHTS ALONG BARREL & CRANKS BRASS ELEVATION SCREW! ───
        if (p < 0.94) {
            const sub = (p - 0.84) / 0.10;
            piece.phase = 'lay';
            piece.phaseProgress = sub;
            // Visible slight barrel elevation adjustment as officer cranks the screw!
            piece.elevationOffset = 0.032 * Math.sin(Math.PI * sub);

            const toMuzzle = Math.atan2(muzzleY - rammer.y, muzzleX - rammer.x);
            placeAt(rammer, gun.x, gun.y, 24, 26, toMuzzle, 'idle', sub);

            if (loader !== rammer) {
                loader.carrying = 'none';
                placeAt(loader, gun.x, gun.y, -46, -21, gun.aim, 'idle', sub);
            }

            // Officer stoops directly behind breech sighting & turning elevation screw, then steps clear raising saber!
            if (sub < 0.72) {
                placeAt(officer, gun.x, gun.y, -31, 2, gun.aim, 'aim_lay', sub / 0.72, CREW_RUN_SPEED);
            } else {
                placeAt(officer, gun.x, gun.y, -42, 24, gun.aim, 'observe_order', (sub - 0.72) / 0.28, CREW_RUN_SPEED);
            }

            // Igniter steps slightly back clear of wheel recoil, readies burning linstock!
            if (igniter !== officer) {
                const toBreech = Math.atan2(breechY - igniter.y, breechX - igniter.x);
                placeAt(igniter, gun.x, gun.y, -22, -24, toBreech, 'aim_ignite', sub * 0.22);
                igniter.holdsLinstock = true;
            }
            return;
        }

        // ─── STAGE 8: FIRE_READY (0.94..1.00) — #3 LOWERS GLOWING LINSTOCK ONTO BREECH VENT -> SPARK -> FIRE! ───
        const sub = clamp((p - 0.94) / 0.06, 0, 1);
        piece.phase = 'fire_ready';
        piece.phaseProgress = sub;
        piece.elevationOffset = 0;
        piece.loaded = true;
        if (sub > 0.72 && w.tick - piece.ventSparkTick > 15) {
            piece.ventSparkTick = w.tick;
        }

        // Everyone else stands clear of recoil path!
        if (rammer !== igniter) {
            placeAt(rammer, gun.x, gun.y, 24, 26, gun.aim, 'idle', sub);
        }
        if (loader !== rammer && loader !== igniter) {
            loader.carrying = 'none';
            placeAt(loader, gun.x, gun.y, -46, -22, gun.aim, 'idle', sub);
        }
        if (officer !== igniter && officer !== rammer && officer !== loader) {
            placeAt(officer, gun.x, gun.y, -42, 24, gun.aim, 'observe_order', 0.5 + sub * 0.5);
        }

        const toBreech = Math.atan2(breechY - igniter.y, breechX - igniter.x);
        placeAt(igniter, gun.x, gun.y, -21, -24, toBreech, 'aim_ignite', 0.22 + sub * 0.34, CREW_RUN_SPEED);
        igniter.holdsLinstock = true;
    }
}
