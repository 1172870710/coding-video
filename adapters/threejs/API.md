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
  初始化渲染器并挂载 `window.__renderAt(t)`、`window.__codeVideo`（`{ renderer: 'threejs', scene, camera, threeRenderer, tokens, timeline, canvas, THREE }`）与 `hf-seek` 监听。
  `buildScene({ THREE, renderer, scene, camera, tokens, timeline, post, width, height })` 返回 `(qt, meta) => void` 或 `{ update(qt, meta), render?(qt, meta) }`。

### Layout Engine (`layout-engine.js` / `frame-shell.js`)

- `getWorldBox(obj) -> THREE.Box3`
  更新世界矩阵并返回 `obj` 的世界坐标包围盒（传入 `Box3` 时返回克隆）。
- `placeOnTop(obj, support, { offsetX = 0, offsetZ = 0, gap = 0, align = 'center' } = {}) -> obj`
  将 `obj` 底部放到 `support` 顶部之上（可选居中对齐、`offsetX`/`offsetZ` 与 `gap`）。
- `attachTo(obj, host, side = 'front', { gap = 0, offset = [0, 0, 0] } = {}) -> obj`
  按 `side`（`front` | `back` | `left` | `right` | `top` | `bottom`）将 `obj` 贴合到 `host` 外侧。
- `placeOnSlope(obj, slopeOrigin, slopeDeg, distanceAlongSlope = 0, { axis = 'z', gap = 0 } = {}) -> obj`
  沿指定轴向（`z` | `x`）斜坡角度 `slopeDeg` 与坡面距离将 `obj` 倾斜并贴合到坡面法向之上。
- `autoFrame(camera, target, { fill = 0.55, marginX = 0.08, yBand = [0.16, 0.72], azimuthDeg = 0, elevationDeg = 12, apply = true } = {}) -> { position, target, distance }`
  按 `target`（`Object3D`、`Box3` 或其数组）与视角参数计算/应用透视或正交相机机位，将主体收进纵向区间 `yBand` 与横向留白 `marginX` 内。

### Actor Rig (`actor-rig.js` / `frame-shell.js`)

- `createActorRig({ materials = {}, proportions = {}, outlineFn = null, lintRole = 'hero', castShadow = true, receiveShadow = true } = {}) -> { root, joints, sockets, proportions, setPose, setMaterial, resetPose }`
  创建带层级骨骼的胶囊体角色：`root` 预设 `userData.lintRole`；`joints` 含 `pelvis`、`torso`、`head`、`armL`、`armR`、`legL`、`legR`；`sockets` 含 `head`、`handL`、`handR`。
  - `materials`：单材质或 `{ body, head, limb, accent }`（支持 `THREE.Material` 或标准材质参数对象）；`outlineFn(mesh, slot)` 可用于外挂描边。
  - `setPose(name = 'idle', t = 0, opts = {})`：内置 `idle`、`walk`、`jump`、`nod`、`point`、`squash`（支持 `amplitude`、`speed`、`progress`、`hand`、`amount`）。
  - `setMaterial(newMaterials = {})` / `resetPose()`：运行时切换材质或复位关节姿态。
