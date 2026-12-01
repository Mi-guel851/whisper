/**
 * THE ANDROID APP-LINK FILTER, AS A PURE FUNCTION.
 *
 * Kept free of `expo/config-plugins` imports so it can be unit-tested without a
 * native toolchain (tests/app-links.test.mjs). `withWhisperAppLinks.js` is the
 * thin prebuild wrapper that applies it.
 *
 * Host and paths are the contract with the website:
 *   https://whi-sper.me/.well-known/assetlinks.json   (package + SHA-256)
 *   shared/publicOrigins.ts                           (the host itself)
 * If the two disagree, verification fails silently and links open the browser.
 */

/** The canonical public host. Must match shared/publicOrigins.ts. */
const APP_LINK_HOST = "whi-sper.me";

/**
 * Paths the NATIVE APP can actually render. `exact` entries use
 * `android:path`, everything else `android:pathPrefix`. Every other URL stays
 * in the browser — a host-wide filter would hijack the marketing page, the help
 * centre, the legal pages and every future web route.
 *
 * WHY `/post/<id>` IS CLAIMED
 *
 *   A shared post used to open the website even on a phone with the app
 *   installed. The app does have a screen for it — `app/whisper-detail.tsx`,
 *   the same one a notification tap opens — so the link now resolves to
 *   `app/post/[id].tsx`, which forwards there. Claiming it without a route
 *   would have been the bug this file used to guard against; the route and
 *   `app/+native-intent.ts` (which turns the https URL into a router path) are
 *   what make the claim true.
 *
 * WHY `/u/<username>` IS STILL NOT CLAIMED
 *
 *   The anonymous-message page is a website-only surface by design: guests
 *   compose and send there, and the app has no username compose screen. The
 *   app's `/u/[username]` route is a bridge that hands the URL to the browser —
 *   claiming the link would open the app, and the app would then ask the system
 *   to open the same verified link again.
 *
 * The committed Capacitor shell (android/app/src/main/AndroidManifest.xml) can
 * also claim `/u/` because it renders the website itself in a WebView.
 */
const APP_LINK_PATHS = [
  { value: "/public-feed", exact: true },
  { value: "/post/", exact: false },
  { value: "/chat/", exact: false },
  { value: "/call/", exact: false },
];

const ACTION_VIEW = "android.intent.action.VIEW";
const CATEGORY_DEFAULT = "android.intent.category.DEFAULT";
const CATEGORY_BROWSABLE = "android.intent.category.BROWSABLE";

function dataElementFor(entry) {
  return {
    $: {
      "android:scheme": "https",
      "android:host": APP_LINK_HOST,
      ...(entry.exact
        ? { "android:path": entry.value }
        : { "android:pathPrefix": entry.value }),
    },
  };
}

/** One filter; each path is its own fully-specified <data> element. */
function appLinkFilter() {
  return {
    $: { "android:autoVerify": "true" },
    action: [{ $: { "android:name": ACTION_VIEW } }],
    category: [
      { $: { "android:name": CATEGORY_DEFAULT } },
      { $: { "android:name": CATEGORY_BROWSABLE } },
    ],
    data: APP_LINK_PATHS.map(dataElementFor),
  };
}

/** Is this an app-link filter this plugin owns (so a rebuild replaces, not stacks)? */
function isOwnedFilter(filter) {
  const data = filter?.data ?? [];
  return data.some((entry) => entry?.$?.["android:host"] === APP_LINK_HOST);
}

/**
 * Apply the filter to an expo-mod config manifest (mutates and returns it).
 */
function applyAppLinkFilters(manifest) {
  const application = manifest?.manifest?.application?.[0];
  if (!application) return manifest;

  const activities = application.activity ?? [];
  /* The launcher activity is the one that handles VIEW intents. Falling back to
     the first activity keeps this working if the template renames it. */
  const launcher =
    activities.find((activity) =>
      (activity?.["intent-filter"] ?? []).some((filter) =>
        (filter?.action ?? []).some(
          (action) => action?.$?.["android:name"] === "android.intent.action.MAIN"
        )
      )
    ) ?? activities[0];
  if (!launcher) return manifest;

  launcher["intent-filter"] = (launcher["intent-filter"] ?? []).filter(
    (filter) => !isOwnedFilter(filter)
  );
  launcher["intent-filter"].push(appLinkFilter());
  return manifest;
}

module.exports = {
  APP_LINK_HOST,
  APP_LINK_PATHS,
  applyAppLinkFilters,
  appLinkFilter,
};
