# 代码驱动视频工作区（CodeVideo Workspace）

本工作区专用于**代码驱动视频**（`threejs | canvas | python`），严禁引入 Flow 生视频或旧火柴人引擎假设。

## 按产物缺口自动路由（无需用户点名 Skill）
接到开新片、改画风、试看迭代或出片验收任务时，检查 `projects/<项目>/design/` 终态产物并自动串联加载（仅局部改文案/修 bug 且已有 `look-tokens.json` 时不重跑前置 LookDev；凡涉及构图、运镜、节奏或试看迭代，始终保持 `code-director` 总控视角）：
1. **全片视听总控（最高优先级）** → `code-director`（开新片先做 Step 0 创新发散、画幅/奇观总定调与**引擎自动分流** `threejs | canvas | python` 附 1 句理由随方案一并拍板；`look-tokens.json` PASS 后执行 Phase 1 验世界 `world-spec.json` → Phase 2 稳镜实拍 `timeline/shots.json`；纯 2D 图表片跳过 Phase 1）
2. 缺 `visual-dna.json`（有参考或需定风格）→ `visual-dna-extractor`
3. 缺 `constraints.json` → `anti-slop-director`
4. 缺已 `validate_tokens.py PASS` 的 `look-tokens.json` → `code-video-design-system`（未 `PASS` 禁写场景代码）
5. 已渲染预览 MP4 待审 / 复盘沉淀 → `taste-vault-retro`（3×3 拼板独立盲评、多镜切点核查与双路反哺）
6. `look-tokens.json` 已就绪 → 按 `本期创作.md` 声明的 `renderer: threejs | canvas | python` 只读对应 **1 份** `adapters/<renderer>/API.md` 与 `references/<renderer>-slop.md`（禁读其他渲染器或适配器实现源码）。

## 工作区纪律
- **空间硬门禁与 3D 装配**：3D 默认使用 `layout-engine` 与 `actor-rig` 固定骨架/材质注入；`threejs` / `canvas` 须先过 `tools/spatial-linter.mjs` 全绿才准调视觉模型看截图，仅保留 LookDev 关键帧与成片前 3×3 拼板 2 次高价值验收。
- **项目归类与最小读取**：在制项目放 `projects/<项目名>/`，完结整目录迁入 `projects/_archive/`；各阶段严守 [README.md](README.md) 的标准目录与最小读取白名单矩阵，不跨阶段串读无关文件。
- **淘汰即冷存**：淘汰方案/废稿进 `_archive/drafts/`，淘汰参考与旧版 JSON 进 `_archive/design_history/`，废版预览/拼板进 `_archive/discarded_media/`，冷区未经点名严禁读取或扫描；`adopted/` 定稿只引路径不重读。
- **终态零废话**：`本期创作.md`（≤25 行）、`taste-vault/TASTE.md` 与设计 JSON 只写终态事实，不留修改理由或废案流水账。
- **共享工具与交付**：FFmpeg / ffprobe / Edge / VoiceStudio / Playwright 绝对路径见 `tools/paths.json`；预览用 `tools/media_preview.py`，字幕用 `tools/voice_to_srt.py`；验收通过后立即停止追加 QA。
- **吸取经验不设约束**：复盘、借鉴外部方法或更新 Skill / `TASTE.md` 时，只提炼抽象方法、底层因果与可复用原子技术，严禁把具体风格、案例、色比或单片成功做法固化成未来创作的硬性约束、强制模板或固定选项清单。
- **临时文件**：放 `.codex_work/<任务>/`；已验证经验与组件索引见 `taste-vault/TASTE.md`。
