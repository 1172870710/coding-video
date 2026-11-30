# TASTE 品味库与组件索引

> 仅记录经 `taste-vault-retro` 独立验收 **PASS** 的实证视觉法则与可复用代码组件；保持终态零废话，不记录猜想、选型对比或未验证灵感。

## 已验证视觉法则表

| ID | 适用渲染器 | 视觉法则 | 实证项目 / 日期 | 量化边界 / Token 映射 |
| :--- | :--- | :--- | :--- | :--- |
| TV-PY-01 | python | 双色孔版×针管笔草图法则：严格 3 色无渐变，仅用离散圆点半调与 45° 斜线剖面；6fps 沸腾线与 12fps 拍二角色步进对比 0ms 系统瞬切；夜印满版蓝底叠珊瑚橙须先局部挖空 `blue<=0.08` 防混浊 | 常驻 / 2026-11-28 | `bg:#F2EAD9` `ink:#1A4286` `accent:#EB5C30` · `cell=4` · `step_fps<=12` · `boil_fps=6` |
| TV-3D-01 | threejs | 3D 卡通舞台×2D 体积手绘角色混合法则：BackSide 顶点法线挤出炭笔微断描边替代 Fresnel 避免细长柱体远端发黑；局域光弹波前收窄至压缩区；3D 舞台与 2D 涂鸦双画布离线合图实现零死锁高速出帧 | 一光年铁棍 / 2026-11-29 | `bloom:false` · `orbit:eased` · `outlineThick:0.022–0.036` · `step_fps:24` |

## 可复用组件索引表

| 组件名 | 渲染器 | 片段路径 | 用途 | 验收状态 |
| :--- | :--- | :--- | :--- | :--- |
| `riso_drafting_plates` | python | `taste-vault/snippets/python/riso_drafting_plates.py` | Token 驱动双色孔版油墨合成器、向量化 6fps 沸腾线、离散圆点半调光晕与夜印挖空算子 | PASS（常驻 165s 成片） |
| `broken_pencil_outline` | threejs | `taste-vault/snippets/threejs/broken-pencil-outline.js` | Token 驱动 BackSide 炭笔微断细描边 Shader（压感微变+石墨颗粒跳笔，细长几何远端不发黑） | PASS（一光年铁棍 55.6s 成片） |
| `watercolor_gouache_material` | threejs | `taste-vault/snippets/threejs/watercolor-gouache-material.js` | Token 驱动柔阶水粉材质，含颗粒、湿边沉淀与柔和边缘光 | PASS（一光年铁棍 v3 竖屏成片） |

## 反哺纪律

1. **可选参考、绝非约束**：本库仅作可选工具箱与实证参考，绝不限制后续项目自由发挥；严禁把具体风格例子、固定色比或单片做法写死为跨项目硬禁令。
2. **实证准入**：仅在 `taste-vault-retro` 盲评验收通过后登记；未经成片渲染验证的规则或片段严禁入库。
3. **失败仅防惰性**：仅记录“无动机默认惰性或明确技术硬伤”到 `anti-slop-director/references/<renderer>-slop.md`（或量化进 `validate_tokens.py`），严禁一刀切封杀有叙事动机的创作手法。
4. **成功走双路沉淀**：神级代码片段先剥离项目硬编码、改为读取 `look-tokens.json` 参数后存入 `taste-vault/snippets/<renderer>/`，再在本表追加 **1 行**索引。
5. **终态精炼**：同类法则合并更新、过期条目直接淘汰，全文件严格保持精简。
