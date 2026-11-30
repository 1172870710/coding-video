# 代码驱动视频工作区规范（CodeVideo）

按需读取文档，核心原则：**项目热/冷分区、淘汰即冷存、按任务最小白名单读取**。

## 一、项目级归类（两区隔离）

- `projects/<项目名>/`：仅放在制项目，保持极少数量，避免扫目录产生噪音。
- `projects/_archive/<项目名>/`：整片交付完结后整目录迁入，作为冷区默认禁读。

## 二、单项目热 / 冷标准目录

```text
projects/<项目名>/
├── 本期创作.md              # ≤25 行终态卡（含 renderer 与资产路径）
├── adopted/                 # 【热区·定稿 LOCKED】story.md / audio/ / subtitles/（只引路径不重读）
├── design/                  # 【热区·单向契约】visual-dna.json / constraints.json / look-tokens.json / world-spec.json
├── timeline/                # 【热区·时间基】shots.json / voice-plan.json
├── src/                     # 【热区·渲染源码】当前生效代码
├── delivery/                # 【交付区】最终 MP4 + 外置 SRT
└── _archive/                # 【冷区·默认禁读】淘汰即刻移入
    ├── drafts/              # 淘汰的故事方案、旧分镜与过程讨论
    ├── design_history/      # 淘汰的参考图与旧版 JSON
    └── discarded_media/     # 废版预览 MP4、废帧与旧拼板
```

## 三、4 个“定版即冷存”硬触发点

1. **剧本定稿** → 淘汰方案、头脑风暴废稿立刻移入 `_archive/drafts/`。
2. **`look-tokens.json` 校验 `PASS`** → 淘汰参考图与旧版参数移入 `_archive/design_history/`。
3. **新预览渲染完成** → 旧版废预览 MP4 与旧拼板立刻移入 `_archive/discarded_media/`。
4. **整片验收交付** → 整个项目目录迁入 `projects/_archive/<项目名>/`。

## 四、5 类任务最小读取解耦矩阵

| 任务切片 | 允许读取（最小白名单） | 禁止读取 |
| :--- | :--- | :--- |
| **编剧 / 改故事** | `本期创作.md` + `adopted/story.md` | `design/`、`src/`、`adapters/`、`_archive/` |
| **抽 DNA / 定约束 / 算 Token** | 仅上一环 1 个 JSON + 对应 Skill | 原图（算 Token 时）、剧本全文、`src/`、`_archive/` |
| **写 / 调渲染代码** | `本期创作.md` + `design/look-tokens.json` + `timeline/` + 对应 1 份 `API.md` | 原图、`visual-dna.json`、`adapters/` 源码、`_archive/` |
| **盲评视觉验收** | 3×3 拼板 + `design/constraints.json` + `critique-rubric.md` | `src/` 代码、`adopted/story.md`、调试历史 |
| **配音 / 字幕 / 混音** | `本期创作.md` + `timeline/` + `adopted/audio/` + `adopted/subtitles/` | `src/`、`design/`、`_archive/` |
