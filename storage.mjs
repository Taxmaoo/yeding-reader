const NAME = 'yeding-library';
const VERSION = 2;
let connection;

function database() {
  if (!connection) connection = new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('texts')) db.createObjectStore('texts');
      if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('storage-blocked'));
  });
  return connection;
}

async function transaction(stores, mode, work) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const result = work(tx);
    tx.oncomplete = () => resolve(result?.result);
    tx.onabort = () => reject(tx.error || new Error('storage-aborted'));
  });
}

export const listBooks = () => transaction('books', 'readonly', tx => tx.objectStore('books').getAll());
export const readText = id => transaction('texts', 'readonly', tx => tx.objectStore('texts').get(id));
export const saveBook = book => transaction('books', 'readwrite', tx => tx.objectStore('books').put(book));
export const addBook = (book, text) => transaction(['books', 'texts'], 'readwrite', tx => {
  tx.objectStore('books').add(book);
  tx.objectStore('texts').add(text, book.id);
});
export const deleteBook = id => transaction(['books', 'texts'], 'readwrite', tx => {
  tx.objectStore('books').delete(id);
  tx.objectStore('texts').delete(id);
});

// ---- 听书音频：按「书籍ID:章索引」存 mp3 二进制 ----
export const audioKey = (bookId, chapterIndex) => `${bookId}:${chapterIndex}`;

export const saveAudio = (bookId, chapterIndex, blob) =>
  transaction('audio', 'readwrite', tx => tx.objectStore('audio').put(blob, audioKey(bookId, chapterIndex)));

export const readAudio = (bookId, chapterIndex) =>
  transaction('audio', 'readonly', tx => tx.objectStore('audio').get(audioKey(bookId, chapterIndex)));

export const listAudioKeys = () => transaction('audio', 'readonly', tx => tx.objectStore('audio').getAllKeys());

export async function bookAudioChapters(bookId) {
  const keys = await listAudioKeys();
  return keys
    .filter(key => typeof key === 'string' && key.startsWith(`${bookId}:`))
    .map(key => Number(key.slice(bookId.length + 1)))
    .filter(index => Number.isInteger(index) && index >= 0)
    .sort((a, b) => a - b);
}

export async function clearBookAudio(bookId) {
  const keys = await listAudioKeys();
  const mine = keys.filter(key => typeof key === 'string' && key.startsWith(`${bookId}:`));
  if (!mine.length) return 0;
  await transaction('audio', 'readwrite', tx => {
    const store = tx.objectStore('audio');
    for (const key of mine) store.delete(key);
    return { result: mine.length };
  });
  return mine.length;
}
