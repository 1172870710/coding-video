# Three.js Adapter API (ESM)

零审美偏见薄壳（无内置角色、云海或默认 Bloom）。

## Exports

- `loadLookTokens(url) -> Promise<object>` (`token-loader.js` / `frame-shell.js`)
  读取 `design/look-tokens.json`。
- `quantizeTime(t, tokens) -> number` (`token-loader.js` / `frame-shell.js`)
  按 `tokens.motion.step_fps` 将时间 `t` 量化；未设或 `<= 0` 时原样返回。
- `createCameraFromTokens(tokens, aspect) -> THREE.PerspectiveCamera | THREE.OrthographicCamera`
  读取 `tokens.camera.projection`（`perspective` | `orthographic`）、`fov` / `ortho_scale`、`near`、`far`、`position`、`target`。
- `applyRendererTokens(renderer, scene, tokens) -> { bloom }`
  应用 `tone_mapping`、`exposure`、`palette.bg` 与可选阴影；`bloom.enabled` 默认 `false`。
- `bootThreeApp({ buildScene, tokensUrl, timelineUrl, canvas }) -> Promise<{ renderer, scene, camera, tokens, timeline, post, renderAt }>`
  初始化渲染器并挂载 `window.__renderAt(t)` 与 `hf-seek` 监听。
  `buildScene({ THREE, renderer, scene, camera, tokens, timeline, post, width, height })` 返回 `(qt, meta) => void` 或 `{ update(qt, meta), render?(qt, meta) }`。
