#!/usr/bin/env python3
"""Generate WCAG 2.1 compliant semantic palette tokens using Python stdlib only."""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Tuple

HEX_RE = re.compile(r"^#?([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$")


def parse_hex(value: str) -> Tuple[int, int, int]:
    """Parse #RGB or #RRGGBB into (r, g, b) ints in 0..255."""
    match = HEX_RE.match(value.strip())
    if not match:
        raise ValueError(f"Invalid hex color: {value!r}")
    raw = match.group(1)
    if len(raw) == 3:
        raw = "".join(ch * 2 for ch in raw)
    return int(raw[0:2], 16), int(raw[2:4], 16), int(raw[4:6], 16)


def to_hex(rgb: Tuple[int, int, int]) -> str:
    """Format (r, g, b) as uppercase #RRGGBB."""
    r, g, b = (max(0, min(255, int(round(c)))) for c in rgb)
    return f"#{r:02X}{g:02X}{b:02X}"


def _linearize(channel_0_255: int) -> float:
    c = channel_0_255 / 255.0
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def relative_luminance(rgb: Tuple[int, int, int]) -> float:
    """Compute WCAG 2.1 relative luminance in [0, 1]."""
    r, g, b = (_linearize(ch) for ch in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast_ratio(rgb1: Tuple[int, int, int], rgb2: Tuple[int, int, int]) -> float:
    """Compute WCAG 2.1 contrast ratio in [1, 21]."""
    l1 = relative_luminance(rgb1)
    l2 = relative_luminance(rgb2)
    hi, lo = (l1, l2) if l1 >= l2 else (l2, l1)
    return (hi + 0.05) / (lo + 0.05)


def mix_rgb(
    c1: Tuple[int, int, int], c2: Tuple[int, int, int], t: float
) -> Tuple[int, int, int]:
    """Linearly interpolate between two RGB colors with t in [0, 1]."""
    t = max(0.0, min(1.0, t))
    return (
        int(round(c1[0] + (c2[0] - c1[0]) * t)),
        int(round(c1[1] + (c2[1] - c1[1]) * t)),
        int(round(c1[2] + (c2[2] - c1[2]) * t)),
    )


def _ensure_min_contrast(
    fg: Tuple[int, int, int],
    backgrounds: Tuple[Tuple[int, int, int], ...],
    target_ratio: float,
    anchor: Tuple[int, int, int],
) -> Tuple[int, int, int]:
    """Shift fg toward anchor until contrast against all backgrounds >= target_ratio."""
    if all(contrast_ratio(fg, bg) >= target_ratio for bg in backgrounds):
        return fg
    for step in range(1, 101):
        candidate = mix_rgb(fg, anchor, step / 100.0)
        if all(contrast_ratio(candidate, bg) >= target_ratio for bg in backgrounds):
            return candidate
    return anchor


def derive_palette(bg_hex: str, accent_hex: str, mode: str) -> dict:
    """Derive surface, ink, muted_ink, shadow, subtitle_fg, subtitle_bg from bg+accent."""
    bg = parse_hex(bg_hex)
    accent = parse_hex(accent_hex)
    bg_lum = relative_luminance(bg)

    if mode == "light":
        surface = mix_rgb(bg, (255, 255, 255), 0.42) if bg_lum < 0.85 else mix_rgb(bg, (0, 0, 0), 0.04)
        ink_base = (20, 21, 24)
        ink_anchor = (0, 0, 0)
        if bg_lum < 0.18:
            ink_base, ink_anchor = (245, 244, 240), (255, 255, 255)
        target = 7.0
        shadow = mix_rgb(bg, (10, 12, 16), 0.72)
        subtitle_bg = (18, 20, 24)
        subtitle_fg = (248, 247, 243)
    elif mode == "dark":
        surface = mix_rgb(bg, (255, 255, 255), 0.08) if bg_lum < 0.25 else mix_rgb(bg, (0, 0, 0), 0.12)
        ink_base = (242, 241, 236)
        ink_anchor = (255, 255, 255)
        if bg_lum > 0.50:
            ink_base, ink_anchor = (18, 19, 22), (0, 0, 0)
        target = 7.0
        shadow = mix_rgb(bg, (0, 0, 0), 0.80)
        subtitle_bg = mix_rgb(bg, (0, 0, 0), 0.55)
        subtitle_fg = (246, 245, 240)
    else:  # high-contrast
        if bg_lum >= 0.35:
            surface = mix_rgb(bg, (0, 0, 0), 0.08)
            ink_base, ink_anchor = (10, 10, 12), (0, 0, 0)
            subtitle_bg, subtitle_fg = (0, 0, 0), (255, 255, 255)
        else:
            surface = mix_rgb(bg, (255, 255, 255), 0.12)
            ink_base, ink_anchor = (255, 255, 255), (255, 255, 255)
            subtitle_bg, subtitle_fg = (0, 0, 0), (255, 255, 255)
        target = 9.0
        shadow = (0, 0, 0)

    ink = _ensure_min_contrast(ink_base, (bg, surface), target, ink_anchor)
    muted_seed = mix_rgb(ink, bg, 0.35)
    muted_ink = _ensure_min_contrast(muted_seed, (bg, surface), 4.6, ink)
    subtitle_fg = _ensure_min_contrast(subtitle_fg, (subtitle_bg,), 7.0, (255, 255, 255) if relative_luminance(subtitle_bg) < 0.5 else (0, 0, 0))

    c_ink_bg = round(contrast_ratio(ink, bg), 2)
    c_ink_surface = round(contrast_ratio(ink, surface), 2)
    c_muted_bg = round(contrast_ratio(muted_ink, bg), 2)
    c_sub = round(contrast_ratio(subtitle_fg, subtitle_bg), 2)
    c_accent_bg = round(contrast_ratio(accent, bg), 2)

    return {
        "mode": mode,
        "bg": to_hex(bg),
        "surface": to_hex(surface),
        "ink": to_hex(ink),
        "muted_ink": to_hex(muted_ink),
        "accent": to_hex(accent),
        "shadow": to_hex(shadow),
        "subtitle_fg": to_hex(subtitle_fg),
        "subtitle_bg": to_hex(subtitle_bg),
        "contrast_ratios": {
            "ink_on_bg": c_ink_bg,
            "ink_on_surface": c_ink_surface,
            "muted_ink_on_bg": c_muted_bg,
            "subtitle": c_sub,
            "accent_on_bg": c_accent_bg,
        },
        "wcag_pass": min(c_ink_bg, c_ink_surface, c_muted_bg, c_sub) >= 4.5,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate WCAG 2.1 compliant color palette tokens")
    parser.add_argument("--bg", required=True, help="Background hex color (e.g. #F4F1EA)")
    parser.add_argument("--accent", required=True, help="Accent hex color (e.g. #C84B31)")
    parser.add_argument("--mode", required=True, choices=["light", "dark", "high-contrast"])
    parser.add_argument("--out", default=None, help="Optional output JSON path")
    args = parser.parse_args()

    try:
        result = derive_palette(args.bg, args.accent, args.mode)
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    payload = json.dumps(result, indent=2, ensure_ascii=False)
    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(payload + "\n", encoding="utf-8")
        print(
            f"OK palette -> {out_path.as_posix()} "
            f"(ink={result['contrast_ratios']['ink_on_bg']}:1, "
            f"subtitle={result['contrast_ratios']['subtitle']}:1)"
        )
    else:
        print(payload)
    return 0


if __name__ == "__main__":
    sys.exit(main())
