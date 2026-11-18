import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { createLottiePlaybackBudget } from '../shared/lottiePlayback.ts';
import { LOTTIE_EMOJI, emojiArtwork } from '../shared/lottieEmoji.ts';
import { chatEmojiSequences } from '../shared/chatEmoji.ts';

test('24 genuine local vector compositions are identical on both platforms and contain no remote resources or expressions', () => {
  assert.equal(LOTTIE_EMOJI.length,24);
  let bytes=0;
  function inspect(v) {
    if (!v || typeof v!=='object') return;
    for(const [key,value] of Object.entries(v)) {
      assert.ok(!(key==='x' && typeof value==='string'), 'no executable expressions');
      assert.ok(!(key==='p' && typeof value==='string'), 'no external image paths');
      assert.ok(!(key==='fonts'), 'no external fonts');
      if(typeof value==='string') assert.ok(!/^https?:\/\//i.test(value));
      inspect(value);
    }
  }
  for(const art of LOTTIE_EMOJI) {
    const native=fs.readFileSync(new URL(`../shared/emoji-lottie/${art.id}.json`,import.meta.url));
    const web=fs.readFileSync(new URL(`../public/emoji-lottie/${art.id}.json`,import.meta.url));
    assert.deepEqual(native,web); bytes+=native.length;
    const json=JSON.parse(native); inspect(json);
    assert.ok(json.layers.length>0); assert.ok(json.w<=1024 && json.h<=1024);
    assert.ok(art.durationMs>0 && art.durationMs<=5000);
    assert.equal(art.durationMs,Math.round((json.op-json.ip)/json.fr*1000));
  }
  assert.ok(bytes<2_000_000, `${bytes} bundled bytes`);
});
test('matching preserves modifiers, complete ZWJ sequences, flags, and message text',()=>{
  assert.equal(emojiArtwork('❤️')?.id,'2764_fe0f');
  assert.equal(emojiArtwork('❤')?.id,'2764_fe0f');
  assert.equal(emojiArtwork('👍🏿'),undefined);
  assert.equal(emojiArtwork('❤️‍🔥'),undefined);
  assert.equal(emojiArtwork('🇳🇬'),undefined);
  assert.deepEqual(chatEmojiSequences('😂 👍🏿 ❤️'),['😂','👍🏿','❤️']);
  assert.deepEqual(chatEmojiSequences('hi 😂'),[]);
  assert.deepEqual(chatEmojiSequences('😂😂😂😂'),[]);
});
test('budget caps player count, rejects echoes, releases idempotently, and bounds long-session history',()=>{
  const budget=createLottiePlaybackBudget(2,10000,512);
  let stops=0;
  const a=budget.claim('a',()=>stops++,0), b=budget.claim('b',()=>stops++,0);
  assert.ok(a&&b); assert.equal(budget.claim('c',()=>{},0),null);
  a();a(); assert.equal(budget.stats().active,1);
  assert.equal(budget.claim('a',()=>{},9999),null);
  assert.ok(budget.claim('a',()=>stops++,10001));
  budget.stopAll(); assert.equal(stops,2); assert.equal(budget.stats().active,0);
  b(); assert.equal(budget.stats().active,0);
  for(let i=0;i<10000;i++) budget.claim(`m${i}`,()=>{},20000)?.();
  assert.equal(budget.stats().history,512);
});
