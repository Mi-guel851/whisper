# Language preferences and global feed audit

## What was found

The main branch already had an initial device-language backfill, a script/stopword classifier and language/country weights in For You. It did not offer user controls or multiple reading languages. Web sync was once per browser session rather than per account/auth change; native synced a single primary language. Direct profile writes could interfere with onboarding on a database without the new column/grants. A country-name fallback could silently label an unknown code Nigeria.

Translation targets were inconsistent: web used navigator.language; native profile posts captured a module-time locale; native feed cards had no equivalent translation. Unknown ASCII text could suppress translation, and the web translation cache did not include edited body text. Existing clients sent public text directly to a public translation service and truncated it to 500 characters. The classifier returned Russian before its Ukrainian/Belarusian checks, equated shared scripts with languages (Arabic/Persian/Urdu, Hindi/Marathi/Nepali), and accepted weak stopword ties. Edited posts could retain the old detected language.

## Implemented behavior in both clients

Settings → Language & feed region provides a translation/AI language, up to five reading languages, and a separate feed region (registered country, worldwide or another country). Explicit choices persist privately in the database and take precedence over device changes. Automatic mode follows the requesting device; web reads its ordered language list, native reads the primary Intl locale. The new locale-aware feed RPC carries that device language list per request, so one device cannot overwrite another device’s automatic feed language. Explicit account reading choices still win. Changing translation language alone preserves ranked sessions, while changing reading languages/region invalidates only that account’s sessions. Clients renew an expired session once and fall back to the legacy RPC during a rolling schema deployment. Users can explicitly choose additional reading languages. Foreground/settings/auth transitions refresh preferences without polling. Account switches discard old state and ignore late responses. RPCs bind the expected owner to the verified auth UID; reads have RLS and writes go through validated functions with deadlines.

Country is never inferred from language, IP or GPS. Changing feed region does not change profiles.country_code, telephone data, membership prices or payment flows. Registration remains explicit about country and no longer includes an optional language write that can fail the whole profile update. No unknown country silently becomes Nigeria.

For You adds at most +0.45 for any matching reading language and +0.30 for a named/public author in the selected region. Other and unknown languages receive zero locale adjustment. Anonymous authors receive no country boost, preventing regional probing of their hidden country. Freshness, engagement, public interests, moderation, exploration and diversity retain the existing formula. Preferences never become hard country/language filters. New/Trending/other sort orders keep their existing global semantics. This adjusts the existing bounded candidate pool; it is not a guarantee that every relevant language is represented in every page or a replacement for a trained retrieval system.

BCP-47 script/region subtags are preserved; Unicode extensions irrelevant to content language are stripped. Shared-script and short ambiguous text stays unknown. Conservative lexical/script evidence distinguishes supported languages, including Chinese script variants; this remains a heuristic, not universal ML detection. SQL and TypeScript fixtures check parity. Body edits reclassify language, caller-supplied labels cannot override the trigger, and un-repaired legacy labels are neutral. The migration repairs at most 5,000 active rows; remaining legacy rows stay neutral until updated/repaired. No expired-history rewrite is performed.

Post translation is explicit/on demand, keeps the original mounted, preserves target script and uses the existing authenticated server/provider configuration. The server reads only a caller-visible public post, checks visibility/block/report restrictions, ignores supplied replacement text and shares AI rate limits. No private chats, whispers, hint metadata, account balances or view-once bytes are sent. The client cache is bounded to 128 entries, scoped by account + post + body + locale, has a 15-minute TTL, deduplicates requests and permits retries after failures. No provider request is made on scroll. Translation currently accepts up to 6,000 source characters; a truncated provider response is rejected instead of appearing as a complete translation. No new vendor/key is required; the existing server Groq configuration is reused.

AI requests carry a validated locale label, and the shared server prompt defaults to that reply language while honoring explicit requests for another. Non-English ranking answers use the grounded model path rather than returning the existing English-only canned ranking. Original post text uses automatic direction on web, and native translated text uses automatic writing direction. Full app interface translation/RTL layout rollout is separate: interface labels remain English, and settings state that clearly. No language choice promises a translated interface catalog.

## When the feed offers a translation

A translation control on every post is noise, and a control that hands back the text you just read is worse: it teaches people that the menu does nothing. Both clients now ask one shared function, `shouldOfferTranslation` in `shared/language.ts`, and show the control only when it will do something:

- **Confidently another language.** If `detected_language` (or a fresh `detectLanguage` pass) names a language the reader's reading languages do not include, offer it. This direction is not English-centric — a Portuguese reader gets the control on an English post, and an English reader gets it on a Yoruba or Turkish one.
- **Another script, no language tag.** The detector abstains on short or low-resource text, and it has no profile for every script. When no language can be named, the dominant script is compared with the reader's languages instead (Bengali, Korean, Hebrew and similar posts are obviously foreign without inventing a language name). The fallback can only ever say "these are written differently", never "this is Spanish".
- **Otherwise: no control.** The reader's own language, an unclassifiable two-word post ("gm"), emoji-only or link-only posts, and posts under eight letters get nothing. The overflow menu's "Translate" entry is hidden by the same check, so the menu and the inline control always agree.

Legacy tags are folded onto one language (`tl`→`fil`, `iw`→`he`, `in`→`id`, `ji`→`yi`), so a Filipino reader is no longer offered a translation of Filipino, and Chinese readers are not offered a Simplified/Traditional conversion they did not ask for. Web renders translations with `dir="auto"` plus the target `lang`; native uses automatic writing direction and labels the source ("Translated from Spanish") when the language is known. The server prompt states that the source may be in any language and must not be assumed English, so a Spanish-to-French request is translated from Spanish rather than through English.

The native overflow menu no longer translates on its own. It used to call a public translation service with the post text and an English-only target, so every ASCII-language post ("This whisper is already in English") was refused while everything else was sent to a third party; the menu now asks the post's own row to translate (`whisper-native/lib/feedTranslationReveal.ts`, the native counterpart of the web `translateNonce`). Both entry points therefore share the authenticated endpoint, the per-account cache and the same gate, and the menu item is hidden whenever the inline control is.

## Verification and limits

- Native `npx tsc --noEmit` and root source `npx tsc --noEmit` pass. A type-only override repairs the latest language patch’s dynamic select inference in the legacy reply route; query columns, charges and data flow are unchanged.
- Focused ESLint checks pass for new/shared web modules and the changed feed translation UI.
- 63 targeted tests pass: six locale/cache tests, seven SQL/RLS/ranking tests, three translation endpoint tests, two web/native settings renderer tests, 25 AI context tests, 14 provider/client tests, three recommendation-client tests and three locale-aware RPC tests.
- SQL tests execute the actual old/new ranking migrations in PGlite’s PostgreSQL engine, including idempotent reapplication, roles/RLS, cross-account denial, country independence, language edit triggers and the live ranker. They use the existing development dependency and need no socket. This is not a production load/concurrency benchmark.
- Focused Android Metro export covers profile/feed/chat/auth/AI and the new settings/sync/translation modules.
- The existing broad public-content-moderation suite is blocked by an unrelated stale prepareFeedImage mock. It is not reported as passing. The recommendation-client fixtures were updated for the current abortable RPC builder and now pass. A full generated Next production build, live provider quality comparison, physical-device behavior and production migration are not claimed as verified here.

Run from the repo root:

```sh
node tests/locale-preferences.test.mjs
node tests/locale-postgres.test.mjs
node tests/public-post-translation.test.mjs
node tests/whisper-ai-context.test.mjs
node tests/whisper-ai-groq.test.mjs
npx tsc --noEmit
cd whisper-native
node tests/locale-settings-ui.test.cjs
npx tsc --noEmit
```

## Rollout

1. Apply outstanding Supabase migrations in order, including 202611040002, 202611240001 and the new **202611240002_locale_controls_and_language_precision.sql**. The new migration is transactional and idempotent; it adds a private preference table and replaces existing language/ranking functions. No production database was changed from this workspace.
2. Deploy the web/shared server endpoint with the existing Supabase and GROQ_API_KEY/GROQ_MODEL configuration before distributing the native UI update. Translation relies on the new /api/public-feed/translate route.
3. Publish native JS through the existing production OTA pipeline on an APK satisfying its runtime/native-input guard. No native module, dependency or lockfile changed in this task, so this follow-up does not itself require another APK rebuild.
4. Verify a French-speaking user registered in Nigeria, an Arabic-speaking user in Canada, multiple reading languages, worldwide mode, Chinese script variants, account switching and offline device-language changes. Confirm UI/payment country remains unchanged and translation/AI default language follows the saved choice. New/Trending should retain their existing ordering semantics.

Standards used: [BCP-47](https://www.rfc-editor.org/rfc/bcp/bcp47.txt), the platform Intl/Unicode locale model, ISO-style country codes from the existing country catalog, and [language-of-parts accessibility](https://www.w3.org/WAI/WCAG22/Understanding/language-of-parts.html). Language labels and automatic text direction are independent of nationality.

## Complete changed-file manifest

- `app/api/coins/reply/route.ts`
- `app/api/public-feed/translate/route.ts`
- `app/api/whisper-ai/route.ts`
- `app/complete-profile/page.tsx`
- `app/public-feed/page.tsx`
- `app/settings/page.tsx`
- `components/LanguagePreferenceSync.tsx`
- `components/LanguageRegionSettings.tsx`
- `components/feed/FeedBody.tsx`
- `components/feed/FeedPostMenu.tsx`
- `docs/language-region-and-global-feed.md`
- `lib/ai/server/groq.ts`
- `lib/ai/server/knowledge.ts`
- `lib/ai/server/validate.ts`
- `lib/ai/whispersAi.ts`
- `lib/feedRecommendations.ts`
- `lib/feedTranslate.ts`
- `lib/localePreferences.ts`
- `shared/language.ts`
- `shared/localeFeedRpc.ts`
- `shared/localePreferences.ts`
- `shared/publicPostTranslation.ts`
- `supabase/migrations/202611240002_locale_controls_and_language_precision.sql`
- `tests/locale-feed-rpc.test.mjs`
- `tests/locale-postgres.test.mjs`
- `tests/locale-preferences.test.mjs`
- `tests/public-post-translation.test.mjs`
- `tests/recommendation-engine-clients.test.mjs`
- `tests/whisper-ai-context.test.mjs`
- `tests/whisper-ai-groq.test.mjs`
- `whisper-native/app/_layout.tsx`
- `whisper-native/app/complete-profile.tsx`
- `whisper-native/app/settings.tsx`
- `whisper-native/components/LanguagePreferenceSync.tsx`
- `whisper-native/components/LanguageRegionSettings.tsx`
- `whisper-native/components/feed/FeedCard.tsx`
- `whisper-native/components/feed/PublicPostTranslation.tsx`
- `whisper-native/components/profile/ProfileTabBar.tsx`
- `whisper-native/lib/feedRecommendations.ts`
- `whisper-native/lib/feedTranslation.ts`
- `whisper-native/lib/feedTranslationReveal.ts`
- `whisper-native/lib/localePreferences.ts`
- `whisper-native/lib/whispersAi.ts`
- `whisper-native/screens/feed/PublicFeedScreen.tsx`
- `whisper-native/tests/locale-settings-ui.test.cjs`
