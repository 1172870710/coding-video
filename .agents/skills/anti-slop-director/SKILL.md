---
name: anti-slop-director
description: "MUST USE 在产出 design/visual-dna.json 后自动衔接，或当用户说“定硬约束/防套路/去塑料感/画面太土/别做太廉价”且缺少 design/constraints.json 时自动加载：按懒加载规则只读 visual-dna.json、universal-slop.md 与唯一对应 <renderer>-slop.md，强制立下 3 条可验证硬约束，产出 design/constraints.json。"
---

# Anti-Slop Director · 开工前 3 条自残式硬约束

本 Skill 用于在设计 Token 与写代码前主动锁死渲染器的默认廉价审美倾向。

## 一、懒加载读取铁律
- 从 `本期创作.md` 确认本项目唯一 `renderer`（`threejs | canvas | python`）。
- **只允许读取以下 3 份输入**：
  1. `projects/<项目>/design/visual-dna.json`
  2. `references/universal-slop.md`
  3. 与本项目匹配的 **唯一 1 份** `references/<renderer>-slop.md`
- 严禁读取另外两份 `<renderer>-slop.md`。

## 二、3 条“自残式硬约束”仪式
在生成任何 Token 或代码前，必须针对本片最易滑向 AI 廉价感的 3 个风险，立下 **恰好 3 条** 可被自动化与盲评检查的硬约束：
1. 每条约束必须填写 `id`、`statement`（人话禁令）、`machine_rule`、`params`、`visual_check`（盲评验收标准）与 `exemptions`（默认 `[]`）。
2. `machine_rule` 仅限以下 5 个可验证规则：
   - `orthographic_only`：锁死正交投影，禁用透视畸变
   - `forbid_bloom`：彻底禁用泛光/辉光
   - `max_step_fps`：限制最大步进帧率（参数 `{"max_fps": <int>}`），强制顿挫感
   - `max_palette_colors`：限制主色板色数上限（参数 `{"max_colors": <int>}`），防色彩失控
   - `forbid_linear_orbit`：严禁线性匀速旋转或漫无目的相机漂移
3. 若因创意确实需要破例，必须在 `exemptions` 中写明具体豁免标签并在 `statement` 给出理由；未声明豁免即视为硬拦截。

## 三、输出契约与下游交接
- 按 `assets/constraints-schema.json` 写入 `projects/<项目>/design/constraints.json`。
- 完成后交接给 `code-video-design-system`（下一步：生成并校验 `design/look-tokens.json`）。
