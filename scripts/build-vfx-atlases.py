#!/usr/bin/env python3
"""
Build lightweight CC0 / Public Domain VFX Flipbook atlases in public/art/vfx/.

Sources (verified CC0 1.0 / Public Domain):
  - Unity Labs Paris Free VFX Flipbooks (CC0 1.0):
      Cloud01, Cloud02, WispySmoke02, Explosion01-nofire, Explosion00, Explosion02, Flame03, FireBall01
  - Wikimedia Commons (Public Domain / CC0):
      Cowpens 18th-c flintlock musket flash (PD), Howitzer memorial cannon cone (PD),
      Muzzle_flash_VFX.png (CC0), Muzzle_flash_VFX_2.png (CC0)
  - OpenGameArt CC0:
      sparkling_fb (CC0 sparks after ash stripping)

Outputs:
  - public/art/vfx/smoke_atlas.png     (1024x1024 RGBA: 2x2 quadrants x 4x4=16 frames/quad, 128x128/frame)
  - public/art/vfx/explosion_atlas.png (512x512 RGBA: 4x4=16 frames, 128x128/frame)
  - public/art/vfx/muzzle_atlas.png    (2048x512 RGBA: 8x2 frames, 256x256/frame; cols 0..3 musket, 4..7 cannon)
"""
from __future__ import annotations

from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter


ROOT = Path(__file__).resolve().parent.parent
SRC_ONLINE = ROOT / "assets_collected" / "smoke_vfx_online"
UNITY_DIR = SRC_ONLINE / "unity_labs"
WIKI_DIR = SRC_ONLINE / "wikimedia_cc0"
OGA_DIR = SRC_ONLINE / "opengameart"
OUT_DIR = ROOT / "public" / "art" / "vfx"


def smoothstep(edge0: float | np.ndarray, edge1: float | np.ndarray, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - edge0) / np.maximum(1e-6, edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def luma(rgb: np.ndarray) -> np.ndarray:
    return 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]


def load_rgba(path: Path) -> np.ndarray:
    return np.asarray(Image.open(path).convert("RGBA"), dtype=np.float32) / 255.0


def resize_scalar(arr: np.ndarray, size: tuple[int, int]) -> np.ndarray:
    im = Image.fromarray(np.clip(np.round(arr * 255.0), 0, 255).astype(np.uint8), "L").resize(
        size, Image.Resampling.LANCZOS
    )
    return np.asarray(im, dtype=np.float32) / 255.0


def rotate_scalar(arr: np.ndarray, angle: float) -> np.ndarray:
    im = Image.fromarray(np.clip(np.round(arr * 255.0), 0, 255).astype(np.uint8), "L").rotate(
        angle, expand=True, resample=Image.Resampling.BICUBIC
    )
    return np.asarray(im, dtype=np.float32) / 255.0


def bleed_rgb_into_transparent(rgba: np.ndarray, passes: int = 3) -> np.ndarray:
    """Propagate edge RGB outward into transparent pixels to prevent dark halo on bilinear sampling."""
    rgb = rgba[..., :3].copy()
    alpha = rgba[..., 3].copy()
    for _ in range(passes):
        valid = alpha > 0.02
        if valid.all():
            break
        acc_rgb = np.zeros_like(rgb)
        acc_w = np.zeros_like(alpha)
        for dy, dx in [(-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)]:
            sr = np.roll(np.roll(rgb, dy, axis=0), dx, axis=1)
            sa = np.roll(np.roll(valid.astype(np.float32), dy, axis=0), dx, axis=1)
            acc_rgb += sr * sa[..., None]
            acc_w += sa
        fill = (~valid) & (acc_w > 0)
        rgb[fill] = acc_rgb[fill] / acc_w[fill, None]
        alpha[fill] = np.maximum(alpha[fill], 0.021)
    out = rgba.copy()
    out[..., :3] = rgb
    return out


def extract_flipbook_cells(path: Path, cols: int, rows: int, indices: list[int]) -> list[np.ndarray]:
    sheet = load_rgba(path)
    h, w, _ = sheet.shape
    cw, ch = w // cols, h // rows
    cells: list[np.ndarray] = []
    for idx in indices:
        c = idx % cols
        r = idx // cols
        cells.append(sheet[r * ch : (r + 1) * ch, c * cw : (c + 1) * cw].copy())
    return cells


def fit_smoke_cell(
    cell_rgba: np.ndarray,
    out_size: int = 128,
    inner_scale: float = 0.90,
    lum_curve: str = "blackpowder",
    alpha_boost: float = 1.0,
) -> np.ndarray:
    """Preserve true fluid 3D self-shadow fold dynamic range so smoke looks volumetric and billowy, never flat cotton."""
    inner = int(round(out_size * inner_scale))
    im_res = Image.fromarray((np.clip(cell_rgba, 0.0, 1.0) * 255.0).astype(np.uint8), "RGBA").resize(
        (inner, inner), Image.Resampling.LANCZOS
    )
    padded = np.zeros((out_size, out_size, 4), dtype=np.float32)
    off = (out_size - inner) // 2
    padded[off : off + inner, off : off + inner] = np.asarray(im_res, dtype=np.float32) / 255.0

    yy, xx = np.mgrid[0:out_size, 0:out_size]
    nx = (xx + 0.5) / out_size * 2.0 - 1.0
    ny = (yy + 0.5) / out_size * 2.0 - 1.0
    r = np.hypot(nx, ny)
    radial = 1.0 - smoothstep(0.76, 0.97, r)

    a = np.clip(padded[..., 3] * alpha_boost, 0.0, 1.0) * radial
    lum = np.clip(padded[..., :3].mean(axis=2), 0.0, 1.0)

    if lum_curve == "blackpowder":
        # Keep rich shadow troughs (0.18) up to sunlit cream-white crests (0.98) for strong 3D cauliflower folds
        norm_l = np.clip((lum - 0.14) / 0.68, 0.0, 1.0)
        out_l = 0.18 + 0.80 * np.power(norm_l, 0.92)
    elif lum_curve == "wispy":
        norm_l = np.clip((lum - 0.10) / 0.72, 0.0, 1.0)
        out_l = 0.20 + 0.78 * np.power(norm_l, 0.94)
    else:
        # Charcoal grey shell explosion plume
        norm_l = np.clip((lum - 0.04) / 0.74, 0.0, 1.0)
        out_l = 0.10 + 0.86 * np.power(norm_l, 0.95)

    out = np.zeros((out_size, out_size, 4), dtype=np.float32)
    out[..., 0] = out_l
    out[..., 1] = out_l
    out[..., 2] = out_l
    out[..., 3] = a
    return bleed_rgb_into_transparent(out, passes=3)


def build_smoke_atlas() -> None:
    cell = 128
    quad_size = cell * 4
    atlas = np.zeros((quad_size * 2, quad_size * 2, 4), dtype=np.uint8)

    loop_16 = [i * 4 for i in range(16)]
    burst_16 = [0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 22, 23]

    quads = [
        (extract_flipbook_cells(UNITY_DIR / "Cloud01" / "Cloud01_8x8.tga", 8, 8, loop_16), "blackpowder", 1.05),
        (extract_flipbook_cells(UNITY_DIR / "Cloud02" / "Cloud02_8x8.tga", 8, 8, loop_16), "blackpowder", 1.05),
        (extract_flipbook_cells(UNITY_DIR / "WispySmoke02" / "WispySmoke02_8x8.tga", 8, 8, loop_16), "wispy", 1.15),
        (extract_flipbook_cells(UNITY_DIR / "Explosion01-nofire" / "Explosion01-nofire_5x5.tga", 5, 5, burst_16), "charcoal", 1.08),
    ]

    for q_idx, (cells, curve, a_boost) in enumerate(quads):
        qx = q_idx % 2
        qy = q_idx // 2
        for f_idx, raw_cell in enumerate(cells):
            fx = f_idx % 4
            fy = f_idx // 4
            processed = fit_smoke_cell(raw_cell, cell, 0.90, curve, a_boost)
            x0 = qx * quad_size + fx * cell
            y0 = qy * quad_size + fy * cell
            atlas[y0 : y0 + cell, x0 : x0 + cell] = np.clip(np.round(processed * 255.0), 0, 255).astype(np.uint8)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / "smoke_atlas.png"
    Image.fromarray(atlas, "RGBA").save(out_path, optimize=True)
    print(f"Wrote {out_path} ({out_path.stat().st_size} bytes)")


def colorize_blackpowder_flame(heat: np.ndarray) -> np.ndarray:
    """
    High-contrast incandescent ramp designed to punch unmistakably through white blackpowder smoke:
    deep scarlet-orange body (0..0.54) -> rich fiery amber (0.54..0.89) -> crisp white-gold core (>0.89).
    """
    c_rim = np.array([0.92, 0.15, 0.02], dtype=np.float32)
    c_mid = np.array([1.00, 0.40, 0.04], dtype=np.float32)
    c_mid_hi = np.array([1.00, 0.72, 0.16], dtype=np.float32)
    c_hot = np.array([1.00, 0.96, 0.80], dtype=np.float32)

    t1 = np.clip(heat / 0.54, 0.0, 1.0)[..., None]
    t_mid = np.clip((heat - 0.54) / 0.35, 0.0, 1.0)[..., None]
    t2 = np.clip((heat - 0.89) / 0.11, 0.0, 1.0)[..., None]
    return np.where(
        (heat > 0.89)[..., None],
        c_mid_hi * (1.0 - t2) + c_hot * t2,
        np.where((heat > 0.54)[..., None], c_mid * (1.0 - t_mid) + c_mid_hi * t_mid, c_rim * (1.0 - t1) + c_mid * t1),
    )


def build_explosion_atlas() -> None:
    cell = 128
    atlas = np.zeros((cell * 4, cell * 4, 4), dtype=np.uint8)

    exp02_idx = [0, 1, 2, 3, 4, 5, 7, 9]
    exp00_idx = [0, 1, 2, 3, 4, 5, 6, 8]
    frames = (
        extract_flipbook_cells(UNITY_DIR / "Explosion02" / "Explosion02_5x5.tga", 5, 5, exp02_idx)
        + extract_flipbook_cells(UNITY_DIR / "Explosion00" / "Explosion00_5x5.tga", 5, 5, exp00_idx)
    )

    yy, xx = np.mgrid[0:cell, 0:cell]
    r = np.hypot((xx + 0.5) / cell * 2.0 - 1.0, (yy + 0.5) / cell * 2.0 - 1.0)
    radial = 1.0 - smoothstep(0.76, 0.97, r)

    for idx, raw in enumerate(frames):
        inner = int(cell * 0.90)
        im_r = Image.fromarray((np.clip(raw, 0.0, 1.0) * 255.0).astype(np.uint8), "RGBA").resize(
            (inner, inner), Image.Resampling.LANCZOS
        )
        tile = np.zeros((cell, cell, 4), dtype=np.float32)
        off = (cell - inner) // 2
        tile[off : off + inner, off : off + inner] = np.asarray(im_r, dtype=np.float32) / 255.0

        lum = luma(tile[..., :3])
        warm = np.clip(tile[..., 0] - tile[..., 2] * 0.65, 0.0, 1.0)
        fire_mask = smoothstep(0.06, 0.44, warm * 0.65 + lum * 0.55)
        a = tile[..., 3] * (0.28 + 0.72 * fire_mask) * radial

        heat = np.clip(lum * 1.08, 0.0, 1.0)
        fire_rgb = colorize_blackpowder_flame(heat)
        orig_boosted = np.clip(tile[..., :3] * 1.25, 0.0, 1.0)
        vivid_fire = orig_boosted * 0.45 + fire_rgb * 0.55
        ash_rgb = np.clip(tile[..., :3] * 0.80, 0.08, 0.58)
        blend_w = smoothstep(0.10, 0.58, fire_mask)[..., None]
        rgb = ash_rgb * (1.0 - blend_w) + vivid_fire * blend_w

        out = np.zeros((cell, cell, 4), dtype=np.float32)
        out[..., :3] = rgb
        out[..., 3] = a
        out = bleed_rgb_into_transparent(out, passes=2)

        col, row = idx % 4, idx // 4
        atlas[row * cell : (row + 1) * cell, col * cell : (col + 1) * cell] = np.clip(np.round(out * 255.0), 0, 255).astype(np.uint8)

    out_path = OUT_DIR / "explosion_atlas.png"
    Image.fromarray(atlas, "RGBA").save(out_path, optimize=True)
    print(f"Wrote {out_path} ({out_path.stat().st_size} bytes)")


# Scalar (heat, alpha) extractors: all rotations/resizes happen on pure scalars BEFORE colorizing,
# guaranteeing zero RGB Lanczos ringing artifacts (no green/cyan/magenta fringe pixels).

def extract_cowpens_main_flash() -> tuple[np.ndarray, np.ndarray]:
    p = next(WIKI_DIR.glob("Continental_soldiers*"))
    full = np.asarray(Image.open(p).convert("RGB"), dtype=np.float32) / 255.0
    x0, y0, x1, y1 = 1575, 1615, 2265, 1860
    roi = full[y0:y1, x0:x1].copy()
    h, w, _ = roi.shape

    for lx in range(0, min(w, 1930 - x0)):
        gx = x0 + lx
        yc = 1744.0 - 0.0594 * max(0.0, gx - 1580.0) - y0
        iy = int(round(yc))
        col_lum = luma(roi[:, lx])
        u0, u1 = max(0, iy - 18), max(1, iy - 4)
        d0, d1 = min(h - 1, iy + 4), min(h, iy + 18)
        if u1 > u0 and d1 > d0:
            y_up = u0 + int(np.argmax(col_lum[u0:u1]))
            y_dn = d0 + int(np.argmax(col_lum[d0:d1]))
            if col_lum[y_up] > 0.34 and col_lum[y_dn] > 0.34:
                for yy in range(y_up + 1, y_dn):
                    t = (yy - y_up) / max(1, y_dn - y_up)
                    target_rgb = roi[y_up, lx] * (1.0 - t) + roi[y_dn, lx] * t
                    if col_lum[yy] < luma(target_rgb):
                        roi[yy, lx] = target_rgb

    yy, xx = np.mgrid[0:h, 0:w]
    lum = luma(roi)
    u = (xx + 0.5) / w
    v = (yy + 0.5) / h

    heat_raw = np.clip((lum - 0.28) / 0.72, 0.0, 1.0)
    half_span = 0.22 + 0.22 * np.sin(np.clip(u / 0.75, 0.0, 1.0) * np.pi) * (1.0 - 0.35 * u)
    cone_env = 1.0 - smoothstep(half_span * 0.58, half_span * 1.15, np.abs(v - 0.53))
    feather = smoothstep(0.015, 0.06, u) * (1.0 - smoothstep(0.68, 0.94, u))

    # Taper heat slightly toward outer edges so outer body shows fiery orange while core stays white-gold
    heat = np.power(heat_raw, 1.18) * (0.65 + 0.35 * cone_env)
    alpha = np.power(heat_raw, 0.85) * cone_env * feather
    return heat, np.clip(alpha, 0.0, 1.0)


def extract_cowpens_pan_sparks() -> tuple[np.ndarray, np.ndarray]:
    p = next(WIKI_DIR.glob("Continental_soldiers*"))
    full = np.asarray(Image.open(p).convert("RGB"), dtype=np.float32) / 255.0
    roi = full[1445:1645, 1008:1335].copy()
    lum_rot = rotate_scalar(luma(roi), -90)
    heat = np.clip((lum_rot - 0.35) / 0.65, 0.0, 1.0)
    h, w = heat.shape
    yy, xx = np.mgrid[0:h, 0:w]
    u = (xx + 0.5) / w
    v = (yy + 0.5) / h
    mask = smoothstep(0.04, 0.16, u) * (1.0 - smoothstep(0.68, 0.95, u)) * smoothstep(0.08, 0.24, v) * (1.0 - smoothstep(0.76, 0.92, v))
    return np.power(heat, 1.15), np.power(heat, 1.05) * mask


def extract_howitzer_cone() -> tuple[np.ndarray, np.ndarray]:
    """Extract smoothbore cannon cone with expanded ROI & smoothstep core bridge (zero straight box creases)."""
    full = np.asarray(Image.open(WIKI_DIR / "Howitzer_memorial_dedication_ceremony_2019.png").convert("RGB"), dtype=np.float32) / 255.0
    # Slightly expanded vertical ROI [540..845] + wide soft pre-rotation border fade
    roi = full[540:845, 1210:1755].copy()
    rh, rw, _ = roi.shape
    ryy, rxx = np.mgrid[0:rh, 0:rw]
    ru, rv = (rxx + 0.5) / rw, (ryy + 0.5) / rh
    pre_fade = smoothstep(0.02, 0.14, ru) * (1.0 - smoothstep(0.84, 0.98, ru)) * smoothstep(0.06, 0.22, rv) * (1.0 - smoothstep(0.78, 0.94, rv))

    r_rot = rotate_scalar(roi[..., 0] * pre_fade, -14.5)
    b_rot = rotate_scalar(roi[..., 2] * pre_fade, -14.5)
    lum_rot = rotate_scalar(luma(roi) * pre_fade, -14.5)
    h, w = lum_rot.shape

    yy, xx = np.mgrid[0:h, 0:w]
    u = (xx + 0.5) / w
    v = (yy + 0.5) / h
    axis_dist = np.abs(v - 0.51)

    # Smooth transition instead of np.where step eliminates all straight horizontal cut lines
    band_w = 1.0 - smoothstep(0.07, 0.23, axis_dist)
    warm_floor = 0.155 - 0.095 * band_w
    warmth = np.clip((r_rot - b_rot - warm_floor) * 1.90, 0.0, 1.0)

    core_zone = (1.0 - smoothstep(0.10, 0.56, u)) * (1.0 - smoothstep(0.05, 0.24, axis_dist))
    flame_signal = np.maximum(warmth * np.power(np.clip(lum_rot * 1.22, 0.0, 1.0), 0.92), core_zone * smoothstep(0.55, 0.94, lum_rot))

    sig_img = Image.fromarray((np.clip(flame_signal, 0.0, 1.0) * 255).astype(np.uint8), "L")
    sig_bridged = np.asarray(sig_img.filter(ImageFilter.MaxFilter(11)).filter(ImageFilter.GaussianBlur(3.2)), dtype=np.float32) / 255.0
    flame_signal = np.maximum(flame_signal, sig_bridged * (0.92 * band_w))

    cone_env = 1.0 - smoothstep(0.14 + 0.16 * u, 0.36 + 0.10 * u, axis_dist)
    edge_fade = smoothstep(0.05, 0.14, u) * (1.0 - smoothstep(0.72, 0.94, u))

    raw_sig = np.clip(flame_signal * 1.08, 0.0, 1.0)
    alpha = smoothstep(0.09, 0.66, raw_sig) * cone_env * edge_fade
    heat = np.power(raw_sig, 1.24) * (0.68 + 0.32 * cone_env)
    return heat, np.clip(alpha, 0.0, 1.0)


def extract_vfx2_horizontal(narrow_y: float = 1.0) -> tuple[np.ndarray, np.ndarray]:
    """CC0 Muzzle_flash_VFX_2.png as pure scalar (heat, alpha), with pointed tip & orange-rich contrast."""
    im = Image.open(WIKI_DIR / "Muzzle_flash_VFX_2.png").convert("RGB").transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    if abs(narrow_y - 1.0) > 0.01:
        im = im.resize((im.width, max(32, int(round(im.height * narrow_y)))), Image.Resampling.LANCZOS)
    arr = np.asarray(im, dtype=np.float32) / 255.0
    h, w, _ = arr.shape
    lum = luma(arr)
    peak = arr.max(axis=2)
    yy, xx = np.mgrid[0:h, 0:w]
    u = (xx + 0.5) / w
    v = (yy + 0.5) / h
    # Pointed right tip feather prevents blunt flat-head rectangle cut
    tip_cone = 1.0 - smoothstep(0.32 * (1.0 - 0.65 * u), 0.48 * (1.0 - 0.55 * u), np.abs(v - 0.5))
    mask = smoothstep(0.05, 0.15, u) * (1.0 - smoothstep(0.66, 0.94, u)) * tip_cone
    heat = np.power(np.clip((lum - 0.08) / 0.92, 0.0, 1.0), 1.32)
    alpha = np.power(np.clip((peak - 0.06) / 0.92, 0.0, 1.0), 0.90) * mask
    return heat, np.clip(alpha, 0.0, 1.0)


def extract_vfx1_repaired() -> tuple[np.ndarray, np.ndarray]:
    im = Image.open(WIKI_DIR / "Muzzle_flash_VFX.png").convert("RGBA").transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    arr = np.asarray(im, dtype=np.float32) / 255.0
    h, w, _ = arr.shape
    a = arr[..., 3].copy()
    lum = luma(arr[..., :3])
    a_img = Image.fromarray((a * 255).astype(np.uint8), "L")
    a_closed = np.asarray(a_img.filter(ImageFilter.MaxFilter(15)).filter(ImageFilter.MinFilter(13)), dtype=np.float32) / 255.0
    yy, xx = np.mgrid[0:h, 0:w]
    u = (xx + 0.5) / w
    v = (yy + 0.5) / h
    in_core = (u > 0.14) & (u < 0.70) & (v > 0.18) & (v < 0.82)
    a = np.where(in_core, np.maximum(a, a_closed), a)
    cone_env = 1.0 - smoothstep(0.18 + 0.16 * u, 0.36 + 0.10 * u, np.abs(v - 0.50))
    mask = smoothstep(0.10, 0.22, u) * (1.0 - smoothstep(0.70, 0.94, u)) * cone_env
    heat = np.power(np.clip(0.80 * lum + 0.20 * a, 0.0, 1.0), 1.24)
    return heat, np.clip(a * mask, 0.0, 1.0)


def extract_flame03_horizontal() -> tuple[np.ndarray, np.ndarray]:
    cells = extract_flipbook_cells(UNITY_DIR / "Flame03" / "Flame03_16x4.tga", 16, 4, [10])
    raw = cells[0]
    h, w, _ = raw.shape
    cropped = raw[int(h * 0.30) :, :]
    lum_rot = rotate_scalar(luma(cropped[..., :3]), -90)
    a_rot = rotate_scalar(cropped[..., 3], -90)
    rh, rw = lum_rot.shape
    yy, xx = np.mgrid[0:rh, 0:rw]
    u = (xx + 0.5) / rw
    v = (yy + 0.5) / rh
    cone = smoothstep(0.03, 0.12, u) * (1.0 - smoothstep(0.64, 0.94, u)) * (1.0 - smoothstep(0.18, 0.42, np.abs(v - 0.5)))
    heat = np.power(np.clip(lum_rot * 1.12, 0.0, 1.0), 1.20)
    return heat, np.clip(a_rot * cone * 1.15, 0.0, 1.0)


def extract_fireball01_core() -> tuple[np.ndarray, np.ndarray]:
    cells = extract_flipbook_cells(UNITY_DIR / "FireBall01" / "FireBall01_8x8.tga", 8, 8, [16])
    arr = cells[0]
    lum = luma(arr[..., :3])
    heat_raw = np.clip((lum - 0.12) / 0.86, 0.0, 1.0)
    h, w = lum.shape
    yy, xx = np.mgrid[0:h, 0:w]
    r = np.hypot((xx + 0.5) / w * 2 - 1, (yy + 0.5) / h * 2 - 1)
    falloff = 1.0 - smoothstep(0.42, 0.86, r)
    return np.power(heat_raw, 1.18), np.power(heat_raw, 1.05) * falloff


def extract_directional_sparks(frame_name: str = "0006.png") -> tuple[np.ndarray, np.ndarray]:
    raw_orig = load_rgba(OGA_DIR / "sparkling_fb" / "particles_fireball_wind" / frame_name)
    orig_sat = raw_orig[..., :3].max(axis=2) - raw_orig[..., :3].min(axis=2)
    orig_lum = raw_orig[..., :3].max(axis=2)
    orig_gate = smoothstep(0.24, 0.50, orig_sat) * smoothstep(0.48, 0.84, orig_lum)

    a_rot = rotate_scalar(raw_orig[..., 3] * orig_gate, -90)
    lum_rot = rotate_scalar(luma(raw_orig[..., :3]) * orig_gate, -90)
    h, w = lum_rot.shape
    yy, xx = np.mgrid[0:h, 0:w]
    u = (xx + 0.5) / w
    v = (yy + 0.5) / h
    mask = smoothstep(0.06, 0.22, u) * (1.0 - smoothstep(0.70, 0.94, u)) * smoothstep(0.08, 0.24, v) * (1.0 - smoothstep(0.76, 0.92, v))
    return np.clip(lum_rot * 1.10, 0.0, 1.0), np.clip(a_rot * mask * 1.35, 0.0, 1.0)


def fit_scalar_in_cell(
    fg_heat: np.ndarray,
    fg_alpha: np.ndarray,
    cell: int = 256,
    x_scale: float = 0.92,
    y_scale: float = 0.86,
    x_off_frac: float = 0.02,
) -> tuple[np.ndarray, np.ndarray]:
    ys, xs = np.where(fg_alpha > 0.02)
    if len(xs):
        x0, x1 = max(0, int(xs.min()) - 2), min(fg_alpha.shape[1], int(xs.max()) + 3)
        cy = fg_alpha.shape[0] * 0.5
        half_h = max(cy - int(ys.min()), int(ys.max()) - cy) + 4
        y0 = max(0, int(np.floor(cy - half_h)))
        y1 = min(fg_alpha.shape[0], int(np.ceil(cy + half_h)))
        fg_heat = fg_heat[y0:y1, x0:x1]
        fg_alpha = fg_alpha[y0:y1, x0:x1]

    tw = max(16, int(round(cell * x_scale)))
    th = max(16, int(round(cell * y_scale)))
    h_res = resize_scalar(fg_heat, (tw, th))
    a_res = resize_scalar(fg_alpha, (tw, th))

    tile_h = np.zeros((cell, cell), dtype=np.float32)
    tile_a = np.zeros((cell, cell), dtype=np.float32)
    ox = max(1, min(cell - tw - 1, int(round(cell * x_off_frac))))
    oy = (cell - th) // 2
    tile_h[oy : oy + th, ox : ox + tw] = h_res
    tile_a[oy : oy + th, ox : ox + tw] = a_res

    yy, xx = np.mgrid[0:cell, 0:cell]
    u = (xx + 0.5) / cell
    v = (yy + 0.5) / cell
    left_curve = 0.008 + 0.10 * np.abs(v - 0.5)
    edge_mask = smoothstep(left_curve, left_curve + 0.04, u) * (1.0 - smoothstep(0.76, 0.96, u)) * smoothstep(0.03, 0.11, v) * (1.0 - smoothstep(0.89, 0.97, v))
    return np.clip(tile_h, 0.0, 1.0), np.clip(tile_a * edge_mask, 0.0, 1.0)


def merge_scalar(bg_h: np.ndarray, bg_a: np.ndarray, fg_h: np.ndarray, fg_a: np.ndarray, gain: float = 1.0) -> tuple[np.ndarray, np.ndarray]:
    fa = np.clip(fg_a * gain, 0.0, 1.0)
    out_a = np.clip(bg_a + fa * (1.0 - bg_a * 0.55), 0.0, 1.0)
    w_fg = fa / np.maximum(1e-4, bg_a + fa)
    blend_h = bg_h * (1.0 - w_fg) + fg_h * w_fg
    add_h = np.clip(bg_h + fg_h * fa * 0.65, 0.0, 1.0)
    out_h = blend_h * (1.0 - bg_a) + add_h * bg_a
    return np.clip(out_h, 0.0, 1.0), out_a


def finalize_flame_rgba(heat: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    out = np.zeros((heat.shape[0], heat.shape[1], 4), dtype=np.float32)
    out[..., :3] = colorize_blackpowder_flame(heat)
    out[..., 3] = np.clip(alpha, 0.0, 1.0)
    return bleed_rgb_into_transparent(out, passes=3)


def build_muzzle_atlas() -> None:
    cell = 256
    cols = 8
    rows = 2
    atlas = np.zeros((cell * rows, cell * cols, 4), dtype=np.uint8)

    cowpens = extract_cowpens_main_flash()
    cowpens_flip = (np.flip(cowpens[0], axis=0), np.flip(cowpens[1], axis=0))
    pan_sparks = extract_cowpens_pan_sparks()
    vfx2_narrow = extract_vfx2_horizontal(narrow_y=0.74)
    vfx2_full = extract_vfx2_horizontal(narrow_y=1.0)
    vfx1_rep = extract_vfx1_repaired()
    flame03 = extract_flame03_horizontal()
    howitzer = extract_howitzer_cone()
    howitzer_flip = (np.flip(howitzer[0], axis=0), np.flip(howitzer[1], axis=0))
    fb01 = extract_fireball01_core()

    sparks_a = fit_scalar_in_cell(*extract_directional_sparks("0006.png"), cell, 0.92, 0.86, 0.04)
    sparks_b = fit_scalar_in_cell(*extract_directional_sparks("0009.png"), cell, 0.92, 0.88, 0.05)
    pan_cell = fit_scalar_in_cell(*pan_sparks, cell, 0.42, 0.72, 0.01)
    fb01_root = fit_scalar_in_cell(*fb01, cell, 0.34, 0.52, 0.01)
    fb01_root_big = fit_scalar_in_cell(*fb01, cell, 0.40, 0.62, 0.01)

    specs = [
        # 0..3 Musket (scarlet-orange body + crisp white-gold muzzle core)
        (cowpens, pan_cell, 0.40, 0.74, sparks_a, 0.45),
        (vfx2_narrow, None, 0.0, 0.70, sparks_b, 0.42),
        (flame03, pan_cell, 0.65, 0.72, sparks_a, 0.52),
        (cowpens_flip, fb01_root, 0.32, 0.74, sparks_b, 0.46),
        # 4..7 Cannon & Canister (high-pressure amber-orange blast cone + incandescent core)
        (howitzer, fb01_root, 0.38, 0.86, sparks_a, 0.55),
        (vfx2_full, fb01_root, 0.48, 0.84, sparks_b, 0.58),
        (vfx1_rep, fb01_root, 0.42, 0.86, sparks_a, 0.50),
        (howitzer_flip, fb01_root_big, 0.48, 0.86, sparks_b, 0.60),
    ]

    for col, (fg, root_acc, acc_gain, y_sc, spk, spk_gain) in enumerate(specs):
        h0, a0 = fit_scalar_in_cell(fg[0], fg[1], cell, x_scale=0.80, y_scale=y_sc * 0.94, x_off_frac=0.01)
        if root_acc is not None:
            h0, a0 = merge_scalar(h0, a0, root_acc[0], root_acc[1], gain=acc_gain)
        r0 = finalize_flame_rgba(h0, a0)

        h1, a1 = fit_scalar_in_cell(fg[0], fg[1], cell, x_scale=0.93, y_scale=y_sc, x_off_frac=0.02)
        if root_acc is not None:
            h1, a1 = merge_scalar(h1, a1, root_acc[0], root_acc[1], gain=acc_gain * 0.38)
        h1, a1 = merge_scalar(h1, a1, spk[0], spk[1], gain=spk_gain)
        r1 = finalize_flame_rgba(h1, a1)

        atlas[0:cell, col * cell : (col + 1) * cell] = np.clip(np.round(r0 * 255.0), 0, 255).astype(np.uint8)
        atlas[cell : cell * 2, col * cell : (col + 1) * cell] = np.clip(np.round(r1 * 255.0), 0, 255).astype(np.uint8)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / "muzzle_atlas.png"
    Image.fromarray(atlas, "RGBA").save(out_path, optimize=True)
    print(f"Wrote {out_path} ({out_path.stat().st_size} bytes)")


if __name__ == "__main__":
    build_smoke_atlas()
    build_explosion_atlas()
    build_muzzle_atlas()
