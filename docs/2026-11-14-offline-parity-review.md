# Offline history, native/web parity and source review

## Delivered behavior

Native Friends uses clean opaque surfaces, a larger header, grouped request rows, clearer names and web-style spacing. Existing friend, request and chat actions remain. Web Home follows the native single-column composition: anonymous-link hero, people suggestions, public-feed preview, statistics, activity/daily disclosures and inline Premium card. The hero reuses the native artwork and a portalled, accessible QR dialog.

Native chat bubbles have opaque incoming fills and no outlines. Header/composer materials remain separate. Activity alerts on both clients use a continuous timeline with type icons, readable copy, dates, separators and unread tint; anonymous whisper cards remain distinct.

Both feed renderers share Unicode-aware hashtag parsing. Native hashtag taps open feed search with the chosen tag; web uses its existing tag filter. URL fragments and tags embedded in words stay plain text.

## Phone storage

Downloaded chat text, received anonymous whispers and account-tagged snapshots persist in app-private, per-account SQLite files. Both transcripts and anonymous whispers support older-page reads. Warm activity snapshots are capped at 300 whispers; older rows remain in the archive. Network whisper reads use bounded pages. Account switches remount the inbox, activity and conversation screens, and transcript persistence checks conversation membership before writing.

Existing account-tagged local snapshots migrate safely. Legacy transcripts with no account owner are deliberately not imported into a different account. After updating, connect and open the relevant chats to seed owned history; server history is unchanged. Clearing warm caches does not erase downloaded transcript/whisper archives.

Offline access covers data already downloaded. Sending, calls, unseen messages and fresh server results require connectivity. Media URLs alone do not make photos/audio available offline. No permanent view-once payload downloads were added; existing claim/expiry restrictions remain. Storage uses the OS app sandbox; this change does not add application-level database encryption or WhatsApp-equivalent end-to-end encryption.

## Security scope

Reviewed the local stores, older-whisper cursor construction, feed search and recommendation clients, and migrations 202610210002, 202610310001 and 202611040002. Local SQL uses bound values, filenames require UUID owners, cache-prefix LIKE patterns escape metacharacters, and the PostgREST pagination cursor validates UUIDs and UTC timestamps. Reviewed search queries use fixed parameters; dynamic migration maintenance SQL uses catalog-derived identifiers rather than executing user search strings.

No confirmed SQL injection was found in this scope. Tests use real SQLite for injection-shaped values, prefix escaping, isolation and history reconciliation. This is a source review, not a live production audit: deployed RLS, grants, secrets and database configuration were not inspected.

## Feed algorithm

Both clients already call the recommendation RPC through their recommendation clients, with fallback behavior. Whisper has custom personalized ranking rather than a universal social-media standard or X's proprietary model. The existing engine combines followed/interest-matched/trending/recent candidates, decayed topic/tag/keyword interests, freshness, Bayesian engagement estimates, quality/report penalties, seen suppression, author/topic diversity and deterministic exploration. Private chat text is not a ranking input.

This PR adds no ranking migration. Existing recommendation migrations must already be deployed for the recommendation RPC to operate.

## Validation and rollout

Targeted tests cover SQLite cold starts, account isolation, filename validation, SQL-looking data, archive paging/deletion, same-timestamp cursor boundaries, bounded snapshots, missing-module fallback, transcript hydration and actual hashtag tap callbacks in both client components. Core storage TypeScript and changed-source syntax/CSS checks supplement these tests.

Browser visual comparison, a full native APK build and sustained device profiling remain outstanding. No promise of eliminating every long-session slowdown is made.

Deploy the web release and a compatible native OTA update, or rebuild/install the APK. No new dependencies, SQL migration or Edge Function deployment is required by this batch. Check offline relaunch, account switching, older history, hashtag taps and view-once restrictions on the installed Android build.
