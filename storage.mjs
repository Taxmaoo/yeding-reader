const NAME = 'yeding-library';
const META_MIRROR_KEY = 'yeding-meta-mirror-v1';
let connection;

function database() {
  if (!connection) connection = new Promise((resolve, reject) => {
    // 接受已打开过本地音频版的书库，保留其中的正文和阅读进度。
    const request = indexedDB.open(NAME);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('texts')) db.createObjectStore('texts');
    };
    request.onsuccess = () => {
      const db = request.result;
      // iOS 后台挂起或版本变更导致连接关闭时自动重置句柄，避免后续读写卡死
      db.onversionchange = () => {
        try { db.close(); } catch {}
        connection = null;
      };
      db.onclose = () => { connection = null; };
      resolve(db);
    };
    request.onerror = () => {
      connection = null;
      reject(request.error);
    };
    request.onblocked = () => {
      connection = null;
      reject(new Error('storage-blocked'));
    };
  });
  return connection;
}

async function transaction(stores, mode, work) {
  let db = await database();
  const runOnce = target => new Promise((resolve, reject) => {
    const tx = target.transaction(stores, mode);
    const result = work(tx);
    tx.oncomplete = () => resolve(result?.result);
    tx.onabort = () => reject(tx.error || new Error('storage-aborted'));
  });
  try {
    return await runOnce(db);
  } catch (err) {
    // 连接失效时重建一次重试
    connection = null;
    db = await database();
    return runOnce(db);
  }
}

export function saveMetaMirror(books) {
  try {
    const lite = (books || []).map(b => ({
      id: b.id,
      title: b.title,
      length: b.length,
      position: b.position,
      finished: Boolean(b.finished),
      lastRead: b.lastRead || 0,
      ttsProgress: b.ttsProgress || null,
      marksCount: b.marks?.length || 0,
    }));
    localStorage.setItem(META_MIRROR_KEY, JSON.stringify({ updatedAt: Date.now(), books: lite }));
  } catch {}
}

export function loadMetaMirror() {
  try {
    const raw = localStorage.getItem(META_MIRROR_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.books) ? parsed : null;
  } catch {
    return null;
  }
}

export async function requestPersistentStorage() {
  try {
    if (!navigator.storage) return { supported: false, persisted: false };
    let persisted = false;
    if (typeof navigator.storage.persisted === 'function') {
      persisted = await navigator.storage.persisted();
    }
    if (!persisted && typeof navigator.storage.persist === 'function') {
      persisted = await navigator.storage.persist();
    }
    let usage = 0;
    let quota = 0;
    if (typeof navigator.storage.estimate === 'function') {
      const est = await navigator.storage.estimate();
      usage = Number(est?.usage || 0);
      quota = Number(est?.quota || 0);
    }
    return { supported: true, persisted: Boolean(persisted), usage, quota };
  } catch {
    return { supported: false, persisted: false };
  }
}

export const listBooks = () => transaction('books', 'readonly', tx => tx.objectStore('books').getAll());
export const listTextIds = async () => {
  const keys = await transaction('texts', 'readonly', tx => tx.objectStore('texts').getAllKeys());
  return new Set((keys || []).filter(key => typeof key === 'string'));
};
const downloadRange = id => IDBKeyRange.bound(['download', id], ['download', id, []], true, true);
export const readDownloadRows = id => transaction('texts', 'readonly', tx => tx.objectStore('texts').getAll(downloadRange(id)));
export const saveDownloadRows = (id, rows) => transaction('texts', 'readwrite', tx => {
  const store = tx.objectStore('texts');
  for (const row of rows) store.put(row, ['download', id, String(row.id)]);
});
export const clearDownloadRows = id => transaction('texts', 'readwrite', tx => tx.objectStore('texts').delete(downloadRange(id)));
export const readText = id => transaction('texts', 'readonly', tx => tx.objectStore('texts').get(id));

function textRevision(book) {
  return Math.max(Number(book?.textUpdatedAt) || 0, Number(book?.dl?.updatedAt) || 0);
}

export const saveBook = book => transaction('books', 'readwrite', tx => {
  const store = tx.objectStore('books');
  const request = store.get(book.id);
  request.onsuccess = () => {
    const current = request.result;
    if (textRevision(current) <= textRevision(book)) {
      store.put(book);
      return;
    }
    // 读着旧正文的标签页只能更新进度等元数据，正文清单以已提交的版本为准。
    const record = { ...book, length: current.length, dl: current.dl, textUpdatedAt: current.textUpdatedAt,
      position: Math.min(book.position || 0, Math.max(0, current.length - 1)) };
    if (current.textHash) record.textHash = current.textHash;
    else delete record.textHash;
    store.put(record);
  };
});
export const addBook = (book, text) => transaction(['books', 'texts'], 'readwrite', tx => {
  tx.objectStore('books').put(book);
  tx.objectStore('texts').put(text, book.id);
});
export const putBook = addBook;

export async function publishDownloadedBook(book, text, taskId, previous) {
  let written;
  await transaction(['books', 'texts'], 'readwrite', tx => {
    written = null;
    const books = tx.objectStore('books');
    const texts = tx.objectStore('texts');
    const request = books.get(book.id);
    request.onsuccess = () => {
      const current = request.result;
      if (Boolean(current) !== Boolean(previous) || (current && (current.length !== previous.length
          || textRevision(current) !== textRevision(previous)
          || (current.textHash && previous.textHash && current.textHash !== previous.textHash)))) return;
      const revision = Math.max(textRevision(book), textRevision(current) + 1);
      written = {
        ...book, ...(current || {}),
        author: book.author || current?.author,
        source: book.source, remoteId: book.remoteId, length: text.length,
        position: Math.min(current?.position ?? book.position ?? 0, text.length),
        dl: { ...book.dl, updatedAt: revision }, textUpdatedAt: revision,
      };
      delete written.textHash;
      books.put(written);
      texts.put(text, book.id);
      texts.delete(downloadRange(taskId));
    };
  });
  if (!written) throw new Error('书架里的正文已更新。请继续任务，已保存章节会保留。');
  return written;
}

export const deleteBook = id => transaction(['books', 'texts'], 'readwrite', tx => {
  tx.objectStore('books').delete(id);
  tx.objectStore('texts').delete(id);
});
