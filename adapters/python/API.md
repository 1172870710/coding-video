# Python Adapter API (Pure Stdlib)

纯标准库帧管道与 Token 工具，不依赖第三方渲染器。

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
