import type { LoadingProgress } from '../ui/loadingProgress';
import * as T from 'three';
export type TreeKit = Pick<typeof import('@dgreenheck/ez-tree'), 'Tree' | 'TreePreset'>;
import {
    layout,
    WIDTH,
    HEIGHT,
    onRoad,
    isImpassable,
    zoneAt,
    riverDistAt,
    pointInPoly,
    distToPolyEdge,
    type BiomeId,
    type LandmarkProp,
    type PolygonZone,
} from '../../sim/maps';
import { treesFor } from '../../sim/sceneryLayout';
import { Rng } from '../../sim/rng';
import { toX, toZ, fromX, fromZ, SCALE, terrainHeight } from './terrain3d';
import { attribute, upload } from './spriteAtlas';
import { Buildings3d, type BuildingKind, type BuildingPlacement } from './buildings3d';
import { Fortifications3d, type FortPlacement, type RampartSlot } from './fortifications3d';
import type { VisualObstacle } from '../../sim/crowd';
import type { FortExclusion } from './paths3d';

type TreeSpecies = 'oak' | 'beech' | 'spruce' | 'bush';
type LightPropArt = 'haystack' | 'hedge' | 'tents' | 'pond';

const LIGHT_PROP_ART: readonly LightPropArt[] = ['haystack', 'hedge', 'tents', 'pond'] as const;

const BUILDING_KINDS = new Set<string>([
    'farmhouse',
    'townhouse',
    'church',
    'windmill',
    'starfort',
    'redoubt',
    'barracks',
    'ruins',
]);

function isBuildingKind(kind: string): kind is BuildingKind {
    return BUILDING_KINDS.has(kind);
}

const BIOME_LEAF_PALETTE: Record<BiomeId, Record<TreeSpecies, number>> = {
    meadow: { oak: 0xb6cf80, beech: 0xc8dc8c, spruce: 0x8eb482, bush: 0xb0ca7a },
    highland: { oak: 0xb2cb7e, beech: 0xc2d688, spruce: 0x89ae7e, bush: 0xaac478 },
    autumn: { oak: 0xe6a856, beech: 0xd88446, spruce: 0x86a26c, bush: 0xd2964e },
    winter: { oak: 0xc8d8e2, beech: 0xd2dee6, spruce: 0x84a4a0, bush: 0xb6c8d2 },
    coastal: { oak: 0xbac884, beech: 0xc8d28e, spruce: 0x88ab80, bush: 0xb6c47e },
    marsh: { oak: 0x8eac7c, beech: 0x9cb684, spruce: 0x769876, bush: 0x8ea878 },
    scorched: { oak: 0x8e8d7c, beech: 0x968e7e, spruce: 0x6f7a6c, bush: 0x827e70 },
};

const BIOME_BARK_TINT: Record<BiomeId, number> = {
    meadow: 0xc4b098,
    highland: 0xbeab94,
    autumn: 0xc0aa90,
    winter: 0xb6bfc8,
    coastal: 0xcab69c,
    marsh: 0x9f9a88,
    scorched: 0x7a736b,
};

const BIOME_PROP_TINT: Record<BiomeId, number> = {
    meadow: 0xffffff,
    highland: 0xffffff,
    winter: 0xdde6ef,
    coastal: 0xf4ead8,
    marsh: 0xd5dacd,
    autumn: 0xeddec8,
    scorched: 0xcac3b9,
};

interface LightPropEntry {
    name: LightPropArt;
    x: number;
    z: number;
    height: number;
    flip: boolean;
}

interface TreePlacement {
    species: TreeSpecies;
    x: number;
    z: number;
    height: number;
    yaw: number;
    leanX: number;
    leanZ: number;
    seed: number;
}

interface PlacedBuildingRecord {
    sx: number;
    sy: number;
    kind: BuildingKind;
}

interface TreeSpeciesPool {
    species: TreeSpecies;
    trunkMesh: T.InstancedMesh;
    leavesMesh: T.InstancedMesh;
    trunkMat: T.MeshLambertMaterial;
    leavesMat: T.MeshLambertMaterial;
    capacity: number;
    triangleCount: number;
}

function pickBiomeTree(biome: BiomeId, rng: Rng, crownHint?: number): Exclude<TreeSpecies, 'bush'> {
    const r = rng.next();
    if (biome === 'winter' || biome === 'scorched') {
        return r < 0.8 ? 'spruce' : 'beech';
    }
    if (biome === 'coastal') {
        return r < 0.52 ? 'spruce' : r < 0.86 ? 'oak' : 'beech';
    }
    if (biome === 'marsh') {
        return r < 0.48 ? 'beech' : r < 0.88 ? 'oak' : 'spruce';
    }
    if (crownHint !== undefined) {
        const balanced: readonly Exclude<TreeSpecies, 'bush'>[] = ['oak', 'beech', 'spruce'];
        return balanced[crownHint % 3];
    }
    return r < 0.4 ? 'oak' : r < 0.76 ? 'beech' : 'spruce';
}

function inWaterOrIce(sx: number, sy: number, marginPx = 85): boolean {
    if (!layout.zones.length) return false;
    const isWet = (x: number, y: number) => {
        const zn = zoneAt(x, y);
        return zn !== null && (zn.kind === 'sea' || zn.kind === 'ice_lake');
    };
    if (isWet(sx, sy)) return true;
    if (marginPx > 0) {
        if (
            isWet(sx + marginPx, sy) ||
            isWet(sx - marginPx, sy) ||
            isWet(sx, sy + marginPx) ||
            isWet(sx, sy - marginPx)
        ) {
            return true;
        }
    }
    return false;
}

function distToPointSeg(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2)) : 0;
    return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
}

function nearAnyWall(sx: number, sy: number, padPx: number): boolean {
    for (let i = 0; i < layout.walls.length; i++) {
        const w = layout.walls[i];
        if (distToPointSeg(sx, sy, w.x1, w.y1, w.x2, w.y2) < padPx) return true;
    }
    return false;
}

function sanitizeBottomShadow(canvas: HTMLCanvasElement, cx: number, cy: number, dw: number, dh: number) {
    const ctx = canvas.getContext('2d')!;
    const rx = Math.floor(cx);
    const ry = Math.floor(cy + dh * 0.86);
    const rw = Math.ceil(dw);
    const rh = Math.max(1, Math.ceil(dh * 0.15));
    const img = ctx.getImageData(rx, ry, rw, rh);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
        const a = d[i + 3];
        if (a > 0 && a < 185 && d[i] + d[i + 1] + d[i + 2] < 95) {
            d[i + 3] = 0;
        }
    }
    ctx.putImageData(img, rx, ry);
}

/**
 * Generates an optimized, normalized (base y=0, total height=1.0) true 3D branching tree archetype
 * via @dgreenheck/ez-tree, and wraps it in 2 instancing-safe Three.js InstancedMeshes (trunk + leaves).
 */
function buildEzTreePool(
    { Tree, TreePreset }: TreeKit,
    species: TreeSpecies,
    capacity: number,
    wind: { value: number },
): TreeSpeciesPool {
    const tree = new Tree();

    if (species === 'oak') {
        const cfg = structuredClone(TreePreset['Oak Medium']);
        cfg.seed = 41815;
        cfg.branch.levels = 2;
        cfg.branch.children = { 0: 5, 1: 4, 2: 0 };
        cfg.branch.sections = { 0: 6, 1: 4, 2: 3, 3: 2 };
        cfg.branch.segments = { 0: 6, 1: 4, 2: 3, 3: 3 };
        cfg.leaves.count = 14;
        cfg.leaves.size = 4.6;
        cfg.leaves.sizeVariance = 0.55;
        cfg.leaves.alphaTest = 0.42;
        tree.options.copy(cfg as unknown as typeof tree.options);
    } else if (species === 'beech') {
        const cfg = structuredClone(TreePreset['Ash Medium']);
        cfg.seed = 51815;
        cfg.branch.levels = 2;
        cfg.branch.children = { 0: 5, 1: 4, 2: 0 };
        cfg.branch.sections = { 0: 6, 1: 4, 2: 3, 3: 2 };
        cfg.branch.segments = { 0: 6, 1: 4, 2: 3, 3: 3 };
        cfg.leaves.count = 13;
        cfg.leaves.size = 4.8;
        cfg.leaves.sizeVariance = 0.55;
        cfg.leaves.alphaTest = 0.42;
        tree.options.copy(cfg as unknown as typeof tree.options);
    } else if (species === 'spruce') {
        const cfg = structuredClone(TreePreset['Pine Medium']);
        cfg.seed = 61815;
        cfg.branch.levels = 1;
        cfg.branch.children = { 0: 22, 1: 0, 2: 0 };
        cfg.branch.sections = { 0: 8, 1: 4, 2: 3, 3: 2 };
        cfg.branch.segments = { 0: 6, 1: 4, 2: 3, 3: 3 };
        cfg.leaves.count = 10;
        cfg.leaves.size = 3.6;
        cfg.leaves.sizeVariance = 0.35;
        cfg.leaves.alphaTest = 0.38;
        tree.options.copy(cfg as unknown as typeof tree.options);
    } else {
        const cfg = structuredClone(TreePreset['Bush 1']);
        cfg.seed = 71815;
        cfg.branch.levels = 2;
        cfg.branch.children = { 0: 5, 1: 3, 2: 0 };
        cfg.branch.sections = { 0: 4, 1: 3, 2: 2, 3: 2 };
        cfg.branch.segments = { 0: 5, 1: 4, 2: 3, 3: 3 };
        cfg.leaves.count = 12;
        cfg.leaves.size = 4.2;
        cfg.leaves.sizeVariance = 0.5;
        cfg.leaves.alphaTest = 0.42;
        tree.options.copy(cfg as unknown as typeof tree.options);
    }

    tree.generate();

    const trunkGeom = tree.branchesMesh.geometry.clone();
    const leavesGeom = tree.leavesMesh.geometry.clone();

    // Normalize both trunk & foliage geometries so base sits cleanly at y=0 and total height=1.0
    trunkGeom.computeBoundingBox();
    leavesGeom.computeBoundingBox();
    const box = new T.Box3();
    if (trunkGeom.boundingBox) box.union(trunkGeom.boundingBox);
    if (leavesGeom.boundingBox) box.union(leavesGeom.boundingBox);
    const minY = isFinite(box.min.y) ? box.min.y : 0;
    const rawH = isFinite(box.max.y) ? Math.max(0.01, box.max.y - minY) : 1;
    const invH = 1 / rawH;

    trunkGeom.translate(0, -minY, 0);
    trunkGeom.scale(invH, invH, invH);
    trunkGeom.computeBoundingSphere();

    leavesGeom.translate(0, -minY, 0);
    leavesGeom.scale(invH, invH, invH);
    leavesGeom.computeBoundingSphere();

    // Extract embedded ez-tree textures and create instancing-safe materials
    // (Note: ez-tree's default leaves material overrides #include <project_vertex> without USE_INSTANCING,
    // so building fresh MeshLambertMaterial + customDepthMaterial preserves full GPU instancing!)
    const rawTrunkMat = tree.branchesMesh.material as T.MeshPhongMaterial;
    const rawLeavesMat = tree.leavesMesh.material as T.MeshPhongMaterial;
    const barkMap = rawTrunkMat.map ?? null;
    const leafMap = rawLeavesMat.map ?? null;
    if (barkMap) {
        barkMap.colorSpace = T.SRGBColorSpace;
        barkMap.anisotropy = 2;
    }
    if (leafMap) {
        leafMap.colorSpace = T.SRGBColorSpace;
        leafMap.anisotropy = 2;
    }

    const alphaTest = species === 'spruce' ? 0.38 : 0.42;

    const patchLeafShader = (mat: T.Material, applyHalfLambert: boolean) => {
        mat.onBeforeCompile = s => {
            s.uniforms.uWind = wind;
            s.vertexShader =
                'uniform float uWind;\nvarying float vLeafH;\n' +
                s.vertexShader.replace(
                    '#include <begin_vertex>',
                    `#include <begin_vertex>
                     float swayH = clamp(position.y, 0.0, 1.0);
                     vLeafH = swayH;
                     float swayPhase = uWind * 1.45 + instanceMatrix[3].x * 0.27 + instanceMatrix[3].z * 0.31 + position.x * 3.2;
                     float swayAmp = 0.024 * swayH * swayH;
                     transformed.x += sin(swayPhase) * swayAmp;
                     transformed.z += cos(swayPhase * 0.83) * swayAmp * 0.65;`,
                );
            if (applyHalfLambert) {
                s.fragmentShader =
                    'varying float vLeafH;\n' +
                    s.fragmentShader
                        .replace(
                            '#include <lights_lambert_pars_fragment>',
                            T.ShaderChunk.lights_lambert_pars_fragment.replace(
                                'saturate( dot( geometryNormal, directLight.direction ) )',
                                '(0.55 + 0.45 * dot(geometryNormal, directLight.direction))',
                            ),
                        )
                        .replace(
                            '#include <lights_fragment_end>',
                            `#include <lights_fragment_end>
                             vec3 sunCrown = mix(vec3(0.16, 0.20, 0.19), vec3(0.32, 0.34, 0.17), smoothstep(0.25, 0.92, vLeafH));
                             reflectedLight.indirectDiffuse += diffuseColor.rgb * sunCrown;`,
                        );
            }
        };
    };

    const trunkMat = new T.MeshLambertMaterial({
        map: barkMap ?? undefined,
        color: BIOME_BARK_TINT.meadow,
    });

    const leavesMat = new T.MeshLambertMaterial({
        map: leafMap ?? undefined,
        color: BIOME_LEAF_PALETTE.meadow[species],
        alphaTest,
        side: T.DoubleSide,
    });
    leavesMat.customProgramCacheKey = () => `ez-tree-leaf-inst-${species}`;
    patchLeafShader(leavesMat, true);

    const leavesDepth = new T.MeshDepthMaterial({
        depthPacking: T.RGBADepthPacking,
        map: leafMap ?? undefined,
        alphaTest,
        side: T.DoubleSide,
    });
    leavesDepth.customProgramCacheKey = () => `ez-tree-leaf-depth-${species}`;
    patchLeafShader(leavesDepth, false);

    const trunkMesh = new T.InstancedMesh(trunkGeom, trunkMat, capacity);
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    trunkMesh.frustumCulled = false;
    trunkMesh.count = 0;

    const leavesMesh = new T.InstancedMesh(leavesGeom, leavesMat, capacity);
    leavesMesh.customDepthMaterial = leavesDepth;
    leavesMesh.castShadow = true;
    leavesMesh.receiveShadow = true;
    leavesMesh.frustumCulled = false;
    leavesMesh.count = 0;

    const triangleCount = tree.triangleCount;

    // Dispose original unused source geometries & default materials (keep extracted maps!)
    tree.branchesMesh.geometry.dispose();
    tree.leavesMesh.geometry.dispose();
    rawTrunkMat.dispose();
    rawLeavesMat.dispose();

    return {
        species,
        trunkMesh,
        leavesMesh,
        trunkMat,
        leavesMat,
        capacity,
        triangleCount,
    };
}

class SceneryVistaBatch {
    private propMesh?: T.InstancedMesh;
    private propUv?: T.InstancedBufferAttribute;
    private propMat?: T.MeshLambertMaterial;
    private rockMesh?: T.InstancedMesh;
    private rockMat?: T.MeshStandardMaterial;
    private rects = new Map<LightPropArt, { u: number; v: number; uw: number; vh: number; aspect: number }>();
    private treePools = new Map<TreeSpecies, TreeSpeciesPool>();
    private buildings: Buildings3d;
    private fortifications: Fortifications3d;
    visualObstacles: VisualObstacle[] = [];
    fortExclusions: FortExclusion[] = [];
    private loaded = false;

    constructor(private scene: T.Scene, private wind: { value: number }) {
        this.buildings = new Buildings3d(scene);
        this.fortifications = new Fortifications3d(scene);
    }

    async load(treeKit: TreeKit, onProgress?: LoadingProgress) {
        // 1. Load true 3D modular European buildings + lightweight pixel prop sprites in parallel
        let bldgProg = 0;
        let propProg = 0;
        const report = (label: string) => {
            onProgress?.(Math.min(0.95, bldgProg * 0.65 + propProg * 0.25), label);
        };

        const loader = new T.TextureLoader();
        let propDone = 0;

        const [, loadedProps] = await Promise.all([
            this.buildings.load((p, msg) => {
                bldgProg = p;
                report(msg);
            }),
            Promise.all(
                LIGHT_PROP_ART.map(async name => {
                    try {
                        const t = await loader.loadAsync('./art/px_' + name + '.png');
                        const img = t.image as HTMLImageElement;
                        return { name, img, t };
                    } catch {
                        return null;
                    } finally {
                        propDone++;
                        propProg = propDone / LIGHT_PROP_ART.length;
                        report(`正在校绘战场野战景物 (${propDone}/${LIGHT_PROP_ART.length})`);
                    }
                }),
            ),
        ]);

        // 2. Build compact 1024x1024 sprite atlas for lightweight ground props (haystack, hedge, tents, pond)
        const valid = loadedProps.filter((x): x is NonNullable<typeof x> => x !== null);
        if (valid.length) {
            const ATLAS = 1024;
            const cols = 2;
            const cell = Math.floor(ATLAS / cols);
            const pad = 6;
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = ATLAS;
            const ctx = canvas.getContext('2d')!;
            ctx.imageSmoothingEnabled = false;
            valid.forEach((entry, idx) => {
                const col = idx % cols;
                const row = Math.floor(idx / cols);
                const cx = col * cell + pad;
                const cy = row * cell + pad;
                const maxW = cell - pad * 2;
                const maxH = cell - pad * 2;
                const aspect = entry.img.width / Math.max(1, entry.img.height);
                let dw = maxW;
                let dh = dw / aspect;
                if (dh > maxH) {
                    dh = maxH;
                    dw = dh * aspect;
                }
                ctx.drawImage(entry.img, cx, cy, dw, dh);
                if (entry.name === 'hedge') {
                    sanitizeBottomShadow(canvas, cx, cy, dw, dh);
                }
                entry.t.dispose();
                this.rects.set(entry.name, {
                    u: (cx + 0.5) / ATLAS,
                    v: 1 - (cy + dh - 0.5) / ATLAS,
                    uw: (dw - 1) / ATLAS,
                    vh: (dh - 1) / ATLAS,
                    aspect,
                });
            });

            const tex = new T.CanvasTexture(canvas);
            tex.colorSpace = T.SRGBColorSpace;
            tex.minFilter = tex.magFilter = T.NearestFilter;
            tex.generateMipmaps = false;

            const propCap = 900;
            const propGeom = new T.PlaneGeometry(1, 1).translate(0, 0.5, 0).rotateX((-8 * Math.PI) / 180);
            this.propUv = attribute(propGeom, 'aUvRect', propCap, 4);

            const compileProp = (mat: T.Material) => {
                mat.onBeforeCompile = s => {
                    s.vertexShader =
                        'attribute vec4 aUvRect;\n' +
                        s.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n vMapUv = aUvRect.xy + uv * aUvRect.zw;');
                    if (mat instanceof T.MeshLambertMaterial) {
                        s.fragmentShader = s.fragmentShader
                            .replace(
                                '#include <lights_lambert_pars_fragment>',
                                T.ShaderChunk.lights_lambert_pars_fragment.replace(
                                    'saturate( dot( geometryNormal, directLight.direction ) )',
                                    '(0.54 + 0.46 * dot(geometryNormal, directLight.direction))',
                                ),
                            )
                            .replace(
                                '#include <lights_fragment_end>',
                                `#include <lights_fragment_end>
                                 reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.11, 0.12, 0.14);`,
                            );
                    }
                };
            };

            const propMat = new T.MeshLambertMaterial({ map: tex, alphaTest: 0.45, side: T.DoubleSide });
            const propDepth = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, map: tex, alphaTest: 0.45, side: T.DoubleSide });
            compileProp(propMat);
            compileProp(propDepth);
            this.propMat = propMat;

            this.propMesh = new T.InstancedMesh(propGeom, propMat, propCap);
            this.propMesh.customDepthMaterial = propDepth;
            this.propMesh.castShadow = true;
            this.propMesh.receiveShadow = true;
            this.propMesh.frustumCulled = false;
            this.propMesh.count = 0;
            this.scene.add(this.propMesh);
        }

        // 3. Generate 4 optimized true 3D branching ez-tree archetypes (8 instanced draw calls total!)
        onProgress?.(0.92, '正在生成 3D 分枝森林与灌木群');
        const speciesList: readonly { species: TreeSpecies; cap: number }[] = [
            { species: 'oak', cap: 620 },
            { species: 'beech', cap: 620 },
            { species: 'spruce', cap: 620 },
            { species: 'bush', cap: 760 },
        ];
        for (const item of speciesList) {
            try {
                const pool = buildEzTreePool(treeKit, item.species, item.cap, this.wind);
                this.treePools.set(item.species, pool);
                this.scene.add(pool.trunkMesh, pool.leavesMesh);
            } catch {
                // Keep resilient even if one procedural archetype fails
            }
        }

        // 4. Shared weathered limestone field boulders & roadside milestones (1 single instanced draw call!)
        const rockGeom = new T.DodecahedronGeometry(0.68, 1);
        const rPos = rockGeom.attributes.position;
        for (let i = 0; i < rPos.count; i++) {
            const vx = rPos.getX(i);
            const vy = rPos.getY(i);
            const vz = rPos.getZ(i);
            const n = 0.84 + 0.24 * Math.sin(vx * 5.2 + vy * 3.7) * Math.cos(vz * 4.5);
            rPos.setXYZ(i, vx * n, vy * n * 0.72, vz * n);
        }
        rockGeom.computeVertexNormals();
        this.rockMat = new T.MeshStandardMaterial({
            color: 0x9b9585,
            roughness: 0.92,
            metalness: 0.04,
            flatShading: true,
        });
        this.rockMesh = new T.InstancedMesh(rockGeom, this.rockMat, 280);
        this.rockMesh.castShadow = true;
        this.rockMesh.receiveShadow = true;
        this.rockMesh.frustumCulled = false;
        this.rockMesh.count = 0;
        this.scene.add(this.rockMesh);

        this.loaded = true;
    }

    update(dt: number, _cameraYaw = 0) {
        this.buildings.update(dt);
        this.fortifications.update(dt);
    }

    damageBuildingsNear(_wx: number, _wz: number, _radius = 10) {
        // Reserved for future 3D structural breach states
    }

    getRampartSlots(): readonly RampartSlot[] {
        return this.fortifications.getRampartSlots();
    }

    rebuild(includeCoreProps: boolean) {
        if (!this.loaded) return;
        const biome = layout.biome;
        const leafPalette = BIOME_LEAF_PALETTE[biome] ?? BIOME_LEAF_PALETTE.meadow;
        const barkTint = BIOME_BARK_TINT[biome] ?? BIOME_BARK_TINT.meadow;

        for (const [species, pool] of this.treePools) {
            pool.leavesMat.color.setHex(leafPalette[species]);
            pool.trunkMat.color.setHex(barkTint);
        }
        this.propMat?.color.setHex(BIOME_PROP_TINT[biome] ?? 0xffffff);

        const props: LightPropEntry[] = [];
        const trees: TreePlacement[] = [];
        const buildingList: BuildingPlacement[] = [];
        const placedBuildings: PlacedBuildingRecord[] = [];
        const rng = new Rng(Math.floor(layout.seed * 1000) + 1815);
        const hasRiver = layout.river.points.length >= 2;

        const isSafeMargin = (sx: number, sy: number) => {
            if (onRoad(sx, sy)) return false;
            if (isImpassable(sx, sy)) return false;
            if (inWaterOrIce(sx, sy)) return false;
            if (hasRiver && riverDistAt(sx, sy) < layout.river.width * 0.9) return false;
            return true;
        };

        const isSafeOuter = (sx: number, sy: number) => {
            const cx = Math.max(24, Math.min(WIDTH - 24, sx));
            const cy = Math.max(24, Math.min(HEIGHT - 24, sy));
            if (isImpassable(cx, cy) || inWaterOrIce(cx, cy)) return false;
            return true;
        };

        const hasBuildingConflict = (sx: number, sy: number, kind: BuildingKind, minDistPx: number): boolean => {
            for (let i = 0; i < placedBuildings.length; i++) {
                const pb = placedBuildings[i];
                const d = Math.hypot(pb.sx - sx, pb.sy - sy);
                // Strictly forbid windmill within 160px of farmhouse (eliminates Bruxelles windmill-clipping-farmhouse)
                if (
                    ((kind === 'windmill' && pb.kind === 'farmhouse') || (kind === 'farmhouse' && pb.kind === 'windmill')) &&
                    d < 165
                ) {
                    return true;
                }
                if (d < minDistPx) return true;
            }
            return false;
        };

        const addBuilding = (
            kind: BuildingKind,
            wx: number,
            wz: number,
            opts?: { scale?: number; yaw?: number; flip?: boolean; minDistPx?: number; force?: boolean },
        ): boolean => {
            let sx = fromX(wx);
            let sy = fromZ(wz);
            const isMajorFort = kind === 'starfort' || kind === 'redoubt';
            const riverPad = hasRiver ? layout.river.width * 0.72 + (isMajorFort ? 240 : 175) : 0;
            const isWetSpot = (px: number, py: number) =>
                inWaterOrIce(px, py, isMajorFort ? 140 : 95) || (hasRiver && riverDistAt(px, py) < riverPad);

            if (isWetSpot(sx, sy)) {
                if (!opts?.force) return false;
                // Spiral search for nearest dry ground clear of riverbanks & sea so forced landmarks NEVER sit half-submerged!
                let rescued = false;
                for (let rad = 140; rad <= 560 && !rescued; rad += 70) {
                    for (let k = 0; k < 12; k++) {
                        const a = (k / 12) * Math.PI * 2;
                        const cx = Math.max(260, Math.min(WIDTH - 260, sx + Math.cos(a) * rad));
                        const cy = Math.max(260, Math.min(HEIGHT - 260, sy + Math.sin(a) * rad));
                        if (!isWetSpot(cx, cy) && !onRoad(cx, cy)) {
                            sx = cx;
                            sy = cy;
                            wx = toX(sx);
                            wz = toZ(sy);
                            rescued = true;
                            break;
                        }
                    }
                }
                if (!rescued) return false;
            }
            if (!opts?.force && hasBuildingConflict(sx, sy, kind, opts?.minDistPx ?? 140)) {
                return false;
            }
            placedBuildings.push({ sx, sy, kind });
            buildingList.push({
                kind,
                x: wx,
                z: wz,
                scale: opts?.scale ?? 1.0,
                yaw: opts?.yaw,
                flip: opts?.flip,
                seed: rng.next() * 10000,
            });
            return true;
        };

        const tryAuxProp = (name: LightPropArt, wx: number, wz: number, height: number, flip: boolean) => {
            const sx = fromX(wx);
            const sy = fromZ(wz);
            if (!isSafeMargin(sx, sy)) return;
            props.push({ name, x: wx, z: wz, height, flip });
        };

        const tryAux3dProp = (
            kind: 'fountain' | 'cart' | 'stall' | 'fence3d' | 'hedge3d',
            wx: number,
            wz: number,
            opts?: { scale?: number; yaw?: number; allowTown?: boolean },
        ) => {
            const sx = fromX(wx);
            const sy = fromZ(wz);
            if (!isSafeMargin(sx, sy)) return;
            if (!opts?.allowTown && zoneAt(sx, sy)?.kind === 'town') return;
            if (nearAnyWall(sx, sy, 32)) return;
            buildingList.push({
                kind,
                x: wx,
                z: wz,
                scale: opts?.scale ?? 1.0,
                yaw: opts?.yaw ?? rng.next() * Math.PI * 2,
                seed: rng.next() * 10000,
            });
        };

        const rocks: { x: number; z: number; sx: number; sy: number; sz: number; yaw: number }[] = [];
        const tryRock = (wx: number, wz: number, scale = 1.0, isMilestone = false) => {
            const sx = fromX(wx);
            const sy = fromZ(wz);
            if (!isSafeMargin(sx, sy)) return;
            if (isMilestone) {
                rocks.push({ x: wx, z: wz, sx: 0.42 * scale, sy: 1.15 * scale, sz: 0.36 * scale, yaw: rng.next() * Math.PI });
            } else {
                rocks.push({
                    x: wx,
                    z: wz,
                    sx: (0.75 + rng.next() * 0.9) * scale,
                    sy: (0.48 + rng.next() * 0.55) * scale,
                    sz: (0.7 + rng.next() * 0.85) * scale,
                    yaw: rng.next() * Math.PI * 2,
                });
            }
        };

        const push3dTree = (species: TreeSpecies, wx: number, wz: number, height: number, yaw?: number) => {
            trees.push({
                species,
                x: wx,
                z: wz,
                height,
                yaw: yaw ?? rng.next() * Math.PI * 2,
                leanX: (rng.next() - 0.5) * 0.08,
                leanZ: (rng.next() - 0.5) * 0.08,
                seed: rng.next() * 10000,
            });
        };

        const tryAuxTree = (wx: number, wz: number, height: number, yaw?: number) => {
            const sx = fromX(wx);
            const sy = fromZ(wz);
            if (!isSafeMargin(sx, sy)) return;
            push3dTree(pickBiomeTree(biome, rng), wx, wz, height, yaw);
        };

        const tryAuxBush = (wx: number, wz: number, height: number) => {
            const sx = fromX(wx);
            const sy = fromZ(wz);
            if (!isSafeMargin(sx, sy)) return;
            push3dTree('bush', wx, wz, height);
        };

        const landmarkScale = (lm: LandmarkProp): number => {
            const s = lm.scale ?? 1.0;
            if (lm.kind === 'starfort') return Math.max(0.95, Math.min(1.25, s));
            return Math.max(0.78, Math.min(1.35, s));
        };

        if (includeCoreProps) {
            // A. 渲染全部战术地标与 3D 欧陆建筑工事 (layout.landmarks)
            for (const lm of layout.landmarks) {
                const lx = toX(lm.x);
                const lz = toZ(lm.y);
                const sc = landmarkScale(lm);
                const flip = lm.flip ?? lm.x > WIDTH * 0.5;
                const baseYaw = flip ? Math.PI : 0;

                if (isBuildingKind(lm.kind)) {
                    const yaw =
                        lm.kind === 'starfort'
                            ? flip
                                ? Math.PI * 0.75
                                : -Math.PI * 0.25
                            : lm.kind === 'windmill'
                              ? baseYaw + (rng.next() - 0.5) * 0.45
                              : baseYaw;
                    addBuilding(lm.kind, lx, lz, { scale: sc, yaw, flip, force: true });
                } else if (lm.kind === 'tents') {
                    // Upgrade flat 2D camp tents to rich 3D crimson-awning supply pavilions + parked wagon!
                    tryAux3dProp('stall', lx, lz, { scale: 1.05 * sc, yaw: baseYaw, allowTown: true });
                } else if (lm.kind === 'pond') {
                    props.push({ name: 'pond', x: lx, z: lz, height: 4.5 * sc, flip });
                }

                // 为 3D 地标建筑铺设精致微缩景深陈设（3D 红篷军需帐、木马车、3D 树篱/围栏、果园乔木与灌木）
                if (lm.kind === 'starfort') {
                    tryAux3dProp('stall', lx - 12.2, lz + 5.8, { scale: 1.0, yaw: 0.35, allowTown: true });
                    tryAux3dProp('stall', lx + 12.8, lz + 5.2, { scale: 0.96, yaw: -0.42, allowTown: true });
                    tryAux3dProp('cart', lx - 8.6, lz + 9.2, { scale: 1.05, yaw: 0.7, allowTown: true });
                    tryAuxBush(lx - 13.4, lz - 4.2, 2.2);
                    tryAuxBush(lx + 13.6, lz - 3.6, 2.0);
                    for (let k = -2; k <= 2; k++) {
                        if (k === 0) continue;
                        tryAux3dProp('hedge3d', lx + k * 4.8, lz + 11.4, { scale: 0.95, yaw: 0, allowTown: true });
                    }
                    tryAuxTree(lx - 15.2, lz - 6.4, 7.2, 0.35);
                    tryAuxTree(lx + 15.5, lz - 5.6, 6.8, -0.4);
                    tryRock(lx - 11.5, lz - 9.2, 1.1);
                } else if (lm.kind === 'redoubt') {
                    tryAux3dProp('stall', lx - 7.0, lz + 3.6, { scale: 0.92, yaw: 0.25, allowTown: true });
                    tryAux3dProp('cart', lx + 6.4, lz + 3.4, { scale: 0.95, yaw: -0.65, allowTown: true });
                    tryAuxBush(lx + 7.6, lz - 1.8, 1.9);
                    tryAux3dProp('fence3d', lx - 4.2, lz + 5.6, { scale: 0.95, yaw: 0.12, allowTown: true });
                    tryAux3dProp('fence3d', lx + 4.2, lz + 5.6, { scale: 0.95, yaw: -0.12, allowTown: true });
                } else if (lm.kind === 'church') {
                    for (let k = -1; k <= 1; k++) {
                        if (k === 0) continue;
                        tryAux3dProp('hedge3d', lx + k * 4.2, lz + 5.8, { scale: 1.0, yaw: 0, allowTown: true });
                    }
                    tryAuxBush(lx - 6.8, lz + 3.2, 2.0);
                    tryAuxBush(lx + 7.0, lz + 2.8, 1.8);
                    tryAuxTree(lx - 8.2, lz - 3.4, 7.6, 0.25);
                    tryAuxTree(lx + 8.6, lz - 2.8, 7.2, -0.35);
                    tryAuxTree(lx - 1.2, lz - 7.8, 6.8, 1.1);
                } else if (lm.kind === 'barracks') {
                    tryAux3dProp('stall', lx + 8.4, lz + 3.2, { scale: 0.98, yaw: -0.25, allowTown: true });
                    tryAux3dProp('cart', lx - 7.8, lz + 3.4, { scale: 1.05, yaw: 0.5, allowTown: true });
                    tryAux3dProp('fence3d', lx - 4.4, lz + 5.8, { scale: 0.95, yaw: 0, allowTown: true });
                    tryAux3dProp('fence3d', lx + 4.4, lz + 5.8, { scale: 0.95, yaw: 0, allowTown: true });
                    tryAuxTree(lx - 9.4, lz - 3.4, 6.9, 0.4);
                } else if (lm.kind === 'ruins') {
                    tryAuxBush(lx - 5.2, lz + 2.6, 1.9);
                    tryAuxBush(lx + 5.4, lz + 2.1, 1.7);
                    tryAux3dProp('fence3d', lx - 3.2, lz + 4.6, { scale: 0.9, yaw: 0.28, allowTown: true });
                    tryAuxTree(lx - 7.0, lz - 3.2, 6.5, 0.45);
                    tryAuxTree(lx + 7.2, lz - 2.6, 6.0, -0.5);
                    tryRock(lx + 4.2, lz + 3.8, 0.9);
                } else if (lm.kind === 'tents') {
                    tryAux3dProp('stall', lx - 5.2, lz + 1.8, { scale: 0.92 * sc, yaw: 0.35, allowTown: true });
                    tryAux3dProp('cart', lx + 5.0, lz + 2.1, { scale: 1.0 * sc, yaw: -0.5, allowTown: true });
                    tryAuxProp('haystack', lx + 7.0, lz - 0.8, 2.0, false);
                    tryAuxBush(lx - 7.2, lz + 2.8, 1.7);
                } else if (lm.compound || lm.kind === 'farmhouse') {
                    tryAuxProp('haystack', lx + 6.4, lz + 2.8, 2.3, false);
                    tryAux3dProp('cart', lx - 6.2, lz + 3.4, { scale: 1.02, yaw: 0.48, allowTown: true });
                    tryAuxBush(lx - 5.4, lz - 2.6, 1.9);
                    tryAuxBush(lx + 5.8, lz - 2.4, 1.75);
                    tryAux3dProp('fence3d', lx - 3.8, lz + 5.4, { scale: 0.95, yaw: 0.05, allowTown: true });
                    tryAux3dProp('fence3d', lx + 3.8, lz + 5.4, { scale: 0.95, yaw: -0.05, allowTown: true });
                    tryAuxTree(lx - 8.4, lz - 3.2, 7.0, 0.25);
                    tryAuxTree(lx + 8.6, lz - 2.2, 6.5, -0.35);
                    tryAuxTree(lx - 2.8, lz - 6.8, 6.2, 1.2);
                } else if (lm.kind === 'windmill') {
                    tryAux3dProp('cart', lx + 4.6, lz + 2.8, { scale: 1.0, yaw: -0.65, allowTown: true });
                    tryAux3dProp('fence3d', lx - 4.2, lz + 4.2, { scale: 0.92, yaw: 0.32, allowTown: true });
                    tryAuxBush(lx - 4.8, lz + 1.8, 1.8);
                    tryAuxTree(lx - 7.4, lz - 3.8, 6.4, 0.5);
                    tryRock(lx + 3.8, lz - 3.4, 0.85);
                }
            }

            // B. 渲染未被地标覆盖的农庄（严格 240px 半径去重；风车严格避开农舍 >= 165px 杜绝穿模！）
            layout.farms.forEach((f, idx) => {
                const coveredByLandmark = layout.landmarks.some(lm => Math.hypot(lm.x - f.x, lm.y - f.y) < 240);
                if (coveredByLandmark) return;

                const x = toX(f.x);
                const z = toZ(f.y);
                const farmScale = Math.max(0.85, Math.min(1.15, (f.w * SCALE) / 8.5));
                const flip = layout.ridgeOwner === 0;
                const yaw = flip ? Math.PI : 0;

                addBuilding('farmhouse', x, z - 0.6, { scale: farmScale, yaw, flip, minDistPx: 180 });

                // Optional nearby windmill placed safely outside 165px (>= 8.25 world units) from farmhouse & roads
                const wantsWindmill = idx === 0 || idx === 1 || layout.farms.length === 1;
                if (wantsWindmill) {
                    const offsetW = Math.max(f.w * SCALE * 0.95, 10.6);
                    const wx = x + (idx % 2 === 0 ? offsetW : -offsetW);
                    const wz = z - 3.4;
                    const wsx = fromX(wx);
                    const wsy = fromZ(wz);
                    if (isSafeMargin(wsx, wsy) && !nearAnyWall(wsx, wsy, 90)) {
                        addBuilding('windmill', wx, wz, {
                            scale: 0.96,
                            yaw: idx % 2 === 1 ? Math.PI * 0.85 : 0.2,
                            minDistPx: 170,
                        });
                    }
                }

                tryAuxProp('haystack', x + f.w * SCALE * 0.58, z + 3.0, 2.4, false);
                tryAux3dProp('cart', x - f.w * SCALE * 0.60, z + 3.4, { scale: 1.0, yaw: 0.45, allowTown: true });
                tryAux3dProp('fence3d', x - f.w * SCALE * 0.36, z + f.h * SCALE * 0.68, { scale: 0.95, yaw: 0.04, allowTown: true });
                tryAux3dProp('fence3d', x + f.w * SCALE * 0.36, z + f.h * SCALE * 0.68, { scale: 0.95, yaw: -0.04, allowTown: true });
                tryAuxBush(x - f.w * SCALE * 0.55, z - 2.8, 1.9);
                tryAuxTree(x - f.w * SCALE * 0.82, z - 3.2, 7.0, 0.25);
                tryAuxTree(x + f.w * SCALE * 0.92, z - 1.8, 6.4, -0.35);
                tryAuxTree(x + f.w * SCALE * 0.15, z - 6.4, 6.2, 1.05);
            });

            // C. 3D 欧洲古镇街区（喷泉广场 + 市集红篷 + 绿篱花坛 + 8-12 座双层 3D 欧式镇屋）
            const scatterTownZone = (zone: PolygonZone) => {
                const b = zone.bbox;
                if (!b || zone.points.length < 3) return;
                const cx = (b.minX + b.maxX) * 0.5;
                const cy = (b.minY + b.maxY) * 0.5;

                // 1) Civic town square centerpiece fountain + framed 3D hedges + market stall
                for (let fTry = 0; fTry < 24; fTry++) {
                    const fx = cx + (fTry === 0 ? -180 : (rng.next() - 0.5) * 900);
                    const fy = cy + (fTry === 0 ? -120 : (rng.next() - 0.5) * 750);
                    if (!pointInPoly(fx, fy, zone.points, b)) continue;
                    if (onRoad(fx, fy) || onRoad(fx + 65, fy) || onRoad(fx - 65, fy) || onRoad(fx, fy + 65) || onRoad(fx, fy - 65)) continue;
                    if (nearAnyWall(fx, fy, 130)) continue;
                    if (layout.landmarks.some(lm => Math.hypot(lm.x - fx, lm.y - fy) < 210)) continue;
                    const fwx = toX(fx);
                    const fwz = toZ(fy);
                    if (addBuilding('fountain', fwx, fwz, { scale: 1.05, yaw: 0, minDistPx: 140 })) {
                        tryAux3dProp('hedge3d', fwx - 4.6, fwz - 3.8, { scale: 0.95, yaw: 0.35, allowTown: true });
                        tryAux3dProp('hedge3d', fwx + 4.6, fwz - 3.8, { scale: 0.95, yaw: -0.35, allowTown: true });
                        tryAux3dProp('hedge3d', fwx - 4.6, fwz + 3.8, { scale: 0.95, yaw: -0.35, allowTown: true });
                        tryAux3dProp('hedge3d', fwx + 4.6, fwz + 3.8, { scale: 0.95, yaw: 0.35, allowTown: true });
                        tryAux3dProp('stall', fwx + 7.2, fwz - 1.2, { scale: 0.9, yaw: -Math.PI * 0.45, allowTown: true });
                        tryAuxTree(fwx - 8.2, fwz - 5.4, 6.4, 0.4);
                        tryAuxTree(fwx + 8.4, fwz + 5.2, 6.0, -0.6);
                        break;
                    }
                }

                const targetCount = rng.int(9, 13);
                let placed = 0;

                for (let attempt = 0; attempt < 115 && placed < targetCount; attempt++) {
                    const sx = b.minX + 60 + rng.next() * Math.max(20, b.maxX - b.minX - 120);
                    const sy = b.minY + 60 + rng.next() * Math.max(20, b.maxY - b.minY - 120);
                    if (!pointInPoly(sx, sy, zone.points, b)) continue;
                    if (distToPolyEdge(sx, sy, zone.points) < 55) continue;
                    if (isImpassable(sx, sy) || inWaterOrIce(sx, sy)) continue;
                    if (hasRiver && riverDistAt(sx, sy) < layout.river.width * 0.95) continue;
                    // Strictly avoid roads (including road shoulder clearance)
                    if (
                        onRoad(sx, sy) ||
                        onRoad(sx + 52, sy) ||
                        onRoad(sx - 52, sy) ||
                        onRoad(sx, sy + 52) ||
                        onRoad(sx, sy - 52)
                    ) {
                        continue;
                    }
                    // Strictly avoid stone walls & existing landmarks/buildings (extra clearance around wide Vauban starforts)
                    if (nearAnyWall(sx, sy, 155)) continue;
                    if (layout.landmarks.some(lm => Math.hypot(lm.x - sx, lm.y - sy) < (lm.kind === 'starfort' ? 360 : 185))) continue;

                    const wx = toX(sx);
                    const wz = toZ(sy);
                    // Orient neatly toward town plaza center with crisp architectural angles
                    const rawAngle = Math.atan2(-(cy - sy), cx - sx);
                    const snappedYaw = Math.round(rawAngle / (Math.PI / 4)) * (Math.PI / 4) + (rng.next() - 0.5) * 0.14;
                    const scale = 0.88 + rng.next() * 0.24;
                    const kind: BuildingKind = biome === 'scorched' && rng.next() < 0.4 ? 'ruins' : 'townhouse';

                    if (addBuilding(kind, wx, wz, { scale, yaw: snappedYaw, minDistPx: 150 })) {
                        placed++;
                        if (rng.next() < 0.58) {
                            tryAux3dProp('hedge3d', wx + (rng.next() - 0.5) * 6.2, wz + 4.2, {
                                scale: 0.85,
                                yaw: snappedYaw,
                                allowTown: true,
                            });
                        }
                        if (rng.next() < 0.38) {
                            tryAux3dProp('cart', wx + (rng.next() > 0.5 ? 4.8 : -4.8), wz + 2.6, {
                                scale: 0.92,
                                yaw: snappedYaw + 0.4,
                                allowTown: true,
                            });
                        }
                        if (rng.next() < 0.5) {
                            tryAuxTree(wx + (rng.next() - 0.5) * 8.5, wz - 4.6, 5.4 + rng.next() * 1.8);
                        }
                    }
                }
            };
            for (const zone of layout.zones) {
                if (zone.kind === 'town') {
                    scatterTownZone(zone);
                }
            }

            // D. 主干道/支路汇合处安全路旁田园聚落（仅当无 preset 地标时）
            const junctionSpots: { sx: number; sy: number }[] = [];
            for (let i = 0; i < layout.roads.length; i++) {
                const r = layout.roads[i];
                for (const ep of [r.points[0], r.points[r.points.length - 1]]) {
                    if (ep.x < 1800 || ep.x > WIDTH - 1800 || ep.y < 1400 || ep.y > HEIGHT - 1400) continue;
                    for (let j = 0; j < layout.roads.length; j++) {
                        if (i === j || layout.roads[j].width < r.width) continue;
                        for (const mp of layout.roads[j].points) {
                            if (Math.hypot(ep.x - mp.x, ep.y - mp.y) < 160) {
                                junctionSpots.push({ sx: (ep.x + mp.x) * 0.5, sy: (ep.y + mp.y) * 0.5 });
                                break;
                            }
                        }
                    }
                }
            }
            if (junctionSpots.length > 0 && layout.landmarks.length === 0) {
                const jp = junctionSpots[0];
                const offsets: [number, number][] = [
                    [-260, -280],
                    [260, -280],
                    [-260, 280],
                    [260, 280],
                ];
                for (const [ox, oy] of offsets) {
                    const hx = jp.sx + ox;
                    const hy = jp.sy + oy;
                    if (
                        isSafeMargin(hx, hy) &&
                        isSafeMargin(hx - 140, hy) &&
                        isSafeMargin(hx + 140, hy) &&
                        isSafeMargin(hx, hy - 110) &&
                        layout.farms.every(f => Math.hypot(f.x - hx, f.y - hy) > 420)
                    ) {
                        const wx = toX(hx);
                        const wz = toZ(hy);
                        addBuilding('farmhouse', wx + 5.2, wz + 0.5, { scale: 0.95, yaw: Math.PI, minDistPx: 165 });
                        addBuilding('windmill', wx - 5.2, wz - 1.2, { scale: 0.96, yaw: 0.25, minDistPx: 165 });
                        props.push({ name: 'haystack', x: wx + 9.2, z: wz + 2.4, height: 2.3, flip: false });
                        push3dTree('bush', wx - 8.4, wz + 2.0, 1.7);
                        push3dTree(pickBiomeTree(biome, rng), wx - 9.2, wz - 3.6, 7.2, 0.35);
                        push3dTree(pickBiomeTree(biome, rng), wx + 9.6, wz - 2.8, 6.6, -0.4);
                        push3dTree(pickBiomeTree(biome, rng), wx + 0.8, wz - 5.4, 6.2, 0.85);
                        break;
                    }
                }
            }

            // E. 3D 森林树木与林下 3D 灌木（按群系自动分配树种 + 严格剔除水域/悬崖/道路/建筑重叠）
            for (const t of treesFor(layout)) {
                if (isImpassable(t.x, t.y) || inWaterOrIce(t.x, t.y) || onRoad(t.x, t.y)) continue;
                if (hasRiver && riverDistAt(t.x, t.y) < layout.river.width * 0.72) continue;
                if (placedBuildings.some(pb => Math.hypot(pb.sx - t.x, pb.sy - t.y) < 115)) continue;
                const tx = toX(t.x);
                const tz = toZ(t.y);
                push3dTree(pickBiomeTree(biome, rng, t.crown), tx, tz, 6.8 * t.size, t.yaw);
                const extraBush = (biome === 'marsh' || biome === 'coastal') && rng.next() < 0.34;
                if (t.understory === 'Shrub' || extraBush) {
                    push3dTree('bush', tx + (rng.next() - 0.5) * 2.4, tz + 0.65 + rng.next() * 0.8, 1.45 + rng.next() * 0.7);
                }
            }

            // F. 欧陆乡间林荫大道：沿道路双肩安全布置 3D 路旁乔木、牧场木栅栏、灌木树篱与里程碑石
            for (const road of layout.roads) {
                if (road.points.length < 2) continue;
                const shoulderDist = Math.max(105, road.width * 0.82 + 56);
                let accum = 110;
                for (let pi = 0; pi < road.points.length - 1; pi++) {
                    const a = road.points[pi];
                    const b = road.points[pi + 1];
                    const segDx = b.x - a.x;
                    const segDy = b.y - a.y;
                    const segLen = Math.hypot(segDx, segDy);
                    if (segLen < 1) continue;
                    const ux = segDx / segLen;
                    const uy = segDy / segLen;
                    const nx = -uy;
                    const ny = ux;
                    const roadYaw = Math.atan2(-segDy, segDx);

                    for (let d = accum; d < segLen; d += 210) {
                        const px = a.x + ux * d;
                        const py = a.y + uy * d;
                        if (px < 420 || px > WIDTH - 420 || py < 360 || py > HEIGHT - 360) continue;
                        const inTown = zoneAt(px, py)?.kind === 'town';
                        for (const side of [-1, 1]) {
                            if (rng.next() < (inTown ? 0.68 : 0.36)) continue;
                            const dist = shoulderDist + rng.next() * 48;
                            const sx = px + nx * side * dist;
                            const sy = py + ny * side * dist;
                            if (!isSafeMargin(sx, sy)) continue;
                            if (nearAnyWall(sx, sy, 68)) continue;
                            if (placedBuildings.some(pb => Math.hypot(pb.sx - sx, pb.sy - sy) < 130)) continue;
                            const wx = toX(sx);
                            const wz = toZ(sy);
                            const roll = rng.next();
                            if (inTown) {
                                if (roll < 0.45) {
                                    tryAux3dProp('hedge3d', wx, wz, { scale: 0.82, yaw: roadYaw, allowTown: true });
                                } else if (roll < 0.78) {
                                    push3dTree(pickBiomeTree(biome, rng), wx, wz, 5.4 + rng.next() * 1.8);
                                } else {
                                    tryRock(wx, wz, 0.95, true);
                                }
                            } else if (roll < 0.34) {
                                push3dTree(pickBiomeTree(biome, rng), wx, wz, 5.8 + rng.next() * 2.4);
                                if (rng.next() < 0.55) {
                                    push3dTree('bush', wx + (rng.next() - 0.5) * 2.2, wz + (rng.next() - 0.5) * 2.2, 1.45 + rng.next() * 0.65);
                                }
                            } else if (roll < 0.64) {
                                tryAux3dProp('fence3d', wx, wz, { scale: 0.94, yaw: roadYaw + (rng.next() - 0.5) * 0.08 });
                            } else if (roll < 0.86) {
                                push3dTree('bush', wx, wz, 1.55 + rng.next() * 0.75);
                            } else if (roll < 0.95) {
                                tryRock(wx, wz, 1.0, true);
                            } else {
                                tryAux3dProp('cart', wx, wz, { scale: 0.92, yaw: roadYaw + (rng.next() - 0.5) * 0.3 });
                            }
                        }
                    }
                    accum = 210 - ((segLen - accum) % 210);
                }
            }

            // G. 田埂与高地碎石、灌木微集群（打破大面积草地/麦田的空旷感，同时保证行军畅通）
            for (const w of layout.walls) {
                tryRock(toX(w.x1) + (rng.next() - 0.5) * 1.6, toZ(w.y1) + (rng.next() - 0.5) * 1.6, 0.85);
                tryRock(toX(w.x2) + (rng.next() - 0.5) * 1.6, toZ(w.y2) + (rng.next() - 0.5) * 1.6, 0.85);
                if (rng.next() < 0.75) {
                    const mx = toX((w.x1 + w.x2) * 0.5) + (rng.next() - 0.5) * 2.2;
                    const mz = toZ((w.y1 + w.y2) * 0.5) + (rng.next() - 0.5) * 2.2;
                    tryAuxBush(mx, mz, 1.55 + rng.next() * 0.55);
                }
            }
            for (let i = 0; i < 64; i++) {
                const sx = 650 + rng.next() * (WIDTH - 1300);
                const sy = 550 + rng.next() * (HEIGHT - 1100);
                if (!isSafeMargin(sx, sy) || zoneAt(sx, sy)?.kind === 'town') continue;
                if (placedBuildings.some(pb => Math.hypot(pb.sx - sx, pb.sy - sy) < 160)) continue;
                const wx = toX(sx);
                const wz = toZ(sy);
                const r = rng.next();
                if (r < 0.42) {
                    tryRock(wx, wz, 0.8 + rng.next() * 0.65);
                    if (rng.next() < 0.6) tryAuxBush(wx + 1.4, wz + 0.8, 1.35 + rng.next() * 0.5);
                } else if (r < 0.76) {
                    push3dTree('bush', wx, wz, 1.5 + rng.next() * 0.75);
                } else {
                    tryAux3dProp('fence3d', wx, wz, { scale: 0.92, yaw: (rng.next() > 0.5 ? 0 : Math.PI * 0.5) + (rng.next() - 0.5) * 0.2 });
                }
            }
        }

        // 1. 南北边缘带内侧稀疏低矮树篱、3D 灌木丛与群系 3D 乔木
        const bands: [number, number][] = [
            [90, 390],
            [HEIGHT - 390, HEIGHT - 90],
        ];
        for (const [yMin, yMax] of bands) {
            for (let i = 0; i < 42; i++) {
                const sx = 280 + (i / 42) * (WIDTH - 560) + (rng.next() - 0.5) * 180;
                const sy = yMin + rng.next() * (yMax - yMin);
                if (!isSafeMargin(sx, sy)) continue;
                if (placedBuildings.some(pb => Math.hypot(pb.sx - sx, pb.sy - sy) < 140)) continue;
                const r = rng.next();
                if (r < 0.45) {
                    const segs = rng.int(2, 4);
                    const wx = toX(sx);
                    const wz = toZ(sy);
                    for (let k = 0; k < segs; k++) {
                        tryAuxProp('hedge', wx + k * 2.1, wz + Math.sin(k + i) * 0.35, 1.2 + rng.next() * 0.45, k % 2 === 1);
                    }
                } else if (r < 0.78) {
                    push3dTree('bush', toX(sx), toZ(sy), 1.6 + rng.next() * 0.85);
                } else {
                    push3dTree(pickBiomeTree(biome, rng), toX(sx), toZ(sy), 6.0 + rng.next() * 2.8);
                }
            }
        }

        // 2. 路肩与两侧近景 3D 农舍、风车、树篱与灌木（严格避开海面/冰湖/禁区与已有地标）
        const roadsideAnchors: { x: number; y: number; hero: BuildingKind | LightPropArt }[] = [
            { x: 260, y: HEIGHT * 0.5 - 320, hero: biome === 'scorched' ? 'ruins' : 'farmhouse' },
            { x: 520, y: HEIGHT * 0.5 + 345, hero: biome === 'scorched' ? 'tents' : 'windmill' },
            { x: WIDTH - 270, y: HEIGHT * 0.5 - 320, hero: biome === 'scorched' ? 'tents' : 'windmill' },
            { x: WIDTH - 530, y: HEIGHT * 0.5 + 345, hero: biome === 'scorched' ? 'ruins' : 'farmhouse' },
        ];
        for (const rs of roadsideAnchors) {
            if (!isSafeMargin(rs.x, rs.y)) continue;
            const wx = toX(rs.x);
            const wz = toZ(rs.y);
            const flip = rs.x > WIDTH / 2;
            if (isBuildingKind(rs.hero)) {
                const ok = addBuilding(rs.hero, wx, wz, {
                    scale: rs.hero === 'windmill' ? 0.94 : 0.92,
                    yaw: flip ? Math.PI : 0,
                    flip,
                    minDistPx: 220,
                });
                if (!ok) continue;
            } else {
                props.push({ name: rs.hero, x: wx, z: wz, height: 4.8, flip });
            }
            tryAuxProp('haystack', wx + 4.4, wz + 1.8, 2.1, false);
            tryAuxBush(wx - 4.0, wz + 2.0, 1.65);
            for (let k = -2; k <= 2; k++) {
                tryAuxProp('hedge', wx + k * 2.2, wz + (rs.y < HEIGHT / 2 ? 3.8 : -3.8), 1.25, k % 2 === 0);
            }
        }
        for (const sideLeft of [true, false]) {
            for (let i = 0; i < 16; i++) {
                const sx = sideLeft ? 120 + rng.next() * 600 : WIDTH - 120 - rng.next() * 600;
                const sy = HEIGHT * 0.5 + (rng.next() > 0.5 ? 1 : -1) * (270 + rng.next() * 440);
                if (!isSafeMargin(sx, sy)) continue;
                const r = rng.next();
                if (r < 0.52) {
                    props.push({ name: 'hedge', x: toX(sx), z: toZ(sy), height: 1.15 + rng.next() * 0.35, flip: rng.next() > 0.5 });
                } else if (r < 0.85) {
                    push3dTree('bush', toX(sx), toZ(sy), 1.5 + rng.next() * 0.65);
                } else {
                    props.push({ name: 'haystack', x: toX(sx), z: toZ(sy), height: 1.9, flip: rng.next() > 0.5 });
                }
            }
        }

        // 3. 地图外侧远景 3D 欧洲聚落与地平线 3D 森林轮廓
        const outerAnchors: { x: number; y: number; hero: BuildingKind }[] = [
            { x: WIDTH * 0.16, y: -380, hero: 'windmill' },
            { x: WIDTH * 0.49, y: -480, hero: 'farmhouse' },
            { x: WIDTH * 0.82, y: -420, hero: 'church' },
            { x: WIDTH * 0.22, y: HEIGHT + 390, hero: 'farmhouse' },
            { x: WIDTH * 0.56, y: HEIGHT + 470, hero: 'windmill' },
            { x: WIDTH * 0.86, y: HEIGHT + 380, hero: 'windmill' },
            { x: -460, y: HEIGHT * 0.22, hero: 'farmhouse' },
            { x: -520, y: HEIGHT * 0.79, hero: 'church' },
            { x: WIDTH + 460, y: HEIGHT * 0.2, hero: 'windmill' },
            { x: WIDTH + 510, y: HEIGHT * 0.82, hero: 'farmhouse' },
        ];
        for (const a of outerAnchors) {
            if (!isSafeOuter(a.x, a.y)) continue;
            const wx = toX(a.x);
            const wz = toZ(a.y);
            const hero: BuildingKind = biome === 'scorched' && a.hero === 'farmhouse' ? 'ruins' : a.hero;
            addBuilding(hero, wx, wz, {
                scale: hero === 'church' ? 1.05 : 1.0,
                yaw: (rng.next() - 0.5) * Math.PI * 2,
                minDistPx: 220,
            });
            props.push({ name: 'haystack', x: wx + 5.6, z: wz + 2.6, height: 2.6, flip: false });
            props.push({ name: 'haystack', x: wx - 5.2, z: wz + 3.2, height: 2.3, flip: true });
            for (let k = 0; k < 4; k++) {
                push3dTree(
                    pickBiomeTree(biome, rng),
                    wx + (rng.next() - 0.5) * 26,
                    wz + (rng.next() - 0.5) * 16,
                    6.8 + rng.next() * 3.6,
                );
            }
            for (let k = -1; k <= 1; k++) {
                props.push({ name: 'hedge', x: wx + k * 2.6, z: wz + 5.2, height: 1.4, flip: k === 0 });
            }
        }

        for (let i = 0; i < 65; i++) {
            const top = i % 2 === 0;
            const sx = -700 + rng.next() * (WIDTH + 1400);
            const sy = top ? -160 - rng.next() * 750 : HEIGHT + 160 + rng.next() * 750;
            if (!isSafeOuter(sx, sy)) continue;
            const isBush = rng.next() < (biome === 'coastal' || biome === 'marsh' ? 0.34 : 0.24);
            const species: TreeSpecies = isBush ? 'bush' : pickBiomeTree(biome, rng);
            push3dTree(species, toX(sx), toZ(sy), isBush ? 2.0 + rng.next() * 1.0 : 6.4 + rng.next() * 4.0);
        }

        // 4. Rebuild True 3D Pixel-Style Buildings & Fortifications (Vauban Starfort, Castle Walls, Bunkers, Fences!)
        const fortList: FortPlacement[] = [];
        for (let i = 0; i < buildingList.length; i++) {
            const b = buildingList[i];
            if (b.kind === 'starfort') {
                fortList.push({
                    kind: 'vauban_starfort',
                    x: b.x,
                    z: b.z,
                    yaw: b.yaw ?? -Math.PI * 0.25,
                    scale: b.scale ?? 1.0,
                    faction: b.x > 0 ? 'coalition' : 'imperial',
                });
                // Flanking stone curtain walls & palisade stakes around starfort approach
                fortList.push({
                    kind: 'palisade_fence',
                    x: b.x - 16,
                    z: b.z + 15,
                    length: 11,
                    yaw: 0.22,
                    fence: 'cheval_de_frise',
                });
                fortList.push({
                    kind: 'palisade_fence',
                    x: b.x + 16,
                    z: b.z + 15,
                    length: 11,
                    yaw: -0.22,
                    fence: 'cheval_de_frise',
                });
            } else if (b.kind === 'redoubt') {
                const isCitadel = i % 2 === 0;
                fortList.push({
                    kind: isCitadel ? 'castle_citadel' : 'field_bunker',
                    x: b.x,
                    z: b.z,
                    yaw: b.yaw ?? 0,
                    scale: isCitadel ? (b.scale ?? 1) * 0.92 : (b.scale ?? 1) * 1.12,
                    faction: b.x > 0 ? 'coalition' : 'imperial',
                });
                fortList.push({
                    kind: 'palisade_fence',
                    x: b.x,
                    z: b.z + (isCitadel ? 10.5 : 6.2),
                    length: isCitadel ? 12 : 9,
                    yaw: b.yaw ?? 0,
                    fence: isCitadel ? 'dry_stone' : 'stakes',
                });
            }
        }
        // Upgrade layout.walls into true 3D stone curtain wall lines (skipping any water-overlapping walls!)
        for (const w of layout.walls) {
            const mx = (w.x1 + w.x2) * 0.5;
            const my = (w.y1 + w.y2) * 0.5;
            if (inWaterOrIce(mx, my, 40) || inWaterOrIce(w.x1, w.y1, 20) || inWaterOrIce(w.x2, w.y2, 20)) continue;
            fortList.push({
                kind: 'stone_wall_line',
                x: toX(w.x1),
                z: toZ(w.y1),
                end: { x: toX(w.x2), z: toZ(w.y2) },
                faction: mx > WIDTH * 0.5 ? 'coalition' : 'imperial',
            });
        }
        // Ensure every major battlefield showcases an iconic Vauban Starfort or Castle Citadel with rampart guns on safe high ground!
        const hasGrandFort = fortList.some(f => f.kind === 'vauban_starfort' || f.kind === 'castle_citadel');
        if (!hasGrandFort) {
            const candidates: [number, number, 'coalition' | 'imperial'][] = [
                [WIDTH * 0.72, HEIGHT * 0.24, 'coalition'],
                [WIDTH * 0.28, HEIGHT * 0.24, 'imperial'],
                [WIDTH * 0.74, HEIGHT * 0.76, 'coalition'],
                [WIDTH * 0.50, HEIGHT * 0.18, 'coalition'],
            ];
            for (const [cx, cy, fac] of candidates) {
                const riverClear = !hasRiver || riverDistAt(cx, cy) > layout.river.width * 0.9 + 260;
                if (!inWaterOrIce(cx, cy, 180) && riverClear && !onRoad(cx, cy)) {
                    const fx = toX(cx);
                    const fz = toZ(cy);
                    fortList.push({
                        kind: 'vauban_starfort',
                        x: fx,
                        z: fz,
                        yaw: fac === 'coalition' ? Math.PI * 0.75 : -Math.PI * 0.25,
                        scale: 1.0,
                        faction: fac,
                    });
                    fortList.push({
                        kind: 'stone_wall_line',
                        x: fx - 26,
                        z: fz + 22,
                        end: { x: fx - 10, z: fz + 25 },
                        faction: fac,
                    });
                    fortList.push({
                        kind: 'palisade_fence',
                        x: fx + 18,
                        z: fz + 23,
                        length: 13,
                        yaw: -0.18,
                        fence: 'cheval_de_frise',
                    });
                    break;
                }
            }
        }
        // All stone walls here have explicit endpoints, including the fallback curtain wall.
        const regularBuildings: BuildingPlacement[] = [];
        const fortClearance = { vauban_starfort: 29, castle_citadel: 16, field_bunker: 9 };
        for (const [i, b] of buildingList.entries()) {
            if (b.kind === 'starfort' || b.kind === 'redoubt') continue;
            const wallGap = b.kind === 'church' || b.kind === 'windmill' ? 11.5 : 10.5;
            const blocked = fortList.some(f => {
                if (f.kind === 'palisade_fence') return false;
                if (f.kind === 'stone_wall_line') {
                    return distToPointSeg(b.x, b.z, f.x, f.z, f.end!.x, f.end!.z) < wallGap;
                }
                return Math.hypot(b.x - f.x, b.z - f.z) < fortClearance[f.kind];
            });
            if (blocked) continue;
            if (b.kind === 'fence3d') {
                fortList.push({
                    kind: 'palisade_fence', x: b.x, z: b.z, length: 7.5 * (b.scale ?? 1),
                    yaw: b.yaw ?? 0, fence: i % 3 === 0 ? 'dry_stone' : 'stakes',
                });
            } else {
                regularBuildings.push(b);
            }
        }
        // Use only final placements: forced landmarks may have moved and fallback forts
        // and their curtain walls do not exist in the simulation's source layout.
        this.visualObstacles = [];
        this.fortExclusions = [];
        const circle = (x: number, z: number, r: number) => {
            this.visualObstacles.push({ x: fromX(x), y: fromZ(z), halfX: r / SCALE, halfY: r / SCALE, round: true });
        };
        const box = (x: number, z: number, length: number, width: number, yaw: number) => {
            this.visualObstacles.push({ x: fromX(x), y: fromZ(z), halfX: length / (2 * SCALE),
                halfY: width / (2 * SCALE), round: false, yaw });
        };
        for (const b of regularBuildings) {
            const scale = b.scale ?? 1;
            if (b.kind === 'hedge3d') {
                box(b.x, b.z, 5 * scale, 1.6 * scale, b.yaw ?? 0);
                continue;
            }
            const radius = b.kind === 'church' ? 8 : b.kind === 'windmill' ? 7.75 :
                ['cart', 'stall', 'fountain'].includes(b.kind) ? 3.25 : 6.75;
            circle(b.x, b.z, radius * scale);
        }
        for (const f of fortList) {
            if (f.kind === 'stone_wall_line' || f.kind === 'palisade_fence') {
                const dx = f.end ? f.end.x - f.x : 0, dz = f.end ? f.end.z - f.z : 0;
                const length = f.end ? Math.hypot(dx, dz) : f.length ?? 8;
                const width = f.kind === 'stone_wall_line' ? 3.8 : f.fence === 'cheval_de_frise' ? 2.4 : .72;
                box(f.x + dx / 2, f.z + dz / 2, length, width, f.end ? -Math.atan2(dz, dx) : f.yaw ?? 0);
            } else if (f.kind === 'field_bunker') {
                circle(f.x, f.z, 5.75 * (f.scale ?? 1));
            } else {
                const star = f.kind === 'vauban_starfort';
                circle(f.x, f.z, star ? 26.5 : 13.75);
                this.fortExclusions.push({ x: f.x, z: f.z, radius: star ? 26.5 : 14.5 });
                // The four pointed bastions / corner turrets extend beyond the central circle.
                const scale = T.MathUtils.clamp(f.scale ?? 1, .96, 1.04);
                for (let i = 0; i < 4; i++) {
                    const a = Math.PI / 4 + i * Math.PI / 2 - (f.yaw ?? 0);
                    const d = (star ? 17.8 : 9) * Math.SQRT2 * scale;
                    const x = f.x + Math.cos(a) * d, z = f.z + Math.sin(a) * d;
                    const tipRadius = (star ? 5.1 : 2.1) * scale;
                    circle(x, z, tipRadius);
                    this.fortExclusions.push({ x, z, radius: tipRadius + 1 });
                }
            }
        }
        this.buildings.setVisible(true);
        this.buildings.rebuild(regularBuildings, biome);
        this.fortifications.rebuild(fortList, biome);

        // 4b. Upload weathered 3D limestone field boulders & milestones (1 draw call)
        if (this.rockMesh && this.rockMat) {
            const rockHex =
                biome === 'winter'
                    ? 0xa4aeb8
                    : biome === 'scorched'
                      ? 0x5c5752
                      : biome === 'coastal'
                        ? 0xc2b498
                        : 0x9b9484;
            this.rockMat.color.setHex(rockHex);
            const ro = new T.Object3D();
            const rCol = new T.Color();
            const rCount = Math.min(this.rockMesh.instanceMatrix.count, rocks.length);
            for (let i = 0; i < rCount; i++) {
                const rk = rocks[i];
                ro.position.set(rk.x, terrainHeight(rk.x, rk.z) + rk.sy * 0.25, rk.z);
                ro.rotation.set(0, rk.yaw, 0);
                ro.scale.set(rk.sx, rk.sy, rk.sz);
                ro.updateMatrix();
                this.rockMesh.setMatrixAt(i, ro.matrix);
                const br = 0.82 + ((i * 37) % 100) / 300;
                this.rockMesh.setColorAt(i, rCol.setRGB(br, br * 0.98, br * 0.94));
            }
            this.rockMesh.count = rCount;
            if (rCount > 0) {
                upload(this.rockMesh.instanceMatrix, rCount);
                if (this.rockMesh.instanceColor) upload(this.rockMesh.instanceColor, rCount);
            }
        }

        // 5. Global clearance sanitizer + upload lightweight pixel-art prop sprite batch (eliminates river haystacks & bridge/building overlap!)
        const nearAnyBridgePx = (sx: number, sy: number, padPx: number) => {
            for (let bi = 0; bi < layout.bridges.length; bi++) {
                const br = layout.bridges[bi];
                if (Math.hypot(sx - br.x, sy - br.y) < Math.max(br.w, br.h) * 0.78 + padPx) return true;
            }
            return false;
        };
        const nearAnyBuildingPx = (sx: number, sy: number, treePadPx: number) => {
            for (let bi = 0; bi < placedBuildings.length; bi++) {
                const pb = placedBuildings[bi];
                const r =
                    pb.kind === 'starfort'
                        ? 540
                        : pb.kind === 'windmill' || pb.kind === 'church' || pb.kind === 'redoubt'
                          ? 235
                          : pb.kind === 'farmhouse' || pb.kind === 'barracks' || pb.kind === 'townhouse'
                            ? 200
                            : 120;
                const courtyard = pb.kind === 'farmhouse' || pb.kind === 'townhouse' || pb.kind === 'church' ||
                    pb.kind === 'barracks' || pb.kind === 'windmill' || pb.kind === 'ruins';
                const clearance = Math.max(r + treePadPx, courtyard ? 9.5 / SCALE : 0);
                if (Math.hypot(sx - pb.sx, sy - pb.sy) < clearance) return true;
            }
            for (let fi = 0; fi < fortList.length; fi++) {
                const fl = fortList[fi];
                if (fl.kind !== 'vauban_starfort' && fl.kind !== 'castle_citadel') continue;
                const fsx = fromX(fl.x);
                const fsy = fromZ(fl.z);
                const r = fl.kind === 'vauban_starfort' ? 560 : 280;
                if (Math.hypot(sx - fsx, sy - fsy) < r + treePadPx) return true;
            }
            return false;
        };

        const cleanProps = props.filter(p => {
            if (p.name === 'pond') return true;
            const sx = fromX(p.x);
            const sy = fromZ(p.z);
            if (inWaterOrIce(sx, sy, 90)) return false;
            if (hasRiver && riverDistAt(sx, sy) < layout.river.width * 1.08 + 115) return false;
            if (nearAnyBridgePx(sx, sy, 145)) return false;
            return true;
        });

        if (this.propMesh && this.propUv) {
            cleanProps.sort((a, b) => a.z - b.z);
            const cap = this.propMesh.instanceMatrix.count;
            const count = Math.min(cap, cleanProps.length);
            const o = new T.Object3D();
            for (let i = 0; i < count; i++) {
                const p = cleanProps[i];
                const rect = this.rects.get(p.name) ?? this.rects.values().next().value;
                if (!rect) continue;
                o.position.set(p.x, terrainHeight(p.x, p.z) - 0.14, p.z);
                o.rotation.set(0, 0, 0);
                o.scale.set(p.height * rect.aspect * (p.flip ? -1 : 1), p.height, 1);
                o.updateMatrix();
                this.propMesh.setMatrixAt(i, o.matrix);
                this.propUv.setXYZW(i, rect.u, rect.v, rect.uw, rect.vh);
            }
            this.propMesh.count = count;
            upload(this.propMesh.instanceMatrix, count);
            upload(this.propUv, count);
        }

        // 6. Upload all 4 true 3D ez-tree species InstancedMesh pools (strictly sanitized against river, bridges & buildings!)
        const bySpecies: Record<TreeSpecies, TreePlacement[]> = {
            oak: [],
            beech: [],
            spruce: [],
            bush: [],
        };
        for (let i = 0; i < trees.length; i++) {
            const tr = trees[i];
            const sx = fromX(tr.x);
            const sy = fromZ(tr.z);
            if (inWaterOrIce(sx, sy, 95)) continue;
            if (hasRiver && riverDistAt(sx, sy) < layout.river.width * 1.04 + 100) continue;
            if (nearAnyBridgePx(sx, sy, 175)) continue;
            if (tr.species !== 'bush' && nearAnyBuildingPx(sx, sy, 25)) continue;
            if (tr.species === 'bush' && nearAnyBuildingPx(sx, sy, -55)) continue;
            bySpecies[tr.species].push(tr);
        }

        const o = new T.Object3D();
        o.rotation.order = 'YXZ';
        const leafCol = new T.Color();
        const trunkCol = new T.Color();

        for (const [species, pool] of this.treePools) {
            const list = bySpecies[species];
            const count = Math.min(pool.capacity, list.length);
            for (let i = 0; i < count; i++) {
                const t = list[i];
                const trng = new Rng(Math.floor(t.seed) + i * 31 + 1815);
                const gy = terrainHeight(t.x, t.z) - (species === 'bush' ? 0.12 : 0.22);
                const wStretch = 0.88 + trng.next() * 0.26;
                const dStretch = 0.88 + trng.next() * 0.26;

                o.position.set(t.x, gy, t.z);
                o.rotation.set(t.leanX, t.yaw, t.leanZ);
                o.scale.set(t.height * wStretch, t.height, t.height * dStretch);
                o.updateMatrix();

                pool.trunkMesh.setMatrixAt(i, o.matrix);
                pool.leavesMesh.setMatrixAt(i, o.matrix);

                // Organic per-instance foliage variation (0.85..1.15 brightness + subtle warm/cool hue drift)
                const bright = 0.85 + trng.next() * 0.3;
                const hueShift = (trng.next() - 0.5) * 0.09;
                leafCol.setRGB(
                    Math.max(0.55, Math.min(1.22, bright + hueShift)),
                    Math.max(0.55, Math.min(1.22, bright + hueShift * 0.35)),
                    Math.max(0.55, Math.min(1.22, bright - hueShift * 0.65)),
                );
                pool.leavesMesh.setColorAt(i, leafCol);

                const bBright = 0.86 + trng.next() * 0.26;
                trunkCol.setRGB(bBright, bBright * 0.98, bBright * 0.95);
                pool.trunkMesh.setColorAt(i, trunkCol);
            }

            pool.trunkMesh.count = count;
            pool.leavesMesh.count = count;
            if (count > 0) {
                upload(pool.trunkMesh.instanceMatrix, count);
                upload(pool.leavesMesh.instanceMatrix, count);
                if (pool.leavesMesh.instanceColor) upload(pool.leavesMesh.instanceColor, count);
                if (pool.trunkMesh.instanceColor) upload(pool.trunkMesh.instanceColor, count);
            }
        }
    }
}

export class Scenery {
    private vista: SceneryVistaBatch;

    constructor(scene: T.Scene, wind: { value: number }) {
        this.vista = new SceneryVistaBatch(scene, wind);
    }

    async load(treeKit: TreeKit, onProgress?: LoadingProgress) {
        await this.vista.load(treeKit, onProgress);
    }

    rebuild() {
        this.vista.rebuild(true);
    }

    getVisualObstacles(): readonly VisualObstacle[] { return this.vista.visualObstacles; }
    getFortExclusions(): readonly FortExclusion[] { return this.vista.fortExclusions; }

    update(dt: number, cameraYaw = 0) {
        this.vista.update(dt, cameraYaw);
    }

    damageBuildingsNear(wx: number, wz: number, radius = 10) {
        this.vista.damageBuildingsNear(wx, wz, radius);
    }

    getRampartSlots(): readonly RampartSlot[] {
        return this.vista.getRampartSlots();
    }
}
