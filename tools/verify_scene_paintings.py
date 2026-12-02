"""Verify the shipped WebPs and manifest. Optionally also verify the source PNGs and fits."""

import argparse
import json
import math
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageOps


ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "tools/_raw_scenes"
PUBLIC = ROOT / "public/art/scenes"
MANIFEST = PUBLIC / "manifest.json"
REPORT = ROOT / "tools/scene_qa_all.json"
FITTED = RAW / "1600x900"
IDS = (
    "scene_01_elba_return", "scene_02_charleroi_crossing",
    "scene_03_ligny_storm", "scene_04_quatre_bras",
    "scene_05_hougoumont_fire", "scene_06_la_haye_sainte",
    "scene_07_old_guard_charge", "scene_08_saint_denis_reliquary",
)
SIZE = (1600, 900)


def percentile95(histogram, total):
    """Linear percentile using counts, with no 8-bit HSV rounding."""
    position = (total - 1) * 0.95
    low, high = math.floor(position), math.ceil(position)
    cumulative = 0
    lower = None
    for value, count in sorted(histogram):
        cumulative += count
        if cumulative > low and lower is None:
            lower = value
        if cumulative > high:
            return lower + (value - lower) * (position - low)


def inspect(path, expected_format, exact_size):
    with Image.open(path) as source:
        if source.format != expected_format:
            raise ValueError(f"Expected {expected_format}, found {source.format}")
        rgb = source.convert("RGB")
    width, height = rgb.size
    total = width * height
    # Every (max channel, min channel) pair has exactly one HSV saturation.
    pairs = [[0] * (peak + 1) for peak in range(256)]
    for r, g, b in rgb.getdata():
        pairs[max(r, g, b)][min(r, g, b)] += 1
    histogram = []
    for peak, counts in enumerate(pairs):
        for floor, count in enumerate(counts):
            if count:
                saturation = 100 * (peak - floor) / peak if peak else 0.0
                histogram.append((saturation, count))
    mean = math.fsum(s * n for s, n in histogram) / total
    p95 = percentile95(histogram, total)
    high = sum(n for s, n in histogram if s > 75) * 100 / total
    black, white = pairs[0][0], pairs[255][255]
    near_black = sum(sum(row) for row in pairs[:4]) * 100 / total
    near_white = sum(sum(row[252:]) for row in pairs[252:]) * 100 / total
    metrics = {
        "p95_sat": round(p95, 6), "mean_sat": round(mean, 6),
        "sat_over_75_pct": round(high, 8),
        "pure_black_pixels": black, "pure_black_pct": round(black * 100 / total, 8),
        "pure_white_pixels": white, "pure_white_pct": round(white * 100 / total, 8),
        "near_black_pct": round(near_black, 8), "near_white_pct": round(near_white, 8),
    }
    checks = {
        "width": width >= 1280, "aspect": abs(width / height - 16 / 9) <= 0.03,
        "p95_sat": p95 <= 68, "mean_sat": mean <= 45, "sat_over_75": high <= 1.5,
        "pure_black": black == 0, "pure_white": white == 0,
        "near_black": near_black <= 0.05, "near_white": near_white <= 0.05,
    }
    if exact_size:
        checks["export_size"] = rgb.size == SIZE
    return {
        "file": path.relative_to(ROOT).as_posix(), "width": width, "height": height,
        "bytes": path.stat().st_size, "metrics": metrics, "checks": checks,
        "passed": all(checks.values()),
    }


def write_json(path, data):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def export(canvas, target, fmt, **options):
    temporary = target.with_suffix(".tmp")
    canvas.save(temporary, fmt, **options)
    temporary.replace(target)


def run(rebuild, check_raw):
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    entries = {entry["id"]: entry for entry in manifest}
    errors = []
    if [entry["id"] for entry in manifest] != list(IDS):
        errors.append("Manifest must contain exactly the eight ordered scene IDs")
    if rebuild:
        FITTED.mkdir(exist_ok=True)
    stages = [("webp", PUBLIC, "WEBP")]
    if check_raw:
        stages = [("raw", RAW, "PNG"), ("fit_png", FITTED, "PNG"), *stages]
    for _, folder, fmt in stages:
        unexpected = {p.stem for p in folder.glob(f"*.{fmt.lower()}")} - set(IDS)
        if unexpected:
            errors.append(f"{folder.name}: unexpected scenes {sorted(unexpected)}")
    results = []
    for key in IDS:
        item = {"id": key}
        raw, target = RAW / f"{key}.png", PUBLIC / f"{key}.webp"
        fit = FITTED / raw.name
        canvas = None
        for label, folder, fmt in stages:
            path = folder / f"{key}.{fmt.lower()}"
            try:
                if label == "fit_png" and item["raw"]["passed"]:
                    with Image.open(raw) as original:
                        canvas = ImageOps.fit(original.convert("RGB"), SIZE, Image.Resampling.LANCZOS)
                    if rebuild:
                        export(canvas, fit, "PNG")
                if label == "webp" and rebuild and key in IDS[4:] and item["fit_png"]["passed"]:
                    export(canvas, target, "WEBP", quality=88, method=6)
                record = inspect(path, fmt, exact_size=label != "raw")
                if label == "fit_png":
                    with Image.open(fit) as saved:
                        identical = (canvas is not None and saved.size == SIZE and
                                     ImageChops.difference(canvas, saved.convert("RGB")).getbbox() is None)
                    record["checks"]["matches_source_fit"] = identical
                    record["passed"] = all(record["checks"].values())
            except (OSError, ValueError) as exc:
                record = {"passed": False, "error": str(exc)}
            item[label] = record
            if not record["passed"]:
                errors.append(f"{key}/{label}: " + str(record.get("error") or
                              [name for name, ok in record["checks"].items() if not ok]))
        entry = entries.get(key)
        nodes = (entry or {}).get("battleNodeIds")
        if not (isinstance(nodes, list) and nodes and all(isinstance(n, str) and n.strip() for n in nodes)):
            errors.append(f"{key}: battleNodeIds must be a non-empty array of non-blank strings")
        if not entry or any(not entry.get(field) for field in
                            ("title", "titleFr", "date", "location", "description")):
            errors.append(f"{key}: missing manifest metadata")
        elif item["webp"]["passed"]:
            measured = {field: item["webp"][field] for field in ("width", "height", "bytes", "metrics")}
            measured["file"] = target.name
            if rebuild and key in IDS[4:]:
                entry.update(measured)
            elif any(entry.get(field) != value for field, value in measured.items()):
                errors.append(f"{key}: manifest does not match decoded WebP")
        results.append(item)
    if rebuild and not errors:
        write_json(MANIFEST, manifest)
    report = {
        "batches": [1, 2], "passed": not errors, "errors": errors,
        "units": "Saturation and pixel fractions are percentages (0-100).",
        "processing": "Source PNGs measured at native size. Lossless centered Lanczos fits and WebPs are exactly 1600x900. WebP quality 88, method 6, no tone curve.",
        "scenes": results,
    }
    if check_raw:
        write_json(REPORT, report)
    for item in results:
        print(item["id"], *[f"{label}={'PASS' if item[label]['passed'] else 'FAIL'}"
                            for label, _, _ in stages])
    for error in errors:
        print(error, file=sys.stderr)
    return int(bool(errors))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check-raw", action="store_true", help="Also check the original and fitted PNGs and write the full QA report")
    parser.add_argument("--export", action="store_true", help="Build fitted PNGs and batch-two WebPs from passing originals")
    args = parser.parse_args()
    if args.export and not args.check_raw:
        parser.error("--export requires --check-raw")
    sys.exit(run(args.export, args.check_raw))
