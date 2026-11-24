# Contextual Whisper AI on web and native

Tap the sparkle icon on a public feed post, reply, profile post or dashboard preview to discuss it. The assistant shows a removable context card and starter questions. Removing the context starts a fresh conversation; switching posts also isolates the discussion. The chat remains in memory only and resets when accounts change.

The server accepts a public post UUID, not client-supplied post text or author identity. It reads the post and up to three direct replies with the caller’s verified JWT, never the service role. Hidden, expired, blocked and personally reported content is excluded. Visibility/query failures fail closed. The server never fetches or attaches image bytes, view-once content, media paths, private messages, wallet balances or author IDs to the model request. Public text and the bounded chat transcript are sent to the existing AI provider to answer the user’s question.

Questions about public-feed content now use the same `public_feed_search` ranking RPC as the feed tabs. Trending, New and Most Discussed requests receive current ordered results, with an optional local-today/yesterday time window, public author labels, timestamps and engagement counts. Ranking keywords are not searched inside post bodies. A straightforward ranking lookup returns grounded facts directly without a model round trip; analysis and follow-up questions receive the live ranked context. If today is empty, the current Trending list can be supplied with an explicit explanation of the wider window. Query failures produce a retryable error, never a fake trending list.

Public @usernames are shown only when the post opts into public attribution; anonymous posts use the stored public anonymous handle, including when one account has both kinds of posts. An explicit @author query cannot expose that account’s anonymous posts. Internal author IDs, private real names and emails never enter model context. Sources are compact, named, tappable cards with counts and dates, with three shown initially and more available on demand. The chat tagline is “Your anonymous companion.”

New answers start at their first line rather than scrolling past the explanation to the bottom of reference cards. The native transcript uses real FlashList separators, role-specific recycling and one keyboard-aware viewport instead of competing keyboard lifts and a fixed minimum-height panel. Source cards sit outside answer bubbles and memoize date/metric formatting. Web uses the same public metadata and separated reference cards.

Search remains a bounded ranked page, not an entire feed dump, an identity-reveal tool, image understanding or a fact-check. The answer includes source buttons, and unavailable posts produce an honest fallback. Operational questions such as “How do I post a photo?” continue to use app-help knowledge rather than searching feed content.

Product-help responses include relevant navigation buttons from a shared allowlist of real web/native routes. The model cannot supply button URLs or execute actions. Wallet/transfer guidance opens the wallet; the user still reviews and confirms the actual transaction. Paystack verification remains the only payment authority. Friendly replies use occasional relevant emojis, concise explanations and useful follow-up questions without promising access to private account data.

Post text is explicitly treated as untrusted quoted data. Retrieval starts only when the user asks, after authentication and existing AI rate limits. It uses a shared 4-second abort budget, bounded columns/rows/text, no realtime subscriptions and no preloading on feed scroll.

## Deployment

Deploy the updated Next.js API and web client, then publish the compatible native JavaScript update. This change adds no native dependency, database migration, provider credential or runtime-version change. It uses the existing server-side Groq configuration for analysis, existing feed visibility tables, and the existing `public_feed_search` function (migration `202610210002_feed_search_filters.sql`, already required by feed search). Simple ranking lookups do not need a model call. The API remains compatible with older clients.

## Validation

- `npm run test:ai`
- `node whisper-native/tests/global-ai-lazy-render.test.mjs`
- `node whisper-native/tests/ai-context-interaction.test.mjs`
- Web and native TypeScript checks.
- Focused Android Metro bundling.

Automated tests substitute the provider and database boundary. Live model tone, actual production RLS/ranking responses and on-device keyboard/navigation appearance still need a signed-in deployment smoke test; test responses are not evidence of live provider behavior. The existing feed-search SQL filter harness also checks the actual database function’s filtering semantics.
