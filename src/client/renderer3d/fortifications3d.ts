import * as T from 'three';
import type { BiomeId } from '../../sim/maps';
import { terrainHeight } from './terrain3d';
import {
    clearPixelMeshes, createPixel3dMaterial, frameAt, PixelBatch, updatePixel3dAtmosphere,
    type PixelSurface
} from './pixel3dSceneStyle';

export type FortKind = 'vauban_starfort' | 'castle_citadel' | 'stone_wall_line' | 'field_bunker' | 'palisade_fence';
export interface FortPlacement {
    kind: FortKind;
    /** World coordinates. Lines with an end start at (x,z); otherwise (x,z) is their midpoint. */
    x: number;
    z: number;
    end?: { x: number; z: number };
    length?: number;
    yaw?: number;
    scale?: number;
    faction?: 'imperial' | 'coalition';
    fence?: 'stakes' | 'cheval_de_frise' | 'dry_stone';
}

type XZ = [number, number];
const stone = 0xe8ddc6, cap = 0xf1e6cf, iron = 0x535455, turf = 0x828064, bronze = 0x99855c;
function inFrame(batch: PixelBatch, x: number, y: number, z: number, yaw: number, draw: () => void) {
    const old = batch.frame;
    batch.frame = old.clone().multiply(frameAt(x, y, z, yaw));
    draw();
    batch.frame = old;
}

/** Closed battered prism. Top and foot have distinct footprints and copings. */
function batter(batch: PixelBatch, footprint: XZ[], low: number, high: number, footScale: number,
    face: PixelSurface, tint: number, topTint = tint) {
    const ring = footprint.slice();
    if (T.ShapeUtils.isClockWise(ring.map(p => new T.Vector2(...p)))) ring.reverse();
    const cx = ring.reduce((n, p) => n + p[0], 0) / ring.length, cz = ring.reduce((n, p) => n + p[1], 0) / ring.length;
    const bottom = ring.map(([x, z]) => [cx + (x - cx) * footScale, low, cz + (z - cz) * footScale]);
    const top = ring.map(([x, z]) => [x, high, z]);
    const sides: number[] = [], lid: number[] = [];
    for (let i = 0; i < ring.length; i++) {
        const j = (i + 1) % ring.length;
        sides.push(...bottom[i], ...top[i], ...top[j], ...bottom[i], ...top[j], ...bottom[j]);
    }
    for (const [i, j, k] of T.ShapeUtils.triangulateShape(ring.map(p => new T.Vector2(...p)), [])) {
        sides.push(...bottom[i], ...bottom[j], ...bottom[k]);
        lid.push(...top[k], ...top[j], ...top[i]);
    }
    const surface = (vertices: number[], material: PixelSurface, color: number) => {
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
        g.computeVertexNormals();
        batch.add(g, material, color);
    };
    surface(sides, face, tint);
    surface(lid, face, topTint);
}

function portal(batch: PixelBatch, width: number, height: number, depth: number, radius: number, spring: number) {
    const arch = (i: number, r: number): XZ => {
        const a = i * Math.PI / 11;
        return [r * Math.cos(a), spring + r * Math.sin(a)];
    };
    const outline: XZ[] = [[-width / 2, 0], [-width / 2, height], [width / 2, height], [width / 2, 0], [radius, 0]];
    for (let i = 0; i <= 11; i++) outline.push(arch(i, radius));
    outline.push([-radius, 0]);
    batch.profile(outline, -depth / 2, depth, 'stoneAshlar', stone);
    for (const s of [-1, 1]) {
        for (let i = 0; i < 11; i++) {
            const outer = radius + (i === 5 ? .35 : .24);
            batch.profile([arch(i, radius - .025), arch(i + 1, radius - .025), arch(i + 1, outer), arch(i, outer)],
                s < 0 ? -depth / 2 - .15 : depth / 2 - .01, .16, 'stoneAshlar', i % 3 === 0 ? cap : 0xd2c4ab);
        }
        for (const x of [-radius - .12, radius + .12]) {
            batch.box([x, spring / 2, s * (depth / 2 + .02)], [.25, spring, .19], 'stoneAshlar', cap);
        }
    }
}

function merlons(batch: PixelBatch, length: number, y: number, z: number, depth = .59) {
    const count = Math.max(1, Math.round(length / 1.02));
    for (let i = 0; i < count; i++) {
        const x = ((i + .5) / count - .5) * length;
        batch.box([x, y + .36, z], [length / count * .60, .72, depth], 'stoneAshlar', stone);
        batch.box([x, y + .75, z], [length / count * .66, .10, depth + .07], 'stoneAshlar', cap);
    }
}

function turret(batch: PixelBatch, x: number, z: number, r: number, h: number, roof: boolean) {
    batch.beam([x, -2.1, z], [x, h, z], r * 1.15, r, 'stoneAshlar', stone, 12);
    batch.beam([x, h - .47, z], [x, h + .06, z], r * 1.04, r * 1.19, 'stoneAshlar', cap, 12);
    for (let j = 0; j < 8; j++) {
        const a = j * Math.PI / 4, s = Math.sin(a), c = Math.cos(a);
        // Recessed arrow-loop colour is carried on a narrow projecting dressed jamb.
        batch.box([x + r * 1.045 * s, h * .63, z + r * 1.045 * c], [.18, h * .19, .085], 'plain', 0x45464a, a);
        batch.box([x + r * 1.05 * s, h + .34, z + r * 1.05 * c], [r * .61, .56, .36], 'stoneAshlar', stone, a);
    }
    if (roof) {
        batch.beam([x, h + .06, z], [x, h + r * 1.92, z], r * 1.14, .06, 'slateRoof', 0xd8d6d1, 12);
        batch.beam([x, h + r * 1.85, z], [x, h + r * 2.2, z], .09, .02, 'plain', bronze);
    }
}

function keep(batch: PixelBatch, w: number, d: number, h: number) {
    batch.box([0, (h - 1.8) / 2, 0], [w, h + 1.8, d], 'stoneAshlar', stone);
    batch.box([0, .34, 0], [w + .42, .68, d + .42], 'stoneAshlar', 0xc4b8a4);
    batch.box([0, h - .02, 0], [w + .38, .37, d + .38], 'stoneAshlar', cap);
    for (let side = 0; side < 4; side++) inFrame(batch, 0, 0, 0, side * Math.PI / 2, () => {
        const length = side % 2 ? d : w, front = (side % 2 ? w : d) / 2;
        merlons(batch, length, h + .16, front);
        for (const x of [-length * .29, 0, length * .29]) {
            const y = h * .65, z = front + .05;
            batch.box([x, y, z], [.64, 1.32, .13], 'stoneAshlar', cap);
            batch.add(new T.BoxGeometry(.45, 1.04, .085).translate(x, y, z + .091), 'plain', 0x484c51, true);
            batch.box([x, y, z + .14], [.065, 1.07, .058], 'agedWood', iron);
            batch.box([x, y + .08, z + .14], [.46, .065, .058], 'agedWood', iron);
            batch.box([x, y - .68, z + .04], [.74, .13, .27], 'stoneAshlar', cap);
        }
    });
    // A hipped slate cap inside the crenellated roof walk.
    batch.add(new T.ConeGeometry(1, 2, 4).rotateY(Math.PI / 4)
        .scale(w * .55, 1, d * .55).translate(0, h + 1, 0), 'slateRoof');
}

function magazine(batch: PixelBatch) {
    const outer = 1.47, inner = 1.04, spring = .78;
    const shell: XZ[] = [[outer, 0], [outer, spring]];
    for (let i = 1; i <= 16; i++) shell.push([outer * Math.cos(i * Math.PI / 16), spring + outer * Math.sin(i * Math.PI / 16)]);
    shell.push([-outer, 0], [-inner, 0]);
    for (let i = 16; i >= 0; i--) shell.push([inner * Math.cos(i * Math.PI / 16), spring + inner * Math.sin(i * Math.PI / 16)]);
    shell.push([inner, 0]);
    batch.profile(shell, -1.9, 3.8, 'brickBastion');
    batch.box([0, .81, -1.72], [2.05, 1.62, .19], 'agedWood', 0xb7aca0);
    for (const x of [-1, 1]) {
        batch.box([x * 1.48, .33, 0], [.35, .73, 4.05], 'stoneAshlar', stone);
    }
}

function rampart(batch: PixelBatch, x0: number, x1: number) {
    const x = (x0 + x1) / 2;
    batter(batch, [[x0, 5.55], [x1, 5.55], [x1, 7.16], [x0, 7.16]], -2.6, 2.72, 1.20, 'brickBastion', stone);
    batter(batch, [[x0, 7.28], [x1, 7.28], [x1, 7.83], [x0, 7.83]], -2.8, .68, 1.43, 'plain', turf);
    batch.box([x, 2.89, 7.00], [x1 - x0, .36, .50], 'stoneAshlar', cap);
    batch.box([x, 3.21, 6.96], [x1 - x0, .35, .61], 'brickBastion', stone);
}

function decorativeGun(batch: PixelBatch) {
    batch.box([0, .16, 0], [.89, .32, 1.24], 'agedWood', 0xb7a18a);
    for (const x of [-.51, .51]) {
        batch.beam([x - .09, .43, -.12], [x + .09, .43, -.12], .35, .35, 'agedWood', 0xaa9378);
    }
    batch.beam([0, .79, -.58], [0, 1.02, 1.20], .26, .18, 'plain', bronze, 12);
    batch.beam([0, 1.01, 1.09], [0, 1.035, 1.26], .22, .225, 'plain', bronze, 12);
    batch.beam([0, 1.033, 1.255], [0, 1.036, 1.269], .139, .139, 'plain', 0x3a3937, 12);
}

function starfort(batch: PixelBatch) {
    const tip: XZ[] = [[4.85, 5.3], [4.98, 9.12], [12.12, 12.12], [9.12, 4.98], [5.3, 4.85]];
    for (let i = 0; i < 4; i++) inFrame(batch, 0, 0, 0, i * Math.PI / 2, () => {
        if (i === 0) { rampart(batch, -5.6, -1.98); rampart(batch, 1.98, 5.6); }
        else rampart(batch, -5.6, 5.6);
        batter(batch, tip, -3.3, .72, 1.47, 'plain', turf);
        batter(batch, tip, .45, 3.04, 1.19, 'brickBastion', stone, 0xc0b795);
        // Interrupted raised faces leave a recessed embrasure along either exposed face.
        for (const [a, b] of [[tip[1], tip[2]], [tip[2], tip[3]]] as const) {
            const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
            inFrame(batch, (a[0] + b[0]) / 2, 3.04, (a[1] + b[1]) / 2, -Math.atan2(dz, dx), () => {
                batch.box([0, .12, 0], [len, .24, .55], 'stoneAshlar', cap);
                for (const sign of [-1, 1]) {
                    const part = len / 2 - .41;
                    batch.profile([[sign * .41, .23], [sign * (part + .41), .23], [sign * (part + .41), 1.00], [sign * .71, 1.00]],
                        -.31, .62, 'brickBastion', stone);
                }
            });
        }
        inFrame(batch, 7.3, 3.04, 8.7, -.34, () => decorativeGun(batch));
    });
    inFrame(batch, 0, -.10, 6.49, 0, () => {
        portal(batch, 4.12, 3.46, 2.22, 1.27, 1.15);
        merlons(batch, 4.25, 3.46, .91);
        for (const x of [-2.12, 2.12]) turret(batch, x, 0, .57, 3.73, false);
    });
    // Stone threshold descends through the break in the glacis towards the field.
    const approach = new T.BoxGeometry(2.65, .30, 4.8).rotateX(.13).translate(0, .04, 8.89);
    batch.add(approach, 'stoneAshlar', stone);
    inFrame(batch, -.64, 0, -.82, 0, () => keep(batch, 4.4, 4.08, 6.5));
    inFrame(batch, 3.66, -.12, -2.65, Math.PI * .5, () => magazine(batch));
}

function castle(batch: PixelBatch) {
    keep(batch, 5.6, 4.75, 6.5);
    for (const x of [-3, 3]) for (const z of [-2.53, 2.53]) turret(batch, x, z, 1.09, 7.07, true);
    inFrame(batch, 0, 0, 4.15, 0, () => portal(batch, 4.3, 3.58, 2.9, 1.20, 1.18));
    for (const x of [-2.22, 2.22]) turret(batch, x, 4.43, .80, 4.18, false);
}

function wallLine(batch: PixelBatch, length: number, bed: (x: number) => number) {
    const gate = Math.min(4.2, length * .51), extent = length / 2;
    const y = bed(0);
    inFrame(batch, 0, y - .12, 0, 0, () => {
        portal(batch, gate, 3.85, 1.73, gate * .26, 1.28);
        merlons(batch, gate, 3.85, .46);
    });
    for (const side of [-1, 1]) {
        const count = Math.max(1, Math.ceil((length - gate) / 6)), step = (extent - gate / 2) / count;
        for (let i = 0; i < count; i++) {
            const x = side * (gate / 2 + step * (i + .5));
            const top = bed(x) + 3.18, bottom = Math.min(bed(x - step / 2), bed(x + step / 2), bed(x)) - 1.5;
            batch.box([x, (top + bottom) / 2, 0], [step + .018, top - bottom, 1.24], 'stoneAshlar', stone);
            batch.box([x, top + .08, 0], [step + .024, .19, 1.44], 'stoneAshlar', cap);
            inFrame(batch, x, top + .18, 0, 0, () => merlons(batch, step, 0, .31));
        }
        inFrame(batch, side * extent, bed(side * extent), 0, 0, () => turret(batch, 0, 0, .92, 4.26, true));
    }
}

function gabion(batch: PixelBatch, x: number, z: number) {
    batch.beam([x, -.30, z], [x, 1.08, z], .49, .54, 'sandbagWicker', 0xc4ae8a, 12);
    for (let i = 0; i < 10; i++) {
        const a = i * Math.PI / 5, dx = Math.cos(a), dz = Math.sin(a);
        batch.beam([x + .48 * dx, -.05, z + .48 * dz], [x + .53 * dx, 1.17, z + .53 * dz], .036, .026, 'agedWood', 0xb5a081, 5);
    }
    for (let j = 0; j < 5; j++) {
        const g = new T.TorusGeometry(.504 + j * .007, .034, 4, 40).rotateX(Math.PI / 2);
        const pos = g.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
            const px = pos.getX(i), pz = pos.getZ(i), a = Math.atan2(pz, px);
            const weave = 1 + .069 * Math.cos(a * 5 + j * Math.PI);
            pos.setXYZ(i, px * weave, pos.getY(i) + .025 * Math.sin(a * 5), pz * weave);
        }
        g.computeVertexNormals();
        g.translate(x, .13 + j * .197, z);
        batch.add(g, 'agedWood', j % 2 ? 0xac9374 : 0xcdaf86);
    }
}

function bunker(batch: PixelBatch) {
    for (let i = 0; i < 17; i++) {
        const a = .34 + i * (Math.PI * 1.53) / 16, dx = Math.sin(a), dz = Math.cos(a);
        // Buried earth revetment, then overlapping running-bond courses of filled canvas.
        batch.add(new T.SphereGeometry(1, 9, 6).scale(1.03, .96, .86)
            .rotateY(a).translate(dx * 3.62, .04, dz * 3.62), 'plain', turf);
        for (let row = 0; row < 3; row++) {
            const angle = a + (row % 2) * .09, radius = 3.38 - .13 * row;
            batch.add(new T.SphereGeometry(1, 8, 5).scale(.69, .25, .40).rotateY(angle)
                .translate(Math.sin(angle) * radius, .44 + row * .34, Math.cos(angle) * radius),
                'sandbagWicker', i % 4 === 0 ? 0xc5b497 : 0xe5d5b6);
        }
    }
    for (const x of [-1.12, 1.12]) gabion(batch, x, 2.99);
    for (let i = 0; i < 7; i++) batch.box([0, .15, -1.30 + i * .43], [2.28, .29, .39], 'agedWood', 0xd6c2a4);
    inFrame(batch, 0, .30, .32, 0, () => decorativeGun(batch));
    inFrame(batch, 2.39, -.30, -2.82, -.32, () => magazine(batch));
    for (let i = 0; i < 3; i++) {
        const x = -1.72 + (i % 2) * .89, y = .46 + Math.floor(i / 2) * .82, z = -2.66;
        batch.box([x, y, z], [.85, .80, .94], 'agedWood');
        for (const s of [-1, 1]) batch.box([x + s * .30, y, z], [.082, .83, .97], 'plain', iron);
    }
}

function fence(batch: PixelBatch, length: number, style: FortPlacement['fence'], bed: (x: number) => number) {
    const count = Math.max(1, Math.ceil(length / (style === 'dry_stone' ? .91 : style === 'cheval_de_frise' ? 1.13 : .49)));
    const step = length / count;
    for (let i = 0; i < count; i++) {
        const x = (i + .5) * step - length / 2, y = bed(x), jitter = Math.sin(i * 13.2) * .12;
        if (style === 'dry_stone') {
            for (let j = 0; j < 3; j++) {
                const ox = j % 2 ? step * .14 : 0;
                batch.box([x + ox, y + (j - 1) * .36 + .26, jitter * .34], [step * .99, .40, .64 - j * .07],
                    'stoneAshlar', j === 2 ? cap : stone, jitter * .18);
            }
        } else if (style === 'cheval_de_frise') {
            batch.beam([x - step * .52, y + .70, 0], [x + step * .52, y + .70, 0], .24, .24, 'agedWood');
            for (const s of [-1, 1]) {
                batch.beam([x - .22, y - .25, s * .84], [x + .21, y + 1.63, -s * .83], .105, .095, 'agedWood');
                batch.beam([x + .21, y + 1.63, -s * .83], [x + .28, y + 1.95, -s * 1.12], .096, .006, 'agedWood', cap);
            }
        } else {
            batch.beam([x, y - .48, jitter], [x, y + 1.62 + jitter, jitter], step * .49, step * .43, 'agedWood');
            batch.beam([x, y + 1.62 + jitter, jitter], [x + .035, y + 2.11 + jitter, jitter], step * .43, .008, 'agedWood', cap);
            for (const h of [.56, 1.21]) batch.box([x, y + h, -.24], [step + .025, .14, .13], 'agedWood', 0xbba68a);
        }
    }
}

interface Flag {
    mesh: T.Mesh<T.BoxGeometry, T.MeshStandardMaterial>;
    rest: T.BufferAttribute;
    phase: number;
}

function battleFlag(batch: PixelBatch, group: T.Group, x: number, y: number, z: number, coalition: boolean): Flag {
    batch.beam([x, y - .55, z], [x, y + 3.78, z], .084, .060, 'agedWood');
    batch.beam([x, y + 3.78, z], [x, y + 4.1, z], .14, .014, 'plain', bronze, 6);
    const w = 2.62, h = 1.51;
    const geom = new T.BoxGeometry(w, h, .036, 36, 24, 1).translate(w / 2, -h / 2, 0);
    const pos = geom.getAttribute('position') as T.BufferAttribute;
    const colors = new Float32Array(pos.count * 3), dye = new T.Color();
    for (let i = 0; i < pos.count; i++) {
        const u = pos.getX(i) / w, v = -pos.getY(i) / h, a = u - .5, b = v - .5;
        const diag = Math.min(Math.abs(u - v), Math.abs(u + v - 1));
        let rgb = coalition ? 0x303b4a : (u < 1 / 3 ? 0x34465a : u < 2 / 3 ? 0xcfc9bc : 0x7a353a);
        if (coalition) {
            if (diag < .074 || Math.abs(a) < .111 || Math.abs(b) < .134) rgb = 0xcfc5b3;
            if (diag < .030 || Math.abs(a) < .065 || Math.abs(b) < .077) rgb = 0x77373c;
        }
        const wing = Math.abs(a);
        if ((wing < .13 && Math.abs(b + .06 + .5 * wing) < .037) ||
            (wing < .035 && Math.abs(b) < .13) || (wing < .074 && Math.abs(b - .1) < .029) ||
            u > .975 || v > .967) rgb = 0xb99a61;
        dye.setHex(rgb).toArray(colors, i * 3);
    }
    geom.setAttribute('color', new T.BufferAttribute(colors, 3));
    const mat = createPixel3dMaterial({ surface: 'plain', baseAo: false });
    mat.vertexColors = true;
    const mesh = new T.Mesh(geom, mat);
    mesh.applyMatrix4(batch.frame.clone().multiply(frameAt(x, y + 3.58, z)));
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    // Extend the undeformed bound to encompass the free edge in wind.
    geom.computeBoundingSphere();
    geom.boundingSphere!.radius += .68;
    pos.setUsage(T.DynamicDrawUsage);
    return { mesh, rest: pos.clone(), phase: (x + batch.frame.elements[12]) * .37 };
}

export class Fortifications3d {
    readonly group = new T.Group();
    private flags: Flag[] = [];
    private time = 0;
    private biome: BiomeId = 'meadow';

    constructor(scene: T.Scene) {
        this.group.name = 'Fortifications3d';
        scene.add(this.group);
    }

    rebuild(placements: FortPlacement[], biome: BiomeId): void {
        this.clear();
        this.biome = biome;
        const batch = new PixelBatch();
        for (const p of placements) {
            const scale = p.scale ?? 1;
            if (!(scale > 0)) continue;
            const line = p.kind === 'stone_wall_line' || p.kind === 'palisade_fence';
            const end = line ? p.end : undefined;
            const dx = end ? end.x - p.x : 0, dz = end ? end.z - p.z : 0;
            const length = end ? Math.hypot(dx, dz) / scale : p.length ?? (p.kind === 'stone_wall_line' ? 13 : 8);
            if (line && !(length > .01)) continue;
            const x = p.x + dx / 2, z = p.z + dz / 2, ground = terrainHeight(x, z);
            const yaw = end ? -Math.atan2(dz, dx) : p.yaw ?? 0;
            batch.place(x, ground, z, yaw, scale);
            const bed = (u: number) => (terrainHeight(x + u * scale * Math.cos(yaw), z - u * scale * Math.sin(yaw)) - ground) / scale;
            switch (p.kind) {
                case 'vauban_starfort':
                    starfort(batch);
                    this.flags.push(battleFlag(batch, this.group, -.64, 8.03, -.82, p.faction === 'coalition'));
                    break;
                case 'castle_citadel':
                    castle(batch);
                    this.flags.push(battleFlag(batch, this.group, 0, 8.06, 0, p.faction === 'coalition'));
                    break;
                case 'stone_wall_line': wallLine(batch, length, bed); break;
                case 'field_bunker': bunker(batch); break;
                case 'palisade_fence': fence(batch, length, p.fence, bed); break;
            }
        }
        batch.finish(this.group);
        this.update(0);
    }

    update(dt: number): void {
        updatePixel3dAtmosphere(this.biome);
        this.time += Math.max(0, dt);
        for (const { mesh, rest, phase } of this.flags) {
            const geom = mesh.geometry, pos = geom.getAttribute('position');
            const t = this.time * 3.2 + phase;
            for (let i = 0; i < pos.count; i++) {
                const x = rest.getX(i), y = rest.getY(i), u = x / 2.62;
                const wave = Math.sin(x * 2.9 - t + y * .68);
                pos.setXYZ(i, x - u * .1 * (1 - wave), y - u * (.14 + .08 * Math.cos(x * 3.9 - t)),
                    rest.getZ(i) + u * (.33 * wave + .095 * Math.sin(x * 5.8 - t * 1.6)));
            }
            pos.needsUpdate = true;
            geom.computeVertexNormals();
        }
    }

    clear(): void {
        clearPixelMeshes(this.group);
        this.flags.length = 0;
        this.time = 0;
    }
}
