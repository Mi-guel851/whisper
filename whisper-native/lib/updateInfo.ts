/**
 * WHAT BUNDLE IS ACTUALLY RUNNING — and how to say so in one line.
 *
 * `expo-updates` publishes JS over the air, and the app deliberately downloads
 * on one launch and applies on the next (`fallbackToCacheTimeout: 0`, see
 * `app.json` and `tests/native-ota-updates.test.mjs`). That is the right
 * behaviour — nothing blocks the splash on a download — but it has a cost the
 * app never paid for: a person can publish a fix, feel nothing change, and
 * conclude the fix did not work.
 *
 * That is exactly the 2026-11-18 report ("I merged the PR and ran an OTA and it
 * still shows the old Discover"). The bundle on the phone was the previous one,
 * and there was nowhere in the app to see that.
 *
 * So this file answers the question in a phrase a person can read:
 *
 *   `embedded`            the JS that shipped inside the APK/IPA
 *   `ota 3f9a21c`         an over-the-air bundle, by the first 7 chars of its id
 *
 * `bundleLabel` takes the values as an argument rather than importing
 * `expo-updates` so the formatting stays testable in plain node — the module
 * that feeds it (`components/UpdateReadyPrompt.tsx`) is where the native import
 * lives.
 */

export type BundleSnapshot = {
  /** `Updates.updateId` — null while running the embedded bundle. */
  updateId?: string | null;
  /** `Updates.isEmbeddedLaunch` — true when no update is in play. */
  isEmbedded?: boolean | null;
  /** `Updates.isEnabled` — false in dev clients and in a build without updates. */
  enabled?: boolean | null;
};

/** The seven characters a bundle is known by — long enough not to collide. */
export function shortUpdateId(updateId: string | null | undefined): string | null {
  const id = (updateId ?? "").trim();
  if (id.length < 7) return null;
  return id.slice(0, 7).toLowerCase();
}

/**
 * The one-line description of the running bundle.
 *
 * Anything unknown answers `embedded`: the honest reading of a build that
 * cannot tell you which update it is running is that it is running what it
 * shipped with.
 */
export function bundleLabel(snapshot: BundleSnapshot): string {
  if (snapshot.enabled === false) return "embedded";
  if (snapshot.isEmbedded) return "embedded";
  const short = shortUpdateId(snapshot.updateId);
  return short ? `ota ${short}` : "embedded";
}

/**
 * Should a downloaded-but-not-applied update interrupt the person right now?
 *
 * A launch is not the moment to ask: the app has just painted its first frame,
 * a session is still resolving, and a card over a half-built screen reads as an
 * error. Wait for the app to settle (`DELAY_MS`), and never ask twice in one
 * session — "Later" means later.
 */
export const UPDATE_PROMPT_DELAY_MS = 3500;

/** Do not re-ask more often than this while the app stays open. */
export const UPDATE_RECHECK_MS = 10 * 60_000;
