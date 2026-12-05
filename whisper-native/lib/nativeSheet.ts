import { Platform } from "react-native";

/**
 * WHERE A SHEET IS RAISED — one honest table instead of a vague "it is native
 * now".
 *
 * There are two ways a panel can appear over the app, and they cost different
 * things:
 *
 *   "native-dialog"  `FormSheet` from `react-native-screens/experimental` — a
 *                    real `BottomSheetBehavior` dialog on Android and
 *                    `UISheetPresentationController` on iOS. Travel, grabber,
 *                    rubber-banding, scrim dismissal and the keyboard inset
 *                    animation are the platform's.
 *   "spring"         one `translateY` spring on the UI thread inside a window
 *                    the app already owns.
 *
 * `native-dialog` is unavailable in this build, and that is not a preference:
 * the experimental form sheet is only registered when RNScreens is compiled
 * with `RNS_GAMMA_ENABLED=1` (see `RNScreens.podspec`), which Expo prebuild
 * does not set. Rendering it would resolve `codegenNativeComponent` for a view
 * manager no one registered, and throw on the first tap. Note that this is
 * about the *component*: a route-level `presentation: "formSheet"` screen is
 * implemented in the stable `Screen`/`ScreenStack` path and needs no flag.
 *
 * WHY A COMPONENT-SHEET KEEPS ITS OWN WINDOW
 *
 * A sheet is raised from inside a screen, and a screen is clipped by its
 * navigator: the tab bar is drawn over every scene in the tab stack, so an
 * in-tree panel on a tab would slide up *underneath* the dock. The web solves
 * this with `createPortal(…, document.body)`; natively the equivalent is a
 * modal window. This is why the sheet keeps a `Modal` but no JS sheet
 * library — the window is load-bearing, the snap-point machinery was not.
 */
export const NATIVE_SHEET_AVAILABLE = false;

export type SheetSurface = "native-dialog" | "spring";

export type SheetFacts = {
  /** The panel is raised by a component, not by the router. */
  inComponent: boolean;
  platform: typeof Platform.OS;
};

/**
 * The one decision this module makes. `inComponent` is always true for the
 * shared `<Sheet>`; it is a parameter so the rule reads the same the day a
 * route-level presenter calls it.
 */
export function sheetSurface(facts: SheetFacts): SheetSurface {
  void facts.platform;
  if (!NATIVE_SHEET_AVAILABLE) return "spring";
  return facts.inComponent ? "native-dialog" : "spring";
}

/** Travel in from the bottom edge, or fade in place for reduced motion. */
export const sheetTravels = (reducedMotion: boolean) => !reducedMotion;
