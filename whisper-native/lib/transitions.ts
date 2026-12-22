/**
 * WHISPER NATIVE — Global Transition System
 *
 * One file controls every navigation animation in the app.
 * Two transition types only:
 *   PUSH  — standard page push (slide from right, 220ms)
 *   MODAL — bottom sheet presentation (slide from bottom, 180ms)
 *
 * The durations are tuned to feel native on both iOS and Android:
 * - 220ms matches iOS UIKit's default push duration
 * - 180ms matches iOS modal sheet presentation
 * - Both use the native driver via react-native-screens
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
 * for why the system predictive animation stays pinned off). The same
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

/** Feed rows and filter rails own horizontal gestures. Keep native edge-back
 * rather than letting a full-screen pop compete with those controls. */
export const PUBLIC_FEED_TRANSITION = { ...PUSH_TRANSITION, fullScreenGestureEnabled: false } as const;

/**
 * Modals dismiss along their presentation axis on iOS (the native sheet
 * drag). On Android the JS edge layer (SwipeBackScreen) gives them the
 * same horizontal edge swipe-back as pushed screens — coin store and
 * settings included — while the remaining vertical/horizontal content
 * gestures stay with the content.
 */
export const MODAL_TRANSITION = {
  presentation: "modal",
  animation: "slide_from_bottom",
  animationDuration: 180,
  gestureEnabled: true,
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
