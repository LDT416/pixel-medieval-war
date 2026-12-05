import { BattleAudio } from './audio';
import type { BattlePhase, MusicMode } from './marchMusic';
import type { BattleEvent, CommanderOrderId, Faction } from '../sim/arenaTypes';
import type { SimWorld } from '../sim/world';
import type { ArenaRenderer3d } from './renderer3d/arenaRenderer3d';

const MUSIC_MODES: MusicMode[] = ['duel', 'fr', 'gb', 'off'];
const MUSIC_LABELS: Record<MusicMode, string> = {
    duel: '军乐 · 双边',
    fr: '军乐 · 法军',
    gb: '军乐 · 联军',
    off: '军乐 · 关',
};

/**
 * R5-03 增强战争声学合成器（驻留在授权的 battleSound.ts 内）：
 * - 分层低频火炮轰鸣 + 按镜头距离真实声波传播延迟与山谷回响
 * - 榴弹爆裂多频轰炸 + 跳弹闷撞冲击
 * - 百人齐射“撕裂绸缎式”高频密集排枪爆裂浪
 */
class WarAcousticsLayer {
    private ctx?: AudioContext;
    private bus?: GainNode;
    private noise?: AudioBuffer;
    private voices = 0;
    private lastCannonAt = -1;
    private lastBurstAt = -1;
    private lastVolleyAt = -1;
    private lastThudAt = -1;

    unlock(muted: boolean) {
        if (typeof AudioContext === 'undefined') return;
        if (!this.ctx) {
            const a = (this.ctx = new AudioContext());
            const comp = a.createDynamicsCompressor();
            comp.threshold.value = -10;
            comp.knee.value = 12;
            comp.ratio.value = 6;
            const g = (this.bus = a.createGain());
            this.syncGain(muted);
            g.connect(comp);
            comp.connect(a.destination);

            this.noise = a.createBuffer(1, Math.floor(a.sampleRate * 1.0), a.sampleRate);
            const ch = this.noise.getChannelData(0);
            for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
        }
        if (this.ctx.state === 'suspended') {
            void this.ctx.resume();
        }
    }

    syncGain(muted: boolean, sampleBacked = false) {
        if (!this.ctx || !this.bus) return;
        const vol = Number(localStorage.getItem('1815-volume') ?? 80) / 100;
        const base = sampleBacked ? 0.18 : 0.34;
        this.bus.gain.setTargetAtTime(muted ? 0 : base * vol, this.ctx.currentTime, 0.025);
    }

    private playCannonBoom(x: number, y: number, ear: { x: number; y: number; distance: number }, isBurst: boolean) {
        const a = this.ctx;
        const bus = this.bus;
        if (!a || !bus || !this.noise || a.state !== 'running' || this.voices >= 14) return;
        const now = a.currentTime;
        if (isBurst && now - this.lastBurstAt < 0.08) return;
        if (!isBurst && now - this.lastCannonAt < 0.09) return;
        if (isBurst) this.lastBurstAt = now;
        else this.lastCannonAt = now;

        const dist = Math.hypot(ear.x - x, ear.y - y);
        const far = Math.min(1, ear.distance / 1200);
        const level = (1 / (1 + (dist / 5800) ** 2)) * (1 - 0.25 * far);
        if (level < 0.015) return;

        // 真实空气传播声波微延迟
        const airDelay = Math.min(0.65, dist / 3200);
        const t0 = now + airDelay;

        // 1) 重炮低频冲击波下潜
        const sub = a.createOscillator();
        const subGain = a.createGain();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(isBurst ? 115 : 88, t0);
        sub.frequency.exponentialRampToValueAtTime(isBurst ? 24 : 28, t0 + 0.56);
        subGain.gain.setValueAtTime(level * (isBurst ? 0.62 : 0.55), t0);
        subGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.58);
        sub.connect(subGain);
        subGain.connect(bus);
        this.voices++;
        sub.onended = () => {
            this.voices--;
            sub.disconnect();
            subGain.disconnect();
        };
        sub.start(t0);
        sub.stop(t0 + 0.6);

        // 2) 炮膛爆裂火药冲击噪声（随距离滚降高频）
        const blast = a.createBufferSource();
        blast.buffer = this.noise;
        const lp = a.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime((isBurst ? 2100 : 1400) * (1 - 0.58 * far), t0);
        lp.frequency.exponentialRampToValueAtTime(55, t0 + 0.68);
        const bGain = a.createGain();
        bGain.gain.setValueAtTime(level * (isBurst ? 0.72 : 0.64), t0);
        bGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.7);
        blast.connect(lp);
        lp.connect(bGain);
        bGain.connect(bus);
        this.voices++;
        blast.onended = () => {
            this.voices--;
            blast.disconnect();
            lp.disconnect();
            bGain.disconnect();
        };
        blast.start(t0);
        blast.stop(t0 + 0.72);

        // 3) 远山低沉延迟回响（240~340ms 后滚滚闷响）
        if (this.voices < 13 && level > 0.08) {
            const echoAt = t0 + 0.25 + Math.random() * 0.09;
            const echo = a.createBufferSource();
            echo.buffer = this.noise;
            const elp = a.createBiquadFilter();
            elp.type = 'lowpass';
            elp.frequency.setValueAtTime(340, echoAt);
            elp.frequency.exponentialRampToValueAtTime(60, echoAt + 0.72);
            const eg = a.createGain();
            eg.gain.setValueAtTime(0.001, echoAt);
            eg.gain.linearRampToValueAtTime(level * 0.24, echoAt + 0.06);
            eg.gain.exponentialRampToValueAtTime(0.001, echoAt + 0.75);
            echo.connect(elp);
            elp.connect(eg);
            eg.connect(bus);
            this.voices++;
            echo.onended = () => {
                this.voices--;
                echo.disconnect();
                elp.disconnect();
                eg.disconnect();
            };
            echo.start(echoAt);
            echo.stop(echoAt + 0.78);
        }
    }

    private playImpactThud(x: number, y: number, ear: { x: number; y: number; distance: number }, acid = false) {
        const a = this.ctx;
        const bus = this.bus;
        if (!a || !bus || !this.noise || a.state !== 'running' || this.voices >= 14) return;
        const now = a.currentTime;
        if (now - this.lastThudAt < 0.075) return;
        this.lastThudAt = now;
        const dist = Math.hypot(ear.x - x, ear.y - y);
        const level = (1 / (1 + (dist / 2600) ** 2)) * (1 - 0.45 * Math.min(1, ear.distance / 900));
        if (level < 0.04) return;

        const src = a.createBufferSource();
        src.buffer = this.noise;
        const lp = a.createBiquadFilter();
        lp.type = acid ? 'bandpass' : 'lowpass';
        lp.frequency.setValueAtTime(acid ? 3300 : 320, now);
        lp.frequency.exponentialRampToValueAtTime(acid ? 750 : 48, now + (acid ? 0.65 : 0.16));
        const g = a.createGain();
        g.gain.setValueAtTime(level * 0.34, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + (acid ? 0.74 : 0.18));
        src.connect(lp);
        lp.connect(g);
        g.connect(bus);
        this.voices++;
        src.onended = () => {
            this.voices--;
            src.disconnect();
            lp.disconnect();
            g.disconnect();
        };
        src.start(now);
        src.stop(now + (acid ? 0.75 : 0.19));
    }

    /** 百人齐射“撕裂绸缎式”清脆火枪排响集群 */
    private playRippingVolley(count: number, cx: number, cy: number, ear: { x: number; y: number; distance: number }) {
        const a = this.ctx;
        const bus = this.bus;
        if (!a || !bus || !this.noise || a.state !== 'running' || this.voices >= 13) return;
        const now = a.currentTime;
        if (now - this.lastVolleyAt < 0.095) return;
        this.lastVolleyAt = now;

        const dist = Math.hypot(ear.x - cx, ear.y - cy);
        const far = Math.min(1, ear.distance / 950);
        const level = (1 / (1 + (dist / 2500) ** 2)) * (1 - 0.52 * far);
        if (level < 0.03) return;

        const bursts = Math.min(5, 2 + Math.floor(count / 8));
        for (let i = 0; i < bursts && this.voices < 14; i++) {
            const t = now + i * 0.022 + Math.random() * 0.018;
            const n = a.createBufferSource();
            n.buffer = this.noise;
            const bp = a.createBiquadFilter();
            bp.type = 'bandpass';
            bp.frequency.setValueAtTime((2200 + Math.random() * 900) * (1 - 0.55 * far), t);
            bp.Q.value = 0.85;
            const g = a.createGain();
            g.gain.setValueAtTime(level * 0.28, t);
            g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
            n.connect(bp);
            bp.connect(g);
            g.connect(bus);
            this.voices++;
            n.onended = () => {
                this.voices--;
                n.disconnect();
                bp.disconnect();
                g.disconnect();
            };
            n.start(t);
            n.stop(t + 0.16);
        }
    }

    process(events: readonly BattleEvent[], ear: { x: number; y: number; distance: number }, sampleBacked = false) {
        let musketCount = 0;
        let mx = 0;
        let my = 0;
        for (const e of events) {
            if (e.type === 'eldritchWave') {
                this.playImpactThud(e.endX ?? e.x, e.endY ?? e.y, ear, e.damageChannel === 'acid');
            } else if (e.type === 'fire' && e.explosive) {
                this.playCannonBoom(e.x, e.y, ear, false);
            } else if (e.type === 'burst') {
                this.playCannonBoom(e.x, e.y, ear, true);
            } else if (!sampleBacked && (e.type === 'impact' || e.type === 'bounce')) {
                this.playImpactThud(e.x, e.y, ear);
            } else if (!sampleBacked && e.type === 'fire' && !e.explosive) {
                musketCount++;
                mx += e.x;
                my += e.y;
            }
        }
        if (!sampleBacked && musketCount >= 3) {
            this.playRippingVolley(musketCount, mx / musketCount, my / musketCount, ear);
        }
    }

    /** 19 世纪统帅部敕令古典声学：铜管鹰旗号角 / 刺刀冲锋战鼓 / 大炮兵集群雷鸣 */
    playCommanderFanfare(orderId: CommanderOrderId) {
        const a = this.ctx;
        const bus = this.bus;
        if (!a || !bus || !this.noise || a.state !== 'running') return;
        const now = a.currentTime;

        const playBrass = (freq: number, start: number, dur: number, gainAmp: number) => {
            const osc = a.createOscillator();
            const bp = a.createBiquadFilter();
            const g = a.createGain();
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(freq, start);
            bp.type = 'bandpass';
            bp.frequency.setValueAtTime(freq * 2.1, start);
            bp.Q.value = 1.6;
            g.gain.setValueAtTime(0.001, start);
            g.gain.linearRampToValueAtTime(gainAmp, start + 0.045);
            g.gain.setValueAtTime(gainAmp * 0.85, start + dur * 0.72);
            g.gain.exponentialRampToValueAtTime(0.001, start + dur);
            osc.connect(bp);
            bp.connect(g);
            g.connect(bus);
            osc.onended = () => { osc.disconnect(); bp.disconnect(); g.disconnect(); };
            osc.start(start);
            osc.stop(start + dur + 0.02);
        };

        const playSnare = (start: number, amp: number) => {
            const src = a.createBufferSource();
            src.buffer = this.noise!;
            const bp = a.createBiquadFilter();
            bp.type = 'bandpass';
            bp.frequency.setValueAtTime(1350, start);
            bp.Q.value = 1.2;
            const g = a.createGain();
            g.gain.setValueAtTime(amp, start);
            g.gain.exponentialRampToValueAtTime(0.001, start + 0.09);
            src.connect(bp);
            bp.connect(g);
            g.connect(bus);
            src.onended = () => { src.disconnect(); bp.disconnect(); g.disconnect(); };
            src.start(start);
            src.stop(start + 0.1);
        };

        if (orderId === 'rally_cry') {
            // 帝国鹰旗五度-八度辉煌军号
            const notes: [number, number, number][] = [
                [392.0, 0.00, 0.16],
                [523.25, 0.15, 0.18],
                [659.25, 0.32, 0.22],
                [783.99, 0.54, 0.58],
            ];
            for (const [f, dt, dur] of notes) playBrass(f, now + dt, dur, 0.24);
        } else if (orderId === 'grand_charge') {
            // 拿破仑“冲锋步（Pas de Charge）”急促军鼓滚奏 + 冲锋铜号
            for (let i = 0; i < 10; i++) {
                const dt = i * (i < 6 ? 0.095 : 0.068);
                playSnare(now + dt, i % 2 === 0 ? 0.26 : 0.17);
            }
            playBrass(440.0, now + 0.18, 0.18, 0.22);
            playBrass(587.33, now + 0.36, 0.22, 0.24);
            playBrass(880.0, now + 0.58, 0.54, 0.26);
        } else {
            // 大炮兵集群：号哨 + 双重远山炮雷滚响
            playBrass(349.23, now, 0.22, 0.20);
            playBrass(523.25, now + 0.20, 0.34, 0.22);
            const sub = a.createOscillator();
            const sg = a.createGain();
            sub.type = 'sine';
            sub.frequency.setValueAtTime(92, now + 0.24);
            sub.frequency.exponentialRampToValueAtTime(26, now + 0.92);
            sg.gain.setValueAtTime(0.42, now + 0.24);
            sg.gain.exponentialRampToValueAtTime(0.001, now + 0.94);
            sub.connect(sg);
            sg.connect(bus);
            sub.onended = () => { sub.disconnect(); sg.disconnect(); };
            sub.start(now + 0.24);
            sub.stop(now + 0.96);
        }
    }
}

export class BattleSound {
    private audio = new BattleAudio();
    private acoustics = new WarAcousticsLayer();
    private activity = 0;
    private unlocked = false;
    private musicBtn: HTMLButtonElement;
    private trackBadge: HTMLSpanElement;

    get drums() {
        return this.audio.signalCount;
    }

    constructor(private arena: ArenaRenderer3d) {
        const button = document.createElement('button');
        button.type = 'button';
        button.id = 'battle-sound';
        button.className = 'labeled';
        const refresh = () => {
            button.innerHTML = this.audio.muted
                ? '<span class="snd-full">声音 · 关</span><span class="snd-short" aria-hidden="true">🔇</span>'
                : '<span class="snd-full">声音 · 开</span><span class="snd-short" aria-hidden="true">🔊</span>';
            button.setAttribute('aria-label', this.audio.muted ? '打开战场声音' : '静音');
            button.setAttribute('aria-pressed', String(!this.audio.muted));
            button.title = this.audio.muted ? '打开战场声音' : '静音';
        };
        window.addEventListener('1815-preferences', () => {
            this.audio.setMuted(this.audio.muted);
            this.acoustics.syncGain(this.audio.muted, this.audio.hasLoadedSamples);
        });
        this.audio.setMuted(localStorage.getItem('1815-sound') === 'off');
        refresh();

        const savedMusic = localStorage.getItem('1815-music') as MusicMode | null;
        if (savedMusic && MUSIC_MODES.includes(savedMusic)) this.audio.setMusicMode(savedMusic);

        const unlock = () => {
            if (!this.unlocked && !this.audio.muted && typeof AudioContext !== 'undefined') {
                this.audio.unlock();
                this.acoustics.unlock(this.audio.muted);
                this.unlocked = true;
            }
        };
        window.addEventListener('pointerdown', unlock, { capture: true });
        window.addEventListener('keydown', unlock, { capture: true });
        button.onclick = () => {
            this.audio.setMuted(!this.audio.muted);
            this.acoustics.syncGain(this.audio.muted, this.audio.hasLoadedSamples);
            localStorage.setItem('1815-sound', this.audio.muted ? 'off' : 'on');
            unlock();
            refresh();
        };
        const bar = document.createElement('div');
        bar.className = 'hud-audio-bar hud-spectator-sub napoleon-panel';
        bar.append(button);

        const row = document.createElement('div');
        row.className = 'controlrow music-row';
        const musicBtn = (this.musicBtn = document.createElement('button'));
        musicBtn.type = 'button';
        musicBtn.id = 'battle-music';
        musicBtn.className = 'labeled';
        const trackBadge = (this.trackBadge = document.createElement('span'));
        trackBadge.id = 'battle-track';
        trackBadge.className = 'music-track';
        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.id = 'battle-music-next';
        nextBtn.className = 'labeled music-next';
        nextBtn.textContent = '⏭';
        nextBtn.title = '切换另一首/另一方古典军乐';
        nextBtn.setAttribute('aria-label', '切换军乐曲目');

        const refreshMusic = () => {
            const m = this.audio.march.mode;
            musicBtn.textContent = MUSIC_LABELS[m];
            musicBtn.setAttribute('aria-pressed', String(m !== 'off'));
            musicBtn.title = '点击切换军乐阵营：双边轮奏 / 法兰西帝国 / 反法同盟 / 关闭';
            const t = this.audio.march.currentTrack;
            trackBadge.textContent = m === 'off' ? '已静音' : `♪ ${t.faction ? '联' : '法'}·${t.title}`;
            trackBadge.className = `music-track ${m === 'off' ? 'off' : 'f' + t.faction}`;
            trackBadge.title = m === 'off' ? '' : t.subtitle;
        };
        this.audio.onTrackChange(refreshMusic);
        refreshMusic();

        musicBtn.onclick = () => {
            const cur = this.audio.march.mode;
            const next = MUSIC_MODES[(MUSIC_MODES.indexOf(cur) + 1) % MUSIC_MODES.length];
            this.audio.setMusicMode(next);
            localStorage.setItem('1815-music', next);
            unlock();
            refreshMusic();
        };
        nextBtn.onclick = () => {
            if (this.audio.march.mode === 'off') {
                this.audio.setMusicMode('duel');
                localStorage.setItem('1815-music', 'duel');
            }
            this.audio.nextTrack();
            unlock();
            refreshMusic();
        };
        row.append(musicBtn, trackBadge, nextBtn);
        bar.append(row);
        document.querySelector('#hud .hud-audio-bar')?.remove();
        const host = document.querySelector('#hud .hud-controls') ?? document.querySelector('#hud');
        host?.append(bar);

        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                this.audio.environment(0, 0);
                this.audio.updateMusic(true, 'march', null);
                this.acoustics.syncGain(true, this.audio.hasLoadedSamples);
            } else {
                this.acoustics.syncGain(this.audio.muted, this.audio.hasLoadedSamples);
            }
        });
    }

    playCommanderFanfare(orderId: CommanderOrderId) {
        if (this.audio.muted) return;
        if (!this.unlocked && typeof AudioContext !== 'undefined') {
            this.audio.unlock();
            this.acoustics.unlock(this.audio.muted);
            this.unlocked = true;
        }
        this.acoustics.playCommanderFanfare(orderId);
    }

    onBattleStart(betSide: Faction | -1) {
        if (!this.unlocked && !this.audio.muted && typeof AudioContext !== 'undefined') {
            this.audio.unlock();
            this.acoustics.unlock(this.audio.muted);
            this.unlocked = true;
        }
        this.audio.onBattleStart(betSide);
    }

    step(w: SimWorld) {
        if (!this.unlocked || this.audio.muted) return;
        const ear = this.arena.cameraInfo;
        const sampleBacked = this.audio.hasLoadedSamples;
        if (w.events.length) {
            // 将全量空间事件交给 BattleAudio（CC0 真实采样 + BiquadFilter 空气吸收 + StereoPanner），
            // 同时由 WarAcousticsLayer 叠加低频炮雷下潜、山谷回响及克苏鲁波动音效
            if (sampleBacked) {
                this.audio.play(w.events, ear);
            } else {
                const baseEvents = w.events.filter(e => !(e.type === 'fire' && e.explosive) && e.type !== 'burst' && e.type !== 'impact' && e.type !== 'bounce');
                if (baseEvents.length) this.audio.play(baseEvents, ear);
            }
            this.acoustics.process(w.events, ear, sampleBacked);
            this.activity += w.events.filter(e => e.type === 'fire' || e.type === 'impact' || e.type === 'burst').length;
        }
        if (w.tick % 10 === 0 && ear.distance < 300) {
            const horse = w.companies.find(
                c => c.alive && c.kind === 'cuirassier' && Math.hypot(c.vx, c.vy) > 5 && Math.hypot(c.x - ear.x, c.y - ear.y) < 600,
            );
            if (horse) this.audio.play([{ type: 'hoof', x: horse.x, y: horse.y }], ear);
        }
        if (w.tick % 30 === 0) {
            for (const c of w.companies) {
                if (c.kind === 'cuirassier' && c.order === 'charge' && w.tick - c.chargeAt < 30) {
                    this.audio.play([{ type: 'horn', x: c.x, y: c.y }], ear);
                }
            }
        }
    }

    update(dt: number, paused: boolean, world?: SimWorld) {
        this.activity *= Math.exp(-dt * 2);
        const ear = this.arena.cameraInfo;
        this.audio.updateListener(ear);
        this.audio.environment(ear.distance, paused || document.hidden ? 0 : this.activity);
        if (!this.unlocked) return;
        this.acoustics.syncGain(this.audio.muted || document.hidden, this.audio.hasLoadedSamples);
        let phase: BattlePhase = 'battle';
        let winner: Faction | null = null;
        if (world) {
            winner = world.winner;
            if (world.hasEldritch && this.audio.march.mode !== 'off') {
                if (this.trackBadge.dataset.eldritch !== '1') {
                    this.trackBadge.dataset.eldritch = '1';
                    this.trackBadge.textContent = '♪ 渊·圣但尼血月哀歌';
                    this.trackBadge.className = 'music-track f0';
                    this.trackBadge.title = 'Saint-Denis 地下圣室暗黑低频防线曲';
                }
            } else if (this.trackBadge.dataset.eldritch === '1') {
                this.trackBadge.dataset.eldritch = '0';
                const t = this.audio.march.currentTrack;
                this.trackBadge.textContent = this.audio.march.mode === 'off' ? '已静音' : `♪ ${t.faction ? '联' : '法'}·${t.title}`;
            }
            if (winner !== null) phase = 'victory';
            else if (world.tick < world.deployEnd) phase = 'march';
            else if (world.companies.some(c => c.alive && (c.order === 'charge' || c.assaultStage === 'rush' || c.assaultStage === 'melee')))
                phase = 'assault';
        }
        this.audio.updateMusic(paused || document.hidden, phase, winner);
    }
}
