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
from pathlib import Path
from PIL import Image

SRC_DIR = Path(r"d:\Gemini\napoleon_3d_pixel_factory\baked_sprites_hi3d")
CAV_SRC_DIR = Path(r"d:\Gemini\napoleon_3d_pixel_factory\baked_sprites\fr_cuirassier")
OUT_DIR = Path(r"d:\Gemini\pixel-medieval-war\public\art\hi3d_soldiers")
MAX_ATLAS = 4096
PAD = 1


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


def shelf_pack(rects: list[tuple[str, int, int]], max_side: int = MAX_ATLAS) -> tuple[int, int, dict[str, tuple[int, int]]]:
    """Compact best-fit multi-shelf packer keeping all 10 units inside <=4096x4096."""
    ordered = sorted(rects, key=lambda r: (-r[2], -r[1], r[0]))
    total_area = sum((w + PAD) * (h + PAD) for _, w, h in ordered)
    target_w = min(max_side, max(1024, 1 << math.ceil(math.log2(max(512, math.sqrt(total_area * 1.06))))))
    while target_w <= max_side:
        shelves: list[list[int]] = []
        y_cursor = PAD
        placed: dict[str, tuple[int, int]] = {}
        ok = True
        for key, w, h in ordered:
            if w + PAD * 2 > target_w:
                ok = False
                break
            best_s = None
            best_waste = 10**9
            for s in shelves:
                if s[1] >= h and s[2] + w + PAD <= target_w:
                    waste = s[1] - h
                    if waste < best_waste:
                        best_waste = waste
                        best_s = s
                        if waste <= 2:
                            break
            if best_s is not None:
                placed[key] = (best_s[2], best_s[0])
                best_s[2] += w + PAD
            else:
                if y_cursor + h + PAD > max_side:
                    ok = False
                    break
                placed[key] = (PAD, y_cursor)
                shelves.append([y_cursor, h, PAD + w + PAD])
                y_cursor += h + PAD
        if ok:
            final_h = min(max_side, ((y_cursor + 3) // 4) * 4)
            return target_w, final_h, placed
        target_w *= 2
    raise RuntimeError("Hi3D soldier frames exceed 4096x4096 single-page atlas!")


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((SRC_DIR / "factory_manifest.json").read_text(encoding="utf-8"))

    frame_items: dict[str, dict] = {}
    rects: list[tuple[str, int, int]] = []
    clips_meta: dict[str, dict] = {}

    INFANTRY_UNITS = {
        "fr_line", "fr_guard_grenadier", "fr_vanguard", "fr_bannerman",
        "uk_line", "uk_guard_grenadier", "uk_vanguard", "uk_bannerman",
    }
    for entry in manifest:
        uid = entry["unitId"]
        # Pack only the 8 infantry units from hi3d (artillery uses its own atlas; cavalry uses crisp Muybridge cel-shaded sprites below)
        if uid not in INFANTRY_UNITS:
            continue
        action = entry["action"]
        frames = int(entry["frames"])
        fps = int(entry.get("fps", 14))
        cell_w, cell_h = int(entry["cell"][0]), int(entry["cell"][1])
        ax, ay = float(entry["footAnchor"][0]), float(entry["footAnchor"][1])

        act_dir = SRC_DIR / uid / action
        d_path = act_dir / "strip.png"
        n_path = act_dir / "normal_strip.png"
        if not d_path.exists() or not n_path.exists():
            continue

        d_im = Image.open(d_path).convert("RGBA")
        n_im = Image.open(n_path).convert("RGBA")
        clip_key = f"{uid}/{action}"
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

        clips_meta[clip_key] = {
            "unitId": uid,
            "action": action,
            "frames": frames,
            "fps": fps,
            "cell": [cell_w, cell_h],
            "anchor": [ax, ay],
            "frameKeys": f_keys,
        }

    # Pack Muybridge cel-shaded fr_cuirassier + palette-remapped uk_cuirassier (British Royal Dragoon Guard)
    if CAV_SRC_DIR.exists():
        for act_dir in sorted(p for p in CAV_SRC_DIR.iterdir() if p.is_dir()):
            meta_p = act_dir / "meta.json"
            d_path = act_dir / "strip.png"
            n_path = act_dir / "normal_strip.png"
            if not (meta_p.exists() and d_path.exists() and n_path.exists()):
                continue
            m = json.loads(meta_p.read_text(encoding="utf-8"))
            action = m["action"]
            frames = int(m["frames"])
            fps = int(m.get("fps", 16))
            cell_w, cell_h = int(m["cell"][0]), int(m["cell"][1])
            ax, ay = float(m["footAnchor"][0]), float(m["footAnchor"][1])
            d_fr = Image.open(d_path).convert("RGBA")
            d_uk = remap_french_cavalry_to_british(d_fr)
            n_im = Image.open(n_path).convert("RGBA")

            for uid, d_im in (("fr_cuirassier", d_fr), ("uk_cuirassier", d_uk)):
                clip_key = f"{uid}/{action}"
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

                clips_meta[clip_key] = {
                    "unitId": uid,
                    "action": action,
                    "frames": frames,
                    "fps": fps,
                    "cell": [cell_w, cell_h],
                    "anchor": [ax, ay],
                    "frameKeys": f_keys,
                }

    aw, ah, placed = shelf_pack(rects)
    atlas_d = Image.new("RGBA", (aw, ah), (0, 0, 0, 0))
    atlas_n = Image.new("RGBA", (aw, ah), (128, 128, 255, 0))

    for fk, (px, py) in placed.items():
        fr = frame_items[fk]
        atlas_d.paste(fr["diff"], (px, py))
        atlas_n.paste(fr["norm"], (px, py))

    out_clips = {}
    units_found = sorted({c["unitId"] for c in clips_meta.values()})
    for ck, c in clips_meta.items():
        f_rects = []
        for fk in c["frameKeys"]:
            px, py = placed[fk]
            fr = frame_items[fk]
            f_rects.append([px, py, fr["w"], fr["h"], fr["ox"], fr["oy"]])
        out_clips[ck] = {
            "unitId": c["unitId"],
            "action": c["action"],
            "frames": c["frames"],
            "fps": c["fps"],
            "cell": c["cell"],
            "anchor": c["anchor"],
            "rects": f_rects,
        }

    # Save WebP lossless/high-quality? Keep crisp lossless PNG (optimized) so pixel palette & normal vectors stay bit-exact!
    d_out = OUT_DIR / "soldiers_diff.png"
    n_out = OUT_DIR / "soldiers_norm.png"
    atlas_d.save(d_out, optimize=True)
    atlas_n.save(n_out, optimize=True)

    meta = {
        "version": 1,
        "width": aw,
        "height": ah,
        "units": units_found,
        "clips": out_clips,
    }
    (OUT_DIR / "soldiers_atlas.json").write_text(json.dumps(meta, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(json.dumps({
        "atlas": f"{aw}x{ah}",
        "units": units_found,
        "clips": len(out_clips),
        "frames": len(rects),
        "diffKB": round(d_out.stat().st_size / 1024, 1),
        "normKB": round(n_out.stat().st_size / 1024, 1),
    }, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
