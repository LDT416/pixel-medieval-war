#!/usr/bin/env python3
r"""
Pack the latest 9-unit Route-2 Hi3D Dead-Cells soldiers & cavalry (Diffuse + Normal Map)
from d:\Gemini\napoleon_3d_pixel_factory\baked_sprites_hi3d\
into a single GPU-friendly tight-packed atlas inside:
  d:\Gemini\pixel-medieval-war\public\art\hi3d_soldiers\

Units included (auto-discovered from factory_manifest.json):
  fr_line, fr_guard_grenadier, fr_vanguard, fr_bannerman,
  uk_line, uk_guard_grenadier, uk_vanguard, uk_bannerman,
  fr_cuirassier (and uk_cuirassier if present)
"""
from __future__ import annotations

import json
import math
import zlib
from pathlib import Path
import numpy as np
from PIL import Image

SRC_DIR = Path(r"d:\Gemini\napoleon_3d_pixel_factory\baked_sprites_hi3d")
CAV_SRC_DIR = Path(r"d:\Gemini\napoleon_3d_pixel_factory\baked_sprites\fr_cuirassier")
OUT_DIR = Path(r"d:\Gemini\pixel-medieval-war\public\art\hi3d_soldiers")
PAGE_SIZE = 2048
PAD = 1

INF_DIRS = ["dir_s", "dir_se", "dir_e", "dir_ne", "dir_n"]
CAV_DIRS = ["dir_s", "dir_sse", "dir_se", "dir_ese", "dir_e", "dir_ene", "dir_ne", "dir_nne", "dir_n"]
DEATH_ACTIONS = {"die_back", "die_kneel_fwd", "die_spin_fwd", "horse_fall_die"}


def _pixel_noise(x: np.ndarray, y: np.ndarray, seed: int) -> np.ndarray:
    """Deterministic organic 2D noise in [0, 1] for painterly blood blotches & droplets."""
    h = np.sin(x * 0.67 + y * 0.43 + seed * 0.13) * 0.5 + np.cos(x * 1.31 - y * 0.89 + seed * 0.29) * 0.5
    micro = np.sin(x * 2.41 + y * 1.97 + seed * 0.71) * 0.35
    return np.clip(0.5 + 0.38 * h + 0.22 * micro, 0.0, 1.0)


def apply_oil_blood_stains(
    uid: str,
    dir_name: str,
    action: str,
    frames: int,
    cell_w: int,
    cell_h: int,
    d_im: Image.Image,
    n_im: Image.Image,
) -> tuple[Image.Image, Image.Image]:
    """Add restrained 19th-century dark oil-crimson blood stains (#471719-#6d2326, HSV sat <= 68%)
    onto the torso wound & ground contact of settled back-half corpse frames."""
    if action not in DEATH_ACTIONS or frames < 2:
        return d_im, n_im

    d_arr = np.array(d_im, dtype=np.uint8)
    n_arr = np.array(n_im, dtype=np.uint8)
    is_cav = "cuirassier" in uid
    seed = zlib.crc32(f"{uid}/{dir_name}/{action}".encode("utf-8")) & 0xFFFF

    h_list: list[int] = []
    for i in range(frames):
        sub = d_arr[:, i * cell_w : (i + 1) * cell_w, 3] >= 128
        ys = np.where(sub.any(axis=1))[0]
        h_list.append(int(ys[-1] - ys[0] + 1) if ys.size else 0)
    h0 = max(1, h_list[0])

    # Muted 19th-century oil-crimson tones (all strictly HSV saturation <= 68%)
    blood_dark = np.array([0x47, 0x17, 0x19], dtype=np.float32)  # #471719
    blood_mid = np.array([0x5A, 0x1D, 0x20], dtype=np.float32)   # #5a1d20
    blood_hi = np.array([0x6D, 0x23, 0x26], dtype=np.float32)    # #6d2326
    blood_rim = np.array([0x28, 0x12, 0x15], dtype=np.uint8)     # #281215 dried rim

    start_idx = max(1, frames // 2)
    collapsed_indices = [
        i for i in range(start_idx, frames)
        if (h_list[i] <= h0 * 0.68) or (i >= frames - 3)
    ]
    if not collapsed_indices:
        collapsed_indices = list(range(max(1, frames - 3), frames))
    first_col = collapsed_indices[0]
    span = max(1, (frames - 1) - first_col)

    yy, xx = np.mgrid[0:cell_h, 0:cell_w]
    noise_grid = _pixel_noise(xx.astype(np.float32), yy.astype(np.float32), seed)

    for i in range(max(1, start_idx - 1), frames):
        x_off = i * cell_w
        fd = d_arr[:, x_off : x_off + cell_w]
        fn = n_arr[:, x_off : x_off + cell_w]
        alpha = fd[:, :, 3] >= 128
        if not alpha.any():
            continue

        # Locate main torso mass (ignore thin <=4px rifle barrels/sabres/plumes)
        col_h = alpha.sum(axis=0).astype(np.float32)
        min_thick = 7.0 if is_cav else 5.0
        col_w = np.maximum(0.0, col_h - min_thick) ** 2
        if col_w.sum() < 1.0:
            col_w = col_h ** 2
        xs = np.arange(cell_w, dtype=np.float32)
        cx = float((xs * col_w).sum() / max(1.0, col_w.sum()))
        band_r = 10 if is_cav else 5
        band_x0 = max(0, int(round(cx)) - band_r)
        band_x1 = min(cell_w, int(round(cx)) + band_r + 1)
        row_w = alpha[:, band_x0:band_x1].sum(axis=1)
        band_ys = np.where(row_w >= (4 if is_cav else 3))[0]
        if not band_ys.size:
            band_ys = np.where(row_w > 0)[0]
        if not band_ys.size:
            continue
        cy = float(0.45 * band_ys[0] + 0.55 * band_ys[-1])
        ground_y = int(band_ys[-1])

        is_settled = i in collapsed_indices
        if not is_settled:
            prog = 0.22
            pool_prog = 0.0
        else:
            t_col = (i - first_col) / float(span)
            prog = 0.52 + 0.48 * t_col
            pool_prog = 0.45 + 0.55 * t_col

        # 1. Chest/abdomen/flank organic wound stain on interior body pixels (preserve 1px ink outline!)
        rgb = fd[:, :, :3].astype(np.float32)
        is_ink = (rgb[:, :, 0] <= 29) & (rgb[:, :, 1] <= 31) & (rgb[:, :, 2] <= 38)
        interior = alpha & (~is_ink)

        wrx = (13.0 if is_cav else 7.5) * (0.75 + 0.35 * prog)
        wry = (8.0 if is_cav else 5.5) * (0.75 + 0.35 * prog)
        dist_w = ((xx - cx) / max(1.0, wrx)) ** 2 + ((yy - cy) / max(1.0, wry)) ** 2
        stain_mask = interior & ((dist_w + (noise_grid - 0.5) * 0.85) <= 0.92 * prog)
        if stain_mask.any():
            luma = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
            wound_core = (dist_w + (noise_grid - 0.5) * 0.45) <= 0.34 * prog
            target = np.where(
                (luma[:, :, None] < 78.0) | wound_core[:, :, None],
                blood_dark,
                np.where(luma[:, :, None] < 135.0, blood_mid, blood_hi),
            )
            strength = np.where(wound_core, 0.86, np.where(luma > 185.0, 0.44, 0.78)) * (0.68 + 0.32 * prog)
            st_f = strength[stain_mask, None]
            rgb[stain_mask] = np.clip(rgb[stain_mask] * (1.0 - st_f) + target[stain_mask] * st_f, 0, 255)
            fd[:, :, :3] = rgb.astype(np.uint8)

        # 2. Restrained seeping crimson pool at torso ground contact on settled corpse frames
        if pool_prog > 0.05:
            prx = (20.0 if is_cav else 11.5) * (0.68 + 0.36 * pool_prog)
            pry = (3.8 if is_cav else 2.7) * (0.72 + 0.32 * pool_prog)
            pool_cy = min(cell_h - 3.0, float(ground_y) + 0.6)
            dist_p = ((xx - cx) / max(1.0, prx)) ** 2 + ((yy - pool_cy) / max(1.0, pry)) ** 2
            pool_field = dist_p + (noise_grid - 0.5) * 0.72
            in_bounds = (yy >= max(1, ground_y - 3)) & (yy <= min(cell_h - 2, ground_y + 4)) & (xx >= 1) & (xx <= cell_w - 2)
            pool_mask = (~alpha) & in_bounds & (pool_field <= 0.88)
            if pool_mask.any():
                core_m = pool_mask & (pool_field <= 0.38)
                mid_m = pool_mask & (~core_m) & (noise_grid <= 0.62)
                hi_m = pool_mask & (~core_m) & (~mid_m)
                fd[core_m, :3] = blood_dark.astype(np.uint8)
                fd[mid_m, :3] = blood_mid.astype(np.uint8)
                fd[hi_m, :3] = blood_hi.astype(np.uint8)
                fd[pool_mask, 3] = 255

                below_empty = np.zeros_like(alpha)
                below_empty[:-1, :] = ~(alpha[1:, :] | pool_mask[1:, :])
                rim_m = pool_mask & below_empty & (noise_grid < 0.75)
                fd[rim_m, :3] = blood_rim

                fn[pool_mask, 0] = 128
                fn[pool_mask, 1] = 128
                fn[pool_mask, 2] = 255
                fn[pool_mask, 3] = 255

        d_arr[:, x_off : x_off + cell_w] = fd
        n_arr[:, x_off : x_off + cell_w] = fn

    return Image.fromarray(d_arr, mode="RGBA"), Image.fromarray(n_arr, mode="RGBA")


def remap_french_cavalry_to_british(im: Image.Image) -> Image.Image:
    """Remap French royal-blue tunic/saddlecloth to authentic 1815 British scarlet-crimson while preserving horse coat, skin, breeches & steel."""
    out = im.copy()
    px = out.load()
    w, h = out.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 16:
                continue
            # Detect French imperial blue pixels (blue clearly dominant over red & green)
            if b > r + 14 and b > g + 6:
                lum = (0.299 * r + 0.587 * g + 0.114 * b)
                # Map to muted 19th-century British crimson-scarlet (HSV saturation <= 65%)
                nr = min(215, int(lum * 1.55 + 42))
                ng = min(110, int(lum * 0.48 + 10))
                nb = min(98, int(lum * 0.42 + 12))
                px[x, y] = (nr, ng, nb, a)
    return out


def multipage_shelf_pack(rects: list[tuple[str, int, int]], page_w: int = PAGE_SIZE, page_h: int = PAGE_SIZE) -> tuple[int, int, int, dict[str, tuple[int, int, int]]]:
    """Best-fit multi-page shelf packer keeping every page <= 2048x2048 for WebGL2 DataArrayTexture."""
    ordered = sorted(rects, key=lambda r: (-r[2], -r[1], r[0]))
    pages: list[dict] = []
    placed: dict[str, tuple[int, int, int]] = {}

    def open_page() -> dict:
        p = {"idx": len(pages), "shelves": [], "y_cursor": PAD}
        pages.append(p)
        return p

    open_page()
    for key, w, h in ordered:
        if w + PAD * 2 > page_w or h + PAD * 2 > page_h:
            raise RuntimeError(f"Frame {key} ({w}x{h}) exceeds {page_w}x{page_h} page size!")
        best_page = None
        best_shelf = None
        best_waste = 10**9
        for p in pages:
            for s in p["shelves"]:
                if s[1] >= h and s[2] + w + PAD <= page_w:
                    waste = s[1] - h
                    if waste < best_waste:
                        best_waste = waste
                        best_page = p
                        best_shelf = s
                        if waste <= 2:
                            break
            if best_shelf is not None and best_waste <= 2:
                break

        if best_shelf is not None and best_page is not None:
            placed[key] = (best_shelf[2], best_shelf[0], best_page["idx"])
            best_shelf[2] += w + PAD
            continue

        # Open a new shelf on the first page that fits vertically, else allocate a new page
        placed_on_shelf = False
        for p in pages:
            if p["y_cursor"] + h + PAD <= page_h:
                placed[key] = (PAD, p["y_cursor"], p["idx"])
                p["shelves"].append([p["y_cursor"], h, PAD + w + PAD])
                p["y_cursor"] += h + PAD
                placed_on_shelf = True
                break
        if not placed_on_shelf:
            p = open_page()
            placed[key] = (PAD, p["y_cursor"], p["idx"])
            p["shelves"].append([p["y_cursor"], h, PAD + w + PAD])
            p["y_cursor"] += h + PAD

    return len(pages), page_w, page_h, placed


def extract_clip_frames(
    clip_key: str,
    uid: str,
    dir_name: str,
    meta: dict,
    d_im: Image.Image,
    n_im: Image.Image,
    frame_items: dict[str, dict],
    rects: list[tuple[str, int, int]],
) -> dict:
    frames = int(meta["frames"])
    fps = int(meta.get("fps", 14))
    cell_w, cell_h = int(meta["cell"][0]), int(meta["cell"][1])
    ax, ay = float(meta["footAnchor"][0]), float(meta["footAnchor"][1])
    d_im, n_im = apply_oil_blood_stains(uid, dir_name, meta["action"], frames, cell_w, cell_h, d_im, n_im)
    f_keys = []
    for i in range(frames):
        box = (i * cell_w, 0, (i + 1) * cell_w, cell_h)
        fd = d_im.crop(box)
        fn = n_im.crop(box)
        bb = fd.getchannel("A").getbbox()
        if bb is None:
            bb = (0, 0, 2, 2)
        x0, y0, x1, y1 = bb
        fk = f"{clip_key}#{i}"
        w, h = x1 - x0, y1 - y0
        frame_items[fk] = {
            "diff": fd.crop(bb),
            "norm": fn.crop(bb),
            "ox": x0,
            "oy": y0,
            "w": w,
            "h": h,
        }
        rects.append((fk, w, h))
        f_keys.append(fk)

    return {
        "unitId": uid,
        "dir": dir_name,
        "action": meta["action"],
        "frames": frames,
        "fps": fps,
        "cell": [cell_w, cell_h],
        "anchor": [ax, ay],
        "frameKeys": f_keys,
    }


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    frame_items: dict[str, dict] = {}
    rects: list[tuple[str, int, int]] = []
    clips_meta: dict[str, dict] = {}

    INFANTRY_UNITS = [
        "fr_line", "fr_guard_grenadier", "fr_vanguard", "fr_bannerman",
        "uk_line", "uk_guard_grenadier", "uk_vanguard", "uk_bannerman",
    ]
    for uid in INFANTRY_UNITS:
        u_dir = SRC_DIR / uid
        if not u_dir.exists():
            continue
        dir_candidates = [d for d in INF_DIRS if (u_dir / d).is_dir()]
        if not dir_candidates:
            dir_candidates = [""]
        for dir_name in dir_candidates:
            base = u_dir / dir_name if dir_name else u_dir
            eff_dir = dir_name or "dir_e"
            for act_dir in sorted(p for p in base.iterdir() if p.is_dir() and not p.name.startswith("dir_")):
                meta_p = act_dir / "meta.json"
                d_path = act_dir / "strip.png"
                n_path = act_dir / "normal_strip.png"
                if not (meta_p.exists() and d_path.exists() and n_path.exists()):
                    continue
                m = json.loads(meta_p.read_text(encoding="utf-8"))
                clip_key = f"{uid}/{eff_dir}/{m['action']}"
                d_im = Image.open(d_path).convert("RGBA")
                n_im = Image.open(n_path).convert("RGBA")
                clips_meta[clip_key] = extract_clip_frames(
                    clip_key, uid, eff_dir, m, d_im, n_im, frame_items, rects
                )

    # Pack Muybridge cel-shaded fr_cuirassier + palette-remapped uk_cuirassier (9 unique views = 16-way!)
    if CAV_SRC_DIR.exists():
        cav_dirs = [d for d in CAV_DIRS if (CAV_SRC_DIR / d).is_dir()]
        if not cav_dirs:
            cav_dirs = [""]
        for dir_name in cav_dirs:
            base = CAV_SRC_DIR / dir_name if dir_name else CAV_SRC_DIR
            eff_dir = dir_name or "dir_e"
            for act_dir in sorted(p for p in base.iterdir() if p.is_dir() and not p.name.startswith("dir_")):
                meta_p = act_dir / "meta.json"
                d_path = act_dir / "strip.png"
                n_path = act_dir / "normal_strip.png"
                if not (meta_p.exists() and d_path.exists() and n_path.exists()):
                    continue
                m = json.loads(meta_p.read_text(encoding="utf-8"))
                d_fr = Image.open(d_path).convert("RGBA")
                d_uk = remap_french_cavalry_to_british(d_fr)
                n_im = Image.open(n_path).convert("RGBA")
                for uid, d_im in (("fr_cuirassier", d_fr), ("uk_cuirassier", d_uk)):
                    clip_key = f"{uid}/{eff_dir}/{m['action']}"
                    clips_meta[clip_key] = extract_clip_frames(
                        clip_key, uid, eff_dir, m, d_im, n_im, frame_items, rects
                    )

    num_pages, pw, ph, placed = multipage_shelf_pack(rects, PAGE_SIZE, PAGE_SIZE)

    # Remove stale v1 single-page or old v2 pages cleanly
    for old_f in list(OUT_DIR.glob("soldiers_diff*.png")) + list(OUT_DIR.glob("soldiers_norm*.png")):
        old_f.unlink(missing_ok=True)

    diff_pages_im = [Image.new("RGBA", (pw, ph), (0, 0, 0, 0)) for _ in range(num_pages)]
    norm_pages_im = [Image.new("RGBA", (pw, ph), (128, 128, 255, 0)) for _ in range(num_pages)]

    for fk, (px, py, page_idx) in placed.items():
        fr = frame_items[fk]
        diff_pages_im[page_idx].paste(fr["diff"], (px, py))
        norm_pages_im[page_idx].paste(fr["norm"], (px, py))

    out_clips = {}
    units_found = sorted({c["unitId"] for c in clips_meta.values()})
    for ck, c in clips_meta.items():
        f_rects = []
        for fk in c["frameKeys"]:
            px, py, page_idx = placed[fk]
            fr = frame_items[fk]
            f_rects.append([px, py, fr["w"], fr["h"], fr["ox"], fr["oy"], page_idx])
        out_clips[ck] = {
            "unitId": c["unitId"],
            "dir": c["dir"],
            "action": c["action"],
            "frames": c["frames"],
            "fps": c["fps"],
            "cell": c["cell"],
            "anchor": c["anchor"],
            "rects": f_rects,
        }

    diff_names = []
    norm_names = []
    diff_kb = 0.0
    norm_kb = 0.0
    for idx in range(num_pages):
        dn = f"soldiers_diff_p{idx}.png"
        nn = f"soldiers_norm_p{idx}.png"
        d_out = OUT_DIR / dn
        n_out = OUT_DIR / nn
        diff_pages_im[idx].save(d_out, optimize=True)
        norm_pages_im[idx].save(n_out, optimize=True)
        diff_names.append(dn)
        norm_names.append(nn)
        diff_kb += d_out.stat().st_size / 1024
        norm_kb += n_out.stat().st_size / 1024

    meta = {
        "version": 2,
        "width": pw,
        "height": ph,
        "pages": num_pages,
        "diffPages": diff_names,
        "normPages": norm_names,
        "dirs": INF_DIRS,
        "cavDirs": CAV_DIRS,
        "units": units_found,
        "clips": out_clips,
    }
    (OUT_DIR / "soldiers_atlas.json").write_text(json.dumps(meta, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(json.dumps({
        "pageSize": f"{pw}x{ph}",
        "pages": num_pages,
        "vramMB": round(num_pages * pw * ph * 4 * 2 / (1024 * 1024), 1),
        "units": units_found,
        "clips": len(out_clips),
        "frames": len(rects),
        "diffKB": round(diff_kb, 1),
        "normKB": round(norm_kb, 1),
    }, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
