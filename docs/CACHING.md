# Standard caching policy

User concern (2027-01-01): pages refetched the database on every
leave-and-return; at scale that repeat-read load hits the DB constantly.
Correct — and now fixed uniformly with stale-while-revalidate (SWR).

## The rule (both platforms)

- **Seed synchronously** from the session cache on first render: revisit
  paints instantly, no skeleton flash.
- **Fresh** (younger than TTL): skip the network entirely — zero queries.
- **Stale**: paint cached, revalidate silently in the background,
  single-flight deduped per key, swap in place. A failed revalidation
  never blanks painted data.
- **Mutations/realtime** write through or invalidate; realtime channels
  stay subscribed during the fresh window so nothing goes stale on screen.
- **Account isolation**: keys carry the account id; the cache is dropped
  on account switch/sign-out (`bindSwrAccount` in the session layer).
  In-memory only — nothing private persists to storage (native offline
  caches are per-account MMKV as before).
- **Bounded**: LRU 200 entries, hard-expire 10 min (web).

## TTL classes (`lib/swrCache.ts`, mirrored in `whisper-native/lib/freshness.ts`)

| Class | TTL | Data |
|---|---|---|
| volatile | 10s | badges, presence, inbox focus |
| list | 20s | whispers/alerts, inbox, friends, wallet display, stats |
| page | 30s | dashboard, discover, feed, profile, rail |
| slow | 60s | settings rows, discover candidates (native) |
| static | 5m | static-ish reference data |

## Never cached

Auth decisions, money/security verdicts (coin *display* caches;
purchase/transfer/credit always server-verified), one-time codes,
view-once media, post OG cards, anything another account must not see.
HTTP: `/api/*` defaults `private, no-store` in `next.config.ts`; public
exceptions are currency rates (display-only) and the `/u` OG card
(pure function of the username). Static art gets long CDN TTLs;
`/sw.js` is `must-revalidate`.

## Honest scale note

Caching cuts *repeat* reads — the leave-and-return replay that dominated
per-navigation query counts. It does not replace connection pooling
(Supavisor), indexes, realtime quotas, or load testing for 100k
simultaneous users; those remain the scale work.
