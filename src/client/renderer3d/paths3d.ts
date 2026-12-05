import * as T from 'three';
import {
    layout,
    WIDTH,
    HEIGHT,
    distToPolyEdge,
    riverDistAt,
    zoneAt,
    type Corridor,
    type PolygonZone,
    type BiomeId,
} from '../../sim/maps';
import { Rng } from '../../sim/rng';
import { toX, toZ, fromX, fromZ, terrainHeight, SCALE } from './terrain3d';
import { getAtmosphereState } from './lightingPresets';
import { Bridges3d } from './bridges3d';

interface Point2D {
    x: number;
    y: number;
}

export interface FortExclusion { x: number; z: number; radius: number }

interface RiverUniforms {
    uTime: { value: number };
    uSunColor: { value: T.Color };
    uSkyColor: { value: T.Color };
    uSunDir: { value: T.Vector3 };
    uEclipse: { value: number };
}

function surface(water: boolean) {
    const W = water ? 512 : 256;
    const H = 512;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(W, H);
    const rng = new Rng(water ? 416 : 791);

    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const edge = Math.min(x, W - 1 - x);
            const t = x / (W - 1);
            const ny = (y / H) * Math.PI * 2;
            const wobble = (water ? 12 : 4.2) * Math.sin(ny * 4) + (water ? 7.5 : 2.8) * Math.cos(ny * 8 + x * 0.05);
            const grain = (rng.next() - 0.5) * (water ? 8 : 24);
            let r: number;
            let g: number;
            let b: number;
            let alpha: number;
            if (water) {
                // 19 世纪巴比松画派/欧洲古典战地油画河水：深沉暗钢灰蓝/墨青绿水色 -> 湿润黑褐水岸阴影 -> 深褐泥岸 -> 暗橄榄草泥过渡
                const across = Math.abs(t - 0.5) * 2.0; // 0=河心, 1=外岸肩
                const edgeNoise =
                    0.026 * Math.sin(ny * 3) +
                    0.015 * Math.cos(ny * 6 + x * 0.018) +
                    0.008 * Math.sin(ny * 2 - x * 0.012);
                const bankPos = Math.max(0, Math.min(1, across + edgeNoise));

                // 低频柔和油画水流明暗起伏（去除廉价高频白噪点）
                const lowFlow =
                    0.5 +
                    0.32 * Math.sin(ny * 2 + across * 5.2) +
                    0.18 * Math.cos(ny * 4 - across * 3.8);
                const subtleGrain = (rng.next() - 0.5) * 3.2;

                // 水体核心占比扩大至 ~0.58，窄化并压暗泥岸带，彻底消除宽奶黄沙滩感
                const bankMask = Math.max(0, Math.min(1, (bankPos - 0.48) / 0.16));
                const grassBlend = Math.max(0, Math.min(1, (bankPos - 0.64) / 0.26));
                const wetShadow = Math.exp(-Math.pow((bankPos - 0.54) * 14.5, 2.0));
                const deepWater = Math.max(0, Math.min(1, 1.0 - bankPos / 0.50));

                // 深水区 RGB ≈ (38, 56, 62)，浅水区 RGB ≈ (62, 78, 76)，叠加冷银灰低频流波
                const wr = 62 - deepWater * 24 + (lowFlow - 0.5) * 7.5 + subtleGrain * 0.6;
                const wg = 78 - deepWater * 22 + (lowFlow - 0.5) * 8.5 + subtleGrain * 0.6;
                const wb = 76 - deepWater * 14 + (lowFlow - 0.5) * 9.0 + subtleGrain * 0.7;

                // 湿润深褐泥岸 -> 暗橄榄草泥过渡，含稀疏深褐砾石颗粒
                const gravel = rng.next() > 0.92 && bankPos > 0.55 && bankPos < 0.84 ? (rng.next() > 0.5 ? 8 : -11) : 0;
                const mudR = 84 + subtleGrain * 1.4 + gravel;
                const mudG = 72 + subtleGrain * 1.2 + gravel * 0.85;
                const mudB = 53 + subtleGrain * 0.9 + gravel * 0.65;

                const turfR = 76 + subtleGrain * 1.1;
                const turfG = 83 + subtleGrain * 1.1;
                const turfB = 52 + subtleGrain * 0.8;

                const bankR = (mudR * (1 - grassBlend) + turfR * grassBlend) * (1 - wetShadow * 0.34);
                const bankG = (mudG * (1 - grassBlend) + turfG * grassBlend) * (1 - wetShadow * 0.35);
                const bankB = (mudB * (1 - grassBlend) + turfB * grassBlend) * (1 - wetShadow * 0.32);

                // 水岸交界浸润暗影，让河道厚重嵌入河床
                const waterEdgeDark = 1 - wetShadow * 0.24;
                r = wr * waterEdgeDark * (1 - bankMask) + bankR * bankMask;
                g = wg * waterEdgeDark * (1 - bankMask) + bankG * bankMask;
                b = wb * waterEdgeDark * (1 - bankMask) + bankB * bankMask;

                const outerFade = Math.max(0, Math.min(1, (1.0 - bankPos) / 0.28));
                alpha = Math.round(outerFade * outerFade * (3 - 2 * outerFade) * 244);
            } else {
                const microWobble = 0.012 * Math.sin(ny * 3) + 0.006 * Math.cos(ny * 7);
                const rutDist = Math.min(Math.abs(t - (0.35 + microWobble)), Math.abs(t - (0.65 - microWobble)));
                const worn = Math.max(0, 1 - rutDist * 13.5);
                const crown = Math.max(0, 1 - Math.abs(t - 0.5) * 4.2);
                const verge = Math.max(0, 1 - (edge + wobble) / 44);
                // 中央压实暖黄碎土 + 清晰双车辙压痕 + 路肩草土过渡
                r = 144 + crown * 12 + grain - worn * 28 - verge * 34;
                g = 122 + crown * 9 + grain - worn * 25 - verge * 12;
                b = 82 + crown * 5 + grain - worn * 18 - verge * 11;
                const soft = Math.max(0, Math.min(1, (edge + wobble - 3) / 48));
                alpha = Math.round(soft * soft * (3 - 2 * soft) * 255);
            }
            const i = (y * W + x) * 4;
            img.data[i] = Math.max(0, Math.min(255, r));
            img.data[i + 1] = Math.max(0, Math.min(255, g));
            img.data[i + 2] = Math.max(0, Math.min(255, b));
            img.data[i + 3] = alpha;
        }
    }
    ctx.putImageData(img, 0, 0);

    if (water) {
        // 稀疏深褐砾石/湿苔岸斑 + 极淡低频冷银灰丝状水纹（杜绝高频廉价白噪点）
        for (let i = 0; i < 420; i++) {
            const onBank = i < 240;
            const x = onBank
                ? (i % 2 === 0 ? rng.int(36, 126) : rng.int(W - 126, W - 36))
                : rng.int(134, W - 134);
            const y = rng.int(0, H - 1);
            if (onBank) {
                ctx.fillStyle = i % 3 === 0 ? '#4a3f2f' : i % 3 === 1 ? '#3c3428' : '#535b3b';
                ctx.globalAlpha = 0.14 + rng.next() * 0.16;
                ctx.fillRect(x, y, rng.int(2, 5), rng.int(2, 4));
            } else {
                ctx.fillStyle = i % 2 === 0 ? '#798b8e' : '#25373d';
                ctx.globalAlpha = 0.06 + rng.next() * 0.08;
                ctx.fillRect(x, y, rng.int(1, 2), rng.int(18, 42));
            }
        }
        ctx.globalAlpha = 1;
    } else {
        const stones = 5400;
        for (let i = 0; i < stones; i++) {
            const x = rng.int(10, W - 11);
            const y = rng.int(0, H - 1);
            const light = rng.next() > 0.45;
            ctx.fillStyle = light ? '#e5cd9c' : '#524530';
            ctx.globalAlpha = 0.18 + rng.next() * 0.32;
            ctx.fillRect(x, y, rng.int(1, 3), rng.int(1, 3));
        }
    }

    const texture = new T.CanvasTexture(canvas);
    texture.wrapT = T.RepeatWrapping;
    texture.wrapS = T.ClampToEdgeWrapping;
    texture.magFilter = T.LinearFilter;
    texture.minFilter = T.LinearMipmapLinearFilter;
    texture.colorSpace = T.SRGBColorSpace;
    texture.anisotropy = 4;
    return texture;
}

/** Weathered European cobblestone plaza texture for `town` zones. */
function cobblestoneTexture() {
    const S = 256;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = S;
    const ctx = canvas.getContext('2d')!;
    const rng = new Rng(1809);

    ctx.fillStyle = '#5c554a';
    ctx.fillRect(0, 0, S, S);

    const rows = 16;
    const rowH = S / rows;
    const shades = ['#9f9686', '#8d8475', '#a9a08f', '#7e7668', '#968c7c', '#b2a896'];
    for (let r = 0; r < rows; r++) {
        let x = (r % 2) * -10;
        while (x < S + 20) {
            const w = rng.int(14, 24);
            const y = r * rowH;
            ctx.fillStyle = shades[rng.int(0, shades.length - 1)];
            ctx.fillRect(x + 1, y + 1, w - 2, rowH - 2);
            // Subtle worn top highlight
            ctx.fillStyle = 'rgba(236,228,210,0.18)';
            ctx.fillRect(x + 2, y + 2, w - 4, 2);
            // Subtle mortar crevice shadow
            ctx.fillStyle = 'rgba(42,38,32,0.28)';
            ctx.fillRect(x + 1, y + rowH - 2, w - 2, 1);
            x += w;
        }
    }
    // Dust & subtle moss flecks between cobbles
    for (let i = 0; i < 1200; i++) {
        const px = rng.int(0, S - 1);
        const py = rng.int(0, S - 1);
        ctx.fillStyle = i % 5 === 0 ? 'rgba(92,102,68,0.22)' : i % 2 === 0 ? 'rgba(210,198,172,0.16)' : 'rgba(54,48,40,0.22)';
        ctx.fillRect(px, py, rng.int(1, 3), rng.int(1, 2));
    }

    const texture = new T.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = T.RepeatWrapping;
    texture.magFilter = T.NearestFilter;
    texture.minFilter = T.LinearMipmapLinearFilter;
    texture.colorSpace = T.SRGBColorSpace;
    texture.anisotropy = 4;
    return texture;
}

/** Weathered limestone masonry texture for 3D stone walls. */
function stoneWallTexture() {
    const S = 128;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = S;
    const ctx = canvas.getContext('2d')!;
    const rng = new Rng(1815);

    ctx.fillStyle = '#5f5b52';
    ctx.fillRect(0, 0, S, S);
    const rows = 8;
    const rowH = S / rows;
    const stones = ['#b8b1a3', '#a69f90', '#968f80', '#c2bbb0', '#8b8577'];
    for (let r = 0; r < rows; r++) {
        let x = (r % 2) * -12;
        while (x < S + 24) {
            const w = rng.int(18, 32);
            const y = r * rowH;
            ctx.fillStyle = stones[rng.int(0, stones.length - 1)];
            ctx.fillRect(x + 1, y + 1, w - 2, rowH - 2);
            ctx.fillStyle = 'rgba(255,250,238,0.16)';
            ctx.fillRect(x + 2, y + 2, w - 4, 2);
            x += w;
        }
    }
    for (let i = 0; i < 420; i++) {
        ctx.fillStyle = i % 3 === 0 ? 'rgba(84,96,62,0.22)' : 'rgba(48,44,38,0.24)';
        ctx.fillRect(rng.int(0, S - 1), rng.int(0, S - 1), rng.int(1, 3), rng.int(1, 2));
    }
    const texture = new T.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = T.RepeatWrapping;
    texture.magFilter = T.NearestFilter;
    texture.minFilter = T.LinearMipmapLinearFilter;
    texture.colorSpace = T.SRGBColorSpace;
    return texture;
}

/** Catmull-Rom 样条曲线平滑：将折线控制点转换为优美连贯的弯道曲线，杜绝尖锐折角。 */
function smoothSpline(pts: readonly Point2D[], stepPx = 32): Point2D[] {
    if (pts.length <= 2) {
        if (pts.length < 2) return [...pts];
        const a = pts[0];
        const b = pts[1];
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        const n = Math.max(2, Math.ceil(len / stepPx));
        const out: Point2D[] = [];
        for (let j = 0; j <= n; j++) {
            const t = j / n;
            out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        }
        return out;
    }

    const out: Point2D[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[Math.max(0, i - 1)];
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const p3 = pts[Math.min(pts.length - 1, i + 2)];
        const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const n = Math.max(2, Math.ceil(segLen / stepPx));
        for (let j = 0; j < n; j++) {
            const t = j / n;
            const t2 = t * t;
            const t3 = t2 * t;
            const x =
                0.5 *
                (2 * p1.x +
                    (-p0.x + p2.x) * t +
                    (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
                    (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
            const y =
                0.5 *
                (2 * p1.y +
                    (-p0.y + p2.y) * t +
                    (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
                    (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
            out.push({ x, y });
        }
    }
    out.push(pts[pts.length - 1]);
    return out;
}

function closestPointOnRoad(p: Point2D, road: Corridor): { x: number; y: number; dist: number; tx: number; ty: number } | null {
    let best: { x: number; y: number; dist: number; tx: number; ty: number } | null = null;
    for (let i = 1; i < road.points.length; i++) {
        const a = road.points[i - 1];
        const b = road.points[i];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const segLen = Math.hypot(dx, dy) || 1;
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (segLen * segLen)));
        const cx = a.x + dx * t;
        const cy = a.y + dy * t;
        const dist = Math.hypot(p.x - cx, p.y - cy);
        if (!best || dist < best.dist) best = { x: cx, y: cy, dist, tx: dx / segLen, ty: dy / segLen };
    }
    return best;
}

function riverBridgeYaw(bx: number, by: number): number {
    const pts = layout.river.points;
    if (pts.length < 2) return 0;
    let bestD2 = Infinity;
    let bestTx = 0;
    let bestTy = 1;
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len2 = dx * dx + dy * dy;
        if (len2 < 1e-4) continue;
        const t = Math.max(0, Math.min(1, ((bx - a.x) * dx + (by - a.y) * dy) / len2));
        const px = a.x + dx * t - bx;
        const py = a.y + dy * t - by;
        const d2 = px * px + py * py;
        if (d2 < bestD2) {
            bestD2 = d2;
            const len = Math.sqrt(len2);
            bestTx = dx / len;
            bestTy = dy / len;
        }
    }
    // Bridge spans perpendicular to local river tangent
    let perpX = bestTy;
    let perpZ = -bestTx;
    if (perpX < 0) {
        perpX = -perpX;
        perpZ = -perpZ;
    }
    return Math.atan2(-perpZ, perpX);
}

function insideBattlefield(p: Point2D) {
    return p.x > 16 && p.x < WIDTH - 16 && p.y > 16 && p.y < HEIGHT - 16;
}

function analyzeRoadEndpoint(
    road: Corridor,
    roadIndex: number,
    isStart: boolean,
    allRoads: readonly Corridor[],
): { extraPoint?: Point2D; fadeLen: number; flareScale: number; isJunction: boolean } {
    const pts = road.points;
    const p = isStart ? pts[0] : pts[pts.length - 1];
    if (!insideBattlefield(p)) {
        return { fadeLen: 0, flareScale: 1, isJunction: false };
    }

    let bestHit: { x: number; y: number; dist: number; otherWidth: number } | null = null;
    for (let j = 0; j < allRoads.length; j++) {
        if (j === roadIndex) continue;
        const other = allRoads[j];
        if (other.width < road.width) continue;
        if (other.width === road.width && j > roadIndex) continue;
        const hit = closestPointOnRoad(p, other);
        if (!hit) continue;
        const threshold = other.width * 0.85 + road.width * 0.45 + 24;
        if (hit.dist <= threshold && (!bestHit || hit.dist < bestHit.dist)) {
            bestHit = { x: hit.x, y: hit.y, dist: hit.dist, otherWidth: other.width };
        }
    }

    if (bestHit) {
        return {
            extraPoint: bestHit.dist > 5 ? { x: bestHit.x, y: bestHit.y } : undefined,
            fadeLen: Math.max(road.width * 3.2, bestHit.otherWidth * 2.2),
            flareScale: 1.50,
            isJunction: true,
        };
    }

    for (const br of layout.bridges) {
        if (Math.hypot(p.x - br.x, p.y - br.y) < br.w * 0.95 + 65) {
            return { fadeLen: Math.max(125, road.width * 2.4), flareScale: 1.35, isJunction: true };
        }
    }

    return { fadeLen: Math.max(160, road.width * 2.4), flareScale: 0.72, isJunction: false };
}

function buildRoadGeometry(allRoads: readonly Corridor[], forts: readonly FortExclusion[]) {
    const positions: number[] = [];
    const uv: number[] = [];
    const endFade: number[] = [];
    const indices: number[] = [];

    const sortedIndices = allRoads.map((_, idx) => idx).sort((a, b) => allRoads[b].width - allRoads[a].width);

    for (const rIdx of sortedIndices) {
        const road = allRoads[rIdx];
        if (road.points.length < 2) continue;

        const startMeta = analyzeRoadEndpoint(road, rIdx, true, allRoads);
        const endMeta = analyzeRoadEndpoint(road, rIdx, false, allRoads);

        const rawPts: Point2D[] = [];
        if (startMeta.extraPoint) rawPts.push(startMeta.extraPoint);
        rawPts.push(...road.points);
        if (endMeta.extraPoint) rawPts.push(endMeta.extraPoint);

        const samples = smoothSpline(rawPts, 28);
        const distFromStart = new Float32Array(samples.length);
        let totalLen = 0;
        for (let i = 1; i < samples.length; i++) {
            totalLen += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
            distFromStart[i] = totalLen;
        }

        const hasRiver = layout.river.points.length >= 2 && layout.river.width > 0;
        const riverCutDist = layout.river.width * 0.92;
        const riverFadeDist = layout.river.width * 1.24;
        const inBridgeSpan = (px: number, py: number) => {
            for (let bi = 0; bi < layout.bridges.length; bi++) {
                const br = layout.bridges[bi];
                if (br.kind !== 'bridge') continue;
                const d = Math.hypot(px - br.x, py - br.y);
                if (d < Math.max(br.w, layout.river.width * 1.35) * 0.52) return true;
            }
            return false;
        };
        let previousCut = true, previousHalfWidth = 0;
        const baseVertex = positions.length / 3;
        const tileLen = Math.max(42, road.width * 1.04);
        for (let i = 0; i < samples.length; i++) {
            const a = samples[Math.max(0, i - 1)];
            const b = samples[Math.min(samples.length - 1, i + 1)];
            const p = samples[i];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const n = Math.hypot(dx, dy) || 1;
            const d0 = distFromStart[i];
            const d1 = totalLen - d0;

            let alphaLong = 1;
            let widthMult = 1;
            let rutFade = 1;
            if (startMeta.fadeLen > 0 && d0 < startMeta.fadeLen) {
                const t = T.MathUtils.smoothstep(d0 / startMeta.fadeLen, 0.14, 1);
                alphaLong *= startMeta.isJunction ? Math.pow(t, 0.85) : t;
                widthMult *= T.MathUtils.lerp(startMeta.flareScale, 1, t);
                if (startMeta.isJunction) rutFade *= T.MathUtils.smoothstep(d0 / (startMeta.fadeLen * 1.35), 0.35, 1);
            }
            if (endMeta.fadeLen > 0 && d1 < endMeta.fadeLen) {
                const t = T.MathUtils.smoothstep(d1 / endMeta.fadeLen, 0.14, 1);
                alphaLong *= endMeta.isJunction ? Math.pow(t, 0.85) : t;
                widthMult *= T.MathUtils.lerp(endMeta.flareScale, 1, t);
                if (endMeta.isJunction) rutFade *= T.MathUtils.smoothstep(d1 / (endMeta.fadeLen * 1.35), 0.35, 1);
            }

            // Cut road cleanly at riverbanks, coastal sea, AND underneath 3D stone-arch bridges so mud NEVER cuts under bridge arches!
            const zn = zoneAt(p.x, p.y);
            const inSea = zn !== null && (zn.kind === 'sea' || zn.kind === 'ice_lake');
            const rDist = hasRiver ? riverDistAt(p.x, p.y) : 1e9;
            let cut = inSea || rDist < riverCutDist || inBridgeSpan(p.x, p.y);
            if (cut) {
                alphaLong = 0;
            } else if (hasRiver && rDist < riverFadeDist) {
                const bankT = T.MathUtils.smoothstep((rDist - riverCutDist) / Math.max(1, riverFadeDist - riverCutDist), 0, 1);
                alphaLong *= bankT;
            }

            const widthWobble = 1.0 + 0.11 * Math.sin(d0 * 0.017) + 0.06 * Math.cos(d0 * 0.041);
            const inTown = zn?.kind === 'town' ? 1 : 0;
            const halfW = road.width * 0.52 * widthMult * widthWobble;
            const wx = toX(p.x), wz = toZ(p.y);
            const segmentX = (p.x - a.x) * SCALE, segmentZ = (p.y - a.y) * SCALE;
            const segmentSq = segmentX * segmentX + segmentZ * segmentZ;
            let segmentCut = false;
            for (const fort of forts) {
                const fx = fort.x - wx, fz = fort.z - wz;
                const clearance = Math.hypot(fx, fz) - fort.radius - halfW * SCALE;
                alphaLong *= T.MathUtils.smoothstep(clearance, 1.5, 5);
                if (clearance <= 0) cut = true;
                // Test the whole swept width, including flared junctions and chords
                // whose endpoints both lie outside a grazing circle.
                const t = segmentSq ? T.MathUtils.clamp(-(fx * segmentX + fz * segmentZ) / segmentSq, 0, 1) : 0;
                if (Math.hypot(fx + t * segmentX, fz + t * segmentZ) <=
                    fort.radius + Math.max(halfW, previousHalfWidth) * SCALE) segmentCut = true;
            }
            for (const sign of [-1, 1]) {
                const x = toX(p.x - (sign * dy * halfW) / n);
                const z = toZ(p.y + (sign * dx * halfW) / n);
                positions.push(x, terrainHeight(x, z) + (inTown ? 0.235 : road.width > 80 ? 0.062 : 0.068), z);
                uv.push(sign < 0 ? 0 : 1, d0 / tileLen);
                endFade.push(alphaLong, rutFade, inTown);
            }
            if (!cut && !previousCut && !segmentCut) {
                const j = baseVertex + i * 2;
                indices.push(j - 2, j - 1, j, j, j - 1, j + 1);
            }
            previousCut = cut;
            previousHalfWidth = halfW;
        }
    }

    if (!positions.length) return null;
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setAttribute('aRoadFade', new T.Float32BufferAttribute(endFade, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    return g;
}

function riverMesh(path: Corridor, uniforms: RiverUniforms) {
    if (path.points.length < 2) return null;
    const samples = smoothSpline(path.points, 28);
    // 7 列横断面轮廓：外岸暗橄榄草泥羽化 -> 湿润深褐泥岸 -> 浅水 -> 河心深水
    const cols = [
        { u: 0.0, lift: 0.05 },
        { u: 0.16, lift: 0.13 },
        { u: 0.30, lift: 0.24 },
        { u: 0.5, lift: 0.32 },
        { u: 0.70, lift: 0.24 },
        { u: 0.84, lift: 0.13 },
        { u: 1.0, lift: 0.05 },
    ];
    const positions: number[] = [];
    const uv: number[] = [];
    const indices: number[] = [];
    let chain = 0;
    for (let i = 0; i < samples.length; i++) {
        const a = samples[Math.max(0, i - 1)];
        const b = samples[Math.min(samples.length - 1, i + 1)];
        const p = samples[i];
        if (i) chain += Math.hypot(p.x - a.x, p.y - a.y);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const n = Math.hypot(dx, dy) || 1;
        const widthWave = 1 + 0.14 * Math.sin(chain * 0.0085 + 1.1) + 0.07 * Math.cos(chain * 0.021 - 0.7);
        const halfW = Math.max(105, path.width * 1.48) * widthWave;
        for (const col of cols) {
            const sign = (col.u - 0.5) * 2.0;
            const x = toX(p.x - (sign * dy * halfW) / n);
            const z = toZ(p.y + (sign * dx * halfW) / n);
            positions.push(x, terrainHeight(x, z) + col.lift, z);
            uv.push(col.u, chain / 215);
        }
        if (i) {
            const prev = (i - 1) * cols.length;
            const curr = i * cols.length;
            for (let k = 0; k < cols.length - 1; k++) {
                indices.push(prev + k, prev + k + 1, curr + k, curr + k, prev + k + 1, curr + k + 1);
            }
        }
    }

    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setIndex(indices);
    g.computeVertexNormals();
    const mat = new T.MeshStandardMaterial({
        map: surface(true),
        transparent: true,
        depthWrite: false,
        alphaTest: 0.008,
        side: T.DoubleSide,
        roughness: 0.44,
        metalness: 0.14,
    });
    mat.onBeforeCompile = s => {
        s.uniforms.uTime = uniforms.uTime;
        s.uniforms.uSunColor = uniforms.uSunColor;
        s.uniforms.uSkyColor = uniforms.uSkyColor;
        s.uniforms.uSunDir = uniforms.uSunDir;
        s.uniforms.uEclipse = uniforms.uEclipse;
        s.vertexShader =
            'varying vec3 vRiverWorld;\n' +
            s.vertexShader.replace(
                '#include <worldpos_vertex>',
                '#include <worldpos_vertex>\nvRiverWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
            );
        s.fragmentShader =
            `uniform float uTime, uEclipse;
             uniform vec3 uSunColor, uSkyColor, uSunDir;
             varying vec3 vRiverWorld;\n` +
            s.fragmentShader.replace(
                '#include <map_fragment>',
                `vec4 waterTex = texture2D(map, vMapUv);
                 float across = abs(vMapUv.x - 0.5) * 2.0; // 0=河心, 1=外岸边
                 float inWater = 1.0 - smoothstep(0.46, 0.62, across);
                 float bankRim = smoothstep(0.36, 0.54, across) * (1.0 - smoothstep(0.54, 0.72, across));

                 // 巴比松画派低频水流波纹与含蓄冷银灰反光（无高频碎点噪波）
                 vec2 wp = vRiverWorld.xz;
                 float swell1 = sin(wp.y * 0.24 - uTime * 0.52 + sin(wp.x * 0.19) * 1.4);
                 float swell2 = cos(wp.y * 0.41 - uTime * 0.78 - cos(wp.x * 0.31) * 1.1);
                 float gentleCurrent = 0.5 + 0.30 * swell1 + 0.20 * swell2;
                 float silverGlint = smoothstep(0.74, 0.95, 0.5 + 0.28 * sin(wp.y * 0.68 - uTime * 0.85 + wp.x * 0.42) + 0.22 * cos(wp.x * 0.58 - wp.y * 0.26 + uTime * 0.45)) * inWater;

                 vec3 waterCol = waterTex.rgb;
                 if (uEclipse > 0.01) {
                     vec3 darkWater = mix(vec3(0.058, 0.062, 0.078), vec3(0.024, 0.032, 0.044), inWater);
                     waterCol = mix(waterCol, darkWater, uEclipse * (0.48 + 0.48 * inWater));
                     waterCol += vec3(0.10, 0.13, 0.15) * silverGlint * 0.16 * uEclipse;
                 } else {
                     // 低饱和暗钢蓝天空微反射 + 河岸暗影浸润，绝不漂白成荧光青蓝
                     vec3 oilSkyTint = mix(vec3(0.42, 0.50, 0.53), uSkyColor * vec3(0.54, 0.62, 0.66), 0.38);
                     waterCol = mix(waterCol, waterCol * (0.86 + 0.22 * gentleCurrent), inWater * 0.55);
                     waterCol = mix(waterCol, mix(waterCol, oilSkyTint, 0.22), inWater * 0.42);
                     // 含蓄冷银灰水面反光
                     vec3 silverRefl = mix(vec3(0.46, 0.53, 0.55), uSunColor * 0.52, 0.22);
                     waterCol += silverRefl * silverGlint * 0.13;
                     // 水岸边缘暗湿阴影压重
                     waterCol *= 1.0 - bankRim * 0.14;
                 }

                 diffuseColor *= vec4(waterCol, waterTex.a);`,
            );
    };
    const mesh = new T.Mesh(g, mat);
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    return mesh;
}

/**
 * Triangulates a polygon zone via T.Shape + T.ShapeGeometry, performs uniform 4-way midpoint
 * subdivision so the surface conforms cleanly to 3D hills/basins without T-junctions, and stores
 * per-vertex world-unit distance to polygon boundary (`aEdgeDist`) for shoreline foam & soft feathering.
 */
function buildZoneGeometry(
    zone: PolygonZone,
    maxEdgeWorld: number,
    uvScale: number,
    yFn: (wx: number, wz: number, edgeDistWorld: number) => number,
): T.BufferGeometry | null {
    if (zone.points.length < 3) return null;
    const shape = new T.Shape();
    zone.points.forEach((p, idx) => {
        // Shape (x, -z) -> rotateX(-PI/2) maps (x, y, 0) -> (x, 0, -y) = (x, 0, z)
        const sx = toX(p.x);
        const sy = -toZ(p.y);
        if (idx === 0) shape.moveTo(sx, sy);
        else shape.lineTo(sx, sy);
    });
    shape.closePath();

    const baseGeom = new T.ShapeGeometry(shape);
    baseGeom.rotateX(-Math.PI / 2);
    const posAttr = baseGeom.attributes.position;
    const idxAttr = baseGeom.index;
    if (!idxAttr || idxAttr.count < 3) {
        baseGeom.dispose();
        return null;
    }

    const verts: [number, number][] = [];
    for (let i = 0; i < posAttr.count; i++) {
        verts.push([posAttr.getX(i), posAttr.getZ(i)]);
    }
    let tris: number[] = [];
    for (let i = 0; i < idxAttr.count; i++) {
        tris.push(idxAttr.getX(i));
    }
    baseGeom.dispose();

    // Subdivide uniformly while max edge exceeds maxEdgeWorld (capped for instant rebuild)
    for (let pass = 0; pass < 4; pass++) {
        let maxLen2 = 0;
        for (let t = 0; t < tris.length; t += 3) {
            const a = verts[tris[t]];
            const b = verts[tris[t + 1]];
            const c = verts[tris[t + 2]];
            const d1 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
            const d2 = (c[0] - b[0]) ** 2 + (c[1] - b[1]) ** 2;
            const d3 = (a[0] - c[0]) ** 2 + (a[1] - c[1]) ** 2;
            if (d1 > maxLen2) maxLen2 = d1;
            if (d2 > maxLen2) maxLen2 = d2;
            if (d3 > maxLen2) maxLen2 = d3;
        }
        if (maxLen2 <= maxEdgeWorld * maxEdgeWorld || tris.length / 3 > 1600) break;

        const midCache = new Map<string, number>();
        const midpoint = (i0: number, i1: number) => {
            const key = i0 < i1 ? `${i0}_${i1}` : `${i1}_${i0}`;
            const hit = midCache.get(key);
            if (hit !== undefined) return hit;
            const a = verts[i0];
            const b = verts[i1];
            const idx = verts.length;
            verts.push([(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5]);
            midCache.set(key, idx);
            return idx;
        };

        const nextTris: number[] = [];
        for (let t = 0; t < tris.length; t += 3) {
            const i0 = tris[t];
            const i1 = tris[t + 1];
            const i2 = tris[t + 2];
            const m01 = midpoint(i0, i1);
            const m12 = midpoint(i1, i2);
            const m20 = midpoint(i2, i0);
            nextTris.push(i0, m01, m20, m01, i1, m12, m20, m12, i2, m01, m12, m20);
        }
        tris = nextTris;
    }

    const positions = new Float32Array(verts.length * 3);
    const uvs = new Float32Array(verts.length * 2);
    const edgeDist = new Float32Array(verts.length);

    for (let i = 0; i < verts.length; i++) {
        const wx = verts[i][0];
        const wz = verts[i][1];
        const dWorld = distToPolyEdge(fromX(wx), fromZ(wz), zone.points) * SCALE;
        const wy = yFn(wx, wz, dWorld);
        positions[i * 3] = wx;
        positions[i * 3 + 1] = wy;
        positions[i * 3 + 2] = wz;
        uvs[i * 2] = wx * uvScale;
        uvs[i * 2 + 1] = wz * uvScale;
        edgeDist[i] = dWorld;
    }

    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(positions, 3));
    g.setAttribute('uv', new T.BufferAttribute(uvs, 2));
    g.setAttribute('aEdgeDist', new T.BufferAttribute(edgeDist, 1));
    g.setIndex(tris);
    g.computeVertexNormals();
    return g;
}

let cachedPxRoadDirt: T.Texture | null = null;
let cachedPxRoadCobble: T.Texture | null = null;
let pxRoadLoadStarted = false;
let pxRoadOnReady: (() => void) | null = null;

function ensurePixelRoadTextures(onReady?: () => void) {
    if (onReady) pxRoadOnReady = onReady;
    if (pxRoadLoadStarted) return;
    pxRoadLoadStarted = true;
    const loader = new T.TextureLoader();
    loader.load(
        './art/ground/px_road_dirt.webp',
        tex => {
            tex.colorSpace = T.SRGBColorSpace;
            tex.wrapS = T.ClampToEdgeWrapping;
            tex.wrapT = T.RepeatWrapping;
            tex.magFilter = T.NearestFilter;
            tex.minFilter = T.NearestMipmapLinearFilter;
            tex.anisotropy = 16;
            tex.needsUpdate = true;
            cachedPxRoadDirt = tex;
            pxRoadOnReady?.();
        },
        undefined,
        () => {},
    );
    loader.load(
        './art/ground/px_road_cobble.webp',
        tex => {
            tex.colorSpace = T.SRGBColorSpace;
            tex.wrapS = tex.wrapT = T.RepeatWrapping;
            tex.magFilter = T.NearestFilter;
            tex.minFilter = T.NearestMipmapLinearFilter;
            tex.anisotropy = 16;
            tex.needsUpdate = true;
            cachedPxRoadCobble = tex;
            pxRoadOnReady?.();
        },
        undefined,
        () => {},
    );
}

function createZoneMesh(zone: PolygonZone, uniforms: RiverUniforms, isRouteB: boolean): T.Mesh | null {
    if (zone.kind === 'sea') {
        const seaLevel = (zone.elevation ?? -2.2) * 0.34;
        const geom = buildZoneGeometry(zone, 14, 0.05, (wx, wz) => Math.max(seaLevel, terrainHeight(wx, wz) + 0.12));
        if (!geom) return null;
        const bodyOpacity = isRouteB ? 0.32 : 0.90;
        const foamStrength = isRouteB ? 0.28 : 0.78;
        const featherWidth = isRouteB ? 10.0 : 0.9;
        const mat = new T.MeshStandardMaterial({
            color: 0xffffff,
            transparent: true,
            depthWrite: false,
            side: T.DoubleSide,
            roughness: 0.18,
            metalness: 0.16,
            polygonOffset: true,
            polygonOffsetFactor: -1,
        });
        mat.customProgramCacheKey = () => 'zone-sea-v2';
        mat.onBeforeCompile = s => {
            s.uniforms.uTime = uniforms.uTime;
            s.uniforms.uSunColor = uniforms.uSunColor;
            s.uniforms.uSkyColor = uniforms.uSkyColor;
            s.uniforms.uEclipse = uniforms.uEclipse;
            s.uniforms.uBodyAlpha = { value: bodyOpacity };
            s.uniforms.uFoamStrength = { value: foamStrength };
            s.uniforms.uFeatherWidth = { value: featherWidth };
            s.vertexShader =
                'attribute float aEdgeDist;\nvarying float vEdgeDist;\nvarying vec3 vZoneWorld;\n' +
                s.vertexShader.replace(
                    '#include <worldpos_vertex>',
                    `#include <worldpos_vertex>
                     vEdgeDist = aEdgeDist;
                     vZoneWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
                );
            s.fragmentShader =
                `uniform float uTime, uEclipse, uBodyAlpha, uFoamStrength, uFeatherWidth;
                 uniform vec3 uSunColor, uSkyColor;
                 varying float vEdgeDist;
                 varying vec3 vZoneWorld;\n` +
                s.fragmentShader
                    .replace(
                        '#include <color_fragment>',
                        `#include <color_fragment>
                         vec2 p = vZoneWorld.xz;
                         float wave1 = sin(p.x * 0.36 + p.y * 0.22 + uTime * 1.35);
                         float wave2 = cos(p.x * 0.19 - p.y * 0.44 - uTime * 1.05);
                         float wave3 = sin((p.x + p.y) * 0.78 - uTime * 1.9);
                         float ripple = 0.5 + 0.25 * wave1 + 0.15 * wave2 + 0.10 * wave3;

                         // Sparkling Mediterranean deep azure -> turquoise coastal shallows
                         float shallow = 1.0 - smoothstep(0.5, 11.5, vEdgeDist);
                         vec3 deepSea = vec3(0.04, 0.20, 0.36);
                         vec3 shallowSea = vec3(0.11, 0.44, 0.49);
                         vec3 seaCol = mix(deepSea, shallowSea, shallow);
                         seaCol = mix(seaCol, seaCol * (0.86 + 0.34 * ripple), 0.72);
                         vec3 coolSky = mix(vec3(0.08, 0.28, 0.48), uSkyColor * vec3(0.58, 0.88, 1.15), 0.42);
                         seaCol = mix(seaCol, coolSky, 0.14);

                         // Pixel-crisp animated sun specular glints across waves (keep crisp azure-white, avoid muddy orange wash)
                         vec2 cell = floor(p * vec2(2.6, 1.9) + vec2(uTime * 0.75, -uTime * 0.45));
                         float g1 = sin(cell.x * 2.1 + cos(cell.y * 1.7) * 2.3);
                         float g2 = cos(cell.y * 2.9 - sin(cell.x * 2.4) * 1.9);
                         float glint = smoothstep(0.72, 0.97, 0.5 + 0.25 * (g1 + g2));
                         vec3 glintCol = mix(vec3(0.84, 0.95, 1.0), uSunColor, 0.40);
                         seaCol += glintCol * glint * 0.36;

                         // Animated lapping pale shoreline surf foam along polygon boundary
                         float surfPhase = sin(vEdgeDist * 2.2 - uTime * 2.1 + sin(p.x * 0.22 + p.y * 0.22) * 1.6);
                         float surfBand = smoothstep(0.28, 0.88, surfPhase) * (1.0 - smoothstep(0.6, 5.2, vEdgeDist)) * smoothstep(0.0, 0.55, vEdgeDist);
                         float rimFoam = (1.0 - smoothstep(0.35, 1.65, vEdgeDist)) * smoothstep(0.0, 0.35, vEdgeDist) * 0.75;
                         float foam = clamp(surfBand * 0.85 + rimFoam, 0.0, 1.0);
                         seaCol = mix(seaCol, vec3(0.88, 0.94, 0.97), foam * 0.78);

                         if (uEclipse > 0.01) {
                             seaCol = mix(seaCol, vec3(0.025, 0.042, 0.068) + vec3(0.10, 0.16, 0.19) * (glint * 0.3 + foam * 0.35), uEclipse * 0.85);
                         }

                         float edgeFeather = smoothstep(0.0, uFeatherWidth, vEdgeDist);
                         float alpha = clamp(max(uBodyAlpha, foam * uFoamStrength + glint * 0.34) * edgeFeather, 0.0, 0.94);
                         diffuseColor = vec4(seaCol, alpha);`,
                    )
                    .replace(
                        '#include <emissivemap_fragment>',
                        `#include <emissivemap_fragment>
                         // Preserve rich Mediterranean azure saturation under warm golden/sunset directional light
                         totalEmissiveRadiance += diffuseColor.rgb * 0.24 * (1.0 - uEclipse * 0.85);`,
                    );
        };
        const mesh = new T.Mesh(geom, mat);
        mesh.receiveShadow = true;
        mesh.renderOrder = 1;
        return mesh;
    }

    if (zone.kind === 'ice_lake') {
        const iceLevel = (zone.elevation ?? -1.4) * 0.42;
        const geom = buildZoneGeometry(zone, 12, 0.05, (wx, wz) => Math.max(iceLevel, terrainHeight(wx, wz) + 0.12));
        if (!geom) return null;
        const bodyOpacity = isRouteB ? 0.16 : 0.84;
        const crackStrength = isRouteB ? 0.16 : 0.48;
        const iceFeather = isRouteB ? 14.0 : 2.8;
        const mat = new T.MeshStandardMaterial({
            color: 0xffffff,
            transparent: true,
            depthWrite: false,
            side: T.DoubleSide,
            roughness: 0.22,
            metalness: 0.08,
            polygonOffset: true,
            polygonOffsetFactor: -1,
        });
        mat.customProgramCacheKey = () => 'zone-ice-lake-v1';
        mat.onBeforeCompile = s => {
            s.uniforms.uTime = uniforms.uTime;
            s.uniforms.uSunColor = uniforms.uSunColor;
            s.uniforms.uBodyAlpha = { value: bodyOpacity };
            s.uniforms.uCrackStrength = { value: crackStrength };
            s.uniforms.uIceFeather = { value: iceFeather };
            s.vertexShader =
                'attribute float aEdgeDist;\nvarying float vEdgeDist;\nvarying vec3 vZoneWorld;\n' +
                s.vertexShader.replace(
                    '#include <worldpos_vertex>',
                    `#include <worldpos_vertex>
                     vEdgeDist = aEdgeDist;
                     vZoneWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
                );
            s.fragmentShader =
                `uniform float uTime, uBodyAlpha, uCrackStrength, uIceFeather;
                 uniform vec3 uSunColor;
                 varying float vEdgeDist;
                 varying vec3 vZoneWorld;\n` +
                s.fragmentShader.replace(
                    '#include <color_fragment>',
                    `#include <color_fragment>
                     vec2 p = vZoneWorld.xz;
                     float frostDrift = 0.5 + 0.5 * sin(p.x * 0.11 + cos(p.y * 0.09) * 2.1);
                     // Procedural branching ice crack veins
                     float c1 = abs(sin(p.x * 0.28 + sin(p.y * 0.18) * 1.9) + cos(p.y * 0.24 - cos(p.x * 0.14) * 1.6));
                     float c2 = abs(sin((p.x - p.y) * 0.42 + cos(p.x * 0.31) * 1.4));
                     float crack = (1.0 - smoothstep(0.0, 0.09, c1)) * 0.85 + (1.0 - smoothstep(0.0, 0.07, c2)) * 0.45;
                     crack = clamp(crack, 0.0, 1.0);

                     float depthTint = smoothstep(1.0, 14.0, vEdgeDist);
                     vec3 iceEdge = vec3(0.62, 0.74, 0.82);
                     vec3 iceCore = vec3(0.32, 0.49, 0.60);
                     vec3 iceCol = mix(iceEdge, iceCore, depthTint * 0.78);
                     iceCol = mix(iceCol, vec3(0.76, 0.85, 0.91), frostDrift * 0.26);
                      // Subtle natural hairline fractures + frost glint
                      iceCol = mix(iceCol, vec3(0.86, 0.94, 0.98), crack * uCrackStrength);
                      float shimmer = smoothstep(0.76, 0.98, 0.5 + 0.5 * sin(p.x * 1.6 + p.y * 1.2 + uTime * 0.55));
                      iceCol += uSunColor * shimmer * 0.14;

                      float edgeFeather = smoothstep(0.0, uIceFeather, vEdgeDist);
                      float alpha = clamp(max(uBodyAlpha, crack * uCrackStrength + shimmer * 0.24) * edgeFeather, 0.0, 0.90);
                      diffuseColor = vec4(iceCol, alpha);`,
                );
        };
        const mesh = new T.Mesh(geom, mat);
        mesh.receiveShadow = true;
        mesh.renderOrder = 1;
        return mesh;
    }

    if (zone.kind === 'marsh' || zone.kind === 'scorched_bog') {
        const isScorched = zone.kind === 'scorched_bog';
        const geom = buildZoneGeometry(zone, 10, 0.06, (wx, wz) => terrainHeight(wx, wz) + 0.09);
        if (!geom) return null;
        const baseAlpha = isRouteB ? 0.36 : 0.56;
        const mat = new T.MeshStandardMaterial({
            color: 0xffffff,
            transparent: true,
            depthWrite: false,
            side: T.DoubleSide,
            roughness: 0.26,
            metalness: 0.09,
            polygonOffset: true,
            polygonOffsetFactor: -2,
        });
        mat.customProgramCacheKey = () => 'zone-marsh-v1';
        mat.onBeforeCompile = s => {
            s.uniforms.uTime = uniforms.uTime;
            s.uniforms.uSkyColor = uniforms.uSkyColor;
            s.uniforms.uBaseAlpha = { value: baseAlpha };
            s.uniforms.uScorched = { value: isScorched ? 1.0 : 0.0 };
            s.vertexShader =
                'attribute float aEdgeDist;\nvarying float vEdgeDist;\nvarying vec3 vZoneWorld;\n' +
                s.vertexShader.replace(
                    '#include <worldpos_vertex>',
                    `#include <worldpos_vertex>
                     vEdgeDist = aEdgeDist;
                     vZoneWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
                );
            s.fragmentShader =
                `uniform float uTime, uBaseAlpha, uScorched;
                 uniform vec3 uSkyColor;
                 varying float vEdgeDist;
                 varying vec3 vZoneWorld;\n` +
                s.fragmentShader.replace(
                    '#include <color_fragment>',
                    `#include <color_fragment>
                     vec2 p = vZoneWorld.xz;
                     float puddle = 0.5 + 0.5 * sin(p.x * 0.21 + cos(p.y * 0.19) * 2.2) * cos(p.y * 0.27 - sin(p.x * 0.16) * 1.8);
                     float reeds = 0.5 + 0.5 * sin(p.x * 1.4 + p.y * 0.9) * sin(p.y * 1.7 - p.x * 0.7);
                     float waterMask = smoothstep(0.36, 0.74, puddle);
                     float shimmer = 0.5 + 0.5 * sin(p.x * 0.8 + p.y * 0.6 + uTime * 1.1);

                     vec3 bogDark = mix(vec3(0.055, 0.075, 0.045), vec3(0.038, 0.036, 0.035), uScorched);
                     vec3 bogWater = mix(vec3(0.085, 0.125, 0.105), vec3(0.072, 0.082, 0.088), uScorched);
                     vec3 col = mix(bogDark, bogWater + uSkyColor * 0.11 * shimmer, waterMask);
                     col = mix(col, bogDark * 0.72, smoothstep(0.65, 0.92, reeds) * (1.0 - waterMask) * 0.55);

                     float edgeFeather = smoothstep(0.0, 3.6, vEdgeDist);
                     float alpha = uBaseAlpha * (0.55 + 0.45 * waterMask) * edgeFeather;
                     diffuseColor = vec4(col, alpha);`,
                );
        };
        const mesh = new T.Mesh(geom, mat);
        mesh.receiveShadow = true;
        mesh.renderOrder = 1;
        return mesh;
    }

    if (zone.kind === 'town') {
        // Fine subdivision (step=2.8) + ridge clearance (+0.20) guarantees 0 grass poke-through on town plateaus!
        const geom = buildZoneGeometry(zone, 2.8, 0.14, (wx, wz) => terrainHeight(wx, wz) + 0.20);
        if (!geom) return null;
        const cobbleTex = cachedPxRoadCobble ?? cobblestoneTexture();
        const mat = new T.MeshStandardMaterial({
            map: cobbleTex,
            transparent: true,
            depthWrite: false,
            side: T.DoubleSide,
            roughness: 0.86,
            polygonOffset: true,
            polygonOffsetFactor: -2,
        });
        mat.customProgramCacheKey = () => 'zone-town-hd2d-v3';
        mat.onBeforeCompile = s => {
            s.vertexShader =
                'attribute float aEdgeDist;\nvarying float vEdgeDist;\nvarying vec3 vTownWorld;\n' +
                s.vertexShader
                    .replace('#include <uv_vertex>', '#include <uv_vertex>\nvEdgeDist = aEdgeDist;')
                    .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvTownWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
            s.fragmentShader =
                `varying float vEdgeDist;
                 varying vec3 vTownWorld;
                 float tHash(vec2 p){ p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.5); return fract(p.x * p.y); }
                 float tNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(tHash(i),tHash(i+vec2(1,0)),f.x), mix(tHash(i+vec2(0,1)),tHash(i+vec2(1,1)),f.x), f.y); }\n` +
                s.fragmentShader.replace(
                    '#include <map_fragment>',
                    `vec4 cobble = texture2D(map, vMapUv * 1.38);
                     float cLum = dot(cobble.rgb, vec3(0.299, 0.587, 0.114));
                     float cRelief = clamp((dFdx(cLum) - dFdy(cLum)) * 1.8, -0.14, 0.14);
                     // Macro plaza weathering: sunlit warm worn limestone avenues + subtle mossy outer verges
                     float wear = tNoise(vTownWorld.xz * 0.055);
                     float patchWarm = tNoise(vTownWorld.xz * 0.13 + vec2(4.2, 9.1));
                     vec3 stoneCol = cobble.rgb * 1.18 * (1.0 + cRelief);
                     stoneCol *= mix(vec3(0.88, 0.90, 0.86), vec3(1.16, 1.11, 0.99), wear);
                     stoneCol = mix(stoneCol, stoneCol * vec3(1.14, 1.08, 0.96), smoothstep(0.55, 0.88, patchWarm) * 0.35);
                     float mossEdge = 1.0 - smoothstep(1.2, 7.5, vEdgeDist);
                     stoneCol = mix(stoneCol, stoneCol * vec3(0.84, 0.94, 0.72), mossEdge * 0.55);
                     float edgeFeather = smoothstep(0.0, 3.2, vEdgeDist);
                     diffuseColor *= vec4(stoneCol, cobble.a * 0.93 * edgeFeather);`,
                );
        };
        const mesh = new T.Mesh(geom, mat);
        mesh.receiveShadow = true;
        mesh.renderOrder = 1;
        return mesh;
    }

    return null;
}

function buildStoneWalls(biome: BiomeId): T.InstancedMesh | null {
    if (!layout.walls.length) return null;
    const rng = new Rng(Math.floor(layout.seed * 1000) + 1805);
    const bodyColors =
        biome === 'winter'
            ? [0x9da5ad, 0x8e969e, 0x828a92, 0xa8b0b8]
            : biome === 'scorched'
              ? [0x605a54, 0x524d48, 0x6b645c, 0x58524c]
              : biome === 'coastal'
                ? [0x9e927c, 0x91856f, 0xa99d86, 0x857a65]
                : [0x878072, 0x7a7366, 0x918a7b, 0x6f695d];
    const capColors =
        biome === 'winter'
            ? [0xcbd4dc, 0xbec8d2, 0xd4dde5]
            : biome === 'scorched'
              ? [0x585450, 0x66605a, 0x4f4c48]
              : [0x8c8d7a, 0x989786, 0x7d836f];
    const skirtColors =
        biome === 'winter'
            ? [0x616972, 0x575f68, 0x6c747e]
            : biome === 'scorched'
              ? [0x3c3733, 0x332f2c, 0x453f3a]
              : biome === 'coastal'
                ? [0x6a604f, 0x5e5546, 0x756a58]
                : [0x514d42, 0x474539, 0x5b5648];

    interface WallPiece {
        x: number;
        y: number;
        z: number;
        sx: number;
        sy: number;
        sz: number;
        ry: number;
        rz: number;
        color: number;
    }
    const pieces: WallPiece[] = [];

    for (const w of layout.walls) {
        const x1 = toX(w.x1);
        const z1 = toZ(w.y1);
        const x2 = toX(w.x2);
        const z2 = toZ(w.y2);
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.4) continue;
        const ux = dx / len;
        const uz = dz / len;
        const yaw = Math.atan2(-dz, dx);
        const thick = Math.max(0.58, (w.thickness ?? 14) * SCALE * 0.95);
        const segs = Math.max(2, Math.round(len / 1.45));
        const segLen = len / segs;

        for (let i = 0; i < segs; i++) {
            const t0 = i / segs;
            const t1 = (i + 1) / segs;
            const tm = (t0 + t1) * 0.5;
            const bx = x1 + dx * tm;
            const bz = z1 + dz * tm;
            const h0 = terrainHeight(x1 + dx * t0, z1 + dz * t0);
            const h1 = terrainHeight(x1 + dx * t1, z1 + dz * t1);
            const groundY = (h0 + h1) * 0.5;
            const slopePitch = Math.atan2(h1 - h0, segLen);
            const wallH = 0.88 + rng.next() * 0.28;

            // Dark-earth / mossy stone foundation skirting (-0.36 below ground) so walls never float on slopes
            pieces.push({
                x: bx,
                y: groundY - 0.14,
                z: bz,
                sx: segLen * 1.07,
                sy: 0.46,
                sz: thick * 1.42,
                ry: yaw,
                rz: slopePitch,
                color: skirtColors[rng.int(0, skirtColors.length - 1)],
            });

            // Main masonry block (embedded -0.25 into ground)
            pieces.push({
                x: bx,
                y: groundY + wallH * 0.5 - 0.125,
                z: bz,
                sx: segLen * 1.04,
                sy: wallH + 0.25,
                sz: thick * (0.94 + rng.next() * 0.12),
                ry: yaw,
                rz: slopePitch,
                color: bodyColors[rng.int(0, bodyColors.length - 1)],
            });

            // Mossy / weathered cap stone
            const capH = 0.16 + rng.next() * 0.06;
            pieces.push({
                x: bx,
                y: groundY + wallH + capH * 0.45 - 0.02,
                z: bz,
                sx: segLen * 0.98,
                sy: capH,
                sz: thick * 1.18,
                ry: yaw,
                rz: slopePitch,
                color: capColors[rng.int(0, capColors.length - 1)],
            });
        }

        // Tall sculpted stone gateposts with stepped foundation plinth & double-tiered capstone
        for (const end of [0, 1]) {
            const px = end === 0 ? x1 - ux * 0.16 : x2 + ux * 0.16;
            const pz = end === 0 ? z1 - uz * 0.16 : z2 + uz * 0.16;
            const gy = terrainHeight(px, pz);
            const ph = 1.66;
            // Ground-sealing dark-earth gatepost plinth
            pieces.push({
                x: px,
                y: gy - 0.08,
                z: pz,
                sx: thick * 1.78,
                sy: 0.56,
                sz: thick * 1.78,
                ry: yaw,
                rz: 0,
                color: skirtColors[0],
            });
            // Tall sculpted stone gatepost shaft
            pieces.push({
                x: px,
                y: gy + ph * 0.5 - 0.125,
                z: pz,
                sx: thick * 1.44,
                sy: ph + 0.25,
                sz: thick * 1.44,
                ry: yaw,
                rz: 0,
                color: bodyColors[0],
            });
            // Wide sculpted cornice capstone
            pieces.push({
                x: px,
                y: gy + ph + 0.08,
                z: pz,
                sx: thick * 1.72,
                sy: 0.22,
                sz: thick * 1.72,
                ry: yaw,
                rz: 0,
                color: capColors[0],
            });
            // Upper stepped stone finial block
            pieces.push({
                x: px,
                y: gy + ph + 0.27,
                z: pz,
                sx: thick * 1.16,
                sy: 0.19,
                sz: thick * 1.16,
                ry: yaw,
                rz: 0,
                color: capColors[1] ?? capColors[0],
            });
        }
    }

    if (!pieces.length) return null;
    const geom = new T.BoxGeometry(1, 1, 1);
    const mat = new T.MeshStandardMaterial({
        map: stoneWallTexture(),
        roughness: 0.92,
        metalness: 0.03,
    });
    const mesh = new T.InstancedMesh(geom, mat, pieces.length);
    const obj = new T.Object3D();
    obj.rotation.order = 'YXZ';
    const col = new T.Color();
    pieces.forEach((p, idx) => {
        obj.position.set(p.x, p.y, p.z);
        obj.rotation.set(0, p.ry, p.rz);
        obj.scale.set(p.sx, p.sy, p.sz);
        obj.updateMatrix();
        mesh.setMatrixAt(idx, obj.matrix);
        mesh.setColorAt(idx, col.setHex(p.color));
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.renderOrder = 4;
    return mesh;
}

export class Paths3d {
    readonly group = new T.Group();
    private riverUniforms: RiverUniforms;
    private bridges3d: Bridges3d;

    constructor(scene: T.Scene, timeUniform: { value: number }) {
        this.riverUniforms = {
            uTime: timeUniform,
            uSunColor: { value: new T.Color(0xffc973) },
            uSkyColor: { value: new T.Color(0x95bddc) },
            uSunDir: { value: new T.Vector3(-0.87, 0.26, 0.42) },
            uEclipse: { value: 0 },
        };
        scene.add(this.group);
        this.bridges3d = new Bridges3d(scene);
    }

    updateAtmosphere() {
        const atmo = getAtmosphereState();
        this.riverUniforms.uSunColor.value.copy(atmo.sunColor);
        this.riverUniforms.uSkyColor.value.copy(atmo.skyColor);
        this.riverUniforms.uSunDir.value.copy(atmo.sunDirection);
        this.riverUniforms.uEclipse.value = atmo.mode === 'eldritch_eclipse' ? 1.0 : 0.0;
        this.bridges3d.update(0.016);
    }

    rebuild(fortExclusions: readonly FortExclusion[]) {
        this.group.traverse(o => {
            if (o instanceof T.Mesh) {
                o.geometry.dispose();
                const m = o.material as T.MeshStandardMaterial;
                if (m.map && m.map !== cachedPxRoadDirt && m.map !== cachedPxRoadCobble) {
                    m.map.dispose();
                }
                m.dispose();
            }
        });
        this.group.clear();

        // Ensure Codex 16-bit HD-2D pixel road & cobble textures are loaded (rebuilds smoothly once loaded)
        ensurePixelRoadTextures(() => {
            if (layout.roads.length || layout.zones.some(z => z.kind === 'town')) {
                this.rebuild(fortExclusions);
            }
        });

        // 1. Animated 3D polygon zone surfaces (sea, ice_lake, marsh, scorched_bog, town)
        const isRouteB = Boolean(layout.baseMapUrl);
        for (const zone of layout.zones) {
            const zm = createZoneMesh(zone, this.riverUniforms, isRouteB);
            if (zm) this.group.add(zm);
        }

        // 2. Flowing 3D river strip
        const water = riverMesh(layout.river, this.riverUniforms);
        if (water) this.group.add(water);

        // 3. Roads & junction plazas (HD-2D 16-bit rutted pixel dirt roads!)
        const roadGeom = buildRoadGeometry(layout.roads, fortExclusions);
        if (roadGeom) {
            const hasPxDirt = Boolean(cachedPxRoadDirt);
            const roadAlpha = isRouteB ? (hasPxDirt ? 0.56 : 0.24) : 1.0;
            const roadMat = new T.MeshStandardMaterial({
                map: cachedPxRoadDirt ?? surface(false),
                transparent: true,
                depthWrite: false,
                alphaTest: 0.005,
                side: T.DoubleSide,
                roughness: 0.94,
                polygonOffset: true,
                polygonOffsetFactor: -3,
            });
            roadMat.customProgramCacheKey = () => (hasPxDirt ? 'road-strip-hd2d-v4' : 'road-strip-v3');
            roadMat.onBeforeCompile = s => {
                s.uniforms.uRoadAlpha = { value: roadAlpha };
                s.uniforms.uPxMode = { value: hasPxDirt ? 1.0 : 0.0 };
                s.vertexShader =
                    'attribute vec3 aRoadFade;\nvarying vec3 vRoadFade;\nvarying vec3 vRoadWorld;\n' +
                    s.vertexShader
                        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvRoadFade = aRoadFade;')
                        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvRoadWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
                s.fragmentShader =
                    'uniform float uRoadAlpha, uPxMode;\nvarying vec3 vRoadFade;\nvarying vec3 vRoadWorld;\n' +
                    s.fragmentShader.replace(
                        '#include <map_fragment>',
                        `vec4 roadSample = texture2D(map, vMapUv);
                         float edgeMask = 1.0;
                         if (uPxMode > 0.5) {
                             // Organic meandering 16-bit pixel verge transition with broken grassy shoulders
                             float across = abs(vMapUv.x - 0.5) * 2.0;
                             float wWave = 0.095 * sin(vRoadWorld.x * 0.42 + vRoadWorld.z * 0.37) + 0.055 * cos(vRoadWorld.x * 1.15 - vRoadWorld.z * 0.92);
                             float pxNotch = 0.065 * sin(floor(vMapUv.y * 26.0) * 1.7 + floor(vMapUv.x * 16.0) * 2.1);
                             edgeMask = 1.0 - smoothstep(0.48 + wWave + pxNotch, 0.98, across);
                         }
                         float rLum = dot(roadSample.rgb, vec3(0.299, 0.587, 0.114));
                         float rRelief = clamp((dFdx(rLum) - dFdy(rLum)) * 1.6, -0.12, 0.12);
                         float inTown = clamp(vRoadFade.z, 0.0, 1.0);
                         // Inside towns, let cobblestone pavers shine through as a subtle sunlit worn carriage track!
                         vec3 townAvenue = mix(vec3(0.56, 0.52, 0.44), vec3(0.74, 0.68, 0.56), clamp(rLum * 1.45, 0.0, 1.0));
                         vec3 countryTone = mix(vec3(0.48, 0.41, 0.28), roadSample.rgb * (1.0 + rRelief), mix(0.55, 1.0, vRoadFade.y));
                         vec3 mergedTone = mix(countryTone, townAvenue * (1.0 + rRelief * 0.6), inTown);
                         float townAlpha = mix(1.0, 0.30, inTown);
                         roadSample.a *= edgeMask * vRoadFade.x * uRoadAlpha * townAlpha;
                         diffuseColor *= vec4(mergedTone, roadSample.a);`,
                    );
            };
            const roadMesh = new T.Mesh(roadGeom, roadMat);
            roadMesh.receiveShadow = true;
            roadMesh.renderOrder = 2;
            this.group.add(roadMesh);

            const juncCanvas = document.createElement('canvas');
            juncCanvas.width = juncCanvas.height = 64;
            const jctx = juncCanvas.getContext('2d')!;
            const jrng = new Rng(777);
            const jg = jctx.createRadialGradient(32, 32, 6, 32, 32, 31);
            jg.addColorStop(0, 'rgba(166,140,94,0.98)');
            jg.addColorStop(0.58, 'rgba(154,130,86,0.72)');
            jg.addColorStop(1, 'rgba(136,115,76,0)');
            jctx.fillStyle = jg;
            jctx.fillRect(0, 0, 64, 64);
            for (let k = 0; k < 220; k++) {
                const a = jrng.next() * Math.PI * 2;
                const d = Math.sqrt(jrng.next()) * 25;
                jctx.fillStyle = k % 2 === 0 ? 'rgba(205,180,128,0.28)' : 'rgba(96,80,52,0.24)';
                jctx.fillRect(32 + Math.cos(a) * d, 32 + Math.sin(a) * d, 2, 2);
            }
            const jTex = new T.CanvasTexture(juncCanvas);
            jTex.colorSpace = T.SRGBColorSpace;
            jTex.magFilter = T.NearestFilter;
            jTex.minFilter = T.LinearMipmapLinearFilter;
            const juncMat = new T.MeshStandardMaterial({
                map: jTex,
                transparent: true,
                opacity: roadAlpha,
                depthWrite: false,
                roughness: 0.96,
                polygonOffset: true,
                polygonOffsetFactor: -4,
            });
            const plazas: { x: number; z: number; size: number }[] = [];
            for (let i = 0; i < layout.roads.length; i++) {
                const r = layout.roads[i];
                for (const isStart of [true, false]) {
                    const meta = analyzeRoadEndpoint(r, i, isStart, layout.roads);
                    if (meta.isJunction) {
                        const pt = meta.extraPoint ?? (isStart ? r.points[0] : r.points[r.points.length - 1]);
                        const x = toX(pt.x), z = toZ(pt.y), size = r.width * SCALE * 3.8;
                        if (fortExclusions.every(f => Math.hypot(x - f.x, z - f.z) > f.radius + size * Math.SQRT1_2))
                            plazas.push({ x, z, size });
                    }
                }
            }
            if (plazas.length) {
                const disc = new T.PlaneGeometry(1, 1);
                disc.rotateX(-Math.PI / 2);
                const plazaMesh = new T.InstancedMesh(disc, juncMat, plazas.length);
                const po = new T.Object3D();
                plazas.forEach((p, idx) => {
                    po.position.set(p.x, terrainHeight(p.x, p.z) + 0.072, p.z);
                    po.scale.set(p.size, 1, p.size);
                    po.updateMatrix();
                    plazaMesh.setMatrixAt(idx, po.matrix);
                });
                plazaMesh.receiveShadow = true;
                plazaMesh.renderOrder = 3;
                this.group.add(plazaMesh);
            } else {
                jTex.dispose();
                juncMat.dispose();
            }
        }

        // 4. True 3D pixel-style European stone-arch bridges & timber fords (Bridges3d)
        this.bridges3d.rebuild(layout.bridges, layout.river.width, layout.biome, riverBridgeYaw);

        // 5. Stone walls are now upgraded into true 3D pixel-style curtain wall lines via Fortifications3d in scenery3d.ts
    }
}
