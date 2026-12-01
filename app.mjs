import { DEFAULT_SETTINGS, SAMPLE, decodeTxt, indexText, sectionAt, progressAt, isLowSurrogate } from './reader-core.mjs?v=1.0.7';
import {
  listBooks, listTextIds, readText, saveBook, addBook, putBook, deleteBook,
  saveMetaMirror, requestPersistentStorage, readDownloadRows, saveDownloadRows, clearDownloadRows, publishDownloadedBook,
} from './storage.mjs?v=1.0.7';
import {
  TtsController, EDGE_VOICES, SLEEP_OPTIONS, MULTI_ROLE_ID, getActiveVoice,
  testTtsEndpoint, resolveApiEndpoint, loadLastListened, saveLastListened,
  loadRoleVoiceOverrides, clearRoleVoiceOverrides,
} from './tts.mjs?v=1.0.7';
import {
  generateSyncKey, validateSyncKey, loadSyncKey, saveSyncKey, loadLastSyncTime,
  markLocalDeleted, clearLocalDeleted, checkCloudStatus, pushBookMeta,
  uploadBookFull, recoverBookFromCloud, syncAllBooks, scheduleMetaSync, flushMetaSync,
  exportLibraryBackup, importLibraryBackup,
} from './sync.mjs?v=1.0.7';
import { setupDownload, openUpdateForBook, isDownloadBusy } from './download.mjs?v=1.0.7';

const APP_VERSION = '1.0.7';

const $ = id => document.getElementById(id);
const viewport = $('viewport');
const passage = $('passage');
const dialog = $('dialog');
const GAP = 28;
let books = [];
let active;
let toastTimer;
let scrollTimer;
let resizeFrame;
let importBusy = false;
let touch;
let lastSwipe = 0;
let shelfScroll = 0;
const shelfTextWrites = new Map();
let updateReloadQueued = false;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, action, className) {
  const node = element('button', text, className);
  node.type = 'button';
  node.onclick = action;
  return node;
}

function toast(message) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 3000);
}

async function store(book) {
  book.lastRead = Date.now();
  const pending = shelfTextWrites.get(book.id);
  if (pending) await pending.catch(() => {});
  const shelfBook = books.find(item => item.id === book.id);
  let record = book;
  if ((shelfBook?.dl?.updatedAt || 0) > (book.dl?.updatedAt || 0)) {
    // 下载可在读旧正文时完成。保存断点时沿用已落盘的新正文清单。
    record = { ...book, length: shelfBook.length, dl: shelfBook.dl, textUpdatedAt: shelfBook.textUpdatedAt,
      position: Math.min(book.position, Math.max(0, shelfBook.length - 1)) };
    if (shelfBook.textHash) record.textHash = shelfBook.textHash;
    else delete record.textHash;
    Object.assign(shelfBook, record);
  }
  saveMetaMirror(books);
  scheduleMetaSync(record);
  return saveBook(record).catch(() => toast('保存阅读进度失败。'));
}

const SHELF_VIEW_KEY = 'yeding-shelf-view-v1';
let shelfView = (() => {
  try { return localStorage.getItem(SHELF_VIEW_KEY) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
})();
let shelfFilter = 'all';
let shelfQuery = '';

function formatTimeAgo(ts) {
  if (!ts) return '';
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
  return `${Math.floor(diff / 86400)}天前`;
}

function renderResumeCard() {
  const card = $('resumeListenCard');
  const saved = loadLastListened();
  const latestCloudBook = books.reduce((latest, book) => {
    if (book.ttsProgress?.offset == null) return latest;
    return !latest || (book.ttsProgress.updatedAt || 0) > (latest.ttsProgress.updatedAt || 0)
      ? book : latest;
  }, null);
  const savedBook = saved ? books.find(b => b.id === saved.bookId) : null;
  // 始终以最新听书时间戳为准（确保云端同步下来的更新进度能立即接管续听卡片）
  const useSaved = savedBook && (!latestCloudBook || (saved.updatedAt || 0) > (latestCloudBook.ttsProgress.updatedAt || 0));
  const targetBook = useSaved ? savedBook : latestCloudBook;
  if (!targetBook) {
    card.hidden = true;
    card.replaceChildren();
    $('shelfResume').hidden = $('resumeReadCard').hidden;
    return;
  }
  const prog = useSaved ? saved : targetBook.ttsProgress;
  const percent = prog?.percent ?? progressAt(prog?.offset ?? targetBook.position, targetBook.length, targetBook.finished);
  const chapterText = prog?.chapterTitle ? `${prog.chapterTitle} · ` : '';
  renderResumeContents(card, targetBook, '上次听书', `${chapterText}听到 ${percent}%`, percent,
    '继续听', () => openBookAndListen(targetBook, prog));
  card.hidden = false;
  $('shelfResume').hidden = false;
}

function renderReadingResume() {
  const card = $('resumeReadCard');
  const latest = books.reduce((current, book) => {
    if (!book.lastRead || book.finished) return current;
    return !current || book.lastRead > current.lastRead ? book : current;
  }, null);
  card.hidden = !latest;
  if (!latest) {
    card.replaceChildren();
    return;
  }
  const percent = progressAt(latest.position, latest.length);
  renderResumeContents(card, latest, '上次阅读', `读到 ${percent}%`, percent, '继续读', () => openBook(latest));
}

function renderResumeContents(card, book, label, detail, percent, actionLabel, open) {
  const cover = shelfMonogram(book, 'resume-cover');
  const info = element('div', null, 'resume-info');
  info.append(element('span', label, 'resume-label'), element('strong', book.title, 'resume-title'),
    element('span', detail, 'resume-meta'), shelfProgressBar(percent));
  card.replaceChildren(cover, info, button(actionLabel, open, 'resume-btn'));
}

function shelfCoverTone(id) {
  let hash = 0;
  for (const character of String(id)) hash = (Math.imul(hash, 31) + character.codePointAt(0)) >>> 0;
  return String(hash % 6);
}

function shelfMonogram(book, className) {
  const cover = element('span', Array.from(book.title)[0] || '书', className);
  cover.dataset.shelfTone = shelfCoverTone(book.id);
  cover.setAttribute('aria-hidden', 'true');
  return cover;
}

function shelfProgressBar(percent) {
  const bar = element('span', null, 'book-mini-bar');
  const fill = element('span');
  fill.style.width = `${percent}%`;
  bar.append(fill);
  bar.setAttribute('aria-hidden', 'true');
  return bar;
}

function shelfBookProgress(book) {
  const reading = progressAt(book.position, book.length, book.finished);
  if (book.finished) return { percent: 100, label: '已读完' };
  if (book.ttsProgress) {
    const percent = book.ttsProgress.percent ?? reading;
    return { percent, label: `听到 ${percent}%`, listening: true };
  }
  return { percent: reading, label: reading > 0 ? `读到 ${reading}%` : '未读' };
}

function shelfBookMenu(book, className) {
  const more = button('⋯', () => bookActions(book), className);
  more.setAttribute('aria-label', `${book.title}的管理选项`);
  return more;
}

function shelfBookCard(book) {
  const card = element('div', null, 'book-card');
  const open = button(null, () => openBook(book), 'book-card-open');
  const cover = element('span', null, 'book-cover-3d');
  cover.dataset.shelfTone = shelfCoverTone(book.id);
  cover.append(element('span', book.title, 'book-cover-title'));
  if (book.author) cover.append(element('span', book.author, 'book-cover-author'));
  open.append(cover);

  const progress = shelfBookProgress(book);
  const footer = element('div', null, `book-card-footer${progress.listening ? ' is-audio' : ''}`);
  const status = element('div', null, 'book-card-status');
  status.append(element('span', progress.label, 'book-card-meta'), shelfProgressBar(progress.percent));
  footer.append(status, shelfBookMenu(book, 'book-card-more'));
  card.append(open, footer);
  return card;
}

function shelfBookRow(book) {
  const row = element('div', null, 'book-row');
  const open = button(null, () => openBook(book), 'book-open');
  const info = element('span', null, 'book-details');
  const progress = shelfBookProgress(book);
  const chapter = progress.listening ? book.ttsProgress.chapterTitle : '';
  const meta = [book.author, chapter, progress.label].filter(Boolean).join(' · ');
  if (progress.listening) info.classList.add('is-audio');
  info.append(element('strong', book.title), element('small', meta), shelfProgressBar(progress.percent));
  open.append(shelfMonogram(book, 'book-cover'), info);
  row.append(open);
  if (book.ttsProgress) row.append(button('续听', () => openBookAndListen(book), 'row-listen-btn'));
  row.append(shelfBookMenu(book, 'icon-button'));
  return row;
}

function renderShelf() {
  books.sort((a, b) => Math.max(b.lastRead || 0, b.ttsProgress?.updatedAt || 0, b.created || 0)
    - Math.max(a.lastRead || 0, a.ttsProgress?.updatedAt || 0, a.created || 0));

  $('shelfCount').textContent = `${books.length} 本`;
  $('shelfTools').hidden = books.length === 0;
  $('empty').hidden = books.length > 0;
  renderReadingResume();
  renderResumeCard();
  renderShelfBooks();
}

function renderShelfBooks() {
  const nextView = shelfView === 'grid' ? 'list' : 'grid';
  const viewLabel = nextView === 'list' ? '列表' : '封面';
  $('viewToggleLabel').textContent = viewLabel;
  $('viewToggle').setAttribute('aria-label', `切换到${viewLabel}视图`);
  for (const icon of $('viewToggle').querySelectorAll('[data-shelf-view-icon]')) {
    icon.toggleAttribute('hidden', icon.dataset.shelfViewIcon !== nextView);
  }
  for (const filter of $('shelfFilter').querySelectorAll('button')) {
    filter.setAttribute('aria-pressed', String(filter.dataset.filter === shelfFilter));
  }

  const query = shelfQuery.trim().toLowerCase();
  const filtered = books.filter(book => {
    if (query && ![book.title, book.author].some(value => value?.toLowerCase().includes(query))) return false;
    if (shelfFilter === 'reading') return Boolean(book.lastRead && !book.finished);
    if (shelfFilter === 'listened') return Boolean(book.ttsProgress);
    if (shelfFilter === 'finished') return Boolean(book.finished);
    return true;
  });

  const list = $('bookList');
  list.dataset.view = shelfView;

  if (books.length && !filtered.length) {
    const empty = element('div', null, 'shelf-empty-filter');
    const message = element('p', '没有符合条件的小说');
    message.setAttribute('role', 'status');
    empty.append(message, button('清除筛选', () => {
      shelfQuery = $('shelfSearch').value = '';
      shelfFilter = 'all';
      renderShelfBooks();
      $('shelfFilter').querySelector('[data-filter="all"]').focus();
    }));
    list.replaceChildren(empty);
  } else {
    list.replaceChildren(...filtered.map(shelfView === 'grid' ? shelfBookCard : shelfBookRow));
  }
}

function openDialog(title, ...content) {
  dialog.classList.remove('toc-sheet');
  $('dialogTitle').textContent = title;
  $('dialogBody').replaceChildren(...content);
  $('dialogBody').scrollTop = 0;
  if (!dialog.open) dialog.showModal();
}

async function exportTxt(book) {
  try {
    const text = await readText(book.id);
    if (text == null) throw new Error('missing book');
    const url = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/plain;charset=utf-8' }));
    const link = element('a');
    link.href = url;
    link.download = `${book.title}.txt`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    dialog.close();
  } catch {
    dialog.close();
    toast('暂时无法导出这本书。');
  }
}

function bookActions(book) {
  const items = [];
  if (book.ttsProgress) {
    const pct = book.ttsProgress.percent ?? progressAt(book.ttsProgress.offset, book.length, book.finished);
    items.push(button(`🎧 继续听书（${book.ttsProgress.chapterTitle || '上次位置'} · ${pct}%）`, () => {
      dialog.close();
      openBookAndListen(book);
    }, 'dialog-item'));
  } else {
    items.push(button('🎧 开始听这本书', () => {
      dialog.close();
      openBookAndListen(book);
    }, 'dialog-item'));
  }
  if (book.remoteId) {
    items.push(button('⇣ 继续下载 / 更新', () => {
      dialog.close();
      openUpdateForBook(book.remoteId, book.title);
    }, 'dialog-item'));
  }
  items.push(
    button('导出 TXT', () => exportTxt(book), 'dialog-item'),
    button('从书架删除', () => {
      openDialog('删除这本书？', element('p', `《${book.title}》及其阅读进度和书签将从这台设备移除。`), button('确认删除', async event => {
        event.currentTarget.disabled = true;
        try {
          await deleteBook(book.id);
          markLocalDeleted(book.id);
          if (tts.active && tts.bookId === book.id) tts.stop();
          clearRoleVoiceOverrides(book.id);
          books = books.filter(item => item.id !== book.id);
          saveMetaMirror(books);
          if (loadLastListened()?.bookId === book.id) saveLastListened(null);
          renderShelf();
          dialog.close();
          if (loadSyncKey()) {
            pushBookMeta(book, { deleted: true }).catch(() => {});
          }
        } catch {
          dialog.close();
          toast('删除失败。');
        }
      }, 'primary'));
    }, 'dialog-item'),
  );
  openDialog(book.title, ...items);
}

function makeBook(id, title, text) {
  return { id, title, length: text.length, position: 0, finished: false, marks: [], settings: { ...DEFAULT_SETTINGS }, created: Date.now() };
}

async function importBuffer(file, buffer, encoding) {
  let text;
  try {
    text = decodeTxt(buffer, encoding);
  } catch {
    const choices = element('select', null, 'encoding-select');
    choices.setAttribute('aria-label', 'TXT 编码');
    for (const [key, label] of [['utf-8', 'UTF-8'], ['gb18030', 'GB18030 / GBK'], ['utf-16le', 'UTF-16 LE'], ['utf-16be', 'UTF-16 BE']]) {
      const option = element('option', label);
      option.value = key;
      choices.append(option);
    }
    openDialog('选择 TXT 编码', element('p', '请确认文件有正文，再选择编码重新打开。'), choices,
      button('按此编码导入', () => importBuffer(file, buffer, choices.value), 'primary'));
    return;
  }
  const id = globalThis.crypto?.randomUUID?.() ?? `book-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const book = makeBook(id, file.name.replace(/\.txt$/i, '').trim() || '未命名小说', text);
  if (dialog.open) dialog.close();
  try {
    await addBook(book, text);
    clearLocalDeleted(book.id);
    books.push(book);
    saveMetaMirror(books);
    renderShelf();
    if (loadSyncKey()) {
      uploadBookFull(book, text)
        .then(() => { updateCloudBtnState(); toast(`《${book.title}》已同步至私人云书库`); })
        .catch(() => { toast(`《${book.title}》云备份暂未成功，点「云备份 → 立即同步」可重试`); });
    }
    await openBook(book, text);
  } catch {
    toast('导入失败，请检查本机储存空间。');
  }
}

async function importFile(file) {
  if (!file || importBusy) return;
  if (file.size > 30 * 1024 * 1024) return toast('单本 TXT 最大 30 MB。');
  importBusy = true;
  $('importBtn').disabled = true;
  try {
    await importBuffer(file, await file.arrayBuffer(), 'auto');
  } catch {
    toast('无法读取这个文件。');
  } finally {
    importBusy = false;
    $('importBtn').disabled = false;
  }
}

let opening = false;
async function openBook(book, supplied) {
  if (opening || active) return;
  opening = true;
  try {
    let text = supplied ?? await readText(book.id);
    if (!text && loadSyncKey()) {
      toast(`正在从私人云书库补回《${book.title}》正文…`);
      try {
        const recovered = await recoverBookFromCloud(book);
        if (recovered) {
          await putBook(recovered.book, recovered.text);
          book = recovered.book;
          text = recovered.text;
          books = books.map(item => item.id === book.id ? book : item);
        }
      } catch {}
    }
    if (!text) throw new Error('missing text');
    const { chapters, sections, hasHeadings } = indexText(text, book.dl?.manifest);
    active = { book, text, chapters, sections, hasHeadings, sectionIndex: -1, spans: [], page: 0 };
    book.lastRead = Date.now();
    book.settings = { ...DEFAULT_SETTINGS, ...book.settings };
    $('library').hidden = true;
    $('reader').hidden = false;
    document.body.classList.add('reading');
    $('bookLabel').textContent = $('toolbarTitle').textContent = book.title;
    applySettings();
    jumpTo(book.position, { keepFinished: book.finished, fromTts: true });
    syncTtsHighlight();
    syncOrbVisibility();
    viewport.focus({ preventScroll: true });
  } catch {
    if (active) closeReader();
    toast('这本书暂时无法打开。');
  } finally {
    opening = false;
  }
}

function closeReader() {
  if (!active) return;
  if (tts.active) {
    const chunk = tts.getCurrentChunk();
    if (chunk) persistListeningProgress(chunk, tts.getCurrentAudioTime());
  }
  if (active.book.settings.mode === 'scroll' && scrollTimer) updateScrollPosition();
  clearTimeout(scrollTimer);
  scrollTimer = null;
  store(active.book);
  active = null;
  if (dialog.open) dialog.close();
  setMenu(false);
  $('reader').hidden = true;
  $('library').hidden = false;
  document.body.classList.remove('reading');
  delete document.body.dataset.theme;
  setThemeColor();
  passage.replaceChildren();
  renderShelf();
  syncOrbVisibility();
  $('importBtn').focus({ preventScroll: true });
}

function setThemeColor() {
  const color = active ? getComputedStyle(document.body).getPropertyValue('--paper').trim() : '#faf7f2';
  document.querySelector('meta[name="theme-color"]').content = color;
}

function applySettings() {
  const { size, leading, margin, theme, mode, font } = active.book.settings;
  const style = $('reader').style;
  style.setProperty('--reader-size', `${size}px`);
  style.setProperty('--reader-leading', leading);
  style.setProperty('--reader-gutter', `${margin}px`);
  style.setProperty('--reader-font', font === 'serif' ? 'var(--serif)' : 'system-ui, sans-serif');
  document.body.dataset.theme = theme;
  setThemeColor();
  viewport.dataset.mode = mode;
  if ($('nightLabel')) $('nightLabel').textContent = theme === 'night' ? '日间' : '夜间';
}

function renderSection(index) {
  const { start, end, title, headingEnd, chapter } = active.sections[index];
  const text = active.text;
  active.sectionIndex = index;
  active.spans = [];
  const fragment = document.createDocumentFragment();
  const append = (kind, value, from, continued = false) => {
    if (!value) return;
    const node = element(kind, value);
    if (continued) node.classList.add('continued');
    fragment.append(node);
    active.spans.push({ node, start: from, end: from + value.length });
  };
  if (headingEnd > start) {
    append('h1', title, start);
    active.spans[0].end = headingEnd;
  }
  let position = headingEnd;
  for (const line of text.slice(headingEnd, end).split('\n')) {
    const stripped = line.trimStart();
    const from = position + line.length - stripped.length;
    if (stripped.trim()) append('p', stripped, from, position === start && start > 0 && text[start - 1] !== '\n');
    position += line.length + 1;
  }
  if (!active.spans.length) append('p', '\u00a0', start);
  passage.replaceChildren(fragment);
  const previous = active.sections[index - 1];
  const next = active.sections[index + 1];
  $('prevSection').disabled = !previous;
  $('prevSection').textContent = previous?.chapter === chapter ? '上一段' : '上一章';
  if (!next) $('nextSection').textContent = '读完本书';
  else $('nextSection').textContent = next.chapter === chapter ? '下一段' : '下一章';
  syncTtsHighlight();
}

function spanAt(offset) {
  return active.spans.find(span => offset < span.end) ?? active.spans.at(-1);
}

function charRect(span, index) {
  const node = span?.node?.firstChild;
  if (!node || typeof node.data !== 'string' || !node.data.length) {
    return span?.node?.getBoundingClientRect?.() || viewport.getBoundingClientRect();
  }
  const text = node.data;
  let at = Math.min(text.length - 1, Math.max(0, index));
  if (isLowSurrogate(text.charCodeAt(at)) && at > 0) at--;
  const range = document.createRange();
  range.setStart(node, at);
  range.setEnd(node, Math.min(text.length, at + (text.codePointAt(at) > 0xffff ? 2 : 1)));
  return range.getBoundingClientRect();
}

function columnOf(rect) {
  return Math.max(0, Math.floor((rect.left - viewport.getBoundingClientRect().left + viewport.scrollLeft + 1) / (viewport.clientWidth + GAP)));
}

function pageCount() {
  if (!active?.spans?.length) return 1;
  return columnOf(charRect(active.spans.at(-1), Infinity)) + 1;
}

function firstVisibleOffset(test) {
  const section = active.sections[active.sectionIndex];
  let low = 0;
  let high = active.spans.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (test(charRect(active.spans[mid], Infinity))) high = mid;
    else low = mid + 1;
  }
  const span = active.spans[low];
  if (!span) return section.end - 1;
  if (span.node.tagName === 'H1') return span.start;
  low = 0;
  high = span.node.textContent.length - 1;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (test(charRect(span, mid))) high = mid;
    else low = mid + 1;
  }
  if (isLowSurrogate(span.node.textContent.charCodeAt(low))) low--;
  return Math.max(section.start, span.start + low);
}

function currentChapterIndex() {
  return active.sections[active.sectionIndex].chapter;
}

function isChapterEndVisible() {
  const next = active.sections[active.sectionIndex + 1];
  if (next?.chapter === currentChapterIndex()) return false;
  if (active.book.settings.mode === 'page') return active.page >= pageCount() - 1;
  const lastParagraph = active.spans.at(-1).node.getBoundingClientRect();
  const viewportBounds = viewport.getBoundingClientRect();
  return lastParagraph.bottom <= viewportBounds.bottom + 2
    && lastParagraph.right <= viewportBounds.right + 2;
}

function recordChapterProgress(complete = false) {
  const { book, chapters, text } = active;
  book.chapterProgress ??= [];
  const index = currentChapterIndex();
  const { start } = chapters[index];
  const end = chapters[index + 1]?.start ?? text.length;
  const progress = complete || (book.finished && index === chapters.length - 1)
    ? 100
    : progressAt(book.position - start, end - start);
  book.chapterProgress[index] = Math.max(book.chapterProgress[index] || 0, progress);
}

function completeChapterIfSeenToEnd() {
  if (active && isChapterEndVisible()) recordChapterProgress(true);
}

function effectiveCurrentChapterIndex() {
  if (!active) return 0;
  if (tts.active && tts.bookId === active.book.id) {
    const chunk = tts.getCurrentChunk();
    if (chunk) {
      let lo = 0;
      let hi = active.chapters.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (active.chapters[mid].start <= chunk.start) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    }
  }
  return currentChapterIndex();
}

function chapterWordCount(index) {
  const start = active.chapters[index].start;
  const end = active.chapters[index + 1]?.start ?? active.text.length;
  return Math.max(1, end - start);
}

function liveChapterPercent(index, isCurrent) {
  const saved = active.book.chapterProgress?.[index] || 0;
  if (!isCurrent) return saved;
  const start = active.chapters[index].start;
  const end = active.chapters[index + 1]?.start ?? active.text.length;
  const pos = (tts.active && tts.bookId === active.book.id && tts.getCurrentChunk())
    ? tts.getCurrentChunk().start
    : active.book.position;
  const live = progressAt(Math.max(0, pos - start), Math.max(1, end - start), active.book.finished && index === active.chapters.length - 1);
  return Math.max(1, live, saved);
}

function updateChapterRow(row, index, currentIndex) {
  const isCurrent = index === currentIndex;
  const progress = liveChapterPercent(index, isCurrent);
  const isTtsHere = isCurrent && tts.active && tts.bookId === active.book.id;
  row.dataset.state = progress === 100 ? 'read' : progress > 0 ? 'partial' : 'unread';
  if (isCurrent) row.setAttribute('aria-current', 'location');
  else row.removeAttribute('aria-current');

  const ico = row.querySelector('.toc-loc-ico');
  if (ico) ico.hidden = !isCurrent;

  const pct = row.querySelector('.toc-pct');
  if (pct) {
    if (isCurrent) pct.textContent = `读到${progress}%`;
    else if (progress === 100) pct.textContent = '已读';
    else if (progress > 0) pct.textContent = `${progress}%`;
    else pct.textContent = '';
  }

  const meta = row.querySelector('.toc-row-meta');
  if (meta) {
    const words = chapterWordCount(index);
    meta.textContent = isTtsHere
      ? `${words}字 · 正在朗读`
      : `${words}字 · 第${index + 1}章`;
  }
}

function snapTocToCurrent(smooth = false) {
  const list = $('chapterList');
  const scroller = list?.closest('.toc-scroll');
  const current = list?.querySelector('[aria-current="location"]');
  if (!scroller || !current) return;
  // 动态补足底部可滚高度，确保哪怕读到最后一章也能精准顶到第 1 行
  const tailPad = Math.max(48, Math.ceil(scroller.clientHeight - current.offsetHeight));
  list.style.paddingBottom = `${tailPad}px`;
  const targetTop = Math.max(0, current.offsetTop);
  if (smooth && scroller.scrollTo) scroller.scrollTo({ top: targetTop, behavior: 'smooth' });
  else scroller.scrollTop = targetTop;
}

function syncChapterUI() {
  const index = currentChapterIndex();
  const { title } = active.chapters[index];
  $('chapterLabel').textContent = $('jumpChapterTitle').textContent = title;
  $('prevChapter').disabled = index === 0;
  $('nextChapterMenu').disabled = index === active.chapters.length - 1;
  if (!dialog.open) return;
  const list = $('chapterList');
  if (!list) return;
  const effIdx = effectiveCurrentChapterIndex();
  for (const row of list.children) updateChapterRow(row, Number(row.dataset.chapter), effIdx);
  const countEl = dialog.querySelector('.toc-count-label');
  if (countEl) countEl.textContent = `共 ${active.chapters.length} 章 · 当前第 ${effIdx + 1} 章`;
}

function updateProgress() {
  const { position, length, finished } = active.book;
  const percent = progressAt(position, length, finished);
  $('readPercent').textContent = $('jumpValue').textContent = `${percent}%`;
  $('progress').value = finished ? 1000 : Math.min(999, Math.round(position / Math.max(1, length) * 1000));
  syncChapterUI();
}

function jumpTo(offset, { keepFinished = false, endOfSection = false, fromTts = false } = {}) {
  if (!active) return;
  clearTimeout(scrollTimer);
  scrollTimer = null;
  const { text, sections, book } = active;
  const position = Math.max(0, Math.min(text.length - 1, offset));
  const index = sectionAt(sections, position);
  if (index !== active.sectionIndex) renderSection(index);
  const span = spanAt(position);
  if (book.settings.mode === 'page') {
    viewport.scrollTop = 0;
    const page = endOfSection ? pageCount() - 1 : position === sections[index].start ? 0 : columnOf(charRect(span, position - span.start));
    active.page = Math.min(page, pageCount() - 1);
    viewport.scrollLeft = active.page * (viewport.clientWidth + GAP);
  } else {
    viewport.scrollLeft = 0;
    const top = position === sections[index].start ? 0 : viewport.scrollTop + charRect(span, position - span.start).top - viewport.getBoundingClientRect().top;
    viewport.scrollTop = endOfSection ? viewport.scrollHeight : top;
    active.programmaticTop = viewport.scrollTop;
  }
  book.position = endOfSection && book.settings.mode === 'page' && active.page > 0
    ? firstVisibleOffset(rect => columnOf(rect) >= active.page)
    : position;
  book.finished = keepFinished;
  recordChapterProgress();
  updateProgress();
  store(book);
  if (!fromTts && tts.active && active.book.id === tts.bookId) tts.seekToOffset(book.position);
}

function updateScrollPosition() {
  clearTimeout(scrollTimer);
  scrollTimer = null;
  if (!active || active.book.settings.mode !== 'scroll') return;
  const section = active.sections[active.sectionIndex];
  const top = viewport.getBoundingClientRect().top;
  active.book.position = viewport.scrollTop < 2 ? section.start : firstVisibleOffset(rect => rect.bottom > top + 1);
  active.book.finished = false;
  recordChapterProgress(isChapterEndVisible());
  updateProgress();
  store(active.book);
}

function scrollHandler() {
  if (!active || active.book.settings.mode !== 'scroll') return;
  if (active.programmaticTop != null && Math.abs(viewport.scrollTop - active.programmaticTop) < 1) return;
  active.programmaticTop = null;
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(updateScrollPosition, 150);
}

function finishBook() {
  if (scrollTimer) updateScrollPosition();
  if (active.book.finished) return toast('已经读到最后一页。');
  active.book.finished = true;
  recordChapterProgress(true);
  updateProgress();
  store(active.book);
  toast('已读完全书。');
}

function turn(direction) {
  if (!active || active.book.settings.mode !== 'page') return;
  const { sections, sectionIndex, book } = active;
  const page = active.page + direction;
  if (page >= 0 && page < pageCount()) {
    active.page = page;
    viewport.scrollLeft = page * (viewport.clientWidth + GAP);
    book.position = page === 0 ? sections[sectionIndex].start : firstVisibleOffset(rect => columnOf(rect) >= page);
    book.finished = false;
    recordChapterProgress(isChapterEndVisible());
    updateProgress();
    store(book);
  } else if (direction > 0 && sectionIndex + 1 < sections.length) {
    const next = sections[sectionIndex + 1];
    if (next.chapter !== currentChapterIndex()) recordChapterProgress(true);
    jumpTo(next.start);
  } else if (direction < 0 && sectionIndex > 0) {
    jumpTo(sections[sectionIndex - 1].end - 1, { endOfSection: true });
  } else if (direction > 0) {
    finishBook();
  }
}

function setMenu(open) {
  $('readerMenus').hidden = !open;
  $('menuToggle').setAttribute('aria-expanded', open);
  syncOrbVisibility();
}

function toc(initialTab = 'toc') {
  if (!active) return;
  if (scrollTimer) updateScrollPosition();
  const { book, chapters, text } = active;
  const currentIndex = effectiveCurrentChapterIndex();
  let reversed = false;
  let activeTab = initialTab === 'marks' ? 'marks' : 'toc';

  const go = position => {
    completeChapterIfSeenToEnd();
    dialog.close();
    setMenu(false);
    jumpTo(position);
    if (!listenViewOpen) viewport.focus({ preventScroll: true });
  };

  // 顶部书籍头卡（番茄同款：封面 + 书名 + 字数 + 搜全文 + 关闭）
  const head = element('div', null, 'toc-head');
  const tone = Math.max(0, books.indexOf(book)) % 6;
  const cover = element('div', Array.from(book.title)[0] || '书', 'toc-cover');
  cover.dataset.tone = String(tone);

  const info = element('div', null, 'toc-head-info');
  const totalWords = text.length >= 10000
    ? `${(text.length / 10000).toFixed(1)}万字`
    : `${text.length}字`;
  const bookPct = progressAt(book.position, book.length, book.finished);
  info.append(
    element('strong', book.title, 'toc-book-title'),
    element('span', `${totalWords} · 已读 ${bookPct}%`, 'toc-book-sub'),
  );

  const searchToggle = element('button', null, 'toc-search-pill');
  searchToggle.type = 'button';
  searchToggle.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><span>搜全文</span>';

  const closeBtn = button('×', () => dialog.close(), 'toc-close-btn');
  closeBtn.setAttribute('aria-label', '关闭目录');

  head.append(cover, info, searchToggle, closeBtn);

  // 搜索输入框（点「搜全文」展开，支持同时搜章节名与正文）
  const searchWrap = element('div', null, 'toc-search-wrap');
  searchWrap.hidden = true;
  const search = element('input', null, 'search-input');
  search.type = 'search';
  search.placeholder = '输入章节名或正文关键词…';
  search.setAttribute('aria-label', '搜索目录与正文');
  searchWrap.append(search);

  // 标签栏：目录 / 书签
  const tabs = element('div', null, 'toc-tabs');
  tabs.setAttribute('role', 'tablist');
  const tabToc = element('button', '目录', 'toc-tab');
  tabToc.type = 'button';
  tabToc.setAttribute('role', 'tab');
  const tabMarks = element('button', book.marks.length ? `书签 ${book.marks.length}` : '书签', 'toc-tab');
  tabMarks.type = 'button';
  tabMarks.setAttribute('role', 'tab');
  tabs.append(tabToc, tabMarks);

  // 副工具条：共 N 章 · 当前第 X 章 | 定位 | 倒序
  const subbar = element('div', null, 'toc-subbar');
  const countLabel = element('span', `共 ${chapters.length} 章 · 当前第 ${currentIndex + 1} 章`, 'toc-count-label');
  const subActions = element('div', null, 'toc-sub-actions');
  const locateBtn = button('定位', () => snapTocToCurrent(true), 'toc-sub-btn');
  const sortBtn = button('倒序', () => {
    reversed = !reversed;
    sortBtn.textContent = reversed ? '正序' : '倒序';
    renderChapterRows();
    scrollWrap.scrollTop = 0;
  }, 'toc-sub-btn');
  subActions.append(locateBtn, sortBtn);
  subbar.append(countLabel, subActions);

  // 独立滚动容器（保证头部与工具条吸顶，当前章可精准顶到第一行）
  const scrollWrap = element('div', null, 'toc-scroll');
  const results = element('div', null, 'toc-search-results');
  results.hidden = true;
  const chapterList = element('div', null, 'toc-list');
  chapterList.id = 'chapterList';
  const marksPane = element('div', null, 'toc-marks-pane');
  marksPane.hidden = true;

  const LOC_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/></svg>';

  function renderChapterRows() {
    const effIdx = effectiveCurrentChapterIndex();
    countLabel.textContent = `共 ${chapters.length} 章 · 当前第 ${effIdx + 1} 章`;
    const frag = document.createDocumentFragment();
    const order = reversed
      ? chapters.map((ch, i) => [ch, i]).reverse()
      : chapters.map((ch, i) => [ch, i]);

    for (const [{ title, start }, index] of order) {
      const row = element('button', null, 'toc-row');
      row.type = 'button';
      row.dataset.chapter = String(index);
      row.onclick = () => go(start);

      const top = element('div', null, 'toc-row-top');
      const left = element('div', null, 'toc-row-left');
      const ico = element('span', null, 'toc-loc-ico');
      ico.innerHTML = LOC_SVG;
      const name = element('span', title, 'toc-row-title');
      left.append(ico, name);
      const pct = element('span', '', 'toc-pct');
      top.append(left, pct);

      const meta = element('div', '', 'toc-row-meta');
      row.append(top, meta);
      updateChapterRow(row, index, effIdx);
      frag.append(row);
    }
    chapterList.replaceChildren(frag);
  }

  function renderMarksPane() {
    marksPane.replaceChildren();
    const addBtn = button('＋ 添加当前位置为书签', () => {
      addMark();
      tabMarks.textContent = book.marks.length ? `书签 ${book.marks.length}` : '书签';
      renderMarksPane();
    }, 'toc-add-mark');
    marksPane.append(addBtn);
    if (!book.marks.length) {
      marksPane.append(element('p', '还没有书签，阅读时可随时点右上角「书签＋」收藏。', 'toc-empty-note'));
      return;
    }
    for (const mark of book.marks) {
      const row = element('div', null, 'dialog-row');
      const remove = button('×', () => {
        removeMark(book, mark);
        store(book);
        tabMarks.textContent = book.marks.length ? `书签 ${book.marks.length}` : '书签';
        renderMarksPane();
      }, 'icon-button');
      remove.setAttribute('aria-label', `删除书签 ${mark.label}`);
      row.append(button(`${mark.label} · ${mark.snippet}`, () => go(mark.position)), remove);
      marksPane.append(row);
    }
  }

  function syncTabUI() {
    const isToc = activeTab === 'toc';
    tabToc.setAttribute('aria-selected', String(isToc));
    tabMarks.setAttribute('aria-selected', String(!isToc));
    subbar.hidden = !isToc || !results.hidden;
    chapterList.hidden = !isToc || !results.hidden;
    marksPane.hidden = isToc || !results.hidden;
    if (!isToc) renderMarksPane();
  }

  tabToc.onclick = () => {
    activeTab = 'toc';
    search.value = '';
    results.hidden = true;
    syncTabUI();
  };
  tabMarks.onclick = () => {
    activeTab = 'marks';
    search.value = '';
    results.hidden = true;
    syncTabUI();
  };

  searchToggle.onclick = () => {
    searchWrap.hidden = !searchWrap.hidden;
    if (!searchWrap.hidden) {
      search.focus();
    } else {
      search.value = '';
      results.hidden = true;
      syncTabUI();
    }
  };

  search.oninput = () => {
    const query = search.value.trim();
    results.replaceChildren();
    if (!query) {
      results.hidden = true;
      syncTabUI();
      return;
    }
    results.hidden = false;
    subbar.hidden = true;
    chapterList.hidden = true;
    marksPane.hidden = true;

    const lower = query.toLowerCase();
    const matchedChapters = chapters.filter(c => c.title.toLowerCase().includes(lower)).slice(0, 20);
    if (matchedChapters.length) {
      results.append(element('p', `匹配章节（${matchedChapters.length}）`, 'toc-search-group'));
      for (const ch of matchedChapters) {
        results.append(button(ch.title, () => go(ch.start), 'dialog-item'));
      }
    }

    let pos = text.indexOf(query);
    let count = 0;
    const bodyHits = [];
    while (pos !== -1 && count < 40) {
      const hit = pos;
      const snippet = text.slice(Math.max(0, pos - 10), pos + query.length + 28).replace(/\s+/g, ' ');
      bodyHits.push(button(snippet, () => go(hit), 'dialog-item'));
      count++;
      pos = text.indexOf(query, pos + query.length);
    }
    if (bodyHits.length) {
      results.append(element('p', `正文结果（${count}${pos !== -1 ? '+' : ''}）`, 'toc-search-group'), ...bodyHits);
    }
    if (!matchedChapters.length && !bodyHits.length) {
      results.append(element('p', '未找到匹配的章节或正文。', 'toc-empty-note'));
    }
  };

  renderChapterRows();
  if (!active.hasHeadings) {
    scrollWrap.append(element('p', '未识别到常见章节标题，可点右上角「搜全文」跳转。', 'toc-empty-note'));
  }
  scrollWrap.append(results, chapterList, marksPane);

  openDialog('目录', head, tabs, searchWrap, subbar, scrollWrap);
  dialog.classList.add('toc-sheet');
  syncTabUI();
  // 双帧确保 Safari/Chrome 完成布局后，精准把当前章顶到可视列表第 1 行
  requestAnimationFrame(() => requestAnimationFrame(() => snapTocToCurrent(false)));
}

function addMark() {
  if (scrollTimer) updateScrollPosition();
  const { book, text, sections, sectionIndex } = active;
  if (book.marks.some(mark => mark.position === book.position)) return toast('这个位置已有书签。');
  const snippet = text.slice(book.position, book.position + 54).replace(/\s+/g, ' ').trim();
  const updatedAt = Math.max(Date.now(), Number(book.markDeletes?.[book.position] || 0) + 1);
  book.marks.push({ position: book.position, label: sections[sectionIndex].title, snippet, updatedAt });
  book.marks.sort((a, b) => a.position - b.position);
  store(book);
  toast('已添加书签。');
}

function removeMark(book, mark) {
  book.marks = book.marks.filter(item => item !== mark);
  const deletedAt = Math.max(Date.now(), Number(mark.updatedAt) || 0);
  book.markDeletes = { ...book.markDeletes, [mark.position]: deletedAt };
}

function bookmarks() {
  const { book } = active;
  if (!book.marks.length) return openDialog('书签', element('p', '还没有书签。可从阅读菜单添加。'));
  openDialog('书签', ...book.marks.map(mark => {
    const row = element('div', null, 'dialog-row');
    const remove = button('×', () => {
      removeMark(book, mark);
      store(book);
      bookmarks();
    }, 'icon-button');
    remove.setAttribute('aria-label', `删除书签 ${mark.label} ${mark.snippet}`);
    row.append(button(`${mark.label} · ${mark.snippet}`, () => {
      dialog.close();
      setMenu(false);
      jumpTo(mark.position);
    }), remove);
    return row;
  }));
}

function settings() {
  const { book } = active;
  function change(key, value) {
    if (scrollTimer) updateScrollPosition();
    book.settings[key] = value;
    applySettings();
    jumpTo(book.position, { keepFinished: book.finished });
  }
  function range(label, key, min, max, step, unit) {
    const row = element('div', null, 'settings-row');
    const wrap = element('label', null, 'setting-label');
    const display = element('output', `${book.settings[key]}${unit}`);
    const input = element('input');
    input.id = `setting-${key}`;
    wrap.htmlFor = input.id;
    wrap.append(element('span', label), display);
    Object.assign(input, { type: 'range', min, max, step, value: book.settings[key] });
    input.oninput = () => {
      const value = Number(input.value);
      display.value = `${value}${unit}`;
      change(key, value);
    };
    row.append(wrap, input);
    return row;
  }
  function choices(label, key, options) {
    const row = element('div', null, 'settings-row');
    const items = element('div', null, 'choices');
    items.setAttribute('role', 'group');
    items.setAttribute('aria-label', label);
    for (const [value, caption] of options) {
      const item = button(caption, () => {
        change(key, value);
        for (const entry of items.children) entry.setAttribute('aria-pressed', entry === item);
      });
      item.setAttribute('aria-pressed', book.settings[key] === value);
      items.append(item);
    }
    row.append(element('p', label), items);
    return row;
  }
  openDialog('阅读设置', choices('翻页方式', 'mode', [['page', '左右翻页'], ['scroll', '上下滚动']]),
    choices('背景', 'theme', [['white', '纸白'], ['paper', '暖纸'], ['green', '护眼'], ['night', '夜间']]),
    choices('字体', 'font', [['serif', '宋体'], ['sans', '系统字体']]), range('字号', 'size', 16, 32, 1, ' px'),
    range('行距', 'leading', 1.4, 2.4, .1, ''), range('页边距', 'margin', 14, 40, 2, ' px'));
}

$('importBtn').onclick = () => $('fileInput').click();

// 番茄小说下载：服务端取正文，这里只负责把结果落进本机书架。
setupDownload({
  findBookByRemote: remoteId => books.find(b => b.remoteId === remoteId) || null,
  loadBookByRemote: async remoteId => (await listBooks()).find(book => book.remoteId === remoteId) || null,
  onRemoteBookSaved: async () => {
    books = await listBooks();
    renderShelf();
  },
  onShow: () => {
    shelfScroll = window.scrollY;
    $('library').hidden = true;
    syncOrbVisibility();
  },
  onClose: () => {
    $('library').hidden = false;
    window.scrollTo(0, shelfScroll);
    syncOrbVisibility();
  },
  readText: id => readText(id),
  readDownloadRows,
  saveDownloadRows,
  clearDownloadRows,
  upsertBook: async ({ title, author, remoteId, text, dl, taskId, previousBook }) => {
    let book = previousBook ? { ...previousBook } : makeBook(
      globalThis.crypto?.randomUUID?.() ?? `book-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      String(title || '未命名小说').trim(),
      text,
    );
    if (author) book.author = author;
    book.remoteId = remoteId;
    book.source = 'fanqie';
    book.dl = dl;
    book.textUpdatedAt = dl.updatedAt;
    delete book.textHash;
    book.length = text.length;
    if (book.position > text.length) book.position = text.length;
    const writing = publishDownloadedBook(book, text, taskId, previousBook);
    shelfTextWrites.set(book.id, writing);
    try {
      book = await writing;
      clearLocalDeleted(book.id);
      if (books.some(item => item.id === book.id)) books = books.map(item => item.id === book.id ? book : item);
      else books.push(book);
    } finally {
      shelfTextWrites.delete(book.id);
    }
    saveMetaMirror(books);
    renderShelf();
    if (loadSyncKey()) {
      uploadBookFull(book, text)
        .then(() => { updateCloudBtnState(); toast(`《${book.title}》已同步至私人云书库`); })
        .catch(() => {});
    }
    return book;
  },
  openBook: book => openBook(book),
  toast,
});
$('fileInput').onchange = event => {
  const file = event.currentTarget.files?.[0];
  event.currentTarget.value = '';
  importFile(file);
};
$('sampleBtn').onclick = async event => {
  const trigger = event.currentTarget;
  trigger.disabled = true;
  try {
    let book = books.find(item => item.id === SAMPLE.id);
    if (!book) {
      book = makeBook(SAMPLE.id, SAMPLE.title, SAMPLE.text);
      await addBook(book, SAMPLE.text);
      books.push(book);
      renderShelf();
    }
    await openBook(book, SAMPLE.text);
  } catch {
    toast('本机存储暂时不可用。');
  } finally {
    trigger.disabled = false;
  }
};
$('backShelf').onclick = closeReader;
$('hideMenu').onclick = () => setMenu(false);
$('menuToggle').onclick = () => setMenu($('readerMenus').hidden);
async function openBookAndListen(book, progress = book.ttsProgress) {
  const resumeOffset = progress?.offset ?? book.position ?? 0;
  const resumeTime = progress?.audioTime ?? 0;
  if (active && active.book.id !== book.id) closeReader();
  if (!active) await openBook(book);
  if (!active || active.book.id !== book.id) return;
  await tts.start(active.book.id, active.book.title, active.text, active.chapters, resumeOffset, resumeTime);
  setListenView(true);
}

$('viewToggle').onclick = () => {
  shelfView = shelfView === 'grid' ? 'list' : 'grid';
  try { localStorage.setItem(SHELF_VIEW_KEY, shelfView); } catch {}
  renderShelfBooks();
};
$('shelfSearch').oninput = event => {
  shelfQuery = event.target.value;
  renderShelfBooks();
};
for (const btn of $('shelfFilter').querySelectorAll('button')) {
  btn.onclick = () => {
    shelfFilter = btn.dataset.filter;
    renderShelfBooks();
  };
}

$('tocBtn').onclick = toc;
$('nightToggleBtn').onclick = () => {
  if (!active) return;
  const cur = active.book.settings.theme;
  active.book.settings.theme = cur === 'night' ? 'paper' : 'night';
  applySettings();
  store(active.book);
};

function startOrToggleListen({ preferSaved = false, openView = true } = {}) {
  if (!active) return;
  setMenu(false);
  if (tts.active && tts.bookId === active.book.id) {
    if (openView) setListenView(true);
    else tts.togglePlay();
    return;
  }
  const saved = active.book.ttsProgress;
  const useSaved = Boolean(preferSaved && saved?.offset != null);
  const startAt = useSaved ? saved.offset : active.book.position;
  const resumeTime = useSaved ? (saved.audioTime || 0) : 0;
  tts.start(active.book.id, active.book.title, active.text, active.chapters, startAt, resumeTime);
  if (openView) setListenView(true);
  if (!useSaved && saved?.offset != null && Math.abs(saved.offset - active.book.position) > 200) {
    toast('已从当前页首段开始听（点「定时」可回到上次听书点）');
  }
}

$('listenFloatBtn').onclick = () => {
  if (!active) return;
  const hasSaved = active.book.ttsProgress?.offset != null;
  const closeToSaved = hasSaved && Math.abs(active.book.ttsProgress.offset - active.book.position) <= 200;
  startOrToggleListen({ preferSaved: closeToSaved, openView: true });
};
$('bookmarksBtn').onclick = bookmarks;
$('markBtn').onclick = addMark;
$('settingsBtn').onclick = settings;

const RATE_STEPS = [1.0, 1.25, 1.5, 1.75, 2.0, 0.85];
let highlightedChunk = null;
let listenViewOpen = false;
let lastTtsState = null;

function findListeningBook() {
  if (!tts.bookId) return null;
  if (active?.book.id === tts.bookId) return active.book;
  return books.find(b => b.id === tts.bookId) || null;
}

function getBookTone(bookId) {
  const idx = books.findIndex(b => b.id === bookId);
  return String(idx >= 0 ? idx % 6 : 0);
}

// 1:1 番茄四态控件显隐：
// - 图 1（阅读页无菜单）：完全隐藏悬浮按钮与胶囊，屏幕 100% 干净；
// - 图 2（阅读页点屏幕 + 未听书）：右下角浮现深棕「听」小圆圈；
// - 图 3（阅读页点屏幕 + 正在听书）：左下角浮现半透明听书胶囊 + 正文每段前出现 (▶) 点击即读；
// - 书架页 + 正在听书：左下角常驻半透明听书胶囊，返回书架不暂停；
// - 图 4（打开智能朗读全屏页）：隐藏悬浮按钮与胶囊。
function syncOrbVisibility() {
  const floatBtn = $('listenFloatBtn');
  const capsule = $('ttsCapsule');
  const readerEl = $('reader');
  const inReader = Boolean(active && !readerEl.hidden);
  const menuOpen = inReader && !$('readerMenus').hidden;

  if (listenViewOpen || !$('downloadPage').hidden) {
    floatBtn.hidden = true;
    capsule.hidden = true;
    readerEl.classList.remove('tts-pick-mode');
    return;
  }

  if (!tts.active) {
    capsule.hidden = true;
    readerEl.classList.remove('tts-pick-mode');
    floatBtn.hidden = !(inReader && menuOpen);
    return;
  }

  if (!inReader) {
    floatBtn.hidden = true;
    capsule.classList.remove('in-reader-menu');
    capsule.hidden = false;
    readerEl.classList.remove('tts-pick-mode');
  } else {
    const sameBook = active.book.id === tts.bookId;
    floatBtn.hidden = !(menuOpen && !sameBook);
    capsule.classList.toggle('in-reader-menu', menuOpen);
    capsule.hidden = !menuOpen;
    readerEl.classList.toggle('tts-pick-mode', menuOpen && sameBook);
  }
}

function setListenView(open) {
  listenViewOpen = Boolean(open && tts.active);
  $('listenView').hidden = !listenViewOpen;
  if (listenViewOpen) {
    setMenu(false);
    renderListenView(lastTtsState);
  }
  syncOrbVisibility();
}

const SVG_LISTEN_PLAY = '<svg width="34" height="34" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7.5 4.8a1.5 1.5 0 0 1 2.25-1.3l11.2 6.5a1.5 1.5 0 0 1 0 2.6l-11.2 6.5a1.5 1.5 0 0 1-2.25-1.3V4.8z"/></svg>';
const SVG_LISTEN_PAUSE = '<svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5.5" y="4.5" width="4.4" height="15" rx="2"/><rect x="14.1" y="4.5" width="4.4" height="15" rx="2"/></svg>';
const SVG_LISTEN_LOAD = '<svg class="tts-spin-ico" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 3a9 9 0 1 1-6.36 2.64"/></svg>';
const SVG_CAPSULE_PLAY = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.2a1.4 1.4 0 0 1 2.1-1.2l9.6 5.6a1.4 1.4 0 0 1 0 2.4l-9.6 5.6A1.4 1.4 0 0 1 8 16.4V5.2z"/></svg>';
const SVG_CAPSULE_PAUSE = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.6"/><rect x="14" y="5" width="4" height="14" rx="1.6"/></svg>';
const SVG_CAPSULE_LOAD = '<svg class="tts-spin-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 3a9 9 0 1 1-6.36 2.64"/></svg>';

function stepListenChapter(delta) {
  if (!tts.active || !tts.chunks.length) return;
  const cur = tts.getCurrentChunk();
  if (!cur) return;
  const lastCh = tts.chunks.at(-1)?.chapterIndex ?? 0;
  if (lastCh === 0) {
    tts.stepChunk(delta);
    return;
  }
  const targetCh = cur.chapterIndex + delta;
  const hit = tts.chunks.find(c => c.chapterIndex === targetCh);
  if (hit) {
    tts.stepChunk(hit.index - tts.chunkIndex);
    toast(delta > 0 ? `下一章：${hit.chapterTitle}` : `上一章：${hit.chapterTitle}`);
  } else {
    toast(delta > 0 ? '已经是最后一章了' : '已经是第一章了');
  }
}

function renderListenView(state) {
  if (!listenViewOpen || !tts.active) return;
  const book = findListeningBook();
  const title = book?.title || tts.bookTitle || '苹果小说';
  const tone = getBookTone(tts.bookId);
  const cover = $('listenCover');
  cover.textContent = Array.from(title)[0] || '书';
  cover.dataset.tone = tone;
  $('listenBookTitle').textContent = title;

  const chunk = state?.chunk || tts.getCurrentChunk();
  const chapterName = chunk?.chapterTitle || title;
  $('listenChapter').textContent = chapterName;
  $('listenReadChapter').textContent = chapterName;

  const totalLen = Math.max(1, book?.length || 1);
  const pct = chunk ? progressAt(chunk.start, totalLen, Boolean(book?.finished)) : 0;
  $('listenProgressText').textContent = `${pct}%`;
  $('listenProgressFill').style.width = `${pct}%`;

  const loading = Boolean(state?.loading);
  const playing = Boolean(state?.playing);
  $('listenPlayBtn').innerHTML = loading ? SVG_LISTEN_LOAD : playing ? SVG_LISTEN_PAUSE : SVG_LISTEN_PLAY;
  const curCh = chunk?.chapterIndex ?? 0;
  const lastCh = tts.chunks.at(-1)?.chapterIndex ?? 0;
  $('listenPrevBtn').disabled = lastCh > 0 ? curCh <= 0 : tts.chunkIndex <= 0;
  $('listenNextBtn').disabled = lastCh > 0 ? curCh >= lastCh : tts.chunkIndex >= tts.chunks.length - 1;
  $('listenRateLabel').textContent = `${Number(state?.rate ?? tts.settings.rate).toFixed(2).replace(/\.?0+$/, '')}x`;
  $('listenSleepLabel').textContent = state?.sleepLabel || tts.getSleepLabel();
  $('listenSleepBtn').dataset.active = String((state?.sleepMode ?? tts.sleepMode) !== 'off');

  // 底部「音色设置」卡内直出 2 个常用音色快切卡（图 4 风格）
  const activeVoice = state?.voice || tts.settings.voice;
  const quickVoices = $('listenQuickVoices');
  const featured = EDGE_VOICES.slice(0, 2);
  quickVoices.replaceChildren(...featured.map(v => {
    const chip = button(null, () => {
      tts.updateSettings({ voice: v.id, customVoice: '' });
      toast(`已切换：${v.name}`);
    }, 'quick-voice-chip');
    chip.setAttribute('aria-pressed', String(!tts.settings.customVoice && activeVoice === v.id));
    if (v.badge) chip.append(element('span', v.badge, 'qv-tag'));
    chip.append(element('strong', v.name.replace(' · 多角色', '')), element('small', v.desc.split(' · ')[0]));
    return chip;
  }));

  // 渲染上下渐隐的朗读正文（点击任意段直接跳转）
  const lyrics = $('listenLyrics');
  const curIdx = tts.chunkIndex;
  const start = Math.max(0, curIdx - 1);
  const end = Math.min(tts.chunks.length - 1, curIdx + 2);
  const nodes = [];
  for (let i = start; i <= end; i++) {
    const item = tts.chunks[i];
    if (!item) continue;
    const line = button(item.text.replace(/\n+/g, ' '), () => {
      if (i !== tts.chunkIndex) tts.stepChunk(i - tts.chunkIndex);
    }, `listen-line${i === curIdx ? ' is-current' : ''}`);
    nodes.push(line);
  }
  lyrics.replaceChildren(...nodes);
}

function persistListeningProgress(chunk, audioTime = 0) {
  const book = findListeningBook();
  if (!book || !chunk) return;
  const percent = progressAt(chunk.start, book.length, book.finished);
  const record = {
    bookId: book.id,
    bookTitle: book.title,
    offset: chunk.start,
    audioTime: Number(audioTime) || 0,
    chapterTitle: chunk.chapterTitle || '',
    snippet: chunk.text.replace(/\s+/g, ' ').slice(0, 36),
    percent,
    updatedAt: Date.now(),
  };
  book.ttsProgress = {
    offset: record.offset,
    audioTime: record.audioTime,
    chapterTitle: record.chapterTitle,
    snippet: record.snippet,
    percent: record.percent,
    updatedAt: record.updatedAt,
  };
  saveLastListened(record);
  store(book);
  if (!active) renderResumeCard();
}

function followTtsChunk(chunk) {
  if (!active || active.book.id !== tts.bookId || !chunk) return;
  const { book, sections } = active;
  const targetSection = sectionAt(sections, chunk.start);
  if (targetSection !== active.sectionIndex) {
    jumpTo(chunk.start, { fromTts: true });
    return;
  }
  const span = spanAt(chunk.start);
  if (!span) {
    jumpTo(chunk.start, { fromTts: true });
    return;
  }
  if (book.settings.mode === 'page') {
    const col = columnOf(charRect(span, chunk.start - span.start));
    if (col !== active.page) {
      jumpTo(chunk.start, { fromTts: true });
      return;
    }
  } else {
    const rect = span.node.getBoundingClientRect();
    const vp = viewport.getBoundingClientRect();
    if (rect.top < vp.top + 16 || rect.bottom > vp.bottom - 36) {
      span.node.scrollIntoView({ behavior: 'smooth', block: 'center' });
      active.programmaticTop = viewport.scrollTop;
    }
  }
  book.position = chunk.start;
  book.finished = false;
  recordChapterProgress();
  updateProgress();
  store(book);
}

function syncTtsHighlight(chunk = highlightedChunk) {
  highlightedChunk = chunk;
  if (!active) return;
  const sameBook = tts.active && active.book.id === tts.bookId;
  for (const span of active.spans) {
    const hit = Boolean(sameBook && chunk && span.end > chunk.start && span.start < chunk.end);
    span.node.classList.toggle('tts-reading', hit);
  }
}

function renderTtsBar(state) {
  lastTtsState = state;
  if (!state.active) {
    listenViewOpen = false;
    $('listenView').hidden = true;
    syncOrbVisibility();
    return;
  }

  const book = findListeningBook();
  const title = book?.title || tts.bookTitle || '书';
  const playing = Boolean(state.playing && !state.loading);
  $('ttsCapsule').dataset.playing = String(playing);
  $('capsuleDisc').dataset.tone = getBookTone(tts.bookId);
  $('capsuleChar').textContent = Array.from(title)[0] || '书';
  $('capsulePlayBtn').innerHTML = state.loading ? SVG_CAPSULE_LOAD : state.playing ? SVG_CAPSULE_PAUSE : SVG_CAPSULE_PLAY;
  syncOrbVisibility();

  if (listenViewOpen) renderListenView(state);
}

const tts = new TtsController({
  onChunkChange(chunk) {
    persistListeningProgress(chunk, 0);
    followTtsChunk(chunk);
    if (listenViewOpen) renderListenView(lastTtsState);
  },
  onPauseProgress(chunk, audioTime) {
    persistListeningProgress(chunk, audioTime);
  },
  onHighlight(chunk) {
    syncTtsHighlight(chunk);
  },
  onStateChange(state) {
    renderTtsBar(state);
  },
  onBookEnd() {
    if (active && active.book.id === tts.bookId) finishBook();
    else toast('已听完全书。');
  },
  onToast(message) {
    toast(message);
  },
  onNeedConfig() {
    if (!dialog.open) openTtsSettings();
  },
});

async function jumpListenToReader() {
  const targetBook = findListeningBook();
  const curChunk = tts.getCurrentChunk();
  setListenView(false);
  if (!targetBook) return;
  if (active && active.book.id !== targetBook.id) closeReader();
  if (!active) await openBook(targetBook);
  if (active && curChunk) {
    jumpTo(curChunk.start, { fromTts: true });
    syncTtsHighlight(curChunk);
  }
}

async function openListenToc() {
  const targetBook = findListeningBook();
  if (!targetBook) return;
  if (active && active.book.id !== targetBook.id) closeReader();
  if (!active) await openBook(targetBook);
  if (active) toc();
}

$('capsuleOpenBtn').onclick = () => setListenView(true);
$('capsulePlayBtn').onclick = () => tts.togglePlay();
$('capsuleVoiceBtn').onclick = () => openTtsSettings();
$('capsuleCloseBtn').onclick = () => {
  tts.stop();
  toast('已退出听书。');
};

$('listenMinBtn').onclick = () => setListenView(false);
$('listenExitBtn').onclick = () => {
  tts.stop();
  setListenView(false);
  toast('已退出听书。');
};
$('listenBookRow').onclick = openListenToc;
$('listenTocBtn').onclick = openListenToc;
$('listenToReaderBtn').onclick = jumpListenToReader;
$('listenReadCard').onclick = jumpListenToReader;
$('listenPlayBtn').onclick = () => tts.togglePlay();
$('listenPrevBtn').onclick = () => stepListenChapter(-1);
$('listenNextBtn').onclick = () => stepListenChapter(1);
$('listenBackSec').onclick = () => tts.stepChunk(-1);
$('listenVoiceCardHead').onclick = openTtsSettings;
$('listenVoiceMoreBtn').onclick = openTtsSettings;
$('listenMoreBtn').onclick = openTtsSettings;
$('listenRateBtn').onclick = () => {
  const idx = RATE_STEPS.indexOf(Number(tts.settings.rate));
  const next = RATE_STEPS[(idx + 1) % RATE_STEPS.length];
  tts.updateSettings({ rate: next });
  toast(`语速已切至 ${next}x`);
};
$('listenSleepBtn').onclick = () => openSleepDialog();

function openSleepDialog() {
  const wrap = element('div', null, 'settings-row');
  const items = element('div', null, 'choices');
  items.style.flexWrap = 'wrap';
  for (const opt of SLEEP_OPTIONS) {
    const btn = button(opt.label, () => {
      tts.setSleepMode(opt.value);
      dialog.close();
      toast(opt.value === 'off' ? '已关闭定时。' : `已设置定时：${opt.label}`);
    });
    btn.setAttribute('aria-pressed', String(tts.sleepMode === opt.value));
    items.append(btn);
  }
  wrap.append(element('p', '定时暂停播放'), items);

  const extra = [];
  const saved = active?.book?.ttsProgress;
  if (saved?.offset != null) {
    const pct = saved.percent ?? progressAt(saved.offset, active.book.length, active.book.finished);
    const backBtn = button(`回到上次听书位置（${saved.chapterTitle || '断点'} · ${pct}%）`, () => {
      dialog.close();
      if (active) tts.start(active.book.id, active.book.title, active.text, active.chapters, saved.offset, saved.audioTime || 0);
    }, 'primary');
    backBtn.style.width = '100%';
    backBtn.style.marginTop = '12px';
    extra.push(backBtn);
  }

  const reread = button('从当前阅读页重新开始朗读', () => {
    dialog.close();
    if (active) tts.start(active.book.id, active.book.title, active.text, active.chapters, active.book.position);
  }, 'secondary');
  reread.style.width = '100%';
  reread.style.marginTop = '8px';
  extra.push(reread);

  openDialog('定时与续听', wrap, ...extra);
}

function openRoleVoiceSettings() {
  const book = findListeningBook();
  if (!tts.active || !book) return;
  const { nearby, chapter } = tts.getRoleVoiceCandidates();
  let overrides = loadRoleVoiceOverrides(book.id);
  const panel = element('div', null, 'role-voice-panel');
  const status = element('p', null, 'role-voice-status');
  status.setAttribute('role', 'status');
  const recent = element('section', null, 'role-voice-recent');
  const chapterDetails = element('details', null, 'role-voice-details');
  const savedDetails = element('details', null, 'role-voice-details');
  const savedSummary = element('summary', '已纠正的角色');
  const savedList = element('div', null, 'role-voice-list');

  const makeRow = name => {
    const row = element('label', null, 'role-voice-row');
    const choices = element('select', null, 'encoding-select');
    choices.dataset.roleVoice = name;
    choices.setAttribute('aria-label', `${name}的音色`);
    for (const [mode, label] of [['', '自动'], ['male', '男声'], ['female', '女声']]) {
      const option = element('option', label);
      option.value = mode;
      choices.append(option);
    }
    choices.value = overrides.get(name) || '';
    choices.onchange = () => {
      try {
        const wasSaved = overrides.has(name);
        const focusInSaved = savedList.contains(choices);
        overrides = tts.setRoleVoiceOverride(book.id, name, choices.value);
        for (const control of panel.querySelectorAll('[data-role-voice]')) {
          if (control.dataset.roleVoice === name) control.value = overrides.get(name) || '';
        }
        if (wasSaved !== overrides.has(name)) renderSaved();
        if (focusInSaved && !overrides.has(name)) {
          const alternate = Array.from(panel.querySelectorAll('select[data-role-voice]'))
            .find(control => control.dataset.roleVoice === name && control.getClientRects().length);
          (alternate || (savedDetails.hidden ? back : savedSummary)).focus();
        }
        status.textContent = overrides.has(name) ? `已为${name}设置音色` : `${name}已恢复自动分声`;
      } catch {
        choices.value = overrides.get(name) || '';
        status.textContent = '音色纠正未保存，请检查本机存储。';
      }
    };
    row.append(element('span', name), choices);
    return row;
  };
  const renderSaved = () => {
    savedDetails.hidden = overrides.size === 0;
    savedSummary.textContent = `已纠正的角色（${overrides.size}）`;
    savedList.replaceChildren(...Array.from(overrides.keys(), makeRow));
  };

  recent.append(element('h3', '当前段及上一段'));
  if (nearby.length) recent.append(...nearby.map(makeRow));
  else recent.append(element('p', '这两段没有识别出姓名。可以展开下方查找本章角色。', 'tts-hint'));

  const search = element('input', null, 'search-input');
  Object.assign(search, { type: 'search', placeholder: '输入角色姓名', autocomplete: 'off' });
  search.setAttribute('aria-label', '搜索本章角色');
  const chapterList = element('div', null, 'role-voice-list');
  const renderChapter = () => {
    const query = search.value.trim();
    const matches = chapter.filter(name => name.includes(query));
    chapterList.replaceChildren(...matches.slice(0, 12).map(makeRow));
    if (!matches.length) chapterList.append(element('p', '没有匹配到已识别的姓名。', 'tts-hint'));
    if (matches.length > 12) chapterList.append(element('p', `共有 ${matches.length} 位。输入姓名可缩小范围。`, 'tts-hint'));
  };
  search.oninput = renderChapter;
  chapterDetails.append(element('summary', `查找本章角色（${chapter.length}）`), search, chapterList);
  savedDetails.append(savedSummary, savedList);
  const back = button('返回音色设置', openTtsSettings, 'secondary');
  panel.append(
    element('p', `《${book.title}》 · 只保存在当前设备`, 'tts-hint'),
    status, recent, chapterDetails, savedDetails,
    element('p', '播放中修改后会从当前段重播。改回「自动」可撤销。', 'tts-hint'),
    back,
  );
  renderChapter();
  renderSaved();
  openDialog('纠正角色音色', panel);
}

function openTtsSettings() {
  const cfg = tts.settings;

  const engineRow = element('div', null, 'settings-row');
  const engineChoices = element('div', null, 'choices');
  const apiFields = element('div');
  const webFields = element('div');

  const syncEngineVisibility = mode => {
    apiFields.hidden = mode !== 'api';
    webFields.hidden = mode !== 'web';
  };

  for (const [value, label] of [['api', '智能朗读（锁屏连播）'], ['web', '离线原生朗读']]) {
    const item = button(label, () => {
      tts.updateSettings({ engine: value });
      for (const entry of engineChoices.children) entry.setAttribute('aria-pressed', String(entry === item));
      syncEngineVisibility(value);
    });
    item.setAttribute('aria-pressed', String(cfg.engine === value));
    engineChoices.append(item);
  }
  engineRow.append(element('p', '朗读模式'), engineChoices);

  // 番茄风格 2 列音色卡片
  const voiceRow = element('div', null, 'settings-row');
  const roleVoiceEntry = button('纠正角色音色', openRoleVoiceSettings, 'secondary role-voice-entry');
  const updateRoleVoiceEntry = () => {
    roleVoiceEntry.hidden = !tts.active || getActiveVoice(tts.settings) !== MULTI_ROLE_ID;
  };
  const voiceGrid = element('div', null, 'voice-grid');
  for (const v of EDGE_VOICES) {
    const card = button(null, () => {
      tts.updateSettings({ voice: v.id, customVoice: '' });
      for (const entry of voiceGrid.children) entry.setAttribute('aria-pressed', String(entry === card));
      updateRoleVoiceEntry();
      toast(`已切换音色：${v.name}`);
    }, 'voice-card');
    card.setAttribute('aria-pressed', String(!cfg.customVoice && cfg.voice === v.id));
    if (v.badge) card.append(element('span', v.badge, 'voice-badge'));
    card.append(element('strong', v.name), element('small', v.desc));
    voiceGrid.append(card);
  }
  updateRoleVoiceEntry();
  voiceRow.append(element('p', '音色设置'), roleVoiceEntry, voiceGrid);

  // 语速调节
  const rateRow = element('div', null, 'settings-row');
  const rateLabel = element('label', null, 'setting-label');
  const rateOutput = element('output', `${cfg.rate}x`);
  const rateInput = element('input');
  rateInput.id = 'tts-rate-range';
  rateLabel.htmlFor = rateInput.id;
  rateLabel.append(element('span', '朗读语速'), rateOutput);
  Object.assign(rateInput, { type: 'range', min: 0.75, max: 2.0, step: 0.05, value: cfg.rate });
  rateInput.oninput = () => {
    const value = Number(rateInput.value);
    rateOutput.value = `${value}x`;
    tts.updateSettings({ rate: value });
  };
  rateRow.append(rateLabel, rateInput);

  // 高级自定义接口折叠区（默认同源免配置，保持界面像番茄一样清爽）
  const adv = element('details', null, 'tts-advanced');
  adv.append(element('summary', '高级设置（自定义接口 / 试听测试）'));

  const customVoiceInput = element('input', null, 'tts-url-input');
  customVoiceInput.type = 'text';
  customVoiceInput.placeholder = '可选：自定义音色 ID（留空用上方卡片）';
  customVoiceInput.value = cfg.customVoice || '';
  customVoiceInput.onchange = () => {
    tts.updateSettings({ customVoice: customVoiceInput.value.trim() });
    updateRoleVoiceEntry();
  };

  const urlInput = element('input', null, 'tts-url-input');
  urlInput.type = 'url';
  urlInput.placeholder = '留空默认用本站免费接口 /api/tts';
  urlInput.value = cfg.apiUrl || '';
  urlInput.onchange = () => tts.updateSettings({ apiUrl: urlInput.value.trim() });

  const keyInput = element('input', null, 'tts-url-input');
  keyInput.type = 'password';
  keyInput.placeholder = '可选：访问密钥 API Key';
  keyInput.value = cfg.apiKey || '';
  keyInput.onchange = () => tts.updateSettings({ apiKey: keyInput.value.trim() });

  const backupUrlInput = element('input', null, 'tts-url-input');
  Object.assign(backupUrlInput, { type: 'text', inputMode: 'url', placeholder: '备用地址（留空用本站免费备用）', value: cfg.backupApiUrl || '' });
  backupUrlInput.setAttribute('aria-label', '备用语音接口地址');
  backupUrlInput.onchange = () => tts.updateSettings({ backupApiUrl: backupUrlInput.value.trim() });

  const backupKeyInput = element('input', null, 'tts-url-input');
  Object.assign(backupKeyInput, { type: 'password', placeholder: '备用接口访问密钥（可选）', value: cfg.backupApiKey || '' });
  backupKeyInput.setAttribute('aria-label', '备用接口访问密钥');
  backupKeyInput.onchange = () => tts.updateSettings({ backupApiKey: backupKeyInput.value.trim() });

  const saveApiSettings = () => tts.updateSettings({
    apiUrl: urlInput.value.trim(),
    apiKey: keyInput.value.trim(),
    backupApiUrl: backupUrlInput.value.trim(),
    backupApiKey: backupKeyInput.value.trim(),
    customVoice: customVoiceInput.value.trim(),
  });
  const testRow = element('div', null, 'tts-test-row');
  const makeTestButton = (label, backup) => button(label, async event => {
    saveApiSettings();
    const test = event.currentTarget;
    test.disabled = true;
    test.textContent = '试听合成中…';
    let previewUrl;
    try {
      const { blob } = await testTtsEndpoint(tts.settings, { backup });
      previewUrl = URL.createObjectURL(blob);
      const preview = new Audio(previewUrl);
      preview.onended = preview.onerror = () => URL.revokeObjectURL(previewUrl);
      await preview.play();
      toast(backup ? '备用接口连接成功，正在播放试听。' : '主接口连接成功，正在播放试听。');
    } catch (err) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      toast(`${backup ? '备用' : '主'}接口连接失败：${err?.message || '请检查网络'}`);
    } finally {
      test.disabled = false;
      test.textContent = label;
    }
  }, backup ? 'secondary' : 'primary');
  const startNowBtn = button('立即开始听书', () => {
    saveApiSettings();
    dialog.close();
    if (active) tts.start(active.book.id, active.book.title, active.text, active.chapters, active.book.position);
  }, 'secondary');
  testRow.append(makeTestButton('试听主接口', false), makeTestButton('试听备用接口', true));

  adv.append(
    element('p', `当前语音接口：${resolveApiEndpoint(cfg.apiUrl)}`, 'tts-hint'),
    urlInput,
    keyInput,
    customVoiceInput,
    backupUrlInput,
    backupKeyInput,
    testRow,
    startNowBtn,
  );
  apiFields.append(voiceRow, adv);

  // 浏览器原生朗读配置区
  const webRow = element('div', null, 'settings-row');
  const webVoiceSelect = element('select', null, 'encoding-select');
  webVoiceSelect.setAttribute('aria-label', '系统朗读声音');
  const fillWebVoices = () => {
    webVoiceSelect.replaceChildren();
    const autoOpt = element('option', '自动选择中文语音');
    autoOpt.value = '';
    webVoiceSelect.append(autoOpt);
    const voices = (window.speechSynthesis?.getVoices?.() || []).filter(v => /^zh/i.test(v.lang));
    for (const v of voices) {
      const opt = element('option', `${v.name} (${v.lang})`);
      opt.value = v.voiceURI;
      if (v.voiceURI === tts.settings.webVoice) opt.selected = true;
      webVoiceSelect.append(opt);
    }
  };
  fillWebVoices();
  if ('speechSynthesis' in window) window.speechSynthesis.onvoiceschanged = fillWebVoices;
  webVoiceSelect.onchange = () => tts.updateSettings({ webVoice: webVoiceSelect.value });
  webRow.append(
    element('p', '系统语音（无需网络、可离线）'),
    webVoiceSelect,
    element('p', '提示：浏览器原生朗读在 iPhone 锁屏后可能被系统暂停；锁屏连播建议使用「智能朗读」。', 'tts-hint'),
  );
  webFields.append(webRow);

  syncEngineVisibility(cfg.engine);
  openDialog('音色设置', apiFields, webFields, rateRow, engineRow);
}

$('closeDialog').onclick = () => dialog.close();
dialog.addEventListener('click', event => {
  if (event.target !== dialog) return;
  const bounds = dialog.getBoundingClientRect();
  if (event.clientY < bounds.top || event.clientX < bounds.left || event.clientX > bounds.right) dialog.close();
});
let chapterNavAt = 0;
function stepChapter(direction) {
  const now = Date.now();
  if (now - chapterNavAt < 350) return;
  chapterNavAt = now;
  const index = currentChapterIndex() + direction;
  if (index < 0 || index >= active.chapters.length) return;
  if (direction > 0) completeChapterIfSeenToEnd();
  jumpTo(active.chapters[index].start);
}

$('prevChapter').onclick = () => {
  if (active) stepChapter(-1);
};
$('nextChapterMenu').onclick = () => {
  if (active) stepChapter(1);
};
$('progress').oninput = event => { $('jumpValue').textContent = `${Math.floor(event.target.value / 10)}%`; };
$('progress').onchange = event => {
  const value = Number(event.target.value);
  const { text } = active;
  jumpTo(Math.floor(value / 1000 * (text.length - 1)), { endOfSection: value === 1000 });
};
$('prevSection').onclick = () => {
  if (active.sectionIndex > 0) jumpTo(active.sections[active.sectionIndex - 1].start, { endOfSection: true });
};
$('nextSection').onclick = () => {
  if (active.sectionIndex + 1 < active.sections.length) {
    const next = active.sections[active.sectionIndex + 1];
    if (next.chapter !== currentChapterIndex()) recordChapterProgress(true);
    jumpTo(next.start);
  } else finishBook();
};
viewport.addEventListener('scroll', scrollHandler, { passive: true });
viewport.addEventListener('click', event => {
  if (!active || event.target.closest('button') || performance.now() - lastSwipe < 350 || getSelection()?.toString()) return;
  if (!$('readerMenus').hidden) {
    // 图 3 交互：听书时呼出菜单后，点击任意段落的 (▶) 或段落正文即可直接从该段开始朗读
    if (tts.active && active.book.id === tts.bookId) {
      const pNode = event.target.closest('p');
      if (pNode) {
        const hit = active.spans.find(s => s.node === pNode);
        if (hit) {
          tts.seekToOffset(hit.start);
          setMenu(false);
          toast('已从该段开始朗读');
          return;
        }
      }
    }
    return setMenu(false);
  }
  const bounds = viewport.getBoundingClientRect();
  const zone = (event.clientX - bounds.left) / bounds.width;
  if (active.book.settings.mode === 'scroll' || (zone >= .25 && zone <= .75)) setMenu(true);
  else turn(zone < .25 ? -1 : 1);
});
viewport.addEventListener('touchstart', event => {
  touch = null;
  if (event.touches.length !== 1 || active?.book.settings.mode !== 'page' || !$('readerMenus').hidden) return;
  const { clientX: x, clientY: y } = event.touches[0];
  if (x > 26 && x < innerWidth - 26) touch = { x, y };
}, { passive: true });
viewport.addEventListener('touchend', event => {
  if (!touch) return;
  const { clientX: x, clientY: y } = event.changedTouches[0];
  const distance = x - touch.x;
  if (Math.abs(distance) > 48 && Math.abs(distance) > Math.abs(y - touch.y) * 1.5 && !getSelection()?.toString()) {
    lastSwipe = performance.now();
    turn(distance < 0 ? 1 : -1);
  }
  touch = null;
}, { passive: true });
viewport.addEventListener('touchcancel', () => { touch = null; }, { passive: true });
document.addEventListener('keydown', event => {
  if (!active || dialog.open || event.altKey || event.metaKey || event.ctrlKey || /INPUT|BUTTON/.test(event.target.tagName)) return;
  if (event.key === 'Escape') {
    if ($('readerMenus').hidden) setMenu(true);
    else setMenu(false);
  }
  if (active.book.settings.mode === 'page' && ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'].includes(event.key)) {
    event.preventDefault();
    turn(['ArrowLeft', 'PageUp'].includes(event.key) ? -1 : 1);
  }
});
let measured;
if (globalThis.ResizeObserver) new ResizeObserver(([entry]) => {
  const dimensions = `${entry.contentRect.width}:${entry.contentRect.height}`;
  if (measured === dimensions) return;
  measured = dimensions;
  cancelAnimationFrame(resizeFrame);
  if (active && viewport.clientHeight) resizeFrame = requestAnimationFrame(() => {
    if (active) jumpTo(active.book.position, { keepFinished: active.book.finished });
  });
}).observe(viewport);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (scrollTimer) updateScrollPosition();
    if (tts.active) {
      const chunk = tts.getCurrentChunk();
      if (chunk) persistListeningProgress(chunk, tts.getCurrentAudioTime());
    }
    flushMetaSync(true);
  }
});
window.addEventListener('pagehide', () => flushMetaSync(true));

let persistInfo = { supported: false, persisted: false, usage: 0, quota: 0 };
let syncBusy = false;

function formatBytes(n) {
  if (!n) return '0 KB';
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

function maskSyncKey(key) {
  if (!key || key.length < 10) return key;
  return `${key.slice(0, 7)}••••${key.slice(-4)}`;
}

function updateCloudBtnState() {
  const btn = $('cloudSyncBtn');
  const label = $('cloudSyncLabel');
  if (!btn || !label) return;
  const hasKey = Boolean(loadSyncKey());
  btn.dataset.synced = String(hasKey);
  btn.dataset.busy = String(syncBusy);
  label.textContent = syncBusy ? '同步中' : hasKey ? '已同步' : '云备份';
}

async function runCloudSync({ silent = false, onStatus } = {}) {
  if (!loadSyncKey() || syncBusy) return null;
  syncBusy = true;
  updateCloudBtnState();
  try {
    const summary = await syncAllBooks({
      books,
      readText,
      listTextIds,
      putBook,
      saveBook,
      deleteLocalBook: deleteBook,
      onStatus,
    });
    books = await listBooks();
    saveMetaMirror(books);
    renderShelf();
    updateCloudBtnState();
    if (!silent) {
      const parts = [];
      if (summary.downloaded) parts.push(`恢复 ${summary.downloaded} 本`);
      if (summary.uploaded) parts.push(`上传 ${summary.uploaded} 本`);
      if (summary.merged) parts.push(`合并进度 ${summary.merged} 本`);
      toast(parts.length ? `私人云书库同步完成：${parts.join('，')}` : '私人云书库已是最新。');
    } else if (summary.downloaded > 0) {
      toast(`已从私人云书库自动恢复 ${summary.downloaded} 本书`);
    }
    return summary;
  } catch (err) {
    if (!silent) toast(`云同步失败：${err?.message || '请稍后重试'}`);
    return null;
  } finally {
    syncBusy = false;
    updateCloudBtnState();
  }
}

function openVaultDialog(revealKey = false) {
  const currentKey = loadSyncKey();
  const lastSync = loadLastSyncTime();

  const statusBox = element('div', null, 'vault-status');
  const persistText = persistInfo.persisted
    ? '✓ 本机浏览器已开启持久化保护'
    : '本机存储受系统清理策略影响（强烈建议开启下方私人云书库）';
  const cloudText = currentKey
    ? `✓ 私人云书库已开启${lastSync ? ` · 上次同步 ${formatTimeAgo(lastSync)}` : ''} · 仅你的专属同步码可访问`
    : '未开启云同步 · 书籍仅保存在当前浏览器（Safari 与桌面图标不互通）';
  statusBox.append(
    element('strong', `当前书架 ${books.length} 本${persistInfo.usage ? ` · 本机占用 ${formatBytes(persistInfo.usage)}` : ''}`),
    element('span', cloudText),
    element('span', persistText),
  );

  // 区块 1：私人云书库（独立同步码，严格隔离不与朋友互通）
  const cloudSec = element('div', null, 'vault-section');
  cloudSec.append(
    element('h3', '私人云书库（防丢 · 与朋友完全隔离）'),
    element('p', '每位用户使用独立高强度同步码，服务端按加密哈希彻底隔离。换手机、清缓存或在 Safari 与桌面图标间切换时，粘贴同步码即可找回全部书籍、阅读进度、听书断点与书签。', 'vault-tip'),
  );

  const liveMsg = element('p', '', 'vault-tip');
  liveMsg.hidden = true;

  if (!currentKey) {
    const genBtn = button('一键生成专属同步码并备份上云', async event => {
      const btn = event.currentTarget;
      btn.disabled = true;
      liveMsg.hidden = false;
      liveMsg.textContent = '正在创建你的独立私人云书库…';
      try {
        const key = generateSyncKey();
        await checkCloudStatus(key);
        saveSyncKey(key);
        updateCloudBtnState();
        await runCloudSync({
          silent: false,
          onStatus: msg => { liveMsg.textContent = msg; },
        });
        openVaultDialog(true);
      } catch (err) {
        liveMsg.textContent = `开通失败：${err?.message || '网络异常'}`;
        btn.disabled = false;
      }
    }, 'primary');
    const row1 = element('div', null, 'vault-btn-row');
    row1.append(genBtn);

    const inputRow = element('div', null, 'vault-input-row');
    const keyInput = element('input');
    keyInput.type = 'text';
    keyInput.placeholder = '已有同步码？粘贴到这里恢复书架…';
    keyInput.autocomplete = 'off';
    keyInput.spellcheck = false;
    const bindBtn = button('绑定并恢复', async () => {
      const v = validateSyncKey(keyInput.value);
      if (!v.ok) return toast(v.error);
      bindBtn.disabled = true;
      liveMsg.hidden = false;
      liveMsg.textContent = '正在验证同步码并拉取你的云端书架…';
      try {
        await checkCloudStatus(v.key);
        saveSyncKey(v.key);
        updateCloudBtnState();
        await runCloudSync({
          silent: false,
          onStatus: msg => { liveMsg.textContent = msg; },
        });
        openVaultDialog(false);
      } catch (err) {
        liveMsg.textContent = `连接失败：${err?.message || '请稍后重试'}`;
        bindBtn.disabled = false;
      }
    });
    inputRow.append(keyInput, bindBtn);
    cloudSec.append(row1, inputRow, liveMsg);
  } else {
    let shown = revealKey;
    const keyBox = element('div', null, 'vault-key-box');
    const codeEl = element('span', shown ? currentKey : maskSyncKey(currentKey), 'vault-key-code');
    const miniBtns = element('div', null, 'vault-sub-btns');
    miniBtns.style.display = 'flex';
    miniBtns.style.gap = '6px';
    const toggleVis = button(shown ? '隐藏' : '显示', () => {
      shown = !shown;
      codeEl.textContent = shown ? currentKey : maskSyncKey(currentKey);
      toggleVis.textContent = shown ? '隐藏' : '显示';
    }, 'pill-btn');
    const copyBtn = button('复制', async () => {
      try {
        await navigator.clipboard.writeText(currentKey);
        toast('同步码已复制，请妥善保存到备忘录！');
      } catch {
        shown = true;
        codeEl.textContent = currentKey;
        toggleVis.textContent = '隐藏';
        toast('请长按上方同步码手动复制。');
      }
    }, 'pill-btn');
    miniBtns.append(toggleVis, copyBtn);
    keyBox.append(codeEl, miniBtns);

    const warnTip = element('p', '请把同步码存到备忘录，不要分享给朋友（不同人用各自同步码，数据完全隔离互不可见）。', 'vault-tip');

    const actions = element('div', null, 'vault-btn-row');
    const syncNowBtn = button('立即同步', async () => {
      syncNowBtn.disabled = true;
      liveMsg.hidden = false;
      await runCloudSync({
        silent: false,
        onStatus: msg => { liveMsg.textContent = msg; },
      });
      if (dialog.open) openVaultDialog(shown);
    }, 'primary');
    const unbindBtn = button('退出同步码', () => {
      saveSyncKey('');
      updateCloudBtnState();
      toast('已解除本机云同步绑定（本机书籍保留）。');
      openVaultDialog(false);
    });
    actions.append(syncNowBtn, unbindBtn);
    cloudSec.append(keyBox, warnTip, actions, liveMsg);
  }

  // 区块 2：本机整库离线备份（可存 iPhone 文件 / iCloud 云盘）
  const localSec = element('div', null, 'vault-section');
  localSec.append(
    element('h3', '本机整库离线备份（iPhone 文件 / iCloud）'),
    element('p', '将全部书籍、阅读进度、听书断点与书签压缩打包为一个备份文件，无需账号也能随时完整恢复。', 'vault-tip'),
  );
  const localActions = element('div', null, 'vault-btn-row');
  localActions.append(
    button('导出整库备份', async event => {
      if (!books.length) return toast('书架还是空的。');
      const btn = event.currentTarget;
      btn.disabled = true;
      try {
        const count = await exportLibraryBackup(books, readText);
        toast(`已导出 ${count} 本书的整库备份文件。`);
      } catch {
        toast('导出备份失败，请重试。');
      } finally {
        btn.disabled = false;
      }
    }),
    button('从备份文件恢复', () => { $('backupInput').click(); }),
  );
  localSec.append(localActions);

function versionRow() {
  const row = element('div', null, 'dialog-actions');
  const label = element('span', `当前版本 ${APP_VERSION}`, 'storage-note');
  row.append(label, button('检查更新', async event => {
    const btn = event.currentTarget;
    btn.disabled = true;
    btn.textContent = '检查中…';
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg) await reg.update();
      const res = await fetch(`./sw.js?ts=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const remote = /^const VERSION = '(v?\d+(?:\.\d+)*)';/m.exec(await res.text())?.[1];
      if (!remote) throw new Error('无法识别版本');
      if (remote !== APP_VERSION) {
        const deferred = reloadWhenIdle();
        label.textContent = deferred ? `新版本 ${remote} 已就绪，任务结束后刷新。` : `发现新版本 ${remote}，正在刷新…`;
        return;
      }
      label.textContent = `当前版本 ${APP_VERSION}（已是最新）`;
    } catch {
      label.textContent = '检查更新失败，请检查网络';
    } finally {
      btn.disabled = false;
      btn.textContent = '检查更新';
    }
  }, 'secondary'));
  return row;
}

  openDialog('书籍防丢与云备份', statusBox, cloudSec, localSec, versionRow());
}

$('cloudSyncBtn').onclick = () => openVaultDialog(false);
$('backupInput').onchange = async event => {
  const file = event.currentTarget.files?.[0];
  event.currentTarget.value = '';
  if (!file) return;
  try {
    toast('正在恢复备份文件…');
    const count = await importLibraryBackup(file, books, putBook, readText);
    books = await listBooks();
    saveMetaMirror(books);
    renderShelf();
    if (dialog.open) dialog.close();
    toast(`已成功恢复 ${count} 本书及其阅读/听书进度！`);
    if (loadSyncKey()) runCloudSync({ silent: true });
  } catch (err) {
    toast(`恢复失败：${err?.message || '请确认选择的是整库备份文件'}`);
  }
};

// 手机上不需要双指缩放或双击放大，字号由阅读设置控制。
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(type, event => event.preventDefault(), { passive: false });
}
document.addEventListener('touchmove', event => {
  if (event.touches.length > 1) event.preventDefault();
}, { passive: false });
document.addEventListener('dblclick', event => event.preventDefault(), { passive: false });

updateCloudBtnState();
requestPersistentStorage().then(info => { persistInfo = info; }).catch(() => {});

try {
  books = await listBooks();
  if (books.length) saveMetaMirror(books);
  renderShelf();
  if (loadSyncKey()) {
    runCloudSync({ silent: true });
  }
} catch {
  $('importBtn').disabled = $('sampleBtn').disabled = true;
  $('bookList').textContent = '本机存储不可用。请使用 Safari 正常浏览模式打开此网页。';
}

const offlineStatus = $('offlineStatus');
offlineStatus.hidden = false;

function reloadWhenIdle() {
  const blocked = () => Boolean(document.hidden || tts.active || active || isDownloadBusy() || shelfTextWrites.size);
  const deferred = blocked();
  if (updateReloadQueued) return deferred;
  updateReloadQueued = true;
  const check = () => {
    if (blocked()) setTimeout(check, 700);
    else location.reload();
  };
  setTimeout(check, 600);
  return deferred;
}

if ('serviceWorker' in navigator && window.isSecureContext) {
  const workers = navigator.serviceWorker;
  const unavailable = () => {
    if (!workers.controller) offlineStatus.textContent = '离线缓存暂时不可用。可继续在线阅读。';
  };
  offlineStatus.textContent = '正在准备离线阅读…';
  workers.ready.then(() => { offlineStatus.textContent = '✓ 已可离线阅读'; });
  workers.register('./sw.js').then(reg => {
    const check = () => { if (reg.installing?.state === 'redundant') unavailable(); };
    if (reg.installing) {
      reg.installing.addEventListener('statechange', check);
      check();
    }
    const hadController = Boolean(workers.controller);
    workers.addEventListener('controllerchange', () => {
      if (!hadController) return;
      if (reloadWhenIdle()) toast('新版本已就绪，等阅读、听书或下载结束后刷新。');
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) reg.update().catch(() => {});
    });
  }).catch(unavailable);
} else {
  offlineStatus.textContent = '请用 HTTPS 网站地址安装并开启离线阅读。';
}
