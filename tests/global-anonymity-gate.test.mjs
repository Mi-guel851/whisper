import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

/* -- The contract ------------------------------------------------------- *
 *
 * 1. Everyone stays anonymous in a normal chat, on web and native. The
 *    inbox never renders a peer's real display name, and the server does
 *    not release one to a client role at all.
 *
 * 2. A peer's anonymous handle can never be traced back to a username.
 *    The public link (/u/<username>) is the one place a real name may
 *    appear, and only for an OUTSIDE visitor whose owner opted in. A
 *    signed-in visitor — inside the web app or the native app — always
 *    sees the anonymous handle.
 *
 * These are source-level assertions. The behavioural half of the contract
 * is enforced by the database and is checked in
 * tests/sql/anonymous-identity.check.mjs against a real Postgres engine.
 * ------------------------------------------------------------------------ */

/* -- The migration: the gatewalls live in the database ------------------- */

const gate = await read('supabase/migrations/202610310005_global_anonymity_and_public_link_gate.sql');

// The gate opens only for a guest AND an explicit owner opt-in. Both
// conditions are checked by the server, so a hostile or stale client cannot
// force it open.
assert.match(
  gate,
  /create or replace function public\.public_link_identity_for\(p_username text\)/,
  'the public link has exactly one route to a real name',
);
assert.match(gate, /when auth\.uid\(\) is null/,
  'a signed-in visitor never receives the public identity');
assert.match(gate, /coalesce\(\(select v\.reveal_public_identity/,
  'the owner must have opted in');

// The reveal writers are retired: a client cannot turn chat reveal back on.
assert.match(gate, /create or replace function public\.set_global_name_reveal\(p_reveal boolean\)/);
assert.match(gate, /Chat name reveal has been removed/);
assert.match(gate, /create or replace function public\.set_chat_name_visibility\(p_conversation_id uuid, p_visibility text\)/);
assert.match(gate, /Chat name visibility settings have been removed/);

// The chat identity reader never returns a name, so no client role — and no
// old build — can obtain one.
assert.match(gate, /null::text,\s*-- chat anonymity is global: a peer never sees a real name/);

// display_name is not client-readable, so the gate cannot be bypassed with a
// hand-crafted PostgREST query.
assert.match(gate, /revoke select on table public\.profiles from public, anon, authenticated/);
assert.match(gate, /grant select \(%s\) on public\.profiles to anon/);
assert.doesNotMatch(gate, /'display_name'[^\n]*\)\s*on public\.profiles to anon/,
  'display_name must never be granted to the anon role');

// The realtime publication must not carry display_name either.
assert.match(gate, /alter publication supabase_realtime add table public\.profiles \(id, username, avatar_url, bio\)/);

// The owner-only preference is scoped to its owner by RLS.
assert.match(gate, /using \(user_id = \(select auth\.uid\(\)\)\)/);

// The preference is published (owner id + boolean only) so a second device
// sees the switch flip. No name, no profile data.
assert.match(
  gate,
  /alter publication supabase_realtime add table public\.public_link_identity_visibility \(user_id, reveal_public_identity\)/,
);

/* -- Web: the inbox and chat never render a real name ------------------- */

const inbox = await read('components/inbox/InboxScreen.tsx');
assert.match(inbox, /function labelFor\(c: ConversationRow\) \{\s*return nameOf\(otherUserId\(c\)\);/,
  'the inbox row label is the anonymous handle and nothing else');
assert.doesNotMatch(inbox, /peer_display_name/,
  'the inbox must not read a peer display name at all');
assert.doesNotMatch(inbox, /useChatIdentities/,
  'the inbox must not call the chat-identity RPC');

const chat = await read('app/chat/[conversationId]/page.tsx');
assert.match(chat, /const shownOtherLabel = otherLabel;/,
  'the chat header shows the anonymous handle');
assert.doesNotMatch(chat, /peer_display_name/);
assert.doesNotMatch(chat, /useChatIdentities/);

/* -- Web: the public link is the one gated surface ---------------------- */

const publicProfile = await read('app/u/[username]/page.tsx');
const publicProfileClient = await read('app/u/[username]/ClientPage.tsx');
const publicRecipient = await read('lib/publicWhisperRecipient.ts');
assert.match(publicRecipient, /\.select\("id, username, avatar_url"\)/,
  'the public link server lookup selects only the required recipient fields');
assert.doesNotMatch(publicRecipient, /display_name|anon_name|bio/,
  'private profile identity is never serialized to the public link');
assert.match(publicProfile, /<ClientPage username=\{recipient\.username\} hasAvatar=\{Boolean\(recipient\.avatar_url\)\} badge=\{badge\} \/>/);
assert.doesNotMatch(publicProfile, /display_name|anon_name|recipient\.id/,
  'the page passes no private identity data to its client');
assert.match(publicProfileClient, /<PublicWhisperForm username=\{username\} hasAvatar=\{hasAvatar\} badge=\{badge\} \/>/);
assert.doesNotMatch(publicProfileClient, /display_name|anon_name|bio/,
  'the public page is an anonymous composer, not a profile identity surface');

/* -- Public links disclose only the registered recipient identity -------- */

const settings = await read('app/settings/page.tsx');
assert.match(settings, /PublicLinkIdentitySettingRow/);
assert.doesNotMatch(settings, /NameRevealSettingRow/,
  'the chat name-reveal switch is retired');

const settingRow = await read('components/PublicLinkIdentitySettingRow.tsx');
assert.match(settingRow, /Your shared message link shows your registered username and picture/);
assert.doesNotMatch(settingRow, /getPublicLinkIdentityReveal|setPublicLinkIdentityReveal|checkbox|switch/,
  'public-link settings describe the anonymous composer without a dead identity toggle');

const chatProfile = await read('components/chat/ChatProfilePage.tsx');
assert.match(chatProfile, /const name = displayPeerId \? nameOf\(displayPeerId\) : "Chat participant";/,
  'the chat profile shows the anonymous handle');
assert.doesNotMatch(chatProfile, /peer_display_name/);
assert.doesNotMatch(chatProfile, /Reveal My Name/,
  'the reveal control is removed from the chat profile');

const webChatNames = await read('lib/chatNames.ts');
assert.doesNotMatch(webChatNames, /export async function setGlobalNameReveal/,
  'the retired writer is not exported any more');
assert.doesNotMatch(webChatNames, /export async function setChatNameVisibility/);
assert.match(webChatNames, /export async function setPublicLinkIdentityReveal/);

/* -- Native: the same contract ------------------------------------------ */

const nativeDms = await read('whisper-native/screens/InboxScreen.tsx');
assert.doesNotMatch(nativeDms, /peer_display_name/,
  'the native inbox must not read a peer display name');
assert.doesNotMatch(nativeDms, /useChatIdentities/);
assert.match(nativeDms, /const name = anonymousName;/,
  'the native inbox row shows the anonymous handle');

const nativeConversation = await read('whisper-native/app/conversation.tsx');
assert.match(nativeConversation, /const name = anonymousName;/,
  'the native chat header shows the anonymous handle');
assert.doesNotMatch(nativeConversation, /peer_display_name/);
assert.doesNotMatch(nativeConversation, /cachedPeerName/,
  'the revealed-name cache entry has no reader');
assert.doesNotMatch(nativeConversation, /cacheKey\("peer-name"/,
  'the revealed-name cache entry is not written');

const nativeChatProfile = await read('whisper-native/components/chat/ChatProfilePage.tsx');
assert.match(nativeChatProfile, /const name = anonymousName;/);
assert.doesNotMatch(nativeChatProfile, /peer_display_name/);
assert.doesNotMatch(nativeChatProfile, /Reveal My Name/);

const nativeChatNames = await read('whisper-native/lib/chatNames.ts');
assert.doesNotMatch(nativeChatNames, /export async function setGlobalNameReveal/);
assert.doesNotMatch(nativeChatNames, /export async function setChatNameVisibility/);
assert.match(nativeChatNames, /export async function setPublicLinkIdentityReveal/);

const nativeSettings = await read('whisper-native/app/settings.tsx');
assert.match(nativeSettings, /Your shared message link shows your registered username and picture/);
assert.doesNotMatch(nativeSettings, /getPublicLinkIdentityReveal|setPublicLinkIdentityReveal/,
  'native settings do not expose a retired public-name toggle');

/* -- Native: the public link is gated the same way ---------------------- */

const nativeProfile = await read('whisper-native/screens/profile/ProfileScreen.tsx');
assert.match(nativeProfile, /const name = mode === "own" \? \(profile\?\.display_name\?\.trim\(\) \|\| profile\?\.username \|\| fallbackName\) : fallbackName;/,
  'only the account owner sees a real display name on the native profile');
assert.doesNotMatch(nativeProfile, /fetchPublicLinkIdentity|publicIdentity\?\.display_name/,
  'viewing another profile never opens the public identity gate');

/* -- The offline cache cannot resurrect a revealed name ------------------ */

const nativeCache = await read('whisper-native/lib/offlineCache.ts');
assert.match(nativeCache, /const VERSION = 3;/,
  'the cache schema moves past the entry that cached a revealed name');

/* -- The copy tells the truth ------------------------------------------- */

/* The FAQ text moved into lib/helpFaqs.ts on 2026-12-29 so the page and its
   FAQPage structured data read the same array. The copy contract is unchanged. */
const help = await read('lib/helpFaqs.ts');
assert.match(help, /Your display name is never shown in normal chats\./);
assert.doesNotMatch(help, /Reveal My Name in Settings controls the global chat default/);

const nativeHelp = await read('whisper-native/app/help.tsx');
assert.match(nativeHelp, /Your display name is never shown in normal chats\./);

console.log('Global chat anonymity and public-link gate guards passed.');
