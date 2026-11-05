# Personalized feed and public-profile actions

This is Whisper's first-party weighted recommendation system. It is not X's
private model or a claim of measured performance parity.

## Ranking and paging

Apply [202610310006_personalized_feed_and_reposts.sql](../../supabase/migrations/202610310006_personalized_feed_and_reposts.sql)
after the existing migrations. Signed-in native For You uses
`feed_recommendation_page`; guest previews, search, topics and chronological tabs
retain their existing readers. A missing migration uses the existing feed reader.

The server ranks at most 1,200 candidates per window using freshness, capped
engagement quality, public-post topic/author affinity, exposure and exploration.
Personal signals come from the viewer's own likes, replies, reposts, quotes,
bookmarks and explicit/weak reading feedback. Private messages, hints and private
names are not queried. Recent activity inputs are bounded; popularity cannot grow
the quality weight indefinitely. Author and topic repetition receive penalties.

The ordered IDs are saved in viewer-scoped sessions, with at most eight retained
sessions per viewer and a 30-minute expiry. Paging continues into older windows
with a `(created_at,id)` boundary, rather than scoring all posts at once. Each
page rechecks hidden/deleted/expired posts, blocks and reports. A refresh builds a
new snapshot; incoming pages and counters do not shuffle the displayed timeline.
The native loaded-row and image-view bounds from the performance fix remain.

Visibility feedback uses one bounded tracker and one batched timer, not per-row
timers or per-frame scroll callbacks. Reading is a weak signal, rapid visibility
is ignored, and background time is discarded. Feedback writes wait while
scroll/navigation work is paused. Account ownership is verified by the RPC.
Not interested hides that post and reduces related recommendations after the
preference is confirmed. Stronger positive actions are read from stored records.

## Publishing, profiles and photo menus

Repost opens Repost/Undo, Quote and View post interactions. The write uses
`set_feed_repost` with a desired state, authenticated ownership, an advisory lock
and a confirmed result. A missing server feature is not a successful local repost.
Counts use bounded aggregate reads rather than every reposter's identity. Failed
reads remain unknown and do not clear a previously confirmed repost.

Native and web profiles use `profile_feed_page` to include authored content and
actual repost activity, including reposted replies. The projection strips public
handles/avatar identity fields and profile link attribution; cards, reply headers
and embedded quote attribution use anonymous names. The web profile's registered
name lookup is removed. This changes identity labels; authored post text is not
automatically rewritten. Quotes retain their persisted reference and render their
live, visibility-checked original. The existing post API remains authoritative for
fees, validation and moderation. The upstream opt-in identity gate for external
guest shared links is preserved; signed-in in-app profile attribution stays anonymous.

Ordinary-photo long press opens a floating preview and a bottom action sheet:
Post photo, Copy photo, Save photo and Share. The cached timeline image is the
placeholder while the original loads. Post photo opens the standard composer
with a public-photo import; the existing caption requirement and fees still
apply. The public GET revalidates visibility and refuses view-once media; exports
include the current authorization header, reject invalid MIME/oversized responses,
and use a short-lived bounded cache. View-once photos keep their capture guard
and have no copy/save/share menu. No nonfunctional AI-image buttons are displayed.

## Sound and rollout

This integrates the pending Android call repair and image-feed performance work.
Incoming calls use Android's chosen phone ringtone on the dedicated native call
channel. Ordinary and missed-call alerts use the in-app sound selection; there is
no incoming-call sound picker/player. Caller ringback is separate progress audio.
Explicit Android channel overrides, permissions, volume, silent mode and DND still
apply. Native ringing/lock-screen changes require a rebuilt **1.2.5** APK/AAB;
an OTA to 1.2.4 cannot add them.

Deploy the migration first, then the web/photo route and new native release.
Verify in staging with multiple accounts: cursor stability across pages, concurrent
and duplicate repost/undo, profile ownership, named-post reply/quote attribution,
expired/hidden/blocked originals, photo permissions and exports, captioned quote
publication, offline history and reconnect. Also test selected/imported sounds and
background/locked-screen calls on physical Android devices.

The local Node checks execute stripped TypeScript/platform mocks or inspect
source. They are not a live Supabase migration test, React Native UI rendering,
Kotlin/Gradle build, audio playback or frame-time measurement. This workspace lacks
project dependencies/Android SDK/database credentials; Docker socket access was
also unavailable for an isolated PostgreSQL run. Those checks remain necessary
before treating device behavior or query scalability as verified.

## Continuous Personalization Upgrade (`202611040002`)

[202611040002_for_you_recommendation_engine.sql](../../supabase/migrations/202611040002_for_you_recommendation_engine.sql)
upgrades `feed_recommendation_page` and `record_feed_interest` in place (`strategy = 'hybrid_v2'`)
with GIN-indexed public content tags (`extract_feed_post_features`), 7-day exponentially
time-decayed interest and opted-in creator profiles (`feed_user_interest_profiles`,
`feed_user_author_profiles`), `event_id`-deduplicated `dwell_ms` feedback, `public.follows`
retrieval gated strictly on `not is_anonymous`, and real embedded PostgreSQL 18 benchmarks.
See [docs/RECOMMENDATION-ENGINE.md](../../docs/RECOMMENDATION-ENGINE.md) for full architecture,
formulas, `Transformers.js` Web/Native feasibility findings, privacy invariants, and benchmarks.
