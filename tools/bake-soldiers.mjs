// 用 Three.js 的低模几何进行离线正交光栅化。每个像素只采样中心一次。
// 支持多页装箱（每页 <= 4096x4096）与确定性 SHA-1 图块去重，为后续继续扩展动作与兵种预留无限空间。
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import * as T from 'three';
import { roles, motions, labels, palette, model } from './soldier-model.mjs';

const folder = new URL('../public/art/soldiers/', import.meta.url);
mkdirSync(folder, { recursive: true });

const directions = [-0.37, Math.PI + 0.37, -1.04, 1.1];
const elevation = (39 * Math.PI) / 180;
const cs = Math.cos(elevation);
const sn = Math.sin(elevation);
const colors = [0, ...palette(0), ...palette(1)];

const PAGE_W = 4096;
const PAGE_MAX_H = 4096;

const pages = [];
function newPage() {
    const page = {
        index: pages.length,
        raw: new Uint8Array(PAGE_W * PAGE_MAX_H),
        atlasX: 1,
        atlasY: 1,
        lineHeight: 0,
    };
    pages.push(page);
    return page;
}
let curPage = newPage();

const table = [];
const groups = [];
const known = new Map();
const counts = Object.values(motions);
const names = Object.keys(motions);
const angles = directions.map(a => new T.Matrix4().makeRotationY(a));
const transform = new T.Matrix4();
const basis = new T.Matrix4();
const v = new T.Vector3();

function project(parts, root, faction, dir, width, height, fallShift, scale) {
    const pixels = new Uint8Array(width * height);
    const depth = new Float32Array(width * height).fill(-Infinity);
    // 物体原点与脚跟对齐。投影画布留足刺刀/枪口焰/倒地余量，但 scale 与旧版 100% 一致，紧裁剪输出不改画风！
    const anchorX = Math.floor(width / 2) + Math.round(Math.cos(directions[dir]) * fallShift);
    const anchorY = height - 13;
    basis.multiplyMatrices(angles[dir], root);

    for (const { geometry, o, paint } of parts) {
        o.updateMatrix();
        transform.multiplyMatrices(basis, o.matrix);
        const positions = geometry.attributes.position;
        const indices = geometry.index?.array;
        const verts = new Float32Array(positions.count * 3);
        for (let i = 0; i < positions.count; i++) {
            v.fromBufferAttribute(positions, i).applyMatrix4(transform);
            verts[i * 3] = anchorX + v.x * scale;
            verts[i * 3 + 1] = anchorY - (cs * v.y - sn * v.z) * scale;
            verts[i * 3 + 2] = (sn * v.y + cs * v.z) * scale;
        }
        for (let i = 0; i < (indices?.length ?? positions.count); i += 3) {
            const a = (indices ? indices[i] : i) * 3;
            const b = (indices ? indices[i + 1] : i + 1) * 3;
            const c = (indices ? indices[i + 2] : i + 2) * 3;
            const x = verts[a];
            const y = verts[a + 1];
            const z = verts[a + 2];
            const bx = verts[b] - x;
            const by = verts[b + 1] - y;
            const bz = verts[b + 2] - z;
            const cx = verts[c] - x;
            const cy = verts[c + 1] - y;
            const cz = verts[c + 2] - z;
            const area = bx * cy - by * cx;
            if (area >= -0.00001) continue;
            const nx = by * cz - bz * cy;
            const ny = bz * cx - bx * cz;
            const nz = area;
            const light = (nx * 0.38 + ny * 0.81 - nz * 0.44) / Math.hypot(nx, ny, nz);
            const color = 1 + faction * 32 + paint[light > 0.39 ? 2 : light > -0.12 ? 1 : 0];
            const x0 = Math.max(1, Math.ceil(Math.min(x, verts[b], verts[c]) - 0.5));
            const x1 = Math.min(width - 2, Math.floor(Math.max(x, verts[b], verts[c]) - 0.5));
            const y0 = Math.max(1, Math.ceil(Math.min(y, verts[b + 1], verts[c + 1]) - 0.5));
            const y1 = Math.min(height - 2, Math.floor(Math.max(y, verts[b + 1], verts[c + 1]) - 0.5));
            for (let py = y0; py <= y1; py++) {
                for (let px = x0; px <= x1; px++) {
                    const dx = px + 0.5 - x;
                    const dy = py + 0.5 - y;
                    const u = (dx * cy - dy * cx) / area;
                    const t = (bx * dy - by * dx) / area;
                    if (u < 0 || t < 0 || u + t > 1) continue;
                    const d = z + u * bz + t * cz;
                    const idx = py * width + px;
                    if (d > depth[idx]) {
                        depth[idx] = d;
                        pixels[idx] = color;
                    }
                }
            }
        }
    }

    const outlined = pixels.slice();
    let left = width;
    let right = -1;
    let top = height;
    let bottom = -1;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = y * width + x;
            if (!pixels[i] && (pixels[i - 1] || pixels[i + 1] || pixels[i - width] || pixels[i + width])) {
                outlined[i] = 1 + 32 * faction;
            }
            if (outlined[i]) {
                left = Math.min(left, x);
                right = Math.max(right, x);
                top = Math.min(top, y);
                bottom = Math.max(bottom, y);
            }
        }
    }
    if (right < left) throw Error('模型投影为空');
    const w = right - left + 1;
    const h = bottom - top + 1;
    const packed = Buffer.alloc(w * h);
    for (let y = 0; y < h; y++) {
        packed.set(outlined.subarray((top + y) * width + left, (top + y) * width + left + w), y * w);
    }
    return { w, h, x: anchorX - left, y: anchorY - top, pixels: packed };
}

function pack(tile) {
    const { w, h, x, y, pixels } = tile;
    const sig = [w, h, x, y, createHash('sha1').update(pixels).digest('hex')].join('/');
    let i = known.get(sig);
    if (i === undefined) {
        if (curPage.atlasX + w + 1 > PAGE_W) {
            curPage.atlasX = 1;
            curPage.atlasY += curPage.lineHeight + 2;
            curPage.lineHeight = 0;
        }
        if (curPage.atlasY + h + 1 > PAGE_MAX_H) {
            curPage = newPage();
        }
        for (let row = 0; row < h; row++) {
            curPage.raw.set(pixels.subarray(row * w, row * w + w), (curPage.atlasY + row) * PAGE_W + curPage.atlasX);
        }
        i = table.length;
        table.push([curPage.atlasX, curPage.atlasY, w, h, x, y, curPage.index]);
        known.set(sig, i);
        curPage.atlasX += w + 2;
        curPage.lineHeight = Math.max(curPage.lineHeight, h);
    }
    return i;
}

// 骑兵/炮兵当前先复用步兵已实现的动作映射（Step 2 独立精雕骑兵与炮兵专属动作），借助去重零显存浪费
function canonicalActionFor(kind, a) {
    if (kind === 'cuirassier') {
        if (a === 'present' || a === 'lower' || a === 'fire' || a === 'kneel' || a === 'kneelAim' || a === 'kneelFire' || a === 'kneelLoad' || a === 'parry' || a === 'recoil') return 'stand';
        if (a === 'dieForward' || a === 'dieKneel') return 'die';
    }
    if (kind === 'field_cannon') {
        if (a === 'present' || a === 'lower' || a === 'kneel' || a === 'kneelAim' || a === 'kneelFire' || a === 'kneelLoad' || a === 'charge' || a === 'thrust' || a === 'parry' || a === 'command') return 'stand';
        if (a === 'flee' || a === 'run' || a === 'retreat') return 'march';
        if (a === 'dieForward' || a === 'dieKneel' || a === 'knocked' || a === 'down' || a === 'getup') return 'die';
    }
    return a;
}

for (const f of [0, 1]) {
    for (const [kind, list] of Object.entries(roles)) {
        for (const role of list) {
            const frames = [];
            const mounted = kind === 'cuirassier' || kind === 'field_cannon';
            const canvasW = mounted ? 72 : 52;
            const canvasH = mounted ? 64 : 56;
            const scale = mounted ? 1.08 : 0.94;
            for (const [a, count] of Object.entries(motions)) {
                const eff = canonicalActionFor(kind, a);
                const effCount = motions[eff] ?? count;
                for (let fr = 0; fr < count; fr++) {
                    const effFr = fr % effCount;
                    const m = model(f, kind, role, eff, effFr);
                    let fallShift = 0;
                    if (eff === 'die') fallShift = (effFr / Math.max(1, effCount - 1)) * (mounted ? 8 : 11);
                    else if (eff === 'dieForward') fallShift = -(effFr / Math.max(1, effCount - 1)) * (mounted ? 7 : 10);
                    else if (eff === 'down') fallShift = 10;
                    for (let dir = 0; dir < 4; dir++) {
                        frames.push(pack(project(m.parts, m.root, f, dir, canvasW, canvasH, fallShift, scale)));
                    }
                }
            }
            groups.push({ f, kind, role, label: labels[kind][f][role], frames });
        }
    }
}

function pngChunk(type, bytes) {
    const name = Buffer.from(type);
    const data = Buffer.concat([name, bytes]);
    let crc = 0xffffffff;
    for (const b of data) {
        crc ^= b;
        for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    const prefix = Buffer.alloc(4);
    const suffix = Buffer.alloc(4);
    prefix.writeUInt32BE(bytes.length);
    suffix.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([prefix, data, suffix]);
}

function encodeIndexedPng(rawBuf, width, height) {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 3;
    const bytes = Buffer.alloc((width + 1) * height);
    for (let y = 0; y < height; y++) {
        bytes.set(rawBuf.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
    }
    const plte = Buffer.from(colors.flatMap(n => [n >> 16, (n >> 8) & 255, n & 255]));
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        pngChunk('IHDR', ihdr),
        pngChunk('PLTE', plte),
        pngChunk('tRNS', Buffer.from([0])),
        pngChunk('IDAT', deflateSync(bytes, { level: 9 })),
        pngChunk('IEND', Buffer.alloc(0)),
    ]);
}

// 清理旧的额外分页文件，避免遗留脏文件
for (const entry of readdirSync(folder)) {
    if (/^regiments_p\d+\.png$/.test(entry)) {
        rmSync(new URL(entry, folder), { force: true });
    }
}

let totalPngBytes = 0;
let totalVramBytes = 0;
const pageSpecs = [];
for (const p of pages) {
    const h = p.atlasY + p.lineHeight + 1;
    const filename = p.index === 0 ? 'regiments.png' : `regiments_p${p.index}.png`;
    const png = encodeIndexedPng(p.raw, PAGE_W, h);
    writeFileSync(new URL(filename, folder), png);
    totalPngBytes += png.length;
    totalVramBytes += PAGE_W * h * 4;
    pageSpecs.push({ file: filename, width: PAGE_W, height: h });
}

// 向下兼容格式：单页时保留 version=1 的全部字段并附加 pages 数组；多页时 tiles 带第 7 项 pageIndex
const singlePage = pages.length === 1;
const compactTiles = singlePage ? table.map(t => t.slice(0, 6)) : table;
const manifest = {
    version: singlePage ? 1 : 2,
    width: pageSpecs[0].width,
    height: pageSpecs[0].height,
    pages: pageSpecs,
    motions: names,
    counts,
    groups,
    tiles: compactTiles,
};
writeFileSync(new URL('regiments.json', folder), JSON.stringify(manifest));

console.log(
    `${groups.length} 套外观 · ${names.length} 个动作 · ${groups.reduce((s, g) => s + g.frames.length, 0)} 帧 · ` +
        `${table.length} 个独立图块 · ${pages.length} 页 (${pageSpecs.map(p => `${p.file}:${p.width}x${p.height}`).join(', ')}) · ` +
        `PNG ${(totalPngBytes / 1024).toFixed(1)} KB · RGBA ${(totalVramBytes / 1048576).toFixed(2)} MB`,
);
