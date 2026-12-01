import assert from 'node:assert/strict';
import test from 'node:test';
import { TtsController, loadRoleVoiceOverrides, segmentMultiRole } from '../tts.mjs';

function voiceOf(segments, quote) {
  const match = segments.find(segment => segment.text.includes(quote));
  assert.ok(match, quote);
  return match.voice;
}

test('named overrides only change recognized dialogue for the same character', () => {
  const text = '林晓是个年轻女孩。陈明是个少年。林晓说：“先去山上。”陈明说：“我也走。”\n'
    + '王岚说：“我也来。”她说：“等等我。”武师说：“拦住他。”\n'
    + '林晓小姐道：“在这里见面。”\n“只是引语。”';
  const overrides = new Map([['林晓', 'male'], ['王岚', 'female'], ['她', 'male'], ['武师', 'female']]);
  const automatic = segmentMultiRole(text);
  const corrected = segmentMultiRole(text, overrides);
  assert.match(voiceOf(automatic, '先去山上'), /Xiao/);
  assert.match(voiceOf(corrected, '先去山上'), /Yunxi|Yunyang/);
  assert.equal(voiceOf(corrected, '先去山上'), voiceOf(corrected, '在这里见面'));
  assert.equal(voiceOf(corrected, '我也走'), voiceOf(automatic, '我也走'));
  assert.equal(voiceOf(automatic, '我也来'), 'zh-CN-YunjianNeural');
  assert.match(voiceOf(corrected, '我也来'), /Xiao/);
  for (const quote of ['等等我', '拦住他', '只是引语']) {
    assert.equal(voiceOf(corrected, quote), voiceOf(automatic, quote));
  }
  assert.equal(corrected.map(segment => segment.text).join('').replace(/\s/g, ''), text.replace(/\s/g, ''));
});

class AudioFixture extends EventTarget {
  readyState = 4;
  duration = 20;
  currentTime = 0;
  paused = true;
  src = '';

  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  load() {}
  setAttribute() {}
  removeAttribute() { this.src = ''; }
}

async function until(predicate) {
  for (let i = 0; i < 50; i++) {
    if (predicate()) return;
    await new Promise(setImmediate);
  }
  assert.fail('Playback did not settle');
}

test('audio restarts from the same chunk using the corrected voice and the active backup', async t => {
  const primary = 'https://primary.example/api/tts';
  const backup = 'https://backup.example/api/tts';
  const stored = new Map();
  const requests = [];
  const frame = new Uint8Array(144);
  frame.set([0xff, 0xf3, 0x64, 0]);
  const makeStorage = {
    getItem(key) { return stored.get(key) ?? null; },
    setItem(key, value) { stored.set(key, value); },
    removeItem(key) { stored.delete(key); },
  };
  const globals = {
    document: { createElement: () => new AudioFixture() },
    location: new URL('https://reader.example/'),
    window: {},
    localStorage: makeStorage,
    fetch: async (url, { body }) => {
      const payload = JSON.parse(body);
      requests.push({ url, segments: payload.segments });
      return url === primary ? new Response('unavailable', { status: 502 }) : new Response(frame);
    },
  };
  for (const [name, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]);
  }

  const first = '林晓是个年轻女孩。\n陈明说：“那么我们先把桌子搬到屋里，然后再看看门外的雨停了没有。”\n';
  const text = first + '林晓说：“我来带路，我们从下午发现的那道浅蓝色小门走出去。”\n'
    + '她说：“这一句只使用原来的自动音色。”\n';
  const chapters = [{ start: 0, title: '第一章' }, { start: first.length, title: '第二章' }];
  const player = new TtsController({});
  try {
    player.updateSettings({ apiUrl: primary, backupApiUrl: backup });
    await player.start('book-a', '故事甲', text, chapters, first.length);
    assert.deepEqual(player.getRoleVoiceCandidates(), { nearby: ['林晓', '陈明'], chapter: ['林晓'] });
    assert.equal(player.speechSession.mode, 'backup');
    const offset = player.getCurrentChunk().start;
    const initialTrack = player.track;

    requests.length = 0;
    player.setRoleVoiceOverride('book-a', '林晓', 'male');
    await until(() => player.playing && player.track && player.track !== initialTrack);
    assert.equal(player.getCurrentChunk().start, offset);
    assert.ok(requests.every(request => request.url === backup));
    assert.match(voiceOf(requests.flatMap(request => request.segments), '我来带路'), /Yunxi|Yunyang/);
    assert.equal(loadRoleVoiceOverrides('book-a').get('林晓'), 'male');
    assert.equal(loadRoleVoiceOverrides('book-b').size, 0);

    player.pause();
    requests.length = 0;
    player.setRoleVoiceOverride('book-a', '林晓', '');
    assert.equal(requests.length, 0, 'editing while paused does not start audio');
    assert.equal(loadRoleVoiceOverrides('book-a').size, 0);
    await player.togglePlay();
    assert.equal(player.getCurrentChunk().start, offset);
    assert.match(voiceOf(requests.flatMap(request => request.segments), '我来带路'), /Xiao/);
  } finally {
    player.stop();
  }
});
