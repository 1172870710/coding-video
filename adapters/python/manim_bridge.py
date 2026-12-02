"""Manim configuration and look-token bridge for Python video renderers."""
from __future__ import annotations

from typing import Any

try:
    from .token_loader import safe_band_box
except ImportError:
    from token_loader import safe_band_box

__all__ = [
    "token_palette",
    "safe_band_y_range",
    "configure_manim_from_tokens",
]

_DEFAULT_PALETTE: dict[str, str] = {
    "bg": "#FAF8F3",
    "fg": "#1C1C1C",
    "accent": "#C84B31",
    "muted": "#6E6A63",
}


def token_palette(tokens: dict[str, Any] | None) -> dict[str, str]:
    """Extract bg, fg, accent, and muted hex strings from tokens.palette with clean defaults."""
    raw = (tokens or {}).get("palette")
    palette = raw if isinstance(raw, dict) else {}
    out: dict[str, str] = {}
    for key, default in _DEFAULT_PALETTE.items():
        val = palette.get(key)
        out[key] = val.strip() if isinstance(val, str) and val.strip() else default
    return out


def safe_band_y_range(
    tokens: dict[str, Any] | None, frame_height: float = 16.0
) -> tuple[float, float]:
    """Map tokens subtitle safe-band ratios [top, bottom] to Manim world Y (y_bottom, y_top)."""
    fh = float(frame_height)
    if fh <= 0:
        raise ValueError("frame_height must be > 0")
    box = safe_band_box(tokens or {})
    top_ratio = float(box["top_ratio"])
    bottom_ratio = float(box["bottom_ratio"])
    y_bottom = (0.5 - bottom_ratio) * fh
    y_top = (0.5 - top_ratio) * fh
    return (y_bottom, y_top)


def configure_manim_from_tokens(
    tokens: dict[str, Any] | None,
    width: int = 1080,
    height: int = 1920,
    fps: int = 30,
) -> dict[str, Any]:
    """Configure Manim global config from look tokens and return a summary dict."""
    w = int(width)
    h = int(height)
    rate = float(fps)
    if w <= 0 or h <= 0 or rate <= 0:
        raise ValueError("width, height, and fps must be > 0")

    from manim import config

    palette = token_palette(tokens)
    frame_height = 16.0
    frame_width = frame_height * (w / h)

    config.pixel_width = w
    config.pixel_height = h
    config.frame_rate = rate
    config.frame_height = frame_height
    config.frame_width = frame_width
    config.background_color = palette["bg"]

    return {
        "width": w,
        "height": h,
        "fps": rate,
        "frame_width": frame_width,
        "frame_height": frame_height,
        "background_color": palette["bg"],
        "palette": palette,
        "safe_band_y": safe_band_y_range(tokens, frame_height=frame_height),
    }
