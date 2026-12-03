#!/usr/bin/env python3
r"""
Pack Dead-Cells 2.5D artillery (baked_artillery_25d) and buildings/fortifications
(baked_buildings_25d) into compact runtime GPU texture atlases inside:
  d:\Gemini\pixel-medieval-war\public\art\deadcells_25d\

Outputs:
  - artillery_diff.png, artillery_norm.png, artillery_atlas.json
  - buildings_diff.png, buildings_norm.png, buildings_emis.png, buildings_atlas.json
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from PIL import Image

FACTORY_ROOT = Path(r"d:\Gemini\napoleon_3d_pixel_factory")
ARTILLERY_SRC = FACTORY_ROOT / "baked_artillery_25d"
BUILDINGS_SRC = FACTORY_ROOT / "baked_buildings_25d"
OUT_DIR = Path(r"d:\Gemini\pixel-medieval-war\public\art\deadcells_25d")

MAX_ATLAS = 4096
PAD = 2


def shelf_pack(rects: list[tuple[str, int, int]], max_side: int = MAX_ATLAS) -> tuple[int, int, dict[str, tuple[int, int]]]:
    """Simple deterministic shelf packer sorted by height desc -> tight power-of-two/multiple-of-4 atlas."""
    ordered = sorted(rects, key=lambda r: (-r[2], -r[1], r[0]))
    # Estimate width
    total_area = sum((w + PAD) * (h + PAD) for _, w, h in ordered)
    target_w = min(max_side, max(1024, 1 << math.ceil(math.log2(max(512, math.sqrt(total_area * 1.18))))))
    while target_w <= max_side:
        x = PAD
        y = PAD
        row_h = 0
        placed: dict[str, tuple[int, int]] = {}
        ok = True
        for key, w, h in ordered:
            if w + PAD * 2 > target_w:
                ok = False
                break
            if x + w + PAD > target_w:
                x = PAD
                y += row_h + PAD
                row_h = 0
            if y + h + PAD > max_side:
                ok = False
                break
            placed[key] = (x, y)
            x += w + PAD
            row_h = max(row_h, h)
        if ok:
            final_h = min(max_side, ((y + row_h + PAD + 3) // 4) * 4)
            return target_w, final_h, placed
        target_w *= 2
    raise RuntimeError("Sprites exceed 4096x4096 single-page atlas budget!")


def crop_strip_frames(diff_im: Image.Image, norm_im: Image.Image, emis_im: Image.Image | None, frames: int, cell_w: int, cell_h: int):
    """Extract per-frame tight-cropped RGBA/Normal/Emissive patches while preserving exact footAnchor math."""
    out = []
    for i in range(frames):
        box = (i * cell_w, 0, (i + 1) * cell_w, cell_h)
        fd = diff_im.crop(box)
        fn = norm_im.crop(box)
        fe = emis_im.crop(box) if emis_im is not None else None
        bb = fd.getchannel("A").getbbox()
        if bb is None:
            bb = (0, 0, 2, 2)
        x0, y0, x1, y1 = bb
        out.append({
            "diff": fd.crop(bb),
            "norm": fn.crop(bb),
            "emis": fe.crop(bb) if fe is not None else None,
            "ox": x0,
            "oy": y0,
            "w": x1 - x0,
            "h": y1 - y0,
        })
    return out


def pack_artillery() -> dict:
    src_manifest = json.loads((ARTILLERY_SRC / "artillery_manifest.json").read_text(encoding="utf-8"))
    frame_items: dict[str, dict] = {}
    rects: list[tuple[str, int, int]] = []
    clips: dict[str, dict] = {}

    for entry in src_manifest["entries"]:
        rel = entry["path"]
        unit_id = entry["unitId"]
        direction = entry["direction"]
        action = entry["action"]
        frames = int(entry["frames"])
        cell_w, cell_h = int(entry["cell"][0]), int(entry["cell"][1])
        ax, ay = float(entry["footAnchor"][0]), float(entry["footAnchor"][1])

        d_im = Image.open(ARTILLERY_SRC / rel / "strip.png").convert("RGBA")
        n_im = Image.open(ARTILLERY_SRC / rel / "normal_strip.png").convert("RGBA")
        cropped = crop_strip_frames(d_im, n_im, None, frames, cell_w, cell_h)

        clip_key = f"{unit_id}/{direction}/{action}"
        frame_keys = []
        for idx, fr in enumerate(cropped):
            fk = f"{clip_key}#{idx}"
            frame_items[fk] = fr
            rects.append((fk, fr["w"], fr["h"]))
            frame_keys.append(fk)

        clips[clip_key] = {
            "unitId": unit_id,
            "direction": direction,
            "action": action,
            "frames": frames,
            "fps": int(entry.get("fps", 12)),
            "cell": [cell_w, cell_h],
            "anchor": [ax, ay],
            "muzzle": entry.get("muzzle"),
            "frameKeys": frame_keys,
        }

    aw, ah, placed = shelf_pack(rects)
    atlas_d = Image.new("RGBA", (aw, ah), (0, 0, 0, 0))
    atlas_n = Image.new("RGBA", (aw, ah), (128, 128, 255, 0))

    for fk, (px, py) in placed.items():
        fr = frame_items[fk]
        atlas_d.paste(fr["diff"], (px, py))
        atlas_n.paste(fr["norm"], (px, py))

    # Build final compact clips with frame rects: [px, py, w, h, ox, oy]
    out_clips = {}
    for ck, c in clips.items():
        f_rects = []
        for fk in c["frameKeys"]:
            px, py = placed[fk]
            fr = frame_items[fk]
            f_rects.append([px, py, fr["w"], fr["h"], fr["ox"], fr["oy"]])
        out_clips[ck] = {
            "unitId": c["unitId"],
            "direction": c["direction"],
            "action": c["action"],
            "frames": c["frames"],
            "fps": c["fps"],
            "cell": c["cell"],
            "anchor": c["anchor"],
            "muzzle": c["muzzle"],
            "rects": f_rects,
        }

    atlas_d.save(OUT_DIR / "artillery_diff.png", optimize=True)
    atlas_n.save(OUT_DIR / "artillery_norm.png", optimize=True)

    meta = {
        "version": 1,
        "width": aw,
        "height": ah,
        "metersPerPixel": src_manifest.get("metersPerPixel", 0.0235),
        "cameraPitchDeg": src_manifest.get("cameraPitchDeg", 28),
        "batteryLayouts": src_manifest.get("batteryLayouts", {}),
        "clips": out_clips,
    }
    (OUT_DIR / "artillery_atlas.json").write_text(json.dumps(meta, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return {
        "atlas": f"{aw}x{ah}",
        "clips": len(out_clips),
        "frames": len(rects),
        "diffKB": round((OUT_DIR / "artillery_diff.png").stat().st_size / 1024, 1),
        "normKB": round((OUT_DIR / "artillery_norm.png").stat().st_size / 1024, 1),
    }


def pack_buildings() -> dict:
    src_manifest = json.loads((BUILDINGS_SRC / "buildings_manifest.json").read_text(encoding="utf-8"))
    frame_items: dict[str, dict] = {}
    rects: list[tuple[str, int, int]] = []
    clips: dict[str, dict] = {}

    assets_list = src_manifest["assets"]
    if isinstance(assets_list, dict):
        assets_list = list(assets_list.values())

    for asset in assets_list:
        aid = asset["id"]
        for entry in asset["entries"]:
            state = entry["state"]
            season = entry["season"]
            yaw = int(entry["yaw"])
            frames = int(entry["frames"])
            cell_w, cell_h = int(entry["cell"][0]), int(entry["cell"][1])
            ax, ay = float(entry["footAnchor"][0]), float(entry["footAnchor"][1])
            files = entry["files"]

            d_im = Image.open(BUILDINGS_SRC / files["diffuse"]).convert("RGBA")
            n_im = Image.open(BUILDINGS_SRC / files["normal"]).convert("RGBA")
            e_path = BUILDINGS_SRC / files["emissive"] if files.get("emissive") else None
            e_im = Image.open(e_path).convert("RGBA") if (e_path and e_path.exists()) else None

            cropped = crop_strip_frames(d_im, n_im, e_im, frames, cell_w, cell_h)
            clip_key = f"{aid}/{yaw}/{season}/{state}"
            frame_keys = []
            for idx, fr in enumerate(cropped):
                fk = f"{clip_key}#{idx}"
                frame_items[fk] = fr
                rects.append((fk, fr["w"], fr["h"]))
                frame_keys.append(fk)

            clips[clip_key] = {
                "id": aid,
                "name": asset.get("name", aid),
                "category": asset.get("category", "town"),
                "yaw": yaw,
                "season": season,
                "state": state,
                "frames": frames,
                "fps": int(entry.get("fps", 8)),
                "cell": [cell_w, cell_h],
                "anchor": [ax, ay],
                "pixelsPerUnit": float(entry.get("pixelsPerUnit", 18.0)),
                "hasEmissive": bool(e_im is not None),
                "frameKeys": frame_keys,
            }

    aw, ah, placed = shelf_pack(rects)
    atlas_d = Image.new("RGBA", (aw, ah), (0, 0, 0, 0))
    atlas_n = Image.new("RGBA", (aw, ah), (128, 128, 255, 0))
    atlas_e = Image.new("RGBA", (aw, ah), (0, 0, 0, 0))

    for fk, (px, py) in placed.items():
        fr = frame_items[fk]
        atlas_d.paste(fr["diff"], (px, py))
        atlas_n.paste(fr["norm"], (px, py))
        if fr["emis"] is not None:
            atlas_e.paste(fr["emis"], (px, py))

    out_clips = {}
    for ck, c in clips.items():
        f_rects = []
        for fk in c["frameKeys"]:
            px, py = placed[fk]
            fr = frame_items[fk]
            f_rects.append([px, py, fr["w"], fr["h"], fr["ox"], fr["oy"]])
        out_clips[ck] = {
            "id": c["id"],
            "yaw": c["yaw"],
            "season": c["season"],
            "state": c["state"],
            "frames": c["frames"],
            "fps": c["fps"],
            "cell": c["cell"],
            "anchor": c["anchor"],
            "pixelsPerUnit": c["pixelsPerUnit"],
            "hasEmissive": c["hasEmissive"],
            "rects": f_rects,
        }

    atlas_d.save(OUT_DIR / "buildings_diff.png", optimize=True)
    atlas_n.save(OUT_DIR / "buildings_norm.png", optimize=True)
    atlas_e.save(OUT_DIR / "buildings_emis.png", optimize=True)

    meta = {
        "version": 1,
        "width": aw,
        "height": ah,
        "cameraPitchDeg": src_manifest.get("cameraPitch", 28),
        "emissiveColor": src_manifest.get("emissiveColor", "#F2B85C"),
        "clips": out_clips,
    }
    (OUT_DIR / "buildings_atlas.json").write_text(json.dumps(meta, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return {
        "atlas": f"{aw}x{ah}",
        "clips": len(out_clips),
        "frames": len(rects),
        "diffKB": round((OUT_DIR / "buildings_diff.png").stat().st_size / 1024, 1),
        "normKB": round((OUT_DIR / "buildings_norm.png").stat().st_size / 1024, 1),
        "emisKB": round((OUT_DIR / "buildings_emis.png").stat().st_size / 1024, 1),
    }


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    art = pack_artillery()
    bld = pack_buildings()
    print(json.dumps({"artillery": art, "buildings": bld}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
