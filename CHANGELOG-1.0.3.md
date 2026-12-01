# 小说阅读与听书 1.0.3

- `tts.mjs` 默认使用本站已开通的免费备用接口。主接口仍是 Edge TTS，后台探测和轨道接续沿用 `1.0.2` 的逻辑。
- Cloudflare Worker 的 `/api/tts/free-backup` 接入 SpeechifyAI Free 工作区的 Simba 3.5。按旁白、普通话男声和女声合成 24 kHz 单声道 MP3，按原段落顺序拼接。
- 用户可以在「音色设置 → 高级设置」试听备用。填写自定义备用地址时优先使用该地址，Azure 路由 `/api/tts/backup` 仍可按需配置。
- 免费备用的项目密钥通过 Cloudflare Pages Production Secret `SPEECHIFY_API_KEY` 提供。`/health` 的 `ttsFreeBackup` 表示该路由已配置。免费额度由 SpeechifyAI 工作区管理，额度耗尽时备用请求暂停。
