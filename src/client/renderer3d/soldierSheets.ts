import type { LoadingProgress } from '../ui/loadingProgress';
import * as T from 'three';
import { bake } from '../spriteBaker';
import { kinds, type Faction, type Kind } from '../../sim/arenaTypes';
import { POSE_META, type HDTransition, type Motion } from '../../sim/poses';

export type { Motion };
export type Tile = [number, number, number, number, number, number] | [number, number, number, number, number, number, number];
interface Group {
    f: Faction;
    kind: Kind;
    role: number;
    label: string;
    frames: number[];
}
interface PageSpec {
    file: string;
    width: number;
    height: number;
}
export type HDClips = Partial<Record<HDTransition, { count: number; frames: number[] }>>;
interface FaceRow { frames: number[] }
interface Manifest {
    hd76?: boolean; pixelScale?: number; hd76Meta?: { hd76: boolean; pixelScale: number; faceVariants?: string; transitions?: string };
    version: number;
    width: number;
    height: number;
    pages?: PageSpec[];
    motions: Motion[];
    counts: number[];
    tiles: Tile[];
    groups: Group[];
}
export interface Sheet {
    image: CanvasImageSource;
    tex: T.Texture;
    data: Manifest;
    groups: Map<string, Group>;
    offsets: Record<string, number>;
    counts: Record<string, number>;
    fallback: boolean;
    faceVariants?: Record<string, FaceRow[]>;
    transitions?: Record<string, HDClips[]>;
}

let shared: Promise<Sheet> | undefined;
let current: Sheet | undefined;

export const groupKey = (f: number, k: Kind, r: number) => f + '/' + k + '/' + r;

function sheet(tex: T.Texture, data: Manifest, fallback: boolean): Sheet {
    const offsets: Record<string, number> = {};
    const counts: Record<string, number> = {};
    let base = 0;
    data.motions.forEach((a, i) => {
        offsets[a] = base;
        counts[a] = data.counts[i];
        base += counts[a] * 4;
    });
    const groups = new Map(data.groups.map(g => [groupKey(g.f, g.kind, g.role), g]));
    const image = tex.image as HTMLCanvasElement | HTMLImageElement;
    if (
        (data.version !== 1 && data.version !== 2) ||
        data.groups.some(g => g.frames.length !== base) ||
        image.width !== data.width ||
        image.height !== data.height
    ) {
        throw Error('角色图集版本或尺寸不符');
    }
    tex.minFilter = tex.magFilter = T.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = T.SRGBColorSpace;
    return { tex, image, data, offsets, counts, groups, fallback };
}

/** 若 manifest 包含多页纹理，拼合为垂直堆叠图集并归一化 tile 坐标（向下兼容单 InstancedMesh）。 */
function combinePages(images: HTMLImageElement[], data: Manifest, limit: number): { tex: T.Texture; manifest: Manifest } {
    const w = Math.max(...images.map(im => im.width));
    const h = images.reduce((sum, im) => sum + im.height, 0);
    if (w > limit || h > limit) throw Error(`Soldier texture ${w}x${h} exceeds ${limit}`);
    if (data.pages && images.some((im,i) => im.width !== data.pages![i].width || im.height !== data.pages![i].height)) {
        throw Error('Soldier page size mismatch');
    }
    if (images.length === 1) {
        const tex = new T.Texture(images[0]);
        tex.needsUpdate = true;
        return { tex, manifest: data };
    }
    const width = Math.max(...images.map(im => im.width));
    const yOffsets: number[] = [];
    let totalH = 0;
    for (const im of images) {
        yOffsets.push(totalH);
        totalH += im.height;
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = totalH;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    images.forEach((im, idx) => ctx.drawImage(im, 0, yOffsets[idx]));
    const tiles: Tile[] = data.tiles.map(t => {
        const pageIdx = t.length >= 7 ? (t[6] as number) : 0;
        return [t[0], t[1] + (yOffsets[pageIdx] ?? 0), t[2], t[3], t[4], t[5]];
    });
    const merged: Manifest = { ...data, width, height: totalH, tiles };
    return { tex: new T.CanvasTexture(canvas), manifest: merged };
}

const roles: Record<Kind, number[]> = {
    line_infantry: [0, 1, 2, 3],
    guard_grenadier: [0, 1, 3],
    cuirassier: [0, 1, 2, 3, 4, 5],
    field_cannon: [0, 1, 3],
    bannerman: [0, 1, 2],
};

const FALLBACK_MOTIONS: Motion[] = [
    'stand',
    'march',
    'run',
    'retreat',
    'flee',
    'present',
    'aim',
    'fire',
    'lower',
    'load',
    'kneel',
    'kneelAim',
    'kneelFire',
    'kneelLoad',
    'charge',
    'thrust',
    'parry',
    'recoil',
    'knocked',
    'down',
    'getup',
    'command',
    'die',
    'dieForward',
    'dieKneel',
];

/** 增强版程序像素兜底图集：100% 整数最近邻绘制（无非整数缩放/无压扁假跪/无旋转假死），覆盖全部 25 项步兵动作！ */
function fallbackSheet(): Sheet {
    const counts = FALLBACK_MOTIONS.map(m => POSE_META[m].frames);
    const cols = 48;
    const cw = 72;
    const ch = 62;
    const foot = 46;
    const footGroup = (k: Kind) => k === 'line_infantry' || k === 'guard_grenadier' || k === 'bannerman';
    const canonical = (k: Kind, m: Motion): Motion => {
        if (!footGroup(k)) {
            if (m === 'present' || m === 'lower' || m === 'fire' || m === 'kneel' || m === 'kneelAim' || m === 'kneelFire' || m === 'kneelLoad' || m === 'parry' || m === 'command' || m === 'knocked' || m === 'down' || m === 'getup') {
                return 'stand';
            }
            if (m === 'dieForward' || m === 'dieKneel') return 'die';
        }
        return m;
    };

    const uniqueKeys: Array<[Faction, Kind, number, Motion, number]> = [];
    const cells = new Map<string, number>();
    const cellKey = (f: Faction, k: Kind, role: number, m: Motion, fr: number) => [f, k, role, m, fr].join('/');

    for (const f of [0, 1] as const) {
        for (const k of kinds) {
            for (const role of roles[k]) {
                for (let mi = 0; mi < FALLBACK_MOTIONS.length; mi++) {
                    const m = canonical(k, FALLBACK_MOTIONS[mi]);
                    const n = POSE_META[m].frames;
                    for (let fr = 0; fr < n; fr++) {
                        const ck = cellKey(f, k, role, m, fr);
                        if (!cells.has(ck)) {
                            cells.set(ck, uniqueKeys.length);
                            uniqueKeys.push([f, k, role, m, fr]);
                        }
                    }
                }
            }
        }
    }

    const canvas = document.createElement('canvas');
    canvas.width = cols * cw;
    canvas.height = Math.ceil(uniqueKeys.length / cols) * ch;
    const c = canvas.getContext('2d')!;
    c.imageSmoothingEnabled = false;

    const tiles: Tile[] = [];
    for (let i = 0; i < uniqueKeys.length; i++) {
        const [f, k, role, motion, fr] = uniqueKeys[i];
        const b = bake(k, f, motion, 0, fr, role, 3, false, motion === 'flee');
        const x = (i % cols) * cw;
        const y = Math.floor(i / cols) * ch;
        c.save();
        c.beginPath();
        c.rect(x, y, cw, ch);
        c.clip();
        const drawX = Math.round(x + cw / 2 - b.footX);
        const drawY = Math.round(y + foot - b.footY);
        c.drawImage(b.art, drawX, drawY);
        c.restore();
        tiles.push([x, y, cw, ch, Math.floor(cw / 2), foot]);
    }

    const groups: Group[] = [];
    for (const f of [0, 1] as const) {
        for (const k of kinds) {
            for (const role of roles[k]) {
                const frames: number[] = [];
                FALLBACK_MOTIONS.forEach((motion, mi) => {
                    const eff = canonical(k, motion);
                    const effCount = POSE_META[eff].frames;
                    for (let fr = 0; fr < counts[mi]; fr++) {
                        const idx = cells.get(cellKey(f, k, role, eff, fr % effCount))!;
                        frames.push(idx, idx, idx, idx);
                    }
                });
                groups.push({ f, kind: k, role, label: k + ' ' + role, frames });
            }
        }
    }

    return sheet(
        new T.CanvasTexture(canvas),
        { version: 1, width: canvas.width, height: canvas.height, motions: FALLBACK_MOTIONS, counts, tiles, groups },
        true,
    );
}

function loadImage(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = err => reject(err);
        img.src = url;
    });
}

/** 方案 A：默认优先加载 4 朝向烘焙图集（regiments.json + regiments.png），?sprites=legacy 或缺图时无缝降级至增强版程序兜底轨！ */
async function readArt<T>(file: string): Promise<T> {
    const response = await fetch('./art/soldiers/' + file);
    if (!response.ok) throw Error(String(response.status));
    return response.json();
}

async function loadHDManifest(file: string, limit: number, onProgress?: LoadingProgress): Promise<Sheet> {
    const data = await readArt<Manifest>(file);
    onProgress?.(0.12, '各团兵籍册已校读');
    const pages = data.pages?.length ? data.pages : [{file: 'regiments.png', width: data.width, height: data.height}];
    if (pages[0].width !== data.width || pages[0].height !== data.height ||
        Math.max(...pages.map(p => p.width)) > limit || pages.reduce((sum,p) => sum+p.height,0) > limit) {
        throw Error('Soldier pages exceed device limits or page zero differs');
    }
    let loaded = 0;
    const images = await Promise.all(pages.map(async p => {
        const image = await loadImage('./art/soldiers/' + p.file);
        loaded++;
        onProgress?.(0.12 + 0.58 * loaded / pages.length, `正在裱装士兵图版 (${loaded}/${pages.length})`);
        return image;
    }));
    const { tex, manifest } = combinePages(images, data, limit);
    const result = sheet(tex, manifest, false);
    onProgress?.(0.8, '士兵图版已拼合');
    const meta = data.hd76Meta;
    if (meta?.faceVariants && meta.transitions) {
        let extras = 0;
        const readExtra = async <T>(name: string, label: string) => {
            const data = await readArt<T>(name);
            onProgress?.(0.8 + 0.09 * ++extras, label);
            return data;
        };
        const [faces, clips] = await Promise.all([
            readExtra<{groups: Record<string, FaceRow[]>}>(meta.faceVariants, '各团面貌变体已装订'),
            readExtra<{groups: Record<string, HDClips[]>}>(meta.transitions, '姿态衔接图版已装订'),
        ]);
        result.faceVariants = faces.groups;
        result.transitions = clips.groups;
    }
    return result;
}

const listeners = new Set<LoadingProgress>();
let sheetFraction = 0;
let sheetLabel = '正在调阅兵籍册';
function reportSheet(fraction: number, label: string) {
    sheetFraction = Math.max(sheetFraction, fraction);
    sheetLabel = label;
    for (const listener of listeners) listener(sheetFraction, label);
}

export function loadSoldiers(limit = 4096, onProgress?: LoadingProgress) {
    if (onProgress) {
        onProgress(sheetFraction, sheetLabel);
        if (!current) listeners.add(onProgress);
    }
    if (!shared) {
        shared = (async () => {
            const param = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('sprites') : null;
            if (param === 'legacy' || param === 'fallback') {
                current = fallbackSheet();
                return current;
            }
            const faces = new URLSearchParams(location.search).get('faces') === '1';
            for (const file of faces ? ['regiments_multiface.json', 'regiments.json'] : ['regiments.json']) {
                try {
                    current = await loadHDManifest(file, limit, reportSheet);
                    return current;
                } catch (error) {
                    console.warn(file, error);
                }
            }
            current = fallbackSheet();
            return current;
        })().then(result => {
            reportSheet(1, result.fallback ? '备用兵员图版已就绪' : '各团兵籍与图版已就绪');
            return result;
        }).catch(error => {
            shared = undefined;
            sheetFraction = 0;
            throw error;
        }).finally(() => listeners.clear());
    }
    return shared;
}

export function atlasPreview() {
    if (!current) throw Error('角色图集正在载入');
    const { data, image, counts, offsets } = current;
    const hd = data.hd76Meta?.hd76;
    const w = hd ? 120 : current.fallback ? 72 : 60;
    const h = hd ? 128 : current.fallback ? 62 : 56;
    const label = 150;
    const canvas = document.createElement('canvas');
    canvas.width = label + data.motions.length * 4 * w;
    canvas.height = 78 + data.groups.length * h;
    const c = canvas.getContext('2d')!;
    c.imageSmoothingEnabled = false;
    c.fillStyle = '#272e33';
    c.fillRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = '#f4e9cd';
    c.font = 'bold 17px sans-serif';
    c.fillText('1815 · 角色全动作图鉴', 10, 24);
    data.motions.forEach((a, i) => {
        const x = label + i * 4 * w;
        c.fillStyle = '#d5bc80';
        c.font = 'bold 13px sans-serif';
        c.fillText(POSE_META[a]?.label ?? a, x + 6, 28);
        c.font = '12px sans-serif';
        ['侧右', '侧左', '斜前', '斜后'].forEach((t, d) => c.fillText(t, x + d * w + 12, 56));
    });
    data.groups.forEach((g, j) => {
        const y = 78 + j * h;
        c.fillStyle = j % 2 ? '#303a3d' : '#343d40';
        c.fillRect(0, y, canvas.width, h - 1);
        c.fillStyle = g.f ? '#ffc5ae' : '#b2d5f1';
        c.font = '13px sans-serif';
        c.fillText((g.f ? '联军' : '法军') + ' · ' + g.label, 9, y + 32);
        data.motions.forEach((a, i) => {
            const cnt = counts[a] ?? 1;
            const fr = a === 'die' || a === 'dieForward' || a === 'dieKneel' ? cnt - 1 : Math.floor(cnt / 2);
            for (let d = 0; d < 4; d++) {
                const index = g.frames[offsets[a] + fr * 4 + d];
                const [sx, sy, sw, sh, fx, fy] = data.tiles[index];
                c.save();
                c.translate(label + (i * 4 + d + 0.5) * w, y + (hd ? 114 : current!.fallback ? 48 : 46));
                if (current!.fallback && d === 1) c.scale(-1, 1);
                if (hd) {
                    const zoom = Math.min(1, (w / 2 - 2) / Math.max(1, fx, sw - fx), 112 / Math.max(1, fy));
                    c.scale(zoom, zoom);
                }
                c.drawImage(image, sx, sy, sw, sh, -fx, -fy, sw, sh);
                c.restore();
            }
        });
    });
    return canvas;
}
