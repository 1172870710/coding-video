"""Pure-stdlib look-token utilities for Python video renderers."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any


def load_tokens(path: str | Path) -> dict[str, Any]:
    """Load and parse a look-tokens JSON file."""
    target = Path(path)
    return json.loads(target.read_text(encoding="utf-8"))


def hex_to_rgb(h: str) -> tuple[int, int, int]:
    """Convert #RGB, #RRGGBB, or #RRGGBBAA hex string to an (r, g, b) tuple."""
    s = str(h).strip().lstrip("#")
    if len(s) == 3:
        s = "".join(ch * 2 for ch in s)
    elif len(s) == 8:
        s = s[:6]
    if len(s) != 6:
        raise ValueError(f"Invalid hex color: {h!r}")
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))


def safe_band_box(
    tokens: dict[str, Any], width: int = 1080, height: int = 1920
) -> dict[str, int | float]:
    """Return subtitle safe-band pixel coordinates from tokens.safe_area."""
    safe = tokens.get("safe_area") or {}
    band = safe.get("subtitle_band_pct", safe.get("subtitle_band", safe))
    top_ratio, bottom_ratio = 0.70, 0.73

    if isinstance(band, (list, tuple)) and len(band) >= 2:
        top_ratio, bottom_ratio = float(band[0]), float(band[1])
    elif isinstance(band, dict):
        if "top" in band and "bottom" in band:
            top_ratio, bottom_ratio = float(band["top"]), float(band["bottom"])
        elif "y_min" in band and "y_max" in band:
            top_ratio, bottom_ratio = float(band["y_min"]), float(band["y_max"])
        elif "y" in band and "height" in band:
            top_ratio = float(band["y"])
            bottom_ratio = top_ratio + float(band["height"])

    margin_x_ratio = float(safe.get("margin_pct", safe.get("margin_x", 0.08)))
    top_px = round(top_ratio * height)
    bottom_px = round(bottom_ratio * height)
    return {
        "top_ratio": top_ratio,
        "bottom_ratio": bottom_ratio,
        "top_px": top_px,
        "bottom_px": bottom_px,
        "height_px": max(0, bottom_px - top_px),
        "margin_x_px": round(margin_x_ratio * width),
        "width": width,
        "height": height,
    }
