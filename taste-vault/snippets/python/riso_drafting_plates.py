"""Reusable token-driven 2-ink Risograph & Rapidograph drafting plate engine.

Zero project-specific hardcoding: reads palette (#bg, #ink, #accent) and
material grain from a `tokens` dict (e.g. `design/look-tokens.json`), supports
arbitrary logical canvas dimensions, discrete circular halftone screens (no
bloom/blur), 6fps boiling lines, and night-mode accent knockout over ink flood.
"""
from __future__ import annotations

from functools import lru_cache
from typing import Any
import numpy as np


def _hex_to_unit_rgb(hex_color: str) -> np.ndarray:
    h = hex_color.strip().lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    return np.array([r, g, b], dtype=np.float32) / 255.0


@lru_cache(maxsize=64)
def _compile_sprite(
    grid_key: tuple[str, ...],
    mapping_key: tuple[tuple[str, float], ...],
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    m = dict(mapping_key)
    ys: list[int] = []
    xs: list[int] = []
    vs: list[float] = []
    for dy, row in enumerate(grid_key):
        for dx, ch in enumerate(row):
            if ch in m:
                ys.append(dy)
                xs.append(dx)
                vs.append(float(m[ch]))
    return (
        np.array(ys, dtype=np.int32),
        np.array(xs, dtype=np.int32),
        np.array(vs, dtype=np.float32),
    )


class RisoContext:
    """Pre-baked paper grain bank, halftone screen, and token palette for a canvas size."""

    def __init__(
        self,
        tokens: dict[str, Any],
        width: int = 320,
        height: int = 180,
        halftone_cell: int = 4,
        grain_plates: int = 8,
    ) -> None:
        self.w = int(width)
        self.h = int(height)
        self.cell = int(halftone_cell)

        pal = tokens.get("palette", {})
        self.c_paper = _hex_to_unit_rgb(pal.get("bg", "#F2EAD9"))
        self.c_ink = _hex_to_unit_rgb(pal.get("ink", "#1A4286"))
        self.c_accent = _hex_to_unit_rgb(pal.get("accent", "#EB5C30"))
        self._one_minus_ink = (1.0 - self.c_ink)[None, None, :]
        self._one_minus_accent = (1.0 - self.c_accent)[None, None, :]

        grain_amt = float(tokens.get("material", {}).get("grain_amount", 0.35))
        grain_scale = grain_amt / 0.35 if grain_amt > 0 else 0.0

        self.yy, self.xx = np.mgrid[0 : self.h, 0 : self.w]
        self.xx_f = self.xx.astype(np.float32)
        self.yy_f = self.yy.astype(np.float32)

        cx = (self.xx_f // self.cell) * self.cell + (self.cell - 1) * 0.5
        cy = (self.yy_f // self.cell) * self.cell + (self.cell - 1) * 0.5
        dist = np.sqrt((self.xx_f - cx) ** 2 + (self.yy_f - cy) ** 2)
        self.halftone_thresh = (dist / (self.cell * 0.62)).astype(np.float32)

        paper_bank: list[np.ndarray] = []
        tooth_bank: list[np.ndarray] = []
        half_w = max(1, self.w // 2)
        for i in range(max(1, int(grain_plates))):
            rng = np.random.default_rng(700 + i)
            fine = rng.normal(0.0, 0.55, (self.h, self.w))
            fiber = np.repeat(rng.normal(0.0, 0.35, (self.h, half_w)), 2, axis=1)[:, : self.w]
            noise = np.clip(fine + fiber, -1.5, 1.5).astype(np.float32) * grain_scale
            paper_bank.append(
                np.clip(self.c_paper[None, None, :] + (noise[:, :, None] * 6.5) / 255.0, 0.0, 1.0).astype(np.float32)
            )
            tooth_bank.append((1.0 - np.clip(noise * 0.035, -0.05, 0.05)).astype(np.float32))
        self.paper_bank = tuple(paper_bank)
        self.tooth_bank = tuple(tooth_bank)

    def new_plates(self, seed: int = 0) -> "RisoPlates":
        return RisoPlates(self, seed=seed)

    def halftone_mask(self, radius_field: np.ndarray) -> np.ndarray:
        rf = np.clip(radius_field, 0.0, 1.0)
        return (rf > 0.0) & (rf >= self.halftone_thresh)


class RisoPlates:
    """Two-ink Risograph plate buffer with vectorized drafting primitives."""

    __slots__ = ("ctx", "blue", "coral", "seed")

    def __init__(self, ctx: RisoContext, seed: int = 0) -> None:
        self.ctx = ctx
        self.blue = np.zeros((ctx.h, ctx.w), dtype=np.float32)
        self.coral = np.zeros((ctx.h, ctx.w), dtype=np.float32)
        self.seed = int(seed)

    def set_px(self, plate: np.ndarray, x: int, y: int, val: float) -> None:
        if 0 <= x < self.ctx.w and 0 <= y < self.ctx.h and val > plate[y, x]:
            plate[y, x] = val

    def clear_px(self, plate: np.ndarray, x: int, y: int, val: float = 0.0) -> None:
        if 0 <= x < self.ctx.w and 0 <= y < self.ctx.h and val < plate[y, x]:
            plate[y, x] = val

    def rect(self, plate: np.ndarray, x: int, y: int, w: int, h: int, val: float) -> None:
        if w <= 0 or h <= 0:
            return
        x0, y0 = max(0, int(x)), max(0, int(y))
        x1, y1 = min(self.ctx.w, int(x + w)), min(self.ctx.h, int(y + h))
        if x1 > x0 and y1 > y0:
            sub = plate[y0:y1, x0:x1]
            np.maximum(sub, val, out=sub)

    def clear_rect(self, plate: np.ndarray, x: int, y: int, w: int, h: int, val: float = 0.0) -> None:
        if w <= 0 or h <= 0:
            return
        x0, y0 = max(0, int(x)), max(0, int(y))
        x1, y1 = min(self.ctx.w, int(x + w)), min(self.ctx.h, int(y + h))
        if x1 > x0 and y1 > y0:
            sub = plate[y0:y1, x0:x1]
            np.minimum(sub, val, out=sub)

    def boil_hline(
        self, plate: np.ndarray, x0: int, x1: int, y: int, val: float, salt: int = 0, knockout: bool = False
    ) -> None:
        xa, xb = max(0, int(x0)), min(self.ctx.w - 1, int(x1))
        if xb < xa:
            return
        xs = np.arange(xa, xb + 1, dtype=np.int32)
        yi, si = int(y), int(salt)
        jit = (((xs * 7 + yi * 13 + si) % 9) == 0).astype(np.int32) - (
            ((xs * 11 + yi * 5 + si) % 11) == 0
        ).astype(np.int32)
        yy = np.clip(yi + jit, 0, self.ctx.h - 1)
        if knockout:
            plate[yy, xs] = np.minimum(plate[yy, xs], val)
        else:
            plate[yy, xs] = np.maximum(plate[yy, xs], val)

    def boil_vline(
        self, plate: np.ndarray, x: int, y0: int, y1: int, val: float, salt: int = 0, knockout: bool = False
    ) -> None:
        ya, yb = max(0, int(y0)), min(self.ctx.h - 1, int(y1))
        if yb < ya:
            return
        ys = np.arange(ya, yb + 1, dtype=np.int32)
        xi, si = int(x), int(salt)
        jit = (((ys * 7 + xi * 13 + si) % 9) == 0).astype(np.int32) - (
            ((ys * 11 + xi * 5 + si) % 11) == 0
        ).astype(np.int32)
        xx = np.clip(xi + jit, 0, self.ctx.w - 1)
        if knockout:
            plate[ys, xx] = np.minimum(plate[ys, xx], val)
        else:
            plate[ys, xx] = np.maximum(plate[ys, xx], val)

    def stamp(
        self,
        plate: np.ndarray,
        sx: int,
        sy: int,
        grid: list[str] | tuple[str, ...],
        mapping: dict[str, float],
        knockout: bool = False,
    ) -> None:
        if not mapping:
            return
        dy_a, dx_a, v_a = _compile_sprite(
            tuple(grid),
            tuple(sorted((str(k), float(v)) for k, v in mapping.items())),
        )
        if dy_a.size == 0:
            return
        ys, xs = int(sy) + dy_a, int(sx) + dx_a
        valid = (xs >= 0) & (xs < self.ctx.w) & (ys >= 0) & (ys < self.ctx.h)
        if not np.any(valid):
            return
        ys_v, xs_v, v_v = ys[valid], xs[valid], v_a[valid]
        if knockout:
            plate[ys_v, xs_v] = np.minimum(plate[ys_v, xs_v], v_v)
        else:
            plate[ys_v, xs_v] = np.maximum(plate[ys_v, xs_v], v_v)

    def halftone_aura(self, cx: float, cy: float, rad: float, strength: float, night: bool = False) -> None:
        """Discrete circular halftone aura; knocks out primary ink under accent dots in night mode."""
        if rad <= 0.5 or strength <= 0.0:
            return
        x0 = max(0, int(np.floor(cx - rad - 1)))
        x1 = min(self.ctx.w, int(np.ceil(cx + rad + 2)))
        y0 = max(0, int(np.floor(cy - rad - 1)))
        y1 = min(self.ctx.h, int(np.ceil(cy + rad + 2)))
        if x1 <= x0 or y1 <= y0:
            return
        dx = self.ctx.xx_f[y0:y1, x0:x1] - float(cx)
        dy = self.ctx.yy_f[y0:y1, x0:x1] - float(cy)
        field = np.clip(1.0 - np.sqrt(dx * dx + dy * dy) / float(rad), 0.0, 1.0) * float(strength)
        hmask = (field > 0.0) & (field >= self.ctx.halftone_thresh[y0:y1, x0:x1])
        if not np.any(hmask):
            return
        if night:
            b_sub = self.blue[y0:y1, x0:x1]
            b_sub[hmask] = np.minimum(b_sub[hmask], 0.08)
            c_sub = self.coral[y0:y1, x0:x1]
            c_sub[hmask] = np.maximum(c_sub[hmask], 0.92)
        else:
            c_sub = self.coral[y0:y1, x0:x1]
            c_sub[hmask] = np.maximum(c_sub[hmask], 0.72)

    def compose(self) -> np.ndarray:
        idx = self.seed % len(self.ctx.paper_bank)
        paper = self.ctx.paper_bank[idx]
        tooth = self.ctx.tooth_bank[idx]
        b_eff = np.clip(self.blue * tooth, 0.0, 1.0)
        c_eff = np.clip(self.coral * tooth, 0.0, 1.0)
        res = paper * (1.0 - b_eff[:, :, None] * self.ctx._one_minus_ink)
        res *= 1.0 - c_eff[:, :, None] * self.ctx._one_minus_accent
        return np.clip(res * 255.0, 0.0, 255.0).astype(np.uint8)
