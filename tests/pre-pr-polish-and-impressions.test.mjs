import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const root = process.cwd();
const read = (rel) => readFile(path.join(root, rel), "utf8");
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("1. PostgreSQL migration repairs multi-counted & author self-impressions and enforces lifetime unique non-author views", async () => {
  const [m3, m8, mUnique] = await Promise.all([
    read("supabase/migrations/202611010003_reliable_feed_impressions.sql"),
    read("supabase/migrations/202611010008_deduplicate_feed_exposures.sql"),
    read("supabase/migrations/202611040003_unique_feed_impressions.sql"),
  ]);

  // Verify the drop guard matches repository SQL lint rules.
  const lines = mUnique.split("\n");
  const fnIdx = lines.findIndex((line) => /^create or replace function public\.record_feed_view_events_internal/i.test(line));
  assert.ok(fnIdx >= 5, "record_feed_view_events_internal exists");
  const guard = lines.slice(fnIdx - 7, fnIdx).join("\n");
  assert.match(guard, /pg_depend d where d\.refobjid = p\.oid and d\.deptype = 'n'/);
  assert.match(guard, /p\.proname = 'record_feed_view_events_internal'/);

  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create function auth.role() returns text language sql stable as $$ select current_setting('test.role', true) $$;
    create table public.profiles (id uuid primary key);
    create table public.public_feed_posts (
      id uuid primary key,
      author_id uuid,
      parent_post_id uuid,
      hidden boolean default false,
      expires_at timestamptz default now() + interval '1 day',
      view_count integer default 0
    );
    create table public.blocked_users (user_id uuid, blocked_user_id uuid);
    create table public.public_feed_reports (post_id uuid, reporter_id uuid);
    create table public.public_feed_likes (post_id uuid, created_at timestamptz default now());
    create table public.messages (recipient_id uuid, created_at timestamptz default now());
    create table public.profile_views (profile_id uuid, created_at timestamptz default now());
    insert into public.profiles values ('${id(1)}'), ('${id(2)}');
    insert into public.public_feed_posts (id, author_id, view_count) values ('${id(10)}', '${id(1)}', 0);
    select set_config('test.role', 'service_role', false);
  `);

  await db.exec(m3);
  await db.exec(m8);

  // Simulate historical multi-counting BEFORE 202611040003:
  //   - Author (id(1)) viewed their own post twice (>30s apart) -> +2 inflated
  //   - Viewer (id(2)) re-entered the feed 3 times (>30s apart) -> +3 (2 extra)
  const record = async (eventNo, viewer, guest = null) =>
    (
      await db.query(
        `select public.record_feed_view_events($1::jsonb, $2::uuid, $3::uuid) as body`,
        [JSON.stringify([{ eventId: id(eventNo), postId: id(10) }]), viewer, guest],
      )
    ).rows[0].body;

  await record(201, id(1), null);
  await db.query(`update public.public_feed_impression_events set created_at = clock_timestamp() - interval '10 minutes' where event_id = $1`, [id(201)]);
  await record(202, id(1), null);

  await record(203, id(2), null);
  await db.query(`update public.public_feed_impression_events set created_at = clock_timestamp() - interval '10 minutes' where event_id = $1`, [id(203)]);
  await record(204, id(2), null);
  await db.query(`update public.public_feed_impression_events set created_at = clock_timestamp() - interval '5 minutes' where event_id = $1`, [id(204)]);
  await record(205, id(2), null);

  const inflated = (await db.query(`select view_count from public.public_feed_posts where id = $1`, [id(10)])).rows[0].view_count;
  assert.equal(inflated, 5, "legacy 30s rule inflated view_count to 5");

  // Apply 202611040003 (and verify it also survives a rerun).
  await db.exec(mUnique);
  await db.exec(mUnique);

  const repaired = (await db.query(`select view_count from public.public_feed_posts where id = $1`, [id(10)])).rows[0].view_count;
  assert.equal(repaired, 1, "migration demotes author self-views and duplicate re-entries back to 1 unique viewer");

  // Future re-entries by viewer(2) or author(1) on Web or Native never increment view_count.
  assert.equal((await record(206, id(2), null)).recorded, 0);
  assert.equal((await record(207, id(1), null)).recorded, 0);
  assert.equal((await db.query(`select view_count from public.public_feed_posts where id = $1`, [id(10)])).rows[0].view_count, 1);

  await db.close();
});

test("2. Web and Native client impression trackers exclude own posts and wait for auth hydration", async () => {
  const [webHook, webCard, webPreview, nativeHook] = await Promise.all([
    read("lib/useFeedImpressions.ts"),
    read("components/feed/FeedPostCard.tsx"),
    read("components/dashboard/PublicFeedPreview.tsx"),
    read("whisper-native/lib/useFeedImpressions.ts"),
  ]);

  assert.match(webCard, /data-impression-author-id=\{node\.author_id \?\? undefined\}/);
  assert.match(webHook, /scope !== "guest" && authorId && authorId === scope/);
  assert.match(webHook, /supabase\.auth\s*\.getSession\(\)/);
  assert.match(webPreview, /data-author-id=\{post\.author_id \?\? undefined\}/);
  assert.doesNotMatch(webPreview, /intersectionRatio <= 0\.2\) state\.viewed = false/);
  assert.match(nativeHook, /loading: sessionLoading/);
  assert.match(nativeHook, /if \(sessionLoading\) return;/);
  assert.match(nativeHook, /if \(currentUserId && authorId && authorId === currentUserId\) return false;/);
});

test("3. /coins removes verbose Paystack charging explanations and tightly stacks headings & subheadings on Web and Native", async () => {
  const [webCoins, webCoinsCss, nativeCoins, webModal, membershipCss, nativeSheet] = await Promise.all([
    read("app/coins/page.tsx"),
    read("app/premium/coins.css"),
    read("whisper-native/app/coins.tsx"),
    read("components/Modal.tsx"),
    read("app/premium/membership.css"),
    read("whisper-native/components/Sheet.tsx"),
  ]);

  for (const [label, src] of [["web", webCoins], ["native", nativeCoins]]) {
    assert.ok(!src.includes("Via Paystack"), `${label} /coins removes "Via Paystack"`);
    assert.ok(!src.includes("Charged securely via Paystack"), `${label} /coins removes bottom Paystack note`);
    assert.ok(!src.includes("your card network converts automatically"), `${label} /coins removes card conversion explanation`);
  }

  assert.match(webCoins, /className="coins-section-head"/);
  assert.match(webCoins, /className="coins-amount-input-group"/);
  assert.match(webCoinsCss, /\.coins-section-head \{ display: flex; flex-direction: column; gap: 2px; margin-bottom: 10px; \}/);
  assert.match(webCoinsCss, /\.coins-amount-input-group \{ display: flex; flex-direction: column; gap: 4px; \}/);
  assert.match(nativeCoins, /sectionHead: \{ gap: 2, marginBottom: 10 \}/);
  assert.match(nativeCoins, /amountInputGroup: \{ gap: 4 \}/);

  assert.match(webModal, /leading-tight font-bold/);
  assert.match(webModal, /mt-0\.5 text-\[0\.875rem\] leading-snug/);
  assert.match(membershipCss, /\.membership-section-heading\{display:flex;align-items:flex-start;/);
  assert.match(nativeSheet, /pageHeaderText: \{ flex: 1, minWidth: 0, gap: 2 \}/);
});

test("4. User-facing UI across Web and Native uses 'Whisper Team' instead of 'admin' or 'administrator'", async () => {
  const [sharedVerif, webVerif, nativeVerif, pwGate, pubMod] = await Promise.all([
    read("shared/member-verification.ts"),
    read("components/membership/VerificationCenter.tsx"),
    read("whisper-native/components/membership/VerificationCenter.tsx"),
    read("components/PasswordChangeGate.tsx"),
    read("lib/moderation/publicContent.ts"),
  ]);

  assert.match(sharedVerif, /label: "Whisper Team approval"/);
  assert.match(webVerif, /The Whisper Team will review it\./);
  assert.match(webVerif, /Genuine activity and Whisper Team approval earn the badge\./);
  assert.match(nativeVerif, /Application submitted for Whisper Team review\./);
  assert.match(nativeVerif, /Genuine activity and Whisper Team approval earn the badge\./);
  assert.match(pwGate, /The Whisper Team reset your password\./);
  assert.match(pubMod, /Contact the Whisper Team for review\./);

  for (const [name, src] of [
    ["shared/member-verification.ts", sharedVerif],
    ["components/membership/VerificationCenter.tsx", webVerif],
    ["whisper-native/components/membership/VerificationCenter.tsx", nativeVerif],
    ["components/PasswordChangeGate.tsx", pwGate],
  ]) {
    const stripped = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
    assert.doesNotMatch(stripped, /\badministrators?\b|\badmin\b/i, `${name} contains no user-facing admin/administrator copy`);
  }
});
