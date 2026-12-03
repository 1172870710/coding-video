# 代码驱动视频工作区（CodeVideo Workspace）

本工作区专用于**代码驱动视频**（`threejs | canvas | python`），严禁引入 Flow 生视频或旧火柴人引擎假设。

## 3 步零脚本工厂默认流程（Three.js Fast-Track）
开新片默认按以下 3 步闭环推进（严禁每集手写重复的构建/配音/混音脚本）：
1. **导演一次性定稿**：`code-director` 统筹故事、节奏、镜头调度（先定清景别切换、纵深动线、跟拍/视线锚定与防站桩铁律，不依赖事后看拼板纠偏）；
2. **Audio-First 配音定轴**：`voicestudio-narration` 先出旁白母带与精确时间码作为后续分镜时间基；
3. **声明式装配 + 一键成片**：只产出 `episode.json`（支持相对时长 `duration` 与 `shot + offset` 锚点，引用 `style-library/` 风格包 + `worlds` / `world.layers` / `world-kits` + `callouts[]` + `sfx[]` + 相机原语，按需附 ≤100 行 `custom.js` 逃生舱），局部高频精修用 `node tools/preview-studio.mjs` 本地实时预览，导出成片运行 `node tools/build-episode.mjs`（支持 `--cache` 镜头级增量缓存与 `--stage audio` 纯音频秒级重混）自动完成 `spatial-linter.mjs` 体检 → 渲染 → `sfx-library/` 自动贴帧混音（`-15 LUFS`）→ MP4 与可选 SRT 输出；默认不生成也不强制看 3×3 拼板（除非用户要求或传入 `--board`），直接交付 MP4。

## 按产物缺口路由（仅特例触发前置 LookDev）
- **发明全新风格（不在 `style-library/` 内）**：缺 `visual-dna.json` → `visual-dna-extractor`；缺 `constraints.json` → `anti-slop-director`；缺已 `validate_tokens.py PASS` 的 `look-tokens.json` → `code-video-design-system`；若直接引用 `style-library/*.json`（如 `"style": "watercolor_hd2d"`），**跳过上述前置 LookDev，零额外 Token 直接开拍**。
- **按渲染器最小读取**：确定 `renderer: threejs | canvas | python` 后，只读对应 **1 份** `adapters/<renderer>/API.md` 与 `references/<renderer>-slop.md`（禁读其他渲染器或适配器源码）。
- **需复盘或用户要求验拼板时** → `taste-vault-retro`（`--board` 出 3×3 拼板直接验收，不派子 Agent）。

## 工作区纪律
- **空间硬门禁与 3D 装配**：3D 场景默认优先复用 `style-library/`、`world-kits`（`buildTownKit` / `buildOrbitKit`）、`world.layers` 3 层环境组装器、`layout-engine`、`scene-primitives` 与 `actor-rig`（2.5D 立片骨架 + `setOutfit`/`createCutoutProp`，均从 `frame-shell.js` 导出）；`threejs` / `canvas` 渲染产物须先过 `tools/spatial-linter.mjs` 全绿。
- **项目归类与最小读取**：在制项目放 `projects/<项目名>/`，完结整目录迁入 `projects/_archive/`；各阶段严守 [README.md](README.md) 的标准目录与最小读取白名单矩阵，不跨阶段串读无关文件。
- **淘汰即冷存**：淘汰方案/废稿进 `_archive/drafts/`，淘汰参考与旧版 JSON 进 `_archive/design_history/`，废版预览/拼板进 `_archive/discarded_media/`，冷区未经点名严禁读取或扫描；`adopted/` 定稿只引路径不重读。
- **终态零废话**：`本期创作.md`（≤25 行）、`taste-vault/TASTE.md` 与设计 JSON 只写终态事实，不留修改理由或废案流水账。
- **共享工具与交付**：FFmpeg / ffprobe / Edge / VoiceStudio / Playwright 绝对路径见 `tools/paths.json`；默认 `sfx-library/` 涵盖常见拟音，遇特殊音效按需 `sound` 检索并顺手归档入库；字幕对齐用 `tools/voice_to_srt.py`；交付后立即停止追加 QA。
- **吸取经验不设约束**：复盘、借鉴外部方法或更新 Skill / `TASTE.md` 时，只提炼抽象方法、底层因果与可复用原子技术，严禁把具体风格、案例、色比或单片成功做法固化成未来创作的硬性约束、强制模板或固定选项清单。
- **临时文件**：放 `.codex_work/<任务>/`；已验证经验与组件索引见 `taste-vault/TASTE.md`。
