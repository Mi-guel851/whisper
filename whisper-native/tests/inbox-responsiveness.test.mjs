import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the inbox coalesces focus, readiness and live-event refreshes', () => {
  const screen = read('../app/(tabs)/dms.tsx');
  assert.match(screen, /loadInFlightRef/);
  assert.match(screen, /loadQueuedRef/);
  assert.match(screen, /if \(loadInFlightRef\.current\) \{ loadQueuedRef\.current = true; return; \}/);
  assert.match(screen, /readyReload/);
  assert.match(screen, /Date\.now\(\) - loadStartedAtRef\.current < 750/);
  assert.match(screen, /else if \(loadQueuedRef\.current\) \{[\s\S]{0,120}void load\(\);/);
});

test('inbox search reads cached message text without blocking typing', () => {
  const screen = read('../app/(tabs)/dms.tsx');
  assert.match(screen, /useDeferredValue\(search\)/);
  assert.match(screen, /searchConversationIds\(userId, deferredSearch\.trim\(\)\)/);
  assert.match(screen, /localSearchMatches\.has\(row\.id\)/);
  const repo = read('../lib/localFirst/repository.ts');
  assert.match(repo, /export async function searchConversationIds/);
  assert.match(repo, /json_extract\(m\.body,'\$\.content'\) COLLATE NOCASE LIKE \? ESCAPE/);
});
test('opening a chat clears the local badge before the next refresh', () => {
  const screen = read('../app/(tabs)/dms.tsx');
  const thread = read('../app/conversation.tsx');
  assert.match(screen, /clearConversationUnread\(userId, conversation\.id\)/);
  assert.match(screen, /event\.eventType === "DELETE"[\s\S]{0,120}tombstoneMessage/);
  assert.match(thread, /clearConversationUnread\(userId, conversationId\)/);
  const repo = read('../lib/localFirst/repository.ts');
  assert.match(repo, /UPDATE conversations SET unread=0 WHERE id=\?/);
  assert.match(repo, /notifyLocal\(owner\)/);
});

test('offline inbox order uses exact activity and complete indexes revoke omissions', () => {
  const repo = read('../lib/localFirst/repository.ts');
  assert.match(repo, /row\.latest_message_at \?\? row\.last_message_at \?\? ""/);
  const dms = read('../lib/dms.ts');
  assert.match(dms, /authoritative: rows\.length < 300/);
  assert.match(dms, /saveConversations\(userId,rows,authoritative\)/);
});
