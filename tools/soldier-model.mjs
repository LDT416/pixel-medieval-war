// 原创模型，以像素为长度单位。局部 +X 为身体正面，+Z 为近侧。
// 严格保持原 32 色法/英阵营调色板与 16-bit 像素轮廓画风，补全步兵全套动作、衔接帧与 3 种死亡姿态。
import * as T from 'three';

export const roles = {
    line_infantry: [0, 1, 2, 3],
    guard_grenadier: [0, 1, 3],
    cuirassier: [0, 1, 2, 3, 4, 5],
    bannerman: [0, 1, 2],
    field_cannon: [0, 1, 3],
};

// 全量步兵核心动作表（骑兵/炮兵专属新动作在 Step 2 继续扩展，此处已预留完整接口）
export const motions = {
    stand: 4,
    march: 8,
    run: 8,
    retreat: 6,
    flee: 8,
    present: 4,
    aim: 4,
    fire: 4,
    lower: 3,
    load: 8,
    kneel: 4,
    kneelAim: 2,
    kneelFire: 4,
    kneelLoad: 8,
    charge: 8,
    thrust: 6,
    parry: 4,
    recoil: 3,
    knocked: 4,
    down: 2,
    getup: 4,
    command: 6,
    die: 6,
    dieForward: 6,
    dieKneel: 6,
};

export const labels = {
    line_infantry: [
        ['燧发枪兵', '掷弹兵', '轻步兵', '步兵军官'],
        ['红衫线列兵', '轻步兵', '高地团', '步兵军官'],
    ],
    guard_grenadier: [
        ['熊皮帽近卫', '近卫猎兵', '', '近卫军官'],
        ['近卫步兵', '来复枪兵', '', '近卫军官'],
    ],
    cuirassier: [
        ['胸甲骑兵', '卡宾枪骑兵', '枪骑兵', '骑兵军官', '总司令', '参谋'],
        ['龙骑兵', '近卫骑兵', '轻骑兵', '骑兵军官', '总司令', '参谋'],
    ],
    bannerman: [
        ['军旗', '鼓手', '营旗'],
        ['国王旗', '鼓手', '团旗'],
    ],
    field_cannon: [
        ['徒步炮组', '骑炮组', '', '炮组军官'],
        ['皇家炮组', '骑炮组', '', '炮组军官'],
    ],
};

const palettes = [
    [
        '20252b', '34373c', '514941', '81766a', 'a69a83', 'cad0bf', 'f8eed1', '693d38',
        'a8644d', 'dc9470', 'f2c49a', '17293b', '233f62', '365d84', '6688a4', '5e2930',
        'a53b38', 'e45a42', '604423', 'ac743b', 'd9ae5b', 'ffe39a', '285347', '54835c',
        '9dac70', '47545d', '8196a0', 'c2d0cc', '4e362e', '87543b', 'b77e54', 'ead8ad',
    ],
    [
        '22252a', '34373b', '51483e', '817567', 'ada391', 'd2d3bd', 'fbefd3', '683c37',
        'a85f4a', 'db9672', 'f4c39b', '172c3e', '23445a', '3b6073', '71919a', '702c34',
        'ae3d40', 'df5c48', '644526', 'a7793f', 'd9af60', 'ffe59c', '244b40', '50805c',
        '9bac78', '47545f', '8296a3', 'c7d2cf', '50392e', '86573f', 'b7835b', 'ecd8ad',
    ],
];
export const palette = f => palettes[f].map(s => parseInt(s, 16));

// 以有限色阶绘制制服和装备，保留暗部、中间色及受光面。
const shades = {
    ink: [0, 1, 2],
    hair: [28, 2, 29],
    skin: [8, 9, 10],
    cream: [4, 5, 6],
    navy: [11, 12, 13],
    blue: [12, 13, 14],
    red: [15, 16, 17],
    green: [22, 23, 24],
    gold: [19, 20, 21],
    steel: [25, 26, 27],
    wood: [28, 29, 30],
    leather: [2, 28, 29],
    white: [4, 5, 6],
    black: [0, 1, 3],
    ochre: [18, 19, 20],
    gray: [3, 4, 5],
    flame: [17, 20, 21],
    bright: [20, 21, 6],
};

const geometries = {
    box: new T.BoxGeometry(),
    oval: new T.SphereGeometry(1, 8, 6),
    cylinder: new T.CylinderGeometry(1, 1, 1, 10),
    taper: new T.CylinderGeometry(0.8, 1, 1, 8),
    cone: new T.ConeGeometry(1, 1, 7),
};
const up = new T.Vector3(0, 1, 0);

function lerp(a, b, t) {
    return a + (b - a) * t;
}
function lerp3(a, b, t) {
    return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function parts() {
    const meshes = [];
    function make(type, paint, x, y, z, w, h, d) {
        const o = new T.Object3D();
        o.position.set(x, y, z);
        o.scale.set(w, h, d);
        meshes.push({ geometry: geometries[type], paint: shades[paint], o });
        return o;
    }
    function box(c, x, y, z, w, h, d) {
        return make('box', c, x, y, z, w, h, d);
    }
    function oval(c, x, y, z, w, h, d) {
        return make('oval', c, x, y, z, w, h, d);
    }
    function cyl(c, x, y, z, rx, h, rz, taper = false) {
        return make(taper ? 'taper' : 'cylinder', c, x, y, z, rx, h, rz);
    }
    function rod(c, a, b, rad, flat = 1) {
        const delta = new T.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        const len = delta.length();
        if (len < 0.001) return oval(c, a[0], a[1], a[2], rad, rad, rad);
        const o = cyl(c, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, rad, len, rad * flat);
        o.quaternion.setFromUnitVectors(up, delta.normalize());
        return o;
    }
    return { meshes, box, oval, cyl, rod };
}

function uniform(f, k, r) {
    if (r === 4) return 'gray';
    if (k === 'field_cannon') return 'navy';
    if (k === 'bannerman' && r === 1 && !f) return 'red';
    if (k === 'guard_grenadier' && r === 1) return 'green';
    return f ? 'red' : 'blue';
}

function hat(m, f, k, r, x, y, z, tiltZ = 0) {
    const { box, cyl, oval, rod } = m;
    const officer = r === 3 || r === 4 || r === 5;
    if (officer) {
        oval('black', x, y + 1, z, 4.8, 1.4, 3.2).rotation.z = tiltZ;
        oval('black', x, y + 2.4, z, 3.5, 2.2, 1.8).rotation.z = tiltZ;
        rod('gold', [x - 3.6, y + 1, z + 1.6], [x + 0.5, y + 2.7, z + 1.6], 0.42);
        oval('red', x + 0.7, y + 2.6, z + 2, 1, 0.9, 0.48);
        return;
    }
    const bear = (k === 'guard_grenadier' && !(f && r === 1)) || (f && k === 'line_infantry' && r === 2);
    if (bear) {
        oval('black', x - 0.4, y + 3.7, z, 3.2, 5.1, 2.9).rotation.z = tiltZ;
        cyl('gold', x + 0.6, y + 0.6, z, 2.88, 0.8, 2.76);
        oval(f ? 'cream' : 'red', x - 0.3, y + 4, z + 2.5, 0.9, 2.8, 0.7);
        return;
    }
    if (k === 'cuirassier' && r <= 1) {
        oval(r === 1 ? 'gold' : 'steel', x, y + 1.5, z, 3.35, 2.6, 2.8);
        box('gold', x, y + 3.4, z, 3.9, 1, 0.9);
        oval('black', x - 2.4, y + 1.1, z, 1.3, 3.4, 0.96);
        return;
    }
    if (!f && k === 'cuirassier' && r === 2) {
        cyl('black', x, y + 1.3, z, 2.9, 3.2, 2.5);
        box('red', x - 0.4, y + 3.65, z, 6, 1.3, 5.6).rotation.y = Math.PI / 4;
        return;
    }
    cyl('black', x, y + 2, z, 2.9, 4.75, 2.6, true).rotation.z = tiltZ;
    box('black', x + 2.5, y, z, 3.5, 0.75, 4.8);
    cyl('gold', x, y + 0.3, z, 2.95, 0.65, 2.64);
    box('gold', x + 2.48, y + 1.8, z, 1, 1.6, 1.2);
    oval(r === 2 ? 'green' : r === 1 && !f ? 'red' : 'cream', x - 0.4, y + 4.9, z + 1.7, 1, 1.9, 0.85);
}

function flag(m, f, regiment, x, y, z, phase, tilt = 0) {
    const topX = x + Math.sin(tilt) * 26;
    const topY = y + Math.cos(tilt) * 23;
    m.rod('wood', [x - Math.sin(tilt) * 10, y - Math.cos(tilt) * 10, z], [topX, topY, z], 0.54);
    m.oval('gold', topX, topY + 0.7, z, 1.3, 1, 0.7);
    if (!f) m.box('gold', topX, topY + 1, z, 3.7, 0.7, 0.65);
    const W = 12;
    const H = 8;
    for (let i = 0; i < W; i++) {
        for (let j = 0; j < H; j++) {
            let c = i < 4 ? 'blue' : i < 8 ? 'cream' : 'red';
            if (f) {
                const d = Math.min(Math.abs(i / (W - 1) - j / (H - 1)), Math.abs(1 - i / (W - 1) - j / (H - 1)));
                c = d < 0.055 ? 'red' : d < 0.16 ? 'cream' : 'navy';
                if (i === 5 || i === 6 || j === 3 || j === 4) c = 'red';
                else if (i === 4 || i === 7 || j === 2 || j === 5) c = 'cream';
                if (regiment && (i > 5 || j > 3)) {
                    c = (i === 8 && j >= 3 && j <= 6) || (j === 5 && i >= 7 && i <= 9) ? 'gold' : 'ochre';
                }
            }
            if (!f && regiment && j === 6) c = 'gold';
            m.box(
                c,
                topX - (i + 0.5) * 0.93,
                topY - 2 - j + 0.6 * Math.sin(i * 0.65 + phase),
                z + Math.sin(i * 0.55 + phase) * (i * 0.12),
                1.05,
                1.18,
                0.62,
            );
        }
    }
}

function horse(m, f, r, phase, moving) {
    const coat = r === 4 || (f && r === 0) ? 'gray' : f && r === 1 ? 'black' : 'wood';
    m.oval(coat, -1, 13, 0, 10.9, 4.45, 3.6);
    m.oval(coat, 6, 17.4, 0, 3.7, 7, 2.8).rotation.z = -0.4;
    m.oval(coat, 10.2, 21, 0, 4.35, 2.6, 2.15).rotation.z = -0.35;
    for (const side of [-1, 1]) {
        m.oval('ink', 11.3, 22.45, side * 1.79, 0.6, 0.6, 0.4);
        m.oval(coat, 8.75, 24.3, side * 1.22, 0.72, 1.55, 0.6);
        for (const fore of [-1, 1]) {
            const x = fore * 6.6;
            const z = side * 2.2;
            const step = moving ? Math.sin(phase + (fore === side ? 0 : Math.PI)) * 3.6 : 0;
            const lift = moving ? Math.max(0, Math.cos(phase + (fore === side ? 0 : Math.PI))) * 2.9 : 0;
            const knee = [x + step * 0.45 + lift * 0.38, 6.7 + lift, z];
            const foot = [x + step, 1 + lift, z];
            m.rod(coat, [x, 12, z], knee, 1.2);
            m.rod(coat, knee, foot, 0.76);
            m.box('ink', foot[0] + 0.56, foot[1] - 0.4, z, 2.35, 1.15, 1.55);
        }
        m.rod('leather', [4, 17, side * 2.6], [12, 20, side * 2.1], 0.4);
        m.box('navy', -1, 14.1, side * 3.15, 7, 3.2, 0.8);
        m.box('gold', -1, 12.85, side * 3.57, 6.55, 0.55, 0.5);
    }
    m.rod('ink', [-10, 15, 0], [-13.4, 8 + Math.sin(phase), 0], 1.35);
    m.box('leather', -0.5, 17.1, 0, 6.8, 1.6, 6.3);
}

/** 绘制枪口火光与火药盘闪光（保持 32 色调色板纯像素风格）。 */
function drawMuzzleFlash(m, muzzle, frame) {
    if (frame === 0) {
        // 火门击锤闪光（在枪机位置）
        m.oval('bright', muzzle[0] - 11.2, muzzle[1] + 0.6, muzzle[2] + 0.8, 1.5, 1.2, 1.1);
        m.oval('flame', muzzle[0] - 10.6, muzzle[1] + 1.2, muzzle[2] + 0.9, 1.1, 0.9, 0.9);
    } else if (frame === 1) {
        // 枪口爆裂火焰（清晰三层：亮白核心 + 金橙主焰 + 赤红尾尖）
        m.oval('bright', muzzle[0] + 2.2, muzzle[1], muzzle[2], 2.5, 1.6, 1.5);
        m.oval('flame', muzzle[0] + 4.4, muzzle[1] + 0.2, muzzle[2], 3.1, 1.8, 1.4);
        m.oval('red', muzzle[0] + 6.4, muzzle[1] + 0.4, muzzle[2], 1.7, 1.1, 0.9);
        m.oval('flame', muzzle[0] + 2.8, muzzle[1] + 1.8, muzzle[2], 1.1, 1.0, 0.8);
        m.oval('flame', muzzle[0] + 2.8, muzzle[1] - 1.5, muzzle[2], 1.0, 0.9, 0.8);
    } else if (frame === 2) {
        // 余烟微散（浅灰白小烟团）
        m.oval('gray', muzzle[0] + 3.6, muzzle[1] + 1.2, muzzle[2], 2.2, 1.8, 1.6);
        m.oval('cream', muzzle[0] + 5.2, muzzle[1] + 1.9, muzzle[2], 1.6, 1.4, 1.2);
    }
}

function human(m, f, k, r, a, fr, mounted = false) {
    const period = motions[a] ?? 4;
    const phase = (fr * 2 * Math.PI) / period;
    const isDeath = a === 'die' || a === 'dieForward' || a === 'dieKneel';
    const isKneelGroup = a === 'kneel' || a === 'kneelAim' || a === 'kneelFire' || a === 'kneelLoad';
    const walk = a === 'march' || a === 'run' || a === 'flee' || a === 'charge' || a === 'retreat';
    const fastRun = a === 'run' || a === 'flee' || a === 'charge';
    const load = a === 'load' || a === 'kneelLoad';
    const coat = uniform(f, k, r);
    const officer = r >= 3;
    const band = k === 'bannerman';
    const drum = band && r === 1;
    const trouser = k === 'guard_grenadier' && f && r === 1 ? 'gray' : 'cream';

    // 站姿肩枪基准 & 水平瞄准基准（确保 present / lower 衔接严丝合缝）
    const standButt = [0.8, 12.2, 2.9];
    const standMuzzle = [8.2, 30.8, 3.4];
    const aimButt = [-0.6, 21.6, 2.0];
    const aimMuzzle = [16.0, 22.0, 2.0];

    // 计算姿态参数：前倾、下蹲、重心起伏、突刺伸展、死亡进度
    const lunge = a === 'thrust' ? [-0.45, 0.25, 0.85, 1.15, 0.45, 0.05][fr % 6] : 0;
    const fireKick = a === 'fire' || a === 'kneelFire' ? [0.0, 2.8, 1.3, 0.25][fr % 4] : 0;
    const fireLift = a === 'fire' || a === 'kneelFire' ? [0.0, 2.1, 0.8, 0.15][fr % 4] : 0;
    const recoilLean = a === 'recoil' ? [-2.4, -3.1, -1.0][fr % 3] : 0;
    const chargeBob = a === 'charge' ? -1.35 + Math.abs(Math.sin(phase)) * 0.9 : 0;

    let bend = 0;
    if (a === 'kneel') bend = [0.28, 0.58, 0.86, 1.0][fr % 4];
    else if (isKneelGroup) bend = 1.0;
    else if (a === 'dieKneel') bend = [0.4, 0.95, 1.0, 1.0, 1.0, 1.0][fr % 6];
    else if (a === 'dieForward') bend = [0.2, 0.65, 0.95, 1.0, 1.0, 1.0][fr % 6];
    else if (a === 'getup') bend = [1.0, 0.82, 0.42, 0.1][fr % 4];
    else if (a === 'down') bend = 1.0;

    let lean = 0;
    if (a === 'charge') lean = 3.3 + Math.sin(phase * 2) * 0.35;
    else if (a === 'run') lean = 2.0;
    else if (a === 'flee') lean = 2.6 + Math.sin(phase) * 0.5;
    else if (a === 'retreat') lean = -0.9;
    else if (a === 'present') lean = [0.2, 0.6, 1.0, 1.2][fr % 4];
    else if (a === 'aim' || a === 'kneelAim') lean = 1.25;
    else if (a === 'fire' || a === 'kneelFire') lean = 1.25 - fireKick * 0.95;
    else if (a === 'lower') lean = [0.9, 0.4, 0.0][fr % 3];
    else if (a === 'thrust') lean = 0.8 + lunge * 2.5;
    else if (a === 'parry') lean = [-0.4, -1.3, -1.6, -0.3][fr % 4];
    else if (a === 'recoil') lean = recoilLean;
    else if (a === 'knocked') lean = [-2.2, -3.4, -2.8, -1.6][fr % 4];
    else if (a === 'down') lean = -1.5;
    else if (a === 'getup') lean = [1.8, 2.2, 1.4, 0.4][fr % 4];
    else if (a === 'command') lean = [0.2, 0.5, 1.5, 1.7, 1.2, 0.3][fr % 6];
    else if (a === 'die') lean = [-2.0, -3.5, -4.0, -3.5, -2.5, -2.0][fr % 6];
    else if (a === 'dieForward') lean = [1.5, 3.2, 4.2, 3.8, 3.2, 3.0][fr % 6];
    else if (a === 'dieKneel') lean = [-0.6, 1.2, 2.2, 2.6, 2.8, 2.8][fr % 6];

    const bob =
        a === 'charge'
            ? chargeBob
            : walk
              ? Math.abs(Math.sin(phase)) * (fastRun ? 0.95 : 0.72)
              : a === 'stand'
                ? 0.32 * Math.sin(phase)
                : a === 'aim' || a === 'kneelAim'
                  ? 0.16 * Math.sin(phase)
                  : 0;

    const hip = mounted ? 20 : 14 - 6.5 * bend;
    const dy = hip - 14 + bob;

    // 腿部运动（含真实弓步瞄准、刺刀冲锋大步幅、撤退碎步、跪姿单膝触地、撞飞蜷腿）
    const stanceSpread = a === 'aim' || a === 'fire' || a === 'present' || a === 'parry' || a === 'thrust';
    for (const side of [-1, 1]) {
        const z = side * (mounted ? 3.5 : 2.05);
        const dirSign = a === 'retreat' ? -1 : 1;
        const amp = a === 'charge' ? 6.4 : a === 'flee' ? 6.1 : a === 'run' ? 5.6 : a === 'retreat' ? 3.1 : 3.9;
        const sw = walk
            ? Math.sin(phase * dirSign + (side === 1 ? 0 : Math.PI)) * amp
            : stanceSpread
              ? side * (a === 'thrust' ? 2.6 + Math.max(0, lunge) * 2.2 : 2.35)
              : a === 'recoil'
                ? side * 1.9 - 1.2
                : side * 0.94;
        const lift = walk
            ? Math.max(0, Math.cos(phase * dirSign + (side === 1 ? 0 : Math.PI))) * (fastRun ? 3.7 : 2.2)
            : a === 'knocked'
              ? 3.2 + side * 1.1
              : 0;

        let knee;
        let foot;
        if (mounted) {
            knee = [2, hip - 3, z];
            foot = [-0.3, hip - 8, z];
        } else if (bend > 0.05) {
            knee =
                side === 1
                    ? [0.7 + 4.4 * bend, 8 - 1.6 * bend, z]
                    : [0.6 - 2.8 * bend, 8 - 6.3 * bend, z];
            foot =
                side === 1
                    ? [1.1 + 4.8 * bend, 1.1, z]
                    : [-1.0 - 5.2 * bend, 1.1, z];
        } else if (a === 'knocked') {
            knee = [1.8 + side * 1.4, hip - 3.5 + lift, z];
            foot = [0.2 + side * 2.2, hip - 7.5 + lift, z];
        } else {
            knee = [0.6 + sw * 0.48 + lift * 0.52, 8 + bob + lift, z];
            foot = [sw, 1.1 + lift, z];
        }
        m.rod(trouser, [0, hip, z], knee, 1.72);
        m.rod(mounted ? 'black' : trouser, knee, foot, 1.16);
        m.box('black', foot[0] + 0.75, foot[1] - 0.25, z, 3.45, 1.75, 2.35);
    }

    // 躯干与 1815 军服细节（严格沿用原版比例与交叉背带/背包/肩章）
    m.oval(coat, -0.65 + lean * 0.4, 14.5 + dy, 0, 2.8, 3.7, 3.6);
    m.box(coat, lean * 0.55, 19.6 + dy, 0, 6.7, 9.7, 7.8).rotation.z = -lean * 0.04;
    m.box('red', lean, 24.25 + dy, 0, 4.95, 1.45, 6.35);
    for (const side of [-1, 1]) {
        m.rod('cream', [lean + 1.25, 24 + dy, side * 4.03], [-1.4, 15.8 + dy, side * 4.03], 0.48);
        m.rod('cream', [lean - 1.6, 23.8 + dy, side * 4.03], [2.4, 16.4 + dy, side * 4.03], 0.52);
        m.oval(officer ? 'gold' : r === 1 ? 'red' : coat, lean, 23.45 + dy, side * 4.1, 2.15, 1.3, 1.55);
    }
    for (const side of [-1, 1]) {
        m.rod('cream', [lean * 0.55 + 3.46, 23.95 + dy, side * 3.3], [lean * 0.55 + 3.46, 16.1 + dy, -side * 2.7], 0.6);
    }
    m.box('cream', 0.35, 15.8 + dy, 0, 6.9, 1, 7.9);
    if (!mounted && !officer && !band) {
        m.box('leather', -3.55 + lean * 0.25, 19.3 + dy, 0, 2.55, 6.0, 6.0);
        m.rod('gray', [-3.35 + lean * 0.25, 23 + dy, -3.8], [-3.35 + lean * 0.25, 23 + dy, 3.8], 1.18);
    }
    m.box('black', -2 + lean * 0.2, 15 + dy, 3.55, 2.8, 2.15, 1.2);
    if (mounted && r <= 1) {
        m.oval(r === 1 ? 'gold' : 'steel', lean + 1.65, 20.45 + dy, 0, 2.28, 4, 3.55);
    }
    if (r === 4 || r === 5) {
        m.box(r === 4 ? 'gray' : 'navy', -2.8, 18.6 + dy, 0, 2.15, 11, 7.95).rotation.z = -0.23;
    }
    if (k === 'line_infantry' && f && r === 2) {
        m.cyl('green', 0, 13.5 + dy, 0, 3.3, 5.5, 4.4, true);
        for (const s of [-1, 1]) {
            for (let i = -2; i <= 2; i += 2) m.box('red', i, 13.5 + dy, s * 3.92, 0.55, 4, 0.45);
        }
    }

    // 头部与眼神朝向（撤退/溃逃时微微侧头回望；冲锋时张嘴呐喊）
    const headLookBack = a === 'flee' && fr % 4 >= 2 ? -0.9 : a === 'retreat' ? -0.6 : 0;
    const hx = lean + 0.4 + headLookBack;
    const hy = 27.2 + dy + (a === 'aim' || a === 'fire' || a === 'kneelAim' || a === 'kneelFire' ? -0.5 : 0);
    m.oval('hair', hx - 0.3, hy + 0.2, 0, 2.72, 3.1, 2.5);
    m.box('skin', hx + 0.8, hy, 0, 4.65, 5.0, 5.55);
    m.box('skin', hx + 3, hy + 0.1, 0, 1.1, 1.35, 1.8);
    m.box('ink', hx + 2.4, hy + 1, 2.77, 1, 0.68, 0.55);
    m.box('hair', hx - 0.89, hy + 1, 2.74, 1.25, 2.3, 0.65);
    if (a === 'charge') {
        // 刺刀冲锋呐喊张嘴细节
        m.box('ink', hx + 2.5, hy - 1.1, 2.85, 1.1, 1.2, 0.6);
    } else {
        m.box('skin', hx + 2.3, hy - 1.2, 2.8, 1.2, 1.1, 0.55);
    }

    // 军帽（溃逃无帽；仰倒阵亡时第 1~3 帧帽子飞脱甩出！）
    if (a === 'die' && fr >= 1 && fr <= 4) {
        const fly = fr - 1;
        hat(m, f, k, r, hx - 2.5 - fly * 2.1, hy + 2.6 + fly * 1.1 - fly * fly * 0.4, 0.6, -fly * 0.45);
    } else if (a !== 'flee' && a !== 'knocked' && a !== 'down' && !(a === 'die' && fr > 4)) {
        hat(m, f, k, r, hx, hy + 2.4, 0, a === 'recoil' ? -0.18 : 0);
    }

    // 手臂与武器姿态计算
    const dropWeapon = (isDeath && fr >= 2) || a === 'knocked' || a === 'down';
    let hands = [
        [3.9, 18 + dy, 2.9],
        [3.2, 17.1 + dy, -2.8],
    ];
    let butt = [standButt[0], standButt[1] + dy, standButt[2]];
    let muzzle = [standMuzzle[0], standMuzzle[1] + dy, standMuzzle[2]];
    let bayonetLen = 3.2;
    let thrustSpark = false;
    let parrySpark = false;

    if (a === 'present') {
        const t = [0.0, 0.36, 0.74, 1.0][fr % 4];
        butt = lerp3([standButt[0], standButt[1] + dy, standButt[2]], [aimButt[0], aimButt[1] + dy, aimButt[2]], t);
        muzzle = lerp3([standMuzzle[0], standMuzzle[1] + dy, standMuzzle[2]], [aimMuzzle[0], aimMuzzle[1] + dy, aimMuzzle[2]], t);
        hands = [
            lerp3([3.9, 18 + dy, 2.9], [3.1, 21.0 + dy, 2.55], t),
            lerp3([3.2, 17.1 + dy, -2.8], [8.6, 21.8 + dy, 1.1], t),
        ];
    } else if (a === 'lower') {
        const t = [0.22, 0.64, 1.0][fr % 3];
        butt = lerp3([aimButt[0], aimButt[1] + dy, aimButt[2]], [standButt[0], standButt[1] + dy, standButt[2]], t);
        muzzle = lerp3([aimMuzzle[0], aimMuzzle[1] + dy, aimMuzzle[2]], [standMuzzle[0], standMuzzle[1] + dy, standMuzzle[2]], t);
        hands = [
            lerp3([3.1, 21.0 + dy, 2.55], [3.9, 18 + dy, 2.9], t),
            lerp3([8.6, 21.8 + dy, 1.1], [3.2, 17.1 + dy, -2.8], t),
        ];
    } else if (a === 'aim' || a === 'kneelAim' || a === 'fire' || a === 'kneelFire') {
        const breath = a === 'aim' || a === 'kneelAim' ? Math.sin(phase) * 0.25 : 0;
        butt = [aimButt[0] - fireKick, aimButt[1] + dy + breath, aimButt[2]];
        muzzle = [aimMuzzle[0] - fireKick, aimMuzzle[1] + dy + fireLift + breath, aimMuzzle[2]];
        hands = [
            [3.1 - fireKick, 21.0 + dy + breath, 2.55],
            [8.6 - fireKick, 21.8 + dy + fireLift * 0.55 + breath, 1.1],
        ];
    } else if (a === 'charge') {
        // 刺刀冲锋：火枪锁在腰侧平端前指，亮银三棱长刺刀寒光毕露！
        const surge = Math.sin(phase * 2) * 1.1;
        butt = [-2.8 + lean * 0.4 + surge, 16.5 + dy, 2.25];
        muzzle = [14.8 + lean * 0.4 + surge, 18.2 + dy, 1.85];
        hands = [
            [1.6 + lean * 0.4 + surge, 17.2 + dy, 2.6],
            [8.4 + lean * 0.4 + surge, 17.9 + dy, 1.2],
        ];
        bayonetLen = 6.2;
    } else if (a === 'thrust') {
        // 6 帧刺刀突刺：收肘蓄力 -> 弓步爆发前刺 -> 全伸破风 -> 回防
        const reach = lunge * 4.4;
        const dropY = [-1.4, -0.4, 0.8, 0.3, -0.6, -1.0][fr % 6];
        butt = [-1.6 + reach, 19.6 + dy + dropY * 0.4, 2.15];
        muzzle = [15.4 + reach, 20.6 + dy + dropY, 2.0];
        hands = [
            [2.4 + reach * 0.85, 19.8 + dy + dropY * 0.4, 2.55],
            [8.6 + reach * 0.9, 20.4 + dy + dropY * 0.65, 1.15],
        ];
        bayonetLen = 6.4;
        thrustSpark = fr === 2 || fr === 3;
    } else if (a === 'parry') {
        // 枪身斜举护胸格挡
        const push = [0.0, 1.8, 0.9, 0.3][fr % 4];
        butt = [4.5 + push, 13.5 + dy, 2.6];
        muzzle = [7.6 + push, 29.8 + dy, -1.4];
        hands = [
            [5.2 + push, 16.8 + dy, 2.2],
            [6.8 + push, 24.6 + dy, -0.4],
        ];
        bayonetLen = 5.2;
        parrySpark = fr === 1;
    } else if (a === 'run') {
        // 战术奔跑：双手斜持火枪护胸（枪口高抬约 42°，与刺刀冲锋一眼区分）
        const sway = Math.sin(phase) * 1.4;
        butt = [-1.2 + lean * 0.4 + sway, 15.2 + dy, 2.7];
        muzzle = [9.8 + lean * 0.4 + sway, 26.2 + dy, 0.6];
        hands = [
            [2.2 + lean * 0.4 + sway, 18.0 + dy, 2.5],
            [6.4 + lean * 0.4 + sway, 22.0 + dy, 1.0],
        ];
    } else if (a === 'retreat') {
        // 有序撤退：火枪斜护腰腹，随时戒备
        const sway = Math.sin(phase) * 0.9;
        butt = [-0.4 + sway, 15.8 + dy, 2.6];
        muzzle = [10.6 + sway, 22.8 + dy, 1.5];
        hands = [
            [2.8 + sway, 17.6 + dy, 2.5],
            [6.8 + sway, 20.4 + dy, 1.2],
        ];
    } else if (a === 'flee') {
        // 溃逃逃跑：右手反手倒拖火枪于身侧下方，左手惊慌前摆！
        const swing = Math.sin(phase) * 2.4;
        butt = [2.4 + lean * 0.4, 15.8 + dy, 3.0];
        muzzle = [-9.2 + lean * 0.4 - swing * 0.4, 8.2 + dy, 3.3];
        hands = [
            [1.6 + lean * 0.4, 15.2 + dy, 3.1],
            [5.8 + lean * 0.4 + swing, 21.8 + dy, -2.2],
        ];
    } else if (a === 'recoil') {
        // 中弹踉跄：上身后仰，枪口失控上挑
        butt = [1.0 + lean, 16.5 + dy, 2.8];
        muzzle = [9.5 + lean, 28.5 + dy, 1.6];
        hands = [
            [3.2 + lean, 19.2 + dy, 2.7],
            [6.5 + lean, 23.8 + dy, 1.2],
        ];
    } else if (load) {
        // 8 帧细化滑膛枪装填：立托 -> 咬药包 -> 倒药 -> 拔通条高举 -> 下压捣实 -> 抽回通条 -> 拍火门
        const idx = fr % 8;
        butt = [4.7, 11.4 + dy, 2.5];
        muzzle = [5.1, 28.8 + dy, 2.5];
        const rHandTable = [
            [4.9, 21.0, 2.6], // f0 立枪
            [3.2, 26.2, 2.2], // f1 咬药包
            [5.2, 29.2, 2.5], // f2 倒火药
            [5.5, 33.4, 2.6], // f3 拔通条高举
            [5.3, 28.6, 2.6], // f4 下插通条
            [5.2, 23.0, 2.6], // f5 捣实最低位
            [5.4, 30.8, 2.6], // f6 抽回通条
            [4.5, 20.2, 2.5], // f7 拍火门准备
        ];
        const rh = rHandTable[idx];
        hands = [
            [rh[0], rh[1] + dy, rh[2]],
            [5.2, 18.2 + dy, 1.5],
        ];
        // f3~f6 显示亮银长通条上下抽拉
        if (idx >= 3 && idx <= 6) {
            const rodTop = [37.5, 32.5, 27.5, 34.5][idx - 3];
            const rodBot = rodTop - 10.5;
            m.rod('steel', [5.2, rodBot + dy, 3.05], [5.3, rodTop + dy, 3.05], 0.45);
            m.oval('bright', 5.3, rodTop + dy, 3.05, 0.65, 0.65, 0.65);
        }
    } else if (a === 'kneel') {
        const t = [0.2, 0.5, 0.8, 1.0][fr % 4];
        butt = lerp3([standButt[0], standButt[1] + dy, standButt[2]], [2.2, 15.5 + dy, 2.4], t);
        muzzle = lerp3([standMuzzle[0], standMuzzle[1] + dy, standMuzzle[2]], [12.8, 23.5 + dy, 2.0], t);
        hands = [
            lerp3([3.9, 18 + dy, 2.9], [3.6, 18.2 + dy, 2.5], t),
            lerp3([3.2, 17.1 + dy, -2.8], [7.8, 20.6 + dy, 1.2], t),
        ];
    } else if (a === 'command') {
        // 军官高举军刀前指下令（步兵若收到此状态则举枪回应）
        const raise = [0.4, 1.0, 0.9, 0.7, 0.7, 0.3][fr % 6];
        hands = [
            [3.2 + raise * 3.8, 22.5 + dy + raise * 4.5, 2.5],
            [2.4, 17.8 + dy, -2.8],
        ];
    } else if (a === 'getup') {
        hands = [
            [5.2, 10.5 + dy + fr * 2.2, 2.6],
            [4.5, 11.2 + dy + fr * 2.0, -2.4],
        ];
    } else if (a === 'knocked' || a === 'down') {
        hands = [
            [-1.2, 22.0 + dy, 3.4],
            [2.8, 20.5 + dy, -3.2],
        ];
    } else if (a === 'dieKneel' && fr <= 2) {
        // 捂胸跪倒
        hands = [
            [3.8, 19.5 + dy, 1.6],
            [3.8, 19.2 + dy, -1.2],
        ];
    } else if (walk) {
        hands[0][1] += Math.sin(phase) * 1.6;
        hands[1][0] += Math.sin(phase) * 1.9;
        muzzle[0] += Math.sin(phase) * 1.3;
        butt[0] += Math.sin(phase) * 1.3;
    }

    // 渲染武器 / 军旗 / 战鼓 / 军官军刀
    if (band && !dropWeapon) {
        if (drum) {
            m.cyl('ochre', 4.5 + lean * 0.3, 16.3 + dy, 0, 3.9, 4.5, 3.8);
            for (const y of [14.1, 18.55]) m.cyl('cream', 4.5 + lean * 0.3, y + dy, 0, 4, 0.65, 3.9);
            for (const side of [-1, 1]) {
                const beat = a === 'flee' ? 0 : Math.sin(phase + side * 1.55) * 1.85;
                m.rod('cream', [2.3 + lean * 0.3, 14.2 + dy, side * 3], [4.3 + lean * 0.3, 18.2 + dy, side * 3.6], 0.48);
                m.rod('wood', [1.4 + lean * 0.3, 21 + dy, side * 3.8], [6.1 + lean * 0.3, 20.7 + dy + beat, side * 1.8], 0.48);
            }
        } else {
            const flagTilt = a === 'charge' ? 0.45 : a === 'run' ? 0.22 : a === 'flee' ? -0.35 : 0;
            flag(m, f, r === 2, 3.4 + lean * 0.35, 18.8 + dy, 2.65, phase, flagTilt);
        }
    } else if (!dropWeapon && !mounted && !officer) {
        // 步兵滑膛枪 + 三棱长刺刀
        m.rod('wood', butt, muzzle, 1.03);
        const start = [butt[0] * 0.72 + muzzle[0] * 0.28, butt[1] * 0.72 + muzzle[1] * 0.28 + 0.62, muzzle[2]];
        m.rod('steel', start, muzzle, 0.66);
        const dirV = new T.Vector3(muzzle[0] - butt[0], muzzle[1] - butt[1], 0).normalize();
        const tip = [muzzle[0] + dirV.x * bayonetLen, muzzle[1] + dirV.y * bayonetLen, muzzle[2]];
        m.rod('steel', muzzle, tip, 0.42);
        m.rod('cream', [muzzle[0] + dirV.x * 1.1, muzzle[1] + dirV.y * 1.1 + 0.2, muzzle[2]], tip, 0.28);
        if (thrustSpark) {
            // 刺刀爆发刺穿破风高光
            m.oval('bright', tip[0] + 1.2, tip[1], tip[2], 1.8, 0.75, 0.75);
        }
        if (parrySpark) {
            // 枪身格挡交锋火花
            const mid = lerp3(butt, muzzle, 0.62);
            m.oval('bright', mid[0] + 1.2, mid[1] + 0.6, mid[2], 1.5, 1.5, 1.1);
            m.oval('flame', mid[0] + 2.2, mid[1] + 1.2, mid[2], 1.0, 1.0, 0.9);
        }
        if (a === 'fire' || a === 'kneelFire') {
            drawMuzzleFlash(m, muzzle, fr % 4);
        }
    } else if (!dropWeapon) {
        const hand = hands[0];
        if (mounted && r === 2 && !f) {
            const tip = [hand[0] + (a === 'thrust' || a === 'charge' ? 19 : 8), hand[1] + (a === 'thrust' || a === 'charge' ? 2 : 18), hand[2]];
            m.rod('wood', [hand[0] - 3, hand[1] - 6, hand[2]], tip, 0.65);
            m.box('red', tip[0] - 1.5, tip[1] - 2.2, tip[2], 3.5, 1.5, 0.55);
        } else if (a === 'command') {
            // 军官高举军刀 -> 向前果断挥指
            const bladeAng = [1.35, 1.52, 0.42, 0.14, 0.14, 0.85][fr % 6];
            const tip = [hand[0] + Math.cos(bladeAng) * 14, hand[1] + Math.sin(bladeAng) * 14, hand[2]];
            m.rod('steel', hand, tip, 0.66);
            m.box('gold', hand[0], hand[1] + 0.8, hand[2], 2.8, 0.85, 1.25);
            if (fr === 1 || fr === 2) m.oval('bright', tip[0], tip[1], tip[2], 1.2, 1.2, 0.9);
        } else {
            const spread = a === 'thrust' ? 1 + lunge * 0.45 : a === 'charge' ? 0.95 : a === 'aim' || a === 'fire' ? 0.55 : 0;
            m.rod('steel', hand, [hand[0] + 4 + 8 * spread, hand[1] + 9 - 5.5 * spread, hand[2]], 0.64);
            m.box('gold', hand[0], hand[1] + 1, hand[2], 2.8, 0.8, 1.25);
        }
    } else if (isDeath && fr >= 2 && !mounted && !officer && !band) {
        // 死亡脱手火枪落在一旁地面
        const dropOffset = a === 'dieForward' ? 6 : -5;
        m.rod('wood', [dropOffset - 5, 1.6, 4.2], [dropOffset + 6, 1.6, 4.2], 0.9);
        m.rod('steel', [dropOffset + 1, 2.0, 4.2], [dropOffset + 9, 2.0, 4.2], 0.55);
    }

    // 双臂与手掌
    for (const [j, side] of [1, -1].entries()) {
        const hand = hands[j];
        const shoulder = [lean, 22.6 + dy, side * 3.6];
        const elbow = [(shoulder[0] + hand[0]) / 2 - 1, hand[1] - 0.6, side * 4.05];
        m.rod(coat, shoulder, elbow, 1.43);
        m.rod(coat, elbow, hand, 1.07);
        m.oval('skin', hand[0], hand[1], hand[2], 1.05, 1.17, 0.94);
    }
}

function artillery(m, f, r, a, fr) {
    const period = motions[a] ?? 4;
    const phase = (fr * 2 * Math.PI) / period;
    const back = a === 'recoil' || a === 'fire' ? Math.sin(phase / 2) * 3 : 0;
    m.rod('wood', [-12 - back, 2, 0], [4 - back, 7, 0], 1.8);
    for (const z of [-4, 4]) {
        const ring = new T.TorusGeometry(4.4, 0.7, 5, 12);
        const obj = new T.Object3D();
        obj.position.set(2 - back, 4.7, z);
        m.meshes.push({ geometry: ring, paint: shades.wood, o: obj });
        for (let j = 0; j < 6; j++) {
            const ang = (j * Math.PI) / 6 + back * 0.24;
            m.rod(
                'wood',
                [2 - back + Math.cos(ang) * 4.2, 4.7 + Math.sin(ang) * 4.2, z],
                [2 - back - Math.cos(ang) * 4.2, 4.7 - Math.sin(ang) * 4.2, z],
                0.47,
            );
        }
        m.oval('steel', 2 - back, 4.7, z, 1.0, 1.0, 0.88);
    }
    m.rod('ochre', [-2 - back, 7, 0], [11 - back, 10, 0], 1.72);
    m.rod('gold', [8.8 - back, 9.5, 0], [10.9 - back, 10, 0], 2.1);
    m.oval('ink', 11.15 - back, 10.05, 0, 0.65, 1.35, 1.35);
    for (const [j, side] of [-1, 1].entries()) {
        const sub = parts();
        const crewPose = a === 'recoil' || a === 'fire' ? 'kneelLoad' : a === 'march' || a === 'run' || a === 'retreat' ? 'march' : 'stand';
        human(sub, f, 'field_cannon', r === 3 && j === 0 ? 3 : r === 1 ? 1 : 0, crewPose, fr, false);
        const t = new T.Matrix4().compose(new T.Vector3(-7 + j * 3, 0, side * 5), new T.Quaternion(), new T.Vector3(0.68, 0.68, 0.68));
        for (const part of sub.meshes) {
            part.o.updateMatrix();
            part.o.applyMatrix4(t);
            m.meshes.push(part);
        }
    }
}

export function model(f, k, r, a, frame) {
    const m = parts();
    const mounted = k === 'cuirassier';
    if (k === 'field_cannon') {
        artillery(m, f, r, a, frame);
    } else {
        if (mounted) horse(m, f, r, (frame * Math.PI) / 4, ['march', 'run', 'flee', 'charge', 'retreat'].includes(a));
        human(m, f, k, r, a, frame, mounted);
    }

    const root = new T.Matrix4();
    if (a === 'die') {
        // 仰倒阵亡：前两帧受击后仰，后四帧迅速仰面倒地
        const rot = [0.12, 0.34, 0.78, 1.18, 1.44, 1.52][frame % 6];
        root.makeRotationZ(rot);
    } else if (a === 'dieForward') {
        // 向前扑倒：前两帧跪屈前扑，后四帧俯面贴地
        const rot = [-0.18, -0.45, -0.92, -1.28, -1.48, -1.54][frame % 6];
        root.makeRotationZ(rot);
    } else if (a === 'dieKneel') {
        // 捂胸跪倒再侧躺：前两帧屈膝跪地捂胸，后四帧向后侧倾贴地，保持锚点在地面以上零裁边
        const rotZ = [0.0, 0.14, 0.56, 0.98, 1.32, 1.46][frame % 6];
        const rotX = [0.0, 0.06, 0.22, 0.34, 0.42, 0.46][frame % 6];
        const liftY = [0.0, 0.0, 1.4, 2.6, 3.4, 3.8][frame % 6];
        root.compose(
            new T.Vector3(0, liftY, 0),
            new T.Quaternion().setFromEuler(new T.Euler(rotX, 0, rotZ, 'XYZ')),
            new T.Vector3(1, 1, 1),
        );
    } else if (a === 'down') {
        root.makeRotationZ(1.42);
    } else if (a === 'knocked') {
        const rot = [0.45, 1.05, 1.65, 2.15][frame % 4];
        root.makeRotationZ(rot);
    }
    return { parts: m.meshes, root };
}
