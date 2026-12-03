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
  初始化渲染器并挂载 `window.__renderAt(t)`、`window.__codeVideo`（`{ renderer: 'threejs', scene, camera, threeRenderer, tokens, timeline, canvas, THREE }`）与 `hf-seek` 监听；每帧自动更新 `userData.billboard` 纸片人朝向。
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

- `createActorRig({ materials = {}, proportions = {}, shading = 'lit', billboard = true, facing = 1, idleQuirks = true, outlineColor = null, outlineFn = null, faceRenderer = null, faceTheme = {}, faceDecor = null, bodyDecor = null, lintRole = 'hero', castShadow = true, receiveShadow = false } = {}) -> { root, joints, sockets, proportions, setPose, blendPose, setMotionTrack, applyInertia, dampedSpring, setLimb, setExpression, setExpressionTrack, setGaze, setEyeLead, peekCamera, lookAtWorld, pinHandsToTarget, alignToContact, setFacing, setFaceTheme, setMaterial, setOutfit, faceCamera, resetPose, dispose }`
  创建 **Grokbot × 纪念碑谷 极简几何潮玩风** 2.5D 纸片人立片角色（默认 `#ffffff` 无描边微高亮雪白圆盘头 `emissiveIntensity: 0.34`、上窄下宽几何梯形小斗篷身躯、无手套圆笔收尾细长单曲线四肢）：
  - `root` 预设 `userData.lintRole` 与 `userData.billboard`，`faceCamera(camera)` 仅绕 Y 轴转向镜头（脚底严格落在局部 `y = 0`，配套 `customDepthMaterial` 投射真实 3D 纸片剪影阴影）。
  - `joints` 含 `billboard`、`facing`、`body`（斗篷曲线四肢立片）、`head`（独立前置头部立片）；`setFacing(1 | -1)` 支持左右镜像翻面。
  - `sockets` 含 6 挂点：`headTop`（`z = +0.032`，兼容别名 `head`）、`face`、`chest`、`back`（`z = -0.028`）、`handL`、`handR`；`chest`/`back` 自动同步躯干倾角 `-torsoTilt`，`handL`/`handR` 自动对齐手腕贝塞尔末段切线角（局部 `+X` 朝向肢端切线）。
  - `setOutfit(outfit = null, { disposeReplaced = true } = {})` 与 `createCutoutProp(drawFn, { width, height, canvasSize, anchor, offset, shading, roughness, emissiveIntensity, castShadow, receiveShadow, name } = {})`：3 层无穿模换装接口——`outfit.materials` 切换底色/粗糙度；`outfit.faceDecor(ctx, state, proj, w, h)` 复用球面 `proj(lon, lat)` 在头部圆盘画眼镜/护目镜/胡子；`outfit.bodyDecor(ctx, tw, th, info)` 在梯形斗篷裁剪区内随压扁/拖曳绘制领带/背带/胸徽；`outfit.sockets` 在替换或传 `null` 清空时自动卸载并释放旧挂件。`createCutoutProp` 生成与角色同款剪影投影管线（带 `customDepthMaterial`）的 2.5D 帽子/背包立片，`anchor` 支持 `[ax, ay]` 或 `'center' | 'bottom' | 'top' | 'left' | 'right'`。
  - `materials` / `shading`：单色/单材质或 6 槽 `{ head, torso, pelvis, limb, extremity, accent }`（`torso` 兼容别名 `body`，仅当显式传入不同 `pelvis` 色时才裁出下摆撞色），支持 `'lit'` 与 `'flat'`。
  - `setExpression(name = 'neutral', { blink = 0, lookX, lookY, ink } = {})`、`setExpressionTrack(t, segments)`（切表情瞬时眨眼遮罩 `blinkMask = 0.09s` 防止表情硬闪）与 `setGaze(lookX = 0, lookY = 0)`：在无描边雪白圆头上以虚拟 3D 球面投影渲染干练几何五官（竖胶囊眼、极细弯弧嘴、一字眉，无腮红与动漫高光），内置 `neutral`、`happy`、`amazed`、`effort`、`thinking`、`sad`。
  - 视线机灵动作：`setEyeLead(t, { triggerAt, lead = 0.15, snap = 0.08, bodyDuration = 0.25, from, to }) -> { bodyProgress, lookX, lookY }`、`peekCamera(t, { at, hold = 0.5, transition = 0.10, workGaze, cameraGaze, expression, workExpression })`、`lookAtWorld(worldTarget, camera)`。
  - 物理动画、表面接触与平滑融合：`setPose(name, t, opts)` 内置 `idle`（含确定性待机小癖好 `idleQuirks`）、位移驱动防滑步 `walk`（支持 `distance` 与 `strideLength`，支撑脚锁地 + 摆动脚轻抬重落 + 落脚 Contact dip）、5 拍物理 `jump`（下蹲蓄力→爆发伸展→滞空→落地吸震→弹簧回正）、4 拍重心 `push`（双脚蹬实→压低重心→发力微颤→卸力回弹）等；`blendPose` 与 `setMotionTrack`（默认 `transition = 0.42s`）采用 S 曲线 + 三通道动力链错拍 + 换重心微沉与手臂外弧；`applyInertia` 叠加基于速度/加速度及解析阻尼弹簧（`dampedSpring`）的起步前倾、急停后仰与斗篷拖曳；`pinHandsToTarget(worldContact, { camera, weight, hand, spreadY, bend, adjustTilt })` 与 `alignToContact(worldContact, { idealDist, minDist, maxDist, weight })` 把手臂曲线末端直接钉死在 3D 物体表面接触点并反推防穿模/拉断站位。`setLimb(limbName, ctrl, end)` 可手调单条曲线。

### Scene Primitives (`scene-primitives.js` / `frame-shell.js`)

零审美偏置的通用程序化几何、质感纹理与环境光照基元，不内置预设风格，均从 `frame-shell.js` 重导出：

- `extrudeShape(points2D, depth = 0.5, { bevel = true, bevelThickness = 0.02, bevelSize = 0.02, bevelSegments = 2, curveSegments = 12, holes = [], centerZ = true, ground = false, material, castShadow = true, receiveShadow = true } = {})`：从 2D 轮廓与可选孔洞挤出带倒角的 3D Mesh。
- `createStaircase({ steps = 6, width = 1.6, rise = 0.16, run = 0.28, solid = true, imperfection = 0, seed = 1, material, castShadow = true, receiveShadow = true } = {})`：沿 `+Y/+Z` 生成参数化阶梯组（`solid` 实心底座或悬浮踏板，支持确定性微扰动 `imperfection`）。
- `latheProfile(points2D, { segments = 24, phiStart = 0, phiLength = Math.PI * 2, ground = true, material, castShadow = true, receiveShadow = true } = {})`：围绕 Y 轴旋转 `[r, y]` 轮廓点生成器皿/柱体/构件。
- `repeatInstanced(geometry, material, count, matrixFn, { colorFn = null, imperfection = 0, seed = 1, castShadow = true, receiveShadow = true } = {})`：基于确定性随机种子生成柱列/栏杆/螺栓阵等 `InstancedMesh`。
- `createProceduralPBR({ kind = 'paper', size = 256, scale = 8, contrast = 0.5, seed = 1, roughnessRange = [0.68, 0.92], bumpScale = 0.025, grid = [6, 6], repeat = [1, 1] } = {})`：生成无缝周期的 `map` / `roughnessMap` / `bumpMap`（支持 `'paper' | 'fbm' | 'brushed' | 'grid'`），返回 `{ map, roughnessMap, bumpMap, roughness: 1, bumpScale, materialParams, dispose }`。
- `createProceduralEnv(renderer, { sky = '#dce8f5', horizon = '#f4efe6', ground = '#8c8376', sunColor = '#fff7e8', sunIntensity = 2.4, studioPanels = true } = {})`：通过 `PMREMGenerator` 离屏生成轻量级 IBL `envMap` 供 `scene.environment` 使用，返回 `{ envMap, renderTarget, dispose }`。

### World Kits (`world-kits/` / `frame-shell.js`)

可由各期 `look-tokens.json` 注入材质的 3 层完整场所套件（不锁定具体美术风格，自带确定性几何与清理函数），均从 `frame-shell.js` 重导出：

- `buildTownKit({ materials = {}, seed = 1, plazaRadius = 6.0, innerCount = 8, outerCount = 18, treeCount = 44, rockCount = 22, hasLandmark = true, hasFountain = true, lampCount = 6, clearAxisDeg = 180 } = {}) -> { group, anchors: { plazaCenter, heroSpot, plazaSurface, landmark }, dispose }`：生成三层完整地面小镇（高对比石板广场+路缘石+台阶+喷泉+路灯 + 沿街商铺/双层民居+钟楼地标 + 连续山谷地形/道路/外圈树林山石，保留 `clearAxisDeg` 清洁剪影轴）。支持注入 `materials` 槽：`ground`、`plaza`、`curb`、`road`、`walls`（支持数组轮换）、`roofs`（支持数组轮换）、`trim`、`window`、`accent`、`foliage`、`trunk`、`stone`、`water`、`lantern`、`clockDial`。
- `buildOrbitKit({ materials = {}, seed = 1, hasStation = true, hasEarth = true, cloudCount = 18, starCount = 240, stationOffset = [-2.4, 0.2, -1.2] } = {}) -> { group, anchors: { evaDeck, heroSpot, airlock, stationCenter, earthTop }, dispose }`：生成三层轨道空间站环境（前景 EVA 作业平台+护栏 + 空间站柱舱/对接节点/舷窗/开放桁架/成对太阳能帆板 + 弧面地球陆海与大气边缘晕+云团+深空星野）。支持注入 `materials` 槽：`hull`、`hullDark`、`deck`、`truss`、`solar`、`accent`、`glass`、`earthOcean`、`earthLand`、`atmosphere`、`cloud`。

### Declarative Episode Player & 0-Token Build CLI

- `bootEpisode({ episodeUrl, customUrl, canvas } = {})`（`episode-player.js` / `frame-shell.js`）与通用入口 `adapters/threejs/player.html?episode=<path>&width=<n>&mode=<film|walkthrough>[&world=<name>]`（另提供交互精修壳 `adapters/threejs/preview.html`）：读取声明式 `episode.json`（通过 `normalizeEpisodeTimeline` 自动归一化相对/绝对时间轴：`shots[]` 支持省略 `start/end` 直接写 `duration`，`callouts[]` 与 `sfx[]` 支持 `shot + offset` 锚定，向后兼容绝对 `start`/`end`/`at`）自动装配 `style` 预设（如 `"watercolor_hd2d"` 指向 `style-library/<name>.json`）、`tokens`（URL 或内联对象 + `tokensOverride`）、三点/IBL 光照、单世界 `world` 或多世界 `worlds: { a: {...}, b: {...} }`（支持 `kit: 'town'|'orbit'` 或声明式 3 层 `layers: { backdrop, terrain, scatter, anchors }`，由 `shot.world` 自动切换）、`actor-rig` 角色、声明式 3D 空间 `callouts[]`（支持 `variant: 'card'|'ink'|'badge'`、`attach`、`start/end` 与 0.22s 平滑进出）及稳镜样条分镜，并通过可选 `custom.js`（导出 `setup({ THREE, renderer, scene, camera, tokens, episode, world, worlds, anchors, actors, width, height, cameraUtils })` 返回 `(qt, meta)` 或 `{ update, dispose }`）挂载本片专属物理奇观；加 `?mode=walkthrough` 自动生成 4 角度自由漫游镜头（多世界自动顺序漫游，或 `?world=<name>` 单独漫游）。
- `shots[]` 通用摄影机与时间控制原语（对任何调度方向通用，均从 `frame-shell.js` 导出 `aimAtScreenPoint` / `evaluateShotTime`）：`world`（切换多世界并同步切换背景/雾效/锚点）；`camPath` / `targetPath`（多点 `CatmullRomCurve3` 样条轨道，坐标支持 `"actor:<id>"` / `"object:<name>"` / anchor）；`follow`（`"actor:<id>"` | `"object:<name>"` | `{ target, space: 'world' | 'local' }` 相对跟拍）；`rise` / `riseStart` / `riseEnd`（竖屏移轴抬升）与 `fovStart` / `fovEnd`（动态变焦）；`screenAnchor` / `screenAnchorTarget` / `screenAnchorWeight`（切镜视线锚定）；`hitStop`（`{ at, duration }` 或数组顿帧）与 `timeScale`（数值或 `{ from, to, scale }` 局部慢放）。
- `node tools/build-episode.mjs --episode <episode.json|dir> [--out <mp4>] [--in-video <mp4>] [--audio <wav>] [--source-text <txt> --lang zh|en] [--fps 30] [--width 1080] [--mode film|walkthrough] [--stage all|frames|encode|audio] [--frames-dir <dir>] [--keep-frames] [--cache] [--no-cache] [--cache-dir <dir>] [--skip-lint] [--draft] [--shots <id1,id2>] [--board]`：0-Token 一键本地生产线，串联 `spatial-linter.mjs` 体检 → Playwright + SwiftShader 逐帧渲染 → 按 `episode.sfx[]`（`{ clip, at | shot+offset, gain, duration, loop }`，自动查 `sfx-library/index.json`）与可选 `--audio` 旁白执行 FFmpeg 48kHz 自动混音及 `-15 LUFS` 响度均衡 → H.264/AAC MP4 封装 → 可选 `voice_to_srt.py` 对齐字幕（返工提速：`--draft` 默认 540w@15fps；`--shots` 单独切片精修；`--cache` 启用镜头级增量视频缓存与整数帧无损拼接；`--stage audio` 以 `-c:v copy` 纯音频重混；默认不生成 3×3 拼板，传入 `--board` 按需开启；`--stage frames` / `encode` 支持拆两步执行）。
- `node tools/preview-studio.mjs --episode <episode.json|dir> [--port 4173] [--width 540] [--open]`：本地 60fps 实时精修预览器（播放/暂停/逐帧/倍速、镜头锁定循环、A-B 循环、自由相机抓坐标一键复制、`/__events` SSE 监听 `episode.json` / 模块改动并保持时间轴状态热重载）。
