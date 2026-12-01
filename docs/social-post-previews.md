# Public post previews

## Why they were all the same

`/post/[id]` advertised `/api/og/post/[id]` for **every** post. That route rendered
only a caption card (and used the service role), never the post's photo. The
site-wide `app/opengraph-image.tsx` is a separate promotional image; it is not
used for a valid post's new metadata. Feed shares and the dashboard also built
URLs from `window.location.origin`, which could disagree with the canonical
production origin on a preview deployment.

## What is shared

- Only a live, unhidden `public_feed_posts` row **read as `anon` under RLS** can
  appear on `/post/<uuid>` or `/api/og/post/<uuid>`. Both use the same eligibility
  check. Unknown, expired, deleted, moderated and malformed IDs return 404;
  they never render the stored caption. The page's conversation button still
  links to `/public-feed?post=<uuid>` for the existing threaded/deep-link flow.
- For an **ordinary** photo (`is_view_once = false`), the `og:image` and
  `twitter:image` are the post's **index-zero** photo at
  `/api/feed/photo?post=<uuid>&v=<digest>`. The page displays that photo and
  additional gallery indexes 1–3. The proxy re-checks anonymous RLS and the
  photo mode for each image request; it serves private Storage/Cloudinary bytes
  without disclosing the original owner path or issuing a signed storage URL.
  Real image dimensions are not stored in the feed schema, so metadata does not
  invent them.
- **Text-only**, missing-photo and **view-once** posts get a 1200×630 branded
  caption card using their *actual public caption*. View-once pixels never appear
  in social metadata or the public photo GET route. Its existing authenticated
  view-once viewer remains on the feed. No autoplay/inline video claim is made.
- This application's **public feed has no video column, poster field or video
  uploader** (the only media column is `image_path`; the gallery is a photo-only
  side table). A video-post thumbnail cannot be tested or implemented against
  this schema without introducing a separate video publishing feature/migration.
  Video *calls* in the application are unrelated to feed posts.

Next's `generateMetadata` supplies title/description, article OG tags, canonical
post URL, one post-specific OG image with alt (and dimensions for generated
cards), and matching Twitter large-card tags. `htmlLimitedBots: /.*/` keeps them
in the initial HTML `<head>` for unknown scrapers too. Next/React escape all
caption strings as text; only HTTPS Cloudinary URLs from our feed-photos folder
or author-owned legacy keys are considered, and source responses must have an
image MIME type and a bounded size. Fetches reject redirects and have deadlines.

## Deployment / privacy

1. Deploy the web changes **and apply**
   `supabase/migrations/202610210004_feed_media_path_grants.sql` after the
   existing guest-feed/gallery migrations. It revokes table-wide client SELECT
   (which had exposed `image_path`, including view-once Cloudinary URLs), then
   grants only known safe post columns and blurred gallery previews. Re-apply
   the repair if an older migration granting table-wide SELECT is re-run.
   The migration changes no bucket visibility or feed RLS policy.
2. Confirm `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and the
   server-only `SUPABASE_SERVICE_ROLE_KEY` are configured. The anon key checks
   visibility first; the server key reads only the already-authorized path and
   legacy private bucket object. Do not move the server key into a public env.
3. Set `NEXT_PUBLIC_SITE_URL` to the **HTTPS canonical web origin** if it differs
   from the canonical `https://whi-sper.me` fallback in `lib/siteUrl.ts`. Shares,
   `metadataBase`, `og:url` and canonical links must use the same origin. Allow
   Facebook, X, WhatsApp and Telegram to GET `/post/*`, `/api/og/post/*`, and
   `/api/feed/photo` (no login or challenge on these public URLs).
4. If view-once Cloudinary URLs were previously harvested through the broad
   grants, a permission fix alone cannot retract copies already held elsewhere.
   Rotate/destroy affected assets and invalidate provider caches as appropriate.

Neither metadata nor photos are publicly cached by Next/the proxy: post state
may change or expire immediately. The existing service worker also bypasses
`/post/*` entirely, rejects permalink snapshots and evicts old cached copies;
its Cache API otherwise ignores HTTP `no-store`. One React request memoizes the
post lookup between `generateMetadata` and the page. A SHA-256-derived, non-reversible
`v=` value changes image URLs when the caption, photo or mode changes. External
social sites **cache cards independently**; an edit may need a re-scrape even
when Whisper already serves fresh HTML. Per-user blocks/reports still apply in
Whisper's authenticated feed; a public link/crawler has no user identity to
apply *personal* block filters to. A public feed post is inherently available
to an anonymous visitor while it is live and unhidden.

## Verification

Locally, with Node dependencies installed:

```sh
node tests/post-previews.test.mjs
# optional SQL execution; npm i --no-save --no-package-lock @electric-sql/pglite
node tests/sql/feed-media-path-grants.check.mjs
# three terminals; no real keys or database required:
node tests/fixtures/post-preview-supabase.mjs
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:41451 NEXT_PUBLIC_SUPABASE_ANON_KEY=anon-fixture SUPABASE_SERVICE_ROLE_KEY=service-fixture npm run dev -- --hostname 0.0.0.0 --port 3200
node tests/post-previews.smoke.mjs
```

After deploying, use **real, currently live posts** (they expire after 24h):

1. `curl -A 'facebookexternalhit/1.1' -s https://<canonical>/post/<uuid>`:
   confirm the first `<head>` has that post's unique `og:url`, caption and one
   correct `og:image` and that the image URL returns image bytes without auth.
   Repeat for two image posts, one text post, a gallery, a view-once post and a
   removed post. Use `Twitterbot`, `WhatsApp` and `TelegramBot` user agents too.
2. Enter the live URLs in **Facebook Sharing Debugger**, click **Scrape Again**
   after edits, and inspect the fetched image/description. Send the same links
   to test chats on WhatsApp and Telegram and preview a post on X. Record the
   observed result for each platform; crawler behavior and cache retention are
   external to this repository. For stubborn cache entries, a temporary
   `?refresh=<timestamp>` on the test link can prompt a new fetch; canonical
   metadata remains `/post/<uuid>` (do not publish versioned share links).

Local fixtures and PGlite are **not** a deployed Supabase project or a real
social platform test. No Facebook/WhatsApp/Telegram/X verification is claimed
until those tools have actually fetched a deployed URL.
