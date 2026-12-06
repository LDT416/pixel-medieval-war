import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SimWorld } from '../../sim/world';
import { toX, toZ, terrainHeight, normalAt, SCALE } from './terrain3d';
import { Artillery3dUpgraded, batteryOffsets, type ArtilleryFlash } from './artillery3dUpgraded';
import { DeadcellsArtillery25d } from './deadcellsArtillery25d';
import { createPixel3dMaterial } from './pixel3dSceneStyle';

const CAP = 160;
const up = new T.Vector3(0, 1, 0);

function join(parts: T.BufferGeometry[]) {
    const triangles = parts.map(p => p.index ? p.toNonIndexed() : p);
    const geometry = mergeGeometries(triangles, false);
    for (const p of new Set([...parts, ...triangles])) p.dispose();
    return geometry;
}

function sandbagWing(side: number) {
    const pieces: T.BufferGeometry[] = [];
    // Local +Z faces the enemy. Offset courses recede toward the top and sweep back at the ends.
    for (let row = 0; row < 4; row++) {
        const count = row % 2 ? 3 : 2;
        const length = 1.37 - row * 0.14;
        const width = length / count - 0.035, depth = 0.45 - row * 0.065;
        for (let j = 0; j < count; j++) {
            const along = (j + 0.5) / count;
            const x = side * (along - 0.5) * length;
            const z = -0.22 * along * along - row * 0.022;
            const w = width / 2, d = depth / 2;
            const shape = new T.Shape().moveTo(-w + 0.06, -d).lineTo(w - 0.06, -d)
                .lineTo(w, -d + 0.05).lineTo(w, d - 0.05).lineTo(w - 0.06, d)
                .lineTo(-w + 0.06, d).lineTo(-w, d - 0.05).lineTo(-w, -d + 0.05).closePath();
            const bag = new T.ExtrudeGeometry(shape, { depth: 0.12, bevelEnabled: true,
                bevelSize: 0.026, bevelThickness: 0.034, bevelSegments: 1 });
            pieces.push(bag.rotateX(-Math.PI / 2).rotateY(side * along * 0.29)
                .translate(x, row * 0.155 + 0.014, z));
        }
    }
    return join(pieces);
}

function wickerBasket() {
    const parts: T.BufferGeometry[] = [];
    for (let i = 0; i < 12; i++) {
        const a = i * Math.PI / 6;
        parts.push(new T.CylinderGeometry(0.018, 0.022, 0.57, 5)
            .translate(0.232 * Math.cos(a), 0.285, 0.232 * Math.sin(a)));
    }
    // Alternate willow courses in front of and behind the vertical stakes.
    for (let j = 0; j < 7; j++) {
        const ring = new T.TorusGeometry(0.232, 0.028, 4, 24).rotateX(Math.PI / 2);
        const pos = ring.attributes.position;
        for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i), z = pos.getZ(i);
            const weave = 1 + 0.076 * Math.cos(6 * Math.atan2(z, x) + j * Math.PI);
            pos.setXYZ(i, x * weave, pos.getY(i), z * weave);
        }
        parts.push(ring.translate(0, 0.06 + j * 0.075, 0));
    }
    const fill = new T.CylinderGeometry(0.209, 0.189, 0.45, 12).translate(0, 0.225, 0);
    parts.push(fill);
    for (const part of parts) {
        const color = new T.Color(part === fill ? 0x817462 : 0xf0e6d2);
        const tint = new Float32Array(part.attributes.position.count * 3);
        for (let i = 0; i < tint.length; i += 3) color.toArray(tint, i);
        part.setAttribute('color', new T.BufferAttribute(tint, 3));
    }
    return join(parts);
}

function soilPatchTexture() {
    const size = 64, pixels = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const u = (x + 0.5) / 32 - 1, v = (y + 0.5) / 32 - 1;
        const fleck = Math.sin(x * 1.7 + y * 0.7) * 3 + Math.sin((x >> 2) * 3 + (y >> 1)) * 7;
        const radius = Math.hypot(u, v) + 0.035 * Math.sin(u * 11 + v * 6);
        const a = 1 - T.MathUtils.smoothstep(radius, 0.53, 0.99);
        pixels.set([119 + fleck, 104 + fleck, 85 + fleck, Math.round(170 * a)], (y * size + x) * 4);
    }
    const tex = new T.DataTexture(pixels, size, size);
    tex.colorSpace = T.SRGBColorSpace;
    tex.magFilter = tex.minFilter = T.LinearFilter;
    tex.needsUpdate = true;
    return tex;
}

export class Emplacements3d {
    private readonly wings: T.InstancedMesh[];
    private readonly gabion: T.InstancedMesh;
    private readonly patch: T.InstancedMesh;
    private readonly meshes: T.InstancedMesh[];
    private readonly artillery3d: Artillery3dUpgraded;
    private readonly deadcellsArtillery: DeadcellsArtillery25d;
    private readonly o = new T.Object3D();
    private readonly normal = new T.Vector3();
    private _lastFlashes: ArtilleryFlash[] = [];
    private count = -1;
    private built = -1;
    private readonly earthOffsets = new Map<number, number>();

    get has3dCannons() { return true; }
    get handlesCannonCrew() { return this.deadcellsArtillery.isLoaded; }
    get lastFlashes(): readonly ArtilleryFlash[] { return this._lastFlashes; }
    get ready() { return this.deadcellsArtillery.ready; }

    constructor(scene: T.Scene) {
        const bag = createPixel3dMaterial({ surface: 'sandbagWicker', density: 1.4, baseAo: false });
        const willow = createPixel3dMaterial({ surface: 'agedWood', density: 1.6, color: 0xd6c5a6 });
        willow.vertexColors = true;
        this.wings = [-1, 1].map(side => new T.InstancedMesh(sandbagWing(side), bag, CAP));
        this.gabion = new T.InstancedMesh(wickerBasket(), willow, CAP * 2);
        this.patch = new T.InstancedMesh(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
            new T.MeshStandardMaterial({ map: soilPatchTexture(), roughness: 1, transparent: true,
                depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), CAP);
        this.meshes = [...this.wings, this.gabion, this.patch];
        for (const m of this.meshes) {
            m.count = 0;
            m.frustumCulled = false;
            m.castShadow = m !== this.patch;
            m.receiveShadow = true;
            scene.add(m);
        }
        this.artillery3d = new Artillery3dUpgraded(scene);
        this.deadcellsArtillery = new DeadcellsArtillery25d(scene);
    }

    reset() {
        this.count = this.built = -1;
        this._lastFlashes = [];
        this.artillery3d.reset();
        this.deadcellsArtillery.reset();
        for (const m of this.meshes) m.count = 0;
    }

    private put(mesh: T.InstancedMesh, x: number, z: number, yaw: number, height: number,
        width = 1, depth = 1, lift = 0) {
        const o = this.o;
        o.position.set(x, terrainHeight(x, z) + lift, z);
        o.quaternion.setFromUnitVectors(up, normalAt(x, z, this.normal));
        o.rotateY(yaw);
        o.scale.set(width, height, depth);
        o.updateMatrix();
        mesh.setMatrixAt(mesh.count++, o.matrix);
    }

    update(w: SimWorld, alpha = 0, cameraYaw = 0, opacity = 1) {
        const guns = this.artillery3d;
        this._lastFlashes = guns.update(w, alpha);
        this.deadcellsArtillery.update(w, alpha, cameraYaw, opacity, {
            crewOnly: true,
            extraFlashes: this._lastFlashes,
            offsets: guns.offsets,
            muzzles: guns.muzzlePositions,
            muzzleDirs: guns.muzzleDirections,
            vents: guns.ventPositions,
            trails: guns.trailPositions,
        });
        const list = w.earthworks.list;
        if (list.length === this.count && w.tick >= this.built && w.tick - this.built < 15) return;
        if (list.length !== this.count || w.tick < this.built) {
            this.earthOffsets.clear();
            // Build the spacing from the permanent earthworks, so abandoned bays stay in place.
            const lines = new Map<string, {id: number; lateral: number}[]>();
            list.forEach((e, id) => {
                const key = e.company + '/' + e.built;
                let line = lines.get(key);
                if (!line) lines.set(key, line = []);
                line.push({id, lateral: SCALE * (-e.ny * e.gx + e.nx * e.gy)});
            });
            for (const line of lines.values()) batteryOffsets(line, this.earthOffsets);
        }
        this.count = list.length;
        this.built = w.tick;
        for (const mesh of this.meshes) mesh.count = 0;
        for (let i = 0; i < Math.min(CAP, list.length); i++) {
            const e = list[i], lateral = this.earthOffsets.get(i) ?? 0;
            const gx = toX(e.gx) - e.ny * lateral, gz = toZ(e.gy) + e.nx * lateral;
            const yaw = Math.atan2(e.nx, e.ny);
            const grow = T.MathUtils.clamp(0.62 + (w.tick - e.built) / 80, 0.62, 1);
            for (let wing = 0; wing < 2; wing++) {
                const side = 2 * wing - 1, x = side * e.ny, z = -side * e.nx;
                this.put(this.wings[wing], gx + 2.4 * e.nx + 1.44 * x, gz + 2.4 * e.ny + 1.44 * z, yaw, grow);
                this.put(this.gabion, gx + 2.2 * e.nx + 2.34 * x, gz + 2.2 * e.ny + 2.34 * z, yaw, grow * 1.22);
            }
            this.put(this.patch, gx - e.nx * 0.35, gz - e.ny * 0.35, yaw, 1, 4.8, 6.6, 0.035);
        }
        for (const mesh of this.meshes) mesh.instanceMatrix.needsUpdate = true;
    }
}
