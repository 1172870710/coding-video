# Canvas 2D Snippets 归档契约

- 仅存放通过 `taste-vault-retro` 验收的可复用 Canvas 2D 绘制模块（ESM `.js`）。
- 严禁硬编码画布像素尺寸或色板，必须适配 `look-tokens.json` 与安全区参数。
- 渲染主循环与时间量化复用 `adapters/canvas/`，片段只封装纯粹视觉单元。
- 新增片段后必须在 `../../TASTE.md` 的可复用组件索引表登记 1 行。
