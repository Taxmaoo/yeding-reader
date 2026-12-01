// 生成 Cloudflare Pages Direct Upload 用的 ZIP：
//   13 个静态文件 + 单文件 _worker.js（worker.js 已内联 fanqie 模块，这里只把末尾 404 兜底换成 ASSETS）
//
// 用法（在本目录或任意位置）：node tts-server/cloudflare-worker/build-pages-zip.mjs [输出目录]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const outDir = path.resolve(process.argv[2] || path.join(process.env.USERPROFILE || '.', 'Desktop'));
const zipPath = path.join(outDir, 'yeding-pages-deploy.zip');
const workerPath = path.join(here, 'worker.js');

const STATIC_FILES = [
  'index.html', 'styles.css', 'app.mjs', 'download.mjs', 'reader-core.mjs', 'storage.mjs',
  'tts.mjs', 'sync.mjs', 'sw.js', 'manifest.webmanifest',
  'apple-touch-icon.png', 'icon-192.png', 'icon-512.png',
];

const NEEDLE = "return Response.json({ error: 'Not Found' }, { status: 404, headers: corsHeaders() });";

let worker = fs.readFileSync(workerPath, 'utf8');
const last = worker.lastIndexOf(NEEDLE);
if (last < 0) throw new Error('worker.js 里找不到末尾 404 兜底');
// 只替换最后一处：/api/sync 处理器里还有一处同名兜底，全量替换会让未知 sync 路由返回网页
worker = `${worker.slice(0, last)}return env.ASSETS.fetch(request);${worker.slice(last + NEEDLE.length)}`;

fs.mkdirSync(outDir, { recursive: true });
const stage = fs.mkdtempSync(path.join(outDir, '.yeding-stage-'));
const files = [...STATIC_FILES, '_worker.js'];
const stagedZip = path.join(stage, 'yeding-pages-deploy.zip');
try {
  for (const file of STATIC_FILES) {
    fs.copyFileSync(path.join(repo, file), path.join(stage, file));
  }
  fs.writeFileSync(path.join(stage, '_worker.js'), worker, 'utf8');
  execFileSync('tar.exe', ['-a', '-c', '-f', stagedZip, '-C', stage, ...files], { stdio: 'inherit' });
  fs.renameSync(stagedZip, zipPath);
} finally {
  for (const file of files) fs.rmSync(path.join(stage, file), { force: true });
  fs.rmSync(stagedZip, { force: true });
  fs.rmdirSync(stage);
}

console.log('files:', files.length);
console.log('zip:', zipPath, fs.statSync(zipPath).size, 'bytes');
console.log('ASSETS 兜底:', (worker.match(/^\s*return env\.ASSETS\.fetch\(request\);/gm) || []).length, '处');
