import { battlefieldLandmarks, type Faction, type Kind } from '../sim/types';

export const pixelArt = [
    'cover_1815', 'oak', 'beech', 'spruce', 'bush', 'hedge', 'bridge',
    'starfort', 'barracks', 'farmhouse', 'redoubt',
    'windmill', 'church', 'haystack', 'ruins', 'pond', 'tents', ...battlefieldLandmarks,
] as const;

export function portraitKey(kind: Kind, faction: Faction) {
    if (kind === 'line_infantry') return faction ? 'portrait_line_gb' : 'portrait_line_fr';
    if (kind === 'guard_grenadier') return faction ? 'portrait_guard_grenadier_gb' : 'portrait_guard_grenadier';
    if (kind === 'cuirassier') return faction ? 'portrait_cuirassier_gb' : 'portrait_cuirassier';
    if (kind === 'field_cannon') return faction ? 'portrait_field_cannon_gb' : 'portrait_field_cannon_fr';
    if (kind === 'bannerman') return faction ? 'portrait_band_gb' : 'portrait_band_fr';
    return 'portrait_' + kind;
}

export function artPath(name: string) {
    return './art/' + name + (name.startsWith('px_') ? '.png' : '.webp');
}

const keys = [
    ...pixelArt.map(name => 'px_' + name),
    'portrait_line_fr', 'portrait_line_gb', 'portrait_guard_grenadier',
    'portrait_guard_grenadier_gb', 'portrait_cuirassier', 'portrait_cuirassier_gb',
    'portrait_field_cannon', 'portrait_field_cannon_fr', 'portrait_field_cannon_gb',
    'portrait_band_fr', 'portrait_band_gb', 'portrait_voltigeur'
];
export const artwork = new Map<string, HTMLImageElement>();
export let artRevision = 0;
export const artReady: Promise<void> = Promise.all(keys.map(async key => {
    const img = new Image();
    img.src = artPath(key);
    try {
        await img.decode();
    } catch {
        throw new Error('素材加载失败：' + key);
    }
    artwork.set(key, img);
})).then(() => { artRevision++; });
export const preloaded = artReady;
