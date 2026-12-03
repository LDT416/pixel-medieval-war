import { WIDTH } from '../../sim/maps';
import * as T from 'three';
import type { Company, ScaleTier, Soldier } from '../../sim/arenaTypes';
import { toX, toZ, terrainHeight, getCameraView } from './terrain3d';
import type { LoadingProgress } from '../ui/loadingProgress';
import { loadSoldiers, groupKey, type HDClips, type Sheet } from './soldierSheets';
import { motionFor } from './motionFor';
export { atlasPreview } from './soldierSheets';

export function attribute(g: T.BufferGeometry, name: string, count: number, size: number) {
    const a = new T.InstancedBufferAttribute(new Float32Array(count * size), size).setUsage(T.DynamicDrawUsage);
    g.setAttribute(name, a);
    return a;
}

export function upload(a: T.BufferAttribute, used: number, start = 0) {
    if (used <= 0) return;
    a.clearUpdateRanges();
    a.addUpdateRange(start * a.itemSize, used * a.itemSize);
    a.needsUpdate = true;
}

export function softOval() {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(26,20,14,.25)');
    grad.addColorStop(0.42, 'rgba(28,22,15,.11)');
    grad.addColorStop(0.76, 'rgba(26,20,14,.02)');
    grad.addColorStop(1, 'rgba(24,18,12,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    return t;
}

const SCALE_TIER_MULT: Record<ScaleTier, number> = {
    human: 1.0,
    cavalry: 1.0,
    artillery: 1.0,
    monster: 3.8,
    titan: 6.8,
    ship: 5.0,
};

/**
 * 阵营远景可读性重铸：
 * 1. 压缩法军过多的红羽/红领/红肩饰（避免密集时远看误认为英军红衫），压实深普鲁士蓝大衣 + 雪白绑腿/背带；
 * 2. 提纯英军皇家猩红与雪白交叉带对比度。
 */
function enhanceSheetContrast(sheet: Sheet): T.Texture {
    const w = sheet.data.width;
    const h = sheet.data.height;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(sheet.image, 0, 0);

    const img = ctx.getImageData(0, 0, w, h);
    const data = img.data;

    const tileOwnership = new Map<number, { f0: boolean; f1: boolean; nonBanner: boolean; banner: boolean }>();
    for (const grp of sheet.data.groups) {
        const isBanner = grp.kind === 'bannerman';
        for (const tIdx of grp.frames) {
            let info = tileOwnership.get(tIdx);
            if (!info) {
                info = { f0: false, f1: false, nonBanner: false, banner: false };
                tileOwnership.set(tIdx, info);
            }
            if (grp.f === 0) info.f0 = true;
            else info.f1 = true;
            if (isBanner) info.banner = true;
            else info.nonBanner = true;
        }
    }

    for (const [tIdx, info] of tileOwnership) {
        // 只对阵营独享图块做重铸，避免跨阵营污染
        if (info.f0 === info.f1) continue;
        const tile = sheet.data.tiles[tIdx];
        if (!tile) continue;
        const [sx, sy, tw, th, fx, fy] = tile;
        const isFrench = info.f0;

        for (let dy = 0; dy < th; dy++) {
            const py = sy + dy;
            if (py < 0 || py >= h) continue;
            for (let dx = 0; dx < tw; dx++) {
                const px = sx + dx;
                if (px < 0 || px >= w) continue;
                const p = (py * w + px) * 4;
                const a = data[p + 3];
                if (a < 20) continue;

                const r = data[p];
                const g = data[p + 1];
                const b = data[p + 2];

                if (isFrench) {
                    // 三色军旗帜面区域保留法军三色红白蓝，不抹除旗帜红色
                    const inBannerCloth = info.banner && !info.nonBanner && dy < fy - 17 && dx > fx + 1;
                    // 1) 精准捕捉刺眼法军红饰（帽羽 #d74d42 / #b94438 / 帽徽 #be493c / 红领 #9b3330），避开皮肤与棕马
                    const isExcessRed = r > 108 && r - g >= 52 && r - b >= 54 && g < 118 && b < 118;
                    if (isExcessRed && !inBannerCloth) {
                        if (dy < fy - 18) {
                            // 帽羽与帽饰改为皇家亮金白饰与深海蓝，彻底消除头顶泛红
                            data[p] = 228;
                            data[p + 1] = 232;
                            data[p + 2] = 242;
                        } else {
                            // 领口/肩章改为深普鲁士蓝
                            data[p] = 28;
                            data[p + 1] = 66;
                            data[p + 2] = 128;
                        }
                        continue;
                    }
                    // 2) 加深提纯法军普鲁士蓝大衣，在金色夕阳与雾光中依然挺拔冷峻
                    if (b > r + 14 && b >= g) {
                        data[p] = Math.max(10, Math.round(r * 0.62));
                        data[p + 1] = Math.max(22, Math.round(g * 0.78));
                        data[p + 2] = Math.min(255, Math.round(b * 1.16 + 14));
                        continue;
                    }
                    // 3) 提亮法军白绑腿/交叉带，提升蓝白反差
                    if (r > 164 && g > 158 && b > 142 && Math.max(r, g, b) - Math.min(r, g, b) < 36) {
                        data[p] = Math.min(255, r + 14);
                        data[p + 1] = Math.min(255, g + 16);
                        data[p + 2] = Math.min(255, b + 24);
                    }
                } else {
                    // 英军：提纯皇家猩红军服与雪白胸带
                    const isCoatRed = r > 96 && r - g >= 44 && r - b >= 44 && g < 120;
                    if (isCoatRed) {
                        data[p] = Math.min(255, Math.round(r * 1.2 + 20));
                        data[p + 1] = Math.max(18, Math.round(g * 0.66));
                        data[p + 2] = Math.max(18, Math.round(b * 0.64));
                        continue;
                    }
                    if (r > 168 && g > 160 && b > 142 && Math.max(r, g, b) - Math.min(r, g, b) < 34) {
                        data[p] = Math.min(255, r + 18);
                        data[p + 1] = Math.min(255, g + 18);
                        data[p + 2] = Math.min(255, b + 18);
                    }
                }
            }
        }
    }

    ctx.putImageData(img, 0, 0);
    const out = new T.CanvasTexture(canvas);
    out.minFilter = out.magFilter = T.NearestFilter;
    out.generateMipmaps = false;
    out.colorSpace = T.SRGBColorSpace;
    return out;
}

const CAP = 6400;
const COS_TILT = Math.cos(-0.139626);
const SIN_TILT = Math.sin(-0.139626);

export class Standees {
    mesh: T.InstancedMesh;
    ao: T.InstancedMesh;
    rim = { value: new T.Color('#e7bb77') };
    private tint: T.InstancedBufferAttribute;
    private uv: T.InstancedBufferAttribute;
    private flip: T.InstancedBufferAttribute;
    private sheet?: Sheet;
    private unitGroups = new WeakMap<Soldier, { group: Sheet['data']['groups'][number]; clips?: HDClips; kneelAt: number }>();
    readonly ready: Promise<void>;

    constructor(scene: T.Scene, maxTextureSize = 4096, onProgress?: LoadingProgress) {
        const tex = new T.Texture();
        const g = new T.PlaneGeometry(1, 1);
        this.uv = attribute(g, 'aUvRect', CAP, 4);
        // x: flip (0/1), y: hitFlash (0..1), z: faction (0=FR / 1=Coalition)
        this.flip = attribute(g, 'aFlipFlash', CAP, 3);
        this.tint = attribute(g, 'aTint', CAP, 3);

        const mat = new T.MeshLambertMaterial({ map: tex, alphaTest: 0.45, side: T.DoubleSide });
        const depth = new T.MeshDepthMaterial({
            depthPacking: T.RGBADepthPacking,
            map: tex,
            alphaTest: 0.45,
            side: T.DoubleSide,
        });
        const atlasPixel = { value: new T.Vector2() };
        for (const m of [mat, depth]) {
            m.onBeforeCompile = s => {
                s.vertexShader =
                    'attribute vec4 aUvRect;attribute vec3 aFlipFlash;attribute vec3 aTint;varying vec4 vTintHit;varying float vFaction;\n' +
                    s.vertexShader.replace(
                        '#include <uv_vertex>',
                        `#include <uv_vertex>
                         vMapUv = aUvRect.xy + vec2(mix(uv.x, 1.0 - uv.x, aFlipFlash.x), uv.y) * aUvRect.zw;
                         vTintHit = vec4(aTint, aFlipFlash.y);
                         vFaction = aFlipFlash.z;`,
                    );
                if (m === depth) return;
                s.uniforms.rimColor = this.rim;
                s.uniforms.atlasPixel = atlasPixel;
                s.fragmentShader =
                    'varying vec4 vTintHit;varying float vFaction;uniform vec3 rimColor;uniform vec2 atlasPixel;\n' +
                    s.fragmentShader
                        .replace(
                            '#include <lights_lambert_pars_fragment>',
                            T.ShaderChunk.lights_lambert_pars_fragment.replace(
                                'saturate( dot( geometryNormal, directLight.direction ) )',
                                '(0.5 + 0.5 * dot(geometryNormal, directLight.direction))',
                            ),
                        )
                        .replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb *= vTintHit.rgb;')
                        .replace(
                            '#include <opaque_fragment>',
                            `float edge = 1.0 - min(texture2D(map, vMapUv + vec2(0.0, atlasPixel.y)).a, texture2D(map, vMapUv - vec2(atlasPixel.x, 0.0)).a);
                             vec3 factionRim = mix(mix(rimColor, vec3(0.68, 0.85, 1.0), 0.48), mix(rimColor, vec3(1.0, 0.84, 0.72), 0.42), vFaction);
                             outgoingLight += factionRim * edge * 0.115 + diffuseColor.rgb * (vTintHit.w * 0.45) + vec3(0.95, 0.65, 0.35) * (vTintHit.w * 0.18);
                             #include <opaque_fragment>`,
                        );
            };
        }

        this.mesh = new T.InstancedMesh(g, mat, CAP);
        this.mesh.customDepthMaterial = depth;
        this.mesh.castShadow = this.mesh.receiveShadow = true;
        this.mesh.frustumCulled = false;

        const ag = new T.PlaneGeometry(1, 1);
        ag.rotateX(-Math.PI / 2);
        this.ao = new T.InstancedMesh(
            ag,
            new T.MeshBasicMaterial({
                map: softOval(),
                transparent: true,
                depthWrite: false,
                polygonOffset: true,
                polygonOffsetFactor: -2,
            }),
            CAP,
        );
        this.ao.frustumCulled = false;
        this.ao.renderOrder = 1;
        scene.add(this.mesh, this.ao);
        this.mesh.count = this.ao.count = 0;

        this.ready = loadSoldiers(maxTextureSize, onProgress).then(sheet => {
            this.sheet = sheet;
            const enhancedTex = (sheet.data.hd76Meta?.hd76 || sheet.data.hd76) ? sheet.tex : enhanceSheetContrast(sheet);
            mat.map = depth.map = enhancedTex;
            atlasPixel.value.set(1 / sheet.data.width, 1 / sheet.data.height);
            mat.needsUpdate = depth.needsUpdate = true;
            tex.dispose();
            if (enhancedTex !== sheet.tex) sheet.tex.dispose();
        });
    }

    /** R5-01/R5-03 多尺码实体缩放通道：支持克苏鲁 3×~8× 巨型怪物、泰坦与战舰。 */
    static resolveEntityScale(u: Soldier, c?: Company): number {
        const explicit =
            (u as { renderScale?: number }).renderScale ??
            (c as { renderScale?: number } | undefined)?.renderScale;
        if (typeof explicit === 'number' && Number.isFinite(explicit) && explicit > 0) {
            return explicit;
        }
        const tier = u.scaleTier ?? c?.scaleTier;
        if (tier && Object.hasOwn(SCALE_TIER_MULT, tier)) {
            return SCALE_TIER_MULT[tier];
        }
        return 1.0;
    }

    draw(units: Soldier[], companies: Company[], tick: number, alpha: number, has3dCannons = false, skipCannonCrew = false) {
        const sheet = this.sheet;
        if (!sheet) return;

        const view = getCameraView();
        const cullEnabled = units.length > 1600 && view.distance < 480;
        const cullRadius = Math.max(115, view.distance * 0.92 * Math.hypot(view.aspect, 1.2) + 26);
        const cullRadiusSq = cullRadius * cullRadius;
        const denseCrowd = units.length > 2600 || view.distance > 185;

        const meshMatArr = this.mesh.instanceMatrix.array as Float32Array;
        const aoMatArr = this.ao.instanceMatrix.array as Float32Array;
        const uvArr = this.uv.array as Float32Array;
        const flipArr = this.flip.array as Float32Array;
        const tintArr = this.tint.array as Float32Array;

        const tiles = sheet.data.tiles;
        const sheetW = sheet.data.width;
        const sheetH = sheet.data.height;
        const baseUnitPx = sheet.data.hd76Meta?.pixelScale ?? sheet.data.pixelScale ?? (sheet.fallback ? 0.082 : 0.074);
        const generalBonus = sheet.fallback ? 1.24 : 1.22;
        const cap = this.mesh.instanceMatrix.count;

        let n = 0;
        let aoCount = 0;

        for (let idx = 0, len = units.length; idx < len && n < cap; idx++) {
            const u = units[idx];
            if (u.hp <= 0 && tick - u.diedAt >= 12) continue;
            if (skipCannonCrew && u.kind === 'field_cannon') continue;

            const c = companies[u.company];
            if(c.scaleTier==='monster' || c.scaleTier==='titan' || c.variant==='silver_guard')continue;
            const entryX = u.px + (u.x - u.px) * alpha;
            if (entryX < 0 || entryX > WIDTH) continue;

            const offset =
                u.officer &&
                u.hp > 0 &&
                !c.engaged &&
                c.status !== 'rout' &&
                (c.formation === 'line' || c.formation === 'column');
            const ox = offset ? c.hx * 6 + c.hy * 13 : 0;
            const oy = offset ? c.hy * 6 - c.hx * 13 : 0;
            const baseX = toX(ox + entryX);
            const baseZ = toZ(oy + u.py + (u.y - u.py) * alpha);

            if (cullEnabled) {
                const vx = baseX - view.x;
                const vz = baseZ - view.z;
                if (vx * vx + vz * vz > cullRadiusSq) continue;
            }

            // When CC0 3D cannons are active, draw 2 flanking HD-76 pixel artillery crewmen beside the 3D gun instead of a flat 2D cannon!
            const is3dCannonCrew = has3dCannons && u.kind === 'field_cannon';
            const crewPasses = is3dCannonCrew ? 2 : 1;
            const aimDx = is3dCannonCrew ? Math.cos(u.aim) : 0;
            const aimDz = is3dCannonCrew ? Math.sin(u.aim) : 0;

            let state = this.unitGroups.get(u);
            if (!state || (is3dCannonCrew && !sheet.fallback && state.group.kind === 'field_cannon' && state.group.role === 0)) {
                const count = u.kind === 'guard_grenadier' || u.kind === 'field_cannon' ? 2 : 3;
                const role = u.general
                    ? 4
                    : u.kind === 'cuirassier' && u.staff
                      ? 5
                      : u.officer
                        ? 3
                        : is3dCannonCrew
                          ? 1
                          : u.kind === 'bannerman'
                            ? u.id % 3 === 0
                                ? 1
                                : u.faction && u.id % 2
                                  ? 2
                                  : 0
                            : (sheet.fallback ? u.id : c.id) % count;
                const spriteKind = is3dCannonCrew && sheet.fallback ? 'guard_grenadier' : u.kind;
                const group =
                    sheet.groups.get(groupKey(u.faction, spriteKind, role)) ??
                    sheet.groups.get(groupKey(u.faction, 'line_infantry', 0)) ??
                    sheet.data.groups[0];
                const key = groupKey(group.f, group.kind, group.role);
                const faces: { frames: number[] }[] | undefined = sheet.faceVariants?.[key];
                const index = faces?.length ? (Math.imul(u.id ^ (u.id >>> 16), 0x45d9f3b) >>> 0) % faces.length : 0;
                const frames = faces?.[index]?.frames;
                state = { group: frames ? { ...group, frames } : group, clips: sheet.transitions?.[key]?.[index], kneelAt: -1 };
                this.unitGroups.set(u, state);
            }

            const resolved = motionFor(u, c, tick, sheet, state.clips);
            const motion = resolved.motion;
            const fr = resolved.frame;

            const cavMoving = u.kind === 'cuirassier' && u.moving && u.vx * u.vx + u.vy * u.vy > 144;
            const free = c.status === 'rout' || c.engaged;
            const dx = cavMoving ? u.vx : free ? u.face * Math.max(8, Math.abs(u.vx)) : c.hx;
            const dz = cavMoving ? u.vy : free ? u.vy : c.hy;
            const diagonal = Math.abs(dz) > 0.54 * Math.abs(dx);
            const dir = diagonal ? (dz >= 0 ? 2 : 3) : dx >= 0 ? 0 : 1;
            const flip = sheet.fallback ? u.face < 0 : diagonal && dx < 0;

            const frameIdx = resolved.transitionFrames
                ? resolved.transitionFrames[fr * 4 + dir]
                : state.group.frames[sheet.offsets[motion] + fr * 4 + dir];
            const tileData = tiles[frameIdx];
            const sx = tileData[0];
            const sy = tileData[1];
            const w = tileData[2];
            const hp = tileData[3];
            const fx = tileData[4];
            const fy = tileData[5];

            const tintBase = sheet.fallback ? 0.9 + ((u.id * 17) % 10) * 0.01 : 0.92 + ((u.id * 17) % 8) * 0.01;
            const hitAge = tick - u.hitAt;
            const hitFlash = hitAge >= 0 && hitAge < 4 ? 1 - hitAge / 4 : 0;
            const entityScale = Standees.resolveEntityScale(u, c);
            const px = baseUnitPx * (u.general && entityScale === 1 ? generalBonus : entityScale);
            const airLift = resolved.air * 2.15 * entityScale;
            const rise = (fy - hp * 0.5) * px;
            const sxW = w * px;
            const syH = hp * px;
            const stagger = (u.hp > 0 && hitFlash > 0 ? hitFlash * u.face * 0.15 : 0) + resolved.tilt;

            for (let pass = 0; pass < crewPasses && n < cap; pass++) {
                // Historically authentic 1815 gun crew stance: tight behind wheels/trail so adjacent guns in battery never collide
                const farSign = aimDx >= 0 ? -1 : 1;
                const backDist = pass === 0 ? 1.68 : 2.58;
                const latOffset = pass === 0 ? farSign * 0.82 : -farSign * 0.62;
                const x = is3dCannonCrew ? baseX - aimDx * backDist - aimDz * latOffset : baseX;
                const z = is3dCannonCrew ? baseZ - aimDz * backDist + aimDx * latOffset : baseZ;
                const h = terrainHeight(x, z);

                const uv4 = n * 4;
                uvArr[uv4] = sx / sheetW;
                uvArr[uv4 + 1] = 1 - (sy + hp) / sheetH;
                uvArr[uv4 + 2] = w / sheetW;
                uvArr[uv4 + 3] = hp / sheetH;

                const t3 = n * 3;
                tintArr[t3] = tintBase;
                tintArr[t3 + 1] = tintBase;
                tintArr[t3 + 2] = tintBase * 0.99;

                flipArr[t3] = flip ? 1 : 0;
                flipArr[t3 + 1] = hitFlash;
                flipArr[t3 + 2] = u.faction;

                const posX = x + (flip ? -1 : 1) * (w * 0.5 - fx) * px;
                const posY = h + 0.045 + airLift + rise * 0.99027;
                const posZ = z - rise * 0.13917;

                // 手写列主序 4x4 矩阵，避免 Object3D.updateMatrix 在 3600~4800 人大场面的性能消耗
                // Rotation = Euler(-0.139626, 0, stagger, 'XYZ') = Rx(-0.139626) * Rz(stagger)
                const m16 = n * 16;
                if (stagger === 0) {
                    meshMatArr[m16] = sxW;
                    meshMatArr[m16 + 1] = 0;
                    meshMatArr[m16 + 2] = 0;
                    meshMatArr[m16 + 3] = 0;

                    meshMatArr[m16 + 4] = 0;
                    meshMatArr[m16 + 5] = COS_TILT * syH;
                    meshMatArr[m16 + 6] = SIN_TILT * syH;
                    meshMatArr[m16 + 7] = 0;

                    meshMatArr[m16 + 8] = 0;
                    meshMatArr[m16 + 9] = -SIN_TILT;
                    meshMatArr[m16 + 10] = COS_TILT;
                    meshMatArr[m16 + 11] = 0;
                } else {
                    const cz = Math.cos(stagger);
                    const sz = Math.sin(stagger);
                    meshMatArr[m16] = cz * sxW;
                    meshMatArr[m16 + 1] = COS_TILT * sz * sxW;
                    meshMatArr[m16 + 2] = SIN_TILT * sz * sxW;
                    meshMatArr[m16 + 3] = 0;

                    meshMatArr[m16 + 4] = -sz * syH;
                    meshMatArr[m16 + 5] = COS_TILT * cz * syH;
                    meshMatArr[m16 + 6] = SIN_TILT * cz * syH;
                    meshMatArr[m16 + 7] = 0;

                    meshMatArr[m16 + 8] = 0;
                    meshMatArr[m16 + 9] = -SIN_TILT;
                    meshMatArr[m16 + 10] = COS_TILT;
                    meshMatArr[m16 + 11] = 0;
                }
                meshMatArr[m16 + 12] = posX;
                meshMatArr[m16 + 13] = posY;
                meshMatArr[m16 + 14] = posZ;
                meshMatArr[m16 + 15] = 1;

                const big = u.kind === 'cuirassier' || u.kind === 'field_cannon';
                const giant = entityScale > 1.5;
                if (!denseCrowd || big || giant || (u.id & 1) === 0) {
                    const ao16 = aoCount * 16;
                    const aoW = (is3dCannonCrew ? 1.35 : u.kind === 'field_cannon' ? 1.65 : big ? 2.75 : 1.45) * entityScale;
                    const aoD = (is3dCannonCrew ? 0.72 : u.kind === 'field_cannon' ? 0.65 : big ? 1.15 : 0.78) * entityScale;
                    aoMatArr[ao16] = aoW;
                    aoMatArr[ao16 + 1] = 0;
                    aoMatArr[ao16 + 2] = 0;
                    aoMatArr[ao16 + 3] = 0;
                    aoMatArr[ao16 + 4] = 0;
                    aoMatArr[ao16 + 5] = 1;
                    aoMatArr[ao16 + 6] = 0;
                    aoMatArr[ao16 + 7] = 0;
                    aoMatArr[ao16 + 8] = 0;
                    aoMatArr[ao16 + 9] = 0;
                    aoMatArr[ao16 + 10] = aoD;
                    aoMatArr[ao16 + 11] = 0;
                    aoMatArr[ao16 + 12] = x;
                    aoMatArr[ao16 + 13] = h + 0.045;
                    aoMatArr[ao16 + 14] = z;
                    aoMatArr[ao16 + 15] = 1;
                    aoCount++;
                }

                n++;
            }
        }

        this.mesh.count = n;
        this.ao.count = aoCount;
        upload(this.mesh.instanceMatrix, n);
        upload(this.ao.instanceMatrix, aoCount);
        upload(this.uv, n);
        upload(this.flip, n);
        upload(this.tint, n);
    }
}
