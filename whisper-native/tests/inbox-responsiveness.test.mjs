import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the inbox coalesces focus, readiness and live-event refreshes', () => {
  const screen = read('../screens/InboxScreen.tsx');
  assert.match(screen, /loadInFlightRef/);
  assert.match(screen, /loadQueuedRef/);
  assert.match(screen, /if \(loadInFlightRef\.current\) \{ loadQueuedRef\.current = true; return; \}/);
  assert.match(screen, /readyReload/);
  assert.match(screen, /Date\.now\(\) - loadStartedAtRef\.current < 750/);
  assert.match(screen, /else if \(loadQueuedRef\.current\) \{[\s\S]{0,120}void load\(\);/);
});

test('inbox search reads cached message text without blocking typing', () => {
  const screen = read('../screens/InboxScreen.tsx');
  assert.match(screen, /useDeferredValue\(search\)/);
  assert.match(screen, /searchConversationIds\(userId, deferredSearch\.trim\(\)\)/);
  assert.match(screen, /localSearchMatches\.has\(row\.id\)/);
  const repo = read('../lib/localFirst/repository.ts');
  assert.match(repo, /export async function searchConversationIds/);
  assert.match(repo, /json_extract\(m\.body,'\$\.content'\) COLLATE NOCASE LIKE \? ESCAPE/);
});
test('opening a chat clears the local badge before the next refresh', () => {
  const screen = read('../screens/InboxScreen.tsx');
  const thread = read('../app/conversation.tsx');
  assert.match(screen, /clearConversationUnread\(userId, conversation\.id\)/);
  assert.match(screen, /event\.eventType === "DELETE"[\s\S]{0,120}tombstoneMessage/);
  assert.match(thread, /clearConversationUnread\(userId, conversationId\)/);
  const repo = read('../lib/localFirst/repository.ts');
  assert.match(repo, /UPDATE conversations SET unread=0 WHERE id=\?/);
  assert.match(repo, /notifyLocal\(owner, \{ kind: "inbox", conversationIds: \[id\] \}\)/, 'badge clear notifies scoped to the one conversation');
});

test('offline inbox order uses exact activity and complete indexes revoke omissions', () => {
  const repo = read('../lib/localFirst/repository.ts');
  assert.match(repo, /row\.latest_message_at \?\? row\.last_message_at \?\? ""/);
  const dms = read('../lib/dms.ts');
  /* Authoritative (revoke-capable) only when the enumeration is provably
     complete: the RPC page came back short of its 300 cap, or table paging
     ended on a short page. A full page is always paged further before any
     revocation claim. */
  assert.match(dms, /if \(rows\.length < 300\) return \{ rows, authoritative: true \};/);
  assert.match(dms, /if \(\(data \|\| \[\]\)\.length < PAGE\) return \{ rows, authoritative: true \};/);
  assert.match(dms, /saveConversations\(userId,rows,authoritative\)/);
});
