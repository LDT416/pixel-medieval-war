import type { Weather } from './arenaTypes';
import type { Faction, Point } from './types';
import type { Rng } from './rng';
import {
    CAMPAIGN_SIZE,
    computeZoneBboxes,
    createCampaignLayout,
    createEmptyLayout,
    sectorOf,
    type BiomeId,
    type Layout,
    type MapPresetId,
    type Objective,
} from './maps';

export type PresetRouteTag = 'Route B 精绘' | 'Route A 程序' | '经典';
export type PresetLight = 'auto' | 'golden' | 'storm' | 'fog' | 'eldritch_eclipse' | 'abyssal_fog';
export type PresetTime = 'morning' | 'noon' | 'evening';

export interface MapPresetMeta {
    id: MapPresetId;
    name: string;
    shortName: string;
    routeTag: PresetRouteTag;
    biome: BiomeId;
    summary: string;
    tacticalHint: string;
    defaultWeather: Weather;
    defaultLight: PresetLight;
    defaultTime: PresetTime;
    width: number;
    height: number;
}

export const MAP_PRESET_IDS: readonly MapPresetId[] = [
    'waterloo_ridge',
    'toulon_coast',
    'austerlitz_ice',
    'arcole_bend',
    'gilly_gorge',
    'quatre_bras',
    'aspern_town',
    'hougoumont_estate',
    'bruxelles_gates',
    'berezina_bog',
    'campaign',
    'plain',
] as const;

export const MAP_PRESETS: readonly MapPresetMeta[] = [
    {
        id: 'waterloo_ridge',
        name: '圣让山反斜面高地',
        shortName: '圣让山高地',
        routeTag: 'Route B 精绘',
        biome: 'highland',
        summary: '双岭对峙的无河决战场，三座筑垒农庄与凹陷车道锁死中央通道，东北与东南苏瓦涅密林峭壁收窄战线。',
        tacticalHint: '先夺乌古蒙与圣拉海耶牵制侧翼，再以炮火压制圣让山脊反斜面阵地。',
        defaultWeather: 'clear',
        defaultLight: 'golden',
        defaultTime: 'morning',
        width: 16000,
        height: 8000,
    },
    {
        id: 'toulon_coast',
        name: '图伦半岛海岸星堡',
        shortName: '图伦星堡',
        routeTag: 'Route B 精绘',
        biome: 'coastal',
        summary: '斜向地中海湾吞噬东南三成海面，东端岬角筑有小直布罗陀沃邦星堡与圣安托万棱堡。',
        tacticalHint: '沿北岸石道与高丘推进集中攻城炮群，避免右翼被压向海岸悬崖。',
        defaultWeather: 'clear',
        defaultLight: 'golden',
        defaultTime: 'morning',
        width: 14800,
        height: 7600,
    },
    {
        id: 'austerlitz_ice',
        name: '普拉岑冰湖雪原',
        shortName: '普拉岑冰湖',
        routeTag: 'Route B 精绘',
        biome: 'winter',
        summary: '中央菱形普拉岑高地俯瞰全场，南翼横亘宽阔的萨钱冰湖与冰裂深潭，西北桑顿岩崖护卫北路。',
        tacticalHint: '抢占普拉岑高地即可居高临下分割两翼；冰湖可缓速机动但忌被炮火逼入南岸深潭。',
        defaultWeather: 'fog',
        defaultLight: 'golden',
        defaultTime: 'morning',
        width: 16000,
        height: 8000,
    },
    {
        id: 'arcole_bend',
        name: '阿科莱大河弯咽喉',
        shortName: '阿科莱河弯',
        routeTag: 'Route A 程序',
        biome: 'marsh',
        summary: '阿尔波内河斜弯穿场，南北泥炭深沼挤出沙漏咽喉，仅靠中央阿科莱石桥与南侧浅滩连通。',
        tacticalHint: '正面强攻窄堤石桥伤亡惨重，宜分兵从南侧阿尔比雷多浅滩迂回包抄。',
        defaultWeather: 'fog',
        defaultLight: 'fog',
        defaultTime: 'morning',
        width: 15200,
        height: 7800,
    },
    {
        id: 'gilly_gorge',
        name: '吉利林缘溪谷',
        shortName: '吉利溪谷',
        routeTag: 'Route A 程序',
        biome: 'highland',
        summary: '西北与东南陡峭林崖夹出斜向林缘走廊，桑布尔支流蜿蜒穿谷，两座石渡与吉利修道院废墟扼守高地。',
        tacticalHint: '先以炮火压制修道院废墟与林缘篱墙，再分兵从南北双渡口迂回包抄溪谷高地。',
        defaultWeather: 'clear',
        defaultLight: 'golden',
        defaultTime: 'noon',
        width: 15000,
        height: 7600,
    },
    {
        id: 'quatre_bras',
        name: '四臂村十字路口',
        shortName: '四臂村路口',
        routeTag: 'Route A 程序',
        biome: 'meadow',
        summary: '无河高麦原野被西南巨型博絮密林绝壁与东北沟壑斜切，对角大十字驿道在四臂村与热米翁库尔庄园交汇。',
        tacticalHint: '抢占四臂村十字农庄与风车高丘即可锁死敌军横向机动，注意博絮密林边缘的步骑侧袭。',
        defaultWeather: 'clear',
        defaultLight: 'golden',
        defaultTime: 'noon',
        width: 15400,
        height: 7800,
    },
    {
        id: 'aspern_town',
        name: '阿斯佩恩古镇巷战',
        shortName: '阿斯佩恩镇',
        routeTag: 'Route A 程序',
        biome: 'autumn',
        summary: '北依宽阔多瑙河主航道，中央阿斯佩恩教堂广场与埃斯灵大粮仓互为犄角，南侧遍布秋林。',
        tacticalHint: '依托石砌镇区与大粮仓掩体消耗敌军攻势，同时防备骑兵自南翼秋林迂回。',
        defaultWeather: 'clear',
        defaultLight: 'golden',
        defaultTime: 'evening',
        width: 14400,
        height: 7600,
    },
    {
        id: 'hougoumont_estate',
        name: '乌古蒙林园要塞',
        shortName: '乌古蒙庄园',
        routeTag: 'Route A 程序',
        biome: 'highland',
        summary: '西北与西南密林深壑收窄出不对称漏斗，中央矗立重墙环护的乌古蒙石堡、礼拜堂与密林果园，南侧高脊俯瞰全庄。',
        tacticalHint: '先夺南侧炮击高脊压制石墙与南门棱堡，再以步兵从果园西门与南木门多路突破。',
        defaultWeather: 'clear',
        defaultLight: 'golden',
        defaultTime: 'morning',
        width: 14600,
        height: 7600,
    },
    {
        id: 'bruxelles_gates',
        name: '布鲁塞尔城防大道',
        shortName: '布鲁塞尔城门',
        routeTag: 'Route A 程序',
        biome: 'meadow',
        summary: '苏瓦涅密林绝壁从南北双翼收束成皇家石板大道漏斗，直通哈勒门星形城防、石砌街垒与圣吉勒城郊防线。',
        tacticalHint: '沿着宽阔的皇家石板大道推进重炮轰毁双翼街垒，集中近卫步兵突击城门星堡咽喉。',
        defaultWeather: 'clear',
        defaultLight: 'golden',
        defaultTime: 'morning',
        width: 15200,
        height: 7800,
    },
    {
        id: 'berezina_bog',
        name: '别列津纳焦土林道',
        shortName: '别列津纳河',
        routeTag: 'Route A 程序',
        biome: 'scorched',
        summary: '西北与东南两片巨型焦黑死沼迫出对角林道走廊，斜贯冰河上架设南北两座窄浮桥。',
        tacticalHint: '抢占双浮桥与桥头堡是存亡关键，利用焦土废墟与密林边缘建立交叉火力网。',
        defaultWeather: 'clear',
        defaultLight: 'golden',
        defaultTime: 'evening',
        width: 15600,
        height: 7800,
    },
    {
        id: 'campaign',
        name: '经典随机战役',
        shortName: '经典战役',
        routeTag: '经典',
        biome: 'meadow',
        summary: '随机生成的欧陆河谷、山脊、桥梁与农庄战区，每局地形与要点组合皆有变化。',
        tacticalHint: '善用道路快速展开，优先控制渡口与山脊反斜面。',
        defaultWeather: 'clear',
        defaultLight: 'auto',
        defaultTime: 'morning',
        width: CAMPAIGN_SIZE.width,
        height: CAMPAIGN_SIZE.height,
    },
    {
        id: 'plain',
        name: '起伏大平原',
        shortName: '起伏平原',
        routeTag: '经典',
        biome: 'meadow',
        summary: '无河无镇的开阔起伏草野，适合纯粹线性火力、骑兵大纵深机动与阵型对抗。',
        tacticalHint: '两翼毫无遮蔽，务必保持骑兵护翼与预备队纵深。',
        defaultWeather: 'clear',
        defaultLight: 'auto',
        defaultTime: 'noon',
        width: CAMPAIGN_SIZE.width,
        height: CAMPAIGN_SIZE.height,
    },
] as const;

export function getMapPresetMeta(id: MapPresetId): MapPresetMeta {
    return MAP_PRESETS.find(m => m.id === id) ?? MAP_PRESETS.find(m => m.id === 'campaign')!;
}

function addObjective(l: Layout, p: Point, name: string, kind: Objective['kind'], owner: Faction | -1) {
    l.objectives.push({
        id: l.objectives.length,
        name,
        kind,
        x: p.x,
        y: p.y,
        owner,
        sector: sectorOf(p.y, l),
        heldTicks: [0, 0],
    });
}

function buildWaterlooRidge(rng: Rng, defender: Faction | -1): Layout {
    const l = createEmptyLayout(16000, 8000);
    l.seed = rng.next() * 100;
    l.preset = 'waterloo_ridge';
    l.biome = 'highland';
    l.title = '圣让山反斜面高地';
    l.subtitle = '双岭对峙 · 三座筑垒农庄与凹陷车道';
    l.baseMapUrl = './art/maps/waterloo_ridge_base.webp';
    l.baseMapBlend = 0.78;
    l.lineGap = 1380;
    l.ridgeOwner = defender;
    l.ridgeWidth = 440;
    l.ridgeX = defender === 0 ? 5800 : 9800;

    l.ridges = [
        { x: 9800, y: 4000, width: 460, length: 3200 },
        { x: 5800, y: 4100, width: 390, length: 2700 },
    ];

    l.zones = [
        {
            kind: 'plateau',
            name: '圣让山主高地',
            elevation: 3.8,
            impassable: false,
            points: [
                { x: 9100, y: 1550 },
                { x: 10950, y: 1850 },
                { x: 11300, y: 4000 },
                { x: 10850, y: 6150 },
                { x: 9050, y: 6400 },
                { x: 9380, y: 4000 },
            ],
        },
        {
            kind: 'plateau',
            name: '美丽联盟西岭',
            elevation: 2.3,
            impassable: false,
            points: [
                { x: 5050, y: 2150 },
                { x: 6350, y: 2350 },
                { x: 6500, y: 4100 },
                { x: 6300, y: 5850 },
                { x: 5000, y: 5950 },
                { x: 5250, y: 4100 },
            ],
        },
        {
            kind: 'cliff',
            name: '苏瓦涅密林绝壁',
            elevation: 4.5,
            impassable: true,
            points: [
                { x: 11850, y: 0 },
                { x: 16000, y: 0 },
                { x: 16000, y: 1750 },
                { x: 14200, y: 1420 },
                { x: 12650, y: 800 },
            ],
        },
        {
            kind: 'cliff',
            name: '弗里舍蒙断崖林',
            elevation: 4.2,
            impassable: true,
            points: [
                { x: 12200, y: 8000 },
                { x: 16000, y: 8000 },
                { x: 16000, y: 6350 },
                { x: 14300, y: 6680 },
                { x: 12950, y: 7300 },
            ],
        },
    ];

    const papelotte = { x: 9280, y: 1760, w: 205, h: 145 };
    const laHayeSainte = { x: 8480, y: 4000, w: 215, h: 155 };
    const hougoumont = { x: 7350, y: 6080, w: 230, h: 165 };
    l.farms = [papelotte, laHayeSainte, hougoumont];
    l.farm = laHayeSainte;
    l.farmOwner = defender;

    l.landmarks = [
        { kind: 'farmhouse', x: papelotte.x, y: papelotte.y, scale: 1.05, name: '帕佩洛特村', compound: true, blocking: true, radius: 80, coverMult: 0.34 },
        { kind: 'farmhouse', x: laHayeSainte.x, y: laHayeSainte.y, scale: 1.15, name: '圣拉海耶农庄', compound: true, blocking: true, radius: 86, coverMult: 0.32 },
        { kind: 'farmhouse', x: hougoumont.x, y: hougoumont.y, scale: 1.25, name: '乌古蒙庄园', compound: true, blocking: true, radius: 92, coverMult: 0.32 },
        { kind: 'windmill', x: 10350, y: 2480, scale: 1.1, name: '风车观测岭', blocking: true, radius: 62 },
        { kind: 'redoubt', x: 9680, y: 4720, scale: 1.15, name: '圣让山炮兵棱堡', blocking: false, radius: 78, coverMult: 0.32 },
        { kind: 'tents', x: 4650, y: 4080, scale: 1.05, name: '美丽联盟行营', blocking: false, radius: 65 },
    ];

    l.walls = [
        { x1: 9360, y1: 2320, x2: 9290, y2: 3320, thickness: 14, coverMult: 0.36 },
        { x1: 9260, y1: 4520, x2: 9040, y2: 5380, thickness: 14, coverMult: 0.36 },
        { x1: 7110, y1: 5840, x2: 7510, y2: 5840, thickness: 14, coverMult: 0.34 },
        { x1: 7110, y1: 5840, x2: 7110, y2: 6260, thickness: 14, coverMult: 0.34 },
    ];

    l.woods = [
        { x: 7160, y: 6760, r: 380 },
        { x: 6420, y: 1320, r: 345 },
        { x: 11260, y: 2200, r: 300 },
        { x: 11080, y: 6320, r: 295 },
    ];

    l.roads = [
        {
            width: 52,
            points: [
                { x: 0, y: 4120 },
                { x: 3400, y: 4100 },
                { x: 5800, y: 4080 },
                { x: 8480, y: 4000 },
                { x: 9800, y: 3980 },
                { x: 12800, y: 4020 },
                { x: 16000, y: 4000 },
            ],
        },
        {
            width: 42,
            points: [
                { x: 9600, y: 0 },
                { x: 9280, y: 1760 },
                { x: 9120, y: 3980 },
                { x: 8500, y: 5400 },
                { x: 7350, y: 6080 },
                { x: 6450, y: 8000 },
            ],
        },
    ];

    addObjective(l, { x: papelotte.x - 118, y: papelotte.y }, '帕佩洛特村', 'farm', defender);
    addObjective(l, { x: laHayeSainte.x - 122, y: laHayeSainte.y }, '圣拉海耶农庄', 'farm', defender);
    addObjective(l, { x: hougoumont.x - 130, y: hougoumont.y + 30 }, '乌古蒙庄园', 'farm', defender);
    addObjective(l, l.ridges[0], '圣让山主脊', 'ridge', defender);
    addObjective(l, l.ridges[1], '美丽联盟西岭', 'ridge', defender === 0 ? 1 : defender === 1 ? 0 : -1);

    computeZoneBboxes(l);
    return l;
}

function buildAusterlitzIce(rng: Rng, defender: Faction | -1): Layout {
    const l = createEmptyLayout(16000, 8000);
    l.seed = rng.next() * 100;
    l.preset = 'austerlitz_ice';
    l.biome = 'winter';
    l.title = '普拉岑冰湖雪原';
    l.subtitle = '三皇会战 · 中央高地与萨钱冰封湖';
    l.baseMapUrl = './art/maps/austerlitz_ice_base.webp';
    l.baseMapBlend = 0.76;
    l.lineGap = 1320;
    l.ridgeOwner = defender;
    l.ridgeWidth = 430;
    l.ridgeX = defender === 0 ? 7400 : 8700;

    l.ridges = [
        { x: 8650, y: 3650, width: 450, length: 2350 },
        { x: 4720, y: 1720, width: 320, length: 920 },
    ];

    l.zones = [
        {
            kind: 'plateau',
            name: '普拉岑高地',
            elevation: 4.2,
            impassable: false,
            points: [
                { x: 8250, y: 2050 },
                { x: 10350, y: 3680 },
                { x: 9120, y: 5250 },
                { x: 7020, y: 3820 },
            ],
        },
        {
            kind: 'ice_lake',
            name: '萨钱冰湖',
            elevation: -1.4,
            impassable: false,
            moveMult: 0.74,
            points: [
                { x: 4200, y: 6150 },
                { x: 6850, y: 5720 },
                { x: 9650, y: 5760 },
                { x: 12250, y: 6180 },
                { x: 12800, y: 7420 },
                { x: 4000, y: 7420 },
            ],
        },
        {
            kind: 'marsh',
            name: '冰裂深潭',
            elevation: -2.2,
            impassable: true,
            points: [
                { x: 4750, y: 7260 },
                { x: 12250, y: 7260 },
                { x: 12650, y: 8000 },
                { x: 4350, y: 8000 },
            ],
        },
        {
            kind: 'cliff',
            name: '桑顿岩崖',
            elevation: 4.8,
            impassable: true,
            points: [
                { x: 0, y: 0 },
                { x: 4150, y: 0 },
                { x: 3350, y: 1180 },
                { x: 1680, y: 1520 },
                { x: 0, y: 1720 },
            ],
        },
    ];

    l.river.width = 88;
    const riverSteps = 22;
    for (let i = 0; i <= riverSteps; i++) {
        const t = i / riverSteps;
        const y = t * 6550;
        const x = 5550 + 210 * Math.sin(t * Math.PI * 2.1) + 120 * t;
        l.river.points.push({ x, y });
    }
    const streamX = (y: number) => {
        const t = Math.max(0, Math.min(1, y / 6550));
        return 5550 + 210 * Math.sin(t * Math.PI * 2.1) + 120 * t;
    };

    const northBridge = { x: Math.round(streamX(2450)), y: 2450, w: 178, h: 64, kind: 'bridge' as const };
    const southFord = { x: Math.round(streamX(5050)), y: 5050, w: 186, h: 88, kind: 'ford' as const };
    l.bridges = [northBridge, southFord];

    const sokolnitz = { x: 6380, y: 4580, w: 205, h: 145 };
    const tellnitz = { x: 6200, y: 5650, w: 196, h: 140 };
    const pratzen = { x: 8960, y: 3340, w: 210, h: 145 };
    l.farms = [pratzen, sokolnitz, tellnitz];
    l.farm = pratzen;
    l.farmOwner = defender;

    l.landmarks = [
        { kind: 'redoubt', x: 4720, y: 1720, scale: 1.2, name: '桑顿红堡', blocking: false, radius: 78, coverMult: 0.32 },
        { kind: 'farmhouse', x: pratzen.x, y: pratzen.y, scale: 1.1, name: '普拉岑村', compound: true, blocking: true, radius: 82, coverMult: 0.34 },
        { kind: 'farmhouse', x: sokolnitz.x, y: sokolnitz.y, scale: 1.1, name: '索科尔尼茨村', compound: true, blocking: true, radius: 82, coverMult: 0.34 },
        { kind: 'church', x: 6620, y: 4380, scale: 1.1, name: '索科尔尼茨石教堂', blocking: true, radius: 64, coverMult: 0.34 },
        { kind: 'farmhouse', x: tellnitz.x, y: tellnitz.y, scale: 1.05, name: '泰尔尼茨庄园', compound: true, blocking: true, radius: 80, coverMult: 0.34 },
        { kind: 'windmill', x: 6460, y: 5440, scale: 1.05, name: '泰尔尼茨风车', blocking: true, radius: 60 },
        { kind: 'tents', x: 3180, y: 3880, scale: 1.15, name: '帝国冬营', blocking: false, radius: 70 },
    ];

    l.walls = [
        { x1: 6160, y1: 4240, x2: 6760, y2: 4240, thickness: 14, coverMult: 0.36 },
        { x1: 8680, y1: 3120, x2: 9160, y2: 3120, thickness: 14, coverMult: 0.36 },
    ];

    l.woods = [
        { x: 6880, y: 1620, r: 340 },
        { x: 10850, y: 1740, r: 375 },
        { x: 4120, y: 5320, r: 315 },
    ];

    l.roads = [
        {
            width: 48,
            points: [
                { x: 0, y: 2780 },
                { x: 3100, y: 2620 },
                { x: northBridge.x - 120, y: northBridge.y },
                { x: northBridge.x + 120, y: northBridge.y },
                { x: 7650, y: 2980 },
                { x: 8960, y: 3340 },
                { x: 12400, y: 3150 },
                { x: 16000, y: 3000 },
            ],
        },
        {
            width: 42,
            points: [
                { x: 0, y: 4950 },
                { x: 3250, y: 4880 },
                { x: southFord.x - 120, y: southFord.y },
                { x: southFord.x + 120, y: southFord.y },
                { x: 6380, y: 4580 },
                { x: 8400, y: 4720 },
                { x: 11800, y: 4850 },
                { x: 16000, y: 4750 },
            ],
        },
    ];

    addObjective(l, l.ridges[0], '普拉岑高地', 'ridge', defender);
    addObjective(l, northBridge, '北冰桥', 'bridge', defender);
    addObjective(l, southFord, '泰尔尼茨冰渡', 'bridge', defender);
    addObjective(l, { x: sokolnitz.x - 118, y: sokolnitz.y }, '索科尔尼茨村', 'farm', defender);
    addObjective(l, { x: pratzen.x - 118, y: pratzen.y }, '普拉岑村', 'farm', defender);

    computeZoneBboxes(l);
    return l;
}

function buildToulonCoast(rng: Rng, defender: Faction | -1): Layout {
    const l = createEmptyLayout(14800, 7600);
    l.seed = rng.next() * 100;
    l.preset = 'toulon_coast';
    l.biome = 'coastal';
    l.title = '图伦半岛海岸星堡';
    l.subtitle = '地中海岬角 · 沃邦星堡与海岸悬崖';
    l.baseMapUrl = './art/maps/toulon_coast_base.webp';
    l.baseMapBlend = 0.80;
    l.lineGap = 1280;
    l.ridgeOwner = defender;
    l.ridgeWidth = 400;
    l.ridgeX = defender === 0 ? 5600 : 10150;

    l.ridges = [
        { x: 10150, y: 2420, width: 420, length: 1750 },
        { x: 5600, y: 3180, width: 380, length: 1650 },
    ];

    l.zones = [
        {
            kind: 'sea',
            name: '地中海图伦湾',
            elevation: -2.6,
            impassable: true,
            points: [
                { x: 1150, y: 7600 },
                { x: 3850, y: 4380 },
                { x: 5450, y: 4830 },
                { x: 7000, y: 5480 },
                { x: 8850, y: 4330 },
                { x: 10650, y: 4930 },
                { x: 12800, y: 3820 },
                { x: 14800, y: 3650 },
                { x: 14800, y: 7600 },
            ],
        },
        {
            kind: 'cliff',
            name: '法龙海岸岩崖',
            elevation: 3.2,
            impassable: true,
            points: [
                { x: 5750, y: 4880 },
                { x: 7950, y: 4730 },
                { x: 8150, y: 5100 },
                { x: 5950, y: 5240 },
            ],
        },
        {
            kind: 'cliff',
            name: '法龙北麓峭壁',
            elevation: 4.2,
            impassable: true,
            points: [
                { x: 0, y: 0 },
                { x: 3100, y: 0 },
                { x: 2250, y: 650 },
                { x: 0, y: 820 },
            ],
        },
        {
            kind: 'plateau',
            name: '凯尔岬要塞高地',
            elevation: 3.6,
            impassable: false,
            points: [
                { x: 8950, y: 720 },
                { x: 12150, y: 680 },
                { x: 12350, y: 2780 },
                { x: 9100, y: 2950 },
            ],
        },
    ];

    const laSeyne = { x: 6450, y: 2820, w: 200, h: 145 };
    const balaguier = { x: 8520, y: 2220, w: 196, h: 140 };
    const mulgravePos = { x: 10520, y: 1620 };
    l.farms = [laSeyne, balaguier];
    l.farm = laSeyne;
    l.farmOwner = defender;

    l.landmarks = [
        { kind: 'starfort', x: mulgravePos.x, y: mulgravePos.y, scale: 1.4, name: '小直布罗陀沃邦星堡', blocking: false, radius: 118, coverMult: 0.30 },
        { kind: 'redoubt', x: 9380, y: 3150, scale: 1.15, name: '圣安托万棱堡', blocking: false, radius: 85, coverMult: 0.32 },
        { kind: 'barracks', x: 11750, y: 1450, scale: 1.15, name: '要塞炮兵军营', blocking: true, radius: 80 },
        { kind: 'tents', x: 11880, y: 2420, scale: 1.1, name: '岬角驻防营帐', blocking: false, radius: 68 },
        { kind: 'tents', x: 4320, y: 3620, scale: 1.1, name: '共和军攻城营', blocking: false, radius: 68 },
        { kind: 'farmhouse', x: laSeyne.x, y: laSeyne.y, scale: 1.05, name: '拉塞讷村', compound: true, blocking: true, radius: 82, coverMult: 0.35 },
        { kind: 'farmhouse', x: balaguier.x, y: balaguier.y, scale: 1.02, name: '巴拉吉耶补给村', compound: true, blocking: true, radius: 80, coverMult: 0.35 },
    ];

    l.walls = [
        { x1: 10020, y1: 1240, x2: 10480, y2: 1200, thickness: 16, coverMult: 0.32 },
        { x1: 9120, y1: 3340, x2: 9640, y2: 3340, thickness: 16, coverMult: 0.32 },
        { x1: 8320, y1: 1980, x2: 8740, y2: 1980, thickness: 14, coverMult: 0.34 },
    ];

    l.woods = [
        { x: 4920, y: 1820, r: 340 },
        { x: 6780, y: 4160, r: 310 },
        { x: 8460, y: 1180, r: 290 },
        { x: 2650, y: 4720, r: 330 },
    ];

    l.roads = [
        {
            width: 50,
            points: [
                { x: 0, y: 3780 },
                { x: 3150, y: 3520 },
                { x: 5600, y: 3220 },
                { x: 7450, y: 2950 },
                { x: 9520, y: 2800 },
                { x: 11250, y: 2340 },
                { x: 14800, y: 1940 },
            ],
        },
        {
            width: 40,
            points: [
                { x: 7450, y: 2950 },
                { x: 8520, y: 2220 },
                { x: 9750, y: 1560 },
                { x: 11620, y: 1960 },
            ],
        },
    ];

    addObjective(l, mulgravePos, '小直布罗陀星堡', 'ridge', defender);
    addObjective(l, { x: 9380, y: 3150 }, '圣安托万棱堡', 'ridge', defender);
    addObjective(l, { x: laSeyne.x - 118, y: laSeyne.y }, '拉塞讷村', 'farm', defender);
    addObjective(l, l.ridges[1], '西部攻城高丘', 'ridge', defender === 0 ? 1 : defender === 1 ? 0 : -1);

    computeZoneBboxes(l);
    return l;
}

function buildArcoleBend(rng: Rng, defender: Faction | -1): Layout {
    const l = createEmptyLayout(15200, 7800);
    l.seed = rng.next() * 100;
    l.preset = 'arcole_bend';
    l.biome = 'marsh';
    l.title = '阿科莱大河弯咽喉';
    l.subtitle = '阿尔波内河湾 · 窄堤石桥与泥炭沼泽';
    l.lineGap = 1300;
    l.ridgeOwner = defender;
    l.ridgeWidth = 340;
    l.ridgeX = defender === 0 ? 6400 : 9350;

    l.river.width = 135;
    const steps = 24;
    const riverX = (t: number) => 5200 + 5400 * t + 500 * Math.sin(t * Math.PI) + 220 * Math.sin(t * Math.PI * 2);
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        l.river.points.push({ x: riverX(t), y: t * 7800 });
    }

    const mainBridge = { x: Math.round(riverX(0.5)), y: 3900, w: 240, h: 64, kind: 'bridge' as const };
    const southFord = { x: Math.round(riverX(0.78)), y: Math.round(0.78 * 7800), w: 235, h: 92, kind: 'ford' as const };
    l.bridges = [mainBridge, southFord];

    l.zones = [
        {
            kind: 'marsh',
            name: '北堤芦苇沼',
            elevation: -0.9,
            impassable: false,
            moveMult: 0.48,
            coverMult: 0.72,
            points: [
                { x: 5350, y: 1250 },
                { x: 8150, y: 1450 },
                { x: 7850, y: 3120 },
                { x: 5200, y: 2820 },
            ],
        },
        {
            kind: 'marsh',
            name: '南岸泥炭沼',
            elevation: -0.9,
            impassable: false,
            moveMult: 0.48,
            coverMult: 0.72,
            points: [
                { x: 5800, y: 4720 },
                { x: 8550, y: 4920 },
                { x: 8750, y: 6850 },
                { x: 5600, y: 6680 },
            ],
        },
        {
            kind: 'scorched_bog',
            name: '北侧深渊泥沼',
            elevation: -1.6,
            impassable: true,
            points: [
                { x: 7450, y: 0 },
                { x: 11800, y: 0 },
                { x: 10800, y: 1420 },
                { x: 8250, y: 1520 },
            ],
        },
        {
            kind: 'scorched_bog',
            name: '南侧深渊泥沼',
            elevation: -1.6,
            impassable: true,
            points: [
                { x: 4200, y: 7800 },
                { x: 8550, y: 7800 },
                { x: 7550, y: 6520 },
                { x: 4900, y: 6620 },
            ],
        },
    ];

    const arcoleVillage = { x: 9220, y: 3820, w: 200, h: 145 };
    const sanBonifacio = { x: 6960, y: 3860, w: 195, h: 140 };
    l.farms = [arcoleVillage, sanBonifacio];
    l.farm = arcoleVillage;
    l.farmOwner = defender;

    l.ridges = [{ x: 9350, y: 3900, width: 320, length: 1650 }];

    l.landmarks = [
        { kind: 'ruins', x: 7450, y: 2940, scale: 1.15, name: '圣马可修道院废墟', blocking: false, radius: 74, coverMult: 0.34 },
        { kind: 'redoubt', x: 8920, y: 3540, scale: 1.15, name: '堤岸炮台', blocking: false, radius: 76, coverMult: 0.32 },
        { kind: 'farmhouse', x: arcoleVillage.x, y: arcoleVillage.y, scale: 1.1, name: '阿科莱村', compound: true, blocking: true, radius: 82, coverMult: 0.34 },
        { kind: 'pond', x: 6450, y: 5280, scale: 1.2, name: '河湾积水塘', blocking: false, radius: 82 },
    ];

    l.walls = [
        { x1: 8740, y1: 3400, x2: 9090, y2: 3400, thickness: 14, coverMult: 0.36 },
        { x1: 8780, y1: 4260, x2: 9120, y2: 4260, thickness: 14, coverMult: 0.36 },
    ];

    l.woods = [
        { x: 4180, y: 2180, r: 340 },
        { x: 11350, y: 2480, r: 350 },
        { x: 11850, y: 6080, r: 310 },
    ];

    l.roads = [
        {
            width: 48,
            points: [
                { x: 0, y: 3900 },
                { x: 4550, y: 3900 },
                { x: 6960, y: 3860 },
                { x: mainBridge.x - 130, y: mainBridge.y },
                { x: mainBridge.x + 130, y: mainBridge.y },
                { x: 9220, y: 3820 },
                { x: 12400, y: 3860 },
                { x: 15200, y: 3900 },
            ],
        },
        {
            width: 40,
            points: [
                { x: 3400, y: 5650 },
                { x: 6450, y: 5880 },
                { x: southFord.x - 140, y: southFord.y },
                { x: southFord.x + 140, y: southFord.y },
                { x: 12550, y: 5580 },
                { x: 15200, y: 5200 },
            ],
        },
    ];

    addObjective(l, mainBridge, '阿科莱石桥', 'bridge', defender);
    addObjective(l, southFord, '阿尔比雷多浅滩', 'bridge', defender);
    addObjective(l, { x: arcoleVillage.x - 118, y: arcoleVillage.y + 40 }, '阿科莱村', 'farm', defender);
    addObjective(l, l.ridges[0], '堤岸高埂', 'ridge', defender);

    computeZoneBboxes(l);
    return l;
}

function buildAspernTown(rng: Rng, defender: Faction | -1): Layout {
    const l = createEmptyLayout(14400, 7600);
    l.seed = rng.next() * 100;
    l.preset = 'aspern_town';
    l.biome = 'autumn';
    l.title = '阿斯佩恩古镇巷战';
    l.subtitle = '多瑙河北岸 · 双镇粮仓与焦秋巷垒';
    l.lineGap = 1240;
    l.ridgeOwner = defender;
    l.ridgeWidth = 340;
    l.ridgeX = defender === 0 ? 6050 : 8850;

    l.zones = [
        {
            kind: 'sea',
            name: '多瑙河主航道',
            elevation: -2.2,
            impassable: true,
            points: [
                { x: 0, y: 0 },
                { x: 14400, y: 0 },
                { x: 14400, y: 1380 },
                { x: 10800, y: 1520 },
                { x: 7200, y: 1220 },
                { x: 3600, y: 1480 },
                { x: 0, y: 1320 },
            ],
        },
        {
            kind: 'town',
            name: '阿斯佩恩古镇',
            elevation: 0.4,
            impassable: false,
            moveMult: 1.12,
            coverMult: 0.48,
            points: [
                { x: 5200, y: 2480 },
                { x: 7020, y: 2480 },
                { x: 7120, y: 4180 },
                { x: 5120, y: 4180 },
            ],
        },
        {
            kind: 'town',
            name: '埃斯灵古镇',
            elevation: 0.4,
            impassable: false,
            moveMult: 1.12,
            coverMult: 0.48,
            points: [
                { x: 7880, y: 3100 },
                { x: 9800, y: 3100 },
                { x: 9860, y: 4920 },
                { x: 7840, y: 4920 },
            ],
        },
    ];

    const aspernYard = { x: 6050, y: 3350, w: 210, h: 150 };
    const esslingGranary = { x: 8850, y: 4050, w: 225, h: 160 };
    l.farms = [aspernYard, esslingGranary];
    l.farm = esslingGranary;
    l.farmOwner = defender;

    l.ridges = [{ x: 7450, y: 5450, width: 340, length: 1400 }];

    l.landmarks = [
        { kind: 'church', x: 5840, y: 3100, scale: 1.2, name: '阿斯佩恩教堂广场', blocking: true, radius: 70, coverMult: 0.34 },
        { kind: 'farmhouse', x: 6320, y: 3620, scale: 1.08, name: '阿斯佩恩街区', compound: true, blocking: true, radius: 82, coverMult: 0.36 },
        { kind: 'barracks', x: 8850, y: 4050, scale: 1.25, name: '埃斯灵大粮仓', blocking: true, radius: 88, coverMult: 0.32 },
        { kind: 'windmill', x: 9380, y: 3560, scale: 1.05, name: '埃斯灵风车', blocking: true, radius: 62 },
        { kind: 'farmhouse', x: 8420, y: 4460, scale: 1.08, name: '埃斯灵南院', compound: true, blocking: true, radius: 80, coverMult: 0.36 },
        { kind: 'ruins', x: 7450, y: 3750, scale: 1.12, name: '街垒废墟', blocking: false, radius: 72, coverMult: 0.34 },
    ];

    l.walls = [
        { x1: 5520, y1: 2880, x2: 5940, y2: 2880, thickness: 15, coverMult: 0.34 },
        { x1: 8440, y1: 3700, x2: 9180, y2: 3700, thickness: 15, coverMult: 0.34 },
        { x1: 7220, y1: 3480, x2: 7660, y2: 3560, thickness: 14, coverMult: 0.36 },
    ];

    l.woods = [
        { x: 4180, y: 6350, r: 410 },
        { x: 7300, y: 6750, r: 380 },
        { x: 10620, y: 6420, r: 415 },
        { x: 11850, y: 2450, r: 290 },
    ];

    l.roads = [
        {
            width: 52,
            points: [
                { x: 0, y: 3820 },
                { x: 3150, y: 3560 },
                { x: 6050, y: 3350 },
                { x: 7450, y: 3750 },
                { x: 8850, y: 4050 },
                { x: 11800, y: 4200 },
                { x: 14400, y: 4300 },
            ],
        },
        {
            width: 42,
            points: [
                { x: 2400, y: 5400 },
                { x: 6050, y: 4450 },
                { x: 7450, y: 5450 },
                { x: 8850, y: 4720 },
                { x: 12200, y: 5580 },
            ],
        },
        {
            width: 38,
            points: [
                { x: 6050, y: 2050 },
                { x: 6050, y: 3350 },
                { x: 6380, y: 5750 },
                { x: 6580, y: 7600 },
            ],
        },
    ];

    addObjective(l, aspernYard, '阿斯佩恩教堂广场', 'farm', defender);
    addObjective(l, { x: esslingGranary.x - 125, y: esslingGranary.y }, '埃斯灵大粮仓', 'farm', defender);
    addObjective(l, l.ridges[0], '镇间高堤', 'ridge', defender);

    computeZoneBboxes(l);
    return l;
}

function buildBerezinaBog(rng: Rng, defender: Faction | -1): Layout {
    const l = createEmptyLayout(15600, 7800);
    l.seed = rng.next() * 100;
    l.preset = 'berezina_bog';
    l.biome = 'scorched';
    l.title = '别列津纳焦土林道';
    l.subtitle = '冬退血河 · 焦黑沼泽与双浮桥走廊';
    l.lineGap = 1320;
    l.ridgeOwner = defender;
    l.ridgeWidth = 370;
    l.ridgeX = defender === 0 ? 5650 : 10150;

    l.zones = [
        {
            kind: 'scorched_bog',
            name: '西北死沼密林',
            elevation: -1.5,
            impassable: true,
            points: [
                { x: 0, y: 0 },
                { x: 5600, y: 0 },
                { x: 5400, y: 2420 },
                { x: 3800, y: 2900 },
                { x: 0, y: 2900 },
            ],
        },
        {
            kind: 'scorched_bog',
            name: '东南冻泥深渊',
            elevation: -1.5,
            impassable: true,
            points: [
                { x: 10000, y: 7800 },
                { x: 15600, y: 7800 },
                { x: 15600, y: 4900 },
                { x: 11800, y: 4900 },
                { x: 10200, y: 5420 },
            ],
        },
        {
            kind: 'marsh',
            name: '河岸冻沼',
            elevation: -0.8,
            impassable: false,
            moveMult: 0.52,
            coverMult: 0.72,
            points: [
                { x: 6820, y: 5420 },
                { x: 9180, y: 5420 },
                { x: 9380, y: 7380 },
                { x: 6620, y: 7380 },
            ],
        },
    ];

    l.river.width = 125;
    const steps = 24;
    const riverX = (t: number) => 9100 - 2600 * t + 240 * Math.sin(t * Math.PI * 2);
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        l.river.points.push({ x: riverX(t), y: t * 7800 });
    }

    const northPontoon = { x: Math.round(riverX(0.35)), y: Math.round(0.35 * 7800), w: 225, h: 58, kind: 'bridge' as const };
    const southPontoon = { x: Math.round(riverX(0.62)), y: Math.round(0.62 * 7800), w: 225, h: 58, kind: 'bridge' as const };
    l.bridges = [northPontoon, southPontoon];

    const studienka = { x: 9650, y: 2560, w: 200, h: 145 };
    const brili = { x: 6350, y: 5050, w: 195, h: 140 };
    l.farms = [studienka, brili];
    l.farm = studienka;
    l.farmOwner = defender;

    l.ridges = [
        { x: 11350, y: 3420, width: 380, length: 1800 },
        { x: 5650, y: 4950, width: 360, length: 1700 },
    ];

    l.landmarks = [
        { kind: 'ruins', x: studienka.x, y: studienka.y, scale: 1.2, name: '斯图焦恩卡焦土村', blocking: false, radius: 80, coverMult: 0.34 },
        { kind: 'tents', x: 10560, y: 2140, scale: 1.1, name: '残军冬营', blocking: false, radius: 68 },
        { kind: 'redoubt', x: 7050, y: 4540, scale: 1.18, name: '西岸桥头堡', blocking: false, radius: 78, coverMult: 0.32 },
        { kind: 'ruins', x: brili.x, y: brili.y, scale: 1.05, name: '布里利焦林村', blocking: false, radius: 66, coverMult: 0.36 },
    ];

    l.walls = [
        { x1: 6820, y1: 4280, x2: 7140, y2: 4280, thickness: 14, coverMult: 0.36 },
        { x1: 8640, y1: 2980, x2: 8980, y2: 2980, thickness: 14, coverMult: 0.36 },
    ];

    l.woods = [
        { x: 6420, y: 1550, r: 375 },
        { x: 4900, y: 6650, r: 375 },
        { x: 11220, y: 1160, r: 355 },
        { x: 9120, y: 4550, r: 295 },
    ];

    l.roads = [
        {
            width: 50,
            points: [
                { x: 0, y: 5200 },
                { x: 3800, y: 5140 },
                { x: 6350, y: 5050 },
                { x: southPontoon.x - 130, y: southPontoon.y },
                { x: southPontoon.x + 130, y: southPontoon.y },
                { x: 8450, y: 3880 },
                { x: 9650, y: 2560 },
                { x: 12450, y: 2420 },
                { x: 15600, y: 2400 },
            ],
        },
        {
            width: 42,
            points: [
                { x: 6350, y: 5050 },
                { x: 7080, y: 3420 },
                { x: northPontoon.x - 130, y: northPontoon.y },
                { x: northPontoon.x + 130, y: northPontoon.y },
                { x: 9650, y: 2560 },
            ],
        },
    ];

    addObjective(l, northPontoon, '北浮桥', 'bridge', defender);
    addObjective(l, southPontoon, '南浮桥', 'bridge', defender);
    addObjective(l, studienka, '斯图焦恩卡焦土村', 'farm', defender);
    addObjective(l, l.ridges[0], '东岸林岭', 'ridge', defender);

    computeZoneBboxes(l);
    return l;
}

function buildGillyGorge(rng: Rng, defender: Faction | -1): Layout {
    const l = createEmptyLayout(15000, 7600);
    l.seed = rng.next() * 100;
    l.preset = 'gilly_gorge';
    l.biome = 'highland';
    l.title = '吉利林缘溪谷';
    l.subtitle = '桑布尔支流 · 林崖斜谷与修道院废墟';
    l.lineGap = 1280;
    l.ridgeOwner = defender;
    l.ridgeWidth = 390;
    l.ridgeX = defender === 0 ? 5150 : 9650;

    l.zones = [
        {
            kind: 'cliff',
            name: '北坡密林深涧',
            elevation: 4.4,
            impassable: true,
            points: [
                { x: 0, y: 0 },
                { x: 6400, y: 0 },
                { x: 5200, y: 1680 },
                { x: 2950, y: 2350 },
                { x: 0, y: 2550 },
            ],
        },
        {
            kind: 'cliff',
            name: '南崖采石峭壁',
            elevation: 4.2,
            impassable: true,
            points: [
                { x: 8800, y: 7600 },
                { x: 15000, y: 7600 },
                { x: 15000, y: 5100 },
                { x: 12100, y: 5400 },
                { x: 9900, y: 6250 },
            ],
        },
        {
            kind: 'plateau',
            name: '吉利林缘高地',
            elevation: 3.1,
            impassable: false,
            points: [
                { x: 8350, y: 1750 },
                { x: 11450, y: 1520 },
                { x: 11700, y: 4450 },
                { x: 8650, y: 4720 },
            ],
        },
        {
            kind: 'plateau',
            name: '桑布尔西丘',
            elevation: 2.0,
            impassable: false,
            points: [
                { x: 3950, y: 3650 },
                { x: 5950, y: 3450 },
                { x: 6150, y: 5780 },
                { x: 4100, y: 5950 },
            ],
        },
    ];

    l.river.width = 96;
    const steps = 24;
    const riverX = (t: number) => 8050 - 1550 * t + 320 * Math.sin(t * Math.PI * 2.2) + 140 * Math.cos(t * Math.PI * 3.1);
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        l.river.points.push({ x: riverX(t), y: t * 7600 });
    }

    const northBridge = { x: Math.round(riverX(0.34)), y: Math.round(0.34 * 7600), w: 195, h: 64, kind: 'bridge' as const };
    const southFord = { x: Math.round(riverX(0.66)), y: Math.round(0.66 * 7600), w: 205, h: 82, kind: 'ford' as const };
    l.bridges = [northBridge, southFord];

    const gillyMill = { x: 8780, y: 2920, w: 200, h: 145 };
    const soleilmont = { x: 6020, y: 5150, w: 195, h: 140 };
    l.farms = [gillyMill, soleilmont];
    l.farm = gillyMill;
    l.farmOwner = defender;

    l.ridges = [
        { x: 9650, y: 3150, width: 410, length: 2450 },
        { x: 5150, y: 4720, width: 340, length: 1750 },
    ];

    l.landmarks = [
        { kind: 'ruins', x: 8420, y: 2120, scale: 1.25, name: '吉利修道院废墟', blocking: false, radius: 84, coverMult: 0.32 },
        { kind: 'farmhouse', x: gillyMill.x, y: gillyMill.y, scale: 1.08, name: '吉利磨坊村', compound: true, blocking: true, radius: 82, coverMult: 0.34 },
        { kind: 'redoubt', x: 9380, y: 4050, scale: 1.15, name: '溪谷棱堡阵地', blocking: false, radius: 76, coverMult: 0.32 },
        { kind: 'church', x: 10850, y: 2650, scale: 1.1, name: '弗勒吕斯礼拜堂', blocking: true, radius: 66, coverMult: 0.34 },
        { kind: 'tents', x: 4650, y: 4480, scale: 1.05, name: '前锋炮兵营地', blocking: false, radius: 66 },
    ];

    l.walls = [
        { x1: 8180, y1: 1880, x2: 8680, y2: 1880, thickness: 14, coverMult: 0.36 },
        { x1: 9120, y1: 3820, x2: 9120, y2: 4320, thickness: 14, coverMult: 0.36 },
        { x1: 5800, y1: 5380, x2: 6260, y2: 5380, thickness: 14, coverMult: 0.36 },
    ];

    l.woods = [
        { x: 6420, y: 1520, r: 340 },
        { x: 9680, y: 1220, r: 360 },
        { x: 4450, y: 6520, r: 350 },
        { x: 7650, y: 6420, r: 320 },
        { x: 11850, y: 4250, r: 310 },
    ];

    l.roads = [
        {
            width: 48,
            points: [
                { x: 0, y: 5100 },
                { x: 3600, y: 4850 },
                { x: southFord.x - 130, y: southFord.y },
                { x: southFord.x + 130, y: southFord.y },
                { x: 8780, y: 2920 },
                { x: 12200, y: 2650 },
                { x: 15000, y: 2550 },
            ],
        },
        {
            width: 40,
            points: [
                { x: 3600, y: 4850 },
                { x: 5850, y: 3220 },
                { x: northBridge.x - 130, y: northBridge.y },
                { x: northBridge.x + 130, y: northBridge.y },
                { x: 8780, y: 2920 },
            ],
        },
    ];

    addObjective(l, northBridge, '吉利上石桥', 'bridge', defender);
    addObjective(l, southFord, '磨坊石梁', 'bridge', defender);
    addObjective(l, { x: 8420, y: 2120 }, '吉利修道院废墟', 'farm', defender);
    addObjective(l, l.ridges[0], '吉利林缘高地', 'ridge', defender);

    computeZoneBboxes(l);
    return l;
}

function buildQuatreBras(rng: Rng, defender: Faction | -1): Layout {
    const l = createEmptyLayout(15400, 7800);
    l.seed = rng.next() * 100;
    l.preset = 'quatre_bras';
    l.biome = 'meadow';
    l.title = '四臂村十字路口';
    l.subtitle = '博絮密林与高麦原野 · 战略十字驿道';
    l.lineGap = 1340;
    l.ridgeOwner = defender;
    l.ridgeWidth = 400;
    l.ridgeX = defender === 0 ? 5950 : 9350;

    l.zones = [
        {
            kind: 'cliff',
            name: '博絮密林绝壁',
            elevation: 3.6,
            impassable: true,
            points: [
                { x: 0, y: 3950 },
                { x: 4200, y: 4350 },
                { x: 6450, y: 5250 },
                { x: 6800, y: 6700 },
                { x: 7650, y: 7800 },
                { x: 0, y: 7800 },
            ],
        },
        {
            kind: 'cliff',
            name: '皮埃尔蒙东壑',
            elevation: 4.0,
            impassable: true,
            points: [
                { x: 11650, y: 0 },
                { x: 15400, y: 0 },
                { x: 15400, y: 2450 },
                { x: 13350, y: 1980 },
                { x: 12200, y: 1080 },
            ],
        },
        {
            kind: 'plateau',
            name: '热米翁库尔高麦丘',
            elevation: 2.2,
            impassable: false,
            points: [
                { x: 8250, y: 4450 },
                { x: 11200, y: 4150 },
                { x: 11550, y: 6350 },
                { x: 8550, y: 6550 },
            ],
        },
        {
            kind: 'plateau',
            name: '四臂村北台地',
            elevation: 2.6,
            impassable: false,
            points: [
                { x: 7250, y: 1150 },
                { x: 10150, y: 1250 },
                { x: 10050, y: 2950 },
                { x: 7100, y: 2800 },
            ],
        },
    ];

    const quatreBras = { x: 8350, y: 3450, w: 225, h: 160 };
    const gemioncourt = { x: 6750, y: 4120, w: 210, h: 150 };
    const piraumont = { x: 10550, y: 5280, w: 196, h: 140 };
    l.farms = [quatreBras, gemioncourt, piraumont];
    l.farm = quatreBras;
    l.farmOwner = defender;

    l.ridges = [
        { x: 8650, y: 2050, width: 410, length: 1800 },
        { x: 9850, y: 5350, width: 380, length: 1750 },
    ];

    l.landmarks = [
        { kind: 'farmhouse', x: quatreBras.x, y: quatreBras.y, scale: 1.25, name: '四臂村十字庄园', compound: true, blocking: true, radius: 90, coverMult: 0.32 },
        { kind: 'farmhouse', x: gemioncourt.x, y: gemioncourt.y, scale: 1.12, name: '热米翁库尔庄园', compound: true, blocking: true, radius: 84, coverMult: 0.34 },
        { kind: 'windmill', x: 9280, y: 2780, scale: 1.15, name: '布拉班特风车', blocking: true, radius: 62 },
        { kind: 'redoubt', x: 7820, y: 2860, scale: 1.15, name: '路口野战炮堡', blocking: false, radius: 76, coverMult: 0.32 },
        { kind: 'farmhouse', x: piraumont.x, y: piraumont.y, scale: 1.05, name: '皮埃尔蒙农舍', compound: true, blocking: true, radius: 80, coverMult: 0.35 },
        { kind: 'tents', x: 4250, y: 2250, scale: 1.05, name: '前锋野战营', blocking: false, radius: 66 },
    ];

    l.walls = [
        { x1: 8420, y1: 3160, x2: 8740, y2: 3160, thickness: 14, coverMult: 0.34 },
        { x1: 8020, y1: 3740, x2: 8440, y2: 3740, thickness: 14, coverMult: 0.34 },
        { x1: 6500, y1: 4380, x2: 7020, y2: 4380, thickness: 14, coverMult: 0.35 },
        { x1: 7020, y1: 4040, x2: 7020, y2: 4380, thickness: 14, coverMult: 0.35 },
    ];

    l.woods = [
        { x: 5620, y: 4220, r: 340 },
        { x: 4850, y: 3680, r: 310 },
        { x: 11850, y: 3250, r: 330 },
        { x: 8950, y: 6950, r: 320 },
    ];

    l.roads = [
        {
            width: 52,
            points: [
                { x: 0, y: 2150 },
                { x: 3850, y: 2750 },
                { x: 6750, y: 3220 },
                { x: 8350, y: 3450 },
                { x: 11200, y: 4450 },
                { x: 15400, y: 5650 },
            ],
        },
        {
            width: 48,
            points: [
                { x: 2450, y: 0 },
                { x: 5450, y: 1750 },
                { x: 8350, y: 3450 },
                { x: 10550, y: 5280 },
                { x: 12600, y: 7800 },
            ],
        },
        {
            width: 42,
            points: [
                { x: 0, y: 3150 },
                { x: 4200, y: 3350 },
                { x: 6750, y: 4120 },
                { x: 8350, y: 3450 },
                { x: 11650, y: 3420 },
                { x: 15400, y: 3650 },
            ],
        },
    ];

    addObjective(l, { x: quatreBras.x - 130, y: quatreBras.y }, '四臂村十字路口', 'farm', defender);
    addObjective(l, { x: gemioncourt.x - 120, y: gemioncourt.y + 20 }, '热米翁库尔庄园', 'farm', defender);
    addObjective(l, { x: piraumont.x - 118, y: piraumont.y }, '皮埃尔蒙农舍', 'farm', defender);
    addObjective(l, l.ridges[0], '北侧麦田高地', 'ridge', defender);

    computeZoneBboxes(l);
    return l;
}

function buildHougoumontEstate(rng: Rng, defender: Faction | -1): Layout {
    const l = createEmptyLayout(14600, 7600);
    l.seed = rng.next() * 100;
    l.preset = 'hougoumont_estate';
    l.biome = 'highland';
    l.title = '乌古蒙林园要塞';
    l.subtitle = '石墙庄园与密林果园 · 攻坚漏斗阵地';
    l.lineGap = 1240;
    l.ridgeOwner = defender;
    l.ridgeWidth = 400;
    l.ridgeX = defender === 0 ? 5450 : 10200;

    l.zones = [
        {
            kind: 'cliff',
            name: '北林沟壑断崖',
            elevation: 4.3,
            impassable: true,
            points: [
                { x: 0, y: 0 },
                { x: 5600, y: 0 },
                { x: 4450, y: 1420 },
                { x: 2450, y: 1920 },
                { x: 0, y: 2050 },
            ],
        },
        {
            kind: 'cliff',
            name: '南林深壑悬崖',
            elevation: 4.3,
            impassable: true,
            points: [
                { x: 0, y: 7600 },
                { x: 5400, y: 7600 },
                { x: 4350, y: 6250 },
                { x: 2350, y: 5820 },
                { x: 0, y: 5700 },
            ],
        },
        {
            kind: 'cliff',
            name: '布赖讷北崖',
            elevation: 3.8,
            impassable: true,
            points: [
                { x: 11400, y: 0 },
                { x: 14600, y: 0 },
                { x: 14600, y: 1650 },
                { x: 12800, y: 1180 },
            ],
        },
        {
            kind: 'plateau',
            name: '南侧炮击高脊',
            elevation: 3.4,
            impassable: false,
            points: [
                { x: 5850, y: 5350 },
                { x: 10850, y: 5250 },
                { x: 11150, y: 7050 },
                { x: 6050, y: 7120 },
            ],
        },
        {
            kind: 'plateau',
            name: '乌古蒙内院台地',
            elevation: 2.2,
            impassable: false,
            points: [
                { x: 7250, y: 2450 },
                { x: 10250, y: 2400 },
                { x: 10350, y: 4650 },
                { x: 7200, y: 4700 },
            ],
        },
    ];

    const chateau = { x: 8350, y: 3520, w: 235, h: 170 };
    const gardenerHouse = { x: 9650, y: 3250, w: 190, h: 138 };
    l.farms = [chateau, gardenerHouse];
    l.farm = chateau;
    l.farmOwner = defender;

    l.ridges = [
        { x: 8450, y: 6050, width: 420, length: 2150 },
        { x: 10950, y: 3550, width: 380, length: 2400 },
    ];

    l.landmarks = [
        { kind: 'farmhouse', x: chateau.x, y: chateau.y, scale: 1.32, name: '乌古蒙主宅', compound: true, blocking: true, radius: 96, coverMult: 0.30 },
        { kind: 'church', x: 8780, y: 3420, scale: 1.15, name: '乌古蒙礼拜堂', blocking: true, radius: 70, coverMult: 0.30 },
        { kind: 'redoubt', x: 9280, y: 4180, scale: 1.18, name: '果园南门堡垒', blocking: false, radius: 78, coverMult: 0.32 },
        { kind: 'farmhouse', x: gardenerHouse.x, y: gardenerHouse.y, scale: 1.05, name: '东果园农舍', compound: true, blocking: true, radius: 80, coverMult: 0.34 },
        { kind: 'tents', x: 4650, y: 3820, scale: 1.08, name: '法军攻坚阵营', blocking: false, radius: 66 },
    ];

    l.walls = [
        { x1: 7780, y1: 2820, x2: 8820, y2: 2820, thickness: 16, coverMult: 0.30 },
        { x1: 9060, y1: 2820, x2: 10050, y2: 2820, thickness: 15, coverMult: 0.32 },
        { x1: 7780, y1: 2820, x2: 7780, y2: 3360, thickness: 16, coverMult: 0.30 },
        { x1: 7780, y1: 3720, x2: 7780, y2: 4320, thickness: 16, coverMult: 0.30 },
        { x1: 7780, y1: 4320, x2: 8340, y2: 4320, thickness: 16, coverMult: 0.30 },
        { x1: 8660, y1: 4320, x2: 9680, y2: 4320, thickness: 15, coverMult: 0.32 },
        { x1: 10050, y1: 2820, x2: 10050, y2: 3100, thickness: 15, coverMult: 0.32 },
        { x1: 10050, y1: 3460, x2: 10050, y2: 4040, thickness: 15, coverMult: 0.32 },
    ];

    l.woods = [
        { x: 7050, y: 2450, r: 325 },
        { x: 6950, y: 4620, r: 350 },
        { x: 8450, y: 1920, r: 340 },
        { x: 10720, y: 2420, r: 335 },
        { x: 10680, y: 4720, r: 325 },
    ];

    l.roads = [
        {
            width: 48,
            points: [
                { x: 0, y: 3850 },
                { x: 3800, y: 3780 },
                { x: 6500, y: 3550 },
                { x: 7780, y: 3540 },
                { x: 8160, y: 3560 },
                { x: 8560, y: 3760 },
                { x: 9460, y: 3580 },
                { x: 10050, y: 3280 },
                { x: 12200, y: 3450 },
                { x: 14600, y: 3600 },
            ],
        },
        {
            width: 40,
            points: [
                { x: 3800, y: 3780 },
                { x: 6050, y: 5650 },
                { x: 8450, y: 6050 },
                { x: 11200, y: 5550 },
                { x: 14600, y: 5100 },
            ],
        },
    ];

    addObjective(l, { x: chateau.x - 135, y: chateau.y }, '乌古蒙石堡', 'farm', defender);
    addObjective(l, { x: gardenerHouse.x - 120, y: gardenerHouse.y }, '东果园农舍', 'farm', defender);
    addObjective(l, l.ridges[0], '南侧炮击高脊', 'ridge', defender);
    addObjective(l, l.ridges[1], '后援高岭', 'ridge', defender);

    computeZoneBboxes(l);
    return l;
}

function buildBruxellesGates(rng: Rng, defender: Faction | -1): Layout {
    const l = createEmptyLayout(15200, 7800);
    l.seed = rng.next() * 100;
    l.preset = 'bruxelles_gates';
    l.biome = 'meadow';
    l.title = '布鲁塞尔城防大道';
    l.subtitle = '苏瓦涅密林漏斗 · 皇家石板大道与哈勒门星防';
    l.lineGap = 1300;
    l.ridgeOwner = defender;
    l.ridgeWidth = 380;
    l.ridgeX = defender === 0 ? 5450 : 9450;

    l.zones = [
        {
            kind: 'cliff',
            name: '苏瓦涅北林绝壁',
            elevation: 4.0,
            impassable: true,
            points: [
                { x: 0, y: 0 },
                { x: 15200, y: 0 },
                { x: 15200, y: 1650 },
                { x: 10800, y: 1920 },
                { x: 6400, y: 2050 },
                { x: 2600, y: 1750 },
                { x: 0, y: 1650 },
            ],
        },
        {
            kind: 'cliff',
            name: '苏瓦涅南林绝壁',
            elevation: 4.0,
            impassable: true,
            points: [
                { x: 0, y: 7800 },
                { x: 15200, y: 7800 },
                { x: 15200, y: 6150 },
                { x: 10800, y: 5880 },
                { x: 6400, y: 5750 },
                { x: 2600, y: 6050 },
                { x: 0, y: 6150 },
            ],
        },
        {
            kind: 'town',
            name: '布鲁塞尔南城郊区',
            elevation: 0.5,
            impassable: false,
            moveMult: 1.15,
            coverMult: 0.46,
            points: [
                { x: 8400, y: 2350 },
                { x: 11800, y: 2350 },
                { x: 11800, y: 5450 },
                { x: 8400, y: 5450 },
            ],
        },
        {
            kind: 'plateau',
            name: '城门炮垒高台',
            elevation: 2.5,
            impassable: false,
            points: [
                { x: 8250, y: 2950 },
                { x: 9850, y: 2850 },
                { x: 9950, y: 4950 },
                { x: 8250, y: 4850 },
            ],
        },
    ];

    const avenueManor = { x: 8720, y: 2980, w: 200, h: 142 };
    const southPosthouse = { x: 8650, y: 4720, w: 200, h: 142 };
    const gateBastion = { x: 10450, y: 3900 };
    l.farms = [avenueManor, southPosthouse];
    l.farm = avenueManor;
    l.farmOwner = defender;

    l.ridges = [
        { x: 9450, y: 3900, width: 390, length: 2100 },
        { x: 5450, y: 3900, width: 340, length: 1850 },
    ];

    l.landmarks = [
        { kind: 'starfort', x: gateBastion.x, y: gateBastion.y, scale: 1.38, name: '哈勒门星形城防', blocking: false, radius: 112, coverMult: 0.30 },
        { kind: 'church', x: 9650, y: 2720, scale: 1.2, name: '圣吉勒城郊教堂', blocking: true, radius: 70, coverMult: 0.34 },
        { kind: 'barracks', x: 10950, y: 4880, scale: 1.22, name: '皇家城防兵营', blocking: true, radius: 85, coverMult: 0.34 },
        { kind: 'farmhouse', x: southPosthouse.x, y: southPosthouse.y, scale: 1.08, name: '南郊石砌驿站', compound: true, blocking: true, radius: 82, coverMult: 0.34 },
        { kind: 'farmhouse', x: avenueManor.x, y: avenueManor.y, scale: 1.08, name: '林荫道公馆', compound: true, blocking: true, radius: 82, coverMult: 0.34 },
        { kind: 'redoubt', x: 9450, y: 3450, scale: 1.15, name: '北翼街垒棱堡', blocking: false, radius: 76, coverMult: 0.32 },
        { kind: 'redoubt', x: 9450, y: 4420, scale: 1.15, name: '南翼街垒棱堡', blocking: false, radius: 76, coverMult: 0.32 },
    ];

    l.walls = [
        { x1: 9180, y1: 3260, x2: 9680, y2: 3260, thickness: 16, coverMult: 0.32 },
        { x1: 9180, y1: 3260, x2: 9180, y2: 3680, thickness: 16, coverMult: 0.32 },
        { x1: 9180, y1: 4180, x2: 9180, y2: 4620, thickness: 16, coverMult: 0.32 },
        { x1: 9180, y1: 4620, x2: 9680, y2: 4620, thickness: 16, coverMult: 0.32 },
        { x1: 10180, y1: 3280, x2: 10360, y2: 3640, thickness: 16, coverMult: 0.30 },
        { x1: 10180, y1: 4520, x2: 10360, y2: 4160, thickness: 16, coverMult: 0.30 },
    ];

    l.woods = [
        { x: 4650, y: 2450, r: 300 },
        { x: 4720, y: 5350, r: 300 },
        { x: 6450, y: 2480, r: 275 },
        { x: 6550, y: 5320, r: 275 },
    ];

    l.roads = [
        {
            width: 68,
            points: [
                { x: 0, y: 3900 },
                { x: 4200, y: 3900 },
                { x: 8200, y: 3900 },
                { x: 10450, y: 3900 },
                { x: 13200, y: 3900 },
                { x: 15200, y: 3900 },
            ],
        },
        {
            width: 42,
            points: [
                { x: 3400, y: 3900 },
                { x: 5800, y: 3220 },
                { x: 8400, y: 2680 },
                { x: 9250, y: 3050 },
                { x: 10150, y: 3080 },
                { x: 11600, y: 3280 },
                { x: 13200, y: 3900 },
            ],
        },
        {
            width: 42,
            points: [
                { x: 3400, y: 3900 },
                { x: 5800, y: 4620 },
                { x: 8200, y: 4980 },
                { x: 9450, y: 4920 },
                { x: 10450, y: 5220 },
                { x: 11650, y: 5180 },
                { x: 13200, y: 3900 },
            ],
        },
    ];

    addObjective(l, gateBastion, '哈勒门星形城防', 'ridge', defender);
    addObjective(l, { x: avenueManor.x - 120, y: avenueManor.y }, '林荫道公馆', 'farm', defender);
    addObjective(l, { x: southPosthouse.x - 120, y: southPosthouse.y }, '南郊石砌驿站', 'farm', defender);
    addObjective(l, l.ridges[0], '城防大道街垒', 'ridge', defender);

    computeZoneBboxes(l);
    return l;
}

export function createPresetLayout(preset: MapPresetId, rng: Rng, defender: Faction | -1): Layout {
    switch (preset) {
        case 'waterloo_ridge':
            return buildWaterlooRidge(rng, defender);
        case 'toulon_coast':
            return buildToulonCoast(rng, defender);
        case 'austerlitz_ice':
            return buildAusterlitzIce(rng, defender);
        case 'arcole_bend':
            return buildArcoleBend(rng, defender);
        case 'gilly_gorge':
            return buildGillyGorge(rng, defender);
        case 'quatre_bras':
            return buildQuatreBras(rng, defender);
        case 'aspern_town':
            return buildAspernTown(rng, defender);
        case 'hougoumont_estate':
            return buildHougoumontEstate(rng, defender);
        case 'bruxelles_gates':
            return buildBruxellesGates(rng, defender);
        case 'berezina_bog':
            return buildBerezinaBog(rng, defender);
        case 'plain': {
            const l = createCampaignLayout(rng, defender);
            l.preset = 'plain';
            l.biome = 'meadow';
            l.title = '起伏大平原';
            l.subtitle = '开阔草野 · 纯粹阵型机动对决';
            l.farms = [];
            l.farm = null;
            l.farmOwner = -1;
            l.woods = [];
            l.roads = [];
            l.bridges = [];
            l.river = { points: [], width: 0 };
            l.objectives = l.objectives.filter(o => o.kind === 'ridge').map((o, id) => ({ ...o, id }));
            return l;
        }
        case 'campaign':
        default: {
            const l = createCampaignLayout(rng, defender);
            l.preset = 'campaign';
            l.biome = 'meadow';
            l.title = '经典欧陆战区';
            l.subtitle = '河谷农庄与高地遭遇战';
            return l;
        }
    }
}
