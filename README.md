# 代码驱动视频工作区规范（CodeVideo）

按需读取文档，核心原则：**项目热/冷分区、淘汰即冷存、共享本地 CC0 资产缓存、按任务最小白名单读取**。

## 一、工作区共享缓存与项目归类

- `assets-library/`：跨集共享的离线 CC0 3D 资产缓存（`hdri/`、`textures/`、`models/` + `index.json`），由 `tools/fetch-asset.mjs` 维护（手动放入的 Kenney / Quaternius / Mixamo GLB 运行 `node tools/fetch-asset.mjs scan` 自动入库）。
- `sfx-library/`：跨集共享音效库（`index.json`）。
- `projects/<项目名>/`：仅放在制项目，保持极少数量。
- `projects/_archive/<项目名>/`：整片交付完结后整目录迁入，作为冷区默认禁读。

## 二、单项目热 / 冷标准目录

```text
projects/<项目名>/
├── 本期创作.md              # ≤25 行终态卡（含 renderer 与资产路径）
├── adopted/                 # 【热区·定稿 LOCKED】story.md / audio/ / subtitles/（只引路径不重读）
├── design/                  # 【热区·可选世界拓扑】world-spec.json
├── timeline/                # 【热区·时间基】shots.json / voice-plan.json
├── episode.json             # 【热区·声明式总装】environment / lighting / models / actors / callouts / sfx / shots
├── custom.js                # 【热区·Hero 特效】物理模拟 / 着色器 / 破坏解体
├── delivery/                # 【交付区】最终 MP4 + 外置 SRT
└── _archive/                # 【冷区·默认禁读】淘汰即刻移入
    ├── drafts/              # 淘汰的故事方案、旧分镜与过程讨论
    ├── design_history/      # 淘汰参数或旧版资产配置
    └── discarded_media/     # 废版预览 MP4、废帧与旧拼板
```

## 三、3 个“定版即冷存”硬触发点

1. **剧本定稿** → 淘汰方案、头脑风暴废稿立刻移入 `_archive/drafts/`。
2. **新预览渲染完成** → 旧版废预览 MP4 与旧拼板立刻移入 `_archive/discarded_media/`。
3. **整片验收交付** → 整个项目目录迁入 `projects/_archive/<项目名>/`。

## 四、4 类任务最小读取解耦矩阵

| 任务切片 | 允许读取（最小白名单） | 禁止读取 |
| :--- | :--- | :--- |
| **编剧 / 改故事** | `本期创作.md` + `adopted/story.md` | `custom.js`、`adapters/`、`_archive/` |
| **拉取 CC0 资产 / 写渲染装配** | `本期创作.md` + `timeline/` + `assets-library/index.json` + 对应 1 份 `API.md` | `adapters/` 源码、`_archive/` |
| **拼板视觉验收** | 3×3 拼板 + `taste-vault-retro/SKILL.md` | `custom.js` 代码、`adopted/story.md` |
| **配音 / 字幕 / 混音** | `本期创作.md` + `timeline/` + `adopted/audio/` + `adopted/subtitles/` | `custom.js`、`assets-library/`、`_archive/` |
