import type { LoadingProgress } from '../ui/loadingProgress';
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BiomeId } from '../../sim/maps';
import { Rng } from '../../sim/rng';
import { terrainHeight } from './terrain3d';
import { createPixel3dMaterial, pixelLayer, updatePixel3dAtmosphere } from './pixel3dSceneStyle';
import { Fortifications3d, type FortKind, type FortPlacement } from './fortifications3d';

export type BuildingKind =
    | 'farmhouse'
    | 'townhouse'
    | 'church'
    | 'windmill'
    | 'starfort'
    | 'redoubt'
    | 'barracks'
    | 'ruins'
    | 'fountain'
    | 'cart'
    | 'stall'
    | 'fence3d'
    | 'hedge3d'
    | 'castle_keep'
    | 'curtain_wall'
    | 'bunker';

export interface BuildingPlacement {
    kind: BuildingKind;
    x: number;
    z: number;
    scale?: number;
    yaw?: number;
    flip?: boolean;
    seed?: number;
}

type Kit = 'town' | 'castle';

const TOWN_PARTS = [
    'wall',
    'wall-door',
    'wall-doorway-square',
    'wall-window-stone',
    'wall-wood',
    'wall-wood-window-shutters',
    'wall-wood-door',
    'wall-wood-detail-cross',
    'wall-broken',
    'wall-wood-broken',
    'roof-gable',
    'roof-high-gable',
    'roof-high-gable-end',
    'roof-high-window',
    'roof-high',
    'roof-flat',
    'roof-corner',
    'blade',
    'chimney',
    'windmill',
    'cart',
    'fence',
    'fence-broken',
    'fountain-round-detail',
    'stall-red',
    'hedge',
] as const;

const CASTLE_PARTS = [
    'gate',
    'wall-half',
    'wall-corner',
    'wall-corner-half-tower',
    'tower-hexagon-base',
    'tower-hexagon-top',
    'tower-hexagon-roof',
    'tower-square-base',
    'tower-square-mid-windows',
    'tower-square-top-roof-high',
    'tower-square-roof',
    'flag-banner-long',
] as const;

interface PartPlacement {
    kit: Kit;
    name: string;
    x: number;
    y: number;
    z: number;
    ry?: number;
    rx?: number;
    rz?: number;
    sx?: number;
    sy?: number;
    sz?: number;
}

interface PlinthSpec {
    w: number;
    d: number;
    depth: number;
    topY: number;
    ox?: number;
    oz?: number;
}

interface CompiledPrefab {
    townGeom: T.BufferGeometry | null;
    castleGeom: T.BufferGeometry | null;
    plinthGeom: T.BufferGeometry | null;
    usesRuinsMat?: boolean;
    usesHedgeMat?: boolean;
    footprint?: T.Box3;
    rotorOffset?: T.Vector3;
    rotorScale?: number;
    triangleCount: number;
}

const BIOME_BUILDING_TINT: Record<BiomeId, { town: number; castle: number; ruins: number; plinth: number }> = {
    meadow: { town: 0xeae2d2, castle: 0xe3dcd0, ruins: 0x8f867c, plinth: 0x676156 },
    highland: { town: 0xe7dfd0, castle: 0xdfdad0, ruins: 0x8b8278, plinth: 0x625d54 },
    winter: { town: 0xd3dde8, castle: 0xcfd9e4, ruins: 0x7c848d, plinth: 0x69737e },
    coastal: { town: 0xf4e4c9, castle: 0xefe0c4, ruins: 0x9b8d7a, plinth: 0x7c705d },
    marsh: { town: 0xd5d8c8, castle: 0xcfd3c6, ruins: 0x7c7d73, plinth: 0x575b4f },
    autumn: { town: 0xeedbc2, castle: 0xe5d6c0, ruins: 0x8d7e6f, plinth: 0x655b4f },
    scorched: { town: 0xb9aea2, castle: 0xb2a89e, ruins: 0x6b635b, plinth: 0x4b4640 },
};

/**
 * Normalizes a geometry for clean merging: clones, applies matrix, converts to non-indexed,
 * and keeps the vertex data shared by all parts in the corresponding kit.
 */
function normalizeForMerge(raw: T.BufferGeometry, matrix: T.Matrix4): T.BufferGeometry {
    let g = raw.clone();
    g.applyMatrix4(matrix);
    if (g.index) {
        const nonIdx = g.toNonIndexed();
        g.dispose();
        g = nonIdx;
    }
    if (!g.attributes.normal) {
        g.computeVertexNormals();
    }
    if (!g.attributes.uv) {
        const count = g.attributes.position.count;
        g.setAttribute('uv', new T.BufferAttribute(new Float32Array(count * 2), 2));
    }
    for (const key of Object.keys(g.attributes)) {
        if (key !== 'position' && key !== 'normal' && key !== 'uv' && key !== 'kitPaint') {
            g.deleteAttribute(key);
        }
    }
    return g;
}

function extractGlbGeometry(root: T.Object3D): { geom: T.BufferGeometry | null; map: T.Texture | null } {
    root.updateMatrixWorld(true);
    const parts: T.BufferGeometry[] = [];
    let foundMap: T.Texture | null = null;
    root.traverse(obj => {
        if (!(obj instanceof T.Mesh)) return;
        if (!foundMap) {
            const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
            if (mat && 'map' in mat && mat.map instanceof T.Texture) {
                foundMap = mat.map;
            }
        }
        parts.push(normalizeForMerge(obj.geometry, obj.matrixWorld));
    });
    if (!parts.length) return { geom: null, map: foundMap };
    const merged = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
    if (parts.length > 1) parts.forEach(p => p.dispose());
    if (!merged) return { geom: null, map: foundMap };
    merged.computeBoundingBox();
    return { geom: merged, map: foundMap };
}

/** UV columns identify faces in the original Kenney palette even before its image loads. */
function preparePart(g: T.BufferGeometry, kit: Kit, name: string): T.BufferGeometry {
    const uv = g.getAttribute('uv');
    const paint = new Float32Array(uv.count * 2);
    for (let i = 0; i < uv.count; i++) {
        const column = Math.floor(uv.getX(i) * 16), row = Math.floor(uv.getY(i) * 4);
        let layer = -1;
        if (kit === 'castle') {
            if (row === 2 && name.includes('roof')) layer = pixelLayer.slateRoof;
            else if (name === 'gate' && column === 9) layer = pixelLayer.agedWood;
            else layer = pixelLayer.stoneAshlar;
            if (name === 'tower-square-mid-windows' && column === 1) paint[i * 2 + 1] = 2;
        } else if (name.startsWith('wall')) {
            layer = column === 9 ? pixelLayer.agedWood : column === 15 ? pixelLayer.stoneAshlar : pixelLayer.plasterTimber;
            if (name.includes('door') && column === 11) layer = pixelLayer.agedWood;
        } else if (name.startsWith('roof')) {
            if (column === 1) layer = pixelLayer.terracottaRoof;
            else if (column === 3 && row === 3) layer = pixelLayer.slateRoof;
            else layer = column === 9 ? pixelLayer.agedWood : pixelLayer.plasterTimber;
        } else if (name === 'chimney' || name.startsWith('fountain')) layer = pixelLayer.stoneAshlar;
        else if (name === 'windmill' || name === 'blade') layer = column === 5 ? pixelLayer.plain : pixelLayer.agedWood;
        else if (name === 'cart' || name.startsWith('fence')) layer = pixelLayer.agedWood;
        paint[i * 2] = layer;
    }
    g.setAttribute('kitPaint', new T.BufferAttribute(paint, 2));
    if (name !== 'wall-window-stone' && name !== 'wall-wood-window-shutters') return g;
    // These two source modules have empty apertures. Back the existing mullions with glass.
    const pane = new T.BoxGeometry(.025, .48, name === 'wall-window-stone' ? .14 : .35)
        .translate(.388, .50, 0).toNonIndexed();
    const tag = new Float32Array(pane.getAttribute('position').count * 2);
    for (let i = 0; i < tag.length; i += 2) {
        tag[i] = pixelLayer.plain;
        tag[i + 1] = 2;
    }
    pane.setAttribute('kitPaint', new T.BufferAttribute(tag, 2));
    const merged = mergeGeometries([g, pane], false)!;
    g.dispose();
    pane.dispose();
    return merged;
}

const FORT_KINDS: Partial<Record<BuildingKind, FortKind>> = {
    starfort: 'vauban_starfort', redoubt: 'field_bunker', castle_keep: 'castle_citadel',
    curtain_wall: 'stone_wall_line', bunker: 'field_bunker',
};

/**
 * Helper to place modular Kenney town walls around a wX x dZ unit grid centered at (cx, cz).
 * Each Kenney wall sits on the +X face of its 1x1x1 cell (x in [0.4, 0.5], z in [-0.5, 0.5]).
 */
function pushBoxWalls(
    out: PartPlacement[],
    cx: number,
    cy: number,
    cz: number,
    wX: number,
    dZ: number,
    pick: (side: 'front' | 'back' | 'left' | 'right', idx: number) => string | null,
) {
    const x0 = cx - (wX - 1) * 0.5;
    const z0 = cz - (dZ - 1) * 0.5;
    for (let i = 0; i < wX; i++) {
        const px = x0 + i;
        const front = pick('front', i);
        if (front) out.push({ kit: 'town', name: front, x: px, y: cy, z: z0 + (dZ - 1), ry: -Math.PI / 2 });
        const back = pick('back', i);
        if (back) out.push({ kit: 'town', name: back, x: px, y: cy, z: z0, ry: Math.PI / 2 });
    }
    for (let j = 0; j < dZ; j++) {
        const pz = z0 + j;
        const right = pick('right', j);
        if (right) out.push({ kit: 'town', name: right, x: x0 + (wX - 1), y: cy, z: pz, ry: 0 });
        const left = pick('left', j);
        if (left) out.push({ kit: 'town', name: left, x: x0, y: cy, z: pz, ry: Math.PI });
    }
}

export class Buildings3d {
    readonly group = new T.Group();
    private parts = new Map<string, T.BufferGeometry>();
    private prefabs = new Map<BuildingKind, CompiledPrefab>();
    private rotorGeom: T.BufferGeometry | null = null;
    private townMat: T.MeshStandardMaterial | null = null;
    private castleMat: T.MeshStandardMaterial | null = null;
    private ruinsMat: T.MeshStandardMaterial | null = null;
    private plinthMat: T.MeshStandardMaterial | null = null;
    private hedgeMat: T.MeshStandardMaterial | null = null;
    private waterMat: T.MeshStandardMaterial | null = null;
    private readonly waterGeom = new T.CircleGeometry(1.24, 20).rotateX(-Math.PI / 2);
    private readonly forts: Fortifications3d;
    private biome: BiomeId = 'meadow';
    private blades: { mesh: T.Object3D; speed: number }[] = [];
    private loaded = false;
    private activeDrawCalls = 0;

    constructor(scene: T.Scene) {
        this.group.name = 'Buildings3d';
        scene.add(this.group);
        this.forts = new Fortifications3d(scene);
        this.group.add(this.forts.group);
    }

    get isLoaded(): boolean {
        return this.loaded;
    }

    get drawCallCount(): number {
        return this.activeDrawCalls;
    }

    async load(onProgress?: LoadingProgress): Promise<void> {
        const loader = new GLTFLoader();
        const jobs: { kit: Kit; name: string; url: string }[] = [
            ...TOWN_PARTS.map(name => ({ kit: 'town' as Kit, name, url: `./models/buildings/town/${name}.glb` })),
            ...CASTLE_PARTS.map(name => ({ kit: 'castle' as Kit, name, url: `./models/buildings/castle/${name}.glb` })),
        ];

        let townMap: T.Texture | null = null;
        let castleMap: T.Texture | null = null;
        let done = 0;

        await Promise.all(
            jobs.map(async job => {
                try {
                    const gltf = await loader.loadAsync(job.url);
                    const { geom, map } = extractGlbGeometry(gltf.scene);
                    if (geom) {
                        this.parts.set(`${job.kit}/${job.name}`, preparePart(geom, job.kit, job.name));
                    }
                    if (map) {
                        if (job.kit === 'town' && !townMap) townMap = map;
                        else if (job.kit === 'castle' && !castleMap) castleMap = map;
                        else if (map !== townMap && map !== castleMap) map.dispose();
                    }
                } catch {
                    // Safely tolerate any missing individual GLB module
                } finally {
                    done++;
                    onProgress?.(done / jobs.length, `正在装配 3D 欧陆建筑 (${done}/${jobs.length})`);
                }
            }),
        );

        const texLoader = new T.TextureLoader();
        // Fallback explicit colormap load if no GLB embedded/resolved its map
        const loadFallbackTex = async (url: string): Promise<T.Texture | null> => {
            try {
                const t = await texLoader.loadAsync(url);
                t.flipY = false;
                t.colorSpace = T.SRGBColorSpace;
                return t;
            } catch {
                return null;
            }
        };
        if (!townMap) townMap = await loadFallbackTex('./models/buildings/town/Textures/colormap.png');
        if (!castleMap) castleMap = await loadFallbackTex('./models/buildings/castle/Textures/colormap.png');

        this.townMat = createPixel3dMaterial({ palette: townMap, kenney: true });
        this.castleMat = createPixel3dMaterial({ palette: castleMap, kenney: true, masonry: true });
        this.ruinsMat = createPixel3dMaterial({ palette: townMap, kenney: true });
        this.plinthMat = createPixel3dMaterial({ surface: 'stoneAshlar', density: .68 });
        this.hedgeMat = createPixel3dMaterial({ surface: 'plain', color: 0x516047 });
        this.waterMat = createPixel3dMaterial({ surface: 'plain', color: 0x758e94 });

        this.rotorGeom = this.parts.get('town/windmill') ?? null;

        this.compileAllPrefabs();
        this.loaded = this.prefabs.size > 0;
    }

    private compilePrefab(
        kind: BuildingKind,
        placements: PartPlacement[],
        unitScale: number,
        plinths: PlinthSpec[],
        opts?: { usesRuinsMat?: boolean; usesHedgeMat?: boolean; rotorOffset?: T.Vector3; rotorScale?: number },
    ) {
        const townGeoms: T.BufferGeometry[] = [];
        const castleGeoms: T.BufferGeometry[] = [];
        const plinthGeoms: T.BufferGeometry[] = [];
        const m = new T.Matrix4();
        const pos = new T.Vector3();
        const quat = new T.Quaternion();
        const euler = new T.Euler(0, 0, 0, 'YXZ');
        const scl = new T.Vector3();

        for (const p of placements) {
            const base = this.parts.get(`${p.kit}/${p.name}`);
            if (!base) continue;
            pos.set(p.x * unitScale, p.y * unitScale, p.z * unitScale);
            euler.set(p.rx ?? 0, p.ry ?? 0, p.rz ?? 0, 'YXZ');
            quat.setFromEuler(euler);
            scl.set((p.sx ?? 1) * unitScale, (p.sy ?? 1) * unitScale, (p.sz ?? 1) * unitScale);
            m.compose(pos, quat, scl);
            const transformed = normalizeForMerge(base, m);
            if (kind === 'church' && p.name.startsWith('roof')) {
                const paint = transformed.getAttribute('kitPaint');
                for (let i = 0; i < paint.count; i++) {
                    if (paint.getX(i) === pixelLayer.terracottaRoof) paint.setX(i, pixelLayer.slateRoof);
                }
            }
            if (p.kit === 'town') townGeoms.push(transformed);
            else castleGeoms.push(transformed);
        }

        const footprint = new T.Box3();
        for (const pl of plinths) {
            const h = pl.depth + pl.topY;
            const box = new T.BoxGeometry(pl.w * unitScale, h, pl.d * unitScale);
            pos.set((pl.ox ?? 0) * unitScale, pl.topY - h * 0.5, (pl.oz ?? 0) * unitScale);
            quat.identity();
            scl.set(1, 1, 1);
            m.compose(pos, quat, scl);
            plinthGeoms.push(normalizeForMerge(box, m));
            box.dispose();
            footprint.expandByPoint(new T.Vector3(pos.x - pl.w * unitScale / 2, 0, pos.z - pl.d * unitScale / 2));
            footprint.expandByPoint(new T.Vector3(pos.x + pl.w * unitScale / 2, 0, pos.z + pl.d * unitScale / 2));
        }
        if (!footprint.isEmpty()) {
            footprint.expandByVector(new T.Vector3(.68, 0, .72));
            const center = footprint.getCenter(new T.Vector3()), size = footprint.getSize(new T.Vector3());
            for (const [extra, top, depth] of [[0, -.13, 2.4], [.13, -.025, .22]]) {
                const tier = new T.BoxGeometry(size.x + extra, depth, size.z + extra)
                    .translate(center.x, top - depth / 2, center.z);
                plinthGeoms.push(normalizeForMerge(tier, new T.Matrix4()));
                tier.dispose();
            }
        }

        const mergeBucket = (list: T.BufferGeometry[]): T.BufferGeometry | null => {
            if (!list.length) return null;
            const g = list.length === 1 ? list[0] : mergeGeometries(list, false);
            if (list.length > 1) list.forEach(x => x.dispose());
            g?.computeBoundingSphere();
            return g ?? null;
        };

        const townGeom = mergeBucket(townGeoms);
        const castleGeom = mergeBucket(castleGeoms);
        const plinthGeom = mergeBucket(plinthGeoms);

        const countTris = (g: T.BufferGeometry | null) =>
            !g ? 0 : g.index ? g.index.count / 3 : g.attributes.position.count / 3;
        const triangleCount = countTris(townGeom) + countTris(castleGeom) + countTris(plinthGeom);

        if (townGeom || castleGeom || plinthGeom) {
            this.prefabs.set(kind, {
                townGeom,
                castleGeom,
                plinthGeom,
                usesRuinsMat: opts?.usesRuinsMat,
                usesHedgeMat: opts?.usesHedgeMat,
                rotorOffset: opts?.rotorOffset?.clone().multiplyScalar(unitScale),
                rotorScale: opts?.rotorScale ? opts.rotorScale * unitScale : undefined,
                footprint: footprint.isEmpty() ? undefined : footprint,
                triangleCount,
            });
        }
    }

    private compileAllPrefabs() {
        // 1. FARMHOUSE — Belgian/European 3-bay manor + L-wing barn + chimney + side cart (~8.2w x 6.0h)
        {
            const p: PartPlacement[] = [];
            pushBoxWalls(p, 0, 0, 0, 3, 1, (side, i) => {
                if (side === 'front') return i === 1 ? 'wall-wood-door' : i === 0 ? 'wall-wood-window-shutters' : 'wall-window-stone';
                if (side === 'back') return i === 1 ? 'wall-window-stone' : 'wall-wood-detail-cross';
                return 'wall-wood-window-shutters';
            });
            // Continuous watertight pitched roof (hipped ends + central gable)
            p.push({ kit: 'town', name: 'roof-high-gable-end', x: -1, y: 1, z: 0, ry: 0 });
            p.push({ kit: 'town', name: 'roof-high-gable', x: 0, y: 1, z: 0, ry: 0 });
            p.push({ kit: 'town', name: 'roof-high-gable-end', x: 1, y: 1, z: 0, ry: Math.PI });
            p.push({ kit: 'town', name: 'chimney', x: 0.65, y: 1.55, z: -0.18, ry: 0 });
            // Compact stone outbuilding side wing
            pushBoxWalls(p, -1, 0, 1, 1, 1, side =>
                side === 'back' ? null : side === 'front' ? 'wall-doorway-square' : 'wall-window-stone',
            );
            p.push({ kit: 'town', name: 'roof-gable', x: -1, y: 1, z: 1, ry: Math.PI / 2 });
            // Farm supply cart in courtyard
            p.push({ kit: 'town', name: 'cart', x: 0.85, y: 0, z: 1.05, ry: 0.55, sx: 1.05, sy: 1.05, sz: 1.05 });

            this.compilePrefab('farmhouse', p, 2.65, [
                { w: 3.16, d: 1.16, depth: 1.35, topY: 0.08, ox: 0, oz: 0 },
                { w: 1.16, d: 1.12, depth: 1.35, topY: 0.08, ox: -1, oz: 1 },
            ]);
        }

        // 2. TOWNHOUSE — 2-story European rowhouse (stone ground + half-timbered upper + steep roof + chimney)
        {
            const p: PartPlacement[] = [];
            pushBoxWalls(p, 0, 0, 0, 2, 1, (side, i) => {
                if (side === 'front') return i === 0 ? 'wall-door' : 'wall-window-stone';
                if (side === 'back') return 'wall-window-stone';
                return 'wall';
            });
            pushBoxWalls(p, 0, 1, 0, 2, 1, (side, i) => {
                if (side === 'front') return i === 0 ? 'wall-wood-window-shutters' : 'wall-wood-detail-cross';
                if (side === 'back') return 'wall-wood-window-shutters';
                return 'wall-wood';
            });
            p.push({ kit: 'town', name: 'roof-high-gable-end', x: -0.5, y: 2, z: 0, ry: 0 });
            p.push({ kit: 'town', name: 'roof-high-gable-end', x: 0.5, y: 2, z: 0, ry: Math.PI });
            p.push({ kit: 'town', name: 'chimney', x: 0.35, y: 2.55, z: -0.16, ry: 0 });

            this.compilePrefab('townhouse', p, 2.45, [{ w: 2.16, d: 1.16, depth: 1.35, topY: 0.08 }]);
        }

        // 3. CHURCH — Stone parish nave + 3-story square belltower (~12.4 world units tall)
        {
            const p: PartPlacement[] = [];
            // Stone nave (3 bays along X shifted east of tower)
            pushBoxWalls(p, 0.5, 0, 0, 3, 1, (side, i) => {
                if (side === 'left') return null; // joins belltower
                if (side === 'front') return i === 1 ? 'wall-doorway-square' : 'wall-window-stone';
                return 'wall-window-stone';
            });
            // Tall nave clerestory upper walls + steep pitched roof
            pushBoxWalls(p, 0.5, 0.92, 0, 3, 1, side => (side === 'left' ? null : 'wall'));
            p.push({ kit: 'town', name: 'roof-high-gable', x: -0.5, y: 1.9, z: 0, ry: 0 });
            p.push({ kit: 'town', name: 'roof-high-gable', x: 0.5, y: 1.9, z: 0, ry: 0 });
            p.push({ kit: 'town', name: 'roof-high-gable-end', x: 1.5, y: 1.9, z: 0, ry: Math.PI });

            // 3-story square stone belltower on West end
            p.push({ kit: 'castle', name: 'tower-square-base', x: -1.42, y: 0, z: 0, sx: 1.18, sy: 1.05, sz: 1.18 });
            p.push({ kit: 'castle', name: 'tower-square-mid-windows', x: -1.42, y: 1.02, z: 0, sx: 1.14, sy: 1.04, sz: 1.14 });
            p.push({ kit: 'castle', name: 'tower-square-mid-windows', x: -1.42, y: 2.02, z: 0, sx: 1.08, sy: 1.02, sz: 1.08 });
            p.push({ kit: 'castle', name: 'tower-square-top-roof-high', x: -1.42, y: 3.0, z: 0, sx: 1.16, sy: 1.1, sz: 1.16 });
            // Arched west entrance portal
            p.push({ kit: 'castle', name: 'gate', x: -2.02, y: 0, z: 0, ry: 0, sx: 1.15, sy: 1.05, sz: 1.1 });

            this.compilePrefab('church', p, 2.8, [
                { w: 3.16, d: 1.24, depth: 1.45, topY: 0.1, ox: 0.5, oz: 0 },
                { w: 1.36, d: 1.36, depth: 1.55, topY: 0.12, ox: -1.42, oz: 0 },
            ]);
        }

        // 4. WINDMILL — Tapered hexagonal stone mill tower + live spinning 3D 4-blade rotor!
        {
            const p: PartPlacement[] = [];
            p.push({ kit: 'castle', name: 'tower-hexagon-base', x: 0, y: 0, z: 0, sx: 1.38, sy: 1.18, sz: 1.38 });
            p.push({ kit: 'castle', name: 'tower-hexagon-base', x: 0, y: 1.46, z: 0, sx: 1.16, sy: 1.05, sz: 1.16 });
            p.push({ kit: 'castle', name: 'tower-hexagon-roof', x: 0, y: 2.78, z: 0, sx: 1.22, sy: 1.12, sz: 1.22 });
            p.push({ kit: 'castle', name: 'gate', x: 0.62, y: 0, z: 0, ry: 0, sx: 1.0, sy: 0.95, sz: 0.95 });
            p.push({ kit: 'town', name: 'cart', x: 1.18, y: 0, z: 0.72, ry: 0.85, sx: 0.92, sy: 0.92, sz: 0.92 });

            this.compilePrefab(
                'windmill',
                p,
                2.8,
                [{ w: 1.56, d: 1.56, depth: 1.45, topY: 0.1 }],
                {
                    // Mount 4-blade rotor (`town/windmill.glb`) on +X face just under cap roof
                    rotorOffset: new T.Vector3(0.66, 2.48, 0),
                    rotorScale: 1.02,
                },
            );
        }

        // 7. BARRACKS — Long 2-story 3x2 European Stone Granary / Barracks with dormer windows & twin chimneys
        {
            const p: PartPlacement[] = [];
            pushBoxWalls(p, 0, 0, 0, 3, 2, (side, i) => {
                if (side === 'front') return i === 1 ? 'wall-doorway-square' : 'wall-window-stone';
                if (side === 'back') return 'wall-window-stone';
                return i === 0 ? 'wall-window-stone' : 'wall';
            });
            pushBoxWalls(p, 0, 1, 0, 3, 2, (side, i) => {
                if (side === 'front' || side === 'back') return 'wall-window-stone';
                return i === 0 ? 'wall' : 'wall-window-stone';
            });
            // Double-depth roof: two back-to-back rows of roof-high / roof-high-window meeting at z=0
            // Note: roof-high high edge sits at +X, so ry = +PI/2 puts high edge at -Z (for front +Z row),
            // and ry = -PI/2 puts high edge at +Z (for back -Z row)!
            for (const ix of [-1, 0, 1]) {
                p.push({ kit: 'town', name: ix === 0 ? 'roof-high-window' : 'roof-high', x: ix, y: 2, z: 0.5, ry: Math.PI / 2 });
                p.push({ kit: 'town', name: ix === 0 ? 'roof-high-window' : 'roof-high', x: ix, y: 2, z: -0.5, ry: -Math.PI / 2 });
            }
            p.push({ kit: 'town', name: 'chimney', x: -0.9, y: 2.55, z: -0.1, ry: 0 });
            p.push({ kit: 'town', name: 'chimney', x: 0.9, y: 2.55, z: 0.1, ry: Math.PI });

            this.compilePrefab('barracks', p, 2.65, [
                { w: 3.2, d: 2.2, depth: 1.45, topY: 0.1 },
            ]);
        }

        // 8. RUINS — Bombed-out 1815 Ruined Stone House (charred shattered walls, collapsed roof & broken fences)
        {
            const p: PartPlacement[] = [];
            pushBoxWalls(p, 0, 0, 0, 2, 1, (side, i) => {
                if (side === 'front') return i === 0 ? 'wall-broken' : 'wall-wood-broken';
                if (side === 'back') return i === 0 ? 'wall-window-stone' : 'wall-broken';
                return side === 'left' ? 'wall-broken' : 'wall-wood-broken';
            });
            // Partial standing upper broken stone wall + tilted collapsed roof slab
            p.push({ kit: 'town', name: 'wall-broken', x: -0.5, y: 1, z: 0, ry: Math.PI / 2 });
            p.push({ kit: 'town', name: 'wall-broken', x: -0.5, y: 1, z: 0, ry: Math.PI });
            p.push({ kit: 'town', name: 'roof-flat', x: -0.35, y: 0.92, z: -0.05, rx: 0.24, rz: -0.32, sx: 1.05, sy: 1, sz: 0.95 });
            // Scattered shattered courtyard fences
            p.push({ kit: 'town', name: 'fence-broken', x: 0.85, y: 0, z: 0.85, ry: -0.9 });
            p.push({ kit: 'town', name: 'fence-broken', x: -0.95, y: 0, z: 0.9, ry: -1.8 });

            this.compilePrefab(
                'ruins',
                p,
                2.65,
                [{ w: 2.2, d: 1.24, depth: 1.3, topY: 0.06 }],
                { usesRuinsMat: true },
            );
        }

        // 9. FOUNTAIN — 1815 Belgian Civic Town Square Stone Fountain with sparkling water basin
        {
            const p: PartPlacement[] = [
                { kit: 'town', name: 'fountain-round-detail', x: 0, y: 0, z: 0, ry: 0 },
            ];
            this.compilePrefab('fountain', p, 2.85, [
                { w: 1.35, d: 1.35, depth: 0.9, topY: 0.08 },
            ]);
        }

        // 10. CART — 3D Wooden Supply Wagon / Farm Cart (parked beside farmhouses, windmills & roadsides)
        {
            const p: PartPlacement[] = [
                { kit: 'town', name: 'cart', x: 0, y: 0, z: 0, ry: 0 },
            ];
            this.compilePrefab('cart', p, 1.95, []);
        }

        // 11. STALL — Napoleonic Bivouac Crimson-Canopy Supply Pavilion / Market Stall (replaces flat white tents!)
        {
            const p: PartPlacement[] = [
                { kit: 'town', name: 'stall-red', x: -0.52, y: 0, z: 0, ry: 0.08 },
                { kit: 'town', name: 'stall-red', x: 0.52, y: 0, z: 0.08, ry: -0.12 },
                { kit: 'town', name: 'cart', x: 1.28, y: 0, z: -0.18, ry: 0.55, sx: 0.85, sy: 0.85, sz: 0.85 },
            ];
            this.compilePrefab('stall', p, 2.15, []);
        }

        // 12. FENCE3D — Rustic 3D European Wooden Pasture Fence (3 segments rotated +PI/2 so rails connect end-to-end along X!)
        {
            const p: PartPlacement[] = [
                { kit: 'town', name: 'fence', x: -0.92, y: 0, z: 0, ry: Math.PI / 2, sx: 1.3, sy: 1.25, sz: 1.05 },
                { kit: 'town', name: 'fence', x: 0.0, y: 0, z: 0.01, ry: Math.PI / 2 + 0.02, sx: 1.3, sy: 1.25, sz: 1.05 },
                { kit: 'town', name: 'fence-broken', x: 0.92, y: 0, z: 0.02, ry: Math.PI / 2 - 0.03, sx: 1.3, sy: 1.25, sz: 1.05 },
            ];
            this.compilePrefab('fence3d', p, 2.35, []);
        }

        // 13. HEDGE3D — Thick, Lush, Low-Profile European Boxwood Hedgerow (rotated +PI/2 & doubled for chunky shrub volume!)
        {
            const p: PartPlacement[] = [
                { kit: 'town', name: 'hedge', x: -0.46, y: 0, z: -0.14, ry: Math.PI / 2, sx: 2.35, sy: 1.25, sz: 1.15 },
                { kit: 'town', name: 'hedge', x: 0.46, y: 0, z: 0.14, ry: Math.PI / 2 + 0.06, sx: 2.35, sy: 1.18, sz: 1.15 },
                { kit: 'town', name: 'hedge', x: 0.0, y: 0.04, z: 0.0, ry: Math.PI / 2 - 0.08, sx: 2.1, sy: 1.32, sz: 1.05 },
            ];
            this.compilePrefab('hedge3d', p, 1.95, [], { usesHedgeMat: true });
        }
    }

    private disposeSceneGroup() {
        this.forts.clear();
        this.group.traverse(obj => {
            if (obj instanceof T.InstancedMesh) {
                obj.dispose();
            }
        });
        this.group.clear();
        this.group.add(this.forts.group);
        this.blades.length = 0;
        this.activeDrawCalls = 0;
    }

    rebuild(placements: readonly BuildingPlacement[], biome: BiomeId) {
        if (!this.loaded || !this.townMat || !this.castleMat || !this.ruinsMat || !this.plinthMat) return;
        this.disposeSceneGroup();

        this.biome = biome;
        updatePixel3dAtmosphere(biome);
        const tint = BIOME_BUILDING_TINT[biome] ?? BIOME_BUILDING_TINT.meadow;
        this.townMat.color.setHex(tint.town);
        this.castleMat.color.setHex(tint.castle);
        this.ruinsMat.color.setHex(tint.ruins);
        this.plinthMat.color.setHex(tint.plinth).lerp(new T.Color(0xe3d7bf), .70);
        if (this.hedgeMat) {
            const hedgeHex =
                biome === 'winter'
                    ? 0x4d6266
                    : biome === 'autumn'
                      ? 0x6e4e26
                      : biome === 'scorched'
                        ? 0x37362e
                        : biome === 'coastal'
                          ? 0x445a30
                          : 0x3b582c;
            this.hedgeMat.color.setHex(hedgeHex);
        }

        const fortPlacements: FortPlacement[] = [];
        // Group placements by BuildingKind so every prefab renders via InstancedMesh (minimal draw calls!)
        const byKind = new Map<BuildingKind, BuildingPlacement[]>();
        for (const pl of placements) {
            const fort = FORT_KINDS[pl.kind];
            if (fort) {
                fortPlacements.push({ kind: fort, x: pl.x, z: pl.z, scale: pl.scale, yaw: pl.yaw ?? (pl.flip ? Math.PI : 0) });
                continue;
            }
            if (!this.prefabs.has(pl.kind)) continue;
            let list = byKind.get(pl.kind);
            if (!list) {
                list = [];
                byKind.set(pl.kind, list);
            }
            list.push(pl);
        }

        this.forts.rebuild(fortPlacements, biome);
        this.activeDrawCalls += this.forts.group.children.length;
        const obj = new T.Object3D();
        const col = new T.Color();
        const tmpOffset = new T.Vector3();
        const tmpQuat = new T.Quaternion();
        const tmpEuler = new T.Euler(0, 0, 0, 'YXZ');

        for (const [kind, list] of byKind) {
            const prefab = this.prefabs.get(kind);
            if (!prefab || !list.length) continue;

            const n = list.length;
            const townInst = prefab.townGeom
                ? new T.InstancedMesh(
                      prefab.townGeom,
                      prefab.usesHedgeMat && this.hedgeMat
                          ? this.hedgeMat
                          : prefab.usesRuinsMat
                            ? this.ruinsMat
                            : this.townMat,
                      n,
                  )
                : null;
            const castleInst = prefab.castleGeom
                ? new T.InstancedMesh(prefab.castleGeom, this.castleMat, n)
                : null;
            const plinthInst = prefab.plinthGeom
                ? new T.InstancedMesh(prefab.plinthGeom, this.plinthMat, n)
                : null;

            for (let i = 0; i < n; i++) {
                const b = list[i];
                const rng = new Rng(Math.floor((b.seed ?? (b.x * 37.3 + b.z * 91.7 + i * 19)) * 1000) + 1815);
                const landmark = kind === 'farmhouse' || kind === 'townhouse' || kind === 'church' || kind === 'windmill';
                const s = (b.scale ?? 1.0) * (landmark ? 1.26 : 1);
                const yaw = b.yaw ?? (b.flip ? Math.PI : 0);
                let gy = terrainHeight(b.x, b.z) - .10;
                let low = gy;
                if (prefab.footprint) {
                    const {min, max} = prefab.footprint, c = Math.cos(yaw), sn = Math.sin(yaw);
                    for (const u of [min.x, (min.x + max.x) / 2, max.x]) {
                        for (const v of [min.z, (min.z + max.z) / 2, max.z]) {
                            const height = terrainHeight(b.x + s * (c*u + sn*v), b.z + s * (c*v - sn*u));
                            gy = Math.max(gy, height + .06*s);
                            low = Math.min(low, height);
                        }
                    }
                }
                obj.position.set(b.x, gy, b.z);
                obj.rotation.set(0, yaw, 0);
                obj.scale.set(s, s, s);
                obj.updateMatrix();

                // Subtle organic plaster/limestone brightness & warmth variation per building (crimson boost on camp stalls!)
                const v = 0.91 + rng.next() * 0.16;
                const warm = (rng.next() - 0.5) * 0.06;
                if (kind === 'stall') {
                    col.setRGB(1.22, 0.86, 0.80);
                } else {
                    col.setRGB(
                        Math.min(1.12, v + warm),
                        Math.min(1.12, v + warm * 0.4),
                        Math.min(1.12, v - warm * 0.6),
                    );
                }

                if (townInst) {
                    townInst.setMatrixAt(i, obj.matrix);
                    townInst.setColorAt(i, col);
                }
                if (castleInst) {
                    castleInst.setMatrixAt(i, obj.matrix);
                    castleInst.setColorAt(i, col);
                }
                if (plinthInst) {
                    obj.scale.y = Math.max(s, (gy - low + .32) / 2.4);
                    obj.updateMatrix();
                    plinthInst.setMatrixAt(i, obj.matrix);
                    plinthInst.setColorAt(i, col);
                }

                // Mount live spinning 3D rotor mesh for every windmill
                if (kind === 'windmill' && prefab.rotorOffset && prefab.rotorScale && this.rotorGeom) {
                    const pivot = new T.Group();
                    tmpEuler.set(0, yaw, 0, 'YXZ');
                    tmpQuat.setFromEuler(tmpEuler);
                    tmpOffset.copy(prefab.rotorOffset).multiplyScalar(s).applyQuaternion(tmpQuat);
                    pivot.position.set(b.x + tmpOffset.x, gy + tmpOffset.y, b.z + tmpOffset.z);
                    pivot.quaternion.copy(tmpQuat);

                    const rotor = new T.Mesh(this.rotorGeom, this.townMat);
                    rotor.scale.setScalar(prefab.rotorScale * s);
                    rotor.rotation.x = rng.next() * Math.PI * 2;
                    rotor.castShadow = true;
                    rotor.receiveShadow = true;
                    pivot.add(rotor);
                    this.group.add(pivot);
                    this.blades.push({ mesh: rotor, speed: 0.55 + rng.next() * 0.35 });
                    this.activeDrawCalls++;
                }

                // Add sparkling azure water disc inside civic town fountains!
                if (kind === 'fountain' && this.waterMat) {
                    const waterDisc = new T.Mesh(this.waterGeom, this.waterMat);
                    waterDisc.scale.setScalar(s);
                    waterDisc.position.set(b.x, gy + 1.18 * s, b.z);
                    waterDisc.receiveShadow = true;
                    this.group.add(waterDisc);
                    this.activeDrawCalls++;
                }
            }

            for (const inst of [townInst, castleInst, plinthInst]) {
                if (!inst) continue;
                inst.castShadow = true;
                inst.receiveShadow = true;
                inst.frustumCulled = false;
                inst.instanceMatrix.needsUpdate = true;
                if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
                this.group.add(inst);
                this.activeDrawCalls++;
            }
        }

    }

    update(dt: number) {
        updatePixel3dAtmosphere(this.biome);
        this.forts.update(dt);
        if (!this.blades.length || dt <= 0) return;
        for (let i = 0; i < this.blades.length; i++) {
            const b = this.blades[i];
            b.mesh.rotation.x += dt * b.speed;
        }
    }

    setVisible(visible: boolean) {
        this.group.visible = visible;
    }
}
