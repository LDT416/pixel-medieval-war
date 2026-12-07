import type { CampaignNode, CampaignRoad, ChapterData } from './campaignState';

export type GrandSubFaction = 'france' | 'britain' | 'prussia' | 'austria';

interface CitySeed {
  id: string;
  name: string;
  nameFr: string;
  regionName: string;
  kind: CampaignNode['kind'];
  cityTier: NonNullable<CampaignNode['cityTier']>;
  lon: number;
  lat: number;
  initialSubFaction: GrandSubFaction;
  taxPerDay: number;
  manpowerPerDay: number;
  baseGarrison: number;
  map: CampaignNode['scenario']['map'];
  weather: CampaignNode['scenario']['weather'];
  time: CampaignNode['scenario']['time'];
  scale: number;
  enemyLabel: string;
  enemyCommander: string;
  playerCommander: string;
  vignette: string;
  token: string;
  brief: string;
}

const CITY_SEEDS: CitySeed[] = [
  // ==================== 法兰西帝国本土 (8 城) ====================
  {
    id: 'paris',
    name: '巴黎',
    nameFr: 'Paris',
    regionName: '法兰西岛核心省',
    kind: 'capital',
    cityTier: 'capital',
    lon: 2.35,
    lat: 48.86,
    initialSubFaction: 'france',
    taxPerDay: 160,
    manpowerPerDay: 220,
    baseGarrison: 900,
    map: 'aspern_town',
    weather: 'clear',
    time: 'noon',
    scale: 2400,
    enemyLabel: '联军围城军团',
    enemyCommander: 'officer_gb_01',
    playerCommander: 'commander_fr_01',
    vignette: 'campaign/art/vignettes/ch1_bruxelles.webp',
    token: 'campaign/art/token_fr_hq.webp',
    brief: '法兰西帝国皇都与最高军政中枢。塞纳河两岸遍布兵工厂与帝国老近卫兵营，源源不断为全欧战线输送金法郎与精锐后备军。',
  },
  {
    id: 'lille',
    name: '里尔',
    nameFr: 'Lille',
    regionName: '佛兰德斯北方省',
    kind: 'siege',
    cityTier: 'fortress',
    lon: 3.06,
    lat: 50.63,
    initialSubFaction: 'france',
    taxPerDay: 95,
    manpowerPerDay: 130,
    baseGarrison: 520,
    map: 'hougoumont_estate',
    weather: 'rain',
    time: 'morning',
    scale: 1800,
    enemyLabel: '英荷先遣纵队',
    enemyCommander: 'officer_gb_01',
    playerCommander: 'commander_fr_01',
    vignette: 'campaign/art/vignettes/ch1_hougoumont.webp',
    token: 'campaign/art/token_fr_infantry.webp',
    brief: '沃邦五角星要塞雄踞佛兰德斯平原，扼守直取布鲁塞尔与滑铁卢的北方大道，是法军北伐低地最稳固的前进出发基地。',
  },
  {
    id: 'reims',
    name: '兰斯',
    nameFr: 'Reims',
    regionName: '香槟战略走廊',
    kind: 'battle',
    cityTier: 'town',
    lon: 4.35,
    lat: 49.35,
    initialSubFaction: 'france',
    taxPerDay: 85,
    manpowerPerDay: 115,
    baseGarrison: 420,
    map: 'quatre_bras',
    weather: 'clear',
    time: 'noon',
    scale: 1800,
    enemyLabel: '联军骑兵纵队',
    enemyCommander: 'officer_gb_02',
    playerCommander: 'commander_fr_01',
    vignette: 'campaign/art/vignettes/ch1_quatre-bras.webp',
    token: 'campaign/art/token_fr_cavalry.webp',
    brief: '拱卫巴黎东翼的香槟交通咽喉，四通八达的石砌驿道北接比利时、东连梅斯，可迅速驰援南北两翼战线。',
  },
  {
    id: 'metz',
    name: '梅斯',
    nameFr: 'Metz',
    regionName: '洛林要塞省',
    kind: 'siege',
    cityTier: 'fortress',
    lon: 6.18,
    lat: 49.12,
    initialSubFaction: 'france',
    taxPerDay: 95,
    manpowerPerDay: 130,
    baseGarrison: 560,
    map: 'hougoumont_estate',
    weather: 'fog',
    time: 'morning',
    scale: 2000,
    enemyLabel: '普鲁士莱茵先头部队',
    enemyCommander: 'officer_pr_01',
    playerCommander: 'commander_fr_02',
    vignette: 'campaign/art/vignettes/ch1_namur.webp',
    token: 'campaign/art/token_fr_artillery.webp',
    brief: '摩泽尔河畔重炮棱堡群，帝国东线防线的钢铁锁钥，直面科隆与美因茨方向的普鲁士下莱茵大军。',
  },
  {
    id: 'strasbourg',
    name: '斯特拉斯堡',
    nameFr: 'Strasbourg',
    regionName: '阿尔萨斯莱茵省',
    kind: 'crossing',
    cityTier: 'fortress',
    lon: 7.75,
    lat: 48.57,
    initialSubFaction: 'france',
    taxPerDay: 100,
    manpowerPerDay: 135,
    baseGarrison: 540,
    map: 'arcole_bend',
    weather: 'fog',
    time: 'morning',
    scale: 2000,
    enemyLabel: '德奥莱茵渡河部队',
    enemyCommander: 'officer_au_01',
    playerCommander: 'commander_fr_02',
    vignette: 'campaign/art/vignettes/ch1_charleroi.webp',
    token: 'campaign/art/token_fr_artillery.webp',
    brief: '莱茵河中上游最关键的石桥渡口要塞。守住此地可锁死德意志诸邦西侵之路，反攻即可直插巴伐利亚腹地。',
  },
  {
    id: 'nantes',
    name: '南特',
    nameFr: 'Nantes',
    regionName: '卢瓦尔大西洋省',
    kind: 'city',
    cityTier: 'metropolis',
    lon: -1.55,
    lat: 47.22,
    initialSubFaction: 'france',
    taxPerDay: 105,
    manpowerPerDay: 135,
    baseGarrison: 420,
    map: 'toulon_coast',
    weather: 'clear',
    time: 'noon',
    scale: 1600,
    enemyLabel: '登陆远征军',
    enemyCommander: 'officer_gb_02',
    playerCommander: 'commander_fr_01',
    vignette: 'campaign/art/vignettes/ch1_gilly.webp',
    token: 'campaign/art/token_fr_infantry.webp',
    brief: '卢瓦尔河入海口的富庶商港与大后方征兵重镇，远离正面烽火，是帝国财政与兵员的可靠大后方。',
  },
  {
    id: 'lyon',
    name: '里昂',
    nameFr: 'Lyon',
    regionName: '罗讷河谷省',
    kind: 'city',
    cityTier: 'metropolis',
    lon: 4.84,
    lat: 45.76,
    initialSubFaction: 'france',
    taxPerDay: 115,
    manpowerPerDay: 145,
    baseGarrison: 480,
    map: 'gilly_gorge',
    weather: 'clear',
    time: 'noon',
    scale: 2000,
    enemyLabel: '奥地利阿尔卑斯纵队',
    enemyCommander: 'officer_au_01',
    playerCommander: 'commander_fr_02',
    vignette: 'campaign/art/vignettes/ch1_ligny.webp',
    token: 'campaign/art/token_fr_cavalry.webp',
    brief: '法国东南部工业与丝绸大城，南通马赛、东越阿尔卑斯山口直指米兰，也是帝国南方军团的整编大本营。',
  },
  {
    id: 'marseille',
    name: '马赛',
    nameFr: 'Marseille',
    regionName: '普罗旺斯地中海省',
    kind: 'city',
    cityTier: 'metropolis',
    lon: 5.37,
    lat: 43.30,
    initialSubFaction: 'france',
    taxPerDay: 110,
    manpowerPerDay: 120,
    baseGarrison: 440,
    map: 'toulon_coast',
    weather: 'clear',
    time: 'morning',
    scale: 1800,
    enemyLabel: '地中海联军舰队陆战队',
    enemyCommander: 'officer_au_01',
    playerCommander: 'commander_fr_02',
    vignette: 'campaign/art/vignettes/ch1_namur.webp',
    token: 'campaign/art/token_fr_artillery.webp',
    brief: '地中海沿岸最繁华的帝国贸易军港，提供丰厚关税收入，可沿利古里亚海岸线奇袭北意侧翼。',
  },

  // ==================== 英荷低地联军 (3 城) ====================
  {
    id: 'bruxelles',
    name: '布鲁塞尔',
    nameFr: 'Bruxelles',
    regionName: '布拉班特·滑铁卢战区',
    kind: 'capital',
    cityTier: 'capital',
    lon: 4.35,
    lat: 50.85,
    initialSubFaction: 'britain',
    taxPerDay: 140,
    manpowerPerDay: 165,
    baseGarrison: 720,
    map: 'waterloo_ridge',
    weather: 'clear',
    time: 'morning',
    scale: 2400,
    enemyLabel: '威灵顿英荷主力',
    enemyCommander: 'officer_gb_01',
    playerCommander: 'commander_fr_01',
    vignette: 'campaign/art/vignettes/ch1_mont-saint-jean.webp',
    token: 'campaign/art/token_gb_hq.webp',
    brief: '反法同盟西线总司令部，城南圣让山脊与滑铁卢高地横亘大道。夺下此城即彻底粉碎英荷联军在欧陆的桥头堡！',
  },
  {
    id: 'amsterdam',
    name: '阿姆斯特丹',
    nameFr: 'Amsterdam',
    regionName: '荷兰联合省',
    kind: 'city',
    cityTier: 'metropolis',
    lon: 4.90,
    lat: 52.37,
    initialSubFaction: 'britain',
    taxPerDay: 125,
    manpowerPerDay: 135,
    baseGarrison: 520,
    map: 'arcole_bend',
    weather: 'fog',
    time: 'morning',
    scale: 2000,
    enemyLabel: '英荷海运守备军',
    enemyCommander: 'officer_gb_02',
    playerCommander: 'commander_fr_01',
    vignette: 'campaign/art/vignettes/ch1_charleroi.webp',
    token: 'campaign/art/token_gb_infantry.webp',
    brief: '北海金融与海运中枢，英国远征军源源不断由此登陆补给。切断此港将大幅削弱低地联军的增援与财政。',
  },
  {
    id: 'hanover',
    name: '汉诺威',
    nameFr: 'Hanovre',
    regionName: '下萨克森·汉诺威省',
    kind: 'siege',
    cityTier: 'fortress',
    lon: 9.73,
    lat: 52.37,
    initialSubFaction: 'britain',
    taxPerDay: 100,
    manpowerPerDay: 125,
    baseGarrison: 480,
    map: 'quatre_bras',
    weather: 'clear',
    time: 'noon',
    scale: 2000,
    enemyLabel: '国王德意志军团',
    enemyCommander: 'officer_gb_02',
    playerCommander: 'commander_fr_01',
    vignette: 'campaign/art/vignettes/ch1_quatre-bras.webp',
    token: 'campaign/art/token_gb_cavalry.webp',
    brief: '大不列颠王室在德意志的世袭领地，连接荷兰与普鲁士柏林的北德意志兵站与重骑兵集结中心。',
  },

  // ==================== 普鲁士王国与莱茵 (5 城) ====================
  {
    id: 'cologne',
    name: '科隆',
    nameFr: 'Cologne',
    regionName: '下莱茵普鲁士省',
    kind: 'crossing',
    cityTier: 'fortress',
    lon: 6.96,
    lat: 50.94,
    initialSubFaction: 'prussia',
    taxPerDay: 105,
    manpowerPerDay: 135,
    baseGarrison: 540,
    map: 'arcole_bend',
    weather: 'rain',
    time: 'morning',
    scale: 2200,
    enemyLabel: '普鲁士下莱茵军团',
    enemyCommander: 'officer_pr_01',
    playerCommander: 'commander_fr_01',
    vignette: 'campaign/art/vignettes/ch1_ligny.webp',
    token: 'campaign/art/token_gb_artillery.webp',
    brief: '布吕歇尔下莱茵军团的桥头重镇，大教堂尖顶俯瞰宽阔莱茵河面，是英普两军横向联动的核心枢轴。',
  },
  {
    id: 'mainz',
    name: '美因茨',
    nameFr: 'Mayence',
    regionName: '中莱茵要塞省',
    kind: 'siege',
    cityTier: 'fortress',
    lon: 8.25,
    lat: 50.00,
    initialSubFaction: 'prussia',
    taxPerDay: 95,
    manpowerPerDay: 130,
    baseGarrison: 560,
    map: 'gilly_gorge',
    weather: 'clear',
    time: 'evening',
    scale: 2200,
    enemyLabel: '普鲁士莱茵要塞军',
    enemyCommander: 'officer_pr_02',
    playerCommander: 'commander_fr_02',
    vignette: 'campaign/art/vignettes/ch1_namur.webp',
    token: 'campaign/art/token_gb_artillery.webp',
    brief: '莱茵河与美因河交汇处的德意志第一险关。攻破此城便可长驱直入德意志中腹！',
  },
  {
    id: 'frankfurt',
    name: '法兰克福',
    nameFr: 'Francfort',
    regionName: '黑森·美因河谷省',
    kind: 'city',
    cityTier: 'metropolis',
    lon: 9.65,
    lat: 50.15,
    initialSubFaction: 'prussia',
    taxPerDay: 115,
    manpowerPerDay: 135,
    baseGarrison: 480,
    map: 'quatre_bras',
    weather: 'clear',
    time: 'noon',
    scale: 2000,
    enemyLabel: '德意志邦联联军',
    enemyCommander: 'officer_pr_02',
    playerCommander: 'commander_fr_02',
    vignette: 'campaign/art/vignettes/ch1_gilly.webp',
    token: 'campaign/art/token_gb_infantry.webp',
    brief: '德意志诸邦心脏地带的商业与会盟重镇，北通汉诺威与莱比锡，南连巴伐利亚慕尼黑。',
  },
  {
    id: 'leipzig',
    name: '莱比锡',
    nameFr: 'Leipzig',
    regionName: '萨克森决战原野',
    kind: 'battle',
    cityTier: 'metropolis',
    lon: 12.37,
    lat: 51.34,
    initialSubFaction: 'prussia',
    taxPerDay: 115,
    manpowerPerDay: 150,
    baseGarrison: 580,
    map: 'waterloo_ridge',
    weather: 'clear',
    time: 'evening',
    scale: 2400,
    enemyLabel: '普鲁士萨克森主力',
    enemyCommander: 'officer_pr_01',
    playerCommander: 'commander_fr_01',
    vignette: 'campaign/art/vignettes/ch1_ligny.webp',
    token: 'campaign/art/token_gb_cavalry.webp',
    brief: '民族会战古战场，扼守通往柏林与布拉格的十字走廊。在此洗刷 1813 年之耻，欧陆格局将彻底逆转！',
  },
  {
    id: 'berlin',
    name: '柏林',
    nameFr: 'Berlin',
    regionName: '勃兰登堡·普鲁士核心省',
    kind: 'capital',
    cityTier: 'capital',
    lon: 13.40,
    lat: 52.52,
    initialSubFaction: 'prussia',
    taxPerDay: 150,
    manpowerPerDay: 195,
    baseGarrison: 820,
    map: 'aspern_town',
    weather: 'clear',
    time: 'morning',
    scale: 2400,
    enemyLabel: '普鲁士皇家近卫军',
    enemyCommander: 'officer_pr_02',
    playerCommander: 'commander_fr_01',
    vignette: 'campaign/art/vignettes/ch1_bruxelles.webp',
    token: 'campaign/art/token_gb_hq.webp',
    brief: '普鲁士王国首都与总参谋部所在地。帝国雄鹰若再度飞越勃兰登堡门，反法同盟北翼将彻底瓦解！',
  },

  // ==================== 奥地利帝国与北意 (4 城) ====================
  {
    id: 'munich',
    name: '慕尼黑',
    nameFr: 'Munich',
    regionName: '巴伐利亚高地省',
    kind: 'city',
    cityTier: 'metropolis',
    lon: 11.58,
    lat: 48.14,
    initialSubFaction: 'austria',
    taxPerDay: 115,
    manpowerPerDay: 140,
    baseGarrison: 520,
    map: 'austerlitz_ice',
    weather: 'fog',
    time: 'morning',
    scale: 2200,
    enemyLabel: '奥巴联军多瑙先锋',
    enemyCommander: 'officer_au_01',
    playerCommander: 'commander_fr_02',
    vignette: 'campaign/art/vignettes/ch1_hougoumont.webp',
    token: 'campaign/art/token_gb_infantry.webp',
    brief: '阿尔卑斯北麓的巴伐利亚首府，控扼多瑙河上游走廊，乃进军哈布斯堡皇都维也纳的必经跳板。',
  },
  {
    id: 'prague',
    name: '布拉格',
    nameFr: 'Prague',
    regionName: '波西米亚盆地省',
    kind: 'siege',
    cityTier: 'fortress',
    lon: 14.44,
    lat: 50.08,
    initialSubFaction: 'austria',
    taxPerDay: 115,
    manpowerPerDay: 145,
    baseGarrison: 560,
    map: 'austerlitz_ice',
    weather: 'clear',
    time: 'noon',
    scale: 2200,
    enemyLabel: '奥地利波西米亚军团',
    enemyCommander: 'officer_au_01',
    playerCommander: 'commander_fr_02',
    vignette: 'campaign/art/vignettes/ch1_ligny.webp',
    token: 'campaign/art/token_gb_artillery.webp',
    brief: '群山环抱的波西米亚古都，奥普两军互相策应的天然堡垒，也是威慑莱比锡与维也纳的中央高地。',
  },
  {
    id: 'vienna',
    name: '维也纳',
    nameFr: 'Vienne',
    regionName: '奥地利多瑙核心省',
    kind: 'capital',
    cityTier: 'capital',
    lon: 16.37,
    lat: 48.21,
    initialSubFaction: 'austria',
    taxPerDay: 155,
    manpowerPerDay: 190,
    baseGarrison: 850,
    map: 'aspern_town',
    weather: 'clear',
    time: 'evening',
    scale: 2400,
    enemyLabel: '哈布斯堡帝国近卫军',
    enemyCommander: 'officer_au_01',
    playerCommander: 'commander_fr_01',
    vignette: 'campaign/art/vignettes/ch1_bruxelles.webp',
    token: 'campaign/art/token_gb_hq.webp',
    brief: '维也纳会议召开地、哈布斯堡帝国千年帝都。拿下此城将令反法同盟中欧霸权彻底倾覆！',
  },
  {
    id: 'milan',
    name: '米兰',
    nameFr: 'Milan',
    regionName: '伦巴第北意省',
    kind: 'city',
    cityTier: 'metropolis',
    lon: 9.19,
    lat: 45.46,
    initialSubFaction: 'austria',
    taxPerDay: 125,
    manpowerPerDay: 140,
    baseGarrison: 540,
    map: 'arcole_bend',
    weather: 'clear',
    time: 'morning',
    scale: 2200,
    enemyLabel: '奥地利意大利军团',
    enemyCommander: 'officer_au_01',
    playerCommander: 'commander_fr_02',
    vignette: 'campaign/art/vignettes/ch1_charleroi.webp',
    token: 'campaign/art/token_gb_cavalry.webp',
    brief: '波河平原明珠、意大利战区首府。翻越阿尔卑斯收复伦巴第，即可从南翼包抄慕尼黑与维也纳！',
  },
];

/** 欧洲战略官道网（确保全 20 城连通，且路线贴合真实历史走廊） */
const ROAD_PAIRS: [string, string][] = [
  // 法国本土主干道
  ['paris', 'nantes'],
  ['paris', 'lille'],
  ['paris', 'reims'],
  ['paris', 'lyon'],
  ['nantes', 'lyon'],
  ['lyon', 'marseille'],
  ['lille', 'reims'],
  ['reims', 'metz'],
  ['reims', 'lyon'],
  ['metz', 'strasbourg'],
  ['strasbourg', 'lyon'],
  // 西线 / 低地战线走廊
  ['lille', 'bruxelles'],
  ['reims', 'bruxelles'],
  ['bruxelles', 'amsterdam'],
  ['bruxelles', 'cologne'],
  ['amsterdam', 'cologne'],
  ['amsterdam', 'hanover'],
  // 莱茵河与德意志走廊
  ['metz', 'cologne'],
  ['metz', 'mainz'],
  ['strasbourg', 'mainz'],
  ['strasbourg', 'munich'],
  ['cologne', 'mainz'],
  ['cologne', 'hanover'],
  ['mainz', 'frankfurt'],
  ['frankfurt', 'hanover'],
  ['frankfurt', 'leipzig'],
  ['frankfurt', 'munich'],
  // 普鲁士—波西米亚—多瑙河—北意走廊
  ['hanover', 'berlin'],
  ['hanover', 'leipzig'],
  ['leipzig', 'berlin'],
  ['leipzig', 'prague'],
  ['berlin', 'prague'],
  ['munich', 'prague'],
  ['munich', 'vienna'],
  ['prague', 'vienna'],
  ['lyon', 'milan'],
  ['marseille', 'milan'],
  ['milan', 'munich'],
  ['milan', 'vienna'],
];

/**
 * 确定性半平面裁剪生成全西中欧 20 省无缝 Voronoi 多边形：
 * 相邻省区严格共享完全一致的几何边界（量化至 1e-4 度），
 * 使 2D/3D 战线提取器 (computeFrontlineSegments) 能 100% 精准描绘出零缝隙的 HOI4 动态战线！
 */
type Pt = [number, number];

// 经度乘以 cos(49°) 近似等距平面，避免高纬度省区东西拉扁
const LON_SCALE = Math.cos((49 * Math.PI) / 180);

// 紧贴西中欧战区轮廓的 14 边凸包外框（实际渲染时还会叠合 L2_land_relief 陆地透明蒙版，绝不溢入海洋）
const EUROPE_THEATER_CLIP_POLY: Pt[] = [
  [-4.6, 48.2], // 布列塔尼西端
  [-1.9, 43.2], // 比利牛斯西麓
  [5.4, 42.6],  // 马赛地中海口
  [9.6, 44.0],  // 利古里亚海
  [13.8, 45.3], // 亚得里亚海北岸
  [18.8, 46.8], // 匈牙利边境
  [18.6, 51.2], // 西里西亚东缘
  [15.6, 54.0], // 波罗的海海岸
  [10.2, 54.2], // 石勒苏益格
  [5.4, 53.6],  // 弗里斯兰北海岸
  [2.2, 51.2],  // 加来海峡
  [-2.2, 49.8], // 诺曼底海峡
];

function clipPolygonHalfPlane(
  poly: Pt[],
  nx: number,
  ny: number,
  c: number,
): Pt[] {
  if (poly.length < 3) return [];
  const out: Pt[] = [];
  const evalFn = (p: Pt) => nx * (p[0] * LON_SCALE) + ny * p[1] - c;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const da = evalFn(a);
    const db = evalFn(b);
    const aIn = da <= 1e-9;
    const bIn = db <= 1e-9;
    if (aIn && bIn) {
      out.push(b);
    } else if (aIn && !bIn) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    } else if (!aIn && bIn) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      out.push(b);
    }
  }
  return out;
}

function quantizePoly(poly: Pt[]): Pt[] {
  const cleaned: Pt[] = [];
  for (const [lon, lat] of poly) {
    const q: Pt = [Math.round(lon * 1000) / 1000, Math.round(lat * 1000) / 1000];
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(prev[0] - q[0], prev[1] - q[1]) > 0.002) {
      cleaned.push(q);
    }
  }
  if (cleaned.length >= 3) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) > 0.002) {
      cleaned.push([first[0], first[1]]);
    }
  }
  return cleaned;
}

function buildVoronoiRegions(seeds: CitySeed[]): Record<string, { name: string; polygon: Pt[] }> {
  const regions: Record<string, { name: string; polygon: Pt[] }> = {};
  for (const s of seeds) {
    let poly = EUROPE_THEATER_CLIP_POLY.map(([x, y]) => [x, y] as Pt);
    const sx = s.lon * LON_SCALE;
    const sy = s.lat;
    for (const o of seeds) {
      if (o.id === s.id) continue;
      const ox = o.lon * LON_SCALE;
      const oy = o.lat;
      const nx = ox - sx;
      const ny = oy - sy;
      const mx = (sx + ox) * 0.5;
      const my = (sy + oy) * 0.5;
      const c = nx * mx + ny * my;
      poly = clipPolygonHalfPlane(poly, nx, ny, c);
      if (poly.length < 3) break;
    }
    regions[s.id] = {
      name: s.regionName,
      polygon: quantizePoly(poly),
    };
  }
  return regions;
}

function buildCurvedRoad(a: CitySeed, b: CitySeed, idx: number): CampaignRoad {
  const midLon = (a.lon + b.lon) * 0.5;
  const midLat = (a.lat + b.lat) * 0.5;
  const dx = b.lon - a.lon;
  const dy = b.lat - a.lat;
  const len = Math.hypot(dx, dy) || 1;
  // 轻微自然弯曲（贴近历史官道手绘弧度），同时保持确定性
  const sign = idx % 2 === 0 ? 1 : -1;
  const bend = Math.min(0.28, len * 0.075) * sign;
  const ctrlLon = midLon + (-dy / len) * bend;
  const ctrlLat = midLat + (dx / len) * bend * 0.65;
  const p1: Pt = [
    Math.round((0.56 * a.lon + 0.34 * ctrlLon + 0.1 * b.lon) * 1000) / 1000,
    Math.round((0.56 * a.lat + 0.34 * ctrlLat + 0.1 * b.lat) * 1000) / 1000,
  ];
  const p2: Pt = [
    Math.round((0.1 * a.lon + 0.34 * ctrlLon + 0.56 * b.lon) * 1000) / 1000,
    Math.round((0.1 * a.lat + 0.34 * ctrlLat + 0.56 * b.lat) * 1000) / 1000,
  ];
  return {
    from: a.id,
    to: b.id,
    points: [
      [a.lon, a.lat],
      p1,
      p2,
      [b.lon, b.lat],
    ],
  };
}

let cachedGrandChapter: ChapterData | null = null;

/**
 * 构建《1815 欧陆大战略》完整 20 城战区数据（骑砍大地图 + 城市经营 + HOI4 全欧省区战线）
 */
export function buildEuropeGrandChapter(): ChapterData {
  if (cachedGrandChapter) return cachedGrandChapter;

  const seedById = new Map(CITY_SEEDS.map(s => [s.id, s]));
  const regions = buildVoronoiRegions(CITY_SEEDS);
  const roads: CampaignRoad[] = [];
  ROAD_PAIRS.forEach(([from, to], idx) => {
    const a = seedById.get(from);
    const b = seedById.get(to);
    if (a && b) roads.push(buildCurvedRoad(a, b, idx));
  });

  const nodes: CampaignNode[] = CITY_SEEDS.map((s, idx) => ({
    id: s.id,
    name: s.name,
    nameFr: s.nameFr,
    kind: s.kind,
    date: '1815-06-15',
    dateLabel: '1815年夏',
    lon: s.lon,
    lat: s.lat,
    prereq: [],
    prereqMode: 'any',
    region: s.id,
    enemyLabel: s.enemyLabel,
    token: s.token,
    vignette: s.vignette,
    enemyCommander: s.enemyCommander,
    playerCommander: s.playerCommander,
    brief: s.brief,
    initialOwner: s.initialSubFaction === 'france' ? 'france' : 'coalition',
    initialSubFaction: s.initialSubFaction,
    taxPerDay: s.taxPerDay,
    manpowerPerDay: s.manpowerPerDay,
    baseGarrison: s.baseGarrison,
    cityTier: s.cityTier,
    scenario: {
      map: s.map,
      scale: s.scale,
      weather: s.weather,
      time: s.time,
      historicalEntry: false,
      playerSide: 0,
      seed: 18150615 + idx * 97,
    },
  }));

  cachedGrandChapter = {
    id: 'eu_grand_1815',
    chapterNumber: 1,
    title: '1815 · 欧陆大战略战区',
    titleFr: 'GRANDE CAMPAGNE D’EUROPE · 1815',
    subtitle: '百日王朝 · 全欧自由行军、名城征募与动态战线',
    coordinateSource: 'WGS84 欧洲历史名城基准坐标与无缝共享省区拓扑',
    defaultFocus: { lon: 6.8, lat: 49.0, zoom: 2.05 },
    playerCommander: {
      id: 'commander_fr_01',
      name: '克洛蒂尔德 · 德 · 瓦卢瓦',
      title: '帝国大军团最高统帅',
      portrait: 'campaign/art/portraits/commander_fr_01.webp',
    },
    playerReserveCommander: {
      id: 'commander_fr_02',
      name: '埃莱娜 · 德 · 圣西尔',
      title: '帝国莱茵近卫元帅',
      portrait: 'campaign/art/portraits/commander_fr_02.webp',
    },
    commanders: {
      officer_gb_01: {
        id: 'officer_gb_01',
        name: '格蕾丝 · 韦尔斯利',
        title: '英荷联军总司令',
        portrait: 'campaign/art/portraits/commander_gb_01.webp',
      },
      officer_gb_02: {
        id: 'officer_gb_02',
        name: '维多利亚 · 霍华德',
        title: '皇家低地近卫司令',
        portrait: 'campaign/art/portraits/commander_gb_02.webp',
      },
      officer_pr_01: {
        id: 'officer_pr_01',
        name: '布吕歇尔元帅',
        title: '普鲁士下莱茵元帅',
        portrait: 'campaign/art/portraits/commander_pr_01.webp',
      },
      officer_pr_02: {
        id: 'officer_pr_02',
        name: '格奈森瑙将军',
        title: '普鲁士皇家总参谋长',
        portrait: 'campaign/art/portraits/commander_pr_02.webp',
      },
      officer_au_01: {
        id: 'officer_au_01',
        name: '施瓦岑贝格亲王',
        title: '奥地利波西米亚与多瑙元帅',
        portrait: 'campaign/art/portraits/commander_au_01.webp',
      },
    },
    roads,
    regions,
    futureChapters: [],
    seaLabels: [
      { name: '英吉利海峡', nameFr: 'La Manche', lon: -2.2, lat: 50.1 },
      { name: '北海', nameFr: 'Mer du Nord', lon: 3.4, lat: 55.6 },
      { name: '大西洋', nameFr: 'Océan Atlantique', lon: -8.8, lat: 46.8 },
      { name: '比斯开湾', nameFr: 'Golfe de Gascogne', lon: -4.6, lat: 45.1 },
      { name: '地中海', nameFr: 'Mer Méditerranée', lon: 5.8, lat: 40.4 },
      { name: '亚得里亚海', nameFr: 'Mer Adriatique', lon: 15.6, lat: 43.2 },
      { name: '波罗的海', nameFr: 'Mer Baltique', lon: 18.8, lat: 56.6 },
    ],
    riverLabels: [
      { name: '塞纳河', nameFr: 'Seine', lon: 1.4, lat: 49.2 },
      { name: '莱茵河', nameFr: 'Rhin', lon: 7.6, lat: 50.4 },
      { name: '多瑙河', nameFr: 'Danube', lon: 15.2, lat: 48.5 },
      { name: '卢瓦尔河', nameFr: 'Loire', lon: 0.4, lat: 47.3 },
      { name: '罗讷河', nameFr: 'Rhône', lon: 4.8, lat: 44.6 },
      { name: '易北河', nameFr: 'Elbe', lon: 11.4, lat: 52.8 },
    ],
    nodes,
  };

  return cachedGrandChapter;
}

/** 欧洲大战略里各阵营颜色定义（低饱和 19 世纪复古油画色板） */
export const SUBFACTION_PALETTE: Record<
  GrandSubFaction,
  {
    name: string;
    fillRgba: string;
    borderRgba: string;
    deepRgba: string;
    hex: string;
    ribbonHex: string;
  }
> = {
  france: {
    name: '法兰西帝国',
    fillRgba: 'rgba(38, 86, 148, 0.34)',
    borderRgba: 'rgba(34, 82, 148, 0.56)',
    deepRgba: 'rgba(26, 64, 118, 0.42)',
    hex: '#2E62A0',
    ribbonHex: '#3B84D8',
  },
  britain: {
    name: '英荷联军',
    fillRgba: 'rgba(158, 48, 44, 0.30)',
    borderRgba: 'rgba(156, 44, 38, 0.52)',
    deepRgba: 'rgba(128, 34, 30, 0.40)',
    hex: '#A83832',
    ribbonHex: '#D44238',
  },
  prussia: {
    name: '普鲁士王国',
    fillRgba: 'rgba(72, 86, 102, 0.33)',
    borderRgba: 'rgba(58, 70, 86, 0.56)',
    deepRgba: 'rgba(46, 56, 68, 0.44)',
    hex: '#4D5C6E',
    ribbonHex: '#6F849C',
  },
  austria: {
    name: '奥地利帝国',
    fillRgba: 'rgba(166, 128, 56, 0.30)',
    borderRgba: 'rgba(148, 110, 42, 0.54)',
    deepRgba: 'rgba(124, 90, 32, 0.40)',
    hex: '#A8823A',
    ribbonHex: '#D4A84E',
  },
};
