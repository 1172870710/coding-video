#!/usr/bin/env python3
"""Validate look-tokens.json against anti-slop defaults and constraints.json rules."""
from __future__ import annotations

import argparse
import colorsys
import json
import re
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple

HEX_RE = re.compile(r"^#?([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$")
REQUIRED_SECTIONS = ("meta", "palette", "camera", "material", "postprocess", "motion", "safe_area")


def parse_hex(value: object) -> Optional[Tuple[int, int, int]]:
    if not isinstance(value, str):
        return None
    match = HEX_RE.match(value.strip())
    if not match:
        return None
    raw = match.group(1)
    if len(raw) == 3:
        raw = "".join(ch * 2 for ch in raw)
    return int(raw[0:2], 16), int(raw[2:4], 16), int(raw[4:6], 16)


def normalize_hex(value: object) -> Optional[str]:
    rgb = parse_hex(value)
    if rgb is None:
        return None
    return f"#{rgb[0]:02X}{rgb[1]:02X}{rgb[2]:02X}"


def _linearize(c: int) -> float:
    x = c / 255.0
    return x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4


def relative_luminance(rgb: Tuple[int, int, int]) -> float:
    r, g, b = (_linearize(ch) for ch in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast_ratio(c1: Tuple[int, int, int], c2: Tuple[int, int, int]) -> float:
    l1, l2 = relative_luminance(c1), relative_luminance(c2)
    hi, lo = (l1, l2) if l1 >= l2 else (l2, l1)
    return (hi + 0.05) / (lo + 0.05)


def is_neon_purple_magenta(rgb: Tuple[int, int, int]) -> bool:
    """Detect high-saturation purple/magenta hues (260..335 deg)."""
    r, g, b = (c / 255.0 for c in rgb)
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    h_deg = h * 360.0
    return (260.0 <= h_deg <= 335.0) and (s >= 0.55) and (0.25 <= l <= 0.85)


def check_structure(tokens: object, failures: List[Tuple[str, str]]) -> bool:
    if not isinstance(tokens, dict):
        failures.append(("schema_root", "tokens root must be a JSON object"))
        return False
    ok = True
    for sec in REQUIRED_SECTIONS:
        if not isinstance(tokens.get(sec), dict):
            failures.append(("schema_section", f"missing or invalid object section '{sec}'"))
            ok = False
    return ok


def check_builtin_rules(tokens: Dict, failures: List[Tuple[str, str]]) -> None:
    meta = tokens.get("meta", {})
    palette = tokens.get("palette", {})
    material = tokens.get("material", {})
    postprocess = tokens.get("postprocess", {})
    safe_area = tokens.get("safe_area", {})
    exemptions = set(meta.get("exemptions") or [])

    bg_rgb = parse_hex(palette.get("bg"))
    accent_rgb = parse_hex(palette.get("accent"))
    ink_rgb = parse_hex(palette.get("ink"))
    sub_fg_rgb = parse_hex(palette.get("subtitle_fg"))
    sub_bg_rgb = parse_hex(palette.get("subtitle_bg"))

    for key, val in (("bg", bg_rgb), ("accent", accent_rgb), ("ink", ink_rgb), ("subtitle_fg", sub_fg_rgb), ("subtitle_bg", sub_bg_rgb)):
        if val is None:
            failures.append(("schema_palette", f"palette.{key} missing or invalid hex"))

    # 1. Dark background + neon purple/magenta high-saturation combo (exemptable)
    neon_exempt = ("allow_neon_purple" in exemptions) or ("neon_purple" in exemptions)
    if bg_rgb is not None and relative_luminance(bg_rgb) < 0.12 and not neon_exempt:
        suspects: List[Tuple[str, object]] = [("palette.accent", palette.get("accent"))]
        if isinstance(palette.get("colors"), list):
            for idx, item in enumerate(palette["colors"]):
                suspects.append((f"palette.colors[{idx}]", item))
        for label, hex_val in suspects:
            rgb = parse_hex(hex_val)
            if rgb is not None and is_neon_purple_magenta(rgb):
                failures.append((
                    "no_dark_neon_purple",
                    f"dark bg ({palette.get('bg')}) combined with neon purple/magenta {label}={hex_val} (add 'allow_neon_purple' to meta.exemptions if intentional)",
                ))

    # 2. Unexempted bloom.enabled == true or bloom.strength > 0.30
    bloom = postprocess.get("bloom")
    if not isinstance(bloom, dict):
        failures.append(("schema_postprocess", "postprocess.bloom must be an object"))
    else:
        bloom_exempt = bool(bloom.get("exemption")) or ("allow_bloom" in exemptions) or ("bloom" in exemptions)
        enabled = bloom.get("enabled") is True
        try:
            strength = float(bloom.get("strength", 0.0))
        except (TypeError, ValueError):
            strength = 0.0
            failures.append(("schema_postprocess", "postprocess.bloom.strength must be numeric"))
        if (enabled or strength > 0.30) and not bloom_exempt:
            failures.append((
                "no_unexempted_bloom",
                f"bloom enabled={enabled}, strength={strength} without explicit exemption",
            ))

    # 3. roughness_range lower bound >= 0.25 (exemptable for glossy/wet/mirror/toy styles)
    roughness_exempt = ("allow_low_roughness" in exemptions) or ("low_roughness" in exemptions)
    roughness = material.get("roughness_range")
    if not isinstance(roughness, list) or len(roughness) != 2:
        failures.append(("schema_material", "material.roughness_range must be a [min, max] pair"))
    else:
        try:
            r_min, r_max = float(roughness[0]), float(roughness[1])
            if r_min > r_max:
                failures.append(("schema_material", f"roughness_range min ({r_min}) > max ({r_max})"))
            elif r_min < 0.25 and not roughness_exempt:
                failures.append(("min_roughness_floor", f"roughness_range lower bound {r_min} < 0.25 (add 'allow_low_roughness' to meta.exemptions if intentional)"))
        except (TypeError, ValueError):
            failures.append(("schema_material", "material.roughness_range items must be numeric"))

    # 4. WCAG 2.1 contrast checks (subtitle >= 4.5, ink on bg >= 4.5)
    if sub_fg_rgb is not None and sub_bg_rgb is not None:
        sub_ratio = contrast_ratio(sub_fg_rgb, sub_bg_rgb)
        if sub_ratio < 4.5:
            failures.append((
                "subtitle_contrast_wcag",
                f"subtitle contrast {sub_ratio:.2f}:1 < 4.5:1 ({palette.get('subtitle_fg')} on {palette.get('subtitle_bg')})",
            ))
    if ink_rgb is not None and bg_rgb is not None:
        ink_ratio = contrast_ratio(ink_rgb, bg_rgb)
        if ink_ratio < 4.5:
            failures.append((
                "ink_contrast_wcag",
                f"ink contrast {ink_ratio:.2f}:1 < 4.5:1 ({palette.get('ink')} on {palette.get('bg')})",
            ))

    # 5. Safe area structure check
    band = safe_area.get("subtitle_band_pct")
    if not isinstance(band, list) or len(band) != 2:
        failures.append(("schema_safe_area", "safe_area.subtitle_band_pct must be a [low, high] pair"))


def check_constraints(tokens: Dict, constraints_doc: Dict, failures: List[Tuple[str, str]]) -> None:
    items = constraints_doc.get("constraints")
    if not isinstance(items, list):
        failures.append(("constraints_schema", "constraints.json missing 'constraints' array"))
        return

    meta_exemptions = set(tokens.get("meta", {}).get("exemptions") or [])
    palette = tokens.get("palette", {})
    camera = tokens.get("camera", {})
    bloom = tokens.get("postprocess", {}).get("bloom", {})
    motion = tokens.get("motion", {})

    for entry in items:
        if not isinstance(entry, dict):
            continue
        rule_id = str(entry.get("id") or entry.get("machine_rule") or "unknown_rule")
        m_rule = entry.get("machine_rule")
        params = entry.get("params") or entry.get("rule_params") or {}
        c_exemptions = set(entry.get("exemptions") or [])
        if c_exemptions and (c_exemptions & meta_exemptions or "waived" in c_exemptions):
            continue

        if m_rule == "orthographic_only":
            if camera.get("projection") != "orthographic":
                failures.append((rule_id, f"[orthographic_only] camera.projection={camera.get('projection')!r} != 'orthographic'"))

        elif m_rule == "forbid_bloom":
            try:
                strength = float(bloom.get("strength", 0.0))
            except (TypeError, ValueError):
                strength = 1.0
            if bloom.get("enabled") is True or strength > 0.0:
                failures.append((rule_id, f"[forbid_bloom] bloom enabled={bloom.get('enabled')}, strength={strength}"))

        elif m_rule == "max_step_fps":
            limit = float(params.get("max_fps", params.get("max_step_fps", 12)))
            try:
                actual = float(motion.get("step_fps"))
                if actual > limit:
                    failures.append((rule_id, f"[max_step_fps] motion.step_fps={actual} > limit {limit}"))
            except (TypeError, ValueError):
                failures.append((rule_id, "[max_step_fps] motion.step_fps missing or non-numeric"))

        elif m_rule == "max_palette_colors":
            limit = int(params.get("max_colors", params.get("max_palette_colors", 5)))
            if isinstance(palette.get("colors"), list) and len(palette["colors"]) > 0:
                raw_colors = palette["colors"]
            else:
                raw_colors = [palette[k] for k in ("bg", "surface", "ink", "accent", "shadow") if k in palette]
            unique_colors = {c for c in (normalize_hex(x) for x in raw_colors) if c is not None}
            if len(unique_colors) > limit:
                failures.append((rule_id, f"[max_palette_colors] {len(unique_colors)} colors > limit {limit}"))

        elif m_rule == "forbid_linear_orbit":
            if camera.get("orbit_mode") == "linear":
                failures.append((rule_id, "[forbid_linear_orbit] camera.orbit_mode cannot be 'linear'"))


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate look-tokens.json and constraints.json")
    parser.add_argument("--tokens", required=True, help="Path to look-tokens.json")
    parser.add_argument("--constraints", default=None, help="Optional path to constraints.json")
    args = parser.parse_args()

    tokens_path = Path(args.tokens)
    if not tokens_path.is_file():
        print(f"FAIL: missing_tokens_file {tokens_path} not found")
        return 1

    try:
        tokens = json.loads(tokens_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        print(f"FAIL: invalid_tokens_json {exc}")
        return 1

    failures: List[Tuple[str, str]] = []
    if check_structure(tokens, failures):
        check_builtin_rules(tokens, failures)
        if args.constraints:
            c_path = Path(args.constraints)
            if not c_path.is_file():
                failures.append(("missing_constraints_file", f"{c_path} not found"))
            else:
                try:
                    c_doc = json.loads(c_path.read_text(encoding="utf-8"))
                    check_constraints(tokens, c_doc, failures)
                except json.JSONDecodeError as exc:
                    failures.append(("invalid_constraints_json", str(exc)))

    if failures:
        for rule_id, reason in failures:
            print(f"FAIL: {rule_id} {reason}")
        return 1

    print("PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
