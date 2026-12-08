import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const migration = read("supabase/migrations/202612070001_public_feed_display_names_and_unique_handles.sql");
const webFeed = read("lib/feedApi.ts");
const nativeFeed = read("whisper-native/lib/feed.ts");
const webCard = read("components/feed/FeedPostCard.tsx");
const nativeCard = read("whisper-native/components/feed/FeedCard.tsx");

test("public feed names are projected only for non-anonymous posts by a scoped RPC", () => {
  assert.match(migration, /function public\.public_feed_display_names\(p_post_ids uuid\[\]\)/);
  assert.match(migration, /coalesce\(post\.is_anonymous, true\) = false/);
  assert.match(migration, /post\.id = any\(coalesce\(p_post_ids, array\[\]::uuid\[\]\)\)/);
  assert.match(migration, /security definer[\s\S]*?set search_path = ''/);
  assert.match(migration, /grant execute on function public\.public_feed_display_names\(uuid\[\]\) to anon, authenticated/);
  assert.match(webFeed, /rpc\("public_feed_display_names"/);
  assert.match(nativeFeed, /rpc\("public_feed_display_names"/);
  assert.match(webFeed, /author_display_name: isAnonymous \? null : displayNames\.get\(row\.id\) \?\? null/);
  assert.match(nativeFeed, /author_display_name: isAnonymous \? null : displayNames\.get\(row\.id\) \?\? null/);
});

test("both feed clients show the full opted-in display name and keep the @handle secondary", () => {
  assert.match(webCard, /const publicDisplayName = node\.is_anonymous === false \? node\.author_display_name\?\.trim\(\) : ""/);
  assert.match(webCard, /visibleAuthorName = publicDisplayName \|\| authorName/);
  assert.match(webCard, /feed-author-handle/);
  assert.match(read("app/globals.css"), /\.feed-author-handle \{[\s\S]*?margin-top: -0\.2rem;[\s\S]*?font-size: 0\.64rem;[\s\S]*?line-height: 1;/);
  assert.match(nativeCard, /const publicDisplayName = post\.is_anonymous === false \? post\.author_display_name\?\.trim\(\) : ""/);
  assert.match(nativeCard, /publicDisplayName \|\| post\.author_username/);
  assert.match(nativeCard, /styles\.authorHandle/);
  assert.match(nativeCard, /authorHandle: \{ color: COLORS\.muted, fontSize: 10, fontWeight: "500", lineHeight: 11, marginTop: -2 \}/);
});

test("usernames reject emoji, are lowercase ASCII URL handles, and are unique case-insensitively", () => {
  assert.match(migration, /create unique index if not exists profiles_username_lower_unique[\s\S]*?lower\(btrim\(username\)\)/);
  assert.match(migration, /new\.username !~ '\^\[a-z0-9_\.\]\{3,24\}\$'/);
  assert.match(migration, /before insert or update of username on public\.profiles/);
  assert.match(read("components/EditProfileModal.tsx"), /Use letters, numbers, underscores and dots only/);
  assert.match(read("components/EditProfileModal.tsx"), /replace\(\/\[\^a-zA-Z0-9_\.\]\/g, ""\)/);
  assert.match(read("whisper-native/lib/profile.ts"), /replace\(\/\[\^a-zA-Z0-9_\.\]\/g, ""\)/);
  assert.match(read("app/setup/page.tsx"), /\^\[a-z0-9_\.\]\{3,24\}\$/);
  assert.ok(read("whisper-native/app/setup.tsx").includes('replace(/[^a-z0-9_.]/g, "")'));
  assert.ok(read("whisper-native/app/(auth)/signup-email.tsx").includes('replace(/[^a-z0-9_.]/g, "")'));
});

test("display-name editing does not strip emoji on web or native", () => {
  assert.match(read("components/EditProfileModal.tsx"), /onChange=\{\(event\) => update\("displayName", event\.target\.value\)\}/);
  assert.match(read("whisper-native/screens/profile/ProfileScreen.tsx"), /onChangeText=\{setDisplayName\}/);
  assert.match(read("lib/chatNames.ts"), /set_my_display_name", \{ p_name: name \}/);
});
