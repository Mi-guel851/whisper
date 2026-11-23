# Contextual Whisper AI on web and native

Tap the sparkle icon on a public feed post, reply, profile post or dashboard preview to discuss it. The assistant shows a removable context card and starter questions. Removing the context starts a fresh conversation; switching posts also isolates the discussion. The chat remains in memory only and resets when accounts change.

The server accepts a public post UUID, not client-supplied post text or author identity. It reads the post and up to three direct replies with the caller’s verified JWT, never the service role. Hidden, expired, blocked and personally reported content is excluded. Visibility/query failures fail closed. The server never fetches or attaches image bytes, view-once content, media paths, private messages, wallet balances or author IDs to the model request. Public text and the bounded chat transcript are sent to the existing AI provider to answer the user’s question.

Questions about public-feed content can also search a bounded sample of up to six recent matching root posts. Search uses sanitized text terms, not an entire feed dump. It is not exhaustive search, a trend ranking, identity lookup, image understanding or a fact-check. The answer includes source buttons, and unavailable posts produce an honest fallback. Operational questions such as “How do I post a photo?” continue to use app-help knowledge rather than searching feed content.

Product-help responses include relevant navigation buttons from a shared allowlist of real web/native routes. The model cannot supply button URLs or execute actions. Wallet/transfer guidance opens the wallet; the user still reviews and confirms the actual transaction. Paystack verification remains the only payment authority. Friendly replies use occasional relevant emojis, concise explanations and useful follow-up questions without promising access to private account data.

Post text is explicitly treated as untrusted quoted data. Retrieval starts only when the user asks, after authentication and existing AI rate limits. It uses a shared 3.5-second abort budget, bounded columns/rows/text, no realtime subscriptions and no preloading on feed scroll.

## Deployment

Deploy the updated Next.js API and web client, then publish the compatible native JavaScript update. This change adds no native dependency, database migration, provider credential or runtime-version change. It uses the existing server-side Groq configuration and existing feed visibility tables. The API remains compatible with older clients.

## Validation

- `npm run test:ai`
- `node whisper-native/tests/global-ai-lazy-render.test.mjs`
- `node whisper-native/tests/ai-context-interaction.test.mjs`
- Web and native TypeScript checks.
- Focused Android Metro bundling.

Automated tests substitute the provider and database boundary. Live model tone, actual production RLS and on-device navigation still need a signed-in deployment smoke test; test responses are not evidence of live provider behavior.
