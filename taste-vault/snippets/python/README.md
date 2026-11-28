# Python Snippets 归档契约

- 仅存放通过 `taste-vault-retro` 验收的纯标准库/零耦合 Python 渲染片段（`.py`）。
- 严禁硬编码输出路径、分辨率或调色板，必须从 `tokens` 字典读取配置。
- 帧驱动与 FFmpeg 管道统一走 `adapters/python/`，片段只负责可复用图形或合成算子。
- 新增片段后必须在 `../../TASTE.md` 的可复用组件索引表登记 1 行。
