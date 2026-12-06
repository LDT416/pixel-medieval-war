import * as T from 'three';
import { terrainHeight, toX, toZ, SCALE } from './terrain3d';
import type { Footprint } from '../../sim/formationSnapshot';
import { layout as defaultLayout, type Layout } from '../../sim/maps';

export interface OverlayUnitBox {
    key: string;
    faction: 0 | 1;
    owned: boolean;
    selected: boolean;
    inspected: boolean;
    hovered: boolean;
    attackTarget: boolean;
    x: number;
    y: number;
    heading: number;
    width: number;
    depth: number;
    skirmishers: readonly Footprint[];
}

export interface OverlayMoveOrder {
    key: string;
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    facing: number;
    width: number;
    depth: number;
    ranks?: number;
    files?: number;
    radius?: number;
    run: boolean;
    alpha: number;
    /** Optional explicit intermediate waypoints in simulation coordinates. */
    waypoints?: ReadonlyArray<{ x: number; y: number }>;
}

export interface OverlayAttackOrder {
    key: string;
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    charge: boolean;
    alpha: number;
}

export interface OverlayGhostFormation {
    x: number;
    y: number;
    facing: number;
    width: number;
    depth: number;
    ranks: number;
    files: number;
    radius?: number;
    faction: 0 | 1;
    /** Optional sandbox tint override ('place' | 'erase' | 'move'). */
    sandboxMode?: 'place' | 'erase' | 'move' | 'select';
    valid?: boolean;
}

export type OverlaySoldierTone = 'selected' | 'inspected' | 'hovered' | 'enemyTarget' | 'enemyHover';

export interface OverlaySoldierMarker {
    x: number;
    y: number;
    radius: number;
    tone: OverlaySoldierTone;
}

export interface OverlayFireArc {
    x: number;
    y: number;
    heading: number;
    maxRange: number;
    canisterRange: number;
    halfAngleRad: number;
    frontWidth?: number;
    formation?: string;
    style?: 'artillery' | 'musket';
    preview?: boolean;
    limbered?: boolean;
}

export interface TacticalOverlayState {
    units: readonly OverlayUnitBox[];
    soldierMarkers?: readonly OverlaySoldierMarker[];
    moveOrders: readonly OverlayMoveOrder[];
    attackOrders: readonly OverlayAttackOrder[];
    ghosts: readonly OverlayGhostFormation[];
    sandboxGhost: OverlayGhostFormation | null;
    fireArcs?: readonly OverlayFireArc[];
}

const MAX_FILL_VERTS = 24000;
const MAX_LINE_VERTS = 64000;
const MAX_DOT_INSTANCES = 4096;
const MAX_SOLDIER_RINGS = 8192;
const LIFT = 0.18;

function makeSoldierRingMaterial(): T.ShaderMaterial {
    return new T.ShaderMaterial({
        vertexShader: `
            attribute vec4 aAnchor;
            attribute vec4 aRingColor;
            varying vec2 vUv;
            varying vec4 vColor;
            void main() {
                vUv = uv;
                vColor = aRingColor;
                vec3 wp = aAnchor.xyz + position * aAnchor.w;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(wp, 1.0);
            }
        `,
        fragmentShader: `
            varying vec2 vUv;
            varying vec4 vColor;
            void main() {
                if (vColor.a <= 0.004) discard;
                vec2 p = vUv * 2.0 - 1.0;
                float r = length(p);
                if (r > 1.0) discard;
                // 高对比复古铜版锚点：深古铜暗边托衬 + 清晰暖金主环 + 柔和中心锚核（在绿草地上清晰无比且无荧光感）
                float outerRim = (1.0 - smoothstep(0.91, 1.0, r)) * smoothstep(0.79, 0.87, r);
                float mainRing = (1.0 - smoothstep(0.83, 0.90, r)) * smoothstep(0.60, 0.70, r);
                float centerDot = (1.0 - smoothstep(0.24, 0.36, r)) * 0.44;
                float innerTint = (1.0 - smoothstep(0.58, 0.66, r)) * 0.14;
                float shape = clamp(outerRim * 0.78 + mainRing * 1.0 + centerDot + innerTint, 0.0, 1.0);
                float alpha = vColor.a * 0.86 * shape;
                if (alpha <= 0.008) discard;
                vec3 darkUmber = vec3(0.14, 0.10, 0.05);
                vec3 fillTone = mix(vColor.rgb * 0.78, vColor.rgb * 1.04, clamp(mainRing + centerDot * 1.2, 0.0, 1.0));
                vec3 rgb = mix(darkUmber, fillTone, clamp(mainRing * 1.15 + centerDot * 1.1 + innerTint * 0.85, 0.0, 1.0));
                vec3 lin = pow(max(rgb, vec3(0.0)), vec3(2.2));
                gl_FragColor = vec4(lin, alpha);
            }
        `,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        side: T.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -5,
        polygonOffsetUnits: -5,
        toneMapped: false,
    });
}

function makeRgbaShaderMaterial(renderOrder: number): {
    material: T.ShaderMaterial;
    uTime: { value: number };
} {
    const uTime = { value: 0 };
    const material = new T.ShaderMaterial({
        uniforms: { uTime },
        vertexShader: `
            attribute vec4 aColor;
            varying vec4 vColor;
            void main() {
                vColor = aColor;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
        `,
        fragmentShader: `
            varying vec4 vColor;
            void main() {
                if (vColor.a <= 0.004) discard;
                // RenderTarget is linear HDR (PostFx applies ACESFilmic + sRGB output): decode sRGB -> Linear
                vec3 lin = pow(max(vColor.rgb, vec3(0.0)), vec3(2.2));
                gl_FragColor = vec4(lin, vColor.a);
            }
        `,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        side: T.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
        toneMapped: false,
    });
    void renderOrder;
    return { material, uTime };
}

class DynamicOverlayMesh {
    readonly mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>;
    private pos: Float32Array;
    private col: Float32Array;
    private count = 0;
    private maxVerts: number;

    constructor(scene: T.Scene, maxVerts: number, renderOrder: number) {
        this.maxVerts = maxVerts;
        this.pos = new Float32Array(maxVerts * 3);
        this.col = new Float32Array(maxVerts * 4);
        const geo = new T.BufferGeometry();
        geo.setAttribute('position', new T.BufferAttribute(this.pos, 3).setUsage(T.DynamicDrawUsage));
        geo.setAttribute('aColor', new T.BufferAttribute(this.col, 4).setUsage(T.DynamicDrawUsage));
        geo.setDrawRange(0, 0);
        const { material } = makeRgbaShaderMaterial(renderOrder);
        this.mesh = new T.Mesh(geo, material);
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = renderOrder;
        scene.add(this.mesh);
    }

    begin() {
        this.count = 0;
    }

    pushVertex(x: number, y: number, z: number, r: number, g: number, b: number, a: number) {
        if (this.count >= this.maxVerts) return;
        const i3 = this.count * 3;
        const i4 = this.count * 4;
        this.pos[i3] = x;
        this.pos[i3 + 1] = y;
        this.pos[i3 + 2] = z;
        this.col[i4] = r;
        this.col[i4 + 1] = g;
        this.col[i4 + 2] = b;
        this.col[i4 + 3] = a;
        this.count++;
    }

    pushTri(
        x1: number, y1: number, z1: number, r1: number, g1: number, b1: number, a1: number,
        x2: number, y2: number, z2: number, r2: number, g2: number, b2: number, a2: number,
        x3: number, y3: number, z3: number, r3: number, g3: number, b3: number, a3: number,
    ) {
        if (this.count + 3 > this.maxVerts) return;
        this.pushVertex(x1, y1, z1, r1, g1, b1, a1);
        this.pushVertex(x2, y2, z2, r2, g2, b2, a2);
        this.pushVertex(x3, y3, z3, r3, g3, b3, a3);
    }

    pushQuad(
        x1: number, y1: number, z1: number, r1: number, g1: number, b1: number, a1: number,
        x2: number, y2: number, z2: number, r2: number, g2: number, b2: number, a2: number,
        x3: number, y3: number, z3: number, r3: number, g3: number, b3: number, a3: number,
        x4: number, y4: number, z4: number, r4: number, g4: number, b4: number, a4: number,
    ) {
        if (this.count + 6 > this.maxVerts) return;
        this.pushTri(x1, y1, z1, r1, g1, b1, a1, x2, y2, z2, r2, g2, b2, a2, x3, y3, z3, r3, g3, b3, a3);
        this.pushTri(x1, y1, z1, r1, g1, b1, a1, x3, y3, z3, r3, g3, b3, a3, x4, y4, z4, r4, g4, b4, a4);
    }

    commit() {
        const geo = this.mesh.geometry;
        geo.setDrawRange(0, this.count);
        this.mesh.visible = this.count > 0;
        if (this.count > 0) {
            const pAttr = geo.getAttribute('position') as T.BufferAttribute;
            const cAttr = geo.getAttribute('aColor') as T.BufferAttribute;
            pAttr.clearUpdateRanges();
            pAttr.addUpdateRange(0, this.count * 3);
            pAttr.needsUpdate = true;
            cAttr.clearUpdateRanges();
            cAttr.addUpdateRange(0, this.count * 4);
            cAttr.needsUpdate = true;
        }
    }

    clear() {
        this.count = 0;
        this.mesh.geometry.setDrawRange(0, 0);
        this.mesh.visible = false;
    }
}

/**
 * Pure Three.js terrain-hugging tactical overlay layer.
 * Every vertex samples terrainHeight(x, z) + 0.18 directly in 3D world space —
 * eliminating all 2D canvas projection drift, clipped-behind-camera lines, and jagged boxes.
 */
export class TacticalOverlay3d {
    private fills: DynamicOverlayMesh;
    private lines: DynamicOverlayMesh;
    private dots: T.InstancedMesh;
    private soldierRings: T.InstancedMesh;
    private ringAnchorAttr: T.InstancedBufferAttribute;
    private ringColorAttr: T.InstancedBufferAttribute;
    private dotMatrix = new T.Matrix4();
    private dotColor = new T.Color();
    private dummy = new T.Object3D();
    private cachedLayout: Layout | null = null;

    setLayout(nextLayout: Layout | null) {
        this.cachedLayout = nextLayout;
    }

    private activeLayout(): Layout {
        return this.cachedLayout ?? defaultLayout;
    }

    constructor(scene: T.Scene) {
        this.fills = new DynamicOverlayMesh(scene, MAX_FILL_VERTS, 17);
        this.lines = new DynamicOverlayMesh(scene, MAX_LINE_VERTS, 18);

        const disc = new T.CircleGeometry(0.24, 12);
        disc.rotateX(-Math.PI / 2);
        const dotMat = new T.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.97,
            depthWrite: false,
            depthTest: true,
            polygonOffset: true,
            polygonOffsetFactor: -5,
            toneMapped: false,
        });
        this.dots = new T.InstancedMesh(disc, dotMat, MAX_DOT_INSTANCES);
        // Prime instanceColor buffer on construction so Three.js compiles USE_INSTANCING_COLOR reliably
        this.dots.setColorAt(0, new T.Color(1, 1, 1));
        this.dots.count = 0;
        this.dots.frustumCulled = false;
        this.dots.renderOrder = 19;
        scene.add(this.dots);

        // Total War-style per-soldier terrain-hugging ground foot rings (1 DrawCall up to 4096 soldiers)
        const ringGeom = new T.PlaneGeometry(2, 2);
        ringGeom.rotateX(-Math.PI / 2);
        this.ringAnchorAttr = new T.InstancedBufferAttribute(new Float32Array(MAX_SOLDIER_RINGS * 4), 4).setUsage(T.DynamicDrawUsage);
        this.ringColorAttr = new T.InstancedBufferAttribute(new Float32Array(MAX_SOLDIER_RINGS * 4), 4).setUsage(T.DynamicDrawUsage);
        ringGeom.setAttribute('aAnchor', this.ringAnchorAttr);
        ringGeom.setAttribute('aRingColor', this.ringColorAttr);
        this.soldierRings = new T.InstancedMesh(ringGeom, makeSoldierRingMaterial(), MAX_SOLDIER_RINGS);
        this.soldierRings.count = 0;
        this.soldierRings.visible = false;
        this.soldierRings.frustumCulled = false;
        this.soldierRings.renderOrder = 18;
        scene.add(this.soldierRings);
    }

    reset() {
        this.fills.clear();
        this.lines.clear();
        this.dots.count = 0;
        this.dots.visible = false;
        this.soldierRings.count = 0;
        this.soldierRings.visible = false;
    }

    private sampleY(wx: number, wz: number, extraLift = 0): number {
        return terrainHeight(wx, wz) + LIFT + extraLift;
    }

    /** Push a terrain-conforming ribbon segment in 3D world XZ space. */
    private addGroundRibbon(
        target: DynamicOverlayMesh,
        ax: number, az: number, bx: number, bz: number,
        halfW: number,
        rA: number, gA: number, bA: number, aA: number,
        rB: number, gB: number, bB: number, aB: number,
        lift = 0,
        stepLen = 2.2,
    ) {
        const dx = bx - ax, dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len < 0.01) return;
        const nx = -dz / len * halfW;
        const nz = dx / len * halfW;
        const segs = Math.max(1, Math.min(28, Math.ceil(len / stepLen)));

        for (let i = 0; i < segs; i++) {
            const t0 = i / segs;
            const t1 = (i + 1) / segs;
            const x0 = ax + dx * t0, z0 = az + dz * t0;
            const x1 = ax + dx * t1, z1 = az + dz * t1;
            const r0 = rA + (rB - rA) * t0, g0 = gA + (gB - gA) * t0, b0 = bA + (bB - bA) * t0, a0 = aA + (aB - aA) * t0;
            const r1 = rA + (rB - rA) * t1, g1 = gA + (gB - gA) * t1, b1 = bA + (bB - bA) * t1, a1 = aA + (aB - aA) * t1;

            const p1x = x0 - nx, p1z = z0 - nz;
            const p2x = x0 + nx, p2z = z0 + nz;
            const p3x = x1 + nx, p3z = z1 + nz;
            const p4x = x1 - nx, p4z = z1 - nz;

            target.pushQuad(
                p1x, this.sampleY(p1x, p1z, lift), p1z, r0, g0, b0, a0,
                p2x, this.sampleY(p2x, p2z, lift), p2z, r0, g0, b0, a0,
                p3x, this.sampleY(p3x, p3z, lift), p3z, r1, g1, b1, a1,
                p4x, this.sampleY(p4x, p4z, lift), p4z, r1, g1, b1, a1,
            );
        }
    }

    /** Push a terrain-conforming dashed ground path between two 3D points. */
    private addDashedRibbon(
        ax: number, az: number, bx: number, bz: number,
        halfW: number, dashLen: number, gapLen: number,
        r: number, g: number, b: number, a: number,
        lift = 0.02,
    ) {
        const dx = bx - ax, dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len < 0.05) return;
        const ux = dx / len, uz = dz / len;
        const period = dashLen + gapLen;
        let cursor = 0;
        while (cursor < len) {
            const end = Math.min(len, cursor + dashLen);
            if (end - cursor > 0.08) {
                this.addGroundRibbon(
                    this.lines,
                    ax + ux * cursor, az + uz * cursor,
                    ax + ux * end, az + uz * end,
                    halfW, r, g, b, a, r, g, b, a, lift, 1.8,
                );
            }
            cursor += period;
        }
    }

    /** Fill an oriented ground rectangle subdivided to conform over hills and ridges. */
    private addFilledRect(
        cx: number, cz: number,
        fx: number, fz: number, rx: number, rz: number,
        halfW: number, halfD: number,
        r: number, g: number, b: number, a: number,
        lift = -0.02,
    ) {
        const nx = Math.max(2, Math.min(12, Math.ceil((halfW * 2) / 3.5)));
        const nz = Math.max(1, Math.min(6, Math.ceil((halfD * 2) / 3.5)));

        const pt = (u: number, v: number) => {
            const lat = (u * 2 - 1) * halfW;
            const dep = (v * 2 - 1) * halfD;
            const wx = cx + rx * lat + fx * dep;
            const wz = cz + rz * lat + fz * dep;
            return { x: wx, y: this.sampleY(wx, wz, lift), z: wz };
        };

        for (let ix = 0; ix < nx; ix++) {
            const u0 = ix / nx, u1 = (ix + 1) / nx;
            for (let iz = 0; iz < nz; iz++) {
                const v0 = iz / nz, v1 = (iz + 1) / nz;
                const p1 = pt(u0, v0), p2 = pt(u1, v0), p3 = pt(u1, v1), p4 = pt(u0, v1);
                this.fills.pushQuad(
                    p1.x, p1.y, p1.z, r, g, b, a,
                    p2.x, p2.y, p2.z, r, g, b, a,
                    p3.x, p3.y, p3.z, r, g, b, a,
                    p4.x, p4.y, p4.z, r, g, b, a,
                );
            }
        }
    }

    /** Draw a ground triangle chevron pointing along (fx, fz) at base center (bx, bz). */
    private addFacingArrowhead(
        bx: number, bz: number, fx: number, fz: number, rx: number, rz: number,
        baseHalfW: number, length: number,
        r: number, g: number, b: number, a: number,
        lift = 0.02,
    ) {
        const tipX = bx + fx * length, tipZ = bz + fz * length;
        const leftX = bx - rx * baseHalfW, leftZ = bz - rz * baseHalfW;
        const rightX = bx + rx * baseHalfW, rightZ = bz + rz * baseHalfW;
        this.lines.pushTri(
            leftX, this.sampleY(leftX, leftZ, lift), leftZ, r, g, b, a,
            rightX, this.sampleY(rightX, rightZ, lift), rightZ, r, g, b, a,
            tipX, this.sampleY(tipX, tipZ, lift), tipZ, r, g, b, Math.min(1, a * 1.1),
        );
    }

    /** Draw a complete battalion/unit ground frame: subtle glow border + crisp frame + corner brackets + front chevron. */
    private drawTacticalFrame(
        simX: number, simY: number, heading: number,
        widthPx: number, depthPx: number,
        r: number, g: number, b: number, alpha: number,
        options: {
            dashed?: boolean;
            corners?: boolean;
            chevron?: boolean;
            glow?: boolean;
            fillAlpha?: number;
            lineWidth?: number;
        } = {},
    ) {
        const cx = toX(simX), cz = toZ(simY);
        const fx = Math.cos(heading), fz = Math.sin(heading);
        const rx = -fz, rz = fx;
        const halfW = Math.max(0.75, widthPx * SCALE * 0.5);
        const halfD = Math.max(0.65, depthPx * SCALE * 0.5);

        if (options.fillAlpha && options.fillAlpha > 0.005) {
            this.addFilledRect(cx, cz, fx, fz, rx, rz, halfW, halfD, r, g, b, options.fillAlpha, -0.02);
        }

        const c00x = cx - rx * halfW - fx * halfD, c00z = cz - rz * halfW - fz * halfD;
        const c10x = cx + rx * halfW - fx * halfD, c10z = cz + rz * halfW - fz * halfD;
        const c11x = cx + rx * halfW + fx * halfD, c11z = cz + rz * halfW + fz * halfD;
        const c01x = cx - rx * halfW + fx * halfD, c01z = cz - rz * halfW + fz * halfD;

        const lw = options.lineWidth ?? 0.11;
        if (options.glow) {
            const ga = alpha * 0.28;
            const gw = lw * 2.7;
            this.addGroundRibbon(this.lines, c00x, c00z, c10x, c10z, gw, r, g, b, ga, r, g, b, ga, -0.005);
            this.addGroundRibbon(this.lines, c10x, c10z, c11x, c11z, gw, r, g, b, ga, r, g, b, ga, -0.005);
            this.addGroundRibbon(this.lines, c11x, c11z, c01x, c01z, gw, r, g, b, ga, r, g, b, ga, -0.005);
            this.addGroundRibbon(this.lines, c01x, c01z, c00x, c00z, gw, r, g, b, ga, r, g, b, ga, -0.005);
        }

        if (options.dashed) {
            this.addDashedRibbon(c00x, c00z, c10x, c10z, lw * 0.85, 0.55, 0.45, r, g, b, alpha, 0.01);
            this.addDashedRibbon(c10x, c10z, c11x, c11z, lw * 0.85, 0.55, 0.45, r, g, b, alpha, 0.01);
            this.addDashedRibbon(c11x, c11z, c01x, c01z, lw * 0.85, 0.55, 0.45, r, g, b, alpha, 0.01);
            this.addDashedRibbon(c01x, c01z, c00x, c00z, lw * 0.85, 0.55, 0.45, r, g, b, alpha, 0.01);
        } else {
            this.addGroundRibbon(this.lines, c00x, c00z, c10x, c10z, lw, r, g, b, alpha, r, g, b, alpha, 0.01);
            this.addGroundRibbon(this.lines, c10x, c10z, c11x, c11z, lw, r, g, b, alpha, r, g, b, alpha, 0.01);
            this.addGroundRibbon(this.lines, c11x, c11z, c01x, c01z, lw, r, g, b, alpha, r, g, b, alpha, 0.01);
            this.addGroundRibbon(this.lines, c01x, c01z, c00x, c00z, lw, r, g, b, alpha, r, g, b, alpha, 0.01);
        }

        // L-shaped corner brass brackets
        if (options.corners) {
            const br = Math.min(0.42, halfW * 0.48);
            const bd = Math.min(0.42, halfD * 0.48);
            const bw = lw * 1.95;
            const cr = Math.min(1, r * 1.12), cg = Math.min(1, g * 1.12), cb = Math.min(1, b * 1.12);
            const ca = Math.min(1, alpha * 1.15);
            const corners: Array<[number, number, number, number]> = [
                [c00x, c00z, 1, 1],
                [c10x, c10z, -1, 1],
                [c11x, c11z, -1, -1],
                [c01x, c01z, 1, -1],
            ];
            for (const [px, pz, sr, sf] of corners) {
                this.addGroundRibbon(this.lines, px, pz, px + rx * sr * br, pz + rz * sr * br, bw, cr, cg, cb, ca, cr, cg, cb, ca, 0.02, 1.5);
                this.addGroundRibbon(this.lines, px, pz, px + fx * sf * bd, pz + fz * sf * bd, bw, cr, cg, cb, ca, cr, cg, cb, ca, 0.02, 1.5);
            }
        }

        // Front center orientation triangle badge
        if (options.chevron) {
            const frontX = cx + fx * (halfD + 0.08);
            const frontZ = cz + fz * (halfD + 0.08);
            const tipLen = Math.min(1.05, Math.max(0.55, halfD * 0.55));
            const baseHW = Math.min(0.65, Math.max(0.36, halfW * 0.25));
            this.addFacingArrowhead(
                frontX, frontZ, fx, fz, rx, rz, baseHW, tipLen,
                Math.min(1, r * 1.14), Math.min(1, g * 1.12), Math.min(1, b * 1.1), Math.min(1, alpha * 1.15), 0.025,
            );
        }
    }

    /** Draw a soft-glow curved tactical attack arrow along the terrain. */
    private drawCurvedAttackArrow(
        fromX: number, fromY: number, toSimX: number, toSimY: number,
        charge: boolean, alpha: number, clockSec: number, zoomScale: number,
    ) {
        const ax = toX(fromX), az = toZ(fromY);
        const bx = toX(toSimX), bz = toZ(toSimY);
        const dx = bx - ax, dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len < 0.8) return;

        const ux = dx / len, uz = dz / len;
        const rx = -uz, rz = ux;
        // Slight lateral arc so arrows curve smoothly instead of harsh ruler straight lines
        const bow = Math.min(len * 0.14, charge ? 4.5 : 6.4);
        const midX = (ax + bx) * 0.5 + rx * bow;
        const midZ = (az + bz) * 0.5 + rz * bow;

        const segs = Math.max(8, Math.min(30, Math.ceil(len / 2.2)));
        const headLen = Math.min(len * 0.28, (charge ? 2.9 : 2.5) * zoomScale);
        const bodyStopT = Math.max(0.55, 1 - headLen / len);

        // Quadratic Bezier evaluation
        const bez = (t: number) => {
            const u = 1 - t;
            return {
                x: u * u * ax + 2 * u * t * midX + t * t * bx,
                z: u * u * az + 2 * u * t * midZ + t * t * bz,
            };
        };

        const pulse = 0.90 + 0.10 * Math.sin(clockSec * 5.2);
        const baseW = (charge ? 0.44 : 0.36) * zoomScale;
        // Deep crimson tail -> radiant scarlet -> bright gold-red tip (sRGB values decoded in shader)
        const tailR = 0.54, tailG = 0.06, tailB = 0.07;
        const tipR = 1.08, tipG = charge ? 0.64 : 0.40, tipB = charge ? 0.16 : 0.10;

        for (let i = 0; i < segs; i++) {
            const t0 = (i / segs) * bodyStopT;
            const t1 = ((i + 1) / segs) * bodyStopT;
            const p0 = bez(t0), p1 = bez(t1);
            const s0 = t0 / bodyStopT, s1 = t1 / bodyStopT;

            const r0 = tailR + (tipR - tailR) * s0;
            const g0 = tailG + (tipG - tailG) * s0;
            const b0 = tailB + (tipB - tailB) * s0;
            const a0 = alpha * (0.55 + 0.45 * s0) * pulse;

            const r1 = tailR + (tipR - tailR) * s1;
            const g1 = tailG + (tipG - tailG) * s1;
            const b1 = tailB + (tipB - tailB) * s1;
            const a1 = alpha * (0.55 + 0.45 * s1) * pulse;

            // Soft crimson outer aura + crisp bright core ribbon
            this.addGroundRibbon(this.lines, p0.x, p0.z, p1.x, p1.z, baseW * 1.95, 0.28, 0.03, 0.03, a0 * 0.42, 0.45, 0.08, 0.04, a1 * 0.42, 0.015, 2.0);
            this.addGroundRibbon(this.lines, p0.x, p0.z, p1.x, p1.z, baseW * (0.76 + 0.38 * s1), r0, g0, b0, a0, r1, g1, b1, a1, 0.035, 2.0);
        }

        // Sharp wide arrow head at target end
        const basePt = bez(bodyStopT);
        const tipPt = { x: bx, z: bz };
        const hdx = tipPt.x - basePt.x, hdz = tipPt.z - basePt.z;
        const hlen = Math.hypot(hdx, hdz) || 1;
        const hfx = hdx / hlen, hfz = hdz / hlen;
        const hrx = -hfz, hrz = hfx;
        const headHalfW = baseW * 3.4;
        this.addFacingArrowhead(basePt.x, basePt.z, hfx, hfz, hrx, hrz, headHalfW * 1.32, hlen * 1.12, 0.45, 0.06, 0.04, alpha * 0.48 * pulse, 0.02);
        this.addFacingArrowhead(basePt.x, basePt.z, hfx, hfz, hrx, hrz, headHalfW, hlen, tipR, Math.min(1.1, tipG + 0.22), Math.min(1, tipB + 0.14), alpha * pulse, 0.042);
    }

    /** Populate InstancedMesh soldier rank dots for drag-line or sandbox ghost previews. */
    private appendGhostDots(g: OverlayGhostFormation, dotCount: { n: number }, totalBudgetDots: number) {
        const ranks = Math.max(1, g.ranks);
        const files = Math.max(1, g.files);
        const cx = toX(g.x), cz = toZ(g.y);
        const fx = Math.cos(g.facing), fz = Math.sin(g.facing);
        const rx = -fz, rz = fx;
        const halfW = Math.max(0.55, g.width * SCALE * 0.5);
        const halfD = Math.max(0.45, g.depth * SCALE * 0.5);

        // Keep exact rank count visible while subsampling files only if > 4096 total dots
        const rawTotal = ranks * files;
        const stride = totalBudgetDots > MAX_DOT_INSTANCES ? Math.ceil(totalBudgetDots / MAX_DOT_INSTANCES) : 1;
        const drawFiles = Math.max(1, Math.min(files, Math.ceil(files / stride)));

        if (g.sandboxMode === 'erase') {
            this.dotColor.setRGB(0.95, 0.36, 0.30);
        } else if (g.sandboxMode) {
            if (g.faction === 0) this.dotColor.setRGB(0.58, 0.80, 1.0);
            else this.dotColor.setRGB(1.0, 0.58, 0.48);
        } else {
            this.dotColor.setRGB(0.95, 0.79, 0.36);
        }

        const usableHalfW = Math.max(0.15, halfW - 0.3);
        const rankSpan = Math.max(0, (ranks - 1) * 0.82);
        const clampedRankSpan = Math.max(rankSpan * 0.85, Math.min(halfD * 1.6, rankSpan));

        for (let r = 0; r < ranks; r++) {
            const dep = ranks === 1 ? 0 : (0.5 - r / (ranks - 1)) * clampedRankSpan;
            for (let f = 0; f < drawFiles; f++) {
                if (dotCount.n >= MAX_DOT_INSTANCES || dotCount.n >= rawTotal + 4096) return;
                const lat = drawFiles === 1 ? 0 : (f / (drawFiles - 1) * 2 - 1) * usableHalfW;
                const wx = cx + rx * lat + fx * dep;
                const wz = cz + rz * lat + fz * dep;
                const wy = this.sampleY(wx, wz, 0.045);

                this.dummy.position.set(wx, wy, wz);
                this.dummy.rotation.set(0, -g.facing, 0);
                this.dummy.scale.setScalar(1);
                this.dummy.updateMatrix();
                this.dots.setMatrixAt(dotCount.n, this.dummy.matrix);
                this.dots.setColorAt(dotCount.n, this.dotColor);
                dotCount.n++;
            }
        }
    }

    /** Append Total War-style per-soldier ground foot rings for a planned formation (right-drag ghost or move destination). */
    private appendFormationRings(
        simX: number, simY: number, facing: number, width: number, depth: number,
        ranksIn: number, filesIn: number, baseRadius: number,
        r: number, g: number, b: number, a: number,
        ringScale: number,
        anchorArr: Float32Array, colorArr: Float32Array,
        ringCount: { n: number },
        totalEstimated: number,
    ) {
        const remaining = MAX_SOLDIER_RINGS - ringCount.n;
        if (remaining <= 0) return;

        const ranks = Math.max(1, Math.min(8, Math.round(ranksIn)));
        const files = Math.max(1, Math.round(filesIn));
        const budget = Math.max(1, remaining);
        const stride = totalEstimated > budget ? Math.ceil(totalEstimated / budget) : 1;

        const cx = toX(simX), cz = toZ(simY);
        const fx = Math.cos(facing), fz = Math.sin(facing);
        const rx = -fz, rz = fx;
        const halfW = Math.max(0.55, width * SCALE * 0.5);
        const halfD = Math.max(0.45, depth * SCALE * 0.5);
        const radius = baseRadius * ringScale;

        for (let rank = 0; rank < ranks; rank++) {
            const v = ranks === 1 ? 0 : (rank / (ranks - 1) - 0.5) * 2;
            const dOff = -v * halfD * 0.86;
            for (let file = 0; file < files; file += stride) {
                if (ringCount.n >= MAX_SOLDIER_RINGS) return;
                const u = files === 1 ? 0 : (file / (files - 1) - 0.5) * 2;
                const wOff = u * halfW * 0.94;
                const wx = cx + rx * wOff + fx * dOff;
                const wz = cz + rz * wOff + fz * dOff;
                const wy = this.sampleY(wx, wz, 0.03);
                const o = ringCount.n * 4;
                anchorArr[o] = wx;
                anchorArr[o + 1] = wy;
                anchorArr[o + 2] = wz;
                anchorArr[o + 3] = radius;
                colorArr[o] = r;
                colorArr[o + 1] = g;
                colorArr[o + 2] = b;
                colorArr[o + 3] = a;
                ringCount.n++;
            }
        }
    }

    private segmentsIntersect(
        ax: number, ay: number, bx: number, by: number,
        cx: number, cy: number, dx: number, dy: number,
    ): boolean {
        const ccw = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
            (ry - py) * (qx - px) - (qy - py) * (rx - px);
        const d1 = ccw(ax, ay, bx, by, cx, cy);
        const d2 = ccw(ax, ay, bx, by, dx, dy);
        const d3 = ccw(cx, cy, dx, dy, ax, ay);
        const d4 = ccw(cx, cy, dx, dy, bx, by);
        return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
    }

    /** Compute terrain move path waypoints; if crossing the river, route smoothly over the nearest bridge/ford. */
    private resolveMoveRoute(
        fromX: number, fromY: number, toSimX: number, toSimY: number,
        explicitWaypoints?: ReadonlyArray<{ x: number; y: number }>,
    ): { pts: Array<{ x: number; y: number }>; bridgeNode: { x: number; y: number } | null } {
        if (explicitWaypoints && explicitWaypoints.length > 0) {
            return {
                pts: [{ x: fromX, y: fromY }, ...explicitWaypoints, { x: toSimX, y: toSimY }],
                bridgeNode: null,
            };
        }

        const l = this.activeLayout();
        const riverPts = l.river.points;
        if (riverPts.length < 2 || l.river.width <= 0 || !l.bridges.length) {
            return { pts: [{ x: fromX, y: fromY }, { x: toSimX, y: toSimY }], bridgeNode: null };
        }

        let crossesRiver = false;
        for (let i = 1; i < riverPts.length; i++) {
            const r0 = riverPts[i - 1];
            const r1 = riverPts[i];
            if (this.segmentsIntersect(fromX, fromY, toSimX, toSimY, r0.x, r0.y, r1.x, r1.y)) {
                crossesRiver = true;
                break;
            }
        }
        if (!crossesRiver) {
            return { pts: [{ x: fromX, y: fromY }, { x: toSimX, y: toSimY }], bridgeNode: null };
        }

        // Prefer stone bridges slightly over fords when computing shortest detour
        let bestBridge = l.bridges[0];
        let bestCost = Infinity;
        for (const br of l.bridges) {
            const dist = Math.hypot(fromX - br.x, fromY - br.y) + Math.hypot(br.x - toSimX, br.y - toSimY);
            const cost = dist * (br.kind === 'bridge' ? 0.90 : 1.0);
            if (cost < bestCost) {
                bestCost = cost;
                bestBridge = br;
            }
        }

        // Align entry/exit guide points perpendicular to the local river tangent so path traverses bridge deck cleanly
        let bestD2 = Infinity;
        let rTx = 0;
        let rTy = 1;
        for (let i = 1; i < riverPts.length; i++) {
            const a = riverPts[i - 1];
            const b = riverPts[i];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const len2 = dx * dx + dy * dy;
            if (len2 < 1e-4) continue;
            const t = Math.max(0, Math.min(1, ((bestBridge.x - a.x) * dx + (bestBridge.y - a.y) * dy) / len2));
            const px = a.x + dx * t - bestBridge.x;
            const py = a.y + dy * t - bestBridge.y;
            const d2 = px * px + py * py;
            if (d2 < bestD2) {
                bestD2 = d2;
                const len = Math.sqrt(len2);
                rTx = dx / len;
                rTy = dy / len;
            }
        }
        let nx = rTy;
        let ny = -rTx;
        // Orient normal from start side toward destination side
        if ((toSimX - fromX) * nx + (toSimY - fromY) * ny < 0) {
            nx = -nx;
            ny = -ny;
        }
        const span = Math.max(l.river.width * 0.65, bestBridge.w * 0.55);
        const entry = { x: bestBridge.x - nx * span, y: bestBridge.y - ny * span };
        const exit = { x: bestBridge.x + nx * span, y: bestBridge.y + ny * span };

        const pts: Array<{ x: number; y: number }> = [{ x: fromX, y: fromY }];
        if (Math.hypot(fromX - bestBridge.x, fromY - bestBridge.y) > span * 1.35) pts.push(entry);
        pts.push({ x: bestBridge.x, y: bestBridge.y });
        if (Math.hypot(toSimX - bestBridge.x, toSimY - bestBridge.y) > span * 1.35) pts.push(exit);
        pts.push({ x: toSimX, y: toSimY });

        return { pts, bridgeNode: { x: bestBridge.x, y: bestBridge.y } };
    }

    /** Draw a subtle engraved brass diamond marker (e.g., bridge crossing waypoint). */
    private drawBridgeWaypointDiamond(simX: number, simY: number, r: number, g: number, b: number, alpha: number, zoomScale: number) {
        const cx = toX(simX);
        const cz = toZ(simY);
        const rad = 0.72 * zoomScale;
        const pts: Array<[number, number]> = [
            [cx, cz - rad],
            [cx + rad, cz],
            [cx, cz + rad],
            [cx - rad, cz],
        ];
        for (let i = 0; i < 4; i++) {
            const [x0, z0] = pts[i];
            const [x1, z1] = pts[(i + 1) % 4];
            this.addGroundRibbon(this.lines, x0, z0, x1, z1, 0.16 * zoomScale, 0.18, 0.13, 0.07, alpha * 0.75, 0.18, 0.13, 0.07, alpha * 0.75, 0.014, 1.5);
            this.addGroundRibbon(this.lines, x0, z0, x1, z1, 0.09 * zoomScale, r, g, b, alpha, r, g, b, alpha, 0.024, 1.5);
        }
    }

    private drawFullFrontageSector(
        cx: number,
        cz: number,
        heading: number,
        halfFrontW: number,
        maxR: number,
        canR: number,
        halfAngleRad: number,
        opts: {
            isMusket: boolean;
            preview: boolean;
            limbered: boolean;
            steps: number;
            zoomScale: number;
            alphaScale?: number;
            drawBaseLine?: boolean;
        },
    ) {
        const { isMusket, preview, limbered, steps, zoomScale } = opts;
        const alphaScale = opts.alphaScale ?? 1;
        const hasCanister = canR > 0.05;
        const startA = heading - halfAngleRad;
        const endA = heading + halfAngleRad;
        const showArtilleryThreeBand = !isMusket && hasCanister && maxR > canR * 1.45;
        const shellR = showArtilleryThreeBand ? canR + (maxR - canR) * 0.45 : canR + (maxR - canR) * 0.5;

        // Lateral (right) axis perpendicular to heading: (-sin H, cos H)
        // Left flank L = C - perp * halfW aligns with startA = heading - halfAngleRad (outward flare, zero crossing)
        // Right flank R = C + perp * halfW aligns with endA = heading + halfAngleRad
        const perpX = -Math.sin(heading);
        const perpZ = Math.cos(heading);
        const lx = cx - perpX * halfFrontW;
        const lz = cz - perpZ * halfFrontW;
        const rx = cx + perpX * halfFrontW;
        const rz = cz + perpZ * halfFrontW;

        // 19 世纪铜版蚀刻色板：复古暖金 / 羊皮纸金 / 赤铜琥珀 / 暗绯红
        const outerR = isMusket ? (preview ? 0.90 : 0.84) : (preview ? 0.93 : 0.86);
        const outerG = isMusket ? (preview ? 0.78 : 0.72) : (preview ? 0.81 : 0.73);
        const outerB = isMusket ? (preview ? 0.48 : 0.44) : (preview ? 0.46 : 0.39);
        const outerFillA = (limbered ? 0.032 : isMusket ? (preview ? 0.115 : 0.068) : (preview ? 0.125 : 0.076)) * alphaScale;
        const outerLineA = (limbered ? 0.44 : isMusket ? (preview ? 0.88 : 0.66) : (preview ? 0.92 : 0.74)) * Math.min(1, alphaScale + 0.12);

        // 中段榴弹 / 破片有效区（炮兵三段弹种专属：复古赤铜琥珀）
        const shellRCol = preview ? 0.88 : 0.82;
        const shellGCol = preview ? 0.56 : 0.49;
        const shellBCol = preview ? 0.24 : 0.21;
        const shellFillA = (limbered ? 0.038 : preview ? 0.16 : 0.105) * alphaScale;
        const shellLineA = (limbered ? 0.46 : preview ? 0.90 : 0.72) * Math.min(1, alphaScale + 0.12);

        // 近距霰弹 / 贴脸齐射致命区（低饱和暗绯红 / 干血红）
        const canRCol = preview ? 0.84 : 0.76;
        const canGCol = preview ? 0.22 : 0.19;
        const canBCol = preview ? 0.17 : 0.15;
        const canFillA = (limbered ? 0.045 : isMusket ? (preview ? 0.17 : 0.105) : (preview ? 0.22 : 0.145)) * alphaScale;
        const canLineA = (limbered ? 0.48 : isMusket ? (preview ? 0.90 : 0.72) : (preview ? 0.95 : 0.80)) * Math.min(1, alphaScale + 0.12);

        const lineW = (preview ? 0.155 : 0.115) * zoomScale;
        const inkBackA = (limbered ? 0.22 : preview ? 0.50 : 0.36) * Math.min(1, alphaScale + 0.1);

        // 侧翼铜版蚀刻边界射线：左翼自 L 沿 startA 展开，右翼自 R 沿 endA 展开
        const flankRays: ReadonlyArray<[number, number, number]> = [
            [lx, lz, startA],
            [rx, rz, endA],
        ];
        for (const [sx, sz, ang] of flankRays) {
            const ex = sx + Math.cos(ang) * maxR;
            const ez = sz + Math.sin(ang) * maxR;
            if (limbered) {
                this.addDashedRibbon(sx, sz, ex, ez, lineW, 1.8, 1.3, outerR, outerG, outerB, outerLineA, 0.014);
            } else {
                this.addGroundRibbon(
                    this.lines, sx, sz, ex, ez, lineW * 1.85,
                    0.16, 0.11, 0.06, inkBackA * 0.75,
                    0.16, 0.11, 0.06, inkBackA * 0.35,
                    0.008, 3.0,
                );
                this.addGroundRibbon(
                    this.lines, sx, sz, ex, ez, lineW,
                    outerR, outerG, outerB, outerLineA * 0.92,
                    outerR, outerG, outerB, outerLineA * 0.62,
                    0.015, 3.0,
                );
            }
        }

        // 正面展开基线（连接左翼 L 与右翼 R，清晰锚定全宽射界底边）
        if (opts.drawBaseLine !== false && halfFrontW > 0.22) {
            if (limbered) {
                this.addDashedRibbon(lx, lz, rx, rz, lineW * 0.82, 1.2, 0.9, outerR, outerG, outerB, outerLineA * 0.75, 0.014);
            } else {
                this.addGroundRibbon(
                    this.lines, lx, lz, rx, rz, lineW * 1.55,
                    0.16, 0.11, 0.06, inkBackA * 0.62,
                    0.16, 0.11, 0.06, inkBackA * 0.62,
                    0.009, 2.5,
                );
                this.addGroundRibbon(
                    this.lines, lx, lz, rx, rz, lineW * 0.85,
                    outerR, outerG, outerB, outerLineA * 0.82,
                    outerR, outerG, outerB, outerLineA * 0.82,
                    0.016, 2.5,
                );
            }
        }

        // 全正面圆角梯形扇区采样：P(t, r) = lerp(L, R, t) + ray(lerp(startA, endA, t)) * r
        // 从左翼射线平滑过渡至右翼射线，无折角且全程严格保持真实射程 r
        const basePts: Array<{ x: number; y: number; z: number; a: number }> = [];
        const canPts: Array<{ x: number; y: number; z: number; a: number }> | null = hasCanister ? [] : null;
        const midPts: Array<{ x: number; y: number; z: number; a: number }> = [];
        const maxPts: Array<{ x: number; y: number; z: number; a: number }> = [];

        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const bx = lx + (rx - lx) * t;
            const bz = lz + (rz - lz) * t;
            const a = startA + (endA - startA) * t;
            const ca = Math.cos(a);
            const sa = Math.sin(a);

            basePts.push({ x: bx, y: this.sampleY(bx, bz, 0.01), z: bz, a });
            if (canPts) {
                const kx = bx + ca * canR;
                const kz = bz + sa * canR;
                canPts.push({ x: kx, y: this.sampleY(kx, kz, 0.01), z: kz, a });
            }
            const mx = bx + ca * shellR;
            const mz = bz + sa * shellR;
            midPts.push({ x: mx, y: this.sampleY(mx, mz, 0.01), z: mz, a });
            const ox = bx + ca * maxR;
            const oz = bz + sa * maxR;
            maxPts.push({ x: ox, y: this.sampleY(ox, oz, 0.01), z: oz, a });
        }

        for (let i = 0; i < steps; i++) {
            const b0 = basePts[i], b1 = basePts[i + 1];
            const m0 = midPts[i], m1 = midPts[i + 1];
            const o0 = maxPts[i], o1 = maxPts[i + 1];

            if (canPts) {
                const c0 = canPts[i], c1 = canPts[i + 1];

                // 1) 近距暗绯红霰弹 / 贴脸齐射致命带（全正面展开）
                this.fills.pushQuad(
                    b0.x, b0.y, b0.z, canRCol, canGCol, canBCol, canFillA * 1.12,
                    b1.x, b1.y, b1.z, canRCol, canGCol, canBCol, canFillA * 1.12,
                    c1.x, c1.y, c1.z, canRCol, canGCol, canBCol, canFillA * 0.72,
                    c0.x, c0.y, c0.z, canRCol, canGCol, canBCol, canFillA * 0.72,
                );

                // 2) 中段：炮兵为赤铜琥珀榴弹有效区，步兵为暖金中段衰减带
                const midFillR = showArtilleryThreeBand ? shellRCol : outerR;
                const midFillG = showArtilleryThreeBand ? shellGCol : outerG;
                const midFillB = showArtilleryThreeBand ? shellBCol : outerB;
                const midFillA = showArtilleryThreeBand ? shellFillA : outerFillA;

                this.fills.pushQuad(
                    c0.x, c0.y, c0.z, midFillR, midFillG, midFillB, midFillA * 1.06,
                    c1.x, c1.y, c1.z, midFillR, midFillG, midFillB, midFillA * 1.06,
                    m1.x, m1.y, m1.z, midFillR, midFillG, midFillB, midFillA * 0.84,
                    m0.x, m0.y, m0.z, midFillR, midFillG, midFillB, midFillA * 0.84,
                );

                // 3) 远段：复古暖金实心弹 / 远距齐射射界
                this.fills.pushQuad(
                    m0.x, m0.y, m0.z, outerR, outerG, outerB, outerFillA * 0.94,
                    m1.x, m1.y, m1.z, outerR, outerG, outerB, outerFillA * 0.94,
                    o1.x, o1.y, o1.z, outerR, outerG, outerB, outerFillA * 0.40,
                    o0.x, o0.y, o0.z, outerR, outerG, outerB, outerFillA * 0.40,
                );

                // 近距霰弹 / 贴脸致命区暗绯弧线（带深褐蚀刻底边）
                this.addGroundRibbon(
                    this.lines, c0.x, c0.z, c1.x, c1.z, lineW * 1.75,
                    0.18, 0.05, 0.04, inkBackA * 0.8,
                    0.18, 0.05, 0.04, inkBackA * 0.8,
                    0.012, 2.0,
                );
                this.addGroundRibbon(
                    this.lines, c0.x, c0.z, c1.x, c1.z, lineW * 1.05,
                    canRCol, canGCol, canBCol, canLineA,
                    canRCol, canGCol, canBCol, canLineA,
                    0.019, 2.0,
                );

                // 炮兵三段中距榴弹分界弧
                if (showArtilleryThreeBand && (!limbered || i % 2 === 0)) {
                    this.addGroundRibbon(
                        this.lines, m0.x, m0.z, m1.x, m1.z, lineW * 0.88,
                        shellRCol, shellGCol, shellBCol, shellLineA * 0.88,
                        shellRCol, shellGCol, shellBCol, shellLineA * 0.88,
                        0.017, 2.0,
                    );
                }
            } else {
                // 无近距致命带时绘制复古暖金全正面扇区
                this.fills.pushQuad(
                    b0.x, b0.y, b0.z, outerR, outerG, outerB, outerFillA * 1.04,
                    b1.x, b1.y, b1.z, outerR, outerG, outerB, outerFillA * 1.04,
                    m1.x, m1.y, m1.z, outerR, outerG, outerB, outerFillA * 0.86,
                    m0.x, m0.y, m0.z, outerR, outerG, outerB, outerFillA * 0.86,
                );
                this.fills.pushQuad(
                    m0.x, m0.y, m0.z, outerR, outerG, outerB, outerFillA * 0.86,
                    m1.x, m1.y, m1.z, outerR, outerG, outerB, outerFillA * 0.86,
                    o1.x, o1.y, o1.z, outerR, outerG, outerB, outerFillA * 0.38,
                    o0.x, o0.y, o0.z, outerR, outerG, outerB, outerFillA * 0.38,
                );
            }

            // 远距最大射程蚀刻外弧
            if (limbered) {
                if (i % 2 === 0) {
                    this.addGroundRibbon(
                        this.lines, o0.x, o0.z, o1.x, o1.z, lineW,
                        outerR, outerG, outerB, outerLineA,
                        outerR, outerG, outerB, outerLineA,
                        0.016, 2.0,
                    );
                }
            } else {
                this.addGroundRibbon(
                    this.lines, o0.x, o0.z, o1.x, o1.z, lineW * 1.75,
                    0.16, 0.11, 0.06, inkBackA * 0.72,
                    0.16, 0.11, 0.06, inkBackA * 0.72,
                    0.010, 2.0,
                );
                this.addGroundRibbon(
                    this.lines, o0.x, o0.z, o1.x, o1.z, lineW,
                    outerR, outerG, outerB, outerLineA,
                    outerR, outerG, outerB, outerLineA,
                    0.017, 2.0,
                );
                // 古典铜版测绘分度短刻度（外弧向内蚀刻小刻度）
                if (i > 0 && i % 4 === 0) {
                    const tickLen = Math.min(1.8 * zoomScale, maxR * 0.045);
                    const tx = o0.x - Math.cos(o0.a) * tickLen;
                    const tz = o0.z - Math.sin(o0.a) * tickLen;
                    this.addGroundRibbon(
                        this.lines, o0.x, o0.z, tx, tz, lineW * 0.72,
                        outerR, outerG, outerB, outerLineA * 0.82,
                        outerR, outerG, outerB, outerLineA * 0.35,
                        0.017, 1.5,
                    );
                }
            }
        }
    }

    /** Draw subtle 360° skirmisher range envelope ring (antique parchment/brass dashed perimeter + soft edge wash). */
    private drawSkirmishRing360(
        cx: number,
        cz: number,
        maxR: number,
        canR: number,
        preview: boolean,
        zoomScale: number,
    ) {
        const segs = 36;
        const innerWashR = maxR * 0.78;
        const ringR = preview ? 0.90 : 0.84;
        const ringG = preview ? 0.78 : 0.72;
        const ringB = preview ? 0.48 : 0.44;
        const washInnerA = preview ? 0.012 : 0.008;
        const washOuterA = preview ? 0.056 : 0.036;
        const lineA = preview ? 0.72 : 0.50;
        const inkA = preview ? 0.36 : 0.24;
        const lineW = (preview ? 0.125 : 0.095) * zoomScale;

        const outPts: Array<{ x: number; y: number; z: number }> = [];
        const inPts: Array<{ x: number; y: number; z: number }> = [];
        const canPts: Array<{ x: number; y: number; z: number }> | null = canR > 0.05 ? [] : null;
        for (let i = 0; i <= segs; i++) {
            const a = (i / segs) * Math.PI * 2;
            const ca = Math.cos(a);
            const sa = Math.sin(a);
            const ox = cx + ca * maxR;
            const oz = cz + sa * maxR;
            outPts.push({ x: ox, y: this.sampleY(ox, oz, 0.006), z: oz });
            const ix = cx + ca * innerWashR;
            const iz = cz + sa * innerWashR;
            inPts.push({ x: ix, y: this.sampleY(ix, iz, 0.006), z: iz });
            if (canPts) {
                const kx = cx + ca * canR;
                const kz = cz + sa * canR;
                canPts.push({ x: kx, y: this.sampleY(kx, kz, 0.006), z: kz });
            }
        }

        for (let i = 0; i < segs; i++) {
            const o0 = outPts[i], o1 = outPts[i + 1];
            const n0 = inPts[i], n1 = inPts[i + 1];
            this.fills.pushQuad(
                n0.x, n0.y, n0.z, ringR, ringG, ringB, washInnerA,
                n1.x, n1.y, n1.z, ringR, ringG, ringB, washInnerA,
                o1.x, o1.y, o1.z, ringR, ringG, ringB, washOuterA,
                o0.x, o0.y, o0.z, ringR, ringG, ringB, washOuterA,
            );
            // Dashed antique-brass 360° perimeter ring (2 segments on, 1 gap)
            if (i % 3 !== 2) {
                this.addGroundRibbon(
                    this.lines, o0.x, o0.z, o1.x, o1.z, lineW * 1.65,
                    0.16, 0.11, 0.06, inkA,
                    0.16, 0.11, 0.06, inkA,
                    0.009, 2.5,
                );
                this.addGroundRibbon(
                    this.lines, o0.x, o0.z, o1.x, o1.z, lineW,
                    ringR, ringG, ringB, lineA,
                    ringR, ringG, ringB, lineA,
                    0.015, 2.5,
                );
            }
            if (canPts && i % 2 === 0) {
                const c0 = canPts[i], c1 = canPts[i + 1];
                this.addGroundRibbon(
                    this.lines, c0.x, c0.z, c1.x, c1.z, lineW * 0.72,
                    0.78, 0.22, 0.17, lineA * 0.56,
                    0.78, 0.22, 0.17, lineA * 0.56,
                    0.014, 2.5,
                );
            }
        }
    }

    private drawFireArc(arc: OverlayFireArc, zoomScale: number) {
        const cx = toX(arc.x);
        const cz = toZ(arc.y);
        const maxR = arc.maxRange * SCALE;
        const hasCanister = arc.canisterRange > 0;
        const canR = hasCanister ? Math.min(maxR * 0.56, arc.canisterRange * SCALE) : 0;
        const preview = !!arc.preview;
        const limbered = !!arc.limbered;
        const isMusket = arc.style === 'musket';

        // 1) Hollow infantry square: 4 outward-facing full-frontage sectors from the 4 sides of the square
        if (arc.formation === 'square') {
            const sideHalfW = Math.max(0.85, (arc.frontWidth ?? 64) * SCALE * 0.5);
            const faceHalfAngle = 0.55;
            for (let k = 0; k < 4; k++) {
                const faceHeading = arc.heading + k * (Math.PI * 0.5);
                const fcx = cx + Math.cos(faceHeading) * sideHalfW;
                const fcz = cz + Math.sin(faceHeading) * sideHalfW;
                this.drawFullFrontageSector(fcx, fcz, faceHeading, sideHalfW, maxR, canR, faceHalfAngle, {
                    isMusket,
                    preview,
                    limbered,
                    steps: 12,
                    zoomScale,
                    alphaScale: 0.78,
                    drawBaseLine: true,
                });
            }
            return;
        }

        // 2) Skirmish formation: subtle 360° skirmisher range ring + highlighted wide forward full-frontage sector
        if (arc.formation === 'skirmish') {
            this.drawSkirmishRing360(cx, cz, maxR, canR, preview, zoomScale);
            const halfFrontW = Math.max(0.6, (arc.frontWidth ?? 120) * SCALE * 0.5);
            const wideHalfAngle = Math.max(arc.halfAngleRad, 0.58);
            this.drawFullFrontageSector(cx, cz, arc.heading, halfFrontW, maxR, canR, wideHalfAngle, {
                isMusket,
                preview,
                limbered,
                steps: 20,
                zoomScale,
                alphaScale: 1.05,
                drawBaseLine: true,
            });
            return;
        }

        // 3) Default (line / column / battery): Napoleon: Total War full-frontage wide firing fan
        const halfFrontW = Math.max(0, (arc.frontWidth ?? 0) * SCALE * 0.5);
        this.drawFullFrontageSector(cx, cz, arc.heading, halfFrontW, maxR, canR, arc.halfAngleRad, {
            isMusket,
            preview,
            limbered,
            steps: 22,
            zoomScale,
            alphaScale: 1.0,
            drawBaseLine: true,
        });
    }

    update(state: TacticalOverlayState, clockMs: number, cameraZoom = 180) {
        const clockSec = clockMs * 0.001;
        const zoomScale = Math.max(0.85, Math.min(1.85, cameraZoom / 165));
        this.fills.begin();
        this.lines.begin();

        // 1. Total War-style per-soldier terrain-hugging ground foot rings (no outer selection boxes)
        const markers = state.soldierMarkers ?? [];
        const ringScale = Math.max(0.92, Math.min(1.42, cameraZoom / 160));
        const enemyPulse = 0.78 + 0.22 * Math.sin(clockSec * 6.0);
        const anchorArr = this.ringAnchorAttr.array as Float32Array;
        const colorArr = this.ringColorAttr.array as Float32Array;
        const ringCount = { n: 0 };
        const liveCap = Math.min(markers.length, MAX_SOLDIER_RINGS);
        for (let i = 0; i < liveCap; i++) {
            const m = markers[i];
            const wx = toX(m.x);
            const wz = toZ(m.y);
            const wy = this.sampleY(wx, wz, 0.02);
            const o = ringCount.n * 4;
            anchorArr[o] = wx;
            anchorArr[o + 1] = wy;
            anchorArr[o + 2] = wz;
            anchorArr[o + 3] = m.radius * ringScale;
            if (m.tone === 'inspected') {
                colorArr[o] = 1.0; colorArr[o + 1] = 0.87; colorArr[o + 2] = 0.36; colorArr[o + 3] = 0.98;
            } else if (m.tone === 'selected') {
                colorArr[o] = 0.97; colorArr[o + 1] = 0.79; colorArr[o + 2] = 0.28; colorArr[o + 3] = 0.94;
            } else if (m.tone === 'hovered') {
                colorArr[o] = 0.98; colorArr[o + 1] = 0.84; colorArr[o + 2] = 0.44; colorArr[o + 3] = 0.64;
            } else if (m.tone === 'enemyTarget') {
                colorArr[o] = 0.98; colorArr[o + 1] = 0.20; colorArr[o + 2] = 0.15; colorArr[o + 3] = 0.96 * enemyPulse;
            } else {
                colorArr[o] = 0.94; colorArr[o + 1] = 0.28; colorArr[o + 2] = 0.22; colorArr[o + 3] = 0.70;
            }
            ringCount.n++;
        }

        // Estimate remaining planned rings (move destinations + right-drag / sandbox ghosts)
        const allGhosts: OverlayGhostFormation[] = [...state.ghosts];
        if (state.sandboxGhost) allGhosts.push(state.sandboxGhost);
        let totalPlannedRings = 0;
        for (const m of state.moveOrders) {
            if (m.alpha <= 0.02) continue;
            totalPlannedRings += Math.max(1, m.ranks ?? 3) * Math.max(1, m.files ?? Math.max(4, Math.round(m.width / 15)));
        }
        for (const g of allGhosts) {
            totalPlannedRings += Math.max(1, g.ranks) * Math.max(1, g.files);
        }

        // 2. Move orders: warm parchment-gold dashed polyline (auto-routed over bridge if crossing river) + per-soldier destination rings + direction arrow
        for (const m of state.moveOrders) {
            if (m.alpha <= 0.02) continue;
            const bx = toX(m.toX), bz = toZ(m.toY);
            const r = m.run ? 0.96 : 0.92, g = m.run ? 0.72 : 0.78, b = m.run ? 0.24 : 0.36;
            const route = this.resolveMoveRoute(m.fromX, m.fromY, m.toX, m.toY, m.waypoints);
            for (let i = 1; i < route.pts.length; i++) {
                const p0 = route.pts[i - 1];
                const p1 = route.pts[i];
                const sx0 = toX(p0.x), sz0 = toZ(p0.y);
                const sx1 = toX(p1.x), sz1 = toZ(p1.y);
                // 暗褐铜底托衬 + 暖羊皮纸金虚线，绿地水面皆清晰
                this.addDashedRibbon(sx0, sz0, sx1, sz1, 0.21 * zoomScale, 1.20, 0.72, 0.16, 0.11, 0.06, 0.52 * m.alpha, 0.008);
                this.addDashedRibbon(sx0, sz0, sx1, sz1, 0.13 * zoomScale, 1.15, 0.77, r, g, b, 0.92 * m.alpha, 0.016);
            }
            if (route.bridgeNode) {
                this.drawBridgeWaypointDiamond(route.bridgeNode.x, route.bridgeNode.y, r, g, b, 0.95 * m.alpha, zoomScale);
            }
            const destRanks = Math.max(1, m.ranks ?? 3);
            const destFiles = Math.max(1, m.files ?? Math.max(4, Math.round(m.width / 15)));
            this.appendFormationRings(
                m.toX, m.toY, m.facing, m.width, m.depth,
                destRanks, destFiles, m.radius ?? 0.34,
                r, g, b, 0.92 * m.alpha,
                ringScale * 1.05, anchorArr, colorArr, ringCount, totalPlannedRings,
            );
            // Forward direction arrow protruding from destination formation (with dark bronze backing)
            const fx = Math.cos(m.facing), fz = Math.sin(m.facing);
            const rx = -fz, rz = fx;
            const halfD = Math.max(0.65, m.depth * SCALE * 0.5);
            const sX = bx + fx * (halfD + 0.25), sZ = bz + fz * (halfD + 0.25);
            const eX = sX + fx * 2.2 * zoomScale, eZ = sZ + fz * 2.2 * zoomScale;
            this.addGroundRibbon(this.lines, sX, sZ, eX, eZ, 0.24 * zoomScale, 0.16, 0.11, 0.06, 0.62 * m.alpha, 0.16, 0.11, 0.06, 0.62 * m.alpha, 0.018, 1.5);
            this.addGroundRibbon(this.lines, sX, sZ, eX, eZ, 0.14 * zoomScale, r, g, b, 0.94 * m.alpha, r, g, b, 0.94 * m.alpha, 0.026, 1.5);
            this.addFacingArrowhead(eX, eZ, fx, fz, rx, rz, 0.72 * zoomScale, 1.18 * zoomScale, 0.16, 0.11, 0.06, 0.65 * m.alpha, 0.022);
            this.addFacingArrowhead(eX, eZ, fx, fz, rx, rz, 0.58 * zoomScale, 1.0 * zoomScale, r, g, b, 0.98 * m.alpha, 0.032);
        }

        // 3. Attack / charge curved glowing arrows
        for (const a of state.attackOrders) {
            if (a.alpha <= 0.02) continue;
            this.drawCurvedAttackArrow(a.fromX, a.fromY, a.toX, a.toY, a.charge, a.alpha, clockSec, zoomScale);
        }

        // 4. Right-drag formation ghosts & sandbox placement ghost: high-contrast vintage parchment-gold anchors + crisp front line & facing arrow
        for (const g of allGhosts) {
            let cr = 0.96, cg = 0.78, cb = 0.32, ca = 0.99;
            if (g.sandboxMode === 'erase') {
                cr = 0.88; cg = 0.26; cb = 0.22; ca = 0.96;
            } else if (g.sandboxMode) {
                if (g.valid === false) {
                    cr = 0.88; cg = 0.28; cb = 0.22; ca = 0.94;
                } else if (g.faction === 0) {
                    cr = 0.34; cg = 0.56; cb = 0.86; ca = 0.96;
                } else {
                    cr = 0.84; cg = 0.32; cb = 0.28; ca = 0.96;
                }
            }

            this.appendFormationRings(
                g.x, g.y, g.facing, g.width, g.depth,
                g.ranks, g.files, g.radius ?? 0.34,
                cr, cg, cb, ca,
                ringScale * 1.12, anchorArr, colorArr, ringCount, totalPlannedRings,
            );

            // 高对比复古羊皮纸金前锋基线 + 双层暗铜托底前锋朝向箭头（草地上清晰无比）
            const cx = toX(g.x), cz = toZ(g.y);
            const fx = Math.cos(g.facing), fz = Math.sin(g.facing);
            const rx = -fz, rz = fx;
            const halfW = Math.max(0.65, g.width * SCALE * 0.5);
            const halfD = Math.max(0.65, g.depth * SCALE * 0.5);
            const frontBaseX = cx + fx * (halfD + 0.22);
            const frontBaseZ = cz + fz * (halfD + 0.22);
            const leftX = frontBaseX - rx * halfW, leftZ = frontBaseZ - rz * halfW;
            const rightX = frontBaseX + rx * halfW, rightZ = frontBaseZ + rz * halfW;

            // 前锋横向基准线（暗褐铜底 + 暖羊皮纸金线 + 翼端短折耳）
            this.addGroundRibbon(this.lines, leftX, leftZ, rightX, rightZ, 0.20 * zoomScale, 0.15, 0.10, 0.05, 0.64, 0.15, 0.10, 0.05, 0.64, 0.018, 2.0);
            this.addGroundRibbon(this.lines, leftX, leftZ, rightX, rightZ, 0.105 * zoomScale, cr, cg, cb, 0.94, cr, cg, cb, 0.94, 0.028, 2.0);
            const wingBack = Math.min(0.85, halfD * 0.75);
            for (const [wx, wz] of [[leftX, leftZ], [rightX, rightZ]]) {
                this.addGroundRibbon(this.lines, wx, wz, wx - fx * wingBack, wz - fz * wingBack, 0.11 * zoomScale, cr, cg, cb, 0.88, cr, cg, cb, 0.55, 0.026, 1.5);
            }

            // 醒目双层前锋朝向箭头
            const sX = frontBaseX + fx * 0.12, sZ = frontBaseZ + fz * 0.12;
            const eX = sX + fx * 3.15 * zoomScale, eZ = sZ + fz * 3.15 * zoomScale;
            this.addGroundRibbon(this.lines, sX, sZ, eX, eZ, 0.28 * zoomScale, 0.15, 0.10, 0.05, 0.72, 0.15, 0.10, 0.05, 0.72, 0.022, 1.5);
            this.addGroundRibbon(this.lines, sX, sZ, eX, eZ, 0.16 * zoomScale, cr, cg, cb, 0.96, 0.98, 0.88, 0.56, 0.98, 0.032, 1.5);
            this.addFacingArrowhead(eX, eZ, fx, fz, rx, rz, 0.88 * zoomScale, 1.42 * zoomScale, 0.15, 0.10, 0.05, 0.75, 0.026);
            this.addFacingArrowhead(eX, eZ, fx, fz, rx, rz, 0.70 * zoomScale, 1.22 * zoomScale, 0.98, 0.89, 0.56, 0.99, 0.038);
        }

        // 5. Artillery range & firing arc sectors (roundshot max range + canister close-kill zone)
        if (state.fireArcs?.length) {
            for (const arc of state.fireArcs) {
                this.drawFireArc(arc, zoomScale);
            }
        }

        this.soldierRings.count = ringCount.n;
        this.soldierRings.visible = ringCount.n > 0;
        if (ringCount.n > 0) {
            this.ringAnchorAttr.needsUpdate = true;
            this.ringColorAttr.needsUpdate = true;
        }

        // Old solid ghost discs fully replaced by Total War hollow soldier foot rings
        this.dots.count = 0;
        this.dots.visible = false;

        this.fills.commit();
        this.lines.commit();
    }
}
