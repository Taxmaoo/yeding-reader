# 苹果小说

导入或下载 TXT 小说，在手机和电脑上阅读、听书。当前版本为 `1.0.7`。

[正式站](https://yeding.dpdns.org/) · [备用域名](https://yeding-reader.pages.dev/) · [更新记录](./CHANGELOG.md)

## 使用方法

- **阅读**。在书架点「导入 TXT」，单本最大 30 MB。阅读时可轻点正文中央打开目录、书签和排版设置，阅读进度自动保存。
- **安装和离线**。用 iPhone Safari 打开正式站，通过「分享 → 添加到主屏幕」安装 PWA。首次联网打开，等书架显示「已可离线阅读」，之后可以离线打开已有图书。
- **听书**。打开图书，在阅读菜单点「听书」。在线模式支持多角色音色、段落高亮、速度、定时和锁屏播控。「离线原生朗读」使用系统语音，后台播放受设备和浏览器限制。
- **纠正角色音色**。多角色听书时，进入「音色 → 纠正角色音色」，选择当前段、上一段或本章识别到的人物并改为男声或女声。规则按书保存在当前设备，选回「自动」即可撤销。
- **下载**。在书架点「下载小说」，按书名、作者、链接或书籍 ID 搜索。「下载任务」可暂停、继续和补漏。下载中途退出后，从原任务继续即可用回已保存的章节。连载书可从书架菜单点「继续下载 / 更新」。
- **备份**。本地书架、正文、书签和进度按浏览器站点保存。在「云备份」可用同步码跨设备同步，也可导出整库备份。换域名或浏览器时，可通过云书库或备份恢复。

### 在线听书备用

正式站默认用 Edge TTS。主接口失败时自动使用 SpeechifyAI 免费备用，主接口连续两次探测成功后预取下一轨，等当前轨播完且下一轨就绪才切回。备用额度由站点共享，用完后暂不可用。

在「音色设置 → 高级设置」点「试听备用接口」可以检查备用服务。留空使用站点默认备用。填写兼容的备用地址后可使用自选服务，包括单独配置的 Azure Speech。多角色备用接口接收包含 `text` 和 `voice` 的 `segments` 数组，返回可拼接的 24 kHz 单声道 MP3。

## 项目结构

| 文件 | 用途 |
| --- | --- |
| `index.html`、`styles.css`、`app.mjs` | 书架、下载、阅读和听书界面 |
| `reader-core.mjs`、`storage.mjs`、`sync.mjs` | TXT 解码和分章、IndexedDB、云书库与本机备份 |
| `download.mjs`、`tts.mjs` | 下载任务与增量更新、朗读分声和主备切换 |
| `manifest.webmanifest`、`sw.js`、图标 | PWA 安装、版本和离线文件 |
| `tts-server/cloudflare-worker/worker.js` | Cloudflare Worker，提供语音合成、D1 云书库和番茄下载 |
| `tts-server/cloudflare-worker/build-pages-zip.mjs` | 生成 Cloudflare Pages Direct Upload 部署包 |

## 发布到 Cloudflare Pages

正式站使用 Cloudflare Pages Direct Upload。GitHub `main` 保存源码，GitHub Pages 提供静态前端。在线语音、云书库和下载依赖 Cloudflare Worker。

发布前运行 `node --test tests/*.test.mjs`，检查下载恢复、离线缓存回退和角色音色纠正。

1. 若改了前端，统一更新 `index.html` 的资源版本、`app.mjs` 的模块地址与 `APP_VERSION`，以及 `sw.js` 的 `VERSION` 与缓存清单。
2. 在 Windows 项目目录执行下面的命令。部署包在输出目录生成，ZIP 根目录包含 13 个静态文件和 `_worker.js`。脚本使用 Node.js 和系统自带的 `tar.exe`。

   ```powershell
   node tts-server/cloudflare-worker/build-pages-zip.mjs ../_artifacts/pages-release
   ```

3. 在 Cloudflare 的 **Workers & Pages → yeding-reader → Create deployment** 选择 Production，上传 `yeding-pages-deploy.zip` 并发布。项目通过 `DB` 绑定连接 D1 书库 `yeding-vault`。
4. 发布后检查两个域名的 `/health`、`/api/fanqie/health` 和 `/sw.js`。确认云书库可用、免费备用已配置、缓存版本正确，并试听主接口和备用接口。需要回滚时，在 Cloudflare 的 Deployments 选择上一版本。

### 服务配置

| Cloudflare Production 配置 | 用途 |
| --- | --- |
| `DB` | D1 云书库绑定 |
| `SPEECHIFY_API_KEY` | SpeechifyAI 备用合成。保存为加密 Secret，`/health` 的 `ttsFreeBackup` 显示是否已配置 |
| `AZURE_SPEECH_REGION` | 可选的 Azure Speech 区域代码 |
| `AZURE_SPEECH_KEY`、`TTS_BACKUP_ACCESS_KEY` | 可选的 Azure 资源密钥和备用接口访问密钥，均保存为加密 Secret |
| `API_KEY` | 可选的主接口访问密钥，保存为加密 Secret |

部署好 Azure 后，在高级设置将备用地址填为 `/api/tts/backup`，访问密钥填 `TTS_BACKUP_ACCESS_KEY` 对应的值。待正式站发布后，用户可在「云备份 → 检查更新」确认客户端版本。
