// 苹果小说的朗读引擎
// - 免费多角色智能分声（旁白+男女对话自动切换）
// - 逐自然段精准切分、高亮与秒级断点续听
// - 后台提前缓存 8 段 + 客户端多段 MP3 无缝拼轨（同轨内段间 0ms 卡顿，兼顾 iPhone 锁屏稳播）

const SETTINGS_KEY = 'yeding-tts-settings-v1';
const LAST_LISTENED_KEY = 'yeding-tts-last-listened-v1';
const ROLE_VOICES_KEY = 'yeding-tts-role-voices-v1:';

export const MULTI_ROLE_ID = 'multi-role';

export const EDGE_VOICES = Object.freeze([
  {
    id: MULTI_ROLE_ID,
    name: '升级版 · 多角色',
    desc: '按说话人分配旁白、男声和女声',
    badge: '多角色',
  },
  {
    id: 'zh-CN-YunjianNeural',
    name: '成熟大叔音',
    desc: '沉稳有磁性 · 官场/历史',
    badge: '超推荐',
  },
  {
    id: 'zh-CN-XiaoxiaoNeural',
    name: '温柔淑女音',
    desc: '温暖自然 · 全题材百搭',
    badge: '经典',
  },
  {
    id: 'zh-CN-XiaoyiNeural',
    name: '甜美少女音',
    desc: '灵动有感染力 · 言情/轻小说',
    badge: '',
  },
  {
    id: 'zh-CN-YunxiNeural',
    name: '开朗青年音',
    desc: '轻快阳光 · 都市/玄幻',
    badge: '',
  },
  {
    id: 'zh-CN-YunyangNeural',
    name: '清亮青叔音',
    desc: '清晰专业 · 播音质感',
    badge: '',
  },
  {
    id: 'zh-CN-YunxiaNeural',
    name: '活力少年音',
    desc: '清澈少年感',
    badge: '',
  },
  {
    id: 'zh-CN-liaoning-XiaobeiNeural',
    name: '东北爽朗女声',
    desc: '风趣接地气 · 喜剧/日常',
    badge: '方言',
  },
]);

export const SLEEP_OPTIONS = Object.freeze([
  { value: 'off', label: '不定时' },
  { value: '15', label: '15 分钟' },
  { value: '30', label: '30 分钟' },
  { value: '60', label: '60 分钟' },
  { value: 'chapter', label: '听完本章' },
]);

export const DEFAULT_TTS_SETTINGS = Object.freeze({
  engine: 'api', // 'api' | 'web'
  apiUrl: '', // 留空时默认使用同源 ./api/tts
  apiKey: '',
  backupApiUrl: '',
  backupApiKey: '',
  voice: MULTI_ROLE_ID,
  customVoice: '',
  webVoice: '',
  rate: 1.0,
});

export function loadTtsSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_TTS_SETTINGS };
    return { ...DEFAULT_TTS_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_TTS_SETTINGS };
  }
}

export function saveTtsSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // 忽略存储异常
  }
}

export function loadLastListened() {
  try {
    const raw = localStorage.getItem(LAST_LISTENED_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveLastListened(record) {
  try {
    if (!record) localStorage.removeItem(LAST_LISTENED_KEY);
    else localStorage.setItem(LAST_LISTENED_KEY, JSON.stringify(record));
  } catch {
    // 忽略存储异常
  }
}

const ROLE_VOICES = Object.freeze({
  narrator: 'zh-CN-YunjianNeural',
  male: ['zh-CN-YunxiNeural', 'zh-CN-YunyangNeural'],
  female: ['zh-CN-XiaoxiaoNeural', 'zh-CN-XiaoyiNeural'],
});

function isRoleVoice(value) {
  return value === 'male' || value === 'female';
}

export function loadRoleVoiceOverrides(bookId) {
  try {
    const stored = JSON.parse(localStorage.getItem(ROLE_VOICES_KEY + bookId) || '{}');
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return new Map();
    return new Map(Object.entries(stored).filter(([name, mode]) => name && isRoleVoice(mode)));
  } catch {
    return new Map();
  }
}

export function clearRoleVoiceOverrides(bookId) {
  try { localStorage.removeItem(ROLE_VOICES_KEY + bookId); } catch {}
}

function characterVoice(person, gender, firstVoice = false) {
  const variant = firstVoice ? 0 : Array.from(person).reduce((sum, char) => sum + char.codePointAt(0), 0) % 2;
  return ROLE_VOICES[gender][variant];
}

// 先从旁白采集明确的人物线索，再按整章判断对白归属。职业和语气都不能决定性别。
const DIALOGUE = /“[^“”]*”|「[^「」]*」|『[^『』]*』|"[^"]*"/g;
const SENTENCE_BREAK = /[。！？!?；;\r\n]/;
const FEMALE_TITLE = '娘亲|女儿|女子|女人|女生|女童|姑娘|少女|女孩|女士|小姐|夫人|太太|妻子|老婆|妈妈|母亲|母后|姐姐|妹妹|师姐|师妹|学姐|学妹|阿姨|大嫂|嫂子|大娘|婆婆|公主|皇后|王妃|仙子|丫鬟|女的';
const MALE_TITLE = '爹爹|儿子|男子|男人|男生|男童|少年|男孩|先生|老头|大叔|大哥|哥哥|弟弟|爷爷|父亲|爸爸|师兄|师弟|少爷|公子|王爷|男的';
const CHARACTER_TITLE = `${FEMALE_TITLE}|${MALE_TITLE}`;
const FEMALE_ROLE = new RegExp(`^(?:她|${FEMALE_TITLE})$`);
const SURNAME = '(?:欧阳|司马|上官|诸葛|东方|皇甫|慕容|令狐|南宫|独孤|公孙|长孙|司徒|端木|闻人|夏侯|百里|轩辕|宇文|[赵钱孙李周吴郑王冯陈卫蒋沈韩杨朱秦许何吕张孔曹严华金魏陶姜谢柏窦章苏潘葛范彭鲁韦马苗方俞任袁柳唐薛雷贺倪汤罗郝安常傅顾孟穆萧尹姚邵汪毛戴宋庞熊舒项祝董梁杜阮季贾江颜郭梅盛林徐钟卢高夏蔡田胡凌霍虞万莫房裘解宗丁邓洪左石崔程邢裴陆荣翁荀于甄封段焦黎白蒲桂牛温庄柴向关岳蓝闵辛纪连易叶池乔谭翟聂简宁尚瞿景闻时余战楚冷夜洛墨云龙厉])';
const NAME = `${SURNAME}[\\p{Script=Han}]{1,2}?`;
const PERSON_PREFIX = '(?:这位|那位|这个|那个|一位|一个|一名)';
const SPEAKER = `${PERSON_PREFIX}?(?<speaker>他(?!们)|她(?!们)|(?<beforeTitle>${CHARACTER_TITLE})(?<introduced>${NAME})|(?<name>${NAME}|${SURNAME})?(?<title>${CHARACTER_TITLE})|${NAME})`;
const ADDRESSEE = `(?:对着|望着|看着|盯着|对|向|冲|朝)(?:身旁的|身边的|眼前的|面前的|${PERSON_PREFIX})?(?:他|她|众人|大家|对方|${CHARACTER_TITLE}|${NAME})`;
const ACTION = '(?:点头|点了点头|摇头|摇了摇头|转身|抬头|微笑|笑了笑|叹了口气|叹了一声|皱了皱眉)';
const MANNER = '(?:开口|笑着|哭着|[低轻柔沉大小高冷]声(?:地)?|淡淡地|平静地|缓缓地|连忙|接着|终于|先|又|才|便|就|也|却|仍|还|笑|忙)';
const SPEECH = '(?:开口说道|开口|道|(?:说|问|答|回|叫|喊|讲|念|低语)(?:道|着)?|(?:喝|骂|叹|吼|笑)道|回答(?:道)?|反问(?:道)?|追问(?:道)?|解释(?:道)?|提醒(?:道)?|打断(?:道)?|补充(?:道)?|嘀咕(?:道)?|喃喃(?:道)?)';
const HINT_BREAK = '[。！？!?；;，,\\r\\n]';
const HINT_START = `(?:^|${HINT_BREAK})[ \\t　]*`;
const GENDER_HINT = new RegExp([
  `${HINT_START}(?<described>${NAME})是(?:一?[位个名])?(?:年轻|年迈|中年|漂亮|俊俏|温柔|普通)?(?:(?:${NAME}|${CHARACTER_TITLE}|他|她)的)?(?<description>${CHARACTER_TITLE})(?=${HINT_BREAK}|$)`,
  `${HINT_START}(?<pronoun>他|她)(?:叫(?:作|做)?|名叫|名为|本名是)(?<introduced>${NAME})(?=${HINT_BREAK}|$)`,
  `${HINT_START}(?<titled>${NAME})(?<title>先生|女士|小姐|夫人)(?=${HINT_BREAK}|${MANNER}|${SPEECH}|$)`,
].join('|'), 'gu');
const TAG_START = `^\\s*(?:(?:于是|随后|接着|这时|这时候|只听|而后|然后)\\s*[，,]?\\s*)?${SPEAKER}\\s*(?:(?:${ADDRESSEE}|${ACTION})\\s*[，,]?\\s*)?(?:${MANNER}\\s*){0,3}`;
const LEADING_TAG = new RegExp(`${TAG_START}${SPEECH}\\s*[，,：:]$`, 'u');
const TRAILING_TAG = new RegExp(`${TAG_START}${SPEECH}(?!\\s*[：:])(?=$|[，,。！？!?；;\\s])`, 'u');
const SCRIPT_TAG = new RegExp(`^\\s*${SPEAKER}\\s*[：:]$`, 'u');

function characterGenders(text) {
  const genders = new Map();
  function collect(narration) {
    for (const { groups } of narration.matchAll(GENDER_HINT)) {
      const character = groups.described || groups.introduced || groups.titled;
      const gender = FEMALE_ROLE.test(groups.description || groups.pronoun || groups.title) ? 'female' : 'male';
      genders.set(character, genders.has(character) && genders.get(character) !== gender ? null : gender);
    }
  }

  let cursor = 0;
  for (const quote of text.matchAll(DIALOGUE)) {
    collect(text.slice(cursor, quote.index));
    cursor = quote.index + quote[0].length;
  }
  collect(text.slice(cursor));
  return genders;
}

function speakerOf(before, after, genders) {
  const lead = before.trimEnd().split(SENTENCE_BREAK).at(-1).trim();
  const lastClause = lead.slice(0, -1).split(/[，,]/).at(-1) + (lead.at(-1) || '');
  const tail = after.trimStart().split(SENTENCE_BREAK, 1)[0];
  // “甲。”她说：“乙。”中的提示属于乙。两个引号之间的下一句旁白不能给甲定音色。
  const trailing = TRAILING_TAG.exec(tail);
  const tag = LEADING_TAG.exec(lead) || SCRIPT_TAG.exec(lead)
    || LEADING_TAG.exec(lastClause) || SCRIPT_TAG.exec(lastClause) || trailing;
  if (!tag) return null;

  const { speaker, name, title, introduced, beforeTitle } = tag.groups;
  const person = name || introduced || speaker;
  const honorific = title || beforeTitle;
  const pronoun = speaker === '他' || speaker === '她';
  // 只允许纠正明确姓名，避免把不同人物共用的代词、称呼或单独姓氏绑到同一个音色。
  const named = Boolean(introduced || (name && Array.from(name).length > 1) || (!honorific && !pronoun));
  let gender = genders.get(person);
  if (honorific || pronoun) {
    gender = FEMALE_ROLE.test(honorific || speaker) ? 'female' : 'male';
  }
  const voice = gender ? characterVoice(person, gender, pronoun || Boolean(honorific && !name && !introduced)) : ROLE_VOICES.narrator;
  return { person, named, gender, voice };
}

function chapterDialogue(text, genders) {
  const quotes = Array.from(text.matchAll(DIALOGUE), match => ({ start: match.index, end: match.index + match[0].length }));
  for (const [index, quote] of quotes.entries()) {
    const before = text.slice(Math.max(quotes[index - 1]?.end ?? 0, quote.start - 100), quote.start);
    const after = text.slice(quote.end, Math.min(quotes[index + 1]?.start ?? text.length, quote.end + 100));
    quote.speaker = speakerOf(before, after, genders);
    quote.continuous = !before.trim();
  }

  // 只有已确认的两人交谈、且后面的说话标签也符合轮次时，才补齐中间省略的标签。
  for (let index = 2; index < quotes.length - 1; index++) {
    const first = quotes[index - 2].speaker;
    const second = quotes[index - 1].speaker;
    if (quotes[index].speaker || !quotes[index].continuous || !first?.gender || !second?.gender || first.person === second.person) continue;
    let next = index + 1;
    while (next < quotes.length && next - index <= 4 && !quotes[next].speaker && quotes[next].continuous) next++;
    const anchor = quotes[next]?.speaker;
    const expected = (next - index) % 2 ? second : first;
    if (next - index > 4 || anchor?.person !== expected.person || anchor.gender !== expected.gender) continue;
    for (let position = index; position < next; position++) {
      quotes[position].speaker = (position - index) % 2 ? second : first;
    }
    index = next;
  }
  return quotes;
}

function dialogueSegments(text, quotes, start = 0, end = text.length, overrides) {
  const segments = [];
  let cursor = start;
  function append(from, to, voice) {
    const words = text.slice(from, to).trim();
    if (!words) return;
    const previous = segments.at(-1);
    if (previous?.voice === voice && previous.text.length + words.length < 360) {
      previous.text += `\n${words}`;
    } else {
      segments.push({ text: words, voice });
    }
  }

  for (let index = findChunkIndexAt(quotes, start); index >= 0 && index < quotes.length; index++) {
    const quote = quotes[index];
    if (quote.start >= end) break;
    const speaker = quote.speaker;
    if (quote.end <= start || !speaker) continue;
    const override = speaker.named && overrides?.get(speaker.person);
    if (!speaker.gender && !isRoleVoice(override)) continue;
    const voice = isRoleVoice(override) ? characterVoice(speaker.person, override) : speaker.voice;
    const dialogueStart = Math.max(cursor, quote.start);
    append(cursor, dialogueStart, ROLE_VOICES.narrator);
    cursor = Math.min(end, quote.end);
    append(dialogueStart, cursor, voice);
  }
  append(cursor, end, ROLE_VOICES.narrator);
  return segments.length ? segments : [{ text: '', voice: ROLE_VOICES.narrator }];
}

export function segmentMultiRole(text, overrides) {
  return dialogueSegments(text, chapterDialogue(text, characterGenders(text)), 0, text.length, overrides);
}

// 精确解析 MP3 帧时长（兼容 Edge-TTS MPEG-2 24kHz 48kbps 及常见 MPEG-1/2 Layer III），
// 并自动跳过拼接块中的 ID3 / Xing / Info 元数据头帧，确保多段拼接无爆音且时间轴精确到毫秒。
const BR_MPEG1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BR_MPEG2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SR_MPEG1 = [44100, 48000, 32000];
const SR_MPEG2 = [22050, 24000, 16000];
const SR_MPEG25 = [11025, 12000, 8000];

function containsTag(u8, start, end, tag) {
  const limit = Math.min(end, u8.length) - tag.length;
  for (let i = start; i <= limit; i++) {
    let ok = true;
    for (let j = 0; j < tag.length; j++) {
      if (u8[i + j] !== tag.charCodeAt(j)) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

export function stripMp3MetadataFrame(u8) {
  let pos = 0;
  // 跳过开头 ID3v2 标签（若有）
  if (u8.length > 10 && u8[0] === 0x49 && u8[1] === 0x44 && u8[2] === 0x33) {
    const id3Len = ((u8[6] & 0x7f) << 21) | ((u8[7] & 0x7f) << 14) | ((u8[8] & 0x7f) << 7) | (u8[9] & 0x7f);
    pos = Math.min(u8.length, 10 + id3Len);
  }
  // 检查首帧是否为 Xing/Info 头帧，若是则剥离，避免拼接时覆盖总时长
  if (pos + 4 <= u8.length && u8[pos] === 0xff && (u8[pos + 1] & 0xe0) === 0xe0) {
    const ver = (u8[pos + 1] >> 3) & 3;
    const brIdx = (u8[pos + 2] >> 4) & 0xf;
    const srIdx = (u8[pos + 2] >> 2) & 3;
    const pad = (u8[pos + 2] >> 1) & 1;
    const br = (ver === 3 ? BR_MPEG1_L3[brIdx] : BR_MPEG2_L3[brIdx]) * 1000;
    const sr = ver === 3 ? SR_MPEG1[srIdx] : ver === 2 ? SR_MPEG2[srIdx] : SR_MPEG25[srIdx];
    if (br && sr) {
      const flen = Math.floor(((ver === 3 ? 144 : 72) * br) / sr) + pad;
      if (pos + flen <= u8.length && (containsTag(u8, pos, pos + flen, 'Xing') || containsTag(u8, pos, pos + flen, 'Info'))) {
        pos += flen;
      }
    }
  }
  return pos > 0 ? u8.subarray(pos) : u8;
}

export function measureMp3Duration(u8) {
  let pos = 0;
  let totalSec = 0;
  let frames = 0;
  while (pos + 4 <= u8.length) {
    if (u8[pos] === 0xff && (u8[pos + 1] & 0xe0) === 0xe0) {
      const ver = (u8[pos + 1] >> 3) & 3;
      const layer = (u8[pos + 1] >> 1) & 3;
      const brIdx = (u8[pos + 2] >> 4) & 0xf;
      const srIdx = (u8[pos + 2] >> 2) & 3;
      const pad = (u8[pos + 2] >> 1) & 1;
      if (layer !== 1 || ver === 1 || brIdx === 0 || brIdx === 15 || srIdx === 3) {
        pos++;
        continue;
      }
      const br = (ver === 3 ? BR_MPEG1_L3[brIdx] : BR_MPEG2_L3[brIdx]) * 1000;
      const sr = ver === 3 ? SR_MPEG1[srIdx] : ver === 2 ? SR_MPEG2[srIdx] : SR_MPEG25[srIdx];
      const samples = ver === 3 ? 1152 : 576;
      const flen = Math.floor(((ver === 3 ? 144 : 72) * br) / sr) + pad;
      if (flen <= 0 || pos + flen > u8.length) break;
      totalSec += samples / sr;
      frames++;
      pos += flen;
    } else {
      pos++;
    }
  }
  return frames > 0 ? totalSec : u8.byteLength / 6000;
}

export function stitchMp3Segments(items) {
  // items: [{ chunkIndex, bytes: Uint8Array }]
  const cleaned = [];
  const timeline = [];
  let cursorSec = 0;
  let totalBytes = 0;

  for (let i = 0; i < items.length; i++) {
    const raw = items[i].bytes;
    const part = i === 0 ? raw : stripMp3MetadataFrame(raw);
    const dur = measureMp3Duration(part);
    timeline.push({
      chunkIndex: items[i].chunkIndex,
      startSec: cursorSec,
      endSec: cursorSec + dur,
    });
    cursorSec += dur;
    totalBytes += part.byteLength;
    cleaned.push(part);
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const part of cleaned) {
    merged.set(part, offset);
    offset += part.byteLength;
  }
  return { bytes: merged, timeline, totalSec: cursorSec };
}

function createSilentWavUrl() {
  const sampleRate = 8000;
  const numSamples = sampleRate;
  const buffer = new ArrayBuffer(44 + numSamples);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples, true);
  new Uint8Array(buffer, 44).fill(128);
  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

function splitLongParagraph(text, startOffset, maxChars) {
  const parts = [];
  let cursor = 0;
  while (cursor < text.length) {
    let end = Math.min(text.length, cursor + maxChars);
    if (end < text.length) {
      const slice = text.slice(cursor, end);
      const punct = Math.max(
        slice.lastIndexOf('。'),
        slice.lastIndexOf('！'),
        slice.lastIndexOf('？'),
        slice.lastIndexOf('；'),
        slice.lastIndexOf('”'),
        slice.lastIndexOf('.'),
        slice.lastIndexOf('!'),
        slice.lastIndexOf('?'),
      );
      if (punct >= Math.floor(maxChars * 0.45)) {
        end = cursor + punct + 1;
      } else {
        const comma = Math.max(slice.lastIndexOf('，'), slice.lastIndexOf('、'), slice.lastIndexOf(','));
        if (comma >= Math.floor(maxChars * 0.55)) end = cursor + comma + 1;
      }
    }
    const piece = text.slice(cursor, end);
    const trimmed = piece.trim();
    if (trimmed) {
      const lead = piece.length - piece.trimStart().length;
      parts.push({
        start: startOffset + cursor + lead,
        end: startOffset + cursor + lead + trimmed.length,
        text: trimmed,
      });
    }
    cursor = end;
  }
  return parts;
}

export function buildReadingChunks(text, chapters, maxChunkChars = 140, minChunkChars = 28) {
  const chunks = [];
  for (let chapterIndex = 0; chapterIndex < chapters.length; chapterIndex++) {
    const chapter = chapters[chapterIndex];
    const chapterStart = chapter.start;
    const chapterEnd = chapters[chapterIndex + 1]?.start ?? text.length;
    const raw = text.slice(chapterStart, chapterEnd);

    const units = [];
    let pos = chapterStart;
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (trimmed) {
        const lead = line.length - line.trimStart().length;
        const pStart = pos + lead;
        if (trimmed.length > maxChunkChars) {
          units.push(...splitLongParagraph(trimmed, pStart, maxChunkChars));
        } else {
          units.push({ start: pStart, end: pStart + trimmed.length, text: trimmed });
        }
      }
      pos += line.length + 1;
    }

    let bucket = [];
    let bucketLen = 0;
    const flush = () => {
      if (!bucket.length) return;
      chunks.push({
        index: chunks.length,
        chapterIndex,
        chapterTitle: chapter.title,
        start: bucket[0].start,
        end: bucket[bucket.length - 1].end,
        text: bucket.map(item => item.text).join('\n'),
      });
      bucket = [];
      bucketLen = 0;
    };

    for (const unit of units) {
      if (bucket.length && (bucketLen >= minChunkChars || bucketLen + unit.text.length > maxChunkChars)) {
        flush();
      }
      bucket.push(unit);
      bucketLen += unit.text.length + 1;
      if (bucketLen >= minChunkChars) flush();
    }
    flush();
  }
  return chunks;
}

export function findChunkIndexAt(chunks, offset) {
  if (!chunks.length) return -1;
  let low = 0;
  let high = chunks.length - 1;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (chunks[mid].end <= offset) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function resolveApiEndpoint(rawUrl) {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return new URL('./api/tts', location.href).href;
  const boundary = trimmed.search(/[?#]/);
  const path = boundary < 0 ? trimmed : trimmed.slice(0, boundary);
  const suffix = boundary < 0 ? '' : trimmed.slice(boundary);
  if (/\/(v1\/audio\/speech|api\/tts(?:\/(?:free-)?backup)?|tts)\/?$/i.test(path)) return trimmed;
  return `${path.replace(/\/+$/, '')}/v1/audio/speech${suffix}`;
}

export function getActiveVoice(settings) {
  return (settings.customVoice || '').trim() || settings.voice || DEFAULT_TTS_SETTINGS.voice;
}

export function getVoiceDisplayName(voiceId) {
  const found = EDGE_VOICES.find(v => v.id === voiceId);
  return found ? found.name : voiceId;
}

function buildTtsRequestBody(text, settings, roleSegments) {
  const voice = getActiveVoice(settings);
  if (voice === MULTI_ROLE_ID) {
    const segments = roleSegments ?? segmentMultiRole(text);
    if (segments.length > 1) {
      return {
        model: 'tts-1',
        segments,
        voice: ROLE_VOICES.narrator,
        response_format: 'mp3',
        speed: 1.0,
      };
    }
    return {
      model: 'tts-1',
      input: segments[0].text,
      voice: segments[0].voice,
      response_format: 'mp3',
      speed: 1.0,
    };
  }
  return {
    model: 'tts-1',
    input: text,
    voice,
    response_format: 'mp3',
    speed: 1.0,
  };
}

async function requestSpeech(endpoint, text, settings, headers, signal, roleSegments, requireMultiRole = false) {
  const body = buildTtsRequestBody(text, settings, roleSegments);
  const send = payload => fetch(endpoint, { method: 'POST', headers, signal, body: JSON.stringify(payload) });
  const response = await send(body);
  if (requireMultiRole || !settings.apiUrl?.trim() || getActiveVoice(settings) !== MULTI_ROLE_ID || ![400, 422].includes(response.status)) {
    return response;
  }
  await response.body?.cancel().catch(() => {});
  return send({ model: 'tts-1', input: text, voice: 'alloy', response_format: 'mp3', speed: 1.0 });
}

function speechSource(settings, backup) {
  const apiUrl = backup ? settings.backupApiUrl?.trim() : settings.apiUrl;
  if (backup && !apiUrl) return null;
  const endpoint = resolveApiEndpoint(apiUrl);
  const apiKey = backup ? settings.backupApiKey : settings.apiKey;
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey?.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;
  return { endpoint, headers, settings: { ...settings, apiUrl }, requireMultiRole: backup };
}

function configuredBackup(settings, primary) {
  const backup = speechSource(settings, true);
  if (!backup) return null;
  const url = new URL(backup.endpoint, location.href);
  const main = new URL(primary.endpoint, location.href);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.href === main.href) {
    throw new Error('备用语音接口需要单独的 HTTP/HTTPS 地址');
  }
  return backup;
}

let siteBackupCheck;

async function siteBackupSource(settings, primary) {
  const healthUrl = new URL('./health', location.href);
  if (!['https:', 'http:'].includes(healthUrl.protocol)) return null;
  if (siteBackupCheck?.url !== healthUrl.href || siteBackupCheck.expires <= Date.now()) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    siteBackupCheck = {
      url: healthUrl.href,
      expires: Date.now() + 60000,
      status: (async () => {
        try {
          const response = await fetch(healthUrl.href, { cache: 'no-store', signal: controller.signal });
          return response.ok && (await response.json()).ttsFreeBackup === true;
        } catch {
          return false;
        } finally {
          clearTimeout(timer);
        }
      })(),
    };
  }
  if (!await siteBackupCheck.status) return null;
  const endpoint = new URL('./api/tts/free-backup', healthUrl).href;
  if (endpoint === new URL(primary.endpoint, location.href).href) return null;
  return { ...speechSource({ ...settings, backupApiUrl: endpoint, backupApiKey: '' }, true), siteFreeBackup: true };
}

async function fetchSpeechBytes(source, text, roleSegments, { signal, timeout = 35000, verifyMp3 = false } = {}) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  else signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, timeout);
  try {
    const response = await requestSpeech(source.endpoint, text, source.settings, source.headers, controller.signal, roleSegments, source.requireMultiRole);
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`HTTP ${response.status}${detail ? ` ${detail.slice(0, 80)}` : ''}`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length) throw new Error('返回音频为空');
    if (verifyMp3) {
      const frames = stripMp3MetadataFrame(bytes);
      if (!hasCompleteMp3Frame(frames)) {
        throw new Error('语音接口没有返回有效的 MP3');
      }
    }
    return bytes;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

function hasCompleteMp3Frame(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || (bytes[1] & 0xe6) !== 0xe2) return false;
  const version = (bytes[1] >> 3) & 3;
  if (version === 1) return false;
  const bitrateIndex = bytes[2] >> 4;
  const rateIndex = (bytes[2] >> 2) & 3;
  const bitrate = (version === 3 ? BR_MPEG1_L3 : BR_MPEG2_L3)[bitrateIndex];
  const rate = (version === 3 ? SR_MPEG1 : version === 2 ? SR_MPEG2 : SR_MPEG25)[rateIndex];
  if (!bitrate || !rate) return false;
  const length = Math.floor((version === 3 ? 144000 : 72000) * bitrate / rate) + ((bytes[2] >> 1) & 1);
  return length <= bytes.length;
}

export async function testTtsEndpoint(settings, { backup = false } = {}) {
  const primary = speechSource(settings, false);
  let source = primary;
  if (backup) {
    source = settings.backupApiUrl?.trim() ? configuredBackup(settings, primary) : await siteBackupSource(settings, primary);
    if (!source) throw new Error('本站免费备用未开通，请填写备用接口地址');
  }

  const sampleText = getActiveVoice(settings) === MULTI_ROLE_ID
    ? '夜色渐深，老周推开了门。他说：“今天有你的新信。”她答道：“谢谢你。”'
    : '语音连接成功，祝你听书愉快。';

  const bytes = await fetchSpeechBytes(source, sampleText, undefined, { timeout: 20000, verifyMp3: backup });
  return { blob: new Blob([bytes], { type: 'audio/mpeg' }), endpoint: source.endpoint };
}

export class TtsController {
  constructor(callbacks) {
    this.cb = callbacks;
    this.settings = loadTtsSettings();
    this.active = false;
    this.playing = false;
    this.loading = false;
    this.bookId = '';
    this.bookTitle = '';
    this.roleContext = null;
    this.chunks = [];
    this.chunkIndex = -1;
    this.sessionToken = 0;
    this.speechSession = null;

    // 原始段级 MP3 字节缓存：chunkIndex -> { bytes, promise }（提前缓存 8 段，切换零等待）
    this.rawCache = new Map();
    this.prefetchQueue = [];
    this.activePrefetches = 0;

    // 当前正在播放的「无缝拼轨」信息：{ startIndex, endIndex, timeline, totalSec, blobUrl }
    this.track = null;
    this.nextTrackPromise = null;
    this.nextTrackStartIndex = -1;
    this.nextTrackReady = null;

    this.audio = document.createElement('audio');
    this.audio.preload = 'auto';
    this.audio.setAttribute('playsinline', '');
    this.audio.setAttribute('webkit-playsinline', '');
    this.silentWavUrl = null;
    this.inKeepAlive = false;
    this.switching = false;
    this.lastTime = 0;

    this.sleepMode = 'off';
    this.sleepUntil = 0;
    this.sleepInterval = null;
    this.wakeLock = null;

    this.#bindAudioEvents();
    globalThis.addEventListener?.('online', () => {
      const session = this.speechSession;
      if (session?.waiting) void this.#playFromChunk(this.chunkIndex, { fastStart: true, quietRetry: true });
      this.#schedulePrimaryProbe(0);
    });
  }

  #bindAudioEvents() {
    this.audio.addEventListener('playing', () => {
      if (!this.active || this.inKeepAlive) return;
      this.playing = true;
      this.loading = false;
      this.#applyPlaybackRate();
      this.#syncMediaSession();
      this.#emitState();
    });

    this.audio.addEventListener('pause', () => {
      if (!this.active || this.switching || this.inKeepAlive) return;
      if (this.speechSession?.backup && this.audio.ended) return;
      this.playing = false;
      this.#syncMediaSession();
      this.#emitState();
    });

    this.audio.addEventListener('timeupdate', () => {
      if (!this.active || !this.playing || this.switching || this.inKeepAlive || !this.track) return;
      const { currentTime, duration } = this.audio;

      // 1) 在同一条拼轨内根据精确时间轴实时推进段落高亮与进度（0ms 音频中断！）
      const entry = this.#timelineEntryAt(currentTime);
      if (entry && entry.chunkIndex !== this.chunkIndex) {
        this.chunkIndex = entry.chunkIndex;
        const chunk = this.chunks[this.chunkIndex];
        if (chunk) {
          this.cb.onChunkChange?.(chunk);
          this.cb.onHighlight?.(chunk);
          this.#syncMediaSession();
          this.#emitState();
        }
        // 持续补充提前缓存池并提前拼好下一轨
        this.#schedulePrefetch(this.chunkIndex);
      }

      // 2) 接近本轨末尾或锁屏回绕时无缝切换至已拼好的下一轨（按倍速自适应提前余量，避免 1.5x/2.0x 回跳重读）
      const rate = Math.max(0.5, Number(this.audio.playbackRate) || Number(this.settings.rate) || 1.0);
      const effectiveDur = Number.isFinite(duration) && duration > 0 ? duration : this.track.totalSec;
      const endMargin = Math.min(0.7, Math.max(0.22, 0.28 * rate));
      const nearEnd = effectiveDur > 0.4 && (effectiveDur - currentTime) <= endMargin;
      const wrapped = this.lastTime > Math.max(0.45, effectiveDur * 0.5) && currentTime < this.lastTime - 0.3;
      this.lastTime = currentTime;
      if (this.audio.loop && (nearEnd || wrapped)) {
        this.#advanceToNextTrack({ auto: true });
      }
    });

    this.audio.addEventListener('ended', () => {
      if (!this.active || !this.playing || this.switching || this.inKeepAlive) return;
      this.#advanceToNextTrack({ auto: true });
    });

    this.audio.addEventListener('error', () => {
      if (!this.active || this.switching || this.inKeepAlive) return;
      this.playing = false;
      this.loading = false;
      this.#emitState();
      this.cb.onToast?.('音频播放失败，请检查网络或听书设置。');
    });
  }

  #timelineEntryAt(sec) {
    const tl = this.track?.timeline;
    if (!tl?.length) return null;
    for (let i = tl.length - 1; i >= 0; i--) {
      if (sec >= tl[i].startSec - 0.05) return tl[i];
    }
    return tl[0];
  }

  #ensureSilentWav() {
    if (!this.silentWavUrl) this.silentWavUrl = createSilentWavUrl();
    return this.silentWavUrl;
  }

  #applyPlaybackRate() {
    const rate = Number(this.settings.rate) || 1.0;
    this.audio.playbackRate = rate;
    if ('preservesPitch' in this.audio) this.audio.preservesPitch = true;
    if ('webkitPreservesPitch' in this.audio) this.audio.webkitPreservesPitch = true;
  }

  updateSettings(patch) {
    const prevEngine = this.settings.engine;
    const prevVoice = getActiveVoice(this.settings);
    const prevUrl = this.settings.apiUrl;
    const prevKey = this.settings.apiKey;
    const prevWebVoice = this.settings.webVoice;
    const prevBackupUrl = this.settings.backupApiUrl;
    const prevBackupKey = this.settings.backupApiKey;

    this.settings = { ...this.settings, ...patch };
    saveTtsSettings(this.settings);

    const sourceChanged =
      prevEngine !== this.settings.engine ||
      prevVoice !== getActiveVoice(this.settings) ||
      prevUrl !== this.settings.apiUrl ||
      prevKey !== this.settings.apiKey ||
      prevBackupUrl !== this.settings.backupApiUrl ||
      prevBackupKey !== this.settings.backupApiKey ||
      prevWebVoice !== this.settings.webVoice;

    if (sourceChanged) {
      this.#refreshVoice();
    } else if (this.active) {
      if (this.settings.engine === 'api') {
        this.#applyPlaybackRate();
      } else if (this.playing) {
        this.#playFromChunk(this.chunkIndex, { fromUser: true, fastStart: true });
      }
    }
    this.#emitState();
  }

  setSleepMode(mode) {
    this.sleepMode = mode;
    clearInterval(this.sleepInterval);
    this.sleepInterval = null;
    this.sleepUntil = 0;

    if (mode === '15' || mode === '30' || mode === '60') {
      this.sleepUntil = Date.now() + Number(mode) * 60 * 1000;
      this.sleepInterval = setInterval(() => {
        if (!this.active) return this.setSleepMode('off');
        if (Date.now() >= this.sleepUntil) {
          this.setSleepMode('off');
          this.pause();
          this.cb.onToast?.('定时关闭已到，已暂停听书。');
          return;
        }
        this.#emitState();
      }, 1000);
    }
    this.#emitState();
  }

  getSleepLabel() {
    if (this.sleepMode === 'chapter') return '本章后停';
    if (this.sleepUntil > Date.now()) {
      const remain = Math.max(0, Math.ceil((this.sleepUntil - Date.now()) / 1000));
      const mm = String(Math.floor(remain / 60)).padStart(2, '0');
      const ss = String(remain % 60).padStart(2, '0');
      return `${mm}:${ss}`;
    }
    return '定时';
  }

  getCurrentChunk() {
    return this.chunks[this.chunkIndex] ?? null;
  }

  getRoleVoiceCandidates() {
    const chunk = this.getCurrentChunk();
    if (!chunk || !this.roleContext) return { nearby: [], chapter: [] };
    const context = this.#chapterRoleContext(chunk.chapterIndex);
    const previous = this.chunks[this.chunkIndex - 1];
    const currentNames = new Set();
    const previousNames = new Set();
    const chapterNames = new Set();
    const collectPrevious = (speaker, from, to) => {
      if (from < previous.end && to > previous.start) previousNames.add(speaker.person);
    };
    for (const { speaker, start, end } of context.quotes) {
      if (!speaker?.named) continue;
      const name = speaker.person;
      const from = start + context.chapterStart;
      const to = end + context.chapterStart;
      chapterNames.add(name);
      if (from < chunk.end && to > chunk.start) currentNames.add(name);
      if (previous?.chapterIndex === chunk.chapterIndex) collectPrevious(speaker, from, to);
    }
    if (previous && previous.chapterIndex !== chunk.chapterIndex) {
      const previousContext = this.#chapterRoleContext(previous.chapterIndex);
      for (const { speaker, start, end } of previousContext.quotes) {
        if (speaker?.named) collectPrevious(speaker, start + previousContext.chapterStart, end + previousContext.chapterStart);
      }
    }
    return { nearby: Array.from(new Set([...currentNames, ...previousNames])), chapter: Array.from(chapterNames) };
  }

  setRoleVoiceOverride(bookId, name, mode) {
    if (!name || (mode !== '' && !isRoleVoice(mode))) throw new TypeError('Invalid character voice');
    const overrides = loadRoleVoiceOverrides(bookId);
    if ((overrides.get(name) || '') === mode) return overrides;
    if (isRoleVoice(mode)) overrides.set(name, mode);
    else overrides.delete(name);

    const key = ROLE_VOICES_KEY + bookId;
    if (overrides.size) localStorage.setItem(key, JSON.stringify(Object.fromEntries(overrides)));
    else localStorage.removeItem(key);

    if (this.roleContext && this.bookId === bookId) {
      this.roleContext.overrides = overrides;
      if (this.settings.engine === 'api' && getActiveVoice(this.settings) === MULTI_ROLE_ID) {
        this.#refreshVoice(true);
        this.#emitState();
      }
    }
    return overrides;
  }

  #refreshVoice(keepBackup = false) {
    this.#clearAllCaches(keepBackup);
    if (!this.active || this.chunkIndex < 0) return;
    const shouldResume = this.playing || this.loading;
    if (shouldResume && this.settings.engine === 'api') {
      // 切换音色时保留 iPhone 当前的音频会话。
      this.#enterSilentKeepAlive();
    } else {
      this.#stopCurrentPlayback();
    }
    if (shouldResume) this.#playFromChunk(this.chunkIndex, { fromUser: true, fastStart: true });
  }

  // 返回当前段落内部的相对秒数（即使处于多段拼轨中也能精准扣除前面段时长）
  getCurrentAudioTime() {
    if (this.settings.engine !== 'api' || this.inKeepAlive || !this.track) return 0;
    const t = this.audio.currentTime;
    if (!Number.isFinite(t)) return 0;
    const entry = this.track.timeline.find(item => item.chunkIndex === this.chunkIndex);
    if (!entry) return 0;
    const rel = t - entry.startSec;
    const segDur = entry.endSec - entry.startSec;
    if (rel < 0.5 || segDur - rel < 1.0) return 0;
    return Math.round(rel * 10) / 10;
  }

  async start(bookId, bookTitle, text, chapters, startOffset, resumeAudioTime = 0) {
    this.bookId = bookId;
    this.bookTitle = bookTitle;
    this.roleContext = { text, chapters, genders: null, chapterIndex: -1, quotes: [], overrides: loadRoleVoiceOverrides(bookId) };
    this.chunks = buildReadingChunks(
      text,
      chapters,
      this.settings.engine === 'web' ? 120 : 140,
      this.settings.engine === 'web' ? 16 : 28,
    );
    if (!this.chunks.length) {
      this.cb.onToast?.('当前书籍没有可朗读的正文。');
      return;
    }

    this.#clearAllCaches();
    this.active = true;
    const index = findChunkIndexAt(this.chunks, startOffset);
    this.chunkIndex = Math.max(0, index);

    if (this.settings.engine === 'api') {
      this.#primeAudioElement();
    }
    this.#requestWakeLock();
    // 首次起播用 fastStart=true（先秒开当前 1 段，同时后台立刻预缓存并拼好后续 6 段大轨）
    await this.#playFromChunk(this.chunkIndex, { fromUser: true, resumeTime: resumeAudioTime, fastStart: true });
  }

  #primeAudioElement() {
    try {
      this.inKeepAlive = true;
      this.audio.loop = true;
      this.audio.src = this.#ensureSilentWav();
      const promise = this.audio.play();
      if (promise?.catch) promise.catch(() => {});
    } catch {
      // 忽略预热失败
    }
  }

  async togglePlay() {
    if (!this.active) return;
    if (this.playing || this.loading) {
      this.pause();
      return;
    }
    if (this.settings.engine === 'api') {
      if (this.track && this.audio.src === this.track.blobUrl && this.track.timeline.some(item => item.chunkIndex === this.chunkIndex)
          && !this.inKeepAlive && !this.audio.error && this.audio.readyState >= 2) {
        try {
          this.playing = true;
          this.#applyPlaybackRate();
          await this.audio.play();
          this.#syncMediaSession();
          this.#emitState();
          this.#schedulePrimaryProbe();
          this.#preparePrimaryTrack();
          return;
        } catch {
          // 失败时重播当前段
        }
      }
      this.#primeAudioElement();
      await this.#playFromChunk(Math.max(0, this.chunkIndex), { fromUser: true, fastStart: true });
    } else {
      await this.#playFromChunk(Math.max(0, this.chunkIndex), { fromUser: true, fastStart: true });
    }
  }

  pause() {
    if (!this.active) return;
    const chunk = this.getCurrentChunk();
    const audioTime = this.getCurrentAudioTime();
    this.sessionToken++;
    this.playing = false;
    this.loading = false;
    this.switching = false;
    this.inKeepAlive = false;
    if (this.speechSession) {
      this.speechSession.waiting = false;
      clearTimeout(this.speechSession.probeTimer);
      this.speechSession.probeTimer = null;
    }
    this.#discardPrimaryTrack();
    if (this.settings.engine === 'api') {
      this.audio.pause();
    } else if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (chunk) this.cb.onPauseProgress?.(chunk, audioTime);
    this.#syncMediaSession();
    this.#emitState();
  }

  stop() {
    const chunk = this.active ? this.getCurrentChunk() : null;
    const audioTime = this.active ? this.getCurrentAudioTime() : 0;
    if (chunk) this.cb.onPauseProgress?.(chunk, audioTime);
    this.sessionToken++;
    this.active = false;
    this.playing = false;
    this.loading = false;
    this.switching = false;
    this.inKeepAlive = false;
    this.setSleepMode('off');
    this.#stopCurrentPlayback();
    this.#clearAllCaches();
    this.#releaseWakeLock();
    this.chunks = [];
    this.roleContext = null;
    this.chunkIndex = -1;
    this.#clearMediaSession();
    this.cb.onHighlight?.(null);
    this.#emitState();
  }

  #stopCurrentPlayback() {
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // 忽略异常
      }
    }
  }

  async seekToOffset(offset) {
    if (!this.active || !this.chunks.length) return;
    const target = findChunkIndexAt(this.chunks, offset);
    if (target < 0) return;
    if (target === this.chunkIndex && (this.playing || this.loading)) return;
    await this.#jumpToChunk(target, this.playing || this.loading);
  }

  async stepChunk(delta) {
    if (!this.active || !this.chunks.length) return;
    const target = this.chunkIndex + delta;
    if (target < 0) {
      this.cb.onToast?.('已经是第一段。');
      return;
    }
    if (target >= this.chunks.length) {
      this.pause();
      this.cb.onBookEnd?.();
      return;
    }
    await this.#jumpToChunk(target, true);
  }

  async #jumpToChunk(targetIndex, shouldPlay) {
    // 若目标段就在当前已加载的拼轨内，直接秒跳 currentTime，零等待零重下！
    if (this.settings.engine === 'api' && this.track && !this.inKeepAlive && !this.switching) {
      const entry = this.track.timeline.find(item => item.chunkIndex === targetIndex);
      if (entry && this.audio.readyState >= 1) {
        this.chunkIndex = targetIndex;
        this.audio.currentTime = entry.startSec;
        this.lastTime = entry.startSec;
        const chunk = this.chunks[targetIndex];
        this.cb.onChunkChange?.(chunk);
        this.cb.onHighlight?.(chunk);
        if (shouldPlay && this.audio.paused) {
          this.#applyPlaybackRate();
          await this.audio.play().catch(() => {});
        }
        this.#syncMediaSession();
        this.#emitState();
        this.#schedulePrefetch(targetIndex);
        return;
      }
    }

    this.chunkIndex = targetIndex;
    if (shouldPlay) {
      await this.#playFromChunk(targetIndex, { fromUser: true, fastStart: true });
    } else {
      const chunk = this.chunks[targetIndex];
      this.cb.onHighlight?.(chunk);
      this.#emitState();
    }
  }

  async #advanceToNextTrack({ auto }) {
    const prevEndIndex = this.track ? this.track.endIndex : this.chunkIndex;
    const prevChunk = this.chunks[prevEndIndex];
    const nextStart = prevEndIndex + 1;

    if (nextStart >= this.chunks.length) {
      this.pause();
      this.cb.onBookEnd?.();
      return;
    }

    const nextChunk = this.chunks[nextStart];
    if (auto && this.sleepMode === 'chapter' && prevChunk && nextChunk.chapterIndex !== prevChunk.chapterIndex) {
      this.chunkIndex = nextStart;
      this.setSleepMode('off');
      this.pause();
      this.cb.onChunkChange?.(nextChunk);
      this.cb.onToast?.('本章已听完，已按定时暂停。');
      return;
    }

    await this.#playFromChunk(nextStart, { fromUser: !auto, fastStart: false });
  }

  // 计算从 startIndex 开始可以拼进同一条连续 MP3 轨的段落区间（不跨章，最多 6 段 ≈ 1.5~2.5 分钟）
  #computeTrackSpan(startIndex, fastStart) {
    if (fastStart) {
      // 若后续已有提前缓存好的段，一并拼上；否则先秒播当前 1 段实现 0.4s 起播
      let end = startIndex;
      const chap = this.chunks[startIndex].chapterIndex;
      while (
        end + 1 < this.chunks.length &&
        end - startIndex + 1 < 6 &&
        this.chunks[end + 1].chapterIndex === chap &&
        this.rawCache.get(end + 1)?.bytes
      ) {
        end++;
      }
      return { start: startIndex, end };
    }

    const chap = this.chunks[startIndex].chapterIndex;
    let end = startIndex;
    let charBudget = this.chunks[startIndex].text.length;
    while (
      end + 1 < this.chunks.length &&
      end - startIndex + 1 < 6 &&
      charBudget + this.chunks[end + 1].text.length <= 750 &&
      this.chunks[end + 1].chapterIndex === chap
    ) {
      end++;
      charBudget += this.chunks[end].text.length;
    }
    return { start: startIndex, end };
  }

  async #buildTrack(startIndex, endIndex, recovery = null) {
    const session = this.speechSession;
    const items = [];
    let usesBackup = false;
    for (let i = startIndex; i <= endIndex; i++) {
      if (session !== this.speechSession || recovery?.signal.aborted) throw new DOMException('已取消语音请求', 'AbortError');
      let bytes;
      if (recovery) {
        bytes = await this.#fetchChunkAudio(recovery.primary, this.chunks[i], recovery.signal, 8000, true);
      } else {
        const entry = await this.#ensureChunkBytes(i);
        bytes = entry.bytes;
        usesBackup ||= entry.usesBackup;
      }
      items.push({ chunkIndex: i, bytes });
    }
    const { bytes, timeline, totalSec } = stitchMp3Segments(items);
    const blobUrl = URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
    return { startIndex, endIndex, timeline, totalSec, blobUrl, usesBackup };
  }

  #prepareNextTrack(afterEndIndex) {
    const nextStart = afterEndIndex + 1;
    if (nextStart >= this.chunks.length) return;
    if (this.nextTrackStartIndex === nextStart && (this.nextTrackReady || this.nextTrackPromise)) return;

    this.#revokeNextTrack();
    this.nextTrackStartIndex = nextStart;
    const { start, end } = this.#computeTrackSpan(nextStart, false);
    const pending = this.#buildTrack(start, end)
      .then(built => {
        if (this.nextTrackPromise === pending && this.active) {
          this.nextTrackReady = built;
          return built;
        }
        URL.revokeObjectURL(built.blobUrl);
        return null;
      })
      .catch(() => {
        if (this.nextTrackPromise === pending) {
          this.nextTrackStartIndex = -1;
          this.nextTrackPromise = null;
        }
        return null;
      });
    this.nextTrackPromise = pending;
  }

  async #playFromChunk(startIndex, { fromUser = false, resumeTime = 0, fastStart = false, retryPrimary = false, quietRetry = false } = {}) {
    const chunk = this.chunks[startIndex];
    if (!chunk || !this.active) return;

    const token = ++this.sessionToken;
    this.chunkIndex = startIndex;
    this.lastTime = 0;
    this.cb.onChunkChange?.(chunk);
    this.cb.onHighlight?.(chunk);

    if (this.settings.engine === 'web') {
      this.#playWithWebSpeech(chunk, token);
      return;
    }

    this.switching = true;
    this.loading = true;
    const session = this.speechSession;
    session.waiting = false;
    this.#emitState();

    const candidate = session.recovery;
    const recoveredTrack = candidate?.anchor === this.track && candidate.ready?.startIndex === startIndex ? candidate.ready : null;
    if (recoveredTrack) candidate.ready = null;
    this.#discardPrimaryTrack();
    // 立刻启动后台 8 段预缓存，绝不干等
    if (!recoveredTrack && !retryPrimary) this.#schedulePrefetch(startIndex);

    // 优先直接拿已经提前拼好的下一轨（0ms 网络等待！）
    let builtTrack = recoveredTrack;
    if (!recoveredTrack && !retryPrimary && this.nextTrackStartIndex === startIndex && this.nextTrackReady) {
      builtTrack = this.nextTrackReady;
      this.nextTrackReady = null;
      this.nextTrackPromise = null;
      this.nextTrackStartIndex = -1;
    } else if (!session.backup && this.nextTrackStartIndex === startIndex && this.nextTrackPromise) {
      const pending = this.nextTrackPromise;
      this.#enterSilentKeepAlive();
      builtTrack = await pending;
      if (token !== this.sessionToken || !this.active) return;
      if (this.nextTrackPromise === pending) {
        this.nextTrackReady = null;
        this.nextTrackPromise = null;
        this.nextTrackStartIndex = -1;
      }
    } else if (session.backup && !recoveredTrack && !retryPrimary) {
      // 备用未拼完整时先播放连续可用的段，避免为了等后面的段而暂停。
      this.#revokeNextTrack();
      fastStart = true;
    }

    try {
      if (!builtTrack) {
        const { start, end } = this.#computeTrackSpan(startIndex, fastStart);
        // 若所需段不全在缓存中，切静音保活防 iOS 锁屏断流
        let allReady = true;
        for (let i = start; i <= end; i++) {
          if (!this.rawCache.get(i)?.bytes) { allReady = false; break; }
        }
        if (!allReady) this.#enterSilentKeepAlive();
        builtTrack = retryPrimary
          ? await this.#buildTrack(start, start, { primary: session.primary, signal: session.controller.signal })
          : await this.#buildTrack(start, end);
      }

      if (token !== this.sessionToken || !this.active) {
        if (builtTrack?.blobUrl) URL.revokeObjectURL(builtTrack.blobUrl);
        return;
      }

      const prevUrl = this.track?.blobUrl;
      this.track = builtTrack;
      this.inKeepAlive = false;
      this.audio.loop = session.mode === 'primary';
      this.audio.src = builtTrack.blobUrl;
      this.#applyPlaybackRate();
      this.lastTime = 0;
      if (prevUrl && prevUrl !== builtTrack.blobUrl) {
        setTimeout(() => URL.revokeObjectURL(prevUrl), 5000);
      }

      if (resumeTime > 0.5) {
        const applySeek = () => {
          if (Number.isFinite(this.audio.duration) && resumeTime < this.audio.duration - 1.0) {
            this.audio.currentTime = resumeTime;
            this.lastTime = resumeTime;
          }
        };
        if (this.audio.readyState >= 1) applySeek();
        else this.audio.addEventListener('loadedmetadata', applySeek, { once: true });
      }

      const playPromise = this.audio.play();
      if (playPromise) await playPromise;

      if (token !== this.sessionToken || !this.active) return;
      this.switching = false;
      this.loading = false;
      this.playing = true;
      this.#syncMediaSession();
      this.#emitState();

      if (recoveredTrack || retryPrimary) {
        this.#revokeNextTrack();
        this.#finishPrimaryRecovery(session);
      } else if (builtTrack.usesBackup && !session.backupPlayed) {
        session.backupPlayed = true;
        this.cb.onToast?.('备用接口播放中。');
      }

      // 立刻开始提前缓存并预拼下一整条 6 段连续音轨
      this.#schedulePrefetch(builtTrack.endIndex);
      this.#prepareNextTrack(builtTrack.endIndex);
      this.#schedulePrimaryProbe();
      this.#preparePrimaryTrack();
      this.#pruneRawCache(startIndex);
    } catch (err) {
      if (token !== this.sessionToken || !this.active) return;
      this.switching = false;
      this.loading = false;
      this.playing = false;
      this.inKeepAlive = false;
      this.audio.pause();
      this.#emitState();

      if (err?.name === 'NotAllowedError') {
        this.cb.onToast?.('浏览器拦截了自动播放，请轻点播放键继续。');
        return;
      }
      if (recoveredTrack) {
        // 仍保留备用成品轨，遇到浏览器解码错误时从同一段继续。
        URL.revokeObjectURL(recoveredTrack.blobUrl);
        if (this.track === recoveredTrack) this.track = null;
        this.#resetPrimaryProbes(session);
        return this.#playFromChunk(startIndex, { fastStart: true });
      }
      if (session.backup && session.mode === 'backup') {
        if (retryPrimary) this.#resetPrimaryProbes(session);
        session.waiting = true;
        this.cb.onPauseProgress?.(chunk, 0);
        if (!quietRetry) this.cb.onToast?.('语音连接中断，进度已保留。');
        this.#schedulePrimaryProbe();
        return;
      }
      const hint = !this.settings.apiUrl?.trim()
        ? '未检测到同源 TTS 服务，请点「音色」检查接口，或切换离线原生朗读。'
        : `语音合成失败（${err?.message || '网络异常'}），可在「音色」测试接口或切换离线朗读。`;
      this.cb.onToast?.(hint);
      if (fromUser) this.cb.onNeedConfig?.();
    }
  }

  #enterSilentKeepAlive() {
    try {
      this.inKeepAlive = true;
      this.audio.loop = true;
      this.audio.src = this.#ensureSilentWav();
      const promise = this.audio.play();
      if (promise?.catch) promise.catch(() => {});
    } catch {
      // 忽略异常
    }
  }

  #chapterRoleContext(chapterIndex) {
    const context = this.roleContext;
    if (context.chapterIndex !== chapterIndex) {
      const start = context.chapters[chapterIndex].start;
      const end = context.chapters[chapterIndex + 1]?.start ?? context.text.length;
      context.genders ??= characterGenders(context.text);
      context.chapterText = context.text.slice(start, end);
      context.chapterStart = start;
      context.quotes = chapterDialogue(context.chapterText, context.genders);
      context.chapterIndex = chapterIndex;
    }
    return context;
  }

  #roleSegmentsForChunk(chunk) {
    if (!this.roleContext) return undefined;
    const context = this.#chapterRoleContext(chunk.chapterIndex);
    return dialogueSegments(context.chapterText, context.quotes, chunk.start - context.chapterStart,
      chunk.end - context.chapterStart, context.overrides);
  }

  #fetchChunkAudio(source, chunk, signal, timeout, verifyMp3) {
    const roleSegments = getActiveVoice(source.settings) === MULTI_ROLE_ID ? this.#roleSegmentsForChunk(chunk) : undefined;
    return fetchSpeechBytes(source, chunk.text, roleSegments, { signal, timeout, verifyMp3 });
  }

  async #requestChunkAudio(session, chunk) {
    const { primary, controller } = session;
    const signal = controller.signal;
    const revision = session.revision;
    if (session.useSiteBackup && !session.backupLookup) {
      session.backupLookup = siteBackupSource(primary.settings, primary).then(source => {
        if (!signal.aborted) session.backup = source;
        return source;
      }).catch(() => null);
    }
    if (session.mode === 'primary') {
      try {
        const bytes = await this.#fetchChunkAudio(primary, chunk, signal, session.backup ? 8000 : 35000, Boolean(session.backup));
        return { bytes, usesBackup: false };
      } catch (error) {
        const backup = session.backup ?? await session.backupLookup;
        if (!backup || signal.aborted || revision !== session.revision) throw error;
        if (session.mode === 'primary') {
          session.mode = 'backup';
          if (this.track && !this.switching && !this.inKeepAlive) this.audio.loop = false;
          this.#schedulePrimaryProbe();
        }
      }
    }
    const bytes = await this.#fetchChunkAudio(session.backup, chunk, signal, 18000, true);
    return { bytes, usesBackup: true };
  }

  #schedulePrimaryProbe(delay) {
    const session = this.speechSession;
    if (!this.active || session?.mode !== 'backup' || session.probeTimer || session.probing
        || !(this.playing || this.loading || session.waiting) || globalThis.navigator?.onLine === false) return;

    if (session.successes >= 2) {
      if (session.waiting) {
        void this.#playFromChunk(this.chunkIndex, { fastStart: true, retryPrimary: true });
      } else {
        this.#preparePrimaryTrack();
      }
      return;
    }
    const interval = session.successes ? 6000 : Math.min(8000 * 2 ** session.failures, 60000);
    session.probeTimer = setTimeout(() => {
      session.probeTimer = null;
      void this.#probePrimary(session);
    }, delay ?? interval);
  }

  async #probePrimary(session) {
    if (session !== this.speechSession || session.mode !== 'backup' || !(this.playing || this.loading || session.waiting)) return;
    session.probing = true;
    try {
      await fetchSpeechBytes(session.primary, '语音连接测试。', undefined, {
        signal: session.controller.signal, timeout: 6000, verifyMp3: true,
      });
      session.successes++;
      session.failures = 0;
    } catch {
      this.#resetPrimaryProbes(session);
      if (session === this.speechSession && session.waiting) {
        void this.#playFromChunk(this.chunkIndex, { fastStart: true, quietRetry: true });
      }
    } finally {
      session.probing = false;
      if (session === this.speechSession) this.#schedulePrimaryProbe();
    }
  }

  #resetPrimaryProbes(session) {
    session.successes = 0;
    session.failures = Math.min(session.failures + 1, 3);
  }

  #preparePrimaryTrack() {
    const session = this.speechSession;
    const anchor = this.track;
    if (session?.mode !== 'backup' || session.successes < 2 || !this.playing || this.switching || !anchor || session.recovery) return;
    const nextStart = anchor.endIndex + 1;
    if (nextStart >= this.chunks.length) return;

    const candidate = { anchor, controller: new AbortController(), ready: null };
    session.recovery = candidate;
    const { start, end } = this.#computeTrackSpan(nextStart, false);
    this.#buildTrack(start, end, { primary: session.primary, signal: candidate.controller.signal })
      .then(track => {
        if (session.recovery === candidate) candidate.ready = track;
        else URL.revokeObjectURL(track.blobUrl);
      })
      .catch(() => {
        if (session.recovery !== candidate) return;
        session.recovery = null;
        this.#resetPrimaryProbes(session);
        this.#schedulePrimaryProbe();
      });
  }

  #discardPrimaryTrack() {
    const session = this.speechSession;
    const candidate = session?.recovery;
    if (!candidate) return;
    session.recovery = null;
    candidate.controller.abort();
    if (candidate.ready) URL.revokeObjectURL(candidate.ready.blobUrl);
  }

  #finishPrimaryRecovery(session) {
    session.mode = 'primary';
    this.audio.loop = true;
    session.revision++;
    session.successes = 0;
    session.failures = 0;
    // 此刻已经接上主接口的成品音轨，才清理后面预取的备用音频。
    for (const [index, entry] of this.rawCache) {
      if (!entry.bytes || entry.usesBackup) this.rawCache.delete(index);
    }
    if (session.backupPlayed) this.cb.onToast?.('已恢复主接口。');
    session.backupPlayed = false;
  }

  #ensureChunkBytes(index) {
    const existing = this.rawCache.get(index);
    if (existing) return existing.promise;

    const chunk = this.chunks[index];
    const entry = { bytes: null, promise: null };
    entry.promise = this.#requestChunkAudio(this.speechSession, chunk)
      .then(audio => Object.assign(entry, audio))
      .catch(error => {
        if (this.rawCache.get(index) === entry) this.rawCache.delete(index);
        throw error;
      });

    this.rawCache.set(index, entry);
    return entry.promise;
  }

  // 受控并发（最多 2 路）持续提前缓存后面 8 个自然段，不抢占当前段带宽
  #schedulePrefetch(anchorIndex) {
    if (this.settings.engine !== 'api' || !this.active) return;
    if (this.speechSession?.mode === 'backup' && this.speechSession.backup?.siteFreeBackup) return;
    for (let offset = 1; offset <= 8; offset++) {
      const target = anchorIndex + offset;
      if (target < this.chunks.length && !this.rawCache.has(target) && !this.prefetchQueue.includes(target)) {
        this.prefetchQueue.push(target);
      }
    }
    this.#drainPrefetchQueue();
  }

  #drainPrefetchQueue() {
    if (this.speechSession?.mode === 'backup' && this.speechSession.backup?.siteFreeBackup) return;
    while (this.active && this.activePrefetches < 2 && this.prefetchQueue.length > 0) {
      const target = this.prefetchQueue.shift();
      if (this.rawCache.has(target) || target < this.chunkIndex) continue;
      this.activePrefetches++;
      this.#ensureChunkBytes(target)
        .catch(() => {})
        .finally(() => {
          this.activePrefetches--;
          this.#drainPrefetchQueue();
        });
    }
  }

  #pruneRawCache(currentIndex) {
    for (const key of this.rawCache.keys()) {
      if (key < currentIndex - 3 || key > currentIndex + 16) {
        this.rawCache.delete(key);
      }
    }
  }

  #revokeNextTrack() {
    if (this.nextTrackReady?.blobUrl) URL.revokeObjectURL(this.nextTrackReady.blobUrl);
    this.nextTrackReady = null;
    this.nextTrackPromise = null;
    this.nextTrackStartIndex = -1;
  }

  #clearAllCaches(keepBackup = false) {
    this.#discardPrimaryTrack();
    const previous = this.speechSession;
    if (previous) {
      clearTimeout(previous.probeTimer);
      previous.controller.abort();
    }
    const primary = speechSource(this.settings, false);
    const stayOnBackup = keepBackup && previous?.mode === 'backup' && Boolean(previous.backup);
    let backup = stayOnBackup ? previous.backup : null;
    if (!backup) {
      try { backup = configuredBackup(this.settings, primary); } catch { /* 在试听时显示具体配置错误 */ }
    }
    this.speechSession = {
      primary, backup, controller: new AbortController(), mode: stayOnBackup ? 'backup' : 'primary', revision: 0,
      useSiteBackup: !backup && !this.settings.backupApiUrl?.trim(), backupLookup: null,
      probeTimer: null, probing: false, successes: stayOnBackup ? previous.successes : 0, failures: stayOnBackup ? previous.failures : 0,
      recovery: null, waiting: false, backupPlayed: stayOnBackup && previous.backupPlayed,
    };
    this.prefetchQueue = [];
    this.rawCache.clear();
    if (this.track?.blobUrl) URL.revokeObjectURL(this.track.blobUrl);
    this.track = null;
    this.#revokeNextTrack();
  }

  #playWithWebSpeech(chunk, token) {
    if (!('speechSynthesis' in window)) {
      this.playing = false;
      this.loading = false;
      this.#emitState();
      this.cb.onToast?.('当前浏览器不支持原生语音朗读。');
      return;
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(chunk.text);
    utterance.lang = 'zh-CN';
    utterance.rate = Number(this.settings.rate) || 1.0;

    const voices = window.speechSynthesis.getVoices?.() || [];
    const chosen = this.settings.webVoice
      ? voices.find(v => v.voiceURI === this.settings.webVoice)
      : voices.find(v => /^zh/i.test(v.lang) && /Ting|Xiaoxiao|Siri|Enhanced|Premium/i.test(v.name))
        || voices.find(v => /^zh/i.test(v.lang));
    if (chosen) utterance.voice = chosen;

    utterance.onstart = () => {
      if (token !== this.sessionToken || !this.active) return;
      this.loading = false;
      this.playing = true;
      this.#emitState();
    };
    utterance.onend = () => {
      if (token !== this.sessionToken || !this.active || !this.playing) return;
      const next = this.chunkIndex + 1;
      if (next >= this.chunks.length) {
        this.pause();
        this.cb.onBookEnd?.();
        return;
      }
      if (this.sleepMode === 'chapter' && this.chunks[next].chapterIndex !== chunk.chapterIndex) {
        this.chunkIndex = next;
        this.setSleepMode('off');
        this.pause();
        this.cb.onChunkChange?.(this.chunks[next]);
        this.cb.onToast?.('本章已听完，已按定时暂停。');
        return;
      }
      this.#playFromChunk(next, { fromUser: false });
    };
    utterance.onerror = event => {
      if (token !== this.sessionToken || !this.active) return;
      if (event.error === 'interrupted' || event.error === 'canceled') return;
      this.playing = false;
      this.loading = false;
      this.#emitState();
      this.cb.onToast?.('浏览器朗读中断，请重试。');
    };

    this.loading = false;
    this.playing = true;
    this.#emitState();
    window.speechSynthesis.speak(utterance);
  }

  #syncMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const chunk = this.getCurrentChunk();
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: chunk?.chapterTitle || this.bookTitle || '苹果小说',
        artist: this.bookTitle || '苹果小说',
        album: '苹果小说',
        artwork: [
          { src: new URL('./icon-192.png?v=1.0.7', location.href).href, sizes: '192x192', type: 'image/png' },
          { src: new URL('./icon-512.png?v=1.0.7', location.href).href, sizes: '512x512', type: 'image/png' },
        ],
      });
      navigator.mediaSession.playbackState = this.playing ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', () => { this.togglePlay(); });
      navigator.mediaSession.setActionHandler('pause', () => { this.pause(); });
      navigator.mediaSession.setActionHandler('previoustrack', () => { this.stepChunk(-1); });
      navigator.mediaSession.setActionHandler('nexttrack', () => { this.stepChunk(1); });
      navigator.mediaSession.setActionHandler('seekbackward', null);
      navigator.mediaSession.setActionHandler('seekforward', null);
    } catch {
      // 忽略异常
    }
  }

  #clearMediaSession() {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = 'none';
      navigator.mediaSession.metadata = null;
      for (const action of ['play', 'pause', 'previoustrack', 'nexttrack']) {
        navigator.mediaSession.setActionHandler(action, null);
      }
    } catch {
      // 忽略异常
    }
  }

  async #requestWakeLock() {
    if (!('wakeLock' in navigator)) return;
    try {
      this.wakeLock = await navigator.wakeLock.request('screen');
    } catch {
      this.wakeLock = null;
    }
  }

  async #releaseWakeLock() {
    try {
      await this.wakeLock?.release();
    } catch {
      // 忽略异常
    }
    this.wakeLock = null;
  }

  #emitState() {
    this.cb.onStateChange?.({
      active: this.active,
      playing: this.playing,
      loading: this.loading,
      chunk: this.getCurrentChunk(),
      chunkIndex: this.chunkIndex,
      totalChunks: this.chunks.length,
      rate: Number(this.settings.rate) || 1.0,
      engine: this.settings.engine,
      voice: getActiveVoice(this.settings),
      voiceName: getVoiceDisplayName(getActiveVoice(this.settings)),
      sleepMode: this.sleepMode,
      sleepLabel: this.getSleepLabel(),
    });
  }
}
