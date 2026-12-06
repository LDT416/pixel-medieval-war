import * as T from 'three';
import { box, finish, part, rod, turned } from './campaignMap3dTable';
import { sheet, type Atlas } from './campaignMap3dTerrain';
import { canvasTexture, computeFrontlineSegments, type MapFactionOwner } from './campaignMap3dTextures';
import type {
  ArmyUnit,
  LiveBattle,
  LiveTheaterEngine,
  TheaterFaction,
  TheaterSubFaction,
} from './liveTheater';

const ARMY_SCALE = 0.19;
const UP = new T.Vector3(0, 1, 0);

interface ArmyVisual {
  id: string;
  faction: TheaterFaction;
  root: T.Group;
  flagGroup: T.Group;
  innerRing: T.Mesh;
  innerMat: T.MeshBasicMaterial;
  outerHalo: { mesh: T.Mesh; mat: T.MeshBasicMaterial };
  worldPos: T.Vector3;
  initialized: boolean;
}

interface RouteVisual {
  group: T.Group;
  signature: string;
  lastBuildTime: number;
}

interface BattleVisual {
  id: string;
  root: T.Group;
  innerRing: T.Mesh;
  innerMat: T.MeshBasicMaterial;
  outerRing: T.Mesh;
  outerMat: T.MeshBasicMaterial;
  smoke: T.Points;
  hitTarget: T.Mesh;
  worldPos: T.Vector3;
}

interface TownRingVisual {
  nodeId: string;
  mesh: T.Mesh;
  mat: T.MeshBasicMaterial;
  owner: TheaterFaction;
}

interface OrderPulse {
  mesh: T.Mesh;
  mat: T.MeshBasicMaterial;
  age: number;
  duration: number;
}

function makeSmokeSprite(): T.Texture {
  const c = sheet(32, 32);
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(235,212,174,0.92)');
  g.addColorStop(0.38, 'rgba(204,142,88,0.58)');
  g.addColorStop(1, 'rgba(130,118,108,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  return canvasTexture(c);
}

function createArrowTip(mat: T.Material, size = 0.11): T.Mesh {
  const shape = new T.Shape();
  shape.moveTo(0, 1.55 * size);
  shape.lineTo(1.05 * size, -0.95 * size);
  shape.lineTo(0, -0.40 * size);
  shape.lineTo(-1.05 * size, -0.95 * size);
  shape.closePath();
  const geo = new T.ExtrudeGeometry(shape, {
    depth: 0.3 * size,
    bevelEnabled: false,
  });
  geo.center();
  const mesh = new T.Mesh(geo, mat);
  mesh.castShadow = true;
  return mesh;
}

function buildArmyTokenMesh(army: ArmyUnit): {
  root: T.Group;
  flagGroup: T.Group;
  innerRing: T.Mesh;
  innerMat: T.MeshBasicMaterial;
  outerHalo: { mesh: T.Mesh; mat: T.MeshBasicMaterial };
} {
  const root = new T.Group();
  root.scale.setScalar(ARMY_SCALE);
  root.userData.armyId = army.id;

  const isPlayer = army.isPlayer;
  const sub: TheaterSubFaction = army.subFaction;

  const metalMat = isPlayer
    ? finish('#E4C373', 0.54, 0.28)
    : sub === 'france'
      ? finish('#C2A362', 0.44, 0.4)
      : sub === 'prussia'
        ? finish('#A4ACB6', 0.48, 0.42)
        : finish('#BA9862', 0.4, 0.44);

  const discColor =
    sub === 'france' ? '#1E4C84' : sub === 'prussia' ? '#2A323F' : '#9B2B25';
  const discMat = finish(discColor, 0.16, 0.48);
  const coatMat = finish(
    sub === 'france' ? '#2C61A0' : sub === 'prussia' ? '#384150' : '#B9362E',
    0.1,
    0.64,
  );
  const accentMat = finish(
    isPlayer ? '#F2D27C' : sub === 'prussia' ? '#DCE2E9' : '#EFE3C8',
    0.22,
    0.52,
  );

  // Turned miniature pedestal
  turned(
    root,
    metalMat,
    [
      [0.58, 0],
      [0.62, 0.04],
      [0.6, 0.11],
      [0.52, 0.15],
      [0, 0.15],
    ],
  );
  turned(
    root,
    discMat,
    [
      [0.5, 0.14],
      [0.48, 0.2],
      [0, 0.2],
    ],
  );

  // Sculpted battalion block on disc
  box(root, coatMat, 0.48, 0.22, 0.19, 0.08, 0.31, 0.04);
  box(root, accentMat, 0.50, 0.06, 0.20, 0.08, 0.43, 0.04);
  if (isPlayer) {
    box(root, coatMat, 0.40, 0.18, 0.15, 0.08, 0.29, -0.17);
    box(root, metalMat, 0.42, 0.045, 0.16, 0.08, 0.39, -0.17);
  }

  // Tall readable regimental standard
  const flagGroup = new T.Group();
  flagGroup.position.set(-0.24, 0.18, 0);
  root.add(flagGroup);

  const poleHeight = isPlayer ? 1.65 : 1.38;
  rod(flagGroup, metalMat, [0, 0, 0], [0, poleHeight, 0], 0.03, 0.024, 8);
  part(
    flagGroup,
    new T.OctahedronGeometry(isPlayer ? 0.105 : 0.075, 0),
    metalMat,
    0,
    poleHeight + 0.07,
    0,
  );

  if (sub === 'france') {
    const stripColors = ['#1D4E8C', '#EFE7D4', '#A82D28'];
    for (let i = 0; i < 3; i++) {
      const m = finish(stripColors[i], 0.08, 0.66);
      m.side = T.DoubleSide;
      part(
        flagGroup,
        new T.PlaneGeometry(0.19, isPlayer ? 0.48 : 0.38),
        m,
        0.10 + i * 0.19,
        poleHeight - (isPlayer ? 0.27 : 0.22),
        0,
      );
    }
  } else if (sub === 'prussia') {
    const blackMat = finish('#222730', 0.12, 0.65);
    const whiteMat = finish('#E5E8EC', 0.06, 0.72);
    blackMat.side = T.DoubleSide;
    whiteMat.side = T.DoubleSide;
    part(flagGroup, new T.PlaneGeometry(0.54, 0.36), whiteMat, 0.28, poleHeight - 0.21, 0);
    part(flagGroup, new T.BoxGeometry(0.34, 0.065, 0.02), blackMat, 0.28, poleHeight - 0.21, 0);
    part(flagGroup, new T.BoxGeometry(0.065, 0.28, 0.02), blackMat, 0.28, poleHeight - 0.21, 0);
  } else {
    const redMat = finish('#AE2B25', 0.1, 0.62);
    const goldMat = finish('#E8C676', 0.35, 0.45);
    redMat.side = T.DoubleSide;
    goldMat.side = T.DoubleSide;
    part(flagGroup, new T.PlaneGeometry(0.56, 0.38), redMat, 0.29, poleHeight - 0.22, 0);
    part(flagGroup, new T.BoxGeometry(0.44, 0.06, 0.02), goldMat, 0.29, poleHeight - 0.22, 0);
    part(flagGroup, new T.BoxGeometry(0.06, 0.29, 0.02), goldMat, 0.29, poleHeight - 0.22, 0);
  }

  // Every army gets a clean selection / highlight ring (shown strongly when selected)
  const ringColor = army.faction === 'france' ? '#F2CF76' : '#E05A4E';
  const innerMat = new T.MeshBasicMaterial({
    color: ringColor,
    transparent: true,
    opacity: 0,
    side: T.DoubleSide,
    depthWrite: false,
  });
  const innerRing = new T.Mesh(new T.RingGeometry(0.68, 0.82, 36), innerMat);
  innerRing.rotation.x = -Math.PI / 2;
  innerRing.position.y = 0.055;
  root.add(innerRing);

  const outerMat = new T.MeshBasicMaterial({
    color: ringColor,
    transparent: true,
    opacity: 0,
    side: T.DoubleSide,
    depthWrite: false,
  });
  const outerMesh = new T.Mesh(new T.RingGeometry(0.88, 1.15, 40), outerMat);
  outerMesh.rotation.x = -Math.PI / 2;
  outerMesh.position.y = 0.045;
  root.add(outerMesh);

  // Generous invisible hit cylinder for crisp picking
  const hitMesh = new T.Mesh(
    new T.CylinderGeometry(0.88, 0.88, 2.0, 12),
    new T.MeshBasicMaterial({ visible: false }),
  );
  hitMesh.position.y = 1.0;
  hitMesh.userData.armyId = army.id;
  root.add(hitMesh);

  return { root, flagGroup, innerRing, innerMat, outerHalo: { mesh: outerMesh, mat: outerMat } };
}

function disposeObjectTree(obj: T.Object3D): void {
  const geos = new Set<T.BufferGeometry>();
  const mats = new Set<T.Material>();
  obj.traverse(child => {
    const mesh = child as T.Mesh;
    if (mesh.geometry) geos.add(mesh.geometry);
    if (mesh.material) {
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        mats.add(m);
      }
    }
  });
  geos.forEach(g => g.dispose());
  mats.forEach(m => m.dispose());
  obj.clear();
}

export class LiveTheater3dLayer {
  readonly root = new T.Group();
  readonly rayTargets: T.Object3D[] = [];
  private readonly atlas: Atlas;
  private anchors: Map<string, T.Vector3>;
  private readonly frontlineGroup = new T.Group();
  private readonly townGroup = new T.Group();
  private readonly routesGroup = new T.Group();
  private readonly previewGroup = new T.Group();
  private readonly pulsesGroup = new T.Group();
  private readonly armiesGroup = new T.Group();
  private readonly battlesGroup = new T.Group();

  private readonly townRings = new Map<string, TownRingVisual>();
  private readonly armyVisuals = new Map<string, ArmyVisual>();
  private readonly routeVisuals = new Map<string, RouteVisual>();
  private readonly battleVisuals = new Map<string, BattleVisual>();
  private readonly pulses: OrderPulse[] = [];
  private frontlineSig = '';
  private previewSig = '';
  private smokeTex: T.Texture;

  constructor(atlas: Atlas, anchors: Map<string, T.Vector3>) {
    this.atlas = atlas;
    this.anchors = anchors;
    this.smokeTex = makeSmokeSprite();
    this.root.add(
      this.frontlineGroup,
      this.townGroup,
      this.routesGroup,
      this.previewGroup,
      this.pulsesGroup,
      this.armiesGroup,
      this.battlesGroup,
    );
    this.buildTownRings();
  }

  setAnchors(anchors: Map<string, T.Vector3>): void {
    this.anchors = anchors;
    for (const [nodeId, ring] of this.townRings) {
      const a = anchors.get(nodeId);
      if (a) {
        ring.mesh.position.set(a.x, a.y + 0.025, a.z);
      }
    }
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  /** Trigger a crisp Mount&Blade / RTS confirmation ripple ring at a town when ordered */
  spawnOrderPulse(nodeId: string, isAttack: boolean): void {
    const a = this.anchors.get(nodeId);
    if (!a) return;
    const mat = new T.MeshBasicMaterial({
      color: isAttack ? '#E86C4A' : '#F0CE74',
      transparent: true,
      opacity: 0.92,
      side: T.DoubleSide,
      depthWrite: false,
    });
    const mesh = new T.Mesh(new T.RingGeometry(0.18, 0.28, 36), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(a.x, a.y + 0.055, a.z);
    this.pulsesGroup.add(mesh);
    this.pulses.push({ mesh, mat, age: 0, duration: 0.85 });
  }

  private buildTownRings(): void {
    for (const n of this.atlas.chapter.nodes) {
      const a = this.anchors.get(n.id);
      const [gx, gz] = this.atlas.terrain.geo(n.lon, n.lat);
      const x = a ? a.x : gx;
      const z = a ? a.z : gz;
      const y = (a ? a.y : this.atlas.terrain.terrainHeightAtXZ(x, z)) + 0.025;

      const mat = new T.MeshBasicMaterial({
        color: '#A6352E',
        transparent: true,
        opacity: 0.72,
        side: T.DoubleSide,
        depthWrite: false,
      });
      const mesh = new T.Mesh(new T.RingGeometry(0.145, 0.195, 36), mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, y, z);
      this.townGroup.add(mesh);
      this.townRings.set(n.id, { nodeId: n.id, mesh, mat, owner: 'coalition' });
    }
  }

  /**
   * Build elevated 3D HOI4 dual-color frontline ribbons hugging the terrain along
   * every shared border between French and Coalition territories!
   */
  private rebuildFrontline3d(owners: Record<string, MapFactionOwner>): void {
    const sig = Object.keys(owners).sort().map(k => `${k}:${owners[k]}`).join('|');
    if (sig === this.frontlineSig) return;
    this.frontlineSig = sig;
    disposeObjectTree(this.frontlineGroup);

    const segments = computeFrontlineSegments(this.atlas, owners);
    if (!segments.length) return;

    const frMat = new T.MeshBasicMaterial({
      color: '#3B84D8',
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const coMat = new T.MeshBasicMaterial({
      color: '#D44238',
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const seamMat = new T.MeshBasicMaterial({
      color: '#F5DF9F',
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });

    for (const seg of segments) {
      const [ax, az] = this.atlas.terrain.geo(seg.a[0], seg.a[1]);
      const [bx, bz] = this.atlas.terrain.geo(seg.b[0], seg.b[1]);
      const [cx, cz] = this.atlas.terrain.geo(seg.frSidePoint[0], seg.frSidePoint[1]);
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.02) continue;
      // Normal in XZ pointing toward French side
      let nx = -dz / len;
      let nz = dx / len;
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      if ((cx - mx) * nx + (cz - mz) * nz < 0) {
        nx = -nx;
        nz = -nz;
      }

      const steps = Math.max(4, Math.min(18, Math.ceil(len / 0.14)));
      const frPts: T.Vector3[] = [];
      const coPts: T.Vector3[] = [];
      const midPts: T.Vector3[] = [];
      const off = 0.028;
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const px = T.MathUtils.lerp(ax, bx, u);
        const pz = T.MathUtils.lerp(az, bz, u);
        const fy = this.atlas.terrain.terrainHeightAtXZ(px + nx * off, pz + nz * off) + 0.028;
        const cy = this.atlas.terrain.terrainHeightAtXZ(px - nx * off, pz - nz * off) + 0.028;
        const my = this.atlas.terrain.terrainHeightAtXZ(px, pz) + 0.032;
        frPts.push(new T.Vector3(px + nx * off, fy, pz + nz * off));
        coPts.push(new T.Vector3(px - nx * off, cy, pz - nz * off));
        midPts.push(new T.Vector3(px, my, pz));
      }

      this.frontlineGroup.add(
        new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(frPts), steps * 2, 0.015, 5, false), frMat),
      );
      this.frontlineGroup.add(
        new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(coPts), steps * 2, 0.015, 5, false), coMat),
      );
      this.frontlineGroup.add(
        new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(midPts), steps * 2, 0.007, 4, false), seamMat),
      );
    }
  }

  private rebuildHoverPreview(
    engine: LiveTheaterEngine,
    selectedArmyId: string | null,
    hoveredNodeId: string | null,
  ): void {
    const army = selectedArmyId ? engine.getArmy(selectedArmyId) : undefined;
    const valid = !!(army && army.faction === 'france' && hoveredNodeId && army.state !== 'fighting' && army.state !== 'retreating');
    const sig = valid
      ? `${army!.id}->${hoveredNodeId}:${army!.lon.toFixed(2)},${army!.lat.toFixed(2)}`
      : '';
    if (sig === this.previewSig) return;
    this.previewSig = sig;
    disposeObjectTree(this.previewGroup);
    if (!valid || !hoveredNodeId) return;

    const preview = engine.previewRoute(army!.id, hoveredNodeId);
    if (!preview || preview.points.length < 2) return;

    const dense: T.Vector3[] = [];
    for (let i = 0; i < preview.points.length - 1; i++) {
      const [ax, az] = this.atlas.terrain.geo(preview.points[i][0], preview.points[i][1]);
      const [bx, bz] = this.atlas.terrain.geo(preview.points[i + 1][0], preview.points[i + 1][1]);
      const dist = Math.hypot(bx - ax, bz - az);
      const steps = Math.max(2, Math.min(10, Math.ceil(dist / 0.14)));
      for (let s = 0; s < steps; s++) {
        const u = s / steps;
        const sx = T.MathUtils.lerp(ax, bx, u);
        const sz = T.MathUtils.lerp(az, bz, u);
        const sy = this.atlas.terrain.terrainHeightAtXZ(sx, sz) + 0.098;
        dense.push(new T.Vector3(sx, sy, sz));
      }
    }
    const lastPt = preview.points[preview.points.length - 1];
    const [lx, lz] = this.atlas.terrain.geo(lastPt[0], lastPt[1]);
    dense.push(new T.Vector3(lx, this.atlas.terrain.terrainHeightAtXZ(lx, lz) + 0.098, lz));
    if (dense.length < 2) return;

    // Render crisp dashed preview beads along the route
    const curve = new T.CatmullRomCurve3(dense);
    const totalLen = curve.getLength();
    const beadCount = Math.max(4, Math.min(28, Math.floor(totalLen / 0.14)));
    const beadMat = new T.MeshBasicMaterial({
      color: preview.willAttack ? '#F0885A' : '#F4D57E',
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    const beadGeo = new T.SphereGeometry(0.026, 7, 7);
    for (let i = 1; i < beadCount; i++) {
      const u = i / beadCount;
      const pt = curve.getPoint(u);
      const bead = new T.Mesh(beadGeo, beadMat);
      bead.position.copy(pt);
      this.previewGroup.add(bead);
    }

    const tip = createArrowTip(beadMat, 0.095);
    curve.getPoint(0.92, tip.position);
    tip.position.y += 0.015;
    tip.quaternion.setFromUnitVectors(UP, curve.getTangent(0.92));
    this.previewGroup.add(tip);
  }

  private ensureArmyVisual(army: ArmyUnit): ArmyVisual {
    let vis = this.armyVisuals.get(army.id);
    if (!vis) {
      const built = buildArmyTokenMesh(army);
      this.armiesGroup.add(built.root);
      this.rayTargets.push(built.root);
      vis = {
        id: army.id,
        faction: army.faction,
        ...built,
        worldPos: new T.Vector3(),
        initialized: false,
      };
      this.armyVisuals.set(army.id, vis);
    }
    return vis;
  }

  private rebuildRoute(
    army: ArmyUnit,
    engine: LiveTheaterEngine,
    isSelected: boolean,
    now: number,
  ): void {
    const pts = engine.getRemainingPolyline(army);
    const sig = `${army.state}:${isSelected ? 1 : 0}:${army.legFrom ?? ''}>${army.route.join(',')}:${Math.round(army.legProgress * 8)}`;
    const existing = this.routeVisuals.get(army.id);
    if (pts.length < 2) {
      if (existing) {
        existing.group.removeFromParent();
        disposeObjectTree(existing.group);
        this.routeVisuals.delete(army.id);
      }
      return;
    }
    if (existing && existing.signature === sig && now - existing.lastBuildTime < 0.3) {
      return;
    }
    if (existing) {
      existing.group.removeFromParent();
      disposeObjectTree(existing.group);
    }

    const group = new T.Group();
    const curvePts: T.Vector3[] = [];
    const heightOffset = isSelected ? 0.096 : army.faction === 'france' ? 0.076 : 0.068;
    for (const [lon, lat] of pts) {
      const [wx, wz] = this.atlas.terrain.geo(lon, lat);
      const wy = this.atlas.terrain.terrainHeightAtXZ(wx, wz) + heightOffset;
      if (
        curvePts.length === 0 ||
        curvePts[curvePts.length - 1].distanceToSquared(new T.Vector3(wx, wy, wz)) > 0.0004
      ) {
        curvePts.push(new T.Vector3(wx, wy, wz));
      }
    }
    if (curvePts.length >= 2) {
      const dense: T.Vector3[] = [];
      for (let i = 0; i < curvePts.length - 1; i++) {
        const a = curvePts[i];
        const b = curvePts[i + 1];
        const steps = Math.max(2, Math.min(10, Math.ceil(a.distanceTo(b) / 0.15)));
        for (let s = 0; s < steps; s++) {
          const u = s / steps;
          const sx = T.MathUtils.lerp(a.x, b.x, u);
          const sz = T.MathUtils.lerp(a.z, b.z, u);
          const sy = this.atlas.terrain.terrainHeightAtXZ(sx, sz) + heightOffset;
          dense.push(new T.Vector3(sx, sy, sz));
        }
      }
      dense.push(curvePts[curvePts.length - 1]);

      const curve = new T.CatmullRomCurve3(dense);
      const isFr = army.faction === 'france';
      const isRetreat = army.state === 'retreating';
      const tubeRadius = isSelected ? 0.036 : isFr ? 0.024 : 0.021;

      const tubeMat = new T.MeshStandardMaterial({
        color: isRetreat ? '#847460' : isSelected ? '#F0CE74' : isFr ? '#3E7CC4' : '#B83830',
        emissive: isRetreat ? '#3D342A' : isSelected ? '#C4963C' : isFr ? '#25528C' : '#85221C',
        emissiveIntensity: isRetreat ? 0.2 : isSelected ? 0.62 : 0.44,
        roughness: 0.36,
        metalness: 0.25,
        transparent: isRetreat,
        opacity: isRetreat ? 0.58 : 0.96,
      });
      const tube = new T.Mesh(
        new T.TubeGeometry(curve, Math.min(64, dense.length * 3), tubeRadius, 7, false),
        tubeMat,
      );
      group.add(tube);

      if (isSelected && !isRetreat) {
        const underPts = dense.map(v => new T.Vector3(v.x, v.y - 0.024, v.z));
        const underCurve = new T.CatmullRomCurve3(underPts);
        const underMat = new T.MeshStandardMaterial({
          color: '#1E4A80',
          emissive: '#163864',
          emissiveIntensity: 0.38,
          roughness: 0.5,
          metalness: 0.2,
        });
        group.add(
          new T.Mesh(
            new T.TubeGeometry(underCurve, Math.min(48, dense.length * 2), 0.028, 6, false),
            underMat,
          ),
        );
      }

      const tipMat = new T.MeshStandardMaterial({
        color: isRetreat ? '#8F7E68' : isSelected ? '#F6DC88' : isFr ? '#6CA2DF' : '#D6493F',
        emissive: isRetreat ? '#3D342A' : isSelected ? '#C8983C' : isFr ? '#2D5F9C' : '#8E251E',
        emissiveIntensity: 0.52,
        roughness: 0.32,
        metalness: 0.36,
      });
      const arrow = createArrowTip(tipMat, isSelected ? 0.115 : 0.078);
      const uTip = 0.87;
      curve.getPoint(uTip, arrow.position);
      arrow.position.y += 0.022;
      arrow.quaternion.setFromUnitVectors(UP, curve.getTangent(uTip));
      group.add(arrow);
    }

    this.routesGroup.add(group);
    this.routeVisuals.set(army.id, { group, signature: sig, lastBuildTime: now });
  }

  private ensureBattleVisual(battle: LiveBattle): BattleVisual {
    let vis = this.battleVisuals.get(battle.id);
    if (!vis) {
      const root = new T.Group();
      root.userData.battleId = battle.id;

      const innerMat = new T.MeshBasicMaterial({
        color: '#DE5A34',
        transparent: true,
        opacity: 0.88,
        side: T.DoubleSide,
        depthWrite: false,
      });
      const innerRing = new T.Mesh(new T.RingGeometry(0.18, 0.27, 36), innerMat);
      innerRing.rotation.x = -Math.PI / 2;
      innerRing.position.y = 0.055;
      root.add(innerRing);

      const outerMat = new T.MeshBasicMaterial({
        color: '#F0CE74',
        transparent: true,
        opacity: 0.66,
        side: T.DoubleSide,
        depthWrite: false,
      });
      const outerRing = new T.Mesh(new T.RingGeometry(0.30, 0.39, 40), outerMat);
      outerRing.rotation.x = -Math.PI / 2;
      outerRing.position.y = 0.05;
      root.add(outerRing);

      const count = 18;
      const coords = new Float32Array(count * 3);
      const smokeGeo = new T.BufferGeometry();
      smokeGeo.setAttribute(
        'position',
        new T.BufferAttribute(coords, 3).setUsage(T.DynamicDrawUsage),
      );
      const smokeMat = new T.PointsMaterial({
        map: this.smokeTex,
        color: '#E5B26E',
        transparent: true,
        opacity: 0.76,
        size: 0.095,
        depthWrite: false,
      });
      const smoke = new T.Points(smokeGeo, smokeMat);
      smoke.frustumCulled = false;
      smoke.position.y = 0.1;
      root.add(smoke);

      const hitTarget = new T.Mesh(
        new T.CylinderGeometry(0.36, 0.36, 0.62, 14),
        new T.MeshBasicMaterial({ visible: false }),
      );
      hitTarget.position.y = 0.30;
      hitTarget.userData.battleId = battle.id;
      root.add(hitTarget);

      this.battlesGroup.add(root);
      this.rayTargets.push(hitTarget);

      vis = {
        id: battle.id,
        root,
        innerRing,
        innerMat,
        outerRing,
        outerMat,
        smoke,
        hitTarget,
        worldPos: new T.Vector3(),
      };
      this.battleVisuals.set(battle.id, vis);
    }
    return vis;
  }

  sync(
    engine: LiveTheaterEngine,
    selectedArmyId: string | null,
    hoveredNodeId: string | null,
    time: number,
    dt: number,
    yaw: number,
  ): void {
    const activeBattles = engine.getActiveBattles();
    const battlingNodes = new Set(activeBattles.map(b => b.nodeId));

    // 0. Rebuild 3D HOI4 frontline ribbon whenever town ownership changes
    this.rebuildFrontline3d(engine.owners);

    // 0.5. Hover route preview when a French army is selected
    this.rebuildHoverPreview(engine, selectedArmyId, hoveredNodeId);

    // 0.75. Animate order-confirmation ripple rings
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i];
      p.age += dt;
      const frac = p.age / p.duration;
      if (frac >= 1) {
        p.mesh.removeFromParent();
        p.mesh.geometry.dispose();
        p.mat.dispose();
        this.pulses.splice(i, 1);
      } else {
        const s = 1 + frac * 2.2;
        p.mesh.scale.set(s, s, 1);
        p.mat.opacity = (1 - frac) * 0.9;
      }
    }

    // 1. Update dynamic town ownership collars
    for (const [nodeId, ring] of this.townRings) {
      const owner = engine.owners[nodeId] ?? 'coalition';
      ring.owner = owner;
      const inBattle = battlingNodes.has(nodeId);
      if (inBattle) {
        const pulse = 0.5 + 0.5 * Math.sin(time * 5.2);
        ring.mat.color.set(owner === 'france' ? '#5294DF' : '#E04D40');
        ring.mat.opacity = 0.68 + 0.30 * pulse;
        const s = 1.05 + 0.14 * pulse;
        ring.mesh.scale.set(s, s, 1);
      } else {
        ring.mat.color.set(owner === 'france' ? '#326DB0' : '#B43B32');
        ring.mat.opacity = 0.72;
        ring.mesh.scale.set(1, 1, 1);
      }
    }

    // 2. Group co-located armies cleanly beside towns/clashes
    const buckets = new Map<string, ArmyUnit[]>();
    for (const army of engine.armies) {
      const key =
        army.state === 'fighting' && army.battleId
          ? 'b:' + army.battleId
          : army.state === 'idle'
            ? 'n:' + army.nodeId
            : 'm:' + army.id;
      const list = buckets.get(key) ?? [];
      list.push(army);
      buckets.set(key, list);
    }

    for (const army of engine.armies) {
      const vis = this.ensureArmyVisual(army);
      const [gx, gz] = this.atlas.terrain.geo(army.lon, army.lat);
      let ox = 0;
      let oz = 0;

      if (army.state === 'idle') {
        const list = buckets.get('n:' + army.nodeId) ?? [army];
        const idx = list.indexOf(army);
        const angle = -Math.PI * 0.25 + idx * 1.35 + (army.faction === 'coalition' ? Math.PI : 0);
        const radius = 0.26;
        ox = Math.cos(angle) * radius;
        oz = Math.sin(angle) * radius;
      } else if (army.state === 'fighting' && army.battleId) {
        const list = buckets.get('b:' + army.battleId) ?? [army];
        const sideList = list.filter(a => a.faction === army.faction);
        const idx = sideList.indexOf(army);
        const sideSign = army.faction === 'france' ? -1 : 1;
        ox = sideSign * 0.23 + Math.sin(time * 12 + idx) * 0.012;
        oz = (idx - (sideList.length - 1) * 0.5) * 0.24 + sideSign * 0.08;
      }

      const tx = gx + ox;
      const tz = gz + oz;
      const ty = this.atlas.terrain.terrainHeightAtXZ(tx, tz) + 0.018;

      if (!vis.initialized) {
        vis.worldPos.set(tx, ty, tz);
        vis.initialized = true;
      } else {
        const smooth = army.state === 'fighting' ? 14 : 11;
        vis.worldPos.x = T.MathUtils.damp(vis.worldPos.x, tx, smooth, dt);
        vis.worldPos.z = T.MathUtils.damp(vis.worldPos.z, tz, smooth, dt);
        vis.worldPos.y = T.MathUtils.damp(vis.worldPos.y, ty, smooth, dt);
      }

      const bob =
        army.state === 'marching' || army.state === 'retreating'
          ? Math.abs(Math.sin(time * 7.5 + army.lon * 10)) * 0.025
          : 0;

      vis.root.position.set(vis.worldPos.x, vis.worldPos.y + bob, vis.worldPos.z);
      vis.root.rotation.y = yaw * 0.35 + army.heading * 0.25;
      vis.flagGroup.rotation.y = Math.sin(time * 4.2 + army.lon * 6) * 0.14;

      // Crisp selection halo on whichever army is currently selected (friendly OR enemy!)
      const isSelected = selectedArmyId === army.id;
      if (isSelected) {
        const pulse = 0.5 + 0.5 * Math.sin(time * 4.2);
        const s = 1.08 + 0.20 * pulse;
        vis.innerMat.opacity = 0.92;
        vis.outerHalo.mesh.scale.set(s, s, 1);
        vis.outerHalo.mat.opacity = 0.45 + 0.42 * (1 - pulse * 0.45);
        vis.innerRing.rotation.z = time * 1.05;
      } else if (army.isPlayer) {
        vis.innerMat.opacity = 0.32;
        vis.outerHalo.mat.opacity = 0.12;
        vis.outerHalo.mesh.scale.set(1, 1, 1);
      } else {
        vis.innerMat.opacity = 0;
        vis.outerHalo.mat.opacity = 0;
      }

      // 3. Marching route trail
      this.rebuildRoute(army, engine, isSelected, time);
    }

    // 4. Sync active live battle rings & gunsmoke
    const activeIds = new Set(activeBattles.map(b => b.id));
    for (const [id, vis] of this.battleVisuals) {
      if (!activeIds.has(id)) {
        vis.root.removeFromParent();
        const hitIdx = this.rayTargets.indexOf(vis.hitTarget);
        if (hitIdx >= 0) this.rayTargets.splice(hitIdx, 1);
        disposeObjectTree(vis.root);
        this.battleVisuals.delete(id);
      }
    }

    for (const battle of activeBattles) {
      const vis = this.ensureBattleVisual(battle);
      const [bx, bz] = this.atlas.terrain.geo(battle.lon, battle.lat);
      const by = this.atlas.terrain.terrainHeightAtXZ(bx, bz) + 0.024;
      vis.worldPos.set(bx, by, bz);
      vis.root.position.copy(vis.worldPos);

      const wave = (time * 1.15) % 1;
      const innerScale = 0.92 + 0.16 * Math.sin(time * 5.5);
      vis.innerRing.scale.set(innerScale, innerScale, 1);
      vis.innerMat.opacity = 0.68 + 0.26 * Math.sin(time * 5.5);

      const outerScale = 0.85 + 0.92 * wave;
      vis.outerRing.scale.set(outerScale, outerScale, 1);
      vis.outerMat.opacity = (1 - wave) * 0.80;

      const positions = vis.smoke.geometry.getAttribute('position') as T.BufferAttribute;
      for (let i = 0; i < positions.count; i++) {
        const phase = (time * 0.55 + i * 0.618) % 1;
        const angle = i * 2.399 + time * 1.1;
        const r = 0.04 + phase * 0.15;
        positions.setXYZ(i, Math.cos(angle) * r, phase * 0.44, Math.sin(angle) * r);
      }
      positions.needsUpdate = true;
    }
  }

  getArmyWorldPos(armyId: string): T.Vector3 | null {
    const vis = this.armyVisuals.get(armyId);
    if (!vis || !vis.initialized) return null;
    return vis.worldPos;
  }

  getBattleWorldPos(battleId: string): T.Vector3 | null {
    const vis = this.battleVisuals.get(battleId);
    return vis ? vis.worldPos : null;
  }

  dispose(): void {
    this.rayTargets.length = 0;
    this.townRings.clear();
    this.armyVisuals.clear();
    this.routeVisuals.clear();
    this.battleVisuals.clear();
    this.pulses.length = 0;
    disposeObjectTree(this.root);
    this.smokeTex.dispose();
  }
}
