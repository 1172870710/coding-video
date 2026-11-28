---
name: visual-dna-extractor
description: "MUST USE 当用户发来参考图/电影截图/海报/参考视频，或要求“定画风/抽风格/视觉探索/去AI味破冰”且项目缺少 design/visual-dna.json 时自动加载：有图抽 5 维 DNA 做正交重组；无图用抽象发散镜片完全自由跨界发散，并直接代码实渲 4–6 格 2×3 Style Probe 真图拼板盲选，严禁先吐长篇文字美术提案。"
---

# Visual DNA Extractor · 视觉提取与开放式实渲试片

本 Skill **100% 渲染器无关**，严禁直接编写最终业务场景，也禁止先吐长篇文字美术提案。

## Mode A：有参考图 / 视频（结构逆向 + 正交重组）
1. **低耗预览**：先用 `python tools/media_preview.py image <ref>` 或 `video <ref.mp4> --frames 9 --cols 3` 压缩看图。
2. **提取 5 维 DNA**（按参考真实分布提取，不套用固定模板）：
   - `value_and_chroma`：明暗基调、前景/中景/背景明度阶梯与色彩主次占比。
   - `material_and_medium`：物理媒介触感、粗糙度倾向与禁止材质。
   - `camera_identity`：正交或透视倾向、留白呼吸比例与运镜克制性。
   - `temporal_cadence`：拍数顿挫、停拍节奏与动势缓动气质。
   - `information_grid`：版面栅格与强制锁定的 **70%–73% 纵向字幕安全带**。
3. **正交重组**：提供 2 份参考时强制拆分维度重组；仅有 1 份参考时须声明至少 1 处媒介或结构变奏，严禁 1:1 像素照抄。

## Mode B：无参考图 / 开放发散 Style Probe 盲选
1. **自由跨界发散**：按需读 `references/divergence-lenses.md`，临场构思 4–6 个基于完全不同视觉/物理机制的方向（发散期不预扣审美硬禁令，禁止换皮伪变体，禁止复用本片或上轮已出现机制）。
2. **单帧实渲 `2×3` 试片拼板**：选剧本最核心的 **1 个静止瞬间**，用当前 `renderer` 极简代码实渲 4–6 张单帧至 `.codex_work/<项目>_probes/`，再用 `python tools/media_preview.py grid ... --cols 3 --tile-w 480` 拼成 1 张图交用户盲选、拆骨混血或换镜片再发散。
3. **收敛抛光与冷存反哺**：用户圈选后按需做 1 轮减法抛光（去多余装饰 + `150px` 剪影可读性检验）再固化写入 `visual-dna.json`；淘汰试片立即迁入 `_archive/design_history/`，用户嫌弃的具体毛病同步追加进 `anti-slop-director/references/<renderer>-slop.md`。

## 输出契约与下游交接
- 按 `assets/visual-dna-schema.json` 写入 `projects/<项目>/design/visual-dna.json` → 交接 `anti-slop-director`。
