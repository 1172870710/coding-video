# Python Adapter API

纯标准库帧管道（`token_loader.py` / `frame_shell.py`）与 Manim 桥接（`manim_bridge.py`）。

## Exports

- `load_tokens(path) -> dict` (`token_loader.py` / `frame_shell.py`)
  读取 `design/look-tokens.json`。
- `hex_to_rgb(h) -> tuple[int, int, int]`
  将 `#RGB` / `#RRGGBB` / `#RRGGBBAA` 转为 `(r, g, b)`。
- `safe_band_box(tokens, width = 1080, height = 1920) -> dict`
  返回字幕安全带像素边界（`top_px`, `bottom_px`, `height_px`, `margin_x_px` 等）。
- `step_time(t, step_fps) -> float` (`frame_shell.py`)
  按 `step_fps` 对时间做离散量化（`None` 或 `<= 0` 时不量化）。
- `ease(u, name = "linear") -> float`
  支持 `linear`、`in_quad`、`out_quad`、`in_out_quad`、`in_cubic`、`out_cubic`、`in_out_cubic`、`smoothstep`。
- `render_frames_to_mp4(duration, fps, draw_frame_rgb_bytes, out_mp4, ffmpeg_path, width=1080, height=1920, crf=16) -> Path`
  通过 raw RGB24 `stdin` 管道将逐帧回调直出至 FFmpeg 编码为 MP4（回调支持 `(frame_idx, t)` 或 `(t)`）。
- `token_palette(tokens) -> dict[str, str]` (`manim_bridge.py`)
  提取 `tokens["palette"]` 的 `bg` / `fg` / `accent` / `muted` 十六进制色值，缺失时回退干净纸面默认色。
- `safe_band_y_range(tokens, frame_height = 16.0) -> tuple[float, float]` (`manim_bridge.py`)
  将 `safe_band_box` 的归一化纵坐标 `[top_ratio, bottom_ratio]` 映射为 Manim 世界 Y 区间 `(y_bottom, y_top)`（顶边 `+frame_height/2`，底边 `-frame_height/2`）。
- `configure_manim_from_tokens(tokens, width = 1080, height = 1920, fps = 30) -> dict` (`manim_bridge.py`)
  配置 `manim.config`（`pixel_width`、`pixel_height`、`frame_rate`、`frame_height=16.0`、`frame_width=16.0*(width/height)`、`background_color` 覆盖默认黑底），返回含 `palette` 与 `safe_band_y` 的摘要字典。
