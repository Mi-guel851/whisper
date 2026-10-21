import { NativeModules, Platform, TurboModuleRegistry } from "react-native";
import * as Device from "expo-device";

type BackgroundRemoverModule = typeof import("@jacobjmc/react-native-background-remover");

/**
 * Lazy loader for `@jacobjmc/react-native-background-remover`.
 *
 * Under React Native's New Architecture (`global.__turboModuleProxy != null`),
 * the package's entry point runs `TurboModuleRegistry.getEnforcing('BackgroundRemover')`
 * synchronously at import time, which throws in Expo Go before any screen can
 * mount. Probe non-throwingly first (matching `lib/googleAuth.ts`) so Expo Go
 * previews stay healthy and offer "send the original photo" instead.
 */
function getBackgroundRemoverModule(): BackgroundRemoverModule | null {
  if (Platform.OS === "web") return null;
  try {
    const hasNative =
      Boolean(TurboModuleRegistry.get("BackgroundRemover")) ||
      Boolean((NativeModules as Record<string, unknown>)?.BackgroundRemover);
    if (!hasNative) return null;
    return require("@jacobjmc/react-native-background-remover") as BackgroundRemoverModule;
  } catch {
    return null;
  }
}

/**
 * On-device sticker cutouts — free background removal that never touches a
 * hosted API. ML Kit (Android) and Apple Vision (iOS) do the segmentation on
 * the device; only the finished sticker the user confirms is uploaded, through
 * the ordinary `lib/uploads.ts` path.
 *
 * Platform notes (from @jacobjmc/react-native-background-remover):
 *  - iOS 17+ segments any foreground subject (people, animals, objects);
 *    iOS 15–16 is people-only; iOS < 15 is unsupported.
 *  - the iOS simulator cannot segment — the module logs a warning and returns
 *    the ORIGINAL image URI — so we refuse up front and let the caller offer
 *    "send the original photo" instead. Test on a real iPhone.
 *  - Android (ML Kit) works on emulators and real devices.
 *
 * The input is downscaled first (longest side ≤ 1536px): Vision/MLKit quality
 * is unaffected at that size and a 12MP photo only makes the pass slower.
 */

export type CutoutFailure = {
  ok: false;
  /** Machine-readable category the UI branches on. */
  code: "unsupported" | "no-subject" | "failed";
  /** Friendly, user-facing phrasing — never raw module errors. */
  message: string;
};

export type CutoutResult = { ok: true; uri: string } | CutoutFailure;

/** Longest-side ceiling for the segmentation pass. */
const MAX_PROCESS_EDGE = 1536;

const MESSAGES = {
  expoGo:
    "Background removal needs a Whisper development build — Expo Go doesn't include on-device cutout. You can still send the original photo.",
  simulator:
    "Background removal needs a real iPhone — the iOS simulator can't do it. You can still send the original photo.",
  iosTooOld:
    "Background removal needs iOS 15 or later on this iPhone. You can still send the original photo.",
  noSubject:
    "We couldn't find a subject to cut out of that photo. Try a photo with a clear subject, or send the original instead.",
  failed:
    "Something went wrong while cutting out the background. Try again, or send the original photo instead.",
} as const;

/**
 * Whether this device can run the cutout at all. Checked before the picker so
 * an unsupported device gets a friendly path (send the original) instead of a
 * confusing half-broken sticker.
 */
export function stickerCutoutSupport(): { ok: true } | CutoutFailure {
  if (!getBackgroundRemoverModule()) {
    return { ok: false, code: "unsupported", message: MESSAGES.expoGo };
  }
  if (Platform.OS === "ios") {
    /* The module returns the original image on a simulator with only a
       console warning — refuse here so the user is never told a sticker was
       "cut out" when nothing was removed. */
    if (!Device.isDevice) {
      return { ok: false, code: "unsupported", message: MESSAGES.simulator };
    }
    const major = parseInt(String(Platform.Version), 10);
    if (Number.isFinite(major) && major < 15) {
      return { ok: false, code: "unsupported", message: MESSAGES.iosTooOld };
    }
  }
  return { ok: true };
}

/** Map a thrown module error onto one of the friendly failure categories. */
function mapFailure(error: unknown): CutoutFailure {
  const raw = (error ?? {}) as { code?: number | string; message?: string };
  const numeric =
    typeof raw.code === "number"
      ? raw.code
      : typeof raw.code === "string"
        ? parseInt(raw.code, 10)
        : NaN;
  const message = String(raw.message ?? "");
  if (numeric === 1 || /ios (version|14|too old)/i.test(message)) {
    return { ok: false, code: "unsupported", message: MESSAGES.iosTooOld };
  }
  if (numeric === 2 || /simulator/i.test(message)) {
    return { ok: false, code: "unsupported", message: MESSAGES.simulator };
  }
  if (numeric === 5 || numeric === 9 || /no (people|foreground|subject)/i.test(message)) {
    return { ok: false, code: "no-subject", message: MESSAGES.noSubject };
  }
  /* 3/4/6/7/8 and anything unexpected — a generic retry-or-original path. */
  return { ok: false, code: "failed", message: MESSAGES.failed };
}

/**
 * Best-effort downscale so the segmentation pass gets a phone-sized image
 * rather than a 12MP one. Failure here is fine — the original goes through.
 */
async function downscaleForProcessing(
  uri: string,
  dimensions?: { width: number; height: number }
): Promise<string> {
  try {
    const Manipulator = await import("expo-image-manipulator");
    if (!Manipulator.manipulateAsync) return uri;

    /* Keep the aspect ratio: only the longer side is clamped. */
    let resize: { width?: number; height?: number } | null = null;
    const { width, height } = dimensions ?? {};
    if (typeof width === "number" && typeof height === "number" && width > 0 && height > 0) {
      if (Math.max(width, height) > MAX_PROCESS_EDGE) {
        /* One-sided resize keeps the aspect ratio; the other side follows. */
        resize = width >= height ? { width: MAX_PROCESS_EDGE } : { height: MAX_PROCESS_EDGE };
      }
    }
    if (!resize) return uri;

    const result = await Manipulator.manipulateAsync(uri, [{ resize }], {
      compress: 0.92,
      format: Manipulator.SaveFormat.JPEG,
    } as never);
    return result?.uri ?? uri;
  } catch {
    return uri;
  }
}

/**
 * Cut the foreground subject out of a photo.
 *
 * @returns `{ ok: true, uri }` — the URI of a PNG with transparency — or a
 * friendly failure the UI can act on (retry, or send the original instead).
 * Never throws: the sticker maker must not crash on a bad photo.
 */
export async function removeStickerBackground(
  sourceUri: string,
  dimensions?: { width: number; height: number }
): Promise<CutoutResult> {
  const support = stickerCutoutSupport();
  if (!support.ok) return support;

  const mod = getBackgroundRemoverModule();
  if (!mod) {
    return { ok: false, code: "unsupported", message: MESSAGES.expoGo };
  }

  try {
    const prepared = await downscaleForProcessing(sourceUri, dimensions);
    /* Native async work — the JS/UI thread stays free while Vision or ML Kit
       segments; the caller shows its loading state meanwhile. */
    const cutoutUri = await mod.removeBackground(prepared);
    if (!cutoutUri) {
      return { ok: false, code: "failed", message: MESSAGES.failed };
    }
    return { ok: true, uri: cutoutUri };
  } catch (error) {
    return mapFailure(error);
  }
}
