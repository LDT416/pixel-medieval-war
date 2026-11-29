#!/usr/bin/env python3
"""
Build lightweight CC0 VFX atlases in public/art/vfx/ from Kenney Particle Pack.
Sources: assets_collected/smoke_vfx/kenney_particles/ (CC0 1.0 Public Domain)
Outputs:
  - public/art/vfx/smoke_atlas.png  (512x512, 2x2 grid: 4 cohesive wispy fog tiles)
  - public/art/vfx/muzzle_atlas.png (1024x256, 4x1 grid: 4 +X aligned blackpowder muzzle flashes)
"""
from __future__ import annotations

from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter


ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT / "assets_collected" / "smoke_vfx" / "kenney_particles"
OUT_DIR = ROOT / "public" / "art" / "vfx"


def smoothstep(edge0: float | np.ndarray, edge1: float | np.ndarray, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - edge0) / np.maximum(1e-6, edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def load_rgba(fname: str) -> np.ndarray:
    return np.asarray(Image.open(SRC_DIR / fname).convert("RGBA"), dtype=np.float32) / 255.0


def extract_soft_density(arr: np.ndarray) -> np.ndarray:
    a = arr[..., 3]
    lum = arr[..., :3].mean(axis=2)
    a_norm = np.clip(a / max(1e-4, float(a.max())), 0.0, 1.0)
    lum_norm = np.clip(lum / max(1e-4, float(lum.max())), 0.0, 1.0)
    return np.clip(a_norm * (0.48 + 0.52 * lum_norm), 0.0, 1.0)


def crop_to_content_rgba(arr: np.ndarray, pad_frac: float = 0.08) -> np.ndarray:
    alpha = arr[..., 3]
    ys, xs = np.where(alpha > 0.015)
    if len(xs) == 0:
        return arr
    h, w = alpha.shape
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    cw, ch = x1 - x0, y1 - y0
    px, py = int(cw * pad_frac), int(ch * pad_frac)
    return arr[max(0, y0 - py) : min(h, y1 + py), max(0, x0 - px) : min(w, x1 + px)]


def build_smoke_atlas() -> None:
    cell = 256
    atlas = np.zeros((cell * 2, cell * 2, 4), dtype=np.uint8)

    yy, xx = np.mgrid[0:cell, 0:cell]
    nx = (xx + 0.5) / cell * 2.0 - 1.0
    ny = (yy + 0.5) / cell * 2.0 - 1.0
    radial = 1.0 - smoothstep(0.58, 0.94, np.hypot(nx, ny))

    def fit_density(den: np.ndarray, scale: float = 0.84) -> np.ndarray:
        inner = int(cell * scale)
        im = Image.fromarray((np.clip(den, 0.0, 1.0) * 255.0).astype(np.uint8), "L").resize(
            (inner, inner), Image.Resampling.LANCZOS
        )
        out = np.zeros((cell, cell), dtype=np.float32)
        off = (cell - inner) // 2
        out[off : off + inner, off : off + inner] = np.asarray(im, dtype=np.float32) / 255.0
        return out

    # Tile 0 & 1: smoke_01 & smoke_02 (finest seamless wispy haze)
    d0 = fit_density(extract_soft_density(crop_to_content_rgba(load_rgba("smoke_01.png"), 0.08)))
    d1 = fit_density(extract_soft_density(crop_to_content_rgba(load_rgba("smoke_02.png"), 0.08)))

    # Tile 2: smoke_05 lightly softened & blended with crisp rotated smoke_01 for matched fine wisp grain
    s05 = fit_density(extract_soft_density(crop_to_content_rgba(load_rgba("smoke_05.png"), 0.08)))
    s05_soft = (
        np.asarray(
            Image.fromarray((s05 * 255.0).astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(radius=1.4)),
            dtype=np.float32,
        )
        / 255.0
    )
    d2 = np.clip(s05_soft * 0.56 + np.rot90(d0, 1) * 0.54, 0.0, 1.0)

    # Tile 3: sparse dispersing tail wisp (flipped smoke_02 * soft smoke_03 scatter mask, zero bokeh circles)
    s03 = fit_density(extract_soft_density(crop_to_content_rgba(load_rgba("smoke_03.png"), 0.12)), scale=0.88)
    s03_soft = (
        np.asarray(
            Image.fromarray((s03 * 255.0).astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(radius=4.5)),
            dtype=np.float32,
        )
        / 255.0
    )
    d1_flip = np.flip(np.rot90(d1, 2), axis=1)
    d3 = np.clip(d1_flip * (0.42 + 0.72 * s03_soft), 0.0, 1.0)

    for idx, den in enumerate([d0, d1, d2, d3]):
        den = np.power(np.clip(den, 0.0, 1.0), 1.06) * radial
        out_tile = np.zeros((cell, cell, 4), dtype=np.uint8)
        out_tile[..., :3] = 255
        out_tile[..., 3] = np.clip(np.round(den * 255.0), 0, 255).astype(np.uint8)
        col = idx % 2
        row = idx // 2
        atlas[row * cell : (row + 1) * cell, col * cell : (col + 1) * cell] = out_tile

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / "smoke_atlas.png"
    Image.fromarray(atlas, "RGBA").save(out_path, optimize=True)
    print(f"Wrote {out_path} ({out_path.stat().st_size} bytes)")


def colorize_muzzle(heat: np.ndarray) -> np.ndarray:
    c_rim = np.array([0.96, 0.28, 0.04], dtype=np.float32)
    c_mid = np.array([1.00, 0.60, 0.14], dtype=np.float32)
    c_hot = np.array([1.00, 0.96, 0.72], dtype=np.float32)

    t1 = np.clip(heat / 0.48, 0.0, 1.0)[..., None]
    t2 = np.clip((heat - 0.48) / 0.52, 0.0, 1.0)[..., None]
    rgb = c_rim * (1.0 - t1) + c_mid * t1
    mask_hot = (heat > 0.48)[..., None]
    return np.where(mask_hot, c_mid * (1.0 - t2) + c_hot * t2, rgb)


def build_muzzle_atlas() -> None:
    # All 4 distinct Kenney CC0 muzzle shapes (02..05 rotated) aligned +X with tapered organic root fade
    specs = [
        ("muzzle_02_rotated.png", 10),
        ("muzzle_03_rotated.png", 18),
        ("muzzle_04_rotated.png", 18),
        ("muzzle_05_rotated.png", 14),
    ]
    cell = 256
    atlas = np.zeros((cell, cell * len(specs), 4), dtype=np.uint8)

    yy, xx = np.mgrid[0:cell, 0:cell]
    u = (xx + 0.5) / cell
    v = (yy + 0.5) / cell
    # Curved root feathering avoids any vertical cut line; extend crisp core farther toward u=0.76
    left_curve = 0.010 + 0.12 * np.abs(v - 0.5)
    edge_x = smoothstep(left_curve, left_curve + 0.04, u) * (1.0 - smoothstep(0.76, 0.98, u))
    edge_y = smoothstep(0.015, 0.08, v) * (1.0 - smoothstep(0.92, 0.985, v))
    edge_mask = edge_x * edge_y

    for idx, (fname, core_pad) in enumerate(specs):
        raw = load_rgba(fname)
        alpha = raw[..., 3]
        h, w = alpha.shape

        cy_indices, cx_indices = np.where(alpha > 0.35)
        ys_all, xs_all = np.where(alpha > 0.015)
        x_core = int(cx_indices.min()) if len(cx_indices) else int(xs_all.min())
        x0 = max(0, x_core - core_pad)
        x1 = min(w, int(xs_all.max()) + 4)

        cy = h * 0.5
        half_h = max(cy - int(ys_all.min()), int(ys_all.max()) - cy) + 6
        y0 = max(0, int(np.floor(cy - half_h)))
        y1 = min(h, int(np.ceil(cy + half_h)))
        cropped = raw[y0:y1, x0:x1]

        target_w = cell - 4
        target_h = int(cell * 0.92)
        resized = Image.fromarray((np.clip(cropped, 0.0, 1.0) * 255.0).astype(np.uint8), "RGBA").resize(
            (target_w, target_h), Image.Resampling.LANCZOS
        )
        tile_arr = np.zeros((cell, cell, 4), dtype=np.float32)
        ox = 2
        oy = (cell - target_h) // 2
        tile_arr[oy : oy + target_h, ox : ox + target_w] = np.asarray(resized, dtype=np.float32) / 255.0

        a = tile_arr[..., 3]
        lum = tile_arr[..., :3].mean(axis=2)
        a_norm = np.clip(a / max(1e-4, float(a.max())), 0.0, 1.0)
        lum_norm = np.clip(lum / max(1e-4, float(lum.max())), 0.0, 1.0)
        heat = np.power(np.clip(0.35 * a_norm + 0.65 * lum_norm, 0.0, 1.0), 0.78)

        rgb = colorize_muzzle(heat)
        alpha_out = np.clip(np.power(a_norm, 0.85) * edge_mask, 0.0, 1.0)

        out_tile = np.zeros((cell, cell, 4), dtype=np.uint8)
        out_tile[..., :3] = np.clip(np.round(rgb * 255.0), 0, 255).astype(np.uint8)
        out_tile[..., 3] = np.clip(np.round(alpha_out * 255.0), 0, 255).astype(np.uint8)

        atlas[:, idx * cell : (idx + 1) * cell] = out_tile

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / "muzzle_atlas.png"
    Image.fromarray(atlas, "RGBA").save(out_path, optimize=True)
    print(f"Wrote {out_path} ({out_path.stat().st_size} bytes)")


if __name__ == "__main__":
    build_smoke_atlas()
    build_muzzle_atlas()
