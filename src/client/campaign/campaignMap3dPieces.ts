import * as T from 'three';
import {getNodeStatus, type CampaignNode, type CampaignProgress, type NodeStatus} from './campaignState';
import {box,castBatch,finish,part,rod,turned} from './campaignMap3dTable';
import {type Atlas} from './campaignMap3dTerrain';

// Minimal town landmark scale: clean strategic hubs without legacy giant standees or arcs.
const TOWN_SCALE = 0.165;

function palette() {
  return {
    gold: finish('#C9A868', .44, .42),
    bronze: finish('#9C845A', .35, .56),
    wood: finish('#664635', .08, .66),
    stone: finish('#A29988', .06, .76),
    roof: finish('#464B50', .08, .72),
    linen: finish('#D9CEB8', .05, .74),
    blue: finish('#224B7C', .14, .56),
    red: finish('#8A2B26', .14, .56),
    iron: finish('#3A3B3D', .34, .6),
    plinthFr: finish('#214672', .18, .50),
    plinthCo: finish('#7C2521', .18, .52),
  };
}
type Paint = ReturnType<typeof palette>;

function townFlag(g: T.Group, p: Paint, isFrance: boolean) {
  rod(g, p.gold, [-0.26, 0, -0.04], [-0.26, 0.88, -0.04], 0.022, 0.018);
  part(g, new T.OctahedronGeometry(0.055, 0), p.gold, -0.26, 0.92, -0.04);
  if (isFrance) {
    const dyes = [p.blue, p.linen, p.red];
    for (let i = 0; i < 3; i++) {
      dyes[i].side = T.DoubleSide;
      part(g, new T.PlaneGeometry(0.12, 0.26), dyes[i], -0.19 + i * 0.12, 0.72, -0.04);
    }
  } else {
    p.red.side = T.DoubleSide;
    part(g, new T.PlaneGeometry(0.36, 0.25), p.red, -0.07, 0.72, -0.04);
    box(g, p.linen, 0.30, 0.045, 0.014, -0.07, 0.72, -0.04);
    box(g, p.linen, 0.045, 0.20, 0.014, -0.07, 0.72, -0.04);
  }
}

function landmark(g: T.Group, p: Paint, node: CampaignNode) {
  const model = new T.Group();
  model.position.set(0.08, 0, 0);
  g.add(model);
  if (node.kind === 'crossing') {
    const bridge = new T.Shape();
    bridge.moveTo(-0.46, 0); bridge.lineTo(-0.46, 0.26); bridge.lineTo(0.46, 0.26); bridge.lineTo(0.46, 0);
    for (let i = 0; i < 3; i++) {
      const right = 0.40 - i * 0.28;
      bridge.lineTo(right, 0);
      bridge.bezierCurveTo(right, 0.20, right - 0.22, 0.20, right - 0.22, 0);
    }
    bridge.closePath();
    part(model, new T.ExtrudeGeometry(bridge, {depth: 0.18, bevelEnabled: false}), p.stone, 0, 0, -0.08);
    box(model, p.stone, 0.14, 0.38, 0.16, -0.38, 0.19, -0.16);
    part(model, new T.ConeGeometry(0.12, 0.14, 4), p.roof, -0.38, 0.44, -0.16).rotation.y = Math.PI / 4;
  } else if (node.kind === 'siege' || node.kind === 'city' || node.kind === 'capital') {
    const fort = new T.Shape();
    for (let i = 0; i < 16; i++) {
      const a = i * Math.PI / 8;
      const r = i % 2 === 0 ? 0.44 : 0.30;
      const x = r * Math.cos(a), y = r * Math.sin(a);
      if (i) fort.lineTo(x, y); else fort.moveTo(x, y);
    }
    fort.closePath();
    const wall = part(model, new T.ExtrudeGeometry(fort, {depth: 0.10, bevelEnabled: false}), p.stone);
    wall.rotation.x = -Math.PI / 2;
    const isCity = node.kind !== 'siege';
    box(model, p.stone, 0.32, 0.26, 0.24, 0, 0.22, 0);
    for (const sx of [-0.15, 0.15]) {
      box(model, p.stone, 0.13, isCity ? 0.52 : 0.32, 0.14, sx, isCity ? 0.34 : 0.24, 0.04);
      part(model, new T.ConeGeometry(0.11, isCity ? 0.38 : 0.18, 4), p.roof, sx, isCity ? 0.78 : 0.48, 0.04).rotation.y = Math.PI / 4;
    }
  } else {
    const isMill = node.id === 'ligny' || node.id === 'quatre-bras';
    if (isMill) {
      part(model, new T.CylinderGeometry(0.09, 0.15, 0.38, 8), p.stone, 0, 0.19, 0);
      part(model, new T.ConeGeometry(0.14, 0.18, 8), p.roof, 0, 0.46, 0);
      for (const angle of [0.67, 0.67 + Math.PI / 2]) {
        box(model, p.linen, 0.045, 0.48, 0.018, 0, 0.34, 0.12).rotation.z = angle;
      }
    } else {
      box(model, p.stone, 0.34, 0.22, 0.24, 0, 0.11, 0);
      const roof = part(model, new T.CylinderGeometry(0.20, 0.20, 0.38, 3), p.roof, 0, 0.27, 0);
      roof.rotation.z = Math.PI / 2;
    }
  }
}

export function campaignPieces(atlas: Atlas, progress: CampaignProgress) {
  const root = new T.Group();
  const p = palette();
  const terrain = atlas.terrain;
  const pieces = new Map<string, {
    base: T.Group;
    ring: T.MeshStandardMaterial;
    hoverRing: T.Mesh;
    hoverMat: T.MeshBasicMaterial;
    status: NodeStatus;
  }>();
  const anchors = new Map<string, T.Vector3>();
  const rayTargets: T.Object3D[] = [];

  for (const n of atlas.chapter.nodes) {
    const status = getNodeStatus(n, progress);
    const isFrance = status === 'conquered';
    // Keep towns anchored right on their true geographic road junctions!
    const [x, z] = terrain.geo(n.lon, n.lat);
    const h = terrain.terrainHeightAtXZ(x, z);
    const surface = new T.Vector3(x, h, z);
    anchors.set(n.id, surface);

    const base = new T.Group();
    base.position.copy(surface);
    base.scale.setScalar(TOWN_SCALE);
    base.userData.nodeId = n.id;
    root.add(base);

    const station = new T.Group();
    base.add(station);

    const plinthMat = isFrance ? p.plinthFr : p.plinthCo;
    const rimMat = isFrance ? finish('#85B4E6', .36, .42) : finish('#D9877E', .36, .44);
    const rimHeight = 0.08;
    const top = rimHeight + 0.10;

    castBatch(`town-v3/${n.id}/${isFrance ? 'fr' : 'co'}`, station, [...Object.values(p), rimMat], () => {
      turned(station, rimMat, [[0.56, 0], [0.60, 0.04], [0.58, rimHeight], [0.52, rimHeight + 0.03], [0, rimHeight + 0.03]]);
      turned(station, plinthMat, [[0.50, rimHeight + 0.02], [0.48, top], [0, top]]);
      const ornaments = new T.Group();
      ornaments.position.y = top;
      station.add(ornaments);
      landmark(ornaments, p, n);
      townFlag(ornaments, p, isFrance);
    });

    // Subtle hover/target highlight ring
    const hoverMat = new T.MeshBasicMaterial({
      color: '#ECC770',
      transparent: true,
      opacity: 0,
      side: T.DoubleSide,
      depthWrite: false,
    });
    const hoverRing = new T.Mesh(new T.RingGeometry(0.68, 0.90, 36), hoverMat);
    hoverRing.rotation.x = -Math.PI / 2;
    hoverRing.position.y = 0.06;
    base.add(hoverRing);

    // Generous invisible hit cylinder so clicking a town is effortless
    const hitMesh = new T.Mesh(
      new T.CylinderGeometry(0.92, 0.92, 1.3, 12),
      new T.MeshBasicMaterial({visible: false}),
    );
    hitMesh.position.y = 0.65;
    hitMesh.userData.nodeId = n.id;
    base.add(hitMesh);

    rayTargets.push(base);
    pieces.set(n.id, {base, ring: rimMat, hoverRing, hoverMat, status});
  }

  return {
    root,
    anchors,
    rayTargets,
    stamp(_id: string, _fraction = 0) {
      // Territory color wash handles capture feedback cleanly without cluttering wax seals
    },
    tick(t: number, _dt: number, _yaw: number, hover: string | null) {
      for (const [id, piece] of pieces) {
        const isHover = id === hover;
        const isFr = piece.status === 'conquered';
        piece.ring.emissive.set(isHover ? '#E8C572' : isFr ? '#2A5A90' : '#8F2D27');
        piece.ring.emissiveIntensity = isHover ? 0.58 : 0.14;
        if (isHover) {
          const pulse = 0.5 + 0.5 * Math.sin(t * 5.0);
          piece.hoverMat.opacity = 0.52 + 0.32 * pulse;
          const s = 1.0 + 0.12 * pulse;
          piece.hoverRing.scale.set(s, s, 1);
        } else {
          piece.hoverMat.opacity = 0;
        }
      }
    },
  };
}
