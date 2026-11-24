# Shared spring motion: web and native

This animation-only change introduces shared snappy, sheet, gentle and morph presets. Existing queries, payment verification, mutations and navigation destinations are preserved. Before editing, an AST inventory read 368 relevant modules (134,617 lines), covering 1,575 interactive sites, 226 overlay uses and 215 motion calls. The mechanical changes route existing controls through shared motion primitives rather than changing their handlers.

## Architecture and deliberate adaptations

- Native controls use a single Reanimated press host. It preserves function styles, refs, hold gestures and event ordering without inserting a layout wrapper. Tabs and likes have separate spring feedback. Reanimated's style-flattening behavior is covered by the host regression test.
- Web delegated pointer/keyboard feedback uses precomputed physical spring frames through WAAPI's independent scale property, avoiding per-frame React work and preserving existing transforms. Framer Motion handles surfaces and their retained exits.
- Anchored native popups measure their trigger on the UI thread and morph with transforms. Web popups measure the initiating element and use explicit FLIP controls so their first frame actually starts at that rectangle. Both reverse on dismissal. Unique layoutId strings alone do not reliably provide this when a trigger remains mounted.
- Genuine native bottom sheets use @gorhom/bottom-sheet with a drag handle, spring snap-back, dynamic sizing, backdrop dismissal and keyboard ownership. They dismiss downward, which preserves the expected sheet gesture, rather than flying back into a toolbar. Confirmation/page popups use the retained morph presentation.
- Modal content stays mounted until the exit completes, becomes inaccessible/inert immediately when closing, and guards stale completion callbacks during rapid reopening. Native closing overlays settle when the app backgrounds so an invisible window cannot strand touches.
- Reanimated 4 uses normalized energy thresholds; the tokens include these as well as the requested legacy rest thresholds. This avoids a long invisible settling tail. Spring retargeting preserves velocity; unmount cleanup cancels work.
- The existing chat emoji keyboard accessory keeps its UI-thread height animation because it participates in composer/keyboard layout. Replacing it with a detached sheet would change that interaction. OS keyboard synchronization, recording meters, spinners, timed ceremonies and the drawer recovery watchdog remain intact; presentation-delay hacks were removed from the migrated popup lifetimes.
- Incoming calls retain the existing native window fade needed for Android first-frame safety, with a spring-driven content entrance. Stack push/pop transitions and navigation routes are unchanged.
- Feed entrances are limited to the first eight initial items, staggered by 55ms, and are not replayed by refresh or virtualization. Poll fills use scaleX, successful tips get a bounded four-coin burst, and existing toast delivery gets a spring/swipe presentation without changing notification routing.
- Native reduce-motion subscriptions are shared. Web respects prefers-reduced-motion. Reduced motion uses opacity rather than displacement/scale. Native animation work runs on the UI thread; web press playback does not perform JS work per animation frame.

## Validation

- Native `npx tsc --noEmit`.
- Eleven native motion regression tests, including function styles, holds, disabled controls, rapid reopening, accessibility, shared reduced-motion listeners, first-feed recycling, conditional overlay exits and Gorhom dismissal/keyboard behavior.
- Four source contract tests for centralized presets, native press coverage and popup lifetimes.
- Chromium checks against the real web primitives: press feedback, measured origin entrance/reverse exit, focus restoration, like feedback, focused input and reduced motion; no runtime page errors.
- Focused Android Metro export covering home/feed/profile/chat/calls/auth/payment overlays and AI surfaces.
- Existing payment regression suite; no live transaction was created. AST comparison checks query/mutation/payment calls and native stack declarations against the baseline.
- Android clean prebuild completed with `CI=1 npx expo prebuild --platform android --clean --no-install`. Local production public environment variables were absent, so these generated files are not a production APK and are excluded from the PR.
- Web source TypeScript and focused motion ESLint checks pass. Full generated Next route validation still reports pre-existing route contracts: the inbox page exports chatListTime and public-feed's page accepts custom props. This animation change deliberately does not alter those routes. A full production web build is not claimed as passing.

Physical release-device performance is NOT verified here. There is no attached Android/iOS device. UI-thread architecture and browser tests do not prove 60fps on the Tecno Spark 40, nor do they establish that previous crashes are fixed.

## Reproduce

```sh
node tests/spring-contract.test.mjs
cd whisper-native
npx tsc --noEmit
node tests/spring-motion.test.cjs
```

For browser verification on a disposable local test checkout, copy `tests/fixtures/SpringMotionPreview.tsx` to `app/spring-preview/page.tsx`, run Next with webpack on port 3101, then run `node tests/spring-web.browser.cjs`. Set PLAYWRIGHT_MODULE/CHROMIUM_PATH if those dependencies are installed outside the project. The test's CSP bypass is only for development webpack evaluation, not a production policy change. Remove the temporary route afterward.

## Native release and device acceptance

A new APK baseline is required by the repository's native-input OTA guard because the dependency/lockfile changed. Use the existing EAS production environment, not dummy/local test variables:

```sh
cd whisper-native
npx expo prebuild --clean
npx eas-cli build --platform android --profile production
```

Install that APK before relying on subsequent production OTAs. Do not merge expecting this dependency change to reach an older APK through the guard.

On a physical mid-range release device, exercise press-and-hold recording, swipe reply, text entry in sheets, nested/rapid popup reopening, canceled gestures, call arrival during another screen, app background/foreground during an exit, tab switching, likes, polls and first-feed refresh. Confirm no invisible touch-blocking overlay remains. Verify TalkBack/VoiceOver and reduced motion. Capture release frame timing with Perfetto or `adb shell dumpsys gfxinfo <package> framestats`; the development performance monitor is supplementary and is not proof of release 60fps. Check native logs for Reanimated warnings. Production payment and notification flows need their normal release smoke checks; their data paths were not changed.

## Complete changed-file manifest

- `app/admin/verifications/page.tsx`
- `app/chat/[conversationId]/page.tsx`
- `app/coins/page.tsx`
- `app/games/page.tsx`
- `app/globals.css`
- `app/layout.tsx`
- `app/people/[profileId]/ClientPage.tsx`
- `app/profile/page.tsx`
- `app/public-feed/page.tsx`
- `components/AnalyticsCard.tsx`
- `components/AnimatedHeading.tsx`
- `components/AnnouncementPrompt.tsx`
- `components/Button.tsx`
- `components/ConfirmDialog.tsx`
- `components/DailyWhisperCard.tsx`
- `components/EditProfileModal.tsx`
- `components/Features.tsx`
- `components/GlobalSpringMotion.tsx`
- `components/Hero.tsx`
- `components/LiveActivityStrip.tsx`
- `components/Modal.tsx`
- `components/Navbar.tsx`
- `components/NotificationBell.tsx`
- `components/OfflineHandler.tsx`
- `components/PhoneMockup.tsx`
- `components/ProfileCard.tsx`
- `components/SocialFollowPrompt.tsx`
- `components/StreakChip.tsx`
- `components/StreakRewardDialog.tsx`
- `components/ToastProvider.tsx`
- `components/WebsitePreview.tsx`
- `components/admin/AdminShell.tsx`
- `components/admin/AnnouncementEditor.tsx`
- `components/admin/BanUserDialog.tsx`
- `components/admin/ResetPasswordDialog.tsx`
- `components/admin/TempPasswordDialog.tsx`
- `components/ai/WhispersAiAssistant.tsx`
- `components/auth/ComingSoonGate.tsx`
- `components/calls/CallSessionProvider.tsx`
- `components/calls/InCallPill.tsx`
- `components/calls/InCallSheet.tsx`
- `components/chat/AnimatedEmoji.tsx`
- `components/chat/ConnectionCeremony.tsx`
- `components/chat/EncryptionInfoModal.tsx`
- `components/chat/MediaPicker.tsx`
- `components/chat/MyStickersPanel.tsx`
- `components/chat/VoiceNotePreview.tsx`
- `components/chat/VoiceRecorder.tsx`
- `components/dashboard/AnonymousLinkHero.tsx`
- `components/dashboard/PublicFeedPreview.tsx`
- `components/dashboard/WhisperPhoneMockup.tsx`
- `components/feed/FeedAnalyticsSheet.tsx`
- `components/feed/FeedComposerSheet.tsx`
- `components/feed/FeedDiscovery.tsx`
- `components/feed/FeedFab.tsx`
- `components/feed/FeedPoll.tsx`
- `components/feed/FeedPostCard.tsx`
- `components/feed/FeedPostMenu.tsx`
- `components/feed/FeedReportSheet.tsx`
- `components/feed/FeedRepostSheet.tsx`
- `components/feed/FeedShareSheet.tsx`
- `components/feed/FirstFeedEntrance.tsx`
- `components/feed/SignUpGate.tsx`
- `components/friends/FindMatchSection.tsx`
- `components/friends/FriendActionSheet.tsx`
- `components/friends/FriendRequestsCard.tsx`
- `components/friends/OnlineNowRail.tsx`
- `components/friends/SectionHeader.tsx`
- `components/hint/HintUnlockCeremony.tsx`
- `components/home/BentoCard.tsx`
- `components/home/MiniViz.tsx`
- `components/inbox/InboxChatMenu.tsx`
- `components/membership/PremiumExpirationReminder.tsx`
- `components/profile/ProfileOptionsSheet.tsx`
- `components/profile/SendWhisperSheet.tsx`
- `components/ui/AvatarCircles.tsx`
- `components/ui/EmptyState.tsx`
- `components/ui/TiltCard.tsx`
- `components/verification/VerificationModal.tsx`
- `components/wallet/BubbleStylePicker.tsx`
- `components/wallet/CoinMembershipPlans.tsx`
- `components/wallet/TransferCoinsModal.tsx`
- `components/wallet/TransferReceiptModal.tsx`
- `components/wallet/WalletReceiptModal.tsx`
- `docs/spring-motion-audit.md`
- `lib/motion.ts`
- `lib/springOrigin.ts`
- `lib/springs.ts`
- `tests/fixtures/SpringMotionPreview.tsx`
- `tests/spring-contract.test.mjs`
- `tests/spring-web.browser.cjs`
- `whisper-native/app/(auth)/login.tsx`
- `whisper-native/app/(auth)/onboarding.tsx`
- `whisper-native/app/(auth)/signup.tsx`
- `whisper-native/app/(tabs)/_layout.tsx`
- `whisper-native/app/(tabs)/discover.tsx`
- `whisper-native/app/(tabs)/dms.tsx`
- `whisper-native/app/(tabs)/feed.tsx`
- `whisper-native/app/(tabs)/notifications.tsx`
- `whisper-native/app/+not-found.tsx`
- `whisper-native/app/_layout.tsx`
- `whisper-native/app/activity-log.tsx`
- `whisper-native/app/analytics.tsx`
- `whisper-native/app/appearance.tsx`
- `whisper-native/app/banned.tsx`
- `whisper-native/app/blocklist.tsx`
- `whisper-native/app/change-password.tsx`
- `whisper-native/app/coin-history.tsx`
- `whisper-native/app/coins.tsx`
- `whisper-native/app/complete-profile.tsx`
- `whisper-native/app/conversation.tsx`
- `whisper-native/app/create-whisper.tsx`
- `whisper-native/app/creator.tsx`
- `whisper-native/app/favorites.tsx`
- `whisper-native/app/feed-search.tsx`
- `whisper-native/app/feedback.tsx`
- `whisper-native/app/forgot-password.tsx`
- `whisper-native/app/friends.tsx`
- `whisper-native/app/games.tsx`
- `whisper-native/app/help.tsx`
- `whisper-native/app/legal.tsx`
- `whisper-native/app/notification-sounds.tsx`
- `whisper-native/app/saved.tsx`
- `whisper-native/app/settings.tsx`
- `whisper-native/app/support.tsx`
- `whisper-native/app/topic/[topic].tsx`
- `whisper-native/app/u/[username].tsx`
- `whisper-native/app/verification.tsx`
- `whisper-native/app/whisper-detail.tsx`
- `whisper-native/components/AiPostSources.tsx`
- `whisper-native/components/AnnouncementPrompt.tsx`
- `whisper-native/components/Background.tsx`
- `whisper-native/components/BackgroundPresencePrompt.tsx`
- `whisper-native/components/BootSplash.tsx`
- `whisper-native/components/CoinBurst.tsx`
- `whisper-native/components/CoinReceiptSheet.tsx`
- `whisper-native/components/CoinTipSheet.tsx`
- `whisper-native/components/ComingSoonScreen.tsx`
- `whisper-native/components/ConnectionCeremony.tsx`
- `whisper-native/components/FabButton.tsx`
- `whisper-native/components/FirstFeedEntrance.tsx`
- `whisper-native/components/GradientButton.tsx`
- `whisper-native/components/LiveWaveform.tsx`
- `whisper-native/components/MorphSheet.tsx`
- `whisper-native/components/PushDeliveryStatus.tsx`
- `whisper-native/components/RouteErrorBoundary.tsx`
- `whisper-native/components/Screen.tsx`
- `whisper-native/components/ShareMessageCard.tsx`
- `whisper-native/components/Sheet.tsx`
- `whisper-native/components/SignInPrompt.tsx`
- `whisper-native/components/SocialFollowPrompt.tsx`
- `whisper-native/components/SpringModal.tsx`
- `whisper-native/components/SpringPressable.tsx`
- `whisper-native/components/SpringScreen.tsx`
- `whisper-native/components/TabIcon.tsx`
- `whisper-native/components/TermsModal.tsx`
- `whisper-native/components/Toggle.tsx`
- `whisper-native/components/TransferCoinsSheet.tsx`
- `whisper-native/components/UpdateReadyPrompt.tsx`
- `whisper-native/components/VoiceNotePlayer.tsx`
- `whisper-native/components/VoiceRecorderPanel.tsx`
- `whisper-native/components/WebsitePreview.tsx`
- `whisper-native/components/WhisperCard.tsx`
- `whisper-native/components/WhispersAi.tsx`
- `whisper-native/components/WhispersAiLauncher.tsx`
- `whisper-native/components/WordWall.tsx`
- `whisper-native/components/calls/CallSessionProvider.tsx`
- `whisper-native/components/calls/InCallPill.tsx`
- `whisper-native/components/calls/InCallSheet.tsx`
- `whisper-native/components/chat/AnimatedEmoji.tsx`
- `whisper-native/components/chat/ChatPrivacyNotice.tsx`
- `whisper-native/components/chat/ChatProfilePage.tsx`
- `whisper-native/components/chat/EmojiPanel.tsx`
- `whisper-native/components/chat/MediaPicker.tsx`
- `whisper-native/components/chat/MessageActionMenu.tsx`
- `whisper-native/components/chat/MessageMotion.tsx`
- `whisper-native/components/chat/MyStickersPanel.tsx`
- `whisper-native/components/chat/PhotoSendPreview.tsx`
- `whisper-native/components/chat/PhotoViewer.tsx`
- `whisper-native/components/chat/ScreenEffectOverlay.tsx`
- `whisper-native/components/chat/StickerPanel.tsx`
- `whisper-native/components/coins/BubbleStyleShelf.tsx`
- `whisper-native/components/coins/CoinActionRail.tsx`
- `whisper-native/components/coins/CoinHistoryList.tsx`
- `whisper-native/components/coins/CoinMembershipPlans.tsx`
- `whisper-native/components/coins/CoinMembershipStatus.tsx`
- `whisper-native/components/coins/CoinPill.tsx`
- `whisper-native/components/coins/CoinPremiumCard.tsx`
- `whisper-native/components/coins/CoinUnlockGrid.tsx`
- `whisper-native/components/feed/FeedAnalyticsSheet.tsx`
- `whisper-native/components/feed/FeedCard.tsx`
- `whisper-native/components/feed/FeedDrawer.tsx`
- `whisper-native/components/feed/FeedInteractionsSheet.tsx`
- `whisper-native/components/feed/FeedPostMenuSheet.tsx`
- `whisper-native/components/feed/FeedRepostMenu.tsx`
- `whisper-native/components/feed/FeedShareSheet.tsx`
- `whisper-native/components/feed/HomeWindow.tsx`
- `whisper-native/components/feed/PhotoContextMenu.tsx`
- `whisper-native/components/feed/PhotoWhisper.tsx`
- `whisper-native/components/feed/Poll.tsx`
- `whisper-native/components/feed/PostHighlight.tsx`
- `whisper-native/components/feed/WhoToFollowModule.tsx`
- `whisper-native/components/feed/ZoomablePhoto.tsx`
- `whisper-native/components/feed/drawerPrimitives.tsx`
- `whisper-native/components/friends/FriendRequestsCard.tsx`
- `whisper-native/components/friends/OnlineNowRail.tsx`
- `whisper-native/components/hint/HintUnlockCeremony.tsx`
- `whisper-native/components/home/AnonymousLinkHero.tsx`
- `whisper-native/components/home/AppHomeDetails.tsx`
- `whisper-native/components/home/AppHomePostCard.tsx`
- `whisper-native/components/home/HomeHero.tsx`
- `whisper-native/components/home/HomePeopleRail.tsx`
- `whisper-native/components/home/ProfileNudgeCard.tsx`
- `whisper-native/components/home/PublicFeedComposeBar.tsx`
- `whisper-native/components/home/StreakChip.tsx`
- `whisper-native/components/home/WhisperLinkCard.tsx`
- `whisper-native/components/membership/AnimatedDisclosure.tsx`
- `whisper-native/components/membership/PremiumExpirationReminder.tsx`
- `whisper-native/components/membership/VerificationCenter.tsx`
- `whisper-native/components/navigation/TabPressTarget.tsx`
- `whisper-native/components/profile/CoverBanner.tsx`
- `whisper-native/components/profile/ProfileTabBar.tsx`
- `whisper-native/components/profile/ProfileWalletCard.tsx`
- `whisper-native/components/profile/StatRow.tsx`
- `whisper-native/components/ui/AuthButton.tsx`
- `whisper-native/components/ui/AuthParts.tsx`
- `whisper-native/components/ui/BackButton.tsx`
- `whisper-native/components/ui/BeforeYouWhisperModal.tsx`
- `whisper-native/components/ui/CountryPickerSheet.tsx`
- `whisper-native/components/ui/GlowInput.tsx`
- `whisper-native/components/ui/useReducedMotion.ts`
- `whisper-native/lib/feedDrawerMotion.ts`
- `whisper-native/lib/motionOrigin.ts`
- `whisper-native/lib/popupAnim.ts`
- `whisper-native/lib/reducedMotion.ts`
- `whisper-native/lib/springs.ts`
- `whisper-native/lib/theme.ts`
- `whisper-native/lib/toast.tsx`
- `whisper-native/lib/useVoiceRecorder.ts`
- `whisper-native/package-lock.json`
- `whisper-native/package.json`
- `whisper-native/screens/feed/PublicFeedScreen.tsx`
- `whisper-native/screens/profile/AccountOptionsSheet.tsx`
- `whisper-native/screens/profile/ProfileScreen.tsx`
- `whisper-native/tests/spring-motion.test.cjs`
