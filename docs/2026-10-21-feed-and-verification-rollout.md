# Feed, gallery and verification rollout

A code deployment does **not** run Supabase migrations. The selected production database previously reported `42P01` for `public.public_feed_post_photos`; do not run the guest-gallery policy against that database until the gallery table exists. These are checks and steps for an operator, **not** a claim that production was migrated.

## Check the selected database first

Run in the Supabase SQL Editor for the intended project:

```sql
select
  to_regclass('public.public_feed_post_photos') as gallery,
  to_regclass('public.public_feed_post_guest_views') as guest_view_ledger,
  to_regprocedure('public.public_feed_verified_author_ids(uuid[])') as guest_badges,
  to_regprocedure('public.purchase_verification_application(uuid,boolean)') as verification_purchase;
```

Record what is already present and review that project's migration history before applying anything. In particular, do not create a placeholder gallery table: the real gallery migration sets the keys, indexes, row-level security and grants.

## Apply missing prerequisites in order

1. `202610010001_verified_feed_photo_galleries.sql` creates the **real** gallery table before any guest gallery policy.
2. The feed analytics/guest-view prerequisites (`202610200003_feed_analytics_recording.sql`, `202610200004_repair_views_and_duplicate_notifications.sql`, `202610200005_public_feed_guest_views.sql`) supply deduplicated signed-in/guest ledgers and the public read grants. Review earlier metrics migrations before running them on an existing installation.
3. `202610210002_feed_search_filters.sql` supplies server-backed feed search. Then `202610210003_feed_gallery_guest_reads.sql` gives guests non-secret extra-photo previews; it requires the gallery table from step 1.
4. **Immediately after the guest-wide grants, in the same controlled rollout**, run `202610210004_feed_media_path_grants.sql`. It removes broad table `SELECT` and permits only public caption/preview fields. Do not reopen public traffic until the media-path privilege checks below are false. Re-run this repair if an older guest-grant migration is ever re-applied.
5. `202610210005_verification_minimum_account_age.sql` requires the earlier verification purchase RPC (`202609190005`). It checks `auth.users.created_at + interval '1 month'` *before* charging 100 coins.
6. `202610210006_public_feed_guest_badges.sql` requires the verified profile fields from `202609160001`. It exposes only live badge IDs for authors of currently visible feed posts, not arbitrary profile verification or media paths.

Some projects may already have steps 1–3. Do not guess from a code merge: inspect the selected database and apply only the missing prerequisites. The web composer should offer multiple photos only when the gallery table is actually available and the author has a current approved badge.

## Verify before calling the rollout complete

After migrations, verify that both ledgers and the gallery exist, that guest and authenticated roles cannot `SELECT image_path` from **either** feed media table, and that live captions/blurred previews remain readable. For example:

```sql
select
  to_regclass('public.public_feed_post_photos') is not null as gallery_ready,
  to_regclass('public.public_feed_post_guest_views') is not null as guest_views_ready,
  has_column_privilege('anon', 'public.public_feed_posts', 'image_path', 'select') as anon_can_read_post_path,
  has_column_privilege('authenticated', 'public.public_feed_posts', 'image_path', 'select') as user_can_read_post_path,
  has_column_privilege('anon', 'public.public_feed_post_photos', 'image_path', 'select') as anon_can_read_gallery_path,
  has_column_privilege('authenticated', 'public.public_feed_post_photos', 'image_path', 'select') as user_can_read_gallery_path;
```

All four `*_can_read_*_path` values must be **false**. Check `GET /api/feed/view` on the deployed app for impression-ledger health, and test a guest shared post/reply plus a verified four-photo post using a normal browser. Locally, `npm test`, `npm run test:sql` (with PGlite installed), the social-preview smoke test and `tests/post-conversation.browser.mjs` cover the corresponding behaviors against fixtures, **not** the production project.
