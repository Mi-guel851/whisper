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

/* Single source: shared/appLinks.js — the same file the web AASA/assetlinks
   generator and the Capacitor manifest guard test read. Claimed set is
   X-style narrow: ONLY /post/ /chat/ /call/ (shared content with a real
   native screen). /u/<name>, /public-feed and /notifications stay on the
   web when tapped in a browser; the web smart banner offers the app there.
   Trade-off: on Android a verified link also intercepts a browser
   full-page navigation to a claimed path — inherent to App Links; web
   in-app navigation therefore uses the SPA router for claimed paths. */
const shared = require("../../shared/appLinks.js");

/** The canonical public host. Must match shared/publicOrigins.ts. */
const APP_LINK_HOST = shared.host;

const APP_LINK_PATHS = shared.claimedPathPrefixes.map((value) => ({ value, exact: false }));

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
