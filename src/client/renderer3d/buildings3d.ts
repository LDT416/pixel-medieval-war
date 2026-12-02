import type { LoadingProgress } from '../ui/loadingProgress';
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BiomeId } from '../../sim/maps';
import { Rng } from '../../sim/rng';
import { terrainHeight } from './terrain3d';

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
    | 'hedge3d';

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
    aoRadius?: number;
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
 * and keeps strictly position + normal + uv attributes.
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
        if (key !== 'position' && key !== 'normal' && key !== 'uv') {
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

interface ArchTextures {
    plaster: T.Texture;
    stone: T.Texture;
    roofRed: T.Texture;
    roofSlate: T.Texture;
    timber: T.Texture;
    ready: boolean;
}

const ARCH_TEXTURE_URLS = {
    plaster: './models/buildings/textures/tex_1815_plaster_timber.webp',
    stone: './models/buildings/textures/tex_1815_stone_masonry.webp',
    roofRed: './models/buildings/textures/tex_1815_roof_terracotta.webp',
    roofSlate: './models/buildings/textures/tex_1815_roof_slate.webp',
    timber: './models/buildings/textures/tex_1815_timber_wood.webp',
} as const;

function makeFallbackPixel(r: number, g: number, b: number): T.DataTexture {
    const tex = new T.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1, T.RGBAFormat);
    tex.colorSpace = T.SRGBColorSpace;
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.needsUpdate = true;
    return tex;
}

/**
 * Replaces Kenney's flat-color palette swatches at fragment time using exact semantic color routing
 * from the original colormap + triplanar architectural UV projection onto 5 GPT-painted 1024x1024
 * 1815 European painterly textures (plaster/timber, stone ashlar, terracotta tiles, slate shingles, oak wood),
 * plus screen-space micro-relief shading, mortar roughness modulation, and ground-contact AO.
 */
function createEuropeanMaterial(
    map: T.Texture | null,
    baseColor: number,
    arch: ArchTextures,
    mode: 'town' | 'castle' | 'ruins' | 'plinth',
): T.MeshStandardMaterial {
    if (map) {
        map.colorSpace = T.SRGBColorSpace;
        map.anisotropy = 4;
        map.needsUpdate = true;
    }
    const isRuins = mode === 'ruins';
    const isCastle = mode === 'castle';
    const isPlinth = mode === 'plinth';
    const mat = new T.MeshStandardMaterial({
        map: isPlinth ? undefined : (map ?? undefined),
        color: baseColor,
        roughness: isRuins || isPlinth ? 0.94 : 0.86,
        metalness: 0.04,
    });
    mat.customProgramCacheKey = () => `buildings-eu1815-gpt-${mode}-v3`;
    mat.onBeforeCompile = s => {
        s.uniforms.uTexPlaster = { value: arch.plaster };
        s.uniforms.uTexStone = { value: arch.stone };
        s.uniforms.uTexRoofRed = { value: arch.roofRed };
        s.uniforms.uTexRoofSlate = { value: arch.roofSlate };
        s.uniforms.uTexTimber = { value: arch.timber };
        s.uniforms.uHasArch = { value: arch.ready ? 1.0 : 0.0 };

        s.vertexShader =
            'varying vec3 vBldgLocalPos;\nvarying vec3 vBldgLocalNrm;\n' +
            s.vertexShader.replace(
                '#include <begin_vertex>',
                `#include <begin_vertex>
                 vBldgLocalPos = position;
                 vBldgLocalNrm = normal;`,
            );
        s.fragmentShader =
            `uniform sampler2D uTexPlaster, uTexStone, uTexRoofRed, uTexRoofSlate, uTexTimber;
             uniform float uHasArch;
             varying vec3 vBldgLocalPos;
             varying vec3 vBldgLocalNrm;\n` +
            s.fragmentShader
                .replace(
                    '#include <map_fragment>',
                    `#ifdef USE_MAP
                     vec4 rawKenney = texture2D(map, vMapUv);
                     #else
                     vec4 rawKenney = vec4(1.0);
                     #endif
                     if (uHasArch > 0.5) {
                         vec3 an = abs(normalize(vBldgLocalNrm));
                         // Architectural triplanar UVs: walls map cleanly horizontally & vertically; roofs run down-slope
                         vec2 wallUv = (an.x > an.z) ? vec2(vBldgLocalPos.z, vBldgLocalPos.y) : vec2(vBldgLocalPos.x, vBldgLocalPos.y);
                         wallUv *= 0.36;
                         vec2 topUv = vBldgLocalPos.xz * 0.34;
                         vec2 roofUv = (an.x > an.z)
                             ? vec2(vBldgLocalPos.z, vBldgLocalPos.y * 1.2 + vBldgLocalPos.x * 0.42) * 0.42
                             : vec2(vBldgLocalPos.x, vBldgLocalPos.y * 1.2 + vBldgLocalPos.z * 0.42) * 0.42;

                         vec3 texPlaster = texture2D(uTexPlaster, wallUv).rgb;
                         vec3 texStone = mix(texture2D(uTexStone, wallUv).rgb, texture2D(uTexStone, topUv).rgb, smoothstep(0.65, 0.90, an.y));
                         vec3 texRoofRed = texture2D(uTexRoofRed, roofUv).rgb;
                         vec3 texRoofSlate = texture2D(uTexRoofSlate, roofUv).rgb;
                         vec3 texTimber = texture2D(uTexTimber, wallUv * 1.15).rgb;

                         ${
                             isPlinth
                                 ? `vec3 painted = texStone * vec3(1.05, 1.02, 0.98);`
                                 : `
                         // Exact semantic routing from RAW Kenney colormap linear RGB (untinted by mat.color!)
                         vec3 kc = rawKenney.rgb;
                         float kMax = max(kc.r, max(kc.g, kc.b));
                         float kLum = dot(kc, vec3(0.299, 0.587, 0.114));

                         vec3 painted = texStone * 1.38;
                         if (kMax < 0.08) {
                             // Dark ironwork / leaded window pane recesses
                             painted = mix(texTimber * 0.35, vec3(0.055, 0.068, 0.085), 0.58);
                         } else if (kc.g > kc.r * 2.0 && kc.g > kc.b * 1.3) {
                             // Kenney teal-green roofs -> authentic 1815 Belgian dark blue-grey slate shingles
                             painted = texRoofSlate * 1.28;
                         } else if (kc.b > kc.r * 2.1 && kc.b > 0.35) {
                             // Horizontal fountain basin water vs pitched blue-grey European slate roofs
                             painted = (an.y > 0.85) ? vec3(0.20, 0.56, 0.68) : texRoofSlate * 1.32;
                         } else if (kc.r > kc.g * 2.2 && kc.r > kc.b * 3.0) {
                             // Kenney red/orange terracotta roofs -> sunlit weathered 1815 terracotta clay tiles
                             painted = texRoofRed * 1.48;
                         } else if (kc.r > kc.b * 3.5 && kc.g < kc.r * 0.65 && kLum < 0.35) {
                             // ONLY genuine dark brown timber beams, doors, shutters, carts, windmill sails
                             painted = texTimber * 1.32;
                         } else if (kLum > 0.45 && kc.r >= kc.b * 0.90) {
                             // Warm cream / ivory / beige facades -> Belgian half-timber lime plaster (or warm castle limestone)
                             painted = ${isCastle ? 'texStone * 1.44' : 'texPlaster * 1.36'};
                         } else {
                             // Cool grey stone blocks, towers, churches, chimneys, starfort ramparts
                             painted = texStone * 1.42;
                         }
                         ${isRuins ? 'painted = mix(vec3(dot(painted, vec3(0.299, 0.587, 0.114))), painted, 0.45) * vec3(0.76, 0.72, 0.68);' : ''}
                         `
                         }

                         // Micro-relief contrast & gentle ground-contact AO
                         float pLum = dot(painted, vec3(0.299, 0.587, 0.114));
                         float microRelief = clamp((dFdx(pLum) - dFdy(pLum)) * 1.5, -0.11, 0.11);
                         float baseAo = mix(0.80, 1.0, smoothstep(-0.2, 1.8, vBldgLocalPos.y));
                         diffuseColor.rgb *= painted * (1.0 + microRelief) * baseAo;
                     } else {
                         diffuseColor *= rawKenney;
                         float bLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
                         diffuseColor.rgb = mix(vec3(bLum), diffuseColor.rgb, ${isRuins ? '0.48' : '0.76'});
                         float baseAo = mix(0.76, 1.0, smoothstep(0.0, 2.2, vBldgLocalPos.y));
                         diffuseColor.rgb *= baseAo;
                     }`,
                )
                .replace(
                    '#include <lights_fragment_end>',
                    `#include <lights_fragment_end>
                     // Soft painterly skylight bounce so shaded walls never crush to pitch-black
                     reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.22, 0.23, 0.26);`,
                )
                .replace(
                    '#include <roughnessmap_fragment>',
                    `#include <roughnessmap_fragment>
                     float texL = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
                     roughnessFactor = clamp(roughnessFactor + (0.28 - texL) * 0.20, 0.66, 0.96);`,
                );
    };
    return mat;
}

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
    private hedgeMat: T.MeshLambertMaterial | null = null;
    private waterMat: T.MeshStandardMaterial | null = null;
    private aoDiscGeom: T.PlaneGeometry | null = null;
    private aoDiscMat: T.MeshBasicMaterial | null = null;
    private blades: { mesh: T.Object3D; speed: number }[] = [];
    private loaded = false;
    private activeDrawCalls = 0;

    constructor(scene: T.Scene) {
        this.group.name = 'Buildings3d';
        scene.add(this.group);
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
                        this.parts.set(`${job.kit}/${job.name}`, geom);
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

        // Load 5 GPT-painted seamless 1815 European architectural textures in parallel with GLBs
        const texLoader = new T.TextureLoader();
        const loadArchTex = async (url: string, r: number, g: number, b: number): Promise<{ tex: T.Texture; ok: boolean }> => {
            try {
                const t = await texLoader.loadAsync(url);
                t.colorSpace = T.SRGBColorSpace;
                t.wrapS = t.wrapT = T.RepeatWrapping;
                t.anisotropy = 4;
                t.needsUpdate = true;
                return { tex: t, ok: true };
            } catch {
                return { tex: makeFallbackPixel(r, g, b), ok: false };
            }
        };
        const [plasterRes, stoneRes, roofRedRes, roofSlateRes, timberRes] = await Promise.all([
            loadArchTex(ARCH_TEXTURE_URLS.plaster, 207, 194, 168),
            loadArchTex(ARCH_TEXTURE_URLS.stone, 148, 139, 123),
            loadArchTex(ARCH_TEXTURE_URLS.roofRed, 138, 78, 54),
            loadArchTex(ARCH_TEXTURE_URLS.roofSlate, 73, 82, 92),
            loadArchTex(ARCH_TEXTURE_URLS.timber, 90, 67, 48),
        ]);
        const arch: ArchTextures = {
            plaster: plasterRes.tex,
            stone: stoneRes.tex,
            roofRed: roofRedRes.tex,
            roofSlate: roofSlateRes.tex,
            timber: timberRes.tex,
            ready: plasterRes.ok || stoneRes.ok || roofRedRes.ok || roofSlateRes.ok || timberRes.ok,
        };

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

        this.townMat = createEuropeanMaterial(townMap, 0xeae2d2, arch, 'town');
        this.castleMat = createEuropeanMaterial(castleMap, 0xe3dcd0, arch, 'castle');
        this.ruinsMat = createEuropeanMaterial(townMap, 0x8f867c, arch, 'ruins');
        this.plinthMat = createEuropeanMaterial(null, 0xa89f90, arch, 'plinth');
        this.hedgeMat = new T.MeshLambertMaterial({ color: 0x39542b });
        this.hedgeMat.onBeforeCompile = s => {
            s.fragmentShader = s.fragmentShader.replace(
                '#include <lights_fragment_end>',
                `#include <lights_fragment_end>
                 reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.10, 0.13, 0.08);`,
            );
        };
        this.waterMat = new T.MeshStandardMaterial({
            color: 0x52c8ec,
            emissive: 0x1a789c,
            emissiveIntensity: 0.68,
            roughness: 0.12,
            metalness: 0.18,
        });

        // Soft radial dark-earth / moss contact AO decal placed beneath buildings so they sit grounded on slopes & plazas
        const aoCanvas = document.createElement('canvas');
        aoCanvas.width = aoCanvas.height = 64;
        const aoCtx = aoCanvas.getContext('2d')!;
        const aoGrad = aoCtx.createRadialGradient(32, 32, 6, 32, 32, 31);
        aoGrad.addColorStop(0, 'rgba(20, 22, 14, 0.56)');
        aoGrad.addColorStop(0.55, 'rgba(26, 28, 18, 0.30)');
        aoGrad.addColorStop(1, 'rgba(26, 28, 18, 0.0)');
        aoCtx.fillStyle = aoGrad;
        aoCtx.fillRect(0, 0, 64, 64);
        const aoTex = new T.CanvasTexture(aoCanvas);
        aoTex.colorSpace = T.SRGBColorSpace;
        this.aoDiscGeom = new T.PlaneGeometry(1, 1);
        this.aoDiscGeom.rotateX(-Math.PI / 2);
        this.aoDiscMat = new T.MeshBasicMaterial({
            map: aoTex,
            transparent: true,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -5,
        });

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
            if (p.kit === 'town') townGeoms.push(transformed);
            else castleGeoms.push(transformed);
        }

        for (const pl of plinths) {
            const h = pl.depth + pl.topY;
            const box = new T.BoxGeometry(pl.w * unitScale, h, pl.d * unitScale);
            pos.set((pl.ox ?? 0) * unitScale, pl.topY - h * 0.5, (pl.oz ?? 0) * unitScale);
            quat.identity();
            scl.set(1, 1, 1);
            m.compose(pos, quat, scl);
            plinthGeoms.push(normalizeForMerge(box, m));
            box.dispose();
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

        // 5. STARFORT — Grand Vauban stone fortress (~20 world units wide) with 4 corner hexagonal bastions,
        //    crenellated curtain walls, fortified arched gate, elevated citadel keep & fluttering banners!
        {
            const p: PartPlacement[] = [];
            const R = 2.0; // half-span in grid units -> 5x5 outer wall footprint
            // 4 Curtain wall sides (each side has 3 segments between corners; front +Z center holds fortified gate)
            for (const i of [-1, 0, 1]) {
                // West (-X) outer curtain
                p.push({ kit: 'castle', name: 'wall-half', x: -R, y: 0, z: i, ry: 0 });
                // East (+X) outer curtain
                p.push({ kit: 'castle', name: 'wall-half', x: R, y: 0, z: i, ry: Math.PI });
                // North (-Z) outer curtain
                p.push({ kit: 'castle', name: 'wall-half', x: i, y: 0, z: -R, ry: -Math.PI / 2 });
                // South (+Z) outer curtain (leave center open for grand gatehouse!)
                if (i !== 0) {
                    p.push({ kit: 'castle', name: 'wall-half', x: i, y: 0, z: R, ry: Math.PI / 2 });
                }
            }
            // Grand South Gatehouse arch + twin gate towers
            p.push({ kit: 'castle', name: 'gate', x: 0, y: 0, z: R + 0.16, ry: Math.PI / 2, sx: 1.5, sy: 1.42, sz: 1.5 });
            p.push({ kit: 'castle', name: 'tower-square-base', x: -0.78, y: 0, z: R, sx: 0.82, sy: 1.45, sz: 0.88 });
            p.push({ kit: 'castle', name: 'tower-square-base', x: 0.78, y: 0, z: R, sx: 0.82, sy: 1.45, sz: 0.88 });
            // Clean fortress gatehouse & spire (no stray flat flag paddles)

            // 4 Corner Vauban Hexagonal Bastion Towers
            for (const sx of [-1, 1]) {
                for (const sz of [-1, 1]) {
                    const bx = sx * (R + 0.32);
                    const bz = sz * (R + 0.32);
                    p.push({ kit: 'castle', name: 'tower-hexagon-base', x: bx, y: 0, z: bz, sx: 1.58, sy: 1.24, sz: 1.58 });
                    p.push({ kit: 'castle', name: 'tower-hexagon-top', x: bx, y: 1.6, z: bz, sx: 1.64, sy: 1.35, sz: 1.64 });
                }
            }

            // Central Elevated Stone Citadel Keep
            p.push({ kit: 'castle', name: 'tower-square-base', x: 0, y: 0.25, z: -0.1, sx: 1.72, sy: 1.45, sz: 1.72 });
            p.push({ kit: 'castle', name: 'tower-square-mid-windows', x: 0, y: 1.68, z: -0.1, sx: 1.56, sy: 1.35, sz: 1.56 });
            p.push({ kit: 'castle', name: 'tower-square-roof', x: 0, y: 3.0, z: -0.1, sx: 1.62, sy: 1.15, sz: 1.62 });
            // Clean stone citadel keep roof (no oversized vertical banner slab)

            // Interior Garrison Magazine / Barracks casemates along west & east courtyard
            p.push({ kit: 'castle', name: 'tower-square-base', x: -1.15, y: 0, z: -0.45, sx: 0.88, sy: 0.82, sz: 0.92 });
            p.push({ kit: 'castle', name: 'tower-square-base', x: -1.15, y: 0, z: 0.45, sx: 0.88, sy: 0.82, sz: 0.92 });
            p.push({ kit: 'town', name: 'roof-high-gable-end', x: -1.15, y: 0.8, z: -0.45, ry: Math.PI / 2, sx: 0.92, sy: 0.88, sz: 0.92 });
            p.push({ kit: 'town', name: 'roof-high-gable-end', x: -1.15, y: 0.8, z: 0.45, ry: -Math.PI / 2, sx: 0.92, sy: 0.88, sz: 0.92 });
            p.push({ kit: 'castle', name: 'tower-square-base', x: 1.15, y: 0, z: -0.45, sx: 0.88, sy: 0.82, sz: 0.92 });
            p.push({ kit: 'castle', name: 'tower-square-base', x: 1.15, y: 0, z: 0.45, sx: 0.88, sy: 0.82, sz: 0.92 });
            p.push({ kit: 'town', name: 'roof-high-gable-end', x: 1.15, y: 0.8, z: -0.45, ry: Math.PI / 2, sx: 0.92, sy: 0.88, sz: 0.92 });
            p.push({ kit: 'town', name: 'roof-high-gable-end', x: 1.15, y: 0.8, z: 0.45, ry: -Math.PI / 2, sx: 0.92, sy: 0.88, sz: 0.92 });

            this.compilePrefab('starfort', p, 3.25, [
                { w: 5.5, d: 5.5, depth: 2.0, topY: 0.22 },
            ]);
        }

        // 6. REDOUBT — Compact fortified 3x3 stone parapet ring + corner bastion watchtower (~9.5w x 8.2h)
        {
            const p: PartPlacement[] = [];
            p.push({ kit: 'castle', name: 'wall-half', x: -1, y: 0, z: 0, ry: 0 });
            p.push({ kit: 'castle', name: 'wall-half', x: 1, y: 0, z: 0, ry: Math.PI });
            p.push({ kit: 'castle', name: 'wall-half', x: 0, y: 0, z: -1, ry: -Math.PI / 2 });
            p.push({ kit: 'castle', name: 'gate', x: 0, y: 0, z: 1.05, ry: Math.PI / 2, sx: 1.3, sy: 1.2, sz: 1.3 });

            // 3 corner parapet blocks + 1 tall corner watchtower
            p.push({ kit: 'castle', name: 'wall-corner', x: -1, y: 0, z: 1, ry: 0 });
            p.push({ kit: 'castle', name: 'wall-corner', x: 1, y: 0, z: 1, ry: Math.PI / 2 });
            p.push({ kit: 'castle', name: 'wall-corner', x: 1, y: 0, z: -1, ry: Math.PI });
            p.push({ kit: 'castle', name: 'tower-square-base', x: -1.05, y: 0, z: -1.05, sx: 1.24, sy: 1.25, sz: 1.24 });
            p.push({ kit: 'castle', name: 'tower-square-mid-windows', x: -1.05, y: 1.24, z: -1.05, sx: 1.15, sy: 1.0, sz: 1.15 });
            p.push({ kit: 'castle', name: 'tower-square-top-roof-high', x: -1.05, y: 2.22, z: -1.05, sx: 1.18, sy: 1.0, sz: 1.18 });

            this.compilePrefab('redoubt', p, 2.75, [
                { w: 3.3, d: 3.3, depth: 1.6, topY: 0.14 },
            ]);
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
        this.group.traverse(obj => {
            if (obj instanceof T.InstancedMesh) {
                obj.dispose();
            }
        });
        this.group.clear();
        this.blades.length = 0;
        this.activeDrawCalls = 0;
    }

    rebuild(placements: readonly BuildingPlacement[], biome: BiomeId) {
        if (!this.loaded || !this.townMat || !this.castleMat || !this.ruinsMat || !this.plinthMat) return;
        this.disposeSceneGroup();

        const tint = BIOME_BUILDING_TINT[biome] ?? BIOME_BUILDING_TINT.meadow;
        this.townMat.color.setHex(tint.town);
        this.castleMat.color.setHex(tint.castle);
        this.ruinsMat.color.setHex(tint.ruins);
        this.plinthMat.color.setHex(tint.plinth);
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

        const aoRadii: Partial<Record<BuildingKind, [number, number]>> = {
            farmhouse: [11.5, 8.2],
            townhouse: [9.0, 7.2],
            church: [12.5, 9.5],
            windmill: [7.6, 7.6],
            starfort: [24.0, 24.0],
            redoubt: [11.5, 11.5],
            barracks: [13.0, 9.5],
            ruins: [9.0, 6.8],
            fountain: [5.4, 5.4],
            stall: [7.6, 4.8],
        };
        const aoMatrices: T.Matrix4[] = [];

        // Group placements by BuildingKind so every prefab renders via InstancedMesh (minimal draw calls!)
        const byKind = new Map<BuildingKind, BuildingPlacement[]>();
        for (const pl of placements) {
            if (!this.prefabs.has(pl.kind)) continue;
            let list = byKind.get(pl.kind);
            if (!list) {
                list = [];
                byKind.set(pl.kind, list);
            }
            list.push(pl);
        }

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
                const s = b.scale ?? 1.0;
                const yaw = b.yaw ?? (b.flip ? Math.PI : 0);
                // Sink slightly into slope so plinth seals seamlessly on hills
                const gy = terrainHeight(b.x, b.z) - 0.1;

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
                    plinthInst.setMatrixAt(i, obj.matrix);
                    plinthInst.setColorAt(i, col);
                }

                // Collect soft ground-contact AO shadow disc under major buildings
                const aoSize = aoRadii[kind];
                if (aoSize) {
                    const aoObj = new T.Object3D();
                    aoObj.position.set(b.x, terrainHeight(b.x, b.z) + 0.085, b.z);
                    aoObj.rotation.set(0, yaw, 0);
                    aoObj.scale.set(aoSize[0] * s, 1, aoSize[1] * s);
                    aoObj.updateMatrix();
                    aoMatrices.push(aoObj.matrix.clone());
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
                    const waterDisc = new T.Mesh(new T.CircleGeometry(1.24 * s, 20), this.waterMat);
                    waterDisc.rotation.x = -Math.PI / 2;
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

        if (aoMatrices.length && this.aoDiscGeom && this.aoDiscMat) {
            const aoInst = new T.InstancedMesh(this.aoDiscGeom, this.aoDiscMat, aoMatrices.length);
            for (let i = 0; i < aoMatrices.length; i++) {
                aoInst.setMatrixAt(i, aoMatrices[i]);
            }
            aoInst.frustumCulled = false;
            aoInst.renderOrder = 3;
            aoInst.instanceMatrix.needsUpdate = true;
            this.group.add(aoInst);
            this.activeDrawCalls++;
        }
    }

    update(dt: number) {
        if (!this.blades.length || dt <= 0) return;
        for (let i = 0; i < this.blades.length; i++) {
            const b = this.blades[i];
            b.mesh.rotation.x += dt * b.speed;
        }
    }
}
