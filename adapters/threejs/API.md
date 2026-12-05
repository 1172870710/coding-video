# Three.js Adapter API (ESM)

零审美偏见底座：原生支持本地缓存的 CC0 外部资产（HDRI / GLB / PBR）、声明式场景装配、相对/绝对时间轴、镜头微震与零脚本一键渲染。

## Exports (`frame-shell.js`)

- `loadLookTokens(url) -> Promise<object>` / `quantizeTime(t, tokens) -> number`
- `createCameraFromTokens(tokens, aspect) -> THREE.PerspectiveCamera | THREE.OrthographicCamera`
- `applyRendererTokens(renderer, scene, tokens) -> { bloom }`
- `bootThreeApp({ buildScene, tokensUrl, timelineUrl, canvas }) -> Promise<{ renderer, scene, camera, tokens, timeline, post, renderAt }>`
  初始化渲染器并挂载 `window.__renderAt(t)`、`window.__codeVideo`（`{ renderer: 'threejs', scene, camera, threeRenderer, tokens, timeline, canvas, THREE }`）与 `hf-seek` 监听；每帧自动更新 `userData.billboard` 朝向。

### Asset Loader (`asset-loader.js` / `frame-shell.js`)

配合 `node tools/fetch-asset.mjs`（对接 Poly Haven / ambientCG CC0 公开 API 与 `scan` 本地扫库）使用，渲染全程纯离线从 `/assets-library/` 加载：

- `resolveAssetRef(ref, kind = 'models', baseUrl) -> Promise<string | { dir, maps }>`
  支持传入 `assets-library/index.json` 键名（如 `"wooden_crate_01"`）或相对/绝对路径。
- `loadHDRI(ref, renderer, { scene, baseUrl, asBackground = false, backgroundBlurriness = 0, backgroundIntensity = 1, environmentIntensity = 1 } = {}) -> Promise<{ envMap, renderTarget, dispose }>`
  用 `RGBELoader` + `PMREMGenerator` 生成真实环境贴图并自动注入 `scene.environment`（可选 `scene.background`）。
- `loadGLB(ref, { baseUrl, targetHeight = null, targetWidth = null, scale = 1, groundY = 0, centerXZ = true, rotateY = 0, castShadow = true, receiveShadow = true, materialOverrides = null, name = null } = {}) -> Promise<{ root, model, animations, mixer, size, setAnimationTime, dispose }>`
  使用 `GLTFLoader` + `DRACOLoader` 加载 `.glb`/`.gltf` 并自动归一化：按目标米制高度/宽度等比缩放、XZ 居中、脚底落 `groundY`，并封装确定性时间驱动的 `setAnimationTime(clipRef, timeSec, { loop, timeScale })` 兼容逐帧渲染与 `--cache`。
- `loadPBRMaterial(refOrMaps, { baseUrl, repeat = [1, 1], color = '#ffffff', roughness = 1, metalness = 0, envMapIntensity = 1, side = THREE.FrontSide } = {}) -> Promise<{ material, textures, dispose }>`
  批量加载并绑定 `map` / `normalMap` / `roughnessMap` / `aoMap`。

### Layout Engine (`layout-engine.js` / `frame-shell.js`)

- `getWorldBox(obj) -> THREE.Box3`
- `placeOnTop(obj, support, { offsetX = 0, offsetZ = 0, gap = 0, align = 'center' } = {}) -> obj`
- `attachTo(obj, host, side = 'front', { gap = 0, offset = [0, 0, 0] } = {}) -> obj`
- `placeOnSlope(obj, slopeOrigin, slopeDeg, distanceAlongSlope = 0, { axis = 'z', gap = 0 } = {}) -> obj`
- `autoFrame(camera, target, { fill = 0.55, marginX = 0.08, yBand = [0.16, 0.72], azimuthDeg = 0, elevationDeg = 12, apply = true } = {}) -> { position, target, distance }`

### Actor Rig (`actor-rig.js` / `frame-shell.js`)

- `createActorRig({ materials, proportions, shading, billboard, facing, idleQuirks, outlineColor, outlineFn, faceRenderer, faceTheme, faceDecor, bodyDecor, lintRole, castShadow, receiveShadow } = {})`
  2.5D 纸片人立片角色与三层无穿模 `setOutfit` / `createCutoutProp`、确定性待机/行走/跳跃/推挤姿态、视线引导（`setEyeLead` / `peekCamera` / `lookAtWorld`）与表面接触对齐（`pinHandsToTarget` / `alignToContact`）。

### Scene Primitives & World Kits (`scene-primitives.js`, `world-kits/` / `frame-shell.js`)

- `extrudeShape`, `createStaircase`, `latheProfile`, `repeatInstanced`, `createProceduralPBR`, `createProceduralEnv`
- `buildTownKit`, `buildOrbitKit`

### Declarative Episode Player & Build CLI (`episode-player.js`, `tools/`)

- `bootEpisode({ episodeUrl, customUrl, canvas } = {})` / `adapters/threejs/player.html?episode=<path>&width=<n>&mode=<film|walkthrough>[&world=<name>]`
  - **时间轴归一化**：`normalizeEpisodeTimeline` 支持 `shots[]` 省略 `start/end` 直接写 `duration`，`callouts[]` 与 `sfx[]` 支持 `shot + offset` 锚定（向后兼容绝对 `start`/`end`/`at`）。
  - **HDRI 与光照气氛**：`episode.environment` 支持 `{ hdri, asBackground, backgroundBlurriness, backgroundIntensity, environmentIntensity, exposure }`（启用 HDRI 且未显式指定 `tone_mapping` 时自动启用 `ACESFilmic`），配合 `episode.lighting` / `episode.background` 定义单集光影与配色气氛。
  - **外部模型列表**：`episode.models[]` 支持声明 `{ id, src, world, targetHeight, targetWidth, scale, groundY, centerXZ, rotateY, position, anchor, offset, rotation, role, visible, animation, materialOverrides }`，按 `shot.modelVisible` / `shot.modelAnim` 帧同步控制，并在坐标解析中支持 `"model:<id>"`。
  - **3D 空间标注**：`episode.callouts[]` 支持 `variant: 'diegetic'`（无边框、吃 Z-buffer 深度遮挡与距离雾，可选底部基准线 `rule`）以及 `'card'|'ink'|'badge'`；`fog: true` 控制是否吃雾。
  - **摄影机原语**：`world`、`camPath`/`targetPath`、`follow`、`rise`/`riseStart`/`riseEnd`、`fovStart`/`fovEnd`、`screenAnchor`/`screenAnchorTarget`/`screenAnchorWeight`、`hitStop`、`timeScale` 与 **`shake`**（数值或 `{ intensity, freq, decay, at }` 确定性衰减微震）。
  - **扩展逃生舱**：`custom.js` 导出 `setup({ THREE, renderer, scene, camera, tokens, episode, world, worlds, anchors, actors, models, width, height, assetLoader, cameraUtils })`（不限行数，可自由承载流体/烟雾 GLSL、模型解体碎裂与后期效果）。
- `node tools/fetch-asset.mjs <search|get|scan|list>`：检索下载 Poly Haven / ambientCG CC0 资产到 `assets-library/` 或扫描本地手工资产入库。
- `node tools/preview-studio.mjs --episode <episode.json|dir> [--port 4173] [--width 540] [--open]`：本地实时精修预览（SSE 热重载、逐帧、倍速、镜头锁定、A-B 循环、自由相机坐标复制）。
- `node tools/build-episode.mjs --episode <episode.json|dir> [--out <mp4>] [--in-video <mp4>] [--audio <wav>] [--source-text <txt> --lang zh|en] [--fps 30] [--width 1080] [--mode film|walkthrough] [--stage all|frames|encode|audio] [--cache] [--cache-dir <dir>] [--skip-lint] [--draft] [--shots <id1,id2>] [--board] [--cpu]`：默认 D3D11 GPU 硬件加速（`--cpu` 回退 SwiftShader），自动完成 `spatial-linter.mjs` 体检 → 逐帧渲染（支持 `--cache` 镜头增量缓存）→ `sfx-library/` + 旁白混音（`-15 LUFS`）→ MP4 与可选 SRT 输出；`--stage audio` 支持 `-c:v copy` 纯音频秒级重混。
