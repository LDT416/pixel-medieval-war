import type { Faction, SimEvent } from '../sim/types';
import { MarchMusic, type BattlePhase, type MarchTrack, type MusicMode } from './marchMusic';
import { computeSpatialAcoustic, type AcousticCategory, type AudioListener } from './spatialAudio';

type SoundEvent = {
    type: SimEvent['type'] | 'bounce' | 'hoof' | 'tileImpact' | 'shell' | 'burst' | 'eldritchWave' | 'dust';
    x: number;
    y: number;
    kind?: string;
    explosive?: boolean;
};

type SampleGroup =
    | 'cannon_fire'
    | 'cannon_impact'
    | 'distant_boom'
    | 'musket'
    | 'melee'
    | 'bounce'
    | 'hit'
    | 'hoof'
    | 'drum';

const SAMPLE_URLS: Record<SampleGroup, readonly string[]> = {
    cannon_fire: [
        './sfx/cannon_fire_01.mp3',
        './sfx/cannon_fire_02.mp3',
        './sfx/cannon_fire_03.mp3',
        './sfx/cannon_fire_04.mp3',
        './sfx/cannon_fire_05.mp3',
    ],
    cannon_impact: [
        './sfx/cannon_impact_01.mp3',
        './sfx/cannon_impact_02.mp3',
        './sfx/cannon_impact_03.mp3',
        './sfx/cannon_impact_04.mp3',
    ],
    distant_boom: [
        './sfx/distant_boom_01.mp3',
        './sfx/distant_boom_02.mp3',
    ],
    musket: [
        './sfx/musket_01.mp3',
        './sfx/musket_02.mp3',
        './sfx/musket_03.mp3',
        './sfx/musket_04.mp3',
    ],
    melee: [
        './sfx/melee_01.mp3',
        './sfx/melee_02.mp3',
        './sfx/melee_03.mp3',
    ],
    bounce: ['./sfx/bounce_01.mp3'],
    hit: ['./sfx/hit_01.mp3'],
    hoof: ['./sfx/hoof_01.mp3', './sfx/hoof_02.mp3'],
    drum: ['./sfx/drum_01.mp3', './sfx/drum_02.mp3'],
};

interface ActiveVoice {
    x: number;
    y: number;
    category: AcousticCategory;
    baseGain: number;
    extraLowpassScale: number;
    filter: BiquadFilterNode;
    gain: GainNode;
    panner?: StereoPannerNode;
}

const MAX_VOICES = 20;

function preferredVolume(): number {
    if (typeof localStorage === 'undefined') return 0.8;
    const raw = Number(localStorage.getItem('1815-volume') ?? 80);
    return Number.isFinite(raw) ? Math.max(0, Math.min(1, raw / 100)) : 0.8;
}

export class BattleAudio {
    muted = false;
    private ctx?: AudioContext;
    private bus?: GainNode;
    private sfxBus?: GainNode;
    private musicBus?: GainNode;
    private musicFilter?: BiquadFilterNode;
    private ambience?: GainNode;
    private ambienceFilter?: BiquadFilterNode;
    private noise?: AudioBuffer;
    private voices = 0;
    private activeVoices = new Set<ActiveVoice>();
    private last = new Map<string, number>();
    private samples = new Map<SampleGroup, AudioBuffer[]>();
    private loadingSamples = false;
    private drums = 0;
    private lastListener?: AudioListener;
    readonly march = new MarchMusic();

    get signalCount() { return this.drums; }
    get hasLoadedSamples() { return this.samples.size > 0; }

    setMuted(muted: boolean) {
        this.muted = muted;
        if (this.bus && this.ctx) {
            this.bus.gain.setTargetAtTime(muted ? 0 : 0.48 * preferredVolume(), this.ctx.currentTime, 0.03);
        }
    }

    setMusicMode(mode: MusicMode) {
        this.march.setMode(mode);
    }

    onBattleStart(betSide: Faction | -1) {
        this.march.onBattleStart(betSide);
    }

    nextTrack() {
        this.march.nextTrack();
    }

    onTrackChange(cb: (track: MarchTrack) => void) {
        this.march.onTrackChange(cb);
    }

    updateMusic(paused: boolean, phase: BattlePhase, winner: Faction | null) {
        this.march.update(paused, phase, winner, this.muted);
    }

    /** 实时跟随相机平移与滚轮缩放，平滑更新所有活跃声源的清晰/模糊度与响度。 */
    updateListener(listener: AudioListener) {
        this.lastListener = listener;
        const a = this.ctx;
        if (!a || this.muted || a.state !== 'running') return;
        const now = a.currentTime;

        // 实时更新仍在播放的长尾炮声/爆炸声/枪声的响度、低通模糊与左右声像
        for (const v of this.activeVoices) {
            const sp = computeSpatialAcoustic(v.category, v.x, v.y, listener);
            const targetGain = sp.audible ? Math.max(0.0008, sp.gain * v.baseGain) : 0.0005;
            const targetHz = Math.max(180, sp.lowpassHz * v.extraLowpassScale);
            v.filter.frequency.setTargetAtTime(targetHz, now, 0.065);
            v.gain.gain.setTargetAtTime(targetGain, now, 0.065);
            if (v.panner) v.panner.pan.setTargetAtTime(sp.pan, now, 0.065);
        }

        // 军乐总线的轻微远近空气感（拉近通透，极高空柔和但不失真）
        if (this.musicFilter) {
            const zoomT = Math.min(1, Math.max(0, (listener.distance - 90) / 720));
            const musicHz = 18000 * Math.pow(2800 / 18000, zoomT);
            this.musicFilter.frequency.setTargetAtTime(musicHz, now, 0.12);
        }
    }

    environment(distance: number, intensity: number) {
        if (!this.ctx || !this.ambience || !this.ambienceFilter) return;
        const now = this.ctx.currentTime;
        const zoomT = Math.min(1, Math.max(0, (distance - 110) / 620));
        // 拉远时呈现隐约闷沉的战场隆隆声，拉近时环境噪声退让给清晰的近场枪炮声
        const level = zoomT * Math.min(0.16, intensity * 0.014);
        const cutoff = 420 * Math.pow(170 / 420, zoomT);
        this.ambience.gain.setTargetAtTime(level, now, 0.3);
        this.ambienceFilter.frequency.setTargetAtTime(cutoff, now, 0.25);
    }

    unlock() {
        if (!this.ctx) {
            const a = this.ctx = new AudioContext();
            const master = this.bus = a.createGain();
            const sfx = this.sfxBus = a.createGain();
            const lim = a.createDynamicsCompressor();
            lim.threshold.value = -10;
            lim.knee.value = 14;
            lim.ratio.value = 6;
            lim.attack.value = 0.004;
            lim.release.value = 0.18;

            master.gain.value = this.muted ? 0 : 0.48 * preferredVolume();
            sfx.gain.value = 1.0;

            this.musicBus = a.createGain();
            this.musicBus.gain.value = 0.48;
            this.musicFilter = a.createBiquadFilter();
            this.musicFilter.type = 'lowpass';
            this.musicFilter.frequency.value = 18000;
            this.musicBus.connect(this.musicFilter);
            this.musicFilter.connect(master);

            sfx.connect(master);
            master.connect(lim);
            lim.connect(a.destination);

            this.noise = a.createBuffer(1, a.sampleRate * 0.8, a.sampleRate);
            const data = this.noise.getChannelData(0);
            for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

            const bed = a.createBufferSource();
            const filter = this.ambienceFilter = a.createBiquadFilter();
            bed.buffer = this.noise;
            bed.loop = true;
            filter.type = 'lowpass';
            filter.frequency.value = 340;
            this.ambience = a.createGain();
            this.ambience.gain.value = 0;
            bed.connect(filter);
            filter.connect(this.ambience);
            this.ambience.connect(master);
            bed.start();

            this.march.init(a, this.musicBus, this.noise);
            void this.preloadSamples(a);
        }
        if (this.ctx.state === 'suspended') {
            void this.ctx.resume();
        }
    }

    private async preloadSamples(a: AudioContext) {
        if (this.loadingSamples || typeof fetch === 'undefined') return;
        // 单文件离线直接以 file:// 打开时跳过 fetch，避免控制台 CORS 报错并立即使用 Web Audio 合成兜底
        if (typeof location !== 'undefined' && location.protocol === 'file:') return;
        this.loadingSamples = true;
        const entries = Object.entries(SAMPLE_URLS) as [SampleGroup, readonly string[]][];
        await Promise.all(
            entries.map(async ([group, urls]) => {
                const decoded: AudioBuffer[] = [];
                await Promise.all(
                    urls.map(async url => {
                        try {
                            const res = await fetch(url);
                            if (!res.ok) return;
                            const raw = await res.arrayBuffer();
                            const buf = await a.decodeAudioData(raw.slice(0));
                            decoded.push(buf);
                        } catch {
                            // 单文件缺失时静默跳过，自动降级至程序化合成兜底
                        }
                    })
                );
                if (decoded.length) this.samples.set(group, decoded);
            })
        );
    }

    private pickSample(group: SampleGroup): AudioBuffer | null {
        const list = this.samples.get(group);
        if (!list || !list.length) return null;
        return list[Math.floor(Math.random() * list.length)];
    }

    private classifyEvent(e: SoundEvent): {
        key: string;
        category: AcousticCategory;
        sampleGroup?: SampleGroup;
        baseGain: number;
        rateJitter: number;
        minGap: number;
        isVolley?: boolean;
        isCannonFire?: boolean;
        isImpact?: boolean;
    } | null {
        const key = e.type === 'fire' ? (e.kind ?? '') : e.type;
        if (!key) return null;

        if (key === 'field_cannon' || key === 'shell' || key === 'collapse' || (e.type === 'fire' && e.explosive)) {
            return {
                key: 'field_cannon',
                category: 'cannon',
                sampleGroup: 'cannon_fire',
                baseGain: 0.96,
                rateJitter: 0.08,
                minGap: 0.11,
                isCannonFire: true,
            };
        }
        if (key === 'impact' || key === 'burst' || key === 'tileImpact') {
            return {
                key: 'impact',
                category: 'impact',
                sampleGroup: 'cannon_impact',
                baseGain: 0.88,
                rateJitter: 0.10,
                minGap: 0.10,
                isImpact: true,
            };
        }
        if (key === 'line_infantry' || key === 'guard_grenadier') {
            return {
                key,
                category: 'musket',
                sampleGroup: 'musket',
                baseGain: 0.56,
                rateJitter: 0.11,
                minGap: 0.032,
                isVolley: true,
            };
        }
        if (key === 'drum') {
            return {
                key: 'drum',
                category: 'music',
                sampleGroup: 'drum',
                baseGain: 0.62,
                rateJitter: 0.06,
                minGap: 0.09,
            };
        }
        if (key === 'horn') {
            return {
                key: 'horn',
                category: 'music',
                baseGain: 0.55,
                rateJitter: 0.03,
                minGap: 0.45,
            };
        }
        if (key === 'slash' || key === 'block') {
            return {
                key: 'melee',
                category: 'detail',
                sampleGroup: 'melee',
                baseGain: 0.36,
                rateJitter: 0.14,
                minGap: 0.075,
            };
        }
        if (key === 'bounce') {
            return {
                key: 'bounce',
                category: 'detail',
                sampleGroup: 'bounce',
                baseGain: 0.44,
                rateJitter: 0.12,
                minGap: 0.09,
            };
        }
        if (key === 'hit' || key === 'death') {
            return {
                key,
                category: 'detail',
                sampleGroup: 'hit',
                baseGain: key === 'death' ? 0.24 : 0.20,
                rateJitter: 0.16,
                minGap: 0.075,
            };
        }
        if (key === 'hoof') {
            return {
                key: 'hoof',
                category: 'detail',
                sampleGroup: 'hoof',
                baseGain: 0.30,
                rateJitter: 0.14,
                minGap: 0.10,
            };
        }
        return null;
    }

    play(events: readonly SoundEvent[], listener?: AudioListener) {
        const a = this.ctx;
        if (!a || !this.sfxBus || this.muted || a.state !== 'running') return;
        const ear = listener ?? this.lastListener;
        if (listener) this.lastListener = listener;

        // 优先为离镜头更近的声源分配并发声道（避免远处杂音挤占眼前排枪/重炮）
        const ordered = ear && events.length > 1
            ? [...events].sort((u, v) => {
                const du = (u.x - ear.x) ** 2 + (u.y - ear.y) ** 2;
                const dv = (v.x - ear.x) ** 2 + (v.y - ear.y) ** 2;
                return du - dv;
            })
            : events;

        const volleyLayers = new Map<string, number>();
        const now = a.currentTime;

        for (const e of ordered) {
            const spec = this.classifyEvent(e);
            if (!spec) continue;
            if (this.voices >= MAX_VOICES && spec.key !== 'drum' && !spec.isCannonFire) continue;

            const sp = computeSpatialAcoustic(spec.category, e.x, e.y, ear);
            if (!sp.audible) continue;

            const layer = spec.isVolley ? (volleyLayers.get(spec.key) ?? 0) : 0;
            if (spec.isVolley) {
                if (layer >= 6) continue;
                if (layer === 0 && now - (this.last.get(spec.key) ?? -1) < spec.minGap) continue;
                volleyLayers.set(spec.key, layer + 1);
            } else if (now - (this.last.get(spec.key) ?? -1) < spec.minGap) {
                continue;
            }
            this.last.set(spec.key, now);

            // 排枪微错峰齐鸣（制造几十支滑膛枪轰隆-噼啪的真实阵型层次感）
            const startAt = spec.isVolley ? now + layer * 0.014 + Math.random() * 0.018 : now;
            const layerAtten = spec.isVolley ? 1 / Math.sqrt(1 + layer * 0.45) : 1;
            const finalBaseGain = spec.baseGain * layerAtten;

            // 远距离重炮/爆炸自动切入或叠加远方闷雷采样，增强纵深模糊感
            let chosenBuf = spec.sampleGroup ? this.pickSample(spec.sampleGroup) : null;
            let extraLowpassScale = 1.0;
            if ((spec.isCannonFire || spec.isImpact) && sp.distantMix > 0.55) {
                const farBuf = this.pickSample('distant_boom');
                if (farBuf) {
                    chosenBuf = farBuf;
                    extraLowpassScale = 0.85;
                }
            }

            if (chosenBuf) {
                this.playSampleVoice(a, chosenBuf, {
                    x: e.x,
                    y: e.y,
                    category: spec.category,
                    baseGain: finalBaseGain,
                    gain: sp.gain * finalBaseGain,
                    lowpassHz: sp.lowpassHz * extraLowpassScale,
                    extraLowpassScale,
                    pan: sp.pan,
                    startAt,
                    rate: 1 + (Math.random() * 2 - 1) * spec.rateJitter,
                    isDrum: spec.key === 'drum',
                });
                // 中远距炮击叠加一层轻柔的远方闷雷尾音
                if ((spec.isCannonFire || spec.isImpact) && sp.distantMix > 0.22 && sp.distantMix <= 0.55 && this.voices < MAX_VOICES) {
                    const farBuf = this.pickSample('distant_boom');
                    if (farBuf) {
                        const tailBase = finalBaseGain * sp.distantMix * 0.65;
                        this.playSampleVoice(a, farBuf, {
                            x: e.x,
                            y: e.y,
                            category: spec.category,
                            baseGain: tailBase,
                            gain: sp.gain * tailBase,
                            lowpassHz: Math.min(sp.lowpassHz, 950),
                            extraLowpassScale: 0.72,
                            pan: sp.pan,
                            startAt: startAt + 0.04,
                            rate: 0.92 + Math.random() * 0.14,
                            isDrum: false,
                        });
                    }
                }
            } else {
                this.playSynthFallback(a, spec.key, spec.category, e.x, e.y, sp, finalBaseGain, startAt);
            }

            // 近中景重炮附带炮弹破空呼啸（Incoming Shell Whistle），随距离衰减与变糊
            if (spec.isCannonFire && sp.gain > 0.14 && sp.blurT < 0.72 && this.voices < MAX_VOICES) {
                this.playShellWhistle(a, sp, now);
            }
        }
    }

    private createSpatialChain(a: AudioContext, lowpassHz: number, pan: number, gainValue: number, startAt: number) {
        const filter = a.createBiquadFilter();
        filter.type = 'lowpass';
        filter.Q.value = 0.65;
        filter.frequency.setValueAtTime(Math.max(180, Math.min(20000, lowpassHz)), startAt);

        const gain = a.createGain();
        gain.gain.setValueAtTime(Math.max(0.0008, gainValue), startAt);

        let panner: StereoPannerNode | undefined;
        if (typeof a.createStereoPanner === 'function') {
            panner = a.createStereoPanner();
            panner.pan.setValueAtTime(pan, startAt);
            filter.connect(panner);
            panner.connect(gain);
        } else {
            filter.connect(gain);
        }
        gain.connect(this.sfxBus!);
        return { filter, gain, panner };
    }

    private playSampleVoice(
        a: AudioContext,
        buffer: AudioBuffer,
        opts: {
            x: number;
            y: number;
            category: AcousticCategory;
            baseGain: number;
            gain: number;
            lowpassHz: number;
            extraLowpassScale: number;
            pan: number;
            startAt: number;
            rate: number;
            isDrum: boolean;
        }
    ) {
        const src = a.createBufferSource();
        src.buffer = buffer;
        src.playbackRate.setValueAtTime(opts.rate, opts.startAt);

        const { filter, gain, panner } = this.createSpatialChain(a, opts.lowpassHz, opts.pan, opts.gain, opts.startAt);
        src.connect(filter);

        const record: ActiveVoice = {
            x: opts.x,
            y: opts.y,
            category: opts.category,
            baseGain: opts.baseGain,
            extraLowpassScale: opts.extraLowpassScale,
            filter,
            gain,
            panner,
        };
        this.activeVoices.add(record);
        this.voices++;
        if (opts.isDrum) this.drums++;

        src.onended = () => {
            this.voices = Math.max(0, this.voices - 1);
            this.activeVoices.delete(record);
            src.disconnect();
            filter.disconnect();
            if (panner) panner.disconnect();
            gain.disconnect();
        };
        src.start(opts.startAt);
    }

    private playSynthFallback(
        a: AudioContext,
        key: string,
        category: AcousticCategory,
        x: number,
        y: number,
        sp: ReturnType<typeof computeSpatialAcoustic>,
        baseGain: number,
        startAt: number
    ) {
        const heavy = category === 'cannon' || category === 'impact';
        const gun = category === 'musket';
        const isHorn = key === 'horn';
        const isDrum = key === 'drum';
        const isMetal = key === 'melee';
        const isHoof = key === 'hoof';
        const dur = isHorn ? 0.65 : isDrum ? 0.28 : heavy ? 0.48 : gun ? 0.20 : 0.11;

        let src: AudioBufferSourceNode | OscillatorNode;
        if (isHoof || isHorn || isDrum || isMetal || category === 'detail') {
            const osc = a.createOscillator();
            osc.type = isHorn ? 'sawtooth' : isMetal ? 'triangle' : 'sine';
            const hz = isHoof ? 72 : isDrum ? 108 : isHorn ? 146.83 : isMetal ? 880 : 120;
            osc.frequency.setValueAtTime(hz, startAt);
            osc.frequency.exponentialRampToValueAtTime(hz * (isHorn ? 1.5 : 0.24), startAt + dur);
            src = osc;
        } else {
            const n = a.createBufferSource();
            n.buffer = this.noise!;
            src = n;
        }

        const startHz = Math.min(sp.lowpassHz, heavy ? 1400 : gun ? 5400 : 2800);
        const { filter, gain, panner } = this.createSpatialChain(a, startHz, sp.pan, sp.gain * baseGain, startAt);
        filter.frequency.exponentialRampToValueAtTime(Math.max(48, Math.min(startHz * 0.45, heavy ? 55 : 320)), startAt + dur);
        gain.gain.exponentialRampToValueAtTime(0.001, startAt + dur);
        src.connect(filter);

        const record: ActiveVoice = {
            x,
            y,
            category,
            baseGain,
            extraLowpassScale: 1,
            filter,
            gain,
            panner,
        };
        this.activeVoices.add(record);
        this.voices++;
        if (isDrum) this.drums++;

        src.onended = () => {
            this.voices = Math.max(0, this.voices - 1);
            this.activeVoices.delete(record);
            src.disconnect();
            filter.disconnect();
            if (panner) panner.disconnect();
            gain.disconnect();
        };
        src.start(startAt);
        src.stop(startAt + dur + 0.015);
    }

    private playShellWhistle(a: AudioContext, sp: ReturnType<typeof computeSpatialAcoustic>, now: number) {
        const w = a.createOscillator();
        w.type = 'sine';
        w.frequency.setValueAtTime(520, now + 0.07);
        w.frequency.exponentialRampToValueAtTime(165, now + 0.44);

        const { filter, gain, panner } = this.createSpatialChain(a, Math.min(sp.lowpassHz, 2400), sp.pan, 0.001, now + 0.07);
        gain.gain.linearRampToValueAtTime(0.075 * sp.gain, now + 0.16);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.44);
        w.connect(filter);
        this.voices++;
        w.onended = () => {
            this.voices = Math.max(0, this.voices - 1);
            w.disconnect();
            filter.disconnect();
            if (panner) panner.disconnect();
            gain.disconnect();
        };
        w.start(now + 0.07);
        w.stop(now + 0.46);
    }
}
