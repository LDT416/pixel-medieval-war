export type AcousticCategory = 'cannon' | 'impact' | 'musket' | 'music' | 'detail';

export interface AudioListener {
    x: number;
    y: number;
    /** 相机缩放距离（~28 近景特写 → ~200 战术中景 → 700+ 高空战略俯瞰）。 */
    distance: number;
}

export interface SpatialAcoustic {
    /** 最终音量增益 [0, 1]（已融合平面距离与镜头拉远衰减）。 */
    gain: number;
    /** 低通滤波截止频率（Hz）：近景清脆（~14k-16.5kHz），远景/拉远明显模糊（~360-850Hz）。 */
    lowpassHz: number;
    /** 立体声左右声像 [-0.85, +0.85]。 */
    pan: number;
    /** 等效 3D 听觉距离（模拟世界坐标尺度）。 */
    d3D: number;
    /** 镜头拉远归一化进度 [0, 1]。 */
    zoomT: number;
    /** 空气吸收模糊度 [0, 1]：0=完全清晰，1=极度发闷模糊。 */
    blurT: number;
    /** 远景闷雷采样混合权重 [0, 1]（仅重炮/爆炸在远距离启用）。 */
    distantMix: number;
    /** 是否超过可听阈值，未达阈值直接跳过以节省声道。 */
    audible: boolean;
}

interface CategoryProfile {
    refDist: number;
    rolloff: number;
    maxDist: number;
    minGain: number;
    zoomGainDrop: number;
    nearHz: number;
    farHz: number;
    blurStart: number;
    blurEnd: number;
    zoomBlurWeight: number;
    maxCamDist?: number;
}

const PROFILES: Record<AcousticCategory, CategoryProfile> = {
    cannon: {
        refDist: 980,
        rolloff: 1.32,
        maxDist: 10500,
        minGain: 0.012,
        zoomGainDrop: 0.54,
        nearHz: 14500,
        farHz: 340,
        blurStart: 420,
        blurEnd: 4600,
        zoomBlurWeight: 0.92,
    },
    impact: {
        refDist: 820,
        rolloff: 1.38,
        maxDist: 9200,
        minGain: 0.014,
        zoomGainDrop: 0.58,
        nearHz: 15000,
        farHz: 380,
        blurStart: 360,
        blurEnd: 4200,
        zoomBlurWeight: 0.94,
    },
    musket: {
        refDist: 360,
        rolloff: 1.68,
        maxDist: 3400,
        minGain: 0.012,
        zoomGainDrop: 0.80,
        nearHz: 16500,
        farHz: 480,
        blurStart: 190,
        blurEnd: 2100,
        zoomBlurWeight: 0.96,
    },
    music: {
        refDist: 720,
        rolloff: 1.42,
        maxDist: 5600,
        minGain: 0.012,
        zoomGainDrop: 0.65,
        nearHz: 14000,
        farHz: 780,
        blurStart: 350,
        blurEnd: 3200,
        zoomBlurWeight: 0.85,
    },
    detail: {
        refDist: 230,
        rolloff: 1.95,
        maxDist: 1450,
        minGain: 0.022,
        zoomGainDrop: 0.90,
        nearHz: 15500,
        farHz: 680,
        blurStart: 120,
        blurEnd: 1100,
        zoomBlurWeight: 1.0,
        maxCamDist: 380,
    },
};

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : v > hi ? hi : v;
}

/**
 * 计算声源在当前相机位置与缩放距离下的 3D 空间声学参数：
 * - 镜头拉近且声源在眼前：音量饱满、高频全开（14k-16.5kHz 清晰干脆）
 * - 镜头拉远（高空俯瞰）：高频随空气吸收急速滚降（低至 340-520Hz 明显发闷模糊），细节音自动静默
 * - 声源在远处（如屏幕外另一侧战线）：枪声响度大幅衰减至极小并变闷，重炮保留遥远低沉炮雷
 */
export function computeSpatialAcoustic(
    category: AcousticCategory,
    eventX: number,
    eventY: number,
    listener?: AudioListener
): SpatialAcoustic {
    const p = PROFILES[category];
    if (!listener) {
        return {
            gain: 1,
            lowpassHz: p.nearHz,
            pan: 0,
            d3D: 0,
            zoomT: 0,
            blurT: 0,
            distantMix: 0,
            audible: true,
        };
    }

    const camDist = Math.max(28, listener.distance);
    const zoomT = clamp((camDist - 75) / 680, 0, 1);

    if (p.maxCamDist !== undefined && camDist > p.maxCamDist) {
        return {
            gain: 0,
            lowpassHz: p.farHz,
            pan: 0,
            d3D: Infinity,
            zoomT,
            blurT: 1,
            distantMix: 0,
            audible: false,
        };
    }

    const dx = eventX - listener.x;
    const dy = eventY - listener.y;
    const dPlane = Math.hypot(dx, dy);
    // 将相机缩放高度折算到模拟坐标系尺度（拉近特写几乎为 0，高空俯瞰形成真实垂直距离）
    const heightSim = Math.max(0, camDist - 35) * 3.4;
    const d3D = Math.hypot(dPlane, heightSim);

    if (d3D >= p.maxDist) {
        return {
            gain: 0,
            lowpassHz: p.farHz,
            pan: 0,
            d3D,
            zoomT,
            blurT: 1,
            distantMix: category === 'cannon' || category === 'impact' ? 1 : 0,
            audible: false,
        };
    }

    // 距离反比衰减 + 边缘平滑渐隐窗
    const baseRoll = 1 / (1 + Math.pow(d3D / p.refDist, p.rolloff));
    const edgeT = clamp((p.maxDist - d3D) / (p.maxDist * 0.28), 0, 1);
    const edgeFade = edgeT * edgeT * (3 - 2 * edgeT);
    const zoomScale = 1 - p.zoomGainDrop * Math.pow(zoomT, 1.12);
    const gain = clamp(baseRoll * edgeFade * zoomScale, 0, 1);

    // 空气吸收低通模糊：同时受声源 3D 距离与镜头拉远驱动（对数频率插值最贴合人耳）
    const dBlur = clamp((d3D - p.blurStart) / Math.max(1, p.blurEnd - p.blurStart), 0, 1);
    const blurT = clamp(Math.max(dBlur, zoomT * p.zoomBlurWeight), 0, 1);
    const lowpassHz = Math.round(p.nearHz * Math.pow(p.farHz / p.nearHz, blurT));

    // 左右立体声声像随当前画面视野宽度自适应
    const spread = Math.max(420, camDist * 5.2);
    const pan = clamp(dx / spread, -0.85, 0.85);

    const distantMix =
        category === 'cannon' || category === 'impact'
            ? clamp(Math.max((d3D - 900) / 2600, (zoomT - 0.35) / 0.65), 0, 1)
            : 0;

    return {
        gain,
        lowpassHz,
        pan,
        d3D,
        zoomT,
        blurT,
        distantMix,
        audible: gain >= p.minGain,
    };
}
