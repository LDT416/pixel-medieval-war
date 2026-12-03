import * as T from 'three';
import type { BiomeId, Bridge } from '../../sim/maps';
import { SCALE, terrainHeight, toX, toZ } from './terrain3d';
import { clearPixelMeshes, PixelBatch, updatePixel3dAtmosphere } from './pixel3dSceneStyle';

type Bed = (along: number, across: number) => number;
type XY = [number, number];
const limestone = 0xe7d8bd, coping = 0xf1e8da, iron = 0x48494a;

function lantern(batch: PixelBatch, x: number, y: number, z: number, side: number) {
    batch.box([x, y + .42, z], [.46, .84, .46], 'stoneAshlar', limestone);
    batch.box([x, y + .88, z], [.56, .14, .56], 'stoneAshlar', coping);
    batch.beam([x, y + .95, z], [x, y + 1.94, z], .065, .045, 'plain', iron);
    const arm = x + side * .4;
    batch.beam([x, y + 1.68, z], [arm, y + 1.92, z], .035, .028, 'plain', iron);
    batch.beam([x, y + 1.94, z], [arm, y + 1.94, z], .04, .04, 'plain', iron);
    batch.beam([arm, y + 1.94, z], [arm, y + 1.8, z], .027, .027, 'plain', iron);
    batch.beam([arm, y + 1.68, z], [arm, y + 1.81, z], .19, .035, 'plain', iron, 4);
    batch.add(new T.CylinderGeometry(.133, .102, .25, 4).translate(arm, y + 1.55, z), 'plain', 0x827765, true);
    batch.beam([arm, y + 1.37, z], [arm, y + 1.43, z], .07, .15, 'plain', iron, 4);
    for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2, dx = Math.sin(a), dz = Math.cos(a);
        batch.beam([arm + .102 * dx, y + 1.42, z + .102 * dz], [arm + .133 * dx, y + 1.68, z + .133 * dz], .017, .017, 'plain', iron, 4);
    }
}

function stoneCrossing(batch: PixelBatch, span: number, width: number, bed: Bed) {
    const holes = T.MathUtils.clamp(Math.round(span / 5.5), 2, 4);
    const bay = span / holes, radius = bay * .43, rise = Math.min(radius * .85, 2.45);
    const half = span / 2, edge = width / 2;
    let spring = -Infinity;
    for (let i = 0; i <= holes; i++) spring = Math.max(spring, bed(i * bay - half, 0) + .48);
    const deck = spring + rise + .53;

    for (let i = 0; i < holes; i++) {
        const cx = (i + .5) * bay - half;
        const arc = (a: number, dr = 0): XY => [cx + (radius + dr) * Math.cos(a), spring + (rise + dr) * Math.sin(a)];
        const wall: XY[] = [[cx - bay / 2, deck], [cx + bay / 2, deck], [cx + bay / 2, spring]];
        for (let j = 0; j <= 13; j++) wall.push(arc(j * Math.PI / 13));
        wall.push([cx - bay / 2, spring]);
        batch.profile(wall, -edge, width, 'stoneAshlar', limestone);
        for (const side of [-1, 1]) for (let j = 0; j < 13; j++) {
            const a = j * Math.PI / 13 + .008, b = (j + 1) * Math.PI / 13 - .008;
            const key = j === 6, rim = key ? .38 : .24;
            batch.profile([arc(a, -.035), arc(b, -.035), arc(b, rim), arc(a, rim)],
                side < 0 ? -edge - (key ? .18 : .11) : edge - .01, key ? .19 : .12, 'stoneAshlar',
                key ? 0xf4e9cf : (j % 3 === 0 ? 0xeaDabe : 0xd5c7ae));
        }
    }
    for (let j = 0; j <= holes; j++) {
        const px = j * bay - half, foot = Math.min(bed(px, 0), bed(px, edge + .7), bed(px, -edge - .7)) - .92;
        const h = spring - foot + .12, pierW = bay * .145;
        batch.box([px, foot + h / 2, 0], [pierW, h, width], 'stoneAshlar', limestone);
        for (const side of [-1, 1]) {
            // A cutwater has two angled faces and a pitched cap projecting into the current.
            const nose = edge + Math.min(1, pierW);
            const shape = new T.Shape([new T.Vector2(px - pierW / 2, -side * edge),
            new T.Vector2(px + pierW / 2, -side * edge), new T.Vector2(px, -side * nose)]);
            const geom = new T.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false })
                .rotateX(-Math.PI / 2).translate(0, foot, 0);
            batch.add(geom, 'stoneAshlar', limestone);
            batch.add(new T.ConeGeometry(1, .42, 4).scale(pierW * .65, 1, nose - edge + .04)
                .translate(px, spring + .30, side * edge), 'stoneAshlar', coping);
        }
    }
    batch.box([0, deck + .09, 0], [span + .08, .18, width + .13], 'stoneAshlar', 0xc0c5c0);
    for (const side of [-1, 1]) {
        const z = side * edge;
        batch.box([0, deck + .47, z], [span, .66, .31], 'stoneAshlar', limestone);
        batch.box([0, deck + .84, z], [span, .13, .39], 'stoneAshlar', coping);
        for (let j = 1; j < 2 * holes; j++) {
            const x = -half + j * bay / 2;
            batch.box([x, deck + .56, z], [.38, .91, .41], 'stoneAshlar', limestone);
            batch.box([x, deck + 1.05, z], [.47, .12, .49], 'stoneAshlar', coping);
        }
    }
    for (const side of [-1, 1]) {
        const shore = side * (half + Math.max(3.2, rise * 2.8)), end = side * half;
        // Both outer corners of each approach meet their own bank elevation.
        const ramp = new T.BoxGeometry(1, 1, 1), pos = ramp.getAttribute('position');
        for (let k = 0; k < pos.count; k++) {
            const atBank = pos.getX(k) * side > 0, z = pos.getZ(k) * (width + .13);
            const x = atBank ? shore : end;
            const top = atBank ? bed(x, z) + .075 : deck + .18;
            pos.setXYZ(k, x, pos.getY(k) > 0 ? top : Math.min(bed(x, z) - .38, top - .28), z);
        }
        ramp.computeVertexNormals();
        batch.add(ramp, 'stoneAshlar', 0xc0c5c0);
        for (const rail of [-1, 1]) {
            const z = rail * edge, bank = bed(shore, z);
            batch.profile([[end, deck + .16], [shore, bank + .055], [shore, bank + .25], [end, deck + .8]],
                z - .14, .28, 'stoneAshlar', limestone);
            lantern(batch, end, deck + .16, z, -side);
        }
    }
}

function ford(batch: PixelBatch, span: number, width: number, bed: Bed) {
    const steps = Math.max(6, Math.ceil(span / 1.05));
    for (let i = 1; i < steps; i++) for (const row of [-1, 1]) {
        const x = (i / steps - .5) * span + row * .14;
        const z = row * width * .17 + .17 * Math.sin(i * 2.48);
        const h = bed(x, z);
        batch.add(new T.CylinderGeometry(.51, .64, .85, 7)
            .scale(1.22, 1, .91).rotateY(i * 1.74).translate(x, h + .13, z), 'stoneAshlar',
            i % 3 === 0 ? 0xcdd1bd : 0xb5b9ad);
    }
    for (const side of [-1, 1]) {
        const start = side * (span / 2 - .72), end = side * (span / 2 + 2.05);
        const boardY = (x: number) => bed(x, 0) + .58;
        for (let i = 0; i < 9; i++) {
            const x = T.MathUtils.lerp(start, end, i / 8);
            batch.box([x, boardY(x), 0], [Math.abs(end - start) / 8 * .94, .14, width * .76], 'agedWood');
        }
        for (const rail of [-1, 1]) {
            const z = rail * width * .35;
            batch.beam([start, boardY(start) - .18, z], [end, boardY(end) - .18, z], .12, .12, 'agedWood');
            for (const x of [start, end]) {
                batch.beam([x, bed(x, z) - .45, z], [x, boardY(x) + .98, z], .14, .105, 'agedWood');
            }
            for (let j = 0; j < 6; j++) {
                const rope = (t: number): [number, number, number] => [
                    T.MathUtils.lerp(start, end, t), T.MathUtils.lerp(boardY(start), boardY(end), t) + .86 - .85 * t * (1 - t), z];
                batch.beam(rope(j / 6), rope((j + 1) / 6), .037, .037, 'plain', 0xa18c6c, 6);
            }
        }
    }
}

export class Bridges3d {
    readonly group = new T.Group();
    private biome: BiomeId = 'meadow';

    constructor(scene: T.Scene) {
        this.group.name = 'Bridges3d';
        scene.add(this.group);
    }

    /** Bridge rectangles and riverWidth use simulation pixels, like layout.river. */
    rebuild(bridges: Bridge[], riverWidth: number, biome: BiomeId,
        riverBridgeYawFn: (x: number, y: number) => number): void {
        clearPixelMeshes(this.group);
        this.biome = biome;
        updatePixel3dAtmosphere(biome);
        const batch = new PixelBatch();
        for (const b of bridges) {
            const x = toX(b.x), z = toZ(b.y), yaw = riverBridgeYawFn(b.x, b.y);
            const ground = terrainHeight(x, z), c = Math.cos(yaw), s = Math.sin(yaw);
            const bed: Bed = (u, v) => terrainHeight(x + c * u + s * v, z - s * u + c * v) - ground;
            batch.place(x, ground, z, yaw);
            // Paths3d paints a half-width of max(105, 1.48 * riverWidth), with a wavy shore.
            const span = Math.max(b.w * SCALE, 2.14 * Math.max(105, 1.48 * riverWidth) * SCALE);
            const width = Math.max(1.8, b.h * SCALE);
            if (b.kind === 'ford') ford(batch, span, width, bed);
            else stoneCrossing(batch, span, width, bed);
        }
        batch.finish(this.group);
    }

    update(_dt: number): void { updatePixel3dAtmosphere(this.biome); }

    dispose(): void {
        clearPixelMeshes(this.group);
        this.group.removeFromParent();
    }
}
