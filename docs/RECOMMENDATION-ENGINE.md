# Whisper Personalized "For You" Recommendation Engine (`hybrid_v2`)

Whisper's `For You` feed is a **zero-additional-hosting, statistical & lexical personalized recommendation engine** built directly on Whisper's existing Next.js, Expo React Native, Vercel, and Supabase PostgreSQL stack.

## 1. Honest AI vs. Statistical Algorithm Disclosure

In strict accordance with Whisper's engineering policy, **no statistical or weighted formula in this system is represented as a trained neural network**:

- **Active ranking method**: `statistical_bayesian_weighted_hybrid` (`shared/feedRecommendationEngine.ts` + `supabase/migrations/202611040002_for_you_recommendation_engine.sql`).
- **Paid / external AI APIs**: **None** (`0` external inference calls, `0` paid APIs, `0` extra hosting services).
- **Trained neural-network inference**: **Not active** (`neuralNetworkInferenceActive: false`). Engagement probabilities use empirical Beta-Binomial (Empirical Bayes) rate smoothing over real public impressions and interactions—not neural-network CTR heads.
- **`pgvector` status**: **Intentionally disabled** (`pgvectorEnabled: false`). Per our empirical `Transformers.js` audit below, dense vector embeddings are not universally generated across Web and Expo React Native, so `pgvector` is not enabled.

### Browser & Mobile Local AI Evaluation (`Transformers.js`)

We audited `@huggingface/transformers@4.3.2` (`all-MiniLM-L6-v2`, quantized ONNX) across both clients (`assessLocalEmbeddingRuntime` in `shared/feedRecommendationEngine.ts`):

1. **Web (Next.js / Browser)**:
   - Bundle + runtime cost: ~10 MB JS + ~15–24 MB `onnxruntime-web` WASM + ~23.5 MB quantized model weights (~48 MB cold download from `huggingface.co`, requiring external host CSP allowances).
   - `next.config.ts` sets `Cross-Origin-Opener-Policy: same-origin-allow-popups` (required for OAuth/payment popups) rather than `Cross-Origin-Embedder-Policy: require-corp`, so `SharedArrayBuffer` multi-threaded WASM is unavailable in standard sessions; single-threaded WASM consumes ~110–180 MB heap RAM and risks main-thread jank on 2–4 GB mobile browsers.
2. **Mobile (`whisper-native` / Expo React Native Hermes)**:
   - Incompatible with OTA JS bundles on Hermes without custom native `onnxruntime-react-native` binaries (~35–50 MB binary size increase and 150+ MB runtime RAM spike on budget Android devices), which would leave mobile-authored posts without embeddings.
3. **Engineering Decision**:
   - Do **not** ship heavyweight client-side neural model downloads during feed load or scrolling, and do **not** enable `pgvector` without universal cross-platform embeddings.
   - Instead, extract deterministic public content features (`content_tags` `text[]` + GIN index) in PostgreSQL on write and mirror the exact extractor in `shared/feedRecommendationEngine.ts`.

---

## 2. Architecture & Shared Pipeline

### Database Layer (`supabase/migrations/202611040002_for_you_recommendation_engine.sql`)

Extends `202610310006_personalized_feed_and_reposts.sql` in place without duplicating RPC contracts:

- **Public Content Understanding (`extract_feed_post_features` + `public_feed_posts.content_tags` GIN)**:
  - Extracts up to 12 normalized public features per post on `INSERT`/`UPDATE`:
    1. Explicit `topic:<slug>` (`weight = 1.00`)
    2. Explicit `#hashtags` as `tag:<hashtag>` (`weight = 0.95`)
    3. Curated lexical domain clusters (`topic:music`, `topic:tech`, `topic:sports`, `topic:relationships`, `topic:campus`, `topic:career`, `topic:finance`, `topic:gaming`, `topic:movies`, `topic:wellness`, `topic:food`)
    4. Salient stemmed non-stopword keywords `kw:<stem>` (`weight = 0.35`, excluding temporal/conversational stopwords such as `tonight`, `today`, `really`, `someone`)
- **Materialized Post Counters**:
  - `like_count_cached`, `reply_count_cached`, `repost_count_cached`, `save_count_cached`, and `report_count_cached` maintained via lightweight triggers on `public_feed_likes`, `public_feed_saves`, `public_feed_reposts`, `public_feed_posts`, and `public_feed_reports`.
- **Continuous Time-Decayed User Profiles (7-Day Half-Life)**:
  - `feed_user_interest_profiles (viewer_id, feature_key, score, positive_count, negative_count, updated_at)`
  - `feed_user_author_profiles (viewer_id, author_id, score, updated_at)`
  - `feed_interaction_events (viewer_id, event_id, post_id, signal_kind, dwell_ms, weight, created_at)` — idempotent receipt table deduplicating retried client feedback batches by `(viewer_id, event_id)`.
  - Every new signal decays existing profile scores continuously before adding the new delta:
    $$S_{\text{new}} = \text{clamp}\!\left(S_{\text{old}} \cdot e^{-\lambda \Delta t} + \Delta S,\ -5.0,\ +8.0\right), \quad \lambda = \frac{\ln 2}{7 \times 86400}$$
- **4-Source Candidate Retrieval (`feed_recommendation_page`, capped at $\le 1{,}200$ candidates)**:
  1. **Followed public creators** (`public.follows`, strictly `not is_anonymous`, up to 300)
  2. **Interest-matched posts** (`content_tags && v_pos_tags` via GIN index, up to 400)
  3. **Trending velocity posts** (`public_feed_posts_trending_candidates_idx`, up to 300)
  4. **Fresh recent posts + exploration** (up to 600)
- **Statistical Scoring, Diversity & Stable Session Pagination**:
  - Combines dual-horizon freshness (30h + 4h), normalized feature affinity, opted-in creator affinity + follow boost, Beta-Binomial smoothed engagement utility ($M = 25$ prior impressions), structural quality & report/strike dampening, deterministic viewer-session exploration, seen/interacted novelty demotion (`-1.65`), creator diminishing returns (`-0.85 * (author_pos - 1)`), and capped topic diversity dampening (`-least((topic_pos - 1) * 0.12, 1.35)`).
  - Persists ordered UUID snapshots in `feed_rank_sessions` (`strategy = 'hybrid_v2'`, max 8 sessions/viewer, 30m TTL) so cursor pagination (`p_session`, `p_cursor`) slices in ~10 ms with **1 RPC call per page** and **0% cross-page repetition**.
- **Scheduled / Lazy Maintenance (`maintain_feed_recommendations`)**:
  - Prunes expired `feed_rank_sessions`, >30-day `feed_interaction_events`, and decayed near-zero profile entries; auto-registers hourly with `pg_cron` when available and degrades safely to opportunistic per-request cleanup on Supabase Free tier.

### Web & Expo React Native Clients

- **Shared Engine (`shared/feedRecommendationEngine.ts`)**: Zero-dependency TypeScript implementation of feature extraction, 7-day decay, Empirical Bayes engagement estimation, quality/anti-spam scoring, creator-spacing ranking, and `Transformers.js` runtime assessment.
- **Web (`lib/feedRecommendations.ts`, `lib/useFeedImpressions.ts`, `app/public-feed/page.tsx`)**:
  - Reuses the single shared `IntersectionObserver` in `lib/useFeedImpressions.ts` to record `read` ($\ge 1{,}500\text{ ms}$ with `dwell_ms`) and `skip` ($450\text{–}1{,}499\text{ ms}$), resetting cleanly on `visibilitychange` so background tab time is never miscounted.
  - Coalesces signals by priority (`not_interested > open > read > skip`) with stable `event_id`s and flushes in bounded background batches ($\le 40$ events), plus immediate `not_interested` feedback on post hide and `open` signals when opening threads/permalinks.
- **Expo React Native (`whisper-native/lib/feedInterest.ts`, `whisper-native/lib/feedRecommendations.ts`, `whisper-native/screens/feed/PublicFeedScreen.tsx`, `whisper-native/app/whisper-detail.tsx`)**:
  - Captures `dwell_ms` on `read`/`skip` transitions, records `open` signals on thread/quote/detail opens, forwards `dwell_ms` + `event_id` in `recordFeedInterest`, and automatically renews expired `22023` ranking sessions once before falling back.

---

## 3. Privacy, Anonymity & Safety Firewall

1. **Zero Private Data Access**: `messages` (private anonymous whispers), `conversations`, `direct_messages`, `anonymous_hint_metadata`, `anonymous_sender_reveals`, and private profile metadata are **never** queried by triggers, profile builders, or ranking functions.
2. **Anonymous Post Correlation Guard**: Positive `follows` retrieval and positive `feed_user_author_profiles` boosts are gated on `not coalesce(p.is_anonymous, true)`. Following a user's public `@username` never boosts or correlates posts that user publishes anonymously (`is_anonymous = true`).
3. **Hard Exclusions & RLS**: Bidirectional `blocked_users`, viewer `public_feed_reports`, active `user_bans` (`user_is_banned`), `hidden = true`, `expires_at <= now()`, and `not_interested` (`hidden = true` signal) are excluded both at candidate retrieval and at per-page hydration (`feed_post_available`). RLS restricts `feed_user_interest_profiles`, `feed_user_author_profiles`, and `feed_interaction_events` strictly to `viewer_id = auth.uid()` read-only, with writes confined to `SECURITY DEFINER` RPCs/triggers.

---

## 4. Measured Benchmarks (PostgreSQL 18 + Node 22)

Reproducible via `node --experimental-strip-types --test tests/recommendation-engine-postgres.test.mjs`:

| Metric | Measured Result | Target / Notes |
| --- | --- | --- |
| **Cold 1,200-candidate retrieval + ranking (`feed_recommendation_page`)** | **p50 = 43–56 ms** (max ~63 ms) | Single PostgreSQL RPC over 1,250+ live posts |
| **Warm cursor pagination (`page 2..5`)** | **p50 = 10–12 ms** | `1` RPC call/page, zero full-feed recalculation |
| **Two-user personalization divergence (`MusicViewer` vs. `TechViewer`)** | **Precision@10 = 10/10 each, Top-15 Jaccard = `0.000`** | Distinct interests receive completely tailored feeds |
| **Creator diversity (Top-20 with 30-post prolific author present)** | **19–20 / 20 unique creators** | Prolific author capped $\le 3$ in top 10 |
| **Cross-page recommendation repetition (5 pages / 100 posts)** | **0.0% (`100 / 100` unique posts)** | Snapshot cursor remains stable even when likes mutate mid-scroll |
| **Shared TypeScript fallback ranker (1,200 posts)** | **~52–58 ms** | Used only when RPC is unavailable/offline |

---

## 5. Deployment Within Existing Vercel + Supabase Limits

1. Apply `supabase/migrations/202611040002_for_you_recommendation_engine.sql` via `supabase db push` (idempotent; verified by double-execution in PostgreSQL 18).
2. Deploy Web to Vercel as usual (`next build`) and ship `whisper-native` via standard Expo build/OTA—no new environment variables, external secrets, Edge Functions, worker dynos, or paid add-ons are required.
3. **Graceful fallbacks**:
   - If `pg_cron` is unavailable on a Supabase tier, `maintain_feed_recommendations` skips cron registration cleanly and opportunistic bounded session/signal pruning runs automatically inside `feed_recommendation_page` and `record_feed_interest`.
   - If `202611040002` has not yet been applied to an environment, both Web and Native clients fall back seamlessly to the existing feed reader without errors or blank states.
