# Responsive motion and contextual companion follow-up

The first spring rollout used slow physical presets and a fixed 1.2-second web press playback. Custom AI panels bypassed the origin-aware modal and therefore only scaled/slid at the center. The native post action called the shared SVG renderer with sparkles-outline, but that renderer had no sparkle geometry, resulting in an empty icon.

## Fixes

- Retune the shared native/web spring presets for a quick response and short settle; direct controls reach within 5% of the destination by 150ms and within 1% by 250ms in the physical-response regression. These are mathematical response bounds, not an on-device frame-rate claim. Web compositor press playback ends at 300ms instead of 1,200ms, and reaction playback at 400ms instead of 900ms. Reduce centered fallback scale travel and shorten shared UI tweens.
- Native AI and inbox action panels use MorphSheet, freeze the initiating button/row rectangle, and retain their windows until the morph exits. Closing controls do not replace that rectangle. A motion=none native window no longer adds another reduced-motion fade after its content is gone. Genuine draggable bottom sheets continue to dismiss downward.
- Web AI uses the new SourceMorphPanel for an actual measured entrance and reversed exit, independently of the popup’s close/send controls. Exiting content is inert and hidden from accessibility; reduced motion has no displacement or scale.
- Render the missing native sparkle SVG in the post interaction row. A renderer test prevents a silently empty AI icon.
- The shared server AI instructions now allow everyday knowledge, language/cultural explanations, ideas and requested reply drafting, alongside app support. For a selected post, explain the meaning and relevant background instead of reciting author/date metadata and paraphrasing. Separate quoted facts from interpretation and do not infer private motives or mental health. Keep app features grounded in documentation and live feed names/counts grounded in the existing caller-visible server retrieval. No new private access, general browsing, model/provider change or credential changes were introduced. Both clients use this endpoint.

## Verification

- Native TypeScript and web source TypeScript pass; focused web ESLint passes.
- 12 native motion/icon tests, five motion-contract tests, 24 AI context/privacy tests and 14 provider/endpoint tests pass (55 total).
- Chromium tests of the real SourceMorphPanel confirm entrance from the triggering control, dismissal back toward that control (within 14px while still visible), prompt overlay removal, and identity transforms under reduced motion; no runtime page errors. The fixture is local-only and not a published app route.
- Focused Android Metro bundle passes.
- Query/mutation/payment calls and navigation destinations are preserved. The AI prompt/classification change is intentional; authentication, rate limits, visibility checks, data retrieval, payment processing and credentials are unchanged.

No physical phone is attached, so Tecno release-device FPS is not claimed. No live provider response-quality comparison was made without a configured authenticated production session; tests verify prompt/context delivery and boundaries, not a promise that every answer will be perfect. The existing unrelated generated Next page-route typing issues from the first audit remain outside this follow-up.

## Release

This follow-up adds no package, native module or dependency-lock changes. Its native changes are JavaScript/UI and can use OTA once the installed APK satisfies the existing native-input/runtime guard. AI behavior changes require deployment of the shared web/server endpoint; an OTA alone cannot change server instructions. Neither merge nor deployment was performed here.

Run `node tests/spring-contract.test.mjs`, `node tests/whisper-ai-context.test.mjs`, `node tests/whisper-ai-groq.test.mjs`, and from whisper-native `node tests/spring-motion.test.cjs` and `npx tsc --noEmit`. For browser reproduction use the disposable fixture instructions in spring-motion-audit.md and `node tests/spring-response.browser.cjs` with Playwright/Chromium installed; remove the temporary fixture route afterward.

## Changed files

- `components/GlobalSpringMotion.tsx`
- `components/Modal.tsx`
- `components/SourceMorphPanel.tsx`
- `components/ai/WhispersAiAssistant.tsx`
- `docs/spring-response-ai-followup.md`
- `lib/ai/server/knowledge.ts`
- `lib/ai/server/postContext.ts`
- `lib/motion.ts`
- `lib/springs.ts`
- `tests/fixtures/SpringMotionPreview.tsx`
- `tests/spring-contract.test.mjs`
- `tests/spring-response.browser.cjs`
- `tests/whisper-ai-context.test.mjs`
- `whisper-native/app/(tabs)/dms.tsx`
- `whisper-native/components/MorphSheet.tsx`
- `whisper-native/components/SpringModal.tsx`
- `whisper-native/components/WhispersAi.tsx`
- `whisper-native/components/feed/PostActionIcon.tsx`
- `whisper-native/lib/popupAnim.ts`
- `whisper-native/lib/springs.ts`
- `whisper-native/tests/spring-motion.test.cjs`
