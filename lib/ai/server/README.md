# Whisper AI on Groq

Both apps use `POST /api/whisper-ai`. `/api/whispers-ai` remains an alias for
installed clients. Request `{message, history?, context?}` and the existing
`{ok:true,reply}` / `{ok:false,code,message,retryable,retryAfterSeconds?}` envelope
are unchanged. No assistant UI components changed.

The server sends a chat-completions request to
`https://api.groq.com/openai/v1/chat/completions`. The default model is
`openai/gpt-oss-20b`, selected because the owner requested a current fast model
available on Groq's free plan. The server uses low reasoning effort and omits
reasoning from the response. No model or credential is chosen by the client.
`GROQ_MODEL` can override the server model if the operator deliberately chooses
another supported model. There are no automatic provider/model retry ladders.

## Environment and rollout

- Server: `GROQ_API_KEY` in Vercel Production/Preview and local development.
  The owner has already configured this; redeploy after merging.
- Expo: `EXPO_PUBLIC_API_BASE_URL=https://whi-sper.me` (the canonical origin;
  `EXPO_PUBLIC_API_URL` is the accepted legacy alias). `whisper-native/lib/
  publicUrls.ts` resolves both and falls back to `https://whi-sper.me`. Expo
  inlines public environment values, so ship a compatible OTA/new build to change
  it.
- No Groq key belongs in a `NEXT_PUBLIC_` or `EXPO_PUBLIC_` variable. The device
  sends its existing Supabase access token to the Next.js route; it never calls
  Groq directly. Existing auth verification, history validation, per-user limits
  and the Whisper support scope gate are preserved.
- OpenAI public-post moderation, Supabase auth configuration and post flows are
  untouched by this assistant migration. The old unused Supabase AI edge function
  is not used as a fallback.

## Errors and budgets

HTTP 429 returns `Whisper AI is a little busy right now — try again in a moment ✨`.
Provider/server/network errors return
`Whisper AI is unavailable right now — try again shortly`.
Clients handle non-JSON gateway failures, rate limits and timeouts without throwing
into the UI. The provider has a 20s abort budget, clients 30s, and the route's
platform budget is 30s. Upstream bodies and keys are never logged/returned.

Existing per-user app limits remain **12 questions per 5 minutes and 80 per day**,
one in-flight question, 500 characters per question, six prior turns. The provider
completion budget is 1,280 tokens including reasoning, with a 2,000-character reply
cap. No tools/web-search capabilities are enabled for the support assistant.

## Groq free allowance

As checked on 2026-11-01, the [official limits](https://console.groq.com/docs/rate-limits)
for `openai/gpt-oss-20b` are **30 RPM, 1,000 RPD, 8,000 TPM and 200,000 TPD**.
These are organization-wide, not per Whisper user. Your organization may have
different limits; its [Limits page](https://console.groq.com/settings/limits)
and response headers are authoritative. Tokens include instructions, history,
questions and generated tokens, so token limits can stop requests before request
counts do. An API key doesn't turn the shared free allowance into unlimited usage.

## Verification

Run `node tests/whisper-ai-groq.test.mjs`. It executes the actual adapter, shared
route and both clients with provider/auth boundaries mocked. A real model reply
still needs the deployed key. Verify one ordinary support question, rate-limit
handling and temporary outage behavior in both apps after deployment.
