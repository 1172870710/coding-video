---
name: taste-vault-retro
description: "MUST USE 每次渲染出预览 MP4/拼板后自动衔接，或当用户说“看看效果/验收/盲评/复盘/把这套效果或 Shader 存下来”时自动加载：先出 3×3 拼板再派零历史独立子 Agent 盲评 ≤150 字，未过修代码，PASS 后双路反哺 slop 库/校验器与 taste-vault。"
---

# Taste Vault Retro · 零历史盲评与双路反哺

本 Skill 负责用**无创作历史偏见的盲评**校验成片，并将教训与神级组件沉淀回工作区。

## 一、Zero-History Critic（3×3 拼板独立验收）
1. **生成 3×3 关键帧拼板**：
   ```bash
   python tools/media_preview.py video <rendered.mp4> --frames 9 --cols 3
   ```
2. **派发独立盲评子 Agent（铁律隔离）**：
   - 仅传入以下 **3 项**：① 3×3 拼板图路径、② `design/constraints.json`、③ `references/critique-rubric.md`。
   - **严禁传入**：场景代码、Token 推导理由、调试过程或任何解释性历史。
   - 要求子 Agent 按 `references/critique-rubric.md` 仅回传 **≤150 字毒舌缺陷清单**（或 `PASS`）。
3. 盲评未 `PASS` 时，按缺陷清单回修场景或 Token 后重新渲染并复验；`PASS` 后立即停止追加 QA。

## 二、双路反哺（Dual-Path Feedback）
1. **防呆反哺（治毛病）**：
   - 将本片暴露的新增廉价套路写回 `anti-slop-director/references/<renderer>-slop.md`（1 条精炼规则）。
   - 若属可量化参数踩雷，补充进 `code-video-design-system/scripts/validate_tokens.py`。
2. **资产沉淀（存精华，仅限 Critic PASS 后）**：
   - 剥离项目耦合、改为读取 `look-tokens.json` 参数后，将可复用神级代码片段存入 `taste-vault/snippets/<renderer>/`。
   - 在 `taste-vault/TASTE.md` 登记 **1 行** 实证法则或组件索引，严禁写入废话流水账。
