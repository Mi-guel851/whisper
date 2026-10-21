import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log("SKIP sql: feed media grants — install with npm i --no-save @electric-sql/pglite");
  process.exit(0);
}

const db = new PGlite();
const migration = readFileSync(fileURLToPath(new URL("../../supabase/migrations/202610210004_feed_media_path_grants.sql", import.meta.url)), "utf8");
const id = "11111111-1111-4111-8111-111111111111";
try {
  await db.exec(`
    create role anon login;
    create role authenticated login;
    create role service_role login bypassrls;
    create table public.public_feed_posts (
      id uuid primary key, body text, image_path text, image_preview text,
      hidden boolean not null default false, expires_at timestamptz not null,
      internal_note text -- simulate an unrelated future private field
    );
    create table public.public_feed_post_photos (
      post_id uuid, image_index int, image_preview text, image_path text
    );
    alter table public.public_feed_posts enable row level security;
    alter table public.public_feed_post_photos enable row level security;
    create policy "Visible posts" on public.public_feed_posts for select
      using (expires_at > now() and not hidden);
    create policy "Visible extra photos" on public.public_feed_post_photos for select
      using (exists (select 1 from public.public_feed_posts p where p.id = post_id));
    insert into public.public_feed_posts values
      ('${id}', 'public caption', 'private-owner-path', 'blurred', false, now() + interval '1 day'),
      ('22222222-2222-4222-8222-222222222222', 'HIDDEN SECRET', 'other-secret', null, true, now() + interval '1 day');
    insert into public.public_feed_post_photos values ('${id}', 1, 'blurred gallery', 'private-extra-path');
    -- Reproduce the overly broad grants installed by 202610200005.
    grant select on public.public_feed_posts to public, anon, authenticated, service_role;
    grant select on public.public_feed_post_photos to public, anon, authenticated, service_role;
  `);
  await db.exec(migration);
  await db.exec(migration); // re-applying this repair must be safe

  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    const posts = await db.query("select id,body,image_preview from public.public_feed_posts");
    assert.equal(posts.rows.length, 1, `${role} sees the live public post`);
    assert.equal(posts.rows[0].body, "public caption");
    const photos = await db.query("select post_id,image_index,image_preview from public.public_feed_post_photos");
    assert.equal(photos.rows[0].image_preview, "blurred gallery");
    await assert.rejects(db.query("select image_path from public.public_feed_posts"), /permission denied/i);
    await assert.rejects(db.query("select image_path from public.public_feed_post_photos"), /permission denied/i);
    await assert.rejects(db.query("select internal_note from public.public_feed_posts"), /permission denied/i);
    await assert.rejects(db.query("select * from public.public_feed_posts"), /permission denied/i);
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
  const privatePath = await db.query(`select image_path from public.public_feed_posts where id = '${id}'`);
  assert.equal(privatePath.rows[0].image_path, "private-owner-path", "server may resolve paths after RLS authorization");
  await db.exec("reset role");
  console.log("feed media grants: public captions/blurred previews readable; hidden rows and all media paths denied to anon/auth; service can read paths; migration re-runnable");
} finally {
  await db.close();
}
