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
 */

export const PUSH_TRANSITION = {
  animation: "slide_from_right",
  animationDuration: 220,
  gestureEnabled: true,
  animationMatchesGesture: true,
  fullScreenGestureEnabled: true,
} as const;

/** Feed rows and filter rails own horizontal gestures. Keep native edge-back
 * rather than letting a full-screen pop compete with those controls. */
export const PUBLIC_FEED_TRANSITION = { ...PUSH_TRANSITION, fullScreenGestureEnabled: false } as const;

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

