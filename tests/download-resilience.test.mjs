import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const taskKey = 'yeding-dl-tasks-v1';
const downloadModule = readFileSync(new URL('../download.mjs', import.meta.url), 'utf8')
  .replace(/^export \{[^}]+\};\r?\n?/gm, '').replace(/^export /gm, '');
const workerScript = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

function gate() {
  let finish;
  const promise = new Promise(resolve => { finish = resolve; });
  return { promise, finish };
}

async function until(condition) {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('Expected download state was not reached');
}

function harness({ status = 'running', mode = 'fresh', existing = null, draft = [], limit = 8 } = {}) {
  const chapters = Array.from({ length: 8 }, (_, index) => ({ id: String(index + 1), title: `第${index + 1}章` }));
  const storage = new Map([[taskKey, JSON.stringify([{
    id: 'task', remoteId: 'book', title: '下载测试', limit, pace: 'fast', status, mode, replace: mode === 'replace',
  }])]]);
  const listeners = [];
  const requests = [];
  const savedRows = new Map(draft.map(row => [row.id, row]));
  const lockTails = new Map();
  const locks = {
    request(name, callback) {
      const lock = (lockTails.get(name) || Promise.resolve()).catch(() => {}).then(() => callback({ name }));
      lockTails.set(name, lock);
      return lock;
    },
  };
  const row = chapter => ({ ...chapter, ok: true, text: `这是第 ${chapter.id} 章的正文` });
  const state = {
    requests, savedRows, chapters, row, published: null, beforePublish: null, beforeFetch: null,
    currentTask: () => JSON.parse(storage.get(taskKey))[0],
  };

  state.openTab = () => {
    const handlers = {};
    listeners.push(handlers);
    const env = {
      AbortController, navigator: { locks }, document: { getElementById: () => null },
      setTimeout: (callback, ms) => setTimeout(callback, ms >= 30000 ? ms : 0), clearTimeout,
      addEventListener: (event, callback) => { handlers[event] = callback; },
      localStorage: {
        getItem: key => storage.get(key),
        setItem: (key, value) => {
          const oldValue = storage.get(key);
          storage.set(key, value);
          for (const target of listeners) {
            if (target !== handlers) queueMicrotask(() => target.storage?.({ key, oldValue, newValue: value }));
          }
        },
      },
      fetch: async (url, options) => {
        if (url.includes('/book?')) return Response.json({ ok: true, book: { title: '下载测试', chapters } });
        assert.ok(url.endsWith('/chapters'));
        const ids = JSON.parse(options.body).items;
        requests.push(ids);
        const selected = await state.beforeFetch?.(ids) ?? ids;
        return Response.json({ ok: true, chapters: selected.map(id => row(chapters.find(chapter => chapter.id === id))) });
      },
    };
    const api = runInNewContext(`${downloadModule}\n({ setupDownload, resumeTask, pauseTask, isDownloadBusy })`, env);
    api.setupDownload({
      loadBookByRemote: async () => existing,
      readText: async () => existing?.text,
      readDownloadRows: async () => [...savedRows.values()],
      saveDownloadRows: async (_id, rows) => { for (const item of rows) savedRows.set(item.id, item); },
      clearDownloadRows: async () => savedRows.clear(),
      upsertBook: async payload => {
        await state.beforePublish?.();
        state.published = payload;
        savedRows.clear();
      },
      toast: message => assert.fail(message),
    });
    return api;
  };
  return state;
}

test('reopening an interrupted first download keeps the draft and requests only missing chapters', async () => {
  const input = [{ id: '2', title: '第2章', ok: true, text: '来自上次的正文' }];
  const fixture = harness({ draft: input });
  const tab = fixture.openTab();
  await until(() => fixture.currentTask().status === 'paused');
  assert.equal(fixture.savedRows.size, 1);
  await tab.resumeTask('task');
  assert.equal(fixture.currentTask().status, 'done');
  assert.equal(fixture.currentTask().done, 8);
  assert.ok(!fixture.requests.flat().includes('2'));
  assert.deepEqual(Array.from(fixture.published.dl.manifest, item => item.id), fixture.chapters.map(item => item.id));
  assert.match(fixture.published.text, /来自上次的正文/);
  assert.equal(fixture.savedRows.size, 0);
});

test('a partial response is on disk before retry and an unrelated chapter is ignored', async () => {
  const fixture = harness({ status: 'queued', limit: 4 });
  fixture.beforeFetch = ids => {
    if (fixture.requests.length === 1) return ['2', '1', '8'];
    assert.deepEqual(ids, ['3', '4']);
    assert.deepEqual([...fixture.savedRows.keys()].sort(), ['1', '2']);
    assert.equal(fixture.currentTask().done, 2);
    return ids;
  };
  fixture.openTab();
  await until(() => fixture.currentTask().status === 'done');
  assert.equal(fixture.published.dl.manifest.length, 4);
  assert.deepEqual(Array.from(fixture.published.dl.manifest, item => item.id), ['1', '2', '3', '4']);
});

test('a second tab preserves the live task, can pause it, and the busy flag covers the final save', async () => {
  const fixture = harness({ status: 'queued' });
  const inFlight = gate();
  const writing = gate();
  fixture.beforeFetch = () => inFlight.promise;
  fixture.beforePublish = () => writing.promise;
  const owner = fixture.openTab();
  await until(() => fixture.requests.length === 1);
  const other = fixture.openTab();
  assert.equal(owner.isDownloadBusy(), true);
  assert.equal(other.isDownloadBusy(), false);
  assert.equal(fixture.currentTask().status, 'running');
  await other.pauseTask('task');
  assert.equal(fixture.currentTask().status, 'pausing');
  inFlight.finish(['1', '2']);
  await until(() => fixture.currentTask().message === '正在保存到书架…');
  assert.equal(fixture.savedRows.size, 2);
  assert.equal(owner.isDownloadBusy(), true);
  writing.finish();
  await until(() => fixture.currentTask().status === 'paused');
  assert.equal(owner.isDownloadBusy(), false);
  assert.deepEqual(fixture.requests, [['1', '2', '3', '4', '5', '6']]);
});

test('incremental recovery applies a saved replacement before appending, with consistent chapter offsets', async () => {
  const existing = { id: 'local', text: '第1章\n\n第一章正文\n\n第2章\n\n旧占位', dl: { manifest: [
    { id: '1', title: '第1章', start: 0, end: '第1章\n\n第一章正文'.length, ok: true },
    { id: '2', title: '第2章', start: '第1章\n\n第一章正文\n\n'.length, end: '第1章\n\n第一章正文\n\n第2章\n\n旧占位'.length, ok: false },
  ] } };
  const fixture = harness({ status: 'paused', mode: 'update', existing, draft: [{ id: '2', title: '第2章', ok: true, text: '恢复的第二章' }] });
  const tab = fixture.openTab();
  await tab.resumeTask('task');
  assert.deepEqual(fixture.requests.flat(), ['3', '4', '5', '6', '7', '8']);
  const { text, dl } = fixture.published;
  assert.match(text.slice(dl.manifest[1].start, dl.manifest[1].end), /恢复的第二章/);
  assert.match(text.slice(dl.manifest[2].start, dl.manifest[2].end), /这是第 3 章/);
  assert.equal(fixture.currentTask().missing, 0);
});

test('failed bookshelf publication leaves the draft intact and a retry needs no new chapter requests', async () => {
  const fixture = harness({ status: 'paused', limit: 3 });
  fixture.beforePublish = () => { throw new Error('模拟书架写入失败'); };
  const tab = fixture.openTab();
  await tab.resumeTask('task');
  assert.equal(fixture.currentTask().status, 'error');
  assert.equal(fixture.savedRows.size, 3);
  assert.equal(fixture.published, null);
  fixture.beforePublish = null;
  await tab.resumeTask('task');
  assert.equal(fixture.currentTask().status, 'done');
  assert.equal(fixture.requests.length, 1);
  assert.equal(fixture.savedRows.size, 0);
});

test('pausing a full replacement leaves the old book in place and keeps only the received chapter drafts', async () => {
  const fixture = harness({ status: 'queued', mode: 'replace', existing: { id: 'book', text: '书架中的旧正文' } });
  const inFlight = gate();
  fixture.beforeFetch = () => inFlight.promise;
  const tab = fixture.openTab();
  await until(() => fixture.requests.length === 1);
  await tab.pauseTask('task');
  inFlight.finish(['1', '2']);
  await until(() => fixture.currentTask().status === 'paused');
  assert.equal(fixture.published, null);
  assert.equal(fixture.savedRows.size, 2);
  assert.equal(fixture.currentTask().missing, 6);
});

test('a transient homepage error uses the cached shell, including on a subdirectory deployment', async () => {
  const events = {};
  const base = 'https://reader.example/shelf/';
  let network = 503;
  let hits = 0;
  let available = true;
  runInNewContext(workerScript, {
    self: { registration: { scope: base }, addEventListener: (name, callback) => { events[name] = callback; } },
    URL,
    fetch: async () => {
      if (!network) throw new TypeError('offline');
      return new Response('from network', { status: network });
    },
    caches: { match: async key => { assert.equal(key, base); hits++; return available ? new Response('cached shelf') : undefined; } },
  });
  const fetchPage = (url = base) => {
    let response;
    events.fetch({ request: { url, mode: 'navigate', method: 'GET', headers: new Headers() }, respondWith: value => { response = value; } });
    return response;
  };
  assert.equal(await (await fetchPage(`${base}index.html`)).text(), 'cached shelf');
  network = 404;
  assert.equal((await fetchPage()).status, 404);
  assert.equal(hits, 1);
  network = 0;
  assert.equal(await (await fetchPage()).text(), 'cached shelf');
  network = 503;
  available = false;
  assert.equal((await fetchPage()).status, 503);
  assert.equal(fetchPage(`${base}api/tts`), undefined);
});
