#!/usr/bin/env python3
"""
Sandbox-friendly visual preview & storyboard generator for video projects.
Uses Pillow (PIL) for image downscaling/contact-sheets/crops and OpenCV (cv2)
for MP4 keyframe storyboard grids—requiring zero external binaries.
Default output directory: <workspace>/.codex_work/media_preview/
"""
from __future__ import annotations

import argparse
import hashlib
import math
import sys
from pathlib import Path
from typing import List, Tuple

from PIL import Image, ImageDraw, ImageFont

WORKSPACE_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_OUT_DIR = WORKSPACE_ROOT / ".codex_work" / "media_preview"

PRESET_BOXES = {
    "center": (0.2, 0.2, 0.6, 0.6),
    "face": (0.28, 0.04, 0.44, 0.48),
    "top-left": (0.0, 0.0, 0.5, 0.5),
    "top-right": (0.5, 0.0, 0.5, 0.5),
    "bottom-left": (0.0, 0.5, 0.5, 0.5),
    "bottom-right": (0.5, 0.5, 0.5, 0.5),
}


def _short_hash(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:8]


def _ensure_out_dir(out_dir: str | None) -> Path:
    target = Path(out_dir) if out_dir else DEFAULT_OUT_DIR
    target.mkdir(parents=True, exist_ok=True)
    return target


def _draw_badge(img: Image.Image, label: str) -> None:
    draw = ImageDraw.Draw(img)
    font = ImageFont.load_default()
    bbox = draw.textbbox((0, 0), label, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    pad_x, pad_y = 6, 4
    draw.rectangle([4, 4, 4 + tw + pad_x * 2, 4 + th + pad_y * 2], fill=(0, 0, 0))
    draw.text((4 + pad_x, 4 + pad_y), label, fill=(255, 255, 255), font=font)


def cmd_image(args: argparse.Namespace) -> int:
    src = Path(args.path).resolve()
    if not src.is_file():
        print(f"ERROR: file not found: {src}", file=sys.stderr)
        return 1
    out_dir = _ensure_out_dir(args.out_dir)
    raw_bytes = src.stat().st_size
    with Image.open(src) as im:
        orig_w, orig_h = im.size
        rgb = im.convert("RGB")
        scale = min(1.0, float(args.max_side) / float(max(orig_w, orig_h)))
        new_w = max(1, int(round(orig_w * scale)))
        new_h = max(1, int(round(orig_h * scale)))
        resized = rgb.resize((new_w, new_h), Image.Resampling.LANCZOS)
        out_path = out_dir / f"img_{src.stem}_{_short_hash(str(src))}_{new_w}x{new_h}.jpg"
        resized.save(out_path, "JPEG", quality=args.quality, optimize=True)
    out_bytes = out_path.stat().st_size
    print(
        f"OK image | src={src.name} ({orig_w}x{orig_h}, {raw_bytes}B) "
        f"-> preview={out_path.as_posix()} ({new_w}x{new_h}, {out_bytes}B)"
    )
    return 0


def cmd_grid(args: argparse.Namespace) -> int:
    paths = [Path(p).resolve() for p in args.paths]
    missing = [str(p) for p in paths if not p.is_file()]
    if missing:
        print(f"ERROR: missing files: {', '.join(missing)}", file=sys.stderr)
        return 1
    out_dir = _ensure_out_dir(args.out_dir)
    cols = max(1, min(args.cols, len(paths)))
    rows = math.ceil(len(paths) / cols)
    tile_w = args.tile_w
    tile_h = int(round(tile_w * 9 / 16))
    gap = 8

    canvas_w = cols * tile_w + (cols + 1) * gap
    canvas_h = rows * tile_h + (rows + 1) * gap
    canvas = Image.new("RGB", (canvas_w, canvas_h), (24, 24, 24))

    summaries: List[str] = []
    for idx, p in enumerate(paths):
        r, c = divmod(idx, cols)
        x0 = gap + c * (tile_w + gap)
        y0 = gap + r * (tile_h + gap)
        with Image.open(p) as im:
            ow, oh = im.size
            rgb = im.convert("RGB")
            rgb.thumbnail((tile_w, tile_h), Image.Resampling.LANCZOS)
            tile = Image.new("RGB", (tile_w, tile_h), (40, 40, 40))
            ox = (tile_w - rgb.width) // 2
            oy = (tile_h - rgb.height) // 2
            tile.paste(rgb, (ox, oy))
            _draw_badge(tile, f"[{idx + 1}] {p.name} ({ow}x{oh})")
            canvas.paste(tile, (x0, y0))
            summaries.append(f"[{idx + 1}]{p.name}({ow}x{oh},{p.stat().st_size}B)")

    key = _short_hash("|".join(str(p) for p in paths))
    out_path = out_dir / f"grid_{len(paths)}imgs_{key}.jpg"
    canvas.save(out_path, "JPEG", quality=args.quality, optimize=True)
    print(
        f"OK grid | count={len(paths)} | items={' '.join(summaries)} "
        f"-> preview={out_path.as_posix()} ({canvas_w}x{canvas_h}, {out_path.stat().st_size}B)"
    )
    return 0


def _parse_box(box_str: str | None, preset: str | None) -> Tuple[float, float, float, float]:
    if preset:
        return PRESET_BOXES[preset]
    if not box_str:
        return PRESET_BOXES["center"]
    parts = [float(x.strip()) for x in box_str.split(",")]
    if len(parts) != 4:
        raise ValueError("--box must be x,y,w,h in 0..1 relative coordinates")
    return parts[0], parts[1], parts[2], parts[3]


def cmd_crop(args: argparse.Namespace) -> int:
    src = Path(args.path).resolve()
    if not src.is_file():
        print(f"ERROR: file not found: {src}", file=sys.stderr)
        return 1
    rx, ry, rw, rh = _parse_box(args.box, args.preset)
    out_dir = _ensure_out_dir(args.out_dir)
    with Image.open(src) as im:
        ow, oh = im.size
        x0 = max(0, min(ow - 1, int(round(rx * ow))))
        y0 = max(0, min(oh - 1, int(round(ry * oh))))
        x1 = max(x0 + 1, min(ow, int(round((rx + rw) * ow))))
        y1 = max(y0 + 1, min(oh, int(round((ry + rh) * oh))))
        crop = im.convert("RGB").crop((x0, y0, x1, y1))
        cw, ch = crop.size
        if max(cw, ch) > args.max_side:
            scale = float(args.max_side) / float(max(cw, ch))
            crop = crop.resize(
                (max(1, int(round(cw * scale))), max(1, int(round(ch * scale)))),
                Image.Resampling.LANCZOS,
            )
        tag = args.preset or f"{x0}_{y0}_{x1}_{y1}"
        out_path = out_dir / f"crop_{src.stem}_{tag}_{_short_hash(str(src))}.jpg"
        crop.save(out_path, "JPEG", quality=args.quality, optimize=True)
    print(
        f"OK crop | src={src.name} ({ow}x{oh}) box=({x0},{y0},{x1},{y1}) "
        f"-> preview={out_path.as_posix()} ({crop.width}x{crop.height}, {out_path.stat().st_size}B)"
    )
    return 0


def cmd_video(args: argparse.Namespace) -> int:
    import cv2

    src = Path(args.path).resolve()
    if not src.is_file():
        print(f"ERROR: file not found: {src}", file=sys.stderr)
        return 1
    out_dir = _ensure_out_dir(args.out_dir)
    cap = cv2.VideoCapture(str(src))
    if not cap.isOpened():
        print(f"ERROR: OpenCV could not open video: {src}", file=sys.stderr)
        return 1

    fps = cap.get(cv2.CAP_PROP_FPS) or 24.0
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    vw = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    vh = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    duration = total_frames / fps if fps > 0 else 0.0

    n = max(1, args.frames)
    if total_frames <= 1:
        indices = [0]
    else:
        max_idx = max(0, total_frames - 2)
        indices = [int(round(i * max_idx / max(1, n - 1))) for i in range(n)]

    cols = max(1, min(args.cols, len(indices)))
    rows = math.ceil(len(indices) / cols)
    tile_w = args.tile_w
    tile_h = int(round(tile_w * (vh / vw))) if vw > 0 and vh > 0 else int(round(tile_w * 9 / 16))
    gap = 6

    canvas_w = cols * tile_w + (cols + 1) * gap
    canvas_h = rows * tile_h + (rows + 1) * gap
    canvas = Image.new("RGB", (canvas_w, canvas_h), (18, 18, 18))

    for slot, f_idx in enumerate(indices):
        cap.set(cv2.CAP_PROP_POS_FRAMES, f_idx)
        ok, frame = cap.read()
        if not ok or frame is None:
            continue
        rgb_arr = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        pil_im = Image.fromarray(rgb_arr).resize((tile_w, tile_h), Image.Resampling.LANCZOS)
        t_sec = f_idx / fps if fps > 0 else 0.0
        mm = int(t_sec // 60)
        ss = t_sec - mm * 60
        _draw_badge(pil_im, f"#{slot + 1} {mm:02d}:{ss:04.1f}s (f{f_idx})")
        r, c = divmod(slot, cols)
        x0 = gap + c * (tile_w + gap)
        y0 = gap + r * (tile_h + gap)
        canvas.paste(pil_im, (x0, y0))

    cap.release()
    out_path = out_dir / f"vid_{src.stem}_{_short_hash(str(src))}_{len(indices)}f.jpg"
    canvas.save(out_path, "JPEG", quality=args.quality, optimize=True)
    print(
        f"OK video | src={src.name} ({vw}x{vh}, {duration:.2f}s, {fps:.1f}fps, "
        f"{total_frames}f, {src.stat().st_size}B) -> preview={out_path.as_posix()} "
        f"({canvas_w}x{canvas_h}, {out_path.stat().st_size}B)"
    )
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Low-token image & video preview generator")
    p.add_argument("--out-dir", default=None, help="Output directory (default: .codex_work/media_preview)")
    p.add_argument("--quality", type=int, default=85, help="JPEG quality (default: 85)")
    sub = p.add_subparsers(dest="cmd", required=True)

    p_img = sub.add_parser("image", help="Downscale a single image for low-token inspection")
    p_img.add_argument("path", help="Source image path")
    p_img.add_argument("--max-side", type=int, default=960, help="Max dimension in px (default: 960)")
    p_img.set_defaults(func=cmd_image)

    p_grid = sub.add_parser("grid", help="Combine multiple images into one labeled Contact Sheet")
    p_grid.add_argument("paths", nargs="+", help="Image paths to stitch")
    p_grid.add_argument("--cols", type=int, default=3, help="Columns (default: 3)")
    p_grid.add_argument("--tile-w", type=int, default=480, help="Tile width in px (default: 480)")
    p_grid.set_defaults(func=cmd_grid)

    p_crop = sub.add_parser("crop", help="Crop a 100%% detail region from a high-res image")
    p_crop.add_argument("path", help="Source image path")
    p_crop.add_argument("--box", default=None, help="Relative box x,y,w,h in 0..1")
    p_crop.add_argument("--preset", choices=list(PRESET_BOXES.keys()), default=None, help="Named crop preset")
    p_crop.add_argument("--max-side", type=int, default=1024, help="Max side of crop output (default: 1024)")
    p_crop.set_defaults(func=cmd_crop)

    p_vid = sub.add_parser("video", help="Extract timestamped keyframe storyboard grid from MP4")
    p_vid.add_argument("path", help="Source MP4 path")
    p_vid.add_argument("--frames", type=int, default=9, help="Number of sampled frames (default: 9)")
    p_vid.add_argument("--cols", type=int, default=3, help="Grid columns (default: 3)")
    p_vid.add_argument("--tile-w", type=int, default=420, help="Tile width in px (default: 420)")
    p_vid.set_defaults(func=cmd_video)

    return p


def main() -> int:
    return build_parser().parse_args().func(build_parser().parse_args())


if __name__ == "__main__":
    parser = build_parser()
    parsed = parser.parse_args()
    sys.exit(parsed.func(parsed))
