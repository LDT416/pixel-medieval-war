import json
import math
import sys
from pathlib import Path
import numpy as np
import cv2
from PIL import Image


def sample_bonne_relief(w: int, h: int, inv_grid: dict,
                        relief_arr: np.ndarray, meta: dict) -> np.ndarray:
    """Sample shaded relief using exact d3-geo-projection inverse grid (zero projection drift)."""
    gw, gh = inv_grid["gw"], inv_grid["gh"]
    lon_grid = np.array(inv_grid["lons"], dtype=np.float32).reshape((gh, gw))
    lat_grid = np.array(inv_grid["lats"], dtype=np.float32).reshape((gh, gw))

    # Upscale inverse coordinate grid cleanly to half-res, remap, then upscale to full-res
    sw, sh = w // 2, h // 2
    lon_deg = cv2.resize(lon_grid, (sw, sh), interpolation=cv2.INTER_LINEAR)
    lat_deg = cv2.resize(lat_grid, (sw, sh), interpolation=cv2.INTER_LINEAR)

    lon_min, lon_max = meta["lonMin"], meta["lonMax"]
    lat_min, lat_max = meta["latMin"], meta["latMax"]
    rw, rh = relief_arr.shape[1], relief_arr.shape[0]

    u = ((lon_deg - lon_min) / (lon_max - lon_min) * (rw - 1)).astype(np.float32)
    v = ((lat_max - lat_deg) / (lat_max - lat_min) * (rh - 1)).astype(np.float32)

    sampled = cv2.remap(relief_arr, u, v, interpolation=cv2.INTER_LINEAR,
                        borderMode=cv2.BORDER_CONSTANT, borderValue=212)
    return cv2.resize(sampled, (w, h), interpolation=cv2.INTER_LINEAR)


def rasterize_land_mask(w: int, h: int, polys: list[dict]) -> np.ndarray:
    mask = np.zeros((h, w), dtype=np.uint8)
    for poly in polys:
        rings = poly["rings"]
        if not rings:
            continue
        outer = np.round(np.array(rings[0], dtype=np.float32)).astype(np.int32)
        cv2.fillPoly(mask, [outer], 255)
        for hole in rings[1:]:
            hr = np.round(np.array(hole, dtype=np.float32)).astype(np.int32)
            cv2.fillPoly(mask, [hr], 0)
    return mask


def render_sea_layer(w: int, h: int, land_mask: np.ndarray) -> np.ndarray:
    """L1_sea: sea tint #C5CCBE + 8 expanding copperplate coastal water-lining rings."""
    sea = np.zeros((h, w, 3), dtype=np.float32)
    # Sea tint #C5CCBE -> (197, 204, 190)
    sea[:, :, 0] = 197.0
    sea[:, :, 1] = 204.0
    sea[:, :, 2] = 190.0

    # Subtle bathymetric gradient slightly darker away from coast (very restrained)
    sea_only = (land_mask == 0).astype(np.uint8)
    dist = cv2.distanceTransform(sea_only, cv2.DIST_L2, 5)

    # Gentle coastal brightening near shore
    near_glow = np.exp(-dist / 55.0) * 9.0
    sea[:, :, 0] += near_glow * 0.9
    sea[:, :, 1] += near_glow * 0.85
    sea[:, :, 2] += near_glow * 0.7

    # 8 expanding copperplate coastal contour lines (classic 19th-century engraving)
    # Distances with increasing spacing: 4, 9, 15, 23, 33, 46, 62, 82 px
    ring_dists = [4.0, 9.0, 15.5, 23.5, 33.5, 46.0, 61.5, 80.5]
    ring_alphas = [0.34, 0.28, 0.23, 0.18, 0.14, 0.11, 0.08, 0.055]
    # Ink color #55483A
    ink = np.array([85.0, 72.0, 58.0], dtype=np.float32)
    for d0, a0 in zip(ring_dists, ring_alphas):
        # Smooth 1.2px wide line via Gaussian around d0
        band = np.exp(-0.5 * ((dist - d0) / 0.72) ** 2) * a0
        band[land_mask > 0] = 0.0
        sea = sea * (1.0 - band[:, :, None]) + ink[None, None, :] * band[:, :, None]

    # Very subtle horizontal copperplate engraving shimmer in open sea
    y_idx = np.arange(h)
    line_mod = ((y_idx % 5) == 0).astype(np.float32) * 0.025
    deep_mask = np.clip((dist - 70.0) / 40.0, 0.0, 1.0)
    sea -= (line_mod[:, None] * deep_mask * 255.0)[:, :, None] * 0.4

    return np.clip(sea, 20, 240).astype(np.uint8)


def render_land_relief_layer(w: int, h: int, land_mask: np.ndarray, coastline: list[dict],
                             relief_gray: np.ndarray, hatch_tile: np.ndarray,
                             coast_thickness: float = 1.6) -> np.ndarray:
    """L2_land_relief: ivory paper land #EFE4CC + sepia shaded relief masked by AI hachure <= 35% + crisp coastline."""
    rgba = np.zeros((h, w, 4), dtype=np.float32)
    # Base paper ivory #EFE4CC -> (239, 228, 204)
    rgba[:, :, 0] = 239.0
    rgba[:, :, 1] = 228.0
    rgba[:, :, 2] = 204.0

    # Tile the AI copperplate hachure texture seamlessly across 4096x2560
    th, tw = hatch_tile.shape[:2]
    tiled_h = np.tile(hatch_tile, (math.ceil(h / th), math.ceil(w / tw)))[:h, :w].astype(np.float32) / 255.0
    # Convert hatch to stroke darkness 0..1 (1 = dark sepia hachure line)
    hatch_ink = np.clip((0.88 - tiled_h) / 0.55, 0.0, 1.0)

    # Shaded relief: neutral lowland is ~208 in GRAY_50M_SR_OB; slopes/mountains are darker (<200)
    relief_f = relief_gray.astype(np.float32) / 255.0
    # Extract shadow intensity 0..1
    shadow = np.clip((0.84 - relief_f) / 0.52, 0.0, 1.0)
    # Softly amplify ridge contrast while staying <= 35% opacity
    relief_strength = np.clip(shadow * (0.45 + 0.55 * hatch_ink) * 0.35, 0.0, 0.35)

    # Blend towards warm sepia brown #5A4330
    sepia_brown = np.array([90.0, 67.0, 48.0], dtype=np.float32)
    rgba[:, :, :3] = rgba[:, :, :3] * (1.0 - relief_strength[:, :, None]) + sepia_brown[None, None, :] * relief_strength[:, :, None]

    # Subtle coastal inner edge darkening for crisp paper plate feel
    dist_in = cv2.distanceTransform((land_mask > 0).astype(np.uint8), cv2.DIST_L2, 5)
    inner_edge = np.exp(-dist_in / 6.0) * 0.10
    rgba[:, :, :3] = rgba[:, :, :3] * (1.0 - inner_edge[:, :, None]) + np.array([107.0, 86.0, 64.0]) * inner_edge[:, :, None]

    # Antialiased land alpha
    alpha = cv2.GaussianBlur(land_mask.astype(np.float32), (3, 3), 0.55)
    rgba[:, :, 3] = alpha

    # Draw crisp dark sepia coastline (#3B2A1E) directly onto L2
    out = np.clip(rgba, 0, 255).astype(np.uint8)
    for item in coastline:
        pts = np.round(np.array(item["pts"], dtype=np.float32)).astype(np.int32)
        if len(pts) >= 2:
            cv2.polylines(out, [pts], False, (59, 42, 30, 235), max(1, int(round(coast_thickness))), lineType=cv2.LINE_AA)
    return out


def render_water_layer(w: int, h: int, rivers: list[dict], lakes: list[dict], scale_mult: float = 1.0) -> np.ndarray:
    """L3_water: sepia-slate rivers weighted by importance + horizontally hatched antique lakes."""
    rgba = np.zeros((h, w, 4), dtype=np.uint8)

    # 1. Lakes: muted sea-grey tint + horizontal copperplate hatching + sepia outline
    lake_mask = np.zeros((h, w), dtype=np.uint8)
    for poly in lakes:
        rings = poly["rings"]
        if not rings:
            continue
        outer = np.round(np.array(rings[0], dtype=np.float32)).astype(np.int32)
        cv2.fillPoly(lake_mask, [outer], 255)
        for hole in rings[1:]:
            hr = np.round(np.array(hole, dtype=np.float32)).astype(np.int32)
            cv2.fillPoly(lake_mask, [hr], 0)

    if np.any(lake_mask):
        ys = np.arange(h)[:, None]
        hatch = ((ys % 4) == 0)
        inside = lake_mask > 0
        # Lake fill #BFC8BA with 210 alpha
        rgba[inside] = (191, 200, 186, 215)
        # Horizontal engraving lines inside lakes
        rgba[inside & hatch] = (92, 76, 62, 195)
        # Crisp lake shore outline
        for poly in lakes:
            for ring in poly["rings"]:
                pts = np.round(np.array(ring, dtype=np.float32)).astype(np.int32)
                if len(pts) >= 3:
                    cv2.polylines(rgba, [pts], True, (59, 42, 30, 225), max(1, int(round(1.2 * scale_mult))), lineType=cv2.LINE_AA)

    # 2. Rivers: ranked ink thickness (major rivers bolder, tributaries delicate)
    for item in rivers:
        pts = np.round(np.array(item["pts"], dtype=np.float32)).astype(np.int32)
        if len(pts) < 2:
            continue
        rank = item.get("rank", 6)
        weight = item.get("weight", 0.3)
        if rank <= 3 or weight >= 0.7:
            thick = max(2, int(round(2.4 * scale_mult)))
            col = (58, 72, 82, 210)
        elif rank <= 5 or weight >= 0.4:
            thick = max(1, int(round(1.6 * scale_mult)))
            col = (70, 78, 82, 185)
        else:
            thick = max(1, int(round(1.0 * scale_mult)))
            col = (88, 82, 74, 145)
        cv2.polylines(rgba, [pts], False, col, thick, lineType=cv2.LINE_AA)

    return rgba


def render_graticule_layer(w: int, h: int, pad: int, graticule: list[list], ticks: dict) -> np.ndarray:
    """L4_graticule: curved 5-deg Bonne graticule lines + 19th-century neatline graduated border."""
    rgba = np.zeros((h, w, 4), dtype=np.uint8)

    # Draw 5-deg graticule lines clipped inside inner neatline
    inner = np.zeros((h, w, 4), dtype=np.uint8)
    for line in graticule:
        pts = np.round(np.array(line, dtype=np.float32)).astype(np.int32)
        if len(pts) >= 2:
            cv2.polylines(inner, [pts], False, (107, 86, 64, 92), 1, lineType=cv2.LINE_AA)
    rgba[pad:h - pad, pad:w - pad] = inner[pad:h - pad, pad:w - pad]

    # Classic 19th-century alternating black/ivory neatline degree frame
    outer_pad = 12
    band_w = pad - outer_pad
    # Fill neatline band background with warm paper #E8DBBE
    cv2.rectangle(rgba, (outer_pad, outer_pad), (w - outer_pad, pad), (232, 219, 190, 235), -1)
    cv2.rectangle(rgba, (outer_pad, h - pad), (w - outer_pad, h - outer_pad), (232, 219, 190, 235), -1)
    cv2.rectangle(rgba, (outer_pad, pad), (pad, h - pad), (232, 219, 190, 235), -1)
    cv2.rectangle(rgba, (w - pad, pad), (w - outer_pad, h - pad), (232, 219, 190, 235), -1)

    # Alternating sepia bar segments between 5-deg ticks
    sepia = (59, 42, 30, 220)
    bar_inner = outer_pad + 10
    bar_outer = pad - 8

    def draw_h_segments(y0, y1, ts):
        xs = sorted(set([pad] + [t for t in ts if pad < t < w - pad] + [w - pad]))
        tick_y0 = outer_pad if y0 < h // 2 else h - pad
        tick_y1 = pad if y0 < h // 2 else h - outer_pad
        for i in range(len(xs) - 1):
            if i % 2 == 0:
                cv2.rectangle(rgba, (xs[i], y0), (xs[i + 1], y1), sepia, -1)
            cv2.line(rgba, (xs[i], tick_y0), (xs[i], tick_y1), sepia, 2)

    def draw_v_segments(x0, x1, ts):
        ys = sorted(set([pad] + [t for t in ts if pad < t < h - pad] + [h - pad]))
        for i in range(len(ys) - 1):
            if i % 2 == 0:
                cv2.rectangle(rgba, (x0, ys[i]), (x1, ys[i + 1]), sepia, -1)
            cv2.line(rgba, (outer_pad if x0 < w // 2 else w - pad, ys[i]), (pad if x0 < w // 2 else w - outer_pad, ys[i]), sepia, 2)

    draw_h_segments(bar_inner, bar_outer, ticks["topTicks"])
    draw_h_segments(h - bar_outer, h - bar_inner, ticks["bottomTicks"])
    draw_v_segments(bar_inner, bar_outer, ticks["leftTicks"])
    draw_v_segments(w - bar_outer, w - bar_inner, ticks["rightTicks"])

    # Double outer & inner engraved rules
    cv2.rectangle(rgba, (outer_pad, outer_pad), (w - outer_pad, h - outer_pad), (59, 42, 30, 245), 3)
    cv2.rectangle(rgba, (outer_pad + 5, outer_pad + 5), (w - outer_pad - 5, h - outer_pad - 5), (107, 86, 64, 210), 1)
    cv2.rectangle(rgba, (pad, pad), (w - pad, h - pad), (59, 42, 30, 245), 2)
    return rgba


def alpha_composite(bg_rgb: np.ndarray, fg_rgba: np.ndarray) -> np.ndarray:
    a = fg_rgba[:, :, 3:4].astype(np.float32) / 255.0
    out = bg_rgb.astype(np.float32) * (1.0 - a) + fg_rgba[:, :, :3].astype(np.float32) * a
    return np.clip(out, 0, 255).astype(np.uint8)


def main():
    payload = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    W, H = payload["width"], payload["height"]
    pad = payload["framePad"]
    out_dir = Path(payload["outDir"])
    shots_dir = Path(payload["shotsDir"])

    relief_src = np.array(Image.open(payload["reliefPath"]).convert("L"))
    hatch_src = np.array(Image.open(payload["hatchPath"]).convert("L"))

    # --- Main Europe 4096x2560 layers ---
    m = payload["main"]
    land_mask = rasterize_land_mask(W, H, m["land"])
    l1_sea = render_sea_layer(W, H, land_mask)
    relief_eu = sample_bonne_relief(W, H, m["invGrid"], relief_src, payload["reliefMeta"])
    l2_land = render_land_relief_layer(W, H, land_mask, m["coastline"], relief_eu, hatch_src, coast_thickness=1.8)
    l3_water = render_water_layer(W, H, m["rivers"], m["lakes"], scale_mult=1.0)
    l4_grat = render_graticule_layer(W, H, pad, m["graticule"], m["ticks"])

    # Deterministic WebP saves tuned so L1..L4 stay well under 2.5 MB while super crisp
    Image.fromarray(l1_sea, mode="RGB").save(out_dir / "L1_sea.webp", format="WEBP", quality=76, method=6)
    Image.fromarray(l2_land, mode="RGBA").save(out_dir / "L2_land_relief.webp", format="WEBP", quality=74, method=6)
    Image.fromarray(l3_water, mode="RGBA").save(out_dir / "L3_water.webp", format="WEBP", quality=78, method=6)
    Image.fromarray(l4_grat, mode="RGBA").save(out_dir / "L4_graticule.webp", format="WEBP", quality=78, method=6)

    # --- Coastline alignment verification image (9.3): 1px bright red Natural Earth coastline over L1+L2 ---
    verify_img = alpha_composite(l1_sea, l2_land)
    for item in m["coastline"]:
        pts = np.round(np.array(item["pts"], dtype=np.float32)).astype(np.int32)
        if len(pts) >= 2:
            cv2.polylines(verify_img, [pts], False, (235, 28, 28), 1, lineType=cv2.LINE_8)
    overview = cv2.resize(verify_img, (1920, 1200), interpolation=cv2.INTER_AREA)
    Image.fromarray(overview, mode="RGB").save(shots_dir / "geo-coastline-check.png", format="PNG", optimize=True)
    # Native 1:1 crop around English Channel & Low Countries (center-left of Europe)
    crop_1to1 = verify_img[750:1550, 950:2150]
    Image.fromarray(crop_1to1, mode="RGB").save(shots_dir / "geo-coastline-check-1to1.png", format="PNG", optimize=True)

    # --- Chapter 1 Belgium High-Res Detail Map (4096x2560) ---
    c = payload["ch1"]
    ch1_land_mask = rasterize_land_mask(W, H, c["land"])
    ch1_sea = render_sea_layer(W, H, ch1_land_mask)
    relief_ch1 = sample_bonne_relief(W, H, c["invGrid"], relief_src, payload["reliefMeta"])
    ch1_land = render_land_relief_layer(W, H, ch1_land_mask, c["coastline"], relief_ch1, hatch_src, coast_thickness=2.4)
    ch1_water = render_water_layer(W, H, c["rivers"], c["lakes"], scale_mult=1.8)
    comp = alpha_composite(ch1_sea, ch1_land)
    comp = alpha_composite(comp, ch1_water)
    # Subtle 0.5-deg survey grid lines on high-res tactical detail sheet
    for line in c["graticule"]:
        pts = np.round(np.array(line, dtype=np.float32)).astype(np.int32)
        if len(pts) >= 2:
            cv2.polylines(comp, [pts], False, (120, 102, 80), 1, lineType=cv2.LINE_AA)
    Image.fromarray(comp, mode="RGB").save(out_dir / "ch1_detail.webp", format="WEBP", quality=78, method=6)


if __name__ == "__main__":
    main()
