# 小说阅读与听书 1.0.2

- `tts.mjs` 支持独立的主、备用语音接口。主接口失败时优先合成缺失的音频段，并继续播放已缓冲的音频。
- 备用播放期间会后台探测主接口。连续两次返回有效音频后，主接口先生成实际的下一轨。播放器在上一轨结束且下一轨可用时切回，备用成品保留到交接成功。
- 两路都失败时记录最早缺失的段落。连接恢复时继续，手动暂停后停止自动恢复。
- `app.mjs` 在「音色设置 → 高级设置」提供备用地址、单独的访问密钥和独立试听。未填备用地址时继续直接使用主接口。
- Cloudflare Worker 提供受独立密钥保护的 `/api/tts/backup`，可接入 Azure Speech。前端和离线缓存的发布版本统一为 `1.0.2`。

## 启用 Azure 备用服务

在 Cloudflare Pages 的 Production 环境配置下列变量，应用到新的部署。

| 变量 | 内容 |
| --- | --- |
| `AZURE_SPEECH_REGION` | Azure Speech 资源的区域代码 |
| `AZURE_SPEECH_KEY` | Azure Speech 资源密钥，存为 Cloudflare Secret |
| `TTS_BACKUP_ACCESS_KEY` | 专用于本站备用路由的随机访问密钥，存为 Cloudflare Secret |

当 `/health` 返回 `ttsBackup: true` 后，在听书的高级设置填入 `/api/tts/backup`，将 `TTS_BACKUP_ACCESS_KEY` 填到「备用接口访问密钥」，点击「试听备用接口」验收。Azure 资源密钥只在 Worker 中使用。

已有其他备用服务时，可以直接填写其接口地址与访问密钥。多角色模式会发送 `segments`，每段带独立的 `text` 和 `voice`。备用服务应返回可拼接的 24 kHz 单声道 MP3，并允许本站的跨域请求。
