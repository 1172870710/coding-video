---
name: code-video-design-system
description: "MUST USE 在编写任何 threejs/canvas/python 场景代码前，只要项目尚无经 validate_tokens.py 输出 PASS 的 design/look-tokens.json，或用户要求配色/定视觉参数时自动加载：按 Analyze→Specify→Validate 算出 WCAG 2.1 色板与 look-tokens.json，校验 PASS 后才准编码。"
---

# Code Video Design System · Token 驱动设计闸门

严格执行 **Analyze → Specify → Validate** 三阶段；未过 `validate_tokens.py` 闸门，严禁编写任何 `threejs / canvas / python` 场景代码。

## 一、Analyze（分析输入）
1. 读取 `projects/<项目>/design/visual-dna.json` 与 `design/constraints.json`。
2. 查 `taste-vault/TASTE.md`（若已有同渲染器已验证视觉法则，可复用其量化边界）。

## 二、Specify（生成调色板与 Look Tokens）
1. 调用纯标准库脚本生成符合 WCAG 2.1（正文与字幕对比度 `>= 4.5:1`）的派生色板：
   ```bash
   python .agents/skills/code-video-design-system/scripts/generate_palette.py --bg "<BG_HEX>" --accent "<ACCENT_HEX>" --mode <light|dark|high-contrast> --out projects/<项目>/design/palette.json
   ```
2. 按 `assets/look-token-schema.json` 组装 `projects/<项目>/design/look-tokens.json`，必须完整包含 7 个顶层区块：
   - `meta`（含 `project`, `renderer`, `aspect_ratio`, `width`, `height`, `fps`, `duration_sec`, 可选 `exemptions`）
   - `palette`（含 `mode`, `bg`, `surface`, `ink`, `muted_ink`, `accent`, `shadow`, `subtitle_fg`, `subtitle_bg`, 可选 `colors`）
   - `camera`（`projection`: `orthographic | perspective`, `fov` / `ortho_scale`, `orbit_mode`: `locked | stepped | eased | linear`）
   - `material`（`medium`, `roughness_range` 下限 `>= 0.25`, `metalness_range`, `grain_amount`）
   - `postprocess`（`bloom: {enabled, strength, threshold, radius}`, `vignette`, `tone_mapping`）
   - `motion`（`step_fps`, `default_ease`, `beat_hold_frames`）
   - `safe_area`（`subtitle_band_pct`: `[0.70, 0.73]`, `margin_pct`）

## 三、Validate（硬性校验闸门）
运行校验脚本：
```bash
python .agents/skills/code-video-design-system/scripts/validate_tokens.py --tokens projects/<项目>/design/look-tokens.json --constraints projects/<项目>/design/constraints.json
```
- 仅当终端打印 `PASS` 且退出码为 `0` 时，才可按 `本期创作.md` 的 `renderer` 读取唯一 1 份 `adapters/<renderer>/API.md` 开始写场景代码。
- 若输出 `FAIL: <rule_id> <reason>`，必须修正 `look-tokens.json` 直至 `PASS`。
