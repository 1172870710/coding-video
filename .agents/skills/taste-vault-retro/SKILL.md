---
name: taste-vault-retro
description: "成片复盘与验收：需要看 3×3 拼板验收或沉淀可复用组件时加载。"
---

# Taste Vault Retro

## 流程与确认节点

1. **生成拼板**：`python tools/media_preview.py video <rendered.mp4> --frames 9 --cols 3`（多镜快剪片按需抽查切点前后帧）。
2. **直接审片（不开子 Agent）**：对照视觉概念锚点直接判 `PASS` 或 `REWORK`（含带帧号的具体修改项，≤150 字）。
3. **闭环止损**：未过则回修重渲；`PASS` 后立即停止追加 QA，按需进入反哺。

## 审片概念维度

- **层级与反差**：主次视觉、明度对比与空间层次清晰。
- **节奏推进**：跨帧有真实构图与状态演进，无穿模、脱节或机械重复。
- **构图与安全带**：竖屏字幕安全区干净清晰，不遮挡核心主体。

## 必要规则（双路反哺）

- **吸取经验不设约束**：仅将通用技术硬伤固化进 `tools/spatial-linter.mjs` 或 `code-director`，不把单片风格写成跨项目禁令。
- **资产沉淀（仅限 PASS 后）**：剥离项目耦合后存入 `taste-vault/snippets/<renderer>/`，在 `taste-vault/TASTE.md` 登记 1 行索引。
