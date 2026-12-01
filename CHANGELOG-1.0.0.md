# 小说阅读与听书 1.0.0

- 以 Cloudflare 已部署的 v41 为发布基线，保留新版书架、小说下载与任务、云书库和在线听书功能。
- 发行版本、资源地址和 Service Worker 缓存统一使用 `1.0.0`。「检查更新」支持新的版本号格式。
- IndexedDB 按现有数据库版本打开。曾打开过 v7 的浏览器可继续读取原书架、正文和进度。存储升级过程保留已有数据。
- GitHub `main` 和 Cloudflare Direct Upload 使用同一套前端文件。在线服务由 Cloudflare Worker 提供。
