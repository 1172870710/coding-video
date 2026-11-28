# Canvas 2D Adapter API (ESM)

零审美偏见 2D 画布薄壳，提供安全带计算、确定性颗粒叠层与帧驱动入口。

## Exports

- `loadLookTokens(url) -> Promise<object>` (`token-loader.js` / `frame-shell.js`)
  读取 `design/look-tokens.json`。
- `quantizeTime(t, tokens) -> number` (`token-loader.js` / `frame-shell.js`)
  按 `tokens.motion.step_fps` 量化时间 `t`。
- `getSafeBandPx(tokens, width = 1080, height = 1920) -> { topRatio, bottomRatio, topPx, bottomPx, heightPx, marginXPx, width, height }`
  从 `tokens.safe_area` 计算字幕安全带像素边界（默认 70%–73%）。
- `drawGrainOverlay(ctx, w, h, amount = 0.04, seed = 1) -> void`
  确定性单色颗粒叠层（Mulberry32 伪随机，`amount <= 0` 直接跳过）。
- `bootCanvasApp({ renderFrame, tokensUrl, timelineUrl, canvas }) -> Promise<{ canvas, ctx, tokens, timeline, renderAt }>`
  初始化 2D 画布并挂载 `window.__renderAt(t)` 与 `hf-seek` 监听。
  `renderFrame({ ctx, t, rawTime, width, height, tokens, timeline, shot, safeBand })`。
