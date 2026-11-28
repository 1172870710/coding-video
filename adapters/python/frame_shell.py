"""Pure-stdlib time stepping, easing, and raw RGB24-to-FFmpeg pipe shell."""
from __future__ import annotations

import inspect
import math
import subprocess
from pathlib import Path
from typing import Callable

try:
    from .token_loader import hex_to_rgb, load_tokens, safe_band_box
except ImportError:
    from token_loader import hex_to_rgb, load_tokens, safe_band_box

__all__ = [
    "load_tokens",
    "hex_to_rgb",
    "safe_band_box",
    "step_time",
    "ease",
    "render_frames_to_mp4",
]


def step_time(t: float, step_fps: float | None) -> float:
    """Quantize time t to step_fps increments when step_fps > 0."""
    raw = max(0.0, float(t))
    if step_fps is not None and step_fps > 0:
        return math.floor(raw * float(step_fps) + 1e-9) / float(step_fps)
    return raw


def ease(u: float, name: str = "linear") -> float:
    """Evaluate normalized easing function on u clamped to [0.0, 1.0]."""
    x = max(0.0, min(1.0, float(u)))
    key = str(name).strip().lower()
    if key == "linear":
        return x
    if key == "in_quad":
        return x * x
    if key == "out_quad":
        return 1.0 - (1.0 - x) ** 2
    if key == "in_out_quad":
        return 2.0 * x * x if x < 0.5 else 1.0 - ((-2.0 * x + 2.0) ** 2) / 2.0
    if key == "in_cubic":
        return x * x * x
    if key == "out_cubic":
        return 1.0 - (1.0 - x) ** 3
    if key == "in_out_cubic":
        return 4.0 * x * x * x if x < 0.5 else 1.0 - ((-2.0 * x + 2.0) ** 3) / 2.0
    if key == "smoothstep":
        return x * x * (3.0 - 2.0 * x)
    raise ValueError(f"Unsupported easing name: {name!r}")


def _call_frame_fn(
    draw_frame_rgb_bytes: Callable[..., bytes], frame_idx: int, t: float
) -> bytes:
    sig = inspect.signature(draw_frame_rgb_bytes)
    positional = [
        p
        for p in sig.parameters.values()
        if p.kind in (p.POSITIONAL_ONLY, p.POSITIONAL_OR_KEYWORD)
    ]
    has_varargs = any(p.kind == p.VAR_POSITIONAL for p in sig.parameters.values())
    if has_varargs or len(positional) >= 2:
        return draw_frame_rgb_bytes(frame_idx, t)
    return draw_frame_rgb_bytes(t)


def render_frames_to_mp4(
    duration: float,
    fps: int | float,
    draw_frame_rgb_bytes: Callable[..., bytes],
    out_mp4: str | Path,
    ffmpeg_path: str | Path,
    width: int = 1080,
    height: int = 1920,
    crf: int = 16,
) -> Path:
    """Pipe raw RGB24 frames generated per frame directly to FFmpeg stdin."""
    if duration <= 0 or fps <= 0:
        raise ValueError("duration and fps must be > 0")
    out_path = Path(out_mp4)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    total_frames = max(1, int(round(float(duration) * float(fps))))
    expected_bytes = int(width) * int(height) * 3

    cmd = [
        str(ffmpeg_path),
        "-y",
        "-f",
        "rawvideo",
        "-vcodec",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{int(width)}x{int(height)}",
        "-r",
        str(fps),
        "-i",
        "-",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-crf",
        str(crf),
        "-movflags",
        "+faststart",
        str(out_path),
    ]

    proc = subprocess.Popen(
        cmd,
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    assert proc.stdin is not None
    try:
        for idx in range(total_frames):
            t = idx / float(fps)
            frame_bytes = _call_frame_fn(draw_frame_rgb_bytes, idx, t)
            if len(frame_bytes) != expected_bytes:
                raise ValueError(
                    f"Frame {idx} byte length {len(frame_bytes)} != expected {expected_bytes} ({width}x{height}x3)"
                )
            proc.stdin.write(frame_bytes)
        proc.stdin.close()
    except Exception:
        if proc.stdin and not proc.stdin.closed:
            proc.stdin.close()
        proc.kill()
        proc.wait()
        raise

    stderr_bytes = proc.stderr.read() if proc.stderr else b""
    returncode = proc.wait()
    if returncode != 0:
        err = stderr_bytes.decode("utf-8", errors="replace")
        raise RuntimeError(f"FFmpeg exited with code {returncode}:\n{err}")
    return out_path
