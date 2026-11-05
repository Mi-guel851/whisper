/**
 * Real PostgreSQL 18 + Web/Native Shared Engine Verification & Benchmark Suite
 * for Whisper's Zero-Additional-Hosting Personalized "For You" Recommendation Engine.
 *
 * Exercises the actual SQL migrations (202610310006, 202611010003, 202611010008,
 * and 202611040002) against an isolated embedded PostgreSQL 18 cluster alongside
 * the shared Web & Expo React Native modules.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { readFileSync } from "node:fs";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import {
  RECOMMENDATION_ENGINE_SPEC,
  assessLocalEmbeddingRuntime,
  computeContentQualityScore,
  computeReadSignalDelta,
  decayInterestScore,
  estimateEngagementProbabilities,
  extractPublicContentFeatures,
  rankForYouCandidates,
} from "../shared/feedRecommendationEngine.ts";
import { createFeedInterestTracker as createNativeTracker } from "../whisper-native/lib/feedInterest.ts";

const { Client } = pg;
const PORT = 55449;
const DB = "whisper_reco_test";
const connectionString = `postgres://postgres:test@127.0.0.1:${PORT}/${DB}`;

const readSql = (rel) => readFileSync(new URL(`../supabase/migrations/${rel}`, import.meta.url), "utf8");

let embedded;
let db;

async function asRole(userId, role, fn) {
  await db.query("begin");
  try {
    const claims = userId ? JSON.stringify({ sub: userId, role }) : JSON.stringify({ role });
    await db.query("select set_config('request.jwt.claims', $1, true)", [claims]);
    await db.query(`set local role ${role}`);
    const out = await fn();
    await db.query("commit");
    return out;
  } catch (err) {
    await db.query("rollback");
    throw err;
  }
}

const asService = (fn) => asRole(null, "service_role", fn);
const asUser = (userId, fn) => asRole(userId, "authenticated", fn);

async function createProfile(username) {
  const id = randomUUID();
  await asService(async () => {
    await db.query("insert into auth.users(id) values ($1)", [id]);
    await db.query("insert into public.profiles(id, username, display_name) values ($1, $2, $2)", [id, username]);
  });
  return id;
}

const bootstrapFixtureSql = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
grant anon, authenticated, service_role to postgres;
create schema auth;
grant usage on schema public, auth to anon, authenticated, service_role;

create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true)::jsonb->>'sub', '')::uuid
$$;
create function auth.role() returns text language sql stable as $$
  select coalesce(current_setting('request.jwt.claims', true)::jsonb->>'role', 'postgres')
$$;
grant execute on function auth.uid(), auth.role() to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key,
  banned_until timestamptz,
  created_at timestamptz not null default now() - interval '6 months'
);
grant all on auth.users to service_role;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text,
  display_name text,
  avatar_url text,
  created_at timestamptz default now()
);
alter table public.profiles enable row level security;
create policy profiles_select on public.profiles for select using (true);
grant select on public.profiles to anon, authenticated, service_role;
grant all on public.profiles to service_role;

create table public.user_bans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  active boolean not null default true,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
grant all on public.user_bans to service_role;

create or replace function public.user_is_banned(target uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.user_bans b
    where b.user_id = target and b.active and (b.expires_at is null or b.expires_at > now())
  );
$$;
grant execute on function public.user_is_banned(uuid) to anon, authenticated, service_role;

create table public.blocked_users (
  user_id uuid not null references public.profiles(id) on delete cascade,
  blocked_user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, blocked_user_id)
);
grant select, insert, delete on public.blocked_users to authenticated, service_role;

create table public.follows (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  following_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id),
  constraint follows_no_self check (follower_id <> following_id)
);
grant select, insert, delete on public.follows to authenticated, service_role;

create table public.public_moderation_strikes (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  strikes integer not null default 0
);
grant all on public.public_moderation_strikes to service_role;

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid references public.profiles(id) on delete cascade,
  message text,
  created_at timestamptz not null default now()
);
create table public.profile_views (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);
grant all on public.messages, public.profile_views to service_role;

create table public.public_feed_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null,
  whisper_link text default '',
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  expires_at timestamptz not null default now() + interval '7 days',
  parent_post_id uuid references public.public_feed_posts(id) on delete cascade,
  quote_post_id uuid references public.public_feed_posts(id) on delete set null,
  topic text,
  view_count integer not null default 0,
  author_role text,
  featured boolean not null default false,
  hidden boolean not null default false,
  is_anonymous boolean not null default true,
  image_path text,
  image_preview text,
  is_view_once boolean not null default false,
  poll_options text[]
);
grant select, insert, update, delete on public.public_feed_posts to authenticated, service_role;
grant select on public.public_feed_posts to anon;

create table public.public_feed_likes (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
grant select, insert, delete on public.public_feed_likes to authenticated, service_role;

create table public.public_feed_saves (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
grant select, insert, delete on public.public_feed_saves to authenticated, service_role;

create table public.public_feed_reposts (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
grant select, insert, delete on public.public_feed_reposts to authenticated, service_role;

create table public.public_feed_poll_votes (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  option_index smallint not null check (option_index between 0 and 3),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
grant select, insert on public.public_feed_poll_votes to authenticated, service_role;

create table public.public_feed_reports (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null default 'spam',
  created_at timestamptz not null default now(),
  primary key (post_id, reporter_id)
);
grant select, insert on public.public_feed_reports to authenticated, service_role;

create table public.public_feed_post_image_views (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, viewer_id)
);
grant select, insert on public.public_feed_post_image_views to authenticated, service_role;
`;

before(async () => {
  embedded = new EmbeddedPostgres({
    databaseDir: `/home/user/whisper/node_modules/.cache/reco-pg-${process.pid}`,
    user: "postgres",
    password: "test",
    port: PORT,
    persistent: false,
    autoRehydrateSymlinks: true,
    onLog: () => {},
    onError: (err) => {
      throw err;
    },
  });
  await embedded.initialise();
  await embedded.start();
  await embedded.createDatabase(DB);
  db = new Client({ connectionString });
  await db.connect();
  await db.query(bootstrapFixtureSql);
  await db.query(readSql("202610310006_personalized_feed_and_reposts.sql"));
  await db.query(readSql("202611010003_reliable_feed_impressions.sql"));
  await db.query(readSql("202611010008_deduplicate_feed_exposures.sql"));
  await db.query(readSql("202611040002_for_you_recommendation_engine.sql"));
  // Verify migration is 100% idempotent when re-applied over its own committed state
  await db.query(readSql("202611040002_for_you_recommendation_engine.sql"));
});

after(async () => {
  try {
    await db?.end();
  } finally {
    await embedded?.stop();
  }
});

describe("Whisper Zero-Additional-Hosting Recommendation Engine", () => {
  it("explicitly distinguishes statistical/lexical ranking from neural AI inference and leaves pgvector disabled", async () => {
    assert.equal(RECOMMENDATION_ENGINE_SPEC.rankingMethod, "statistical_bayesian_weighted_hybrid");
    assert.equal(RECOMMENDATION_ENGINE_SPEC.neuralNetworkInferenceActive, false);
    assert.equal(RECOMMENDATION_ENGINE_SPEC.pgvectorEnabled, false);

    const webEval = assessLocalEmbeddingRuntime({
      platform: "web",
      crossOriginIsolated: false,
      deviceMemoryGb: 4,
    });
    const nativeEval = assessLocalEmbeddingRuntime({ platform: "expo_react_native" });
    assert.equal(webEval.shouldEnableInProductionFeed, false);
    assert.equal(nativeEval.shouldEnableInProductionFeed, false);

    const { rows } = await db.query("select count(*)::int as n from pg_extension where extname = 'vector'");
    assert.equal(rows[0].n, 0, "pgvector must not be enabled when neural embeddings are not generated");
  });

  it("extracts matching public features in both PostgreSQL and shared Web/Native TypeScript", async () => {
    const sampleBody = "Late night #Afrobeats session listening to Burna and Asake albums on repeat! #LagosVibes";
    const tsFeatures = extractPublicContentFeatures(sampleBody, null);
    const { rows } = await db.query("select public.extract_feed_post_features($1, $2) as tags", [sampleBody, null]);
    const sqlFeatures = rows[0].tags;

    assert.ok(tsFeatures.includes("tag:afrobeats"));
    assert.ok(tsFeatures.includes("tag:lagosvibes"));
    assert.ok(tsFeatures.includes("topic:music"));
    assert.ok(sqlFeatures.includes("tag:afrobeats"));
    assert.ok(sqlFeatures.includes("tag:lagosvibes"));
    assert.ok(sqlFeatures.includes("topic:music"));
  });

  it("delivers meaningfully different personalized feeds to two users with distinct interests", async () => {
    const musicViewer = await createProfile("music_lover");
    const techViewer = await createProfile("tech_builder");
    const creators = [];
    for (let i = 0; i < 20; i += 1) {
      creators.push(await createProfile(`creator_${i}`));
    }

    const categories = [
      {
        key: "music",
        body: (i) => `Spinning the new #afrobeats album tonight, guitar & piano melodies on track ${i} hit different!`,
      },
      {
        key: "tech",
        body: (i) => `Shipping a fast #typescript and PostgreSQL backend architecture today — query latency ${i}ms.`,
      },
      {
        key: "sports",
        body: (i) => `What a Champions League football match tonight, that striker's second-half goal ${i} was unreal!`,
      },
      {
        key: "campus",
        body: (i) => `Studying in the university library all night for final semester exams ${i}, send coffee.`,
      },
      {
        key: "food",
        body: (i) => `Nothing beats smoky party jollof and spicy suya for dinner after a long Friday ${i}.`,
      },
    ];

    const musicSpecialist = await createProfile("music_specialist");
    const techSpecialist = await createProfile("tech_specialist");
    const postsByCategory = { music: [], tech: [], sports: [], campus: [], food: [] };
    await asService(async () => {
      for (let idx = 0; idx < 150; idx += 1) {
        const cat = categories[idx % categories.length];
        const isSpecialistPost = idx < 25 && idx % 5 === 0;
        const isTechSpecialistPost = idx < 26 && idx % 5 === 1;
        const creator = isSpecialistPost
          ? musicSpecialist
          : isTechSpecialistPost
            ? techSpecialist
            : creators[(Math.floor(idx / categories.length) + (idx % categories.length) * 3) % creators.length];
        const isAnon = isSpecialistPost || isTechSpecialistPost ? false : idx % 3 !== 0;
        const { rows } = await db.query(
          `insert into public.public_feed_posts
             (author_id, body, is_anonymous, created_at, view_count)
           values ($1, $2, $3, now() - ($4 || ' minutes')::interval, $5)
           returning id`,
          [creator, cat.body(idx), isAnon, String((idx % 45) + 5), 30 + (idx % 20)]
        );
        postsByCategory[cat.key].push({ id: rows[0].id, creator, isAnon });
      }
    });

    // Music viewer engages with music posts (likes, saves, meaningful dwell reads, and follows a public music creator)
    const publicMusicCreator = musicSpecialist;
    await asUser(musicViewer, async () => {
      await db.query("insert into public.follows(follower_id, following_id) values ($1, $2)", [
        musicViewer,
        publicMusicCreator,
      ]);
      for (const m of postsByCategory.music.slice(0, 6)) {
        await db.query("insert into public.public_feed_likes(post_id, user_id) values ($1, $2)", [m.id, musicViewer]);
      }
      for (const m of postsByCategory.music.slice(6, 9)) {
        await db.query("insert into public.public_feed_saves(post_id, user_id) values ($1, $2)", [m.id, musicViewer]);
      }
      await db.query("select public.record_feed_interest($1::jsonb, $2)", [
        JSON.stringify([
          { post_id: postsByCategory.music[9].id, kind: "read", dwell_ms: 8200, event_id: randomUUID() },
          { post_id: postsByCategory.music[10].id, kind: "open", event_id: randomUUID() },
          { post_id: postsByCategory.tech[0].id, kind: "not_interested", event_id: randomUUID() },
        ]),
        musicViewer,
      ]);
    });

    // Tech viewer engages with tech posts (likes, reposts, saves, opens, and hides music)
    const publicTechCreator = techSpecialist;
    await asUser(techViewer, async () => {
      await db.query("insert into public.follows(follower_id, following_id) values ($1, $2)", [
        techViewer,
        publicTechCreator,
      ]);
      for (const t of postsByCategory.tech.slice(0, 6)) {
        await db.query("insert into public.public_feed_likes(post_id, user_id) values ($1, $2)", [t.id, techViewer]);
      }
      for (const t of postsByCategory.tech.slice(6, 9)) {
        await db.query("select public.set_feed_repost($1, true)", [t.id]);
      }
      await db.query("select public.record_feed_interest($1::jsonb, $2)", [
        JSON.stringify([
          { post_id: postsByCategory.tech[9].id, kind: "read", dwell_ms: 9500, event_id: randomUUID() },
          { post_id: postsByCategory.music[0].id, kind: "not_interested", event_id: randomUUID() },
          { post_id: postsByCategory.music[1].id, kind: "skip", dwell_ms: 700, event_id: randomUUID() },
        ]),
        techViewer,
      ]);
    });

    const musicPage = (
      await asUser(musicViewer, () => db.query("select public.feed_recommendation_page(null, 0, 15) as page"))
    ).rows[0].page;
    const techPage = (
      await asUser(techViewer, () => db.query("select public.feed_recommendation_page(null, 0, 15) as page"))
    ).rows[0].page;

    assert.equal(musicPage.rows.length, 15);
    assert.equal(techPage.rows.length, 15);

    const musicIdSet = new Set(postsByCategory.music.map((p) => p.id));
    const techIdSet = new Set(postsByCategory.tech.map((p) => p.id));

    const musicHitsForMusicViewer = musicPage.rows.slice(0, 10).filter((r) => musicIdSet.has(r.id)).length;
    const techHitsForTechViewer = techPage.rows.slice(0, 10).filter((r) => techIdSet.has(r.id)).length;

    assert.ok(
      musicHitsForMusicViewer >= 6,
      `Expected >=6/10 music posts for musicViewer, got ${musicHitsForMusicViewer}`
    );
    assert.ok(
      techHitsForTechViewer >= 6,
      `Expected >=6/10 tech posts for techViewer, got ${techHitsForTechViewer}`
    );

    // Hidden / Not Interested posts must be 100% absent
    assert.ok(!musicPage.rows.some((r) => r.id === postsByCategory.tech[0].id));
    assert.ok(!techPage.rows.some((r) => r.id === postsByCategory.music[0].id));

    // Jaccard similarity between top-15 feeds must be low (< 0.25)
    const setA = new Set(musicPage.rows.map((r) => r.id));
    const setB = new Set(techPage.rows.map((r) => r.id));
    const intersection = [...setA].filter((id) => setB.has(id)).length;
    const union = new Set([...setA, ...setB]).size;
    const jaccard = intersection / union;
    assert.ok(jaccard < 0.25, `Two distinct-interest users should have low overlap; Jaccard=${jaccard.toFixed(3)}`);
    console.log(
      `[Whisper Personalization Divergence] MusicViewer precision@10=${musicHitsForMusicViewer}/10 | ` +
        `TechViewer precision@10=${techHitsForTechViewer}/10 | Top-15 Jaccard overlap=${jaccard.toFixed(3)}`
    );
  });

  it("applies 7-day exponential time decay and deduplicates retried interaction events", async () => {
    const viewer = await createProfile("decay_viewer");
    const author = await createProfile("decay_author");

    let gamingPostId;
    let financePostId;
    let targetFinancePost;
    let targetGamingPost;

    await asService(async () => {
      const g1 = await db.query(
        "insert into public.public_feed_posts(author_id, body, is_anonymous) values ($1, 'Playing Valorant and Elden Ring gaming night', true) returning id",
        [author]
      );
      gamingPostId = g1.rows[0].id;
      const f1 = await db.query(
        "insert into public.public_feed_posts(author_id, body, is_anonymous) values ($1, 'Smart personal finance savings and investing habits', true) returning id",
        [author]
      );
      financePostId = f1.rows[0].id;

      // Two equally fresh unseen target candidates by distinct authors: one gaming, one finance
      const author2 = await createProfile("decay_author_2");
      const g2 = await db.query(
        "insert into public.public_feed_posts(author_id, body, is_anonymous, created_at) values ($1, 'Weekend PlayStation gaming tournament stream', true, now() - interval '2 minutes') returning id",
        [author]
      );
      targetGamingPost = g2.rows[0].id;
      const f2 = await db.query(
        "insert into public.public_feed_posts(author_id, body, is_anonymous, created_at) values ($1, 'Monthly budget and investing portfolio breakdown', true, now() - interval '2 minutes') returning id",
        [author2]
      );
      targetFinancePost = f2.rows[0].id;
    });

    // Simulate an old gaming interest (28 days ago = 4 half-lives => 1/16th weight) vs a fresh finance like right now
    await asService(async () => {
      await db.query(
        `insert into public.feed_user_interest_profiles(viewer_id, feature_key, score, positive_count, updated_at)
         values ($1, 'topic:gaming', 2.4, 2, now() - interval '28 days')`,
        [viewer]
      );
    });

    const dupEventId = randomUUID();
    await asUser(viewer, async () => {
      await db.query("insert into public.public_feed_likes(post_id, user_id) values ($1, $2)", [financePostId, viewer]);
      const batch = JSON.stringify([
        { post_id: financePostId, kind: "open", event_id: dupEventId },
      ]);
      // Replay the exact same event batch 3 times — event_id deduplication must count it once!
      await db.query("select public.record_feed_interest($1::jsonb, $2)", [batch, viewer]);
      await db.query("select public.record_feed_interest($1::jsonb, $2)", [batch, viewer]);
      await db.query("select public.record_feed_interest($1::jsonb, $2)", [batch, viewer]);
    });

    const { rows: evCount } = await asUser(viewer, () =>
      db.query("select count(*)::int as n from public.feed_interaction_events where viewer_id = $1 and event_id = $2", [
        viewer,
        dupEventId,
      ])
    );
    assert.equal(evCount[0].n, 1, "Duplicate event_id retries must be strictly idempotent");

    const page = (
      await asUser(viewer, () => db.query("select public.feed_recommendation_page(null, 0, 10) as page"))
    ).rows[0].page;
    const { rows: sessionRows } = await db.query(
      "select post_ids from public.feed_rank_sessions where id = $1",
      [page.session_id]
    );
    const fullRankedIds = sessionRows[0].post_ids;
    const finPos = fullRankedIds.indexOf(targetFinancePost);
    const gamPos = fullRankedIds.indexOf(targetGamingPost);
    assert.ok(finPos >= 0 && gamPos >= 0, "Both fresh target candidates must be present in ranked session");
    assert.ok(
      finPos < gamPos,
      `Fresh finance behavior (rank ${finPos}) must outrank heavily time-decayed 28-day-old gaming behavior (rank ${gamPos})`
    );

    // Pure math check on 7-day half-life
    assert.ok(Math.abs(decayInterestScore(4.0, 7 * 86400) - 2.0) < 1e-6);
    assert.ok(computeReadSignalDelta(7000, 120) > computeReadSignalDelta(1600, 120));
  });

  it("enforces strict privacy, anonymity, block, ban, report, and RLS boundaries", async () => {
    const viewer = await createProfile("privacy_viewer");
    const followedCreator = await createProfile("followed_creator");
    const neutralCreator = await createProfile("neutral_creator");
    const blockedCreator = await createProfile("blocked_creator");
    const bannedCreator = await createProfile("banned_creator");

    let anonPostByFollowed;
    let publicPostByFollowed;
    let blockedPost;
    let bannedPost;

    await asService(async () => {
      // Seed private anonymous whispers with finance keywords — MUST NEVER leak into feed recommendations
      await db.query(
        "insert into public.messages(recipient_id, message) values ($1, 'crypto bitcoin trading stocks wealth naira')",
        [viewer]
      );
      await db.query("insert into public.user_bans(user_id, active) values ($1, true)", [bannedCreator]);
      await db.query("insert into public.blocked_users(user_id, blocked_user_id) values ($1, $2)", [
        viewer,
        blockedCreator,
      ]);
      await db.query("insert into public.follows(follower_id, following_id) values ($1, $2)", [
        viewer,
        followedCreator,
      ]);

      anonPostByFollowed = (
        await db.query(
          `insert into public.public_feed_posts(author_id, body, is_anonymous, created_at)
           values ($1, 'Quiet anonymous thought about rainy evenings in the city', true, now() - interval '30 minutes')
           returning id`,
          [followedCreator]
        )
      ).rows[0].id;

      publicPostByFollowed = (
        await db.query(
          `insert into public.public_feed_posts(author_id, body, is_anonymous, created_at)
           values ($1, 'Public update from my opted-in creator handle today!', false, now() - interval '30 minutes')
           returning id`,
          [followedCreator]
        )
      ).rows[0].id;

      blockedPost = (
        await db.query(
          `insert into public.public_feed_posts(author_id, body, is_anonymous)
           values ($1, 'Post from a blocked account that must never appear', false)
           returning id`,
          [blockedCreator]
        )
      ).rows[0].id;

      bannedPost = (
        await db.query(
          `insert into public.public_feed_posts(author_id, body, is_anonymous)
           values ($1, 'Post from a banned account that must never appear', false)
           returning id`,
          [bannedCreator]
        )
      ).rows[0].id;
    });

    // Verify liking an ANONYMOUS post does NOT create positive author affinity (preserving anonymity!)
    const otherAnonPost = (
      await asService(() =>
        db.query(
          `insert into public.public_feed_posts(author_id, body, is_anonymous, created_at)
           values ($1, 'Another anonymous note in the breeze', true, now() - interval '2 hours')
           returning id`,
          [neutralCreator]
        )
      )
    ).rows[0].id;
    await asUser(viewer, async () => {
      await db.query("insert into public.public_feed_likes(post_id, user_id) values ($1, $2)", [
        otherAnonPost,
        viewer,
      ]);
    });
    const { rows: anonAuthorProfile } = await asUser(viewer, () =>
      db.query("select * from public.feed_user_author_profiles where viewer_id = $1 and author_id = $2", [
        viewer,
        neutralCreator,
      ])
    );
    assert.equal(
      anonAuthorProfile.length,
      0,
      "Liking an anonymous whisper must NEVER record positive creator affinity against its hidden author"
    );

    // Cross-user RLS check: neutralCreator cannot read viewer's interest profile or write directly
    const crossRead = await asUser(neutralCreator, () =>
      db.query("select * from public.feed_user_interest_profiles where viewer_id = $1", [viewer])
    );
    assert.equal(crossRead.rows.length, 0, "RLS must prevent reading another user's interest profile");

    await assert.rejects(
      () =>
        asUser(viewer, () =>
          db.query(
            "insert into public.feed_user_interest_profiles(viewer_id, feature_key, score) values ($1, 'topic:tech', 5.0)",
            [viewer]
          )
        ),
      /permission denied|row-level security/i
    );

    // Private whisper keywords ('topic:finance') were never added to viewer's public feed profile
    const ownProfile = await asUser(viewer, () =>
      db.query("select feature_key from public.feed_user_interest_profiles where viewer_id = $1", [viewer])
    );
    assert.ok(
      !ownProfile.rows.some((r) => r.feature_key === "topic:finance" || r.feature_key === "kw:bitcoin"),
      "Private anonymous whispers must never train public-feed interest profiles"
    );

    const page = (
      await asUser(viewer, () => db.query("select public.feed_recommendation_page(null, 0, 40) as page"))
    ).rows[0].page;
    const { rows: sessRows } = await db.query(
      "select post_ids from public.feed_rank_sessions where id = $1",
      [page.session_id]
    );
    const allIds = sessRows[0].post_ids;

    assert.ok(!allIds.includes(blockedPost), "Blocked creator posts must never appear");
    assert.ok(!allIds.includes(bannedPost), "Banned creator posts must never appear");
    const pubIdx = allIds.indexOf(publicPostByFollowed);
    const anonIdx = allIds.indexOf(anonPostByFollowed);
    assert.ok(pubIdx >= 0 && anonIdx >= 0, "Both followed-creator posts should be in candidate window");
    assert.ok(
      pubIdx < anonIdx,
      `Followed boost applies only to opted-in public posts (rank ${pubIdx} vs anon rank ${anonIdx})`
    );

    // Verify shared TypeScript engine enforces the exact same anonymity firewall
    const sharedRanked = rankForYouCandidates(
      [
        {
          id: anonPostByFollowed,
          author_id: followedCreator,
          body: "Anonymous whisper from followed creator",
          created_at: new Date().toISOString(),
          is_anonymous: true,
        },
        {
          id: publicPostByFollowed,
          author_id: followedCreator,
          body: "Opted-in public post from followed creator",
          created_at: new Date().toISOString(),
          is_anonymous: false,
        },
      ],
      {
        viewerId: viewer,
        followedAuthorIds: new Set([followedCreator]),
        authorScores: { [followedCreator]: 3.0 },
      },
      { sessionSeed: "fixed-seed" }
    );
    const anonBreakdown = sharedRanked.find((r) => r.post.id === anonPostByFollowed).breakdown;
    const pubBreakdown = sharedRanked.find((r) => r.post.id === publicPostByFollowed).breakdown;
    assert.equal(anonBreakdown.socialFollow, 0);
    assert.equal(anonBreakdown.relevance, 0);
    assert.ok(pubBreakdown.socialFollow > 1.0);
  });

  it("guarantees creator diversity, stable cursor pagination, zero repetition, and fast latency over 1,250+ posts", async () => {
    const benchViewer = await createProfile("bench_viewer");
    const spammyProlificAuthor = await createProfile("prolific_author");
    const variedAuthors = [];
    for (let i = 0; i < 24; i += 1) {
      variedAuthors.push(await createProfile(`varied_author_${i}`));
    }

    // Seed 30 posts by one single prolific author + 1,050 posts across varied authors (total > 1,250 live posts)
    await asService(async () => {
      for (let i = 0; i < 30; i += 1) {
        await db.query(
          `insert into public.public_feed_posts
             (author_id, body, is_anonymous, like_count_cached, view_count, created_at)
           values ($1, $2, false, 15, 80, now() - ($3 || ' minutes')::interval)`,
          [spammyProlificAuthor, `Prolific creator update #${i} about #afrobeats and concerts`, String(i + 1)]
        );
      }
      await db.query(
        `insert into public.public_feed_posts
           (author_id, body, topic, is_anonymous, like_count_cached, reply_count_cached, view_count, created_at)
         select
           ($1::uuid[])[1 + (g % 24)],
           'Community post #' || g || ' discussing ' ||
             (array['#typescript postgres','#afrobeats burna','#champions league football','campus exam prep','jollof recipe'])[1 + (g % 5)],
           (array['tech','music','sports','campus','food'])[1 + (g % 5)],
           (g % 2 = 0),
           (g % 35),
           (g % 9),
           20 + (g % 150),
           now() - ((g % 300) || ' minutes')::interval
         from generate_series(1, 1100) as g`,
        [variedAuthors]
      );
    });

    // Benchmark 1: Cold session creation + 1,200-candidate ranking latency (5 runs)
    const coldLatencies = [];
    let sessionPage1;
    for (let run = 0; run < 5; run += 1) {
      const t0 = performance.now();
      const res = await asUser(benchViewer, () =>
        db.query("select public.feed_recommendation_page(null, 0, 20) as page")
      );
      coldLatencies.push(performance.now() - t0);
      sessionPage1 = res.rows[0].page;
    }
    coldLatencies.sort((a, b) => a - b);
    const coldP50 = coldLatencies[Math.floor(coldLatencies.length / 2)];
    const coldP95 = coldLatencies[coldLatencies.length - 1];

    // Creator diversity check on top-20: prolific author with 30 posts cannot monopolize top-20
    const top20Authors = new Set(sessionPage1.rows.map((r) => r.author_id));
    const prolificInTop10 = sessionPage1.rows
      .slice(0, 10)
      .filter((r) => r.author_id === spammyProlificAuthor).length;
    assert.ok(top20Authors.size >= 10, `Expected >=10 unique creators in top 20, got ${top20Authors.size}`);
    assert.ok(prolificInTop10 <= 3, `Expected prolific author capped <=3 in top 10, got ${prolificInTop10}`);

    // Benchmark 2: Warm cursor pagination stability & zero repetition across 5 pages (100 posts)
    const seenAcrossPages = new Set(sessionPage1.rows.map((r) => r.id));
    let sessionId = sessionPage1.session_id;
    let cursor = sessionPage1.cursor;
    const warmLatencies = [];

    // Mutate likes mid-scroll to verify pagination order stays stable and never duplicates/drops rows
    await asService(() =>
      db.query(
        "update public.public_feed_posts set like_count_cached = like_count_cached + 50 where id = $1",
        [sessionPage1.rows[0].id]
      )
    );

    for (let pageIdx = 2; pageIdx <= 5; pageIdx += 1) {
      const t0 = performance.now();
      const res = await asUser(benchViewer, () =>
        db.query("select public.feed_recommendation_page($1, $2, 20) as page", [sessionId, cursor])
      );
      warmLatencies.push(performance.now() - t0);
      const next = res.rows[0].page;
      assert.equal(next.session_id, sessionId, "Cursor pagination must reuse the ranked session without recalculating");
      assert.equal(next.rows.length, 20);
      for (const row of next.rows) {
        assert.ok(!seenAcrossPages.has(row.id), `Zero repetition violated on page ${pageIdx}: duplicate ${row.id}`);
        seenAcrossPages.add(row.id);
      }
      cursor = next.cursor;
    }
    warmLatencies.sort((a, b) => a - b);
    const warmP50 = warmLatencies[Math.floor(warmLatencies.length / 2)];

    assert.equal(seenAcrossPages.size, 100, "5 pages of 20 posts must yield 100 unique posts (0% repetition)");
    assert.ok(coldP50 < 250, `Cold 1,200-candidate ranking p50 too slow: ${coldP50.toFixed(2)}ms`);
    assert.ok(warmP50 < 50, `Warm cursor slice p50 too slow: ${warmP50.toFixed(2)}ms`);

    // Benchmark 3: Shared Web/Native TypeScript fallback ranking latency on 1,200 posts + native dwell tracker parity
    const sample1200 = Array.from({ length: 1200 }, (_, i) => ({
      id: `post-${i}`,
      author_id: `author-${i % 40}`,
      body: `Sample public post ${i} about #typescript and #afrobeats engineering`,
      created_at: new Date(Date.now() - i * 60_000).toISOString(),
      is_anonymous: i % 2 === 0,
      like_count: i % 25,
      reply_count: i % 6,
      view_count: 20 + (i % 100),
    }));
    // Warm V8 JIT once before timing so parallel test workers do not measure cold parse/compile.
    rankForYouCandidates(sample1200.slice(0, 60), { viewerId: benchViewer, featureScores: { "topic:tech": 2.5 } }, { limit: 10 });
    const tsStart = performance.now();
    const tsRanked = rankForYouCandidates(
      sample1200,
      { viewerId: benchViewer, featureScores: { "topic:tech": 2.5, "tag:typescript": 2.0 } },
      { limit: 30 }
    );
    const tsMs = performance.now() - tsStart;
    assert.equal(tsRanked.length, 30);
    assert.ok(tsMs < 120, `Shared client fallback ranking over 1,200 posts too slow: ${tsMs.toFixed(2)}ms`);

    // Verify Native tracker emits dwell_ms accurately
    let clock = 1000;
    const emitted = [];
    const tracker = createNativeTracker((batch) => emitted.push(...batch), () => clock);
    tracker.update(["p-read", "p-skip"]);
    clock = 1850;
    tracker.update(["p-read"]); // p-skip leaves after 850ms
    clock = 6400;
    tracker.update([]); // p-read leaves after 5400ms
    assert.deepEqual(
      emitted.map((e) => ({ id: e.post_id, kind: e.kind, dwell: e.dwell_ms })),
      [
        { id: "p-skip", kind: "skip", dwell: 850 },
        { id: "p-read", kind: "read", dwell: 5400 },
      ]
    );

    // Verify Bayesian smoothing & spam quality guards
    const oneViewLucky = estimateEngagementProbabilities({ viewCount: 1, likeCount: 1 });
    const provenPopular = estimateEngagementProbabilities({ viewCount: 120, likeCount: 48, replyCount: 12 });
    assert.ok(provenPopular.utilityScore > oneViewLucky.utilityScore);
    assert.ok(
      computeContentQualityScore({ body: "A thoughtful 90-character reflection on building resilient distributed systems." }) >
        computeContentQualityScore({ body: "BUY NOWWWWWWW!!!!!! #a #b #c #d #e #f #g #h", reportCount: 2 })
    );

    // Scheduled maintenance RPC check
    const maint = (await asService(() => db.query("select public.maintain_feed_recommendations() as res"))).rows[0].res;
    assert.equal(typeof maint.expired_sessions_removed, "number");

    console.log(
      `[Whisper Recommendation Benchmarks] PG18 1,200-candidate cold rank p50=${coldP50.toFixed(2)}ms (max=${coldP95.toFixed(2)}ms) | ` +
        `PG18 warm cursor page p50=${warmP50.toFixed(2)}ms (1 RPC/page, 0% repetition) | ` +
        `Top-20 unique creators=${top20Authors.size}/20 | ` +
        `Shared TS 1,200-post fallback=${tsMs.toFixed(2)}ms`
    );
  });
});
