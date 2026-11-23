# Native popup material

Native card dialogs now use a shared page backdrop, with a faint themed wash and fixed low blur intensity. “Maybe later” uses Whisper’s theme-aware brand gradient in the follow, announcement and background-presence prompts. Dialog cards keep their opaque fill so labels do not mix with the page behind them.

`PopupBackdrop` is a session-only visibility marker inside each dialog’s native Modal. `PopupBackdropHost` lives in the main app window, outside the live `appContentTarget`. This corrects the previous prompts’ static-background sampling and avoids trying to capture the page from a separate dialog window. Nested dialogs hold independent leases but share one page-blur pass; they do not multiply the dim or blur. The host does not capture its own output or the native dialog card.

The shared Sheet covers feed options/analytics, transfers, receipts, sticker deletion confirmation and other sheet-based dialogs. Standalone follow, announcement, terms, country picker, AI, inbox actions, privacy information, pre-send guidance, photo context and home-window dialogs also opt in. Full-screen media, calls, sharing pages and one-shot ceremonies retain their dedicated surfaces. The existing in-tree chat action menu keeps its own low-intensity conversation target.

## Cost and lifecycle

- One fixed-radius native blur for dialog backdrops, mounted only when needed. No screenshots, image copies, JS frame loops or animated blur radius.
- Only opacity animates, using the native driver. Reduced-motion settings skip the fade.
- iOS uses its native effect; Android API 31+ uses the modern native path. Older Android versions use the subtle wash without allocating a legacy blur view.
- Native blur detaches when the app is not active and reattaches through the existing foreground-surface guard.
- First-open/final-close store notifications only; nested dialogs do not cause additional full-screen sampling passes.
- Idempotent lease cleanup and generation-guarded fade completion prevent stale closes from hiding a newly reopened backdrop.

## Validation and deployment

Run `node tests/popup-backdrop.test.mjs` and `node tests/popup-opacity.test.mjs` from whisper-native, plus its TypeScript check and Android bundle check. Native AI interaction and focused inbox/chat-backdrop regressions also passed. Broad historical source-regex suites contain unrelated stale expectations for reactions, quote sizing, recorder layout, old auth branding and feed pagination; these are not changed by this patch.

The automated render tests verify lifecycle and target selection, not actual GPU frame timing or device appearance. Check a light/dark follow prompt, feed menu, receipt, country picker and background/resume on a physical Android phone before judging the final visual strength. This is JavaScript-only, uses the existing expo-blur installation, and needs no SQL migration or APK/runtime change; publish via a compatible OTA update.
