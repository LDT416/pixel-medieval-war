import * as T from 'three';
import type { BiomeId } from '../../sim/maps';
import { BattlefieldLight, getAtmosphereState } from './lightingPresets';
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

export interface RampartSlot {
    x: number;
    y: number;
    z: number;
    yaw: number;
    role: 'gunner' | 'infantry';
    faction: 'imperial' | 'coalition';
}

type XZ = [number, number];
const stone = 0xe8ddc6, cap = 0xf1e6cf, iron = 0x535455, turf = 0x828064, bronze = 0x99855c;
const cannonBronze = 0xc9a86a;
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

// Each face runs from left to right as seen from the field. Its outer lip is
// z=0, its inward direction is -Z, and its origin is on the finished paving.
const parapetDepth = .6;
const parapetHeight = 1.35;
const muzzle = new T.Vector3(0, 1.22, 1.08);
type DefendFace = (length: number, gun: boolean, braziers?: readonly XZ[]) => void;
type GateBrazier = (x: number, z: number) => void;
type BastionFlag = (x: number, y: number, z: number) => void;

function parapet(batch: PixelBatch, length: number, gunX?: number) {
    const left = -length / 2, right = length / 2;
    batch.box([0, .13, -parapetDepth / 2], [length, .26, parapetDepth], 'stoneAshlar', cap);
    const crenels = (a: number, b: number) => {
        if (b <= a) return;
        batch.box([(a + b) / 2, .43, -.30], [b - a, .34, .60], 'stoneAshlar', stone);
        const n = Math.max(1, Math.round((b - a) / 1.6)), step = (b - a) / n;
        for (let i = 0; i < n; i++) {
            const x = a + (i + .5) * step;
            batch.box([x, .92, -.30], [step * .65, .64, .60], 'stoneAshlar', stone);
            batch.box([x, 1.295, -.30], [step * .69, .11, .66], 'stoneAshlar', cap);
        }
    };
    if (gunX === undefined) { crenels(left, right); return; }
    // Low sill and two splayed cheeks leave an actual opening through the masonry.
    crenels(left, gunX - 1.15);
    crenels(gunX + 1.15, right);
    for (const s of [-1, 1]) {
        batch.profile([[gunX + s * .61, .26], [gunX + s * 1.15, .26],
            [gunX + s * 1.15, parapetHeight], [gunX + s * .86, parapetHeight]],
            -parapetDepth, parapetDepth, 'stoneAshlar', cap);
    }
}

function carriageGeometry(): T.Mesh {
    const b = new PixelBatch();
    // Four small iron trucks carry stepped oak cheeks; the rails stay on the deck.
    for (const s of [-1, 1]) {
        b.box([s * .42, .59, -1.22], [.23, .46, 1.92], 'agedWood', 0xc19b70);
        b.box([s * .42, .85, -.93], [.25, .22, 1.25], 'agedWood', 0xcfad80);
        for (const z of [-1.89, -.53]) {
            b.beam([s * .48, .36, z], [s * .72, .36, z], .23, .23, 'plain', iron, 10);
            b.beam([s * .71, .36, z], [s * .76, .36, z], .09, .08, 'plain', bronze, 8);
        }
    }
    b.box([0, .51, -1.29], [.94, .23, 1.63], 'agedWood');
    b.beam([-.54, .95, -.87], [.54, .95, -.87], .15, .15, 'plain', bronze);
    const axis = (z: number) => muzzle.y + (z - muzzle.z) * .067;
    const barrel = (z0: number, z1: number, r0: number, r1: number, tint = cannonBronze) =>
        b.beam([0, axis(z0), z0], [0, axis(z1), z1], r0, r1, 'plain', tint, 16);
    barrel(-2.16, .885, .36, .245);
    barrel(-2.38, -2.15, .15, .26);
    for (const [z, r] of [[-2.12, .39], [-1.36, .35], [-.63, .32], [.79, .28]]) barrel(z, z + .09, r, r, 0xd4b57b);
    // Open bell and recessed dark bore, visible head-on.
    const bell = new T.LatheGeometry([new T.Vector2(.245, -.18), new T.Vector2(.32, -.045),
        new T.Vector2(.32, 0), new T.Vector2(.19, 0), new T.Vector2(.17, -.18)], 16)
        .rotateX(Math.PI / 2 - .067).translate(muzzle.x, muzzle.y, muzzle.z);
    b.add(bell, 'plain', 0xd9b77a);
    barrel(.895, .903, .177, .177, 0x292521);
    return b.finish(new T.Group())!;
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

function curtain(batch: PixelBatch, length: number, depth: number, height: number, gate: boolean, bottom = -4) {
    const body = (mid: number, width: number) => {
        batch.box([mid, (height + bottom) / 2, -depth / 2], [width, height - bottom, depth], 'stoneAshlar', stone);
    };
    if (gate && length >= 5.8) {
        const gap = 5.2, wing = (length - gap) / 2;
        for (const s of [-1, 1]) body(s * (gap + wing) / 2, wing);
        inFrame(batch, 0, bottom, -depth / 2, 0, () =>
            portal(batch, gap, height - bottom, depth, 1.63, Math.max(.34, height * .39) - bottom));
    } else body(0, length);
    batch.box([0, height + .12, -depth / 2], [length, .24, depth], 'stoneAshlar', cap);
}

function starfort(batch: PixelBatch, defend: DefendFace, flag: BastionFlag) {
    const rampartY = 7.5;
    const tip: XZ[] = [[8, 8], [8, 16], [21, 21], [16, 8]];
    const glacis: XZ[] = [[7, 7], [7, 17], [23, 23], [17, 7]];
    for (let i = 0; i < 4; i++) inFrame(batch, 0, 0, 0, i * Math.PI / 2, () => {
        // The visible toe spans exactly 46 units, with buried skirts on rolling ground.
        batter(batch, glacis, -4, .18, 1, 'plain', turf);
        batter(batch, tip, .18, 2.1, 1.15, 'plain', turf);
        batter(batch, tip, 1.96, rampartY - .22, 1.08, 'brickBastion', stone);
        batter(batch, tip, rampartY - .22, rampartY, 1.005, 'stoneAshlar', cap);
        const flank: XZ[] = [[8, 12.5], tip[1], tip[2], tip[3], [12.5, 8]];
        for (let j = 0; j + 1 < flank.length; j++) {
            const a = flank[j], b = flank[j + 1], dx = b[0] - a[0], dz = b[1] - a[1];
            const length = Math.hypot(dx, dz);
            // The clockwise deck outline puts the left normal of each edge outside.
            inFrame(batch, (a[0] + b[0]) / 2, rampartY, (a[1] + b[1]) / 2, -Math.atan2(dz, dx),
                () => defend(length, j === 1, j === 1 ? [[length * .17, -2.15]] : undefined));
        }
        inFrame(batch, 0, 0, 12.5, 0, () => {
            curtain(batch, 16, 4.25, rampartY - .24, i === 0);
            const shoulders: XZ[] = i === 0 ? [[-8, -2.7], [2.7, 8]] : [[-8, 8]];
            for (const [a, b] of shoulders) {
                batter(batch, [[a, -.18], [b, -.18], [b, .85], [a, .85]], -3, 1.62, 1.18, 'plain', turf);
            }
            inFrame(batch, 0, rampartY, 0, 0,
                () => defend(16, true, i === 0 ? [[-3.25, -2.15], [3.25, -2.15]] : undefined));
        });
    });
    for (const s of [-1, 1]) flag(s * 18.1, rampartY, 18.1);
    keep(batch, 7.3, 6.7, 15); // slate ridge at 17
    inFrame(batch, 5.7, -.12, -4.9, Math.PI * .5, () => magazine(batch));
}

function castle(batch: PixelBatch, defend: DefendFace, fire: GateBrazier) {
    const rampartY = 6.9;
    for (let i = 0; i < 4; i++) inFrame(batch, 0, 0, 0, i * Math.PI / 2, () => {
        inFrame(batch, 0, 0, 10, 0, () => {
            curtain(batch, 18, 3.95, rampartY - .24, i === 0);
            inFrame(batch, 0, rampartY, 0, 0, () => defend(18, true));
        });
        turret(batch, 9, 9, 2 / 1.19, 9.2, false); // corner copings reach +/-11
    });
    keep(batch, 6.1, 5.6, 13);
    for (const s of [-1, 1]) {
        turret(batch, s * 3, -2.68, 1.10, 11.6, true);
        fire(s * 3.1, 10.36);
    }
}

function wallLine(batch: PixelBatch, length: number, bed: (x: number) => number, scale: number, defend: DefendFace) {
    const n = Math.max(1, Math.round(length * scale / 14)), width = length / n;
    const gateBay = Math.floor(n / 2);
    for (let i = 0; i < n; i++) {
        const x = (i + .5) * width - length / 2, ground = bed(x);
        const bottom = Math.min(0, bed(x - width / 2) - ground, bed(x + width / 2) - ground) - 2;
        inFrame(batch, x, ground, 1.9, 0, () => {
            curtain(batch, width, 3.8, 3.76, i === gateBay, bottom);
            inFrame(batch, 0, 4, 0, 0, () => defend(width, width >= 5.8));
        });
    }
    for (const s of [-1, 1]) {
        inFrame(batch, s * length / 2, bed(s * length / 2), -1.53, 0, () => turret(batch, 0, 0, .92, 4.75, true));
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

function battleFlag(batch: PixelBatch, group: T.Group, x: number, y: number, z: number, coalition: boolean,
    clothScale = 1, poleHeight = 4.1): Flag {
    const finial = y + poleHeight - .32 * clothScale;
    batch.beam([x, y - .55, z], [x, finial, z], .084 * clothScale, .060 * clothScale, 'agedWood');
    batch.beam([x, finial, z], [x, y + poleHeight, z], .14 * clothScale, .014, 'plain', bronze, 6);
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
        const eagle = !coalition && ((wing < .13 && Math.abs(b + .06 + .5 * wing) < .037) ||
            (wing < .035 && Math.abs(b) < .13) || (wing < .074 && Math.abs(b - .1) < .029));
        if (eagle || u > .975 || v > .967) rgb = 0xb99a61;
        dye.setHex(rgb).toArray(colors, i * 3);
    }
    geom.setAttribute('color', new T.BufferAttribute(colors, 3));
    const mat = createPixel3dMaterial({ surface: 'plain', baseAo: false });
    mat.vertexColors = true;
    const mesh = new T.Mesh(geom, mat);
    mesh.applyMatrix4(batch.frame.clone().multiply(frameAt(x, finial - .20 * clothScale, z, 0, clothScale)));
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    // Extend the undeformed bound to encompass the free edge in wind.
    geom.computeBoundingSphere();
    geom.boundingSphere!.radius += .68;
    pos.setUsage(T.DynamicDrawUsage);
    return { mesh, rest: pos.clone(), phase: (x + batch.frame.elements[12]) * .37 };
}

interface GunStation {
    frame: T.Matrix4;
    scale: number;
    period: number;
    nextShot: number;
    lastShot: number;
}

function instances(source: T.Mesh, count: number, name: string) {
    const mesh = new T.InstancedMesh(source.geometry, source.material, count);
    mesh.name = name;
    mesh.castShadow = source.castShadow;
    mesh.receiveShadow = source.receiveShadow;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    return mesh;
}

export class Fortifications3d {
    readonly group = new T.Group();
    private flags: Flag[] = [];
    private slots: RampartSlot[] = [];
    private parapets: { toLocal: T.Matrix4; halfLength: number; scale: number }[] = [];
    private guns: GunStation[] = [];
    private bowls: T.Matrix4[] = [];
    private brazierBases: T.Matrix4[] = [];
    private carriages?: T.InstancedMesh;
    private flashes?: T.InstancedMesh;
    private flames?: T.InstancedMesh;
    private glow?: T.InstancedMesh;
    private ember?: T.MeshStandardMaterial;
    private readonly nightGlow = { value: 0 };
    private readonly transform = new T.Matrix4();
    private readonly offset = new T.Matrix4();
    private readonly point = new T.Vector3();
    private time = 0;
    private biome: BiomeId = 'meadow';

    constructor(scene: T.Scene) {
        this.group.name = 'Fortifications3d';
        scene.add(this.group);
    }

    getRampartSlots(): readonly RampartSlot[] {
        return this.slots;
    }

    private addBrazier(batch: PixelBatch, x: number, y: number, z: number, glowY = y) {
        this.brazierBases.push(batch.frame.clone().multiply(frameAt(x, glowY, z)));
        inFrame(batch, x, y, z, 0, () => {
            for (let i = 0; i < 3; i++) {
                const a = i * Math.PI * 2 / 3, dx = Math.cos(a), dz = Math.sin(a);
                batch.beam([.53 * dx, 0, .53 * dz], [.26 * dx, 1.07, .26 * dz], .067, .055, 'plain', iron);
            }
            batch.beam([0, .89, 0], [0, 1.27, 0], .22, .52, 'plain', iron, 10);
            batch.beam([0, 1.26, 0], [0, 1.35, 0], .54, .52, 'plain', 0x66554b, 10);
            this.bowls.push(batch.frame.clone().multiply(frameAt(0, 1.34, 0)));
        });
    }

    private outfitFace(batch: PixelBatch, length: number, gun: boolean, scale: number, faction: RampartSlot['faction'],
        braziers: readonly XZ[] = length >= 9 ? [[length * .29, -2.55]] : []) {
        parapet(batch, length, gun ? 0 : undefined);
        this.parapets.push({ toLocal: batch.frame.clone().invert(), halfLength: length / 2, scale });
        const m = batch.frame.elements;
        const yaw = Math.atan2(m[8], m[10]); // The face frame's +Z axis is the outward normal.
        const slot = (x: number, role: RampartSlot['role']) => {
            // The merlons occupy the outer .6 local units. Leave .55 world units
            // of walkable paving behind them, including at the ends of short faces.
            if (Math.abs(x) + .55 / scale > length / 2) return;
            const p = this.point.set(x, 0, -parapetDepth - .55 / scale).applyMatrix4(batch.frame);
            this.slots.push({ x: p.x, y: p.y, z: p.z, yaw, role, faction });
        };
        if (gun) {
            // Rail heads rise gently towards the breech. The whole carriage climbs on recoil.
            for (const s of [-1, 1]) {
                batch.add(new T.BoxGeometry(.26, .13, 2.84).rotateX(.045)
                    .translate(s * .60, .102, -1.56), 'agedWood', 0xb19370);
                slot(s * 2.15 / scale, 'gunner');
            }
            const phase = (this.guns.length * .618034 + Math.abs(m[12] * .021 + m[14] * .037)) % 1;
            this.guns.push({ frame: batch.frame.clone(), scale, period: 5.4 + phase * 2.3,
                nextShot: .45 + phase * 4.9, lastShot: -Infinity });
            for (const [x, z] of braziers) this.addBrazier(batch, x, 0, z);
        }
        const n = length >= 9 && !gun ? 3 : 2;
        for (let i = 0; i < n; i++) slot(((i + .5) / n - .5) * length * (gun ? 1.42 : 1), 'infantry');
    }

    rebuild(placements: FortPlacement[], biome: BiomeId): void {
        this.clear();
        this.biome = biome;
        const batch = new PixelBatch();
        for (const p of placements) {
            const requestedScale = p.scale ?? 1;
            if (!(requestedScale > 0)) continue;
            const landmark = p.kind === 'vauban_starfort' || p.kind === 'castle_citadel';
            // Scenery randomizes landmark scale. Keep the ramparts within infantry proportions.
            const scale = landmark ? T.MathUtils.clamp(requestedScale, .96, 1.04) : requestedScale;
            const line = p.kind === 'stone_wall_line' || p.kind === 'palisade_fence';
            const end = line ? p.end : undefined;
            const dx = end ? end.x - p.x : 0, dz = end ? end.z - p.z : 0;
            const length = end ? Math.hypot(dx, dz) / scale : p.length ?? (p.kind === 'stone_wall_line' ? 13 : 8);
            if (line && !(length > .01)) continue;
            const x = p.x + dx / 2, z = p.z + dz / 2, ground = terrainHeight(x, z);
            const yaw = end ? -Math.atan2(dz, dx) : p.yaw ?? 0;
            batch.place(x, ground, z, yaw, scale);
            const bed = (u: number) => (terrainHeight(x + u * scale * Math.cos(yaw), z - u * scale * Math.sin(yaw)) - ground) / scale;
            const defend: DefendFace = (length, gun, braziers) =>
                this.outfitFace(batch, length, gun, scale, p.faction ?? 'imperial', braziers);
            const fire: GateBrazier = (bx, bz) => {
                const p = this.point.set(bx, 0, bz).applyMatrix4(batch.frame);
                const base = (terrainHeight(p.x, p.z) - ground) / scale;
                batch.box([bx, base - .05, bz], [1.24, .78, 1.24], 'stoneAshlar', cap);
                this.addBrazier(batch, bx, base + .34, bz, base);
            };
            switch (p.kind) {
                case 'vauban_starfort': {
                    const coalition = p.faction === 'coalition';
                    starfort(batch, defend, (x, y, z) =>
                        this.flags.push(battleFlag(batch, this.group, x, y, z, coalition, 1.7, 6.5)));
                    // Anchor to the south-facing roof walk, including on rotated forts.
                    const fx = -Math.sign(Math.sin(yaw)) * 3.55, fz = Math.sign(Math.cos(yaw)) * 3.52;
                    inFrame(batch, fx, 14.35, fz, -yaw, () =>
                        this.flags.push(battleFlag(batch, this.group, 0, 0, 0, coalition, 1.35, 2.2)));
                    break;
                }
                case 'castle_citadel': {
                    castle(batch, defend, fire);
                    inFrame(batch, 0, 15, 0, 0, () => {
                        batch.frame.scale(new T.Vector3(1.6, 1.6, 1.6));
                        this.flags.push(battleFlag(batch, this.group, 0, 0, 0, p.faction === 'coalition'));
                    });
                    break;
                }
                case 'stone_wall_line': wallLine(batch, length, bed, scale, defend); break;
                case 'field_bunker': bunker(batch); break;
                case 'palisade_fence': fence(batch, length, p.fence, bed); break;
            }
        }
        // Check all faces and all placements after their transforms are known.
        // Cover the gun mount and the carriage center through its full recoil stroke.
        this.slots = this.slots.filter(({ x, y, z }) => this.parapets.every(({ toLocal, halfLength, scale }) => {
            const p = this.point.set(x, y, z).applyMatrix4(toLocal);
            if (p.y > parapetHeight || p.y * scale < -3.2) return true;
            // At an acute bastion corner the adjacent face can be closer than
            // the one that generated the slot. Measure against its entire stone lip.
            const dx = Math.max(0, Math.abs(p.x) - halfLength);
            const dz = Math.max(0, p.z, -parapetDepth - p.z);
            return Math.hypot(dx, dz) * scale >= .55 - 1e-9;
        }) && this.brazierBases.every(({ elements: m }) =>
            (x - m[12]) ** 2 + (z - m[14]) ** 2 >= 2.25 ** 2) && this.guns.every(({ frame, scale }) => {
            const m = frame.elements, dx = x - m[12], dz = z - m[14];
            const nx = m[8] / scale, nz = m[10] / scale;
            const t = T.MathUtils.clamp(dx * nx + dz * nz, -1.29 * scale - .55, 0);
            return (dx - t * nx) ** 2 + (dz - t * nz) ** 2 >= 1.95 ** 2;
        }));
        batch.finish(this.group);
        if (this.guns.length) {
            this.carriages = instances(carriageGeometry(), this.guns.length, '24-pounder garrison carriages');
            const burst = new PixelBatch();
            burst.beam([0, 0, 0], [0, .03, .57], .16, .43, 'plain', 0xffe3a0, 8);
            burst.beam([0, .03, .56], [0, .11, 1.98], .44, .015, 'plain', 0xffbe5e, 8);
            for (let i = 0; i < 5; i++) {
                const a = i * Math.PI * .4;
                burst.beam([0, 0, .28], [.54 * Math.cos(a), .48 * Math.sin(a), 1.04 + .2 * (i % 2)],
                    .21, .012, 'plain', 0xff973d, 5);
            }
            const source = burst.finish(new T.Group())!;
            const gold = source.material as T.MeshStandardMaterial;
            gold.emissive.setHex(0xffaf49);
            gold.emissiveIntensity = 1.45;
            this.flashes = instances(source, this.guns.length, 'Rampart muzzle fire');
            this.flashes.castShadow = this.flashes.receiveShadow = false;
            this.flashes.frustumCulled = false; // compacted list of active bursts changes every frame
            this.group.add(this.carriages, this.flashes);
        }
        if (this.bowls.length) {
            const coal = new T.IcosahedronGeometry(1, 0).scale(.48, .18, .47);
            const fuel = new PixelBatch();
            fuel.add(coal, 'plain', 0xe14b1e);
            fuel.add(new T.IcosahedronGeometry(1, 0).scale(.29, .50, .22)
                .rotateZ(-.21).translate(.04, .40, 0), 'plain', 0xff9e3f);
            fuel.add(new T.OctahedronGeometry(1).scale(.16, .35, .13)
                .rotateZ(.24).translate(-.16, .27, .12), 'plain', 0xffcd73);
            const source = fuel.finish(new T.Group())!;
            this.ember = source.material as T.MeshStandardMaterial;
            this.ember.emissive.setHex(0xff7c24);
            this.flames = instances(source, this.bowls.length, 'Brazier embers and flames');
            this.flames.castShadow = false;
            const patch = new T.PlaneGeometry(2.36, 2.36).rotateX(-Math.PI / 2).translate(0, .016, 0);
            const glowMaterial = new T.ShaderMaterial({
                uniforms: { uNightGlow: this.nightGlow, uTint: { value: new T.Color(0xff932f) } },
                transparent: true, depthWrite: false, blending: T.AdditiveBlending,
                vertexShader: `
                    varying vec2 vGlowUv;
                    void main() {
                        vGlowUv = uv;
                        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
                    }`,
                fragmentShader: `
                    uniform float uNightGlow;
                    uniform vec3 uTint;
                    varying vec2 vGlowUv;
                    void main() {
                        float falloff = 1.0 - smoothstep(0.05, 0.5, distance(vGlowUv, vec2(0.5)));
                        gl_FragColor = vec4(uTint, falloff * falloff * uNightGlow);
                        #include <tonemapping_fragment>
                        #include <colorspace_fragment>
                    }`,
            });
            const glow = new T.InstancedMesh(patch, glowMaterial, this.brazierBases.length);
            glow.name = 'Brazier paving glow';
            this.brazierBases.forEach((frame, i) => glow.setMatrixAt(i, frame));
            glow.instanceMatrix.needsUpdate = true;
            this.glow = glow;
            this.group.add(this.flames, glow);
        }
        this.update(0);
        for (const mesh of [this.carriages, this.flames]) {
            mesh?.computeBoundingSphere();
            if (mesh?.boundingSphere) mesh.boundingSphere.radius += 1.2;
        }
    }

    update(dt: number): void {
        updatePixel3dAtmosphere(this.biome);
        this.time += Math.max(0, dt);
        const atmosphere = getAtmosphereState();
        const dark = atmosphere.timeOfDay === 'evening' || atmosphere.mode === 'storm' || atmosphere.mode === 'eldritch_eclipse';
        if (this.ember && this.flames) {
            this.nightGlow.value = dark ? .46 : .09;
            this.ember.emissiveIntensity = dark ? 2.3 : .76;
            for (let i = 0; i < this.bowls.length; i++) {
                const t = this.time * 6.7 + i * 2.4;
                this.offset.makeScale(1, 1 + .13 * Math.sin(t) + .08 * Math.sin(2.3 * t), 1);
                this.offset.elements[4] = .16 * Math.sin(t * .73);
                this.flames.setMatrixAt(i, this.transform.multiplyMatrices(this.bowls[i], this.offset));
            }
            this.flames.instanceMatrix.needsUpdate = true;
        }
        if (this.carriages && this.flashes) {
            let visible = true;
            for (let obj: T.Object3D | null = this.group; obj; obj = obj.parent) visible &&= obj.visible;
            let flashes = 0;
            for (let i = 0; i < this.guns.length; i++) {
                const gun = this.guns[i];
                if (this.time >= gun.nextShot) {
                    gun.lastShot = this.time;
                    gun.nextShot += (1 + Math.floor((this.time - gun.nextShot) / gun.period)) * gun.period;
                    if (visible) {
                        const p = this.group.localToWorld(this.point.copy(muzzle).applyMatrix4(gun.frame));
                        BattlefieldLight.active?.flash(p.x, p.y, p.z, true);
                    }
                }
                const age = this.time - gun.lastShot;
                const stroke = age < .09 ? T.MathUtils.smoothstep(age, 0, .09) : 1 - T.MathUtils.smoothstep(age, .09, 1.45);
                const recoil = .55 * stroke / gun.scale;
                this.transform.multiplyMatrices(gun.frame, this.offset.makeTranslation(0, recoil * .045, -recoil));
                this.carriages.setMatrixAt(i, this.transform);
                if (age < .135) {
                    const size = 1 - .90 * age / .135;
                    this.transform.multiply(this.offset.makeTranslation(muzzle.x, muzzle.y, muzzle.z));
                    this.flashes.setMatrixAt(flashes++, this.transform.multiply(this.offset.makeScale(size, size, size)));
                }
            }
            this.flashes.count = flashes;
            this.flashes.instanceMatrix.needsUpdate = true;
            this.carriages.instanceMatrix.needsUpdate = true;
        }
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
        for (const mesh of [this.carriages, this.flashes, this.flames, this.glow]) mesh?.dispose();
        clearPixelMeshes(this.group);
        this.carriages = this.flashes = this.flames = undefined;
        this.glow = undefined;
        this.ember = undefined;
        this.guns.length = this.bowls.length = this.brazierBases.length = this.slots.length = 0;
        this.parapets.length = 0;
        this.flags.length = 0;
        this.time = 0;
    }
}
