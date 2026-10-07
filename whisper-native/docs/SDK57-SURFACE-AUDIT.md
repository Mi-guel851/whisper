# SDK 57 surface and lifecycle audit — 2026-10-07

## Scope and baseline

Native project only, on `arena/4e4f5b05-whisper`. During the audit the local
checkout was at `b10dd04`, with the migration present as working-tree changes.
Before merging, a GitHub check and fetch verified PR #157 and remote migration
commits `b8e5548` and `e90dbd5`. Local history was reconciled with that remote
head without overwriting any working files; audit fixes are added on top.

This is a complete **source inventory**, not a claim every interaction was
executed or every crash eliminated. The table below is mechanically classified
from JSX; “composed/static or logic” can inherit material from shared children.
It includes every TS/TSX file in app, screens and components.

## Repairs made in this audit

- Ring/send audio teardown: idempotent release cancels pending load waits before
  native removal. Late completions cannot release the same player again.
  Post-seek playback checks player ownership; cleanup failures are logged.
- Audio loading: a destroyed native getter rejects the promise; throwing listener
  cleanup cannot strand it. Executable fake-player tests cover load completion,
  timeout, release while loading, repeated release and a throwing native getter.
- Recorder navigation: lifecycle tokens invalidate permission/audio setup and
  preparation after unmount. Late preparation is stopped instead of starting the
  microphone. Unmount cleanup handles synchronous and asynchronous stop errors.
  The recorder regression guard is structural, not a native microphone test.
- Shared glass: Reduce Transparency now protects frost/tint and older iOS, not
  just Liquid Glass-capable devices. A stale initial accessibility result cannot
  overwrite a newer change event. Stale SDK comments updated to 57.

These address concrete source-level hazards. No device crash was reproduced.

## Material policy and remaining surface findings

Both Expo availability APIs still gate native Liquid Glass. Auth panels, strong
cards and the dock opt in; repeated cards/rows remain tint. Sheet remains an opaque
centered dialog. No indiscriminate conversion to live blur was performed.

Android native Modal windows retain React context and may inherit the activity's
ambient blur target. Installed Expo code resolves targets and uses the activity
window backdrop. Inspection alone does not prove safe cross-window rendering:
this remains a **device QA item**, not a confirmed crash or a verified fix.
Direct legacy BlurView callers also need accessibility/contrast QA; the shared
GlassSurface repair does not certify every older direct blur surface.

## Fresh validation

| Check | Result |
| --- | --- |
| Clean npm install | Passed |
| TypeScript | Passed |
| Tests | **210/210 passed**, four new regression tests |
| Expo dependency alignment | Up to date; offline validation warning applies |
| Android prebuild, no install | Passed; package.json unchanged by prebuild |
| Android Hermes export | Passed; 7 MB bundle, not an APK |
| Git whitespace check | Passed |
| npm audit | 49 advisories: 16 moderate, 33 high; no forced upgrades |

Most UI tests inspect source rather than rendering native views.

## Open release gates — not certified

No JDK/adb/device or iOS toolchain was available. No EAS APK/native release build,
R8 linkage test, startup timing, native visual/performance test or live-service
end-to-end test ran. Supabase URL/anon key and Paystack public key are absent
locally: prebuild warns the fallback cannot provide working sign-in/payments.
Do not distribute a binary built with that missing configuration.

On actual release binaries test: cold/warm startup; session restore; every route
below; light/dark and Reduce Transparency; keyboard/safe area; rapid modal and
navigation transitions; chat delete/pin/reply/unread; photos/view-once; microphone
permission followed immediately by back navigation; ring/stop/restart; WebRTC and
InCallManager teardown; FCM actions cold/background; Paystack verification/coins;
long lists; offline/reconnect; foreground/background. Dependency peer ranges,
prebuild and JavaScript export alone do not prove native binary compatibility.

## File-by-file source inventory

185 files inventoried. Direct JSX markers only; this table is not a manual runtime pass.

| File | Direct surface markers | Native Modal |
| --- | --- | --- |
| `app/(auth)/_layout.tsx` | AuthGlass | — |
| `app/(auth)/forgot-password.tsx` | composed/static or logic | — |
| `app/(auth)/login.tsx` | GlassCard, ScrollView, KeyboardAvoidingView | — |
| `app/(auth)/onboarding.tsx` | composed/static or logic | — |
| `app/(auth)/signup-email.tsx` | GlassCard, ScrollView, KeyboardAvoidingView | — |
| `app/(auth)/signup.tsx` | GlassCard, ScrollView | — |
| `app/(tabs)/_layout.tsx` | GlassSurface, LinearGradient | — |
| `app/(tabs)/discover.tsx` | LinearGradient, ScrollView | — |
| `app/(tabs)/dms.tsx` | LinearGradient, FlatList, ScrollView | yes |
| `app/(tabs)/feed.tsx` | LinearGradient, FlatList | — |
| `app/(tabs)/notifications.tsx` | BlurView, Sheet, LinearGradient | — |
| `app/(tabs)/profile.tsx` | composed/static or logic | — |
| `app/_layout.tsx` | composed/static or logic | — |
| `app/active.tsx` | composed/static or logic | — |
| `app/activity-log.tsx` | GlassCard, ScrollView | — |
| `app/analytics.tsx` | GlassCard, ScrollView | — |
| `app/app.tsx` | composed/static or logic | — |
| `app/appearance.tsx` | LinearGradient, ScrollView | — |
| `app/banned.tsx` | ScrollView | — |
| `app/blocked-keywords.tsx` | composed/static or logic | — |
| `app/blocklist.tsx` | GlassCard, LinearGradient, FlatList | — |
| `app/call/[conversationId].tsx` | composed/static or logic | — |
| `app/call.tsx` | composed/static or logic | — |
| `app/chat/[conversationId].tsx` | composed/static or logic | — |
| `app/choose-platform.tsx` | composed/static or logic | — |
| `app/coins.tsx` | LinearGradient, ScrollView | — |
| `app/community-guidelines.tsx` | composed/static or logic | — |
| `app/complete-profile.tsx` | GlassCard, Sheet, AuthGlass, ScrollView, KeyboardAvoidingView | — |
| `app/contact-support.tsx` | composed/static or logic | — |
| `app/conversation.tsx` | BlurView, Sheet, LinearGradient, FlatList | — |
| `app/create-whisper.tsx` | LinearGradient, ScrollView, KeyboardAvoidingView | — |
| `app/creator.tsx` | GlassCard, BlurView, ScrollView, KeyboardAvoidingView | — |
| `app/dashboard.tsx` | composed/static or logic | — |
| `app/discover.tsx` | composed/static or logic | — |
| `app/favorites.tsx` | BlurView | — |
| `app/feedback.tsx` | BlurView, ScrollView | — |
| `app/forgot-password.tsx` | GlassCard, ScrollView, KeyboardAvoidingView | — |
| `app/friends.tsx` | BlurView, Sheet, LinearGradient, FlatList, ScrollView | — |
| `app/games.tsx` | BlurView, ScrollView | — |
| `app/help-center.tsx` | composed/static or logic | — |
| `app/help.tsx` | BlurView, ScrollView | — |
| `app/inbox.tsx` | composed/static or logic | — |
| `app/index.tsx` | composed/static or logic | — |
| `app/legal.tsx` | BlurView, ScrollView | — |
| `app/official.tsx` | composed/static or logic | — |
| `app/picker-test.tsx` | composed/static or logic | — |
| `app/pinned-messages.tsx` | composed/static or logic | — |
| `app/premium.tsx` | composed/static or logic | — |
| `app/privacy.tsx` | composed/static or logic | — |
| `app/profile/followers.tsx` | composed/static or logic | — |
| `app/profile/following.tsx` | composed/static or logic | — |
| `app/profile.tsx` | composed/static or logic | — |
| `app/public-feed.tsx` | composed/static or logic | — |
| `app/saved-messages.tsx` | composed/static or logic | — |
| `app/saved-posts.tsx` | composed/static or logic | — |
| `app/saved.tsx` | Sheet, LinearGradient, FlatList | — |
| `app/settings.tsx` | BlurView, ScrollView | — |
| `app/setup.tsx` | composed/static or logic | — |
| `app/support.tsx` | BlurView, ScrollView | — |
| `app/terms.tsx` | composed/static or logic | — |
| `app/u/[username]/followers.tsx` | composed/static or logic | — |
| `app/u/[username]/following.tsx` | composed/static or logic | — |
| `app/u/[username].tsx` | composed/static or logic | — |
| `app/u.tsx` | composed/static or logic | — |
| `app/whisper-detail.tsx` | BlurView, Sheet, LinearGradient, FlatList, KeyboardAvoidingView | — |
| `app/whisper.tsx` | composed/static or logic | — |
| `components/AnnouncementPrompt.tsx` | BlurView, LinearGradient | yes |
| `components/Avatar.tsx` | LinearGradient | — |
| `components/Background.tsx` | LinearGradient | — |
| `components/BackgroundPresencePrompt.tsx` | composed/static or logic | yes |
| `components/BanGate.tsx` | composed/static or logic | — |
| `components/BootSplash.tsx` | LinearGradient | — |
| `components/BrandIcon.tsx` | LinearGradient | — |
| `components/ChatDoodleBackground.tsx` | composed/static or logic | — |
| `components/CoinBadge.tsx` | LinearGradient | — |
| `components/CoinReceiptSheet.tsx` | Sheet, LinearGradient | — |
| `components/CoinTipSheet.tsx` | Sheet | — |
| `components/CoinsGlyph.tsx` | composed/static or logic | — |
| `components/ComingSoonScreen.tsx` | GlassCard | — |
| `components/FabButton.tsx` | composed/static or logic | — |
| `components/GlassCard.tsx` | GlassSurface, GlassCard | — |
| `components/GlobalWhispersAi.tsx` | composed/static or logic | — |
| `components/GoogleButton.tsx` | composed/static or logic | — |
| `components/GradientButton.tsx` | GlassSurface, LinearGradient | — |
| `components/GradientText.tsx` | composed/static or logic | — |
| `components/Input.tsx` | composed/static or logic | — |
| `components/KeyboardShift.tsx` | composed/static or logic | — |
| `components/LiveWaveform.tsx` | composed/static or logic | — |
| `components/Logo.tsx` | composed/static or logic | — |
| `components/NetworkChip.tsx` | GlassPill | — |
| `components/NotificationGhost.tsx` | LinearGradient | — |
| `components/OfficialBadge.tsx` | LinearGradient | — |
| `components/OverlayHost.tsx` | composed/static or logic | — |
| `components/PaperPlaneFlight.tsx` | LinearGradient | — |
| `components/Screen.tsx` | GlassCard, LinearGradient | — |
| `components/SendWhisperCard.tsx` | BlurView, LinearGradient, ScrollView, KeyboardAvoidingView | yes |
| `components/ShareMessageCard.tsx` | LinearGradient, ScrollView | yes |
| `components/Sheet.tsx` | Sheet, ScrollView | yes |
| `components/SignInPrompt.tsx` | Sheet | — |
| `components/SocialFollowPrompt.tsx` | BlurView, LinearGradient | yes |
| `components/SocialIcon.tsx` | LinearGradient | — |
| `components/Spinner.tsx` | LinearGradient | — |
| `components/TabIcon.tsx` | composed/static or logic | — |
| `components/TermsGate.tsx` | composed/static or logic | — |
| `components/TermsModal.tsx` | BlurView, ScrollView | yes |
| `components/Toast.tsx` | composed/static or logic | — |
| `components/Toggle.tsx` | LinearGradient | — |
| `components/TransferCoinsSheet.tsx` | Sheet, LinearGradient | — |
| `components/TypingSparks.tsx` | composed/static or logic | — |
| `components/VerifiedBadge.tsx` | LinearGradient | — |
| `components/VoiceNotePlayer.tsx` | composed/static or logic | — |
| `components/VoiceRecorderPanel.tsx` | BlurView, LinearGradient | — |
| `components/Waveform.tsx` | composed/static or logic | — |
| `components/WhisperCard.tsx` | GlassCard | — |
| `components/WhisperCoinIcon.tsx` | LinearGradient | — |
| `components/WhispersAi.tsx` | LinearGradient, FlatList, KeyboardAvoidingView | yes |
| `components/WhispersAiLauncher.tsx` | LinearGradient | — |
| `components/WordWall.tsx` | composed/static or logic | — |
| `components/auth/PasswordStrength.tsx` | composed/static or logic | — |
| `components/calls/CallSessionProvider.tsx` | composed/static or logic | yes |
| `components/calls/InCallPill.tsx` | composed/static or logic | — |
| `components/calls/InCallSheet.tsx` | LinearGradient | — |
| `components/chat/EmojiPanel.tsx` | FlatList, ScrollView | — |
| `components/chat/MediaPicker.tsx` | composed/static or logic | — |
| `components/chat/MessageActionMenu.tsx` | BlurView, ScrollView | yes |
| `components/chat/MyStickersPanel.tsx` | LinearGradient, FlatList, ScrollView | — |
| `components/chat/PhotoSendPreview.tsx` | BlurView | yes |
| `components/chat/PhotoViewer.tsx` | composed/static or logic | yes |
| `components/chat/StickerPanel.tsx` | FlatList, ScrollView | — |
| `components/discover/DiscoverAmbient.tsx` | composed/static or logic | — |
| `components/discover/SoftGlow.tsx` | composed/static or logic | — |
| `components/feed/FeedAnalyticsSheet.tsx` | Sheet | — |
| `components/feed/FeedAvatar.tsx` | composed/static or logic | — |
| `components/feed/FeedCard.tsx` | BlurView, LinearGradient | — |
| `components/feed/FeedDiscovery.tsx` | LinearGradient | — |
| `components/feed/FeedDrawer.tsx` | ScrollView | — |
| `components/feed/FeedDrawerButton.tsx` | composed/static or logic | — |
| `components/feed/FeedPostMenuSheet.tsx` | Sheet | — |
| `components/feed/FeedQuestionSparks.tsx` | composed/static or logic | — |
| `components/feed/HomeWindow.tsx` | BlurView, LinearGradient, ScrollView | yes |
| `components/feed/PhotoWhisper.tsx` | composed/static or logic | yes |
| `components/feed/Poll.tsx` | composed/static or logic | — |
| `components/feed/PostHighlight.tsx` | composed/static or logic | — |
| `components/feed/cssPaint.tsx` | LinearGradient | — |
| `components/feed/drawerPrimitives.tsx` | composed/static or logic | — |
| `components/feed/drawerTokens.ts` | composed/static or logic | — |
| `components/feed/textLayout.tsx` | composed/static or logic | — |
| `components/friends/FriendRequestsCard.tsx` | LinearGradient | — |
| `components/friends/OnlineNowRail.tsx` | ScrollView | — |
| `components/glass/GlassSurface.tsx` | GlassSurface, BlurView | — |
| `components/glass/index.tsx` | composed/static or logic | — |
| `components/glass/tokens.ts` | composed/static or logic | — |
| `components/home/AppHomeDetails.tsx` | LinearGradient, ScrollView | — |
| `components/home/AppHomePostCard.tsx` | composed/static or logic | — |
| `components/home/AppHomeRail.tsx` | composed/static or logic | — |
| `components/home/GlanceStats.tsx` | composed/static or logic | — |
| `components/home/HomeHero.tsx` | LinearGradient | — |
| `components/home/StreakChip.tsx` | Sheet, LinearGradient | — |
| `components/home/WhisperLinkCard.tsx` | LinearGradient | — |
| `components/home/index.ts` | composed/static or logic | — |
| `components/icons/Lucide.tsx` | composed/static or logic | — |
| `components/profile/CoverBanner.tsx` | LinearGradient | — |
| `components/profile/ProfileTabBar.tsx` | composed/static or logic | — |
| `components/profile/StatRow.tsx` | BlurView | — |
| `components/ui/AuthBackground.tsx` | LinearGradient | — |
| `components/ui/AuthBrand.tsx` | LinearGradient | — |
| `components/ui/AuthButton.tsx` | LinearGradient | — |
| `components/ui/AuthGlass.tsx` | composed/static or logic | — |
| `components/ui/AuthParts.tsx` | composed/static or logic | — |
| `components/ui/BackButton.tsx` | composed/static or logic | — |
| `components/ui/BeforeYouWhisperModal.tsx` | LinearGradient, ScrollView | yes |
| `components/ui/EdgeGlow.tsx` | GlassCard, LinearGradient | — |
| `components/ui/EnterFade.tsx` | composed/static or logic | — |
| `components/ui/GlassCard.tsx` | GlassSurface, GlassCard | — |
| `components/ui/GlowInput.tsx` | BlurView | — |
| `components/ui/GoogleMark.tsx` | composed/static or logic | — |
| `components/ui/Shimmer.tsx` | LinearGradient | — |
| `components/ui/SparkTextInput.tsx` | composed/static or logic | — |
| `components/ui/index.ts` | composed/static or logic | — |
| `components/ui/tokens.ts` | composed/static or logic | — |
| `components/ui/useReducedMotion.ts` | composed/static or logic | — |
| `screens/feed/PublicFeedScreen.tsx` | BlurView, Sheet, LinearGradient, FlatList, ScrollView | — |
| `screens/profile/AccountOptionsSheet.tsx` | Sheet, LinearGradient | — |
| `screens/profile/ProfileScreen.tsx` | BlurView, Sheet, LinearGradient, FlatList | — |
| `screens/profile/VerificationSheet.tsx` | Sheet, LinearGradient | — |
