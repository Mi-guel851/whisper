const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const load = require('../whisper-native/tests/helpers/load-tsx.cjs');
const { inboxPreviewText: text, latestInboxReaction, inboxActivityAt, attachInboxReactions, fetchInboxReactions, createInboxReactionRefresh } = load(path.resolve(__dirname, '../shared/inboxPreview.ts'), {});
const first = '2026-11-17T10:00:00Z', later = '2026-11-17T10:01:00Z';
const msg = { sender_id: 'peer', content: 'hello', created_at: first };
const reaction = { conversation_id: 'chat', message_id: 'message', user_id: 'me', emoji: '❤️', created_at: later, message: { sender_id: 'peer', content: 'hello' } };
test('all supported inbox message kinds have nonempty shared labels, including spent protected media', () => {
  for (const [fields, label] of [
    [{ content: 'hello' }, 'hello'], [{ media_kind: 'sticker' }, 'Sticker'], [{ media_kind: 'gif' }, 'GIF'],
    [{ image_path: 'private' }, 'Photo'], [{ image_viewed_at: later }, 'Photo viewed'],
    [{ audio_path: 'private' }, 'Voice note'], [{ audio_viewed_at: later }, 'Voice note'],
    [{ content: '  ' }, 'Message'],
  ]) {
    const message = { sender_id: 'peer', ...fields };
    assert.ok(text(message, 'me', 'Ghost').includes(label));
    assert.ok(text({ ...message, sender_id: 'me' }, 'me', 'Ghost').startsWith('You: '));
  }
  assert.equal(text(undefined, 'me', 'Ghost'), 'No messages yet');
  assert.equal(text({ sender_id: 'me', image_path: 'private', content: 'Photo caption' }, 'me', 'Ghost'), 'You: 📷 Photo caption');
  assert.equal(text({ sender_id: 'peer', media_kind: 'sticker', content: 'not a caption' }, 'me', 'Ghost'), '💟 Sticker');
});
test('reaction actor, ownership and target summary are correct for both participants', () => {
  const preview = { ...msg, inbox_reaction: reaction };
  assert.equal(text(preview, 'me', 'Ghost'), "You reacted ❤️ to Ghost's message: “hello”");
  assert.equal(text(preview, 'peer', 'Ghost'), 'Ghost reacted ❤️ to your message: “hello”');
  assert.equal(text({ ...preview, inbox_reaction: { ...reaction, user_id: 'peer' } }, 'me', 'Ghost'), 'Ghost reacted ❤️ to their message: “hello”');
  assert.equal(inboxActivityAt(preview), later);
});
test('protected captions and media URLs never leak into ordinary or reaction previews', () => {
  for (const media of [{ image_path: 'secret-url' }, { audio_path: 'secret-url' }, { image_viewed_at: later }, { audio_viewed_at: later }]) {
    const message = { ...msg, ...media, is_view_once: true, content: 'SECRET CAPTION' };
    const ordinary = text(message, 'me', 'Ghost');
    const reacted = text({ ...msg, inbox_reaction: { ...reaction, message } }, 'me', 'Ghost');
    for (const result of [ordinary, reacted]) { assert.ok(!result.includes('SECRET')); assert.ok(!result.includes('secret-url')); assert.ok(/Photo|Voice note/.test(result)); }
  }
});
test('newer messages supersede reactions and removal restores real identity and receipts', () => {
  const original = { ...msg, id: 'real', read_at: later };
  const attached = attachInboxReactions({ chat: original }, { chat: reaction });
  assert.equal(attached.chat.id, 'real'); assert.equal(attached.chat.read_at, later);
  assert.equal(latestInboxReaction({ ...attached.chat, created_at: '2026-11-17T10:02:00Z' }), null);
  assert.deepEqual(attachInboxReactions(attached, {}), { chat: original });
  assert.equal(original.inbox_reaction, undefined);
});
test('attach preserves object identity for unchanged conversations (row memoisation)', () => {
  const other = { ...msg, id: 'other' };
  const previews = { chat: { ...msg, id: 'real' }, other };
  const attached = attachInboxReactions(previews, { chat: reaction });
  assert.notEqual(attached, previews);
  assert.equal(attached.other, other, 'untouched conversation keeps its preview object');
  assert.equal(attachInboxReactions(attached, { chat: { ...reaction } }), attached,
    're-attaching the same reaction is a whole-record no-op');
});
test('one batch read is bounded and ignores foreign/malformed rows; missing RPC keeps ordinary previews', async () => {
  const calls = [], client = { rpc: async (name, args) => { calls.push([name, args]); return { data: [reaction, { ...reaction, conversation_id: 'foreign' }, { ...reaction, emoji: '' }], error: null }; } };
  assert.deepEqual(await fetchInboxReactions(client, ['chat']), { chat: reaction });
  assert.equal(calls.length, 1);
  await fetchInboxReactions(client, Array.from({ length: 1000 }, (_, n) => String(n)));
  assert.equal(calls[1][1].p_conversation_ids.length, 300);
  assert.deepEqual(await fetchInboxReactions({ rpc: async () => { throw Error('offline'); } }, ['chat']), {});
  assert.deepEqual(await fetchInboxReactions({ rpc: async () => ({ data: null, error: {} }) }, ['chat']), {});
});
test('reaction bursts serialize reads, discard stale replies and dispose pending work', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let resolve, reads = 0; const applied = [];
  const refresh = createInboxReactionRefresh(() => { reads++; return new Promise(done => { resolve = done; }); }, rows => applied.push(rows));
  const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  for (let i = 0; i < 100; i++) refresh.refresh();
  t.mock.timers.tick(80); await flush(); assert.equal(reads, 1);
  refresh.refresh(); resolve({ old: reaction }); await flush(); assert.equal(applied.length, 0);
  t.mock.timers.tick(80); await flush(); assert.equal(reads, 2);
  resolve({ chat: reaction }); await flush(); assert.deepEqual(applied, [{ chat: reaction }]);
  refresh.refresh(); refresh.dispose(); t.mock.timers.tick(1000); await flush(); assert.equal(reads, 2);
  const late = createInboxReactionRefresh(() => new Promise(done => { resolve = done; }), rows => applied.push(rows));
  late.refresh(); t.mock.timers.tick(80); await flush(); late.dispose(); resolve({ late: reaction }); await flush(); assert.equal(applied.length, 1);
});
test('a stalled optional reaction query cannot strand ordinary inbox previews', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let signal;
  const request = { then() {}, abortSignal(value) { signal = value; return new Promise(() => {}); } };
  const pending = fetchInboxReactions({ rpc: () => request }, ['chat']);
  t.mock.timers.tick(1500);
  assert.deepEqual(await pending, {}); assert.equal(signal.aborted, true);
});
