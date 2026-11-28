# Three.js Specific Anti-Slop（Three.js 专属防呆清单）

1. **默认 `UnrealBloomPass` 过曝**：无显式豁免严禁开启 Bloom 或把 `threshold` 压到 `< 0.85`，高光溢出必显廉价。
2. **塑料感超低粗糙度材质**：`MeshStandardMaterial` 的 `roughness_range` 下限不得 `< 0.25`，避免像未上漆的廉价光面塑料球。
3. **默认 `OrbitControls` 式匀速绕转**：严禁线性匀速环绕主体（`orbit_mode: "linear"`），镜头运动必须有明确缓动停顿或阶梯切换。
4. **广角透视畸变滥用**：信息图解、建筑或等距模型场景优先使用 `orthographic`；不要用默认 `FOV 75` 硬拍导致边缘拉伸。
5. **灰蒙蒙默认雾效与双色环境光**：不要为了遮丑加高浓度 `FogExp2` 或无差别蓝粉双色对打点光源。
