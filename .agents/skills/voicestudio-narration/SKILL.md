---
name: voicestudio-narration
description: "本地 VoiceStudio（VoxCPM2）旁白与可控情感配音全流程规范：单句/单镜独立生成（≤5s 防自回归电音）、干净参考音默认 denoise: false 原生 48kHz 直出、固定 seed 与 guidance_scale 1.9–2.1、统一底色前缀 + 2–3 档克制微调 instruct、以及单句轻裁静音 + 80Hz 高通 + 按音色保调加速（主持人 ceb00d31 默认 1.22x）的轻精修拼接链。仅在需要通过 VoiceStudio 生成、重录或调优视频旁白配音时触发。"
---

# VoiceStudio Narration · 本地旁白与情感配音规范

使用本地 VoiceStudio（`http://127.0.0.1:3900`，默认引擎 `voxcpm2`）生成视频旁白或重录单镜配音时，统一遵循本规范。

---

## 一、生成前核查

1. 检查本地服务健康状态与可用声线：
   - `GET http://127.0.0.1:3900/health`（未启动时先运行 `D:\Program\VoiceStudio\VoiceStudio.exe`）
   - `GET http://127.0.0.1:3900/profiles`（确认 `profile_id`、参考音路径与语言；**工作区默认音色为 `主持人（激昂）` `ceb00d31`（无损 `.wav`，`tempo 1.22x`、`pause_scale 0.72`）**，除非本期明确另行指定，否则不再选用其他音色；不可用先排查，不静默切换其他 TTS）
2. **批量生成显存与响应防坑**：
   - VoiceStudio 合成接口成功时直接返回原始 `RIFF` WAV 二进制流，客户端须直接按二进制落盘（勿按 JSON 解析），并做好单句已存在即跳过的断点续跑；
   - 批量合成前先关闭占显存的本地 3D 预览页，且**严禁在相邻句子之间调用 `/system/flush-memory`**（保持 VoxCPM2 权重常驻 CUDA，避免每句触发 3–5 分钟冷重载；仅在真实 OOM/报错时清理重试）。

---

## 二、核心防电音与自然度参数

| 参数 | 推荐终态值 | 作用 |
| :--- | :--- | :--- |
| 单段切分粒度 | **单句 / 单镜独立生成（每段 `≤ 5 秒`）** | 彻底避免 VoxCPM2 长段自回归累积误差导致的句尾电音/发糊 |
| `denoise` | **`false`**（参考样本本身干净时） | 避免多余 AI 二次降噪把原声高频削成水声/电音 |
| `postprocess_output` | **`true`** | 启用 VoxCPM2 原生 48kHz 母带直出，不默认叠加额外 FFmpeg EQ/压缩链 |
| `guidance_scale` | **`1.9–2.1`** | 甜点区间；高于 `2.4` 易放大高频金属味与电音感 |
| `num_step` | **`16`** | 清晰度与自然度平衡点，RTX GPU 生成快且无过拟合锐化伪影 |
| `seed` | **全片统一固定（如 `42`）** | 锁住 17+ 句之间的基频、贴耳距离与共鸣一致性 |

---

## 三、可控情感 `instruct` 编写规范

VoxCPM2 后端在收到 `instruct` 字段时会自动切换为原生 `(control)text` 可控克隆模式（同时保留 `reference_wav_path` 锁音色）；不传 `instruct` 则会退回平直续读模式。

1. **全片锁死同一核心底色前缀**：所有句子共享同一个基础人设前缀（例如 `calm, crisp documentary narrator`），保证整条音轨听起来是同一个人坐在同一个麦克风前录完。
2. **全片仅用 `2–3` 个克制微调档位**：在底色前缀末尾只追加 `1–2` 个极简英文短词，严禁逐句大幅跳换风格或写 `> 8` 词的长句描述。
   - **主基调（常规叙事 / 收尾）**：`calm, crisp documentary narrator, steady`
   - **轻微紧迫（冲突 / 爆发 / 高潮）**：`calm, crisp documentary narrator, slightly urgent`
   - **轻微反差（冻结 / 低语 / 冷幽默闪回）**：`calm, crisp documentary narrator, quiet` 或 `calm, crisp documentary narrator, dryly amused`

---

## 四、配置模板与拼接交付

在项目 `timeline/voice-plan.json` 维护分段计划（按 `voice + text` 哈希缓存单镜 WAV，后续微调某一句时只重跑改动项）：

```json
{
  "voice": {
    "engine": "voxcpm2",
    "profile_id": "ceb00d31",
    "language": "English",
    "num_step": 16,
    "guidance_scale": 1.9,
    "seed": 42,
    "denoise": false,
    "postprocess_output": true
  },
  "blocks": [
    {
      "id": "s01",
      "shots": ["S01"],
      "pauseAfter": 0.20,
      "voice": { "instruct": "calm, crisp documentary narrator, slightly urgent" },
      "lines": [{ "shot": "S01", "text": "..." }]
    }
  ]
}
```

- **拼接**：使用工作区 FFmpeg 9.0.1（`D:\ClaudeWorkspace\视频\03_工具与发布\制作工具\ffmpeg\ffmpeg-9.0.1-essentials_build\bin\ffmpeg.exe`）按各句 `pauseAfter`（常规 `0.18–0.40s`）拼接为 `48kHz mono pcm_s16le` 整轨 WAV，并同步输出分段时间戳 `manifest.json`。
- **对齐与字幕**：旁白完整度优先，定音后按成品音轨词级时间戳反校镜头切点与离线外置 `.srt`（`03_工具与发布/制作工具/旁白字幕SRT/voice_to_srt.py`），禁止为卡点截断发音。

---

## 五、轻精修后处理与音色默认语速

由于 VoxCPM2 原生忽略请求中的 `speed` 字段且单句首尾常带多余空拍，生成单句 WAV 后统一走轻量无损精修链（不染中高频、不重度压缩，参考实现 `tools/tighten_voice.py`）：

1. **单句轻裁首尾多余静音**：阈值 `-42 dB`（10ms 包络），首尾保留 `25ms` 自然字头/气口并做 `12ms` 柔边淡入淡出，严禁切碎字头爆破音。
2. **纯净高通清理**：仅挂 `highpass=f=80`（切掉无用极低频，为低频音效让位），不对干净原声叠加中高频 EQ 染色或重度压缩器。
3. **按音色保调加速（FFmpeg `atempo`）与停顿收紧**：

| 常用声线 | `profile_id` | 参考源格式 | 短视频推荐 `tempo` | `pause_scale` |
| :--- | :--- | :--- | :---: | :---: |
| `主持人（激昂）` | `ceb00d31` | 无损 `.wav` | **`1.22x`**（`1.18–1.25x`） | `0.72` |
| `Alex 乐观 充满活力` | `fe447cc5` | `.mp3` | **`1.00–1.12x`** | `0.85–1.00` |

4. **制作与导出格式红线**：克隆参考音、单句素材、拼接旁白与混音母带全程用 **48kHz 无损 WAV**；仅在混入音效后的最终成片环节做整体响度归一化（`-16 ~ -14 LUFS`, `TP ≤ -1.0 dBTP`），封装 MP4 时一次性转 `AAC 192–320 kbps / 48 kHz`。
