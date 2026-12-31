/**
 * WHISPER NATIVE — Global Transition System
 *
 * One file controls every navigation animation in the app.
 *
 *   PUSH  — iOS: native slide from right (220ms, UIKit interactive pop)
 *           Android: native fade (150ms resource animation)
 *   MODAL — native fade (120ms iOS / 150ms Android), plain push presentation
 *           so there is no separate modal window to create on Android
 *
 * WHY ANDROID USES FADE, NOT SLIDE
 *
 * `react-native-screens` v4 ignores `animationDuration` on Android: both
 * `slide_from_right` and `slide_from_bottom` use
 * `@android:integer/config_mediumAnimTime` (400ms on AOSP). A modal
 * `slide_from_bottom` therefore took ~400ms plus native modal-window setup,
 * which is why opening Settings from Profile felt delayed. `rns_fade_in.xml`
 * is 150ms and paints from the first frame — the fastest non-zero native
 * transition available without leaving Expo/EAS. `animation: "none"` is
 * used for tab switches (`TAB_TRANSITION`), which are literally instant.
 *
 * INTERACTIVE SWIPE-BACK, PER PLATFORM
 *
 * iOS: the platform pop is finger-following by construction. PUSH opens it
 * from the screen edge only (`fullScreenGestureEnabled: false`) with
 * `animationMatchesGesture`, so the previous screen parallaxes in under
 * the finger with the native shadow, and a cancelled swipe settles back
 * with UIKit physics. Full-screen swipe-back is deliberately OFF: feed
 * rails, photo carousels, swipeable rows and chat-bubble reactions own
 * horizontal drags everywhere except the edge strip.
 *
 * Android: the classic react-native-screens stack has no gesture of its
 * own (`gestureEnabled` is iOS-only there, and its Android predictive-back
 * progress support lands in react-native-screens v5 — see lib/swipeBack.ts
 * for the Phase B system predictive animation and its QA gate). The same
 * edge behaviour is provided in JS by components/SwipeBackScreen.tsx,
 * which mounts around every screen this file leaves gesture-enabled and
 * mirrors these thresholds. Keep the two in step: a screen that sets
 * `gestureEnabled: false` here must also be excluded from the JS layer
 * (lib/swipeBack.ts SWIPE_BACK_EXCLUDED_ROUTES), and vice versa.
 */

export const PUSH_TRANSITION = {
  animation: "slide_from_right",
  animationDuration: 220,
  gestureEnabled: true,
  animationMatchesGesture: true,
  fullScreenGestureEnabled: false,
} as const;

/** Android's native fade (150ms) instead of the 400ms resource slide. */
export const FAST_ANDROID_PUSH_TRANSITION = {
  animation: "fade",
  gestureEnabled: true,
  animationMatchesGesture: true,
  fullScreenGestureEnabled: false,
} as const;

/** Feed rows and filter rails own horizontal gestures. Keep native edge-back
 * rather than letting a full-screen pop compete with those controls. */
export const PUBLIC_FEED_TRANSITION = { ...PUSH_TRANSITION, fullScreenGestureEnabled: false } as const;

/**
 * Fast modal presentation — native cross-fade on a plain push, no separate
 * modal window. Swipe-down-to-dismiss lives in components/SwipeDownDismiss.tsx
 * and Android edge swipe-back in components/SwipeBackScreen.tsx.
 */
export const MODAL_TRANSITION = {
  animation: "fade",
  animationDuration: 120,
  gestureEnabled: true,
  fullScreenGestureEnabled: false,
} as const;

export const FADE_TRANSITION = {
  animation: "fade",
  animationDuration: 120,
  gestureEnabled: false,
} as const;

/** Auth and protected screens that must not be swiped back */
export const PROTECTED_TRANSITION = {
  animation: "fade",
  animationDuration: 120,
  gestureEnabled: false,
  headerBackVisible: false,
} as const;

/** Tab switches stay instantaneous; centralize the deliberate no-motion policy. */
export const TAB_TRANSITION = {
  animation: "none",
} as const;
