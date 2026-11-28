# Render Adapters

零审美偏见的薄壳适配层，只负责 Token 读取、时间步进、画布/相机初始化与确定性帧输出。

## 懒加载约定

1. 每个项目在 `本期创作.md` 中声明唯一的 `renderer: threejs | canvas | python`。
2. 创作与写代码时，**只读对应 1 份 `adapters/<renderer>/API.md`**，禁止读取其他渲染器或适配器实现源码。

## 适配器清单

- `threejs/` — WebGL / Three.js ESM 壳，挂载 `window.__renderAt(t)`，默认关闭 Bloom。
- `canvas/` — HTML5 Canvas 2D ESM 壳，挂载 `window.__renderAt(t)`，提供安全带与颗粒叠层辅助。
- `python/` — 纯 Python 标准库壳，提供调色盘/时间工具与 RGB24 stdin 直出 FFmpeg MP4 管道。
