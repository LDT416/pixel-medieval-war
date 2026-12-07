import * as T from 'three';
import {getNodeStatus, type CampaignNode, type CampaignProgress} from './campaignState';
import {box,castBatch,finish,part,turned} from './campaignMap3dTable';
import {type Atlas} from './campaignMap3dTerrain';
import type {GrandSubFaction} from './europeGrandTheater';

// Grand Europe town landmark scale multiplied by cityTier
const TOWN_SCALE = 0.72;
const TIER_SCALE: Record<NonNullable<CampaignNode['cityTier']>, number> = {
  capital: 1.24,
  metropolis: 1.04,
  fortress: 0.98,
  town: 0.86,
};

const FACTION_STYLE: Record<GrandSubFaction, {plinth: string; rim: string; emissive: string}> = {
  france: {plinth: '#214672', rim: '#85B4E6', emissive: '#2A5A90'},
  britain: {plinth: '#7C2521', rim: '#D9877E', emissive: '#8F2D27'},
  prussia: {plinth: '#35404E', rim: '#9AA8B8', emissive: '#4D5E73'},
  austria: {plinth: '#8A6728', rim: '#E6C677', emissive: '#A27B2E'},
};

const ALL_SUBFACTIONS: GrandSubFaction[] = ['france', 'britain', 'prussia', 'austria'];

function palette() {
  const blue = finish('#224B7C', .14, .56);
  const red = finish('#9A2B26', .14, .56);
  const linen = finish('#E2D9C5', .05, .74);
  const black = finish('#22262E', .14, .64);
  const imperialGold = finish('#D7A943', .26, .46);
  blue.side = red.side = linen.side = black.side = imperialGold.side = T.DoubleSide;
  return {
    gold: finish('#C9A868', .44, .42),
    bronze: finish('#9C845A', .35, .56),
    wood: finish('#664635', .08, .66),
    stone: finish('#A29988', .06, .76),
    roof: finish('#464B50', .08, .72),
    linen,
    blue,
    red,
    black,
    imperialGold,
    iron: finish('#3A3B3D', .34, .6),
  };
}
type Paint = ReturnType<typeof palette>;

function buildFlagGeometries() {
  return {
    tricolorStrip: new T.PlaneGeometry(0.125, 0.27),
    bannerField: new T.PlaneGeometry(0.37, 0.26),
    crossH: new T.BoxGeometry(0.30, 0.048, 0.015),
    crossV: new T.BoxGeometry(0.048, 0.21, 0.015),
    auStripe: new T.BoxGeometry(0.37, 0.09, 0.015),
    pole: new T.CylinderGeometry(0.019, 0.023, 0.92, 8),
    finial: new T.OctahedronGeometry(0.058, 0),
  };
}
type FlagGeos = ReturnType<typeof buildFlagGeometries>;

function buildFactionFlags(
  parent: T.Group,
  p: Paint,
  geos: FlagGeos,
  active: GrandSubFaction,
): Record<GrandSubFaction, T.Group> {
  // Shared gilded flagpole + finial
  const pole = part(parent, geos.pole, p.gold, -0.26, 0.46, -0.04);
  pole.castShadow = true;
  part(parent, geos.finial, p.gold, -0.26, 0.96, -0.04);

  const flags = {} as Record<GrandSubFaction, T.Group>;

  // 1. France: vertical tricolor
  const fr = new T.Group();
  const frDyes = [p.blue, p.linen, p.red];
  for (let i = 0; i < 3; i++) {
    part(fr, geos.tricolorStrip, frDyes[i], -0.19 + i * 0.125, 0.74, -0.04);
  }
  fr.visible = active === 'france';
  parent.add(fr);
  flags.france = fr;

  // 2. Britain: crimson field with white cross
  const gb = new T.Group();
  part(gb, geos.bannerField, p.red, -0.065, 0.74, -0.04);
  part(gb, geos.crossH, p.linen, -0.065, 0.74, -0.04);
  part(gb, geos.crossV, p.linen, -0.065, 0.74, -0.04);
  gb.visible = active === 'britain';
  parent.add(gb);
  flags.britain = gb;

  // 3. Prussia: white field with black iron cross
  const pr = new T.Group();
  part(pr, geos.bannerField, p.linen, -0.065, 0.74, -0.04);
  part(pr, geos.crossH, p.black, -0.065, 0.74, -0.04);
  part(pr, geos.crossV, p.black, -0.065, 0.74, -0.04);
  pr.visible = active === 'prussia';
  parent.add(pr);
  flags.prussia = pr;

  // 4. Austria: gold-black Habsburg imperial banner
  const au = new T.Group();
  part(au, geos.bannerField, p.imperialGold, -0.065, 0.74, -0.04);
  part(au, geos.auStripe, p.black, -0.065, 0.795, -0.04);
  au.visible = active === 'austria';
  parent.add(au);
  flags.austria = au;

  return flags;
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
  const flagGeos = buildFlagGeometries();
  const hoverRingGeo = new T.RingGeometry(0.68, 0.90, 36);
  const hitCylinderGeo = new T.CylinderGeometry(1.15, 1.15, 1.8, 12);
  const hitInvisibleMat = new T.MeshBasicMaterial({visible: false});
  const terrain = atlas.terrain;
  const pieces = new Map<string, {
    base: T.Group;
    node: CampaignNode;
    ring: T.MeshStandardMaterial;
    plinthMat: T.MeshStandardMaterial;
    flags: Record<GrandSubFaction, T.Group>;
    hoverRing: T.Mesh;
    hoverMat: T.MeshBasicMaterial;
    owner: 'france' | 'coalition';
    subFaction: GrandSubFaction;
  }>();
  const anchors = new Map<string, T.Vector3>();
  const rayTargets: T.Object3D[] = [];
  const useInitial = progress.conquered.length === 0;
  const sharedFinishes = Object.values(p);

  for (const n of atlas.chapter.nodes) {
    const status = getNodeStatus(n, progress);
    const owner: 'france' | 'coalition' =
      status === 'conquered' || (useInitial && n.initialOwner === 'france') ? 'france' : 'coalition';
    const subFaction: GrandSubFaction =
      owner === 'france'
        ? 'france'
        : (n.initialSubFaction && n.initialSubFaction !== 'france' ? n.initialSubFaction : 'britain');
    const style = FACTION_STYLE[subFaction];

    // Keep towns anchored right on their true geographic road junctions!
    const [x, z] = terrain.geo(n.lon, n.lat);
    const h = terrain.terrainHeightAtXZ(x, z);
    const surface = new T.Vector3(x, h, z);
    anchors.set(n.id, surface);

    const tierMul = n.cityTier ? TIER_SCALE[n.cityTier] : 1.0;
    const base = new T.Group();
    base.position.copy(surface);
    base.scale.setScalar(TOWN_SCALE * tierMul);
    base.userData.nodeId = n.id;
    root.add(base);

    const station = new T.Group();
    base.add(station);

    const plinthMat = finish(style.plinth, .18, .50);
    const rimMat = finish(style.rim, .36, .42);
    const rimHeight = 0.08;
    const top = rimHeight + 0.10;

    castBatch(`town-v4/${n.id}`, station, [...sharedFinishes, rimMat, plinthMat], () => {
      turned(station, rimMat, [[0.56, 0], [0.60, 0.04], [0.58, rimHeight], [0.52, rimHeight + 0.03], [0, rimHeight + 0.03]]);
      turned(station, plinthMat, [[0.50, rimHeight + 0.02], [0.48, top], [0, top]]);
      const ornaments = new T.Group();
      ornaments.position.y = top;
      station.add(ornaments);
      landmark(ornaments, p, n);
    });

    // Dynamic 4-faction flag switcher (zero-GC live ownership updates)
    const flagAnchor = new T.Group();
    flagAnchor.position.y = top;
    base.add(flagAnchor);
    const flags = buildFactionFlags(flagAnchor, p, flagGeos, subFaction);

    // Subtle hover/target highlight ring
    const hoverMat = new T.MeshBasicMaterial({
      color: '#ECC770',
      transparent: true,
      opacity: 0,
      side: T.DoubleSide,
      depthWrite: false,
    });
    const hoverRing = new T.Mesh(hoverRingGeo, hoverMat);
    hoverRing.rotation.x = -Math.PI / 2;
    hoverRing.position.y = 0.06;
    base.add(hoverRing);

    // Generous invisible hit cylinder so clicking a town across Europe is effortless
    const hitMesh = new T.Mesh(hitCylinderGeo, hitInvisibleMat);
    hitMesh.position.y = 0.9;
    hitMesh.userData.nodeId = n.id;
    base.add(hitMesh);

    rayTargets.push(base);
    pieces.set(n.id, {base, node: n, ring: rimMat, plinthMat, flags, hoverRing, hoverMat, owner, subFaction});
  }

  return {
    root,
    anchors,
    rayTargets,
    stamp(_id: string, _fraction = 0) {
      // Territory color wash handles capture feedback cleanly without cluttering wax seals
    },
    syncOwners(
      owners: Record<string, 'france' | 'coalition'>,
      subOwners?: Record<string, GrandSubFaction>,
    ) {
      for (const [id, piece] of pieces) {
        const nextOwner: 'france' | 'coalition' = owners[id] === 'france' ? 'france' : 'coalition';
        const dynSub = subOwners?.[id];
        const nextSub: GrandSubFaction =
          nextOwner === 'france'
            ? 'france'
            : (dynSub && dynSub !== 'france'
                ? dynSub
                : (piece.node.initialSubFaction && piece.node.initialSubFaction !== 'france'
                    ? piece.node.initialSubFaction
                    : 'britain'));
        if (piece.owner === nextOwner && piece.subFaction === nextSub) continue;
        piece.owner = nextOwner;
        piece.subFaction = nextSub;
        const style = FACTION_STYLE[nextSub];
        piece.plinthMat.color.set(style.plinth);
        piece.ring.color.set(style.rim);
        for (const f of ALL_SUBFACTIONS) {
          piece.flags[f].visible = f === nextSub;
        }
      }
    },
    tick(t: number, _dt: number, _yaw: number, hover: string | null) {
      for (const [id, piece] of pieces) {
        const isHover = id === hover;
        const style = FACTION_STYLE[piece.subFaction];
        piece.ring.emissive.set(isHover ? '#E8C572' : style.emissive);
        piece.ring.emissiveIntensity = isHover ? 0.58 : 0.16;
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
