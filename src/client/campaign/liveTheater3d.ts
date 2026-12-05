import * as T from 'three';
import { box, finish, part, rod, turned } from './campaignMap3dTable';
import { sheet, type Atlas } from './campaignMap3dTerrain';
import { canvasTexture } from './campaignMap3dTextures';
import type {
  ArmyUnit,
  LiveBattle,
  LiveTheaterEngine,
  TheaterFaction,
  TheaterSubFaction,
} from './liveTheater';

const ARMY_SCALE = 0.215;
const UP = new T.Vector3(0, 1, 0);

interface ArmyVisual {
  id: string;
  root: T.Group;
  flagGroup: T.Group;
  innerRing?: T.Mesh;
  outerHalo?: { mesh: T.Mesh; mat: T.MeshBasicMaterial };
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

function createArrowTip(mat: T.Material, size = 0.095): T.Mesh {
  const shape = new T.Shape();
  shape.moveTo(0, 1.55 * size);
  shape.lineTo(1.0 * size, -0.95 * size);
  shape.lineTo(0, -0.42 * size);
  shape.lineTo(-1.0 * size, -0.95 * size);
  shape.closePath();
  const geo = new T.ExtrudeGeometry(shape, {
    depth: 0.28 * size,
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
  innerRing?: T.Mesh;
  outerHalo?: { mesh: T.Mesh; mat: T.MeshBasicMaterial };
} {
  const root = new T.Group();
  root.scale.setScalar(ARMY_SCALE);
  root.userData.armyId = army.id;

  const isPlayer = army.isPlayer;
  const sub: TheaterSubFaction = army.subFaction;

  const metalMat = isPlayer
    ? finish('#DDBB6E', 0.54, 0.3)
    : sub === 'france'
      ? finish('#B6975B', 0.44, 0.42)
      : sub === 'prussia'
        ? finish('#98A0AA', 0.48, 0.44)
        : finish('#AC8D5B', 0.4, 0.46);

  const discColor =
    sub === 'france' ? '#20497A' : sub === 'prussia' ? '#2A313C' : '#952B25';
  const discMat = finish(discColor, 0.16, 0.52);
  const coatMat = finish(
    sub === 'france' ? '#2B5B94' : sub === 'prussia' ? '#363E4A' : '#B3352D',
    0.1,
    0.66,
  );
  const accentMat = finish(
    isPlayer ? '#F0CE78' : sub === 'prussia' ? '#D6DCE3' : '#EFE3C8',
    0.22,
    0.54,
  );

  // Turned war-game disc pedestal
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

  // Miniature sculpted formation blocks on disc (infantry rank + command crest)
  box(root, coatMat, 0.46, 0.2, 0.18, 0.08, 0.3, 0.04);
  box(root, accentMat, 0.48, 0.055, 0.19, 0.08, 0.41, 0.04);
  if (isPlayer) {
    // Extra guard flank rank for Imperial Main Army
    box(root, coatMat, 0.38, 0.17, 0.14, 0.08, 0.285, -0.16);
    box(root, metalMat, 0.4, 0.04, 0.15, 0.08, 0.38, -0.16);
  }

  // Vertical flagpole + fluttering pennant
  const flagGroup = new T.Group();
  flagGroup.position.set(-0.24, 0.18, 0);
  root.add(flagGroup);

  const poleHeight = isPlayer ? 1.56 : 1.28;
  rod(flagGroup, metalMat, [0, 0, 0], [0, poleHeight, 0], 0.028, 0.022, 8);
  // Eagle / spear finial
  part(
    flagGroup,
    new T.OctahedronGeometry(isPlayer ? 0.095 : 0.068, 0),
    metalMat,
    0,
    poleHeight + 0.07,
    0,
  );

  if (sub === 'france') {
    // Tricolor miniature standard
    const stripColors = ['#1E4B85', '#EFE7D4', '#A62D28'];
    for (let i = 0; i < 3; i++) {
      const m = finish(stripColors[i], 0.08, 0.68);
      m.side = T.DoubleSide;
      part(
        flagGroup,
        new T.PlaneGeometry(0.18, isPlayer ? 0.44 : 0.36),
        m,
        0.1 + i * 0.18,
        poleHeight - (isPlayer ? 0.26 : 0.22),
        0,
      );
    }
  } else if (sub === 'prussia') {
    const blackMat = finish('#232830', 0.12, 0.65);
    const whiteMat = finish('#E5E8EC', 0.06, 0.72);
    blackMat.side = T.DoubleSide;
    whiteMat.side = T.DoubleSide;
    part(flagGroup, new T.PlaneGeometry(0.5, 0.34), whiteMat, 0.26, poleHeight - 0.21, 0);
    part(flagGroup, new T.BoxGeometry(0.32, 0.06, 0.02), blackMat, 0.26, poleHeight - 0.21, 0);
    part(flagGroup, new T.BoxGeometry(0.06, 0.26, 0.02), blackMat, 0.26, poleHeight - 0.21, 0);
  } else {
    const redMat = finish('#A62A24', 0.1, 0.62);
    const goldMat = finish('#E6C474', 0.35, 0.45);
    redMat.side = T.DoubleSide;
    goldMat.side = T.DoubleSide;
    part(flagGroup, new T.PlaneGeometry(0.52, 0.36), redMat, 0.27, poleHeight - 0.22, 0);
    part(flagGroup, new T.BoxGeometry(0.42, 0.055, 0.02), goldMat, 0.27, poleHeight - 0.22, 0);
    part(flagGroup, new T.BoxGeometry(0.055, 0.28, 0.02), goldMat, 0.27, poleHeight - 0.22, 0);
  }

  let innerRing: T.Mesh | undefined;
  let outerHalo: { mesh: T.Mesh; mat: T.MeshBasicMaterial } | undefined;

  if (isPlayer) {
    // Exclusive dual-layer warm gold selection halo for player's main army
    const innerMat = new T.MeshBasicMaterial({
      color: '#F2CF76',
      transparent: true,
      opacity: 0.88,
      side: T.DoubleSide,
      depthWrite: false,
    });
    innerRing = new T.Mesh(new T.RingGeometry(0.66, 0.78, 36), innerMat);
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.055;
    root.add(innerRing);

    const outerMat = new T.MeshBasicMaterial({
      color: '#ECC770',
      transparent: true,
      opacity: 0.55,
      side: T.DoubleSide,
      depthWrite: false,
    });
    const outerMesh = new T.Mesh(new T.RingGeometry(0.84, 1.08, 40), outerMat);
    outerMesh.rotation.x = -Math.PI / 2;
    outerMesh.position.y = 0.045;
    root.add(outerMesh);
    outerHalo = { mesh: outerMesh, mat: outerMat };
  }

  // Invisible hit cylinder for crisp raycast picking
  const hitMesh = new T.Mesh(
    new T.CylinderGeometry(0.75, 0.75, 1.8, 12),
    new T.MeshBasicMaterial({ visible: false }),
  );
  hitMesh.position.y = 0.9;
  hitMesh.userData.armyId = army.id;
  root.add(hitMesh);

  return { root, flagGroup, innerRing, outerHalo };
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
  private readonly townGroup = new T.Group();
  private readonly routesGroup = new T.Group();
  private readonly armiesGroup = new T.Group();
  private readonly battlesGroup = new T.Group();

  private readonly townRings = new Map<string, TownRingVisual>();
  private readonly armyVisuals = new Map<string, ArmyVisual>();
  private readonly routeVisuals = new Map<string, RouteVisual>();
  private readonly battleVisuals = new Map<string, BattleVisual>();
  private smokeTex: T.Texture;

  constructor(atlas: Atlas, anchors: Map<string, T.Vector3>) {
    this.atlas = atlas;
    this.anchors = anchors;
    this.smokeTex = makeSmokeSprite();
    this.root.add(this.townGroup, this.routesGroup, this.armiesGroup, this.battlesGroup);
    this.buildTownRings();
  }

  setAnchors(anchors: Map<string, T.Vector3>): void {
    this.anchors = anchors;
    for (const [nodeId, ring] of this.townRings) {
      const a = anchors.get(nodeId);
      if (a) {
        ring.mesh.position.set(a.x, a.y + 0.03, a.z);
      }
    }
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  private buildTownRings(): void {
    for (const n of this.atlas.chapter.nodes) {
      const a = this.anchors.get(n.id);
      const [gx, gz] = this.atlas.terrain.geo(n.lon, n.lat);
      const x = a ? a.x : gx;
      const z = a ? a.z : gz;
      const y = (a ? a.y : this.atlas.terrain.terrainHeightAtXZ(x, z)) + 0.03;

      const mat = new T.MeshBasicMaterial({
        color: '#A6352E',
        transparent: true,
        opacity: 0.72,
        side: T.DoubleSide,
        depthWrite: false,
      });
      const mesh = new T.Mesh(new T.RingGeometry(0.185, 0.245, 36), mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, y, z);
      this.townGroup.add(mesh);
      this.townRings.set(n.id, { nodeId: n.id, mesh, mat, owner: 'coalition' });
    }
  }

  private ensureArmyVisual(army: ArmyUnit): ArmyVisual {
    let vis = this.armyVisuals.get(army.id);
    if (!vis) {
      const built = buildArmyTokenMesh(army);
      this.armiesGroup.add(built.root);
      this.rayTargets.push(built.root);
      vis = {
        id: army.id,
        ...built,
        worldPos: new T.Vector3(),
        initialized: false,
      };
      this.armyVisuals.set(army.id, vis);
    }
    return vis;
  }

  private rebuildRoute(army: ArmyUnit, engine: LiveTheaterEngine, now: number): void {
    const pts = engine.getRemainingPolyline(army);
    const sig = `${army.state}:${army.legFrom ?? ''}>${army.route.join(',')}:${Math.round(army.legProgress * 8)}`;
    const existing = this.routeVisuals.get(army.id);
    if (pts.length < 2) {
      if (existing) {
        existing.group.removeFromParent();
        disposeObjectTree(existing.group);
        this.routeVisuals.delete(army.id);
      }
      return;
    }
    if (existing && existing.signature === sig && now - existing.lastBuildTime < 0.35) {
      return;
    }
    if (existing) {
      existing.group.removeFromParent();
      disposeObjectTree(existing.group);
    }

    const group = new T.Group();
    const curvePts: T.Vector3[] = [];
    for (const [lon, lat] of pts) {
      const [wx, wz] = this.atlas.terrain.geo(lon, lat);
      const wy = this.atlas.terrain.terrainHeightAtXZ(wx, wz) + (army.isPlayer ? 0.088 : 0.068);
      if (
        curvePts.length === 0 ||
        curvePts[curvePts.length - 1].distanceToSquared(new T.Vector3(wx, wy, wz)) > 0.0004
      ) {
        curvePts.push(new T.Vector3(wx, wy, wz));
      }
    }
    if (curvePts.length >= 2) {
      // Subdivide terrain hugging samples along the polyline
      const dense: T.Vector3[] = [];
      for (let i = 0; i < curvePts.length - 1; i++) {
        const a = curvePts[i];
        const b = curvePts[i + 1];
        const steps = Math.max(2, Math.min(10, Math.ceil(a.distanceTo(b) / 0.16)));
        for (let s = 0; s < steps; s++) {
          const u = s / steps;
          const sx = T.MathUtils.lerp(a.x, b.x, u);
          const sz = T.MathUtils.lerp(a.z, b.z, u);
          const sy =
            this.atlas.terrain.terrainHeightAtXZ(sx, sz) + (army.isPlayer ? 0.085 : 0.068);
          dense.push(new T.Vector3(sx, sy, sz));
        }
      }
      dense.push(curvePts[curvePts.length - 1]);

      const curve = new T.CatmullRomCurve3(dense);
      const isFr = army.faction === 'france';
      const isRetreat = army.state === 'retreating';
      const tubeRadius = army.isPlayer ? 0.027 : 0.02;

      const tubeMat = new T.MeshStandardMaterial({
        color: isRetreat ? '#7F6F5B' : army.isPlayer ? '#E3BE69' : isFr ? '#3C70B2' : '#A6322B',
        emissive: isRetreat ? '#3D342A' : army.isPlayer ? '#B88D38' : isFr ? '#254D82' : '#7A1F1A',
        emissiveIntensity: isRetreat ? 0.18 : army.isPlayer ? 0.56 : 0.42,
        roughness: 0.4,
        metalness: 0.25,
        transparent: isRetreat,
        opacity: isRetreat ? 0.62 : 0.96,
      });
      const tube = new T.Mesh(
        new T.TubeGeometry(curve, Math.min(64, dense.length * 3), tubeRadius, 7, false),
        tubeMat,
      );
      tube.castShadow = false;
      group.add(tube);

      // Underline rail for player army (Imperial blue under warm gold)
      if (army.isPlayer && !isRetreat) {
        const underPts = dense.map(v => new T.Vector3(v.x, v.y - 0.02, v.z));
        const underCurve = new T.CatmullRomCurve3(underPts);
        const underMat = new T.MeshStandardMaterial({
          color: '#214A7D',
          emissive: '#173761',
          emissiveIntensity: 0.35,
          roughness: 0.5,
          metalness: 0.2,
        });
        group.add(
          new T.Mesh(
            new T.TubeGeometry(underCurve, Math.min(48, dense.length * 2), 0.02, 6, false),
            underMat,
          ),
        );
      }

      // Directional arrowhead near destination
      const tipMat = new T.MeshStandardMaterial({
        color: isRetreat ? '#8F7E68' : army.isPlayer ? '#F0CE76' : isFr ? '#6699D8' : '#C84239',
        emissive: isRetreat ? '#3D342A' : army.isPlayer ? '#C2943C' : isFr ? '#2B5B94' : '#85221C',
        emissiveIntensity: 0.48,
        roughness: 0.34,
        metalness: 0.38,
      });
      const arrow = createArrowTip(tipMat, army.isPlayer ? 0.088 : 0.068);
      const uTip = 0.88;
      curve.getPoint(uTip, arrow.position);
      arrow.position.y += 0.02;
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
        color: '#D85A34',
        transparent: true,
        opacity: 0.86,
        side: T.DoubleSide,
        depthWrite: false,
      });
      const innerRing = new T.Mesh(new T.RingGeometry(0.16, 0.24, 36), innerMat);
      innerRing.rotation.x = -Math.PI / 2;
      innerRing.position.y = 0.055;
      root.add(innerRing);

      const outerMat = new T.MeshBasicMaterial({
        color: '#ECC770',
        transparent: true,
        opacity: 0.62,
        side: T.DoubleSide,
        depthWrite: false,
      });
      const outerRing = new T.Mesh(new T.RingGeometry(0.27, 0.35, 40), outerMat);
      outerRing.rotation.x = -Math.PI / 2;
      outerRing.position.y = 0.05;
      root.add(outerRing);

      // Rising battle smoke & sparks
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
        opacity: 0.72,
        size: 0.088,
        depthWrite: false,
      });
      const smoke = new T.Points(smokeGeo, smokeMat);
      smoke.frustumCulled = false;
      smoke.position.y = 0.1;
      root.add(smoke);

      const hitTarget = new T.Mesh(
        new T.CylinderGeometry(0.32, 0.32, 0.55, 14),
        new T.MeshBasicMaterial({ visible: false }),
      );
      hitTarget.position.y = 0.28;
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
    time: number,
    dt: number,
    yaw: number,
  ): void {
    const activeBattles = engine.getActiveBattles();
    const battlingNodes = new Set(activeBattles.map(b => b.nodeId));

    // 1. Update dynamic town ownership collars
    for (const [nodeId, ring] of this.townRings) {
      const owner = engine.owners[nodeId] ?? 'coalition';
      ring.owner = owner;
      const inBattle = battlingNodes.has(nodeId);
      if (inBattle) {
        const pulse = 0.5 + 0.5 * Math.sin(time * 5.2);
        ring.mat.color.set(owner === 'france' ? '#4C8CD4' : '#DC4A3E');
        ring.mat.opacity = 0.62 + 0.34 * pulse;
        const s = 1 + 0.1 * pulse;
        ring.mesh.scale.set(s, s, 1);
      } else {
        ring.mat.color.set(owner === 'france' ? '#2E629C' : '#A73830');
        ring.mat.opacity = 0.72;
        ring.mesh.scale.set(1, 1, 1);
      }
    }

    // 2. Group co-located armies to fan them out cleanly around towns/clashes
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
        // Position neatly beside the town plinth so both town landmark and army token are visible
        const angle = -Math.PI * 0.22 + idx * 1.18 + (army.faction === 'coalition' ? Math.PI : 0);
        const radius = 0.255;
        ox = Math.cos(angle) * radius;
        oz = Math.sin(angle) * radius;
      } else if (army.state === 'fighting' && army.battleId) {
        const list = buckets.get('b:' + army.battleId) ?? [army];
        const sideList = list.filter(a => a.faction === army.faction);
        const idx = sideList.indexOf(army);
        const sideSign = army.faction === 'france' ? -1 : 1;
        ox = sideSign * 0.22 + Math.sin(time * 12 + idx) * 0.012;
        oz = (idx - (sideList.length - 1) * 0.5) * 0.22 + sideSign * 0.09;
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
          ? Math.abs(Math.sin(time * 7.5 + army.lon * 10)) * 0.022
          : 0;

      vis.root.position.set(vis.worldPos.x, vis.worldPos.y + bob, vis.worldPos.z);
      vis.root.rotation.y = yaw * 0.35 + army.heading * 0.25;
      vis.flagGroup.rotation.y = Math.sin(time * 4.2 + army.lon * 6) * 0.14;

      if (vis.outerHalo && vis.innerRing) {
        const selected = selectedArmyId === army.id;
        const pulse = 0.5 + 0.5 * Math.sin(time * (selected ? 3.8 : 2.1));
        const s = selected ? 1.06 + 0.18 * pulse : 0.96 + 0.08 * pulse;
        vis.outerHalo.mesh.scale.set(s, s, 1);
        vis.outerHalo.mat.opacity = selected ? 0.45 + 0.42 * (1 - pulse * 0.45) : 0.22;
        vis.innerRing.rotation.z = time * (selected ? 0.9 : 0.35);
      }

      // 3. Marching route trail
      this.rebuildRoute(army, engine, time);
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
      vis.innerMat.opacity = 0.65 + 0.28 * Math.sin(time * 5.5);

      const outerScale = 0.85 + 0.85 * wave;
      vis.outerRing.scale.set(outerScale, outerScale, 1);
      vis.outerMat.opacity = (1 - wave) * 0.78;

      const positions = vis.smoke.geometry.getAttribute('position') as T.BufferAttribute;
      for (let i = 0; i < positions.count; i++) {
        const phase = (time * 0.55 + i * 0.618) % 1;
        const angle = i * 2.399 + time * 1.1;
        const r = 0.04 + phase * 0.14;
        positions.setXYZ(i, Math.cos(angle) * r, phase * 0.42, Math.sin(angle) * r);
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
    disposeObjectTree(this.root);
    this.smokeTex.dispose();
  }
}
