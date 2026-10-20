/**
 * FOUR REPORTS, FOUR SURFACES — AND THE RULE THAT KEEPS THEM FIXED.
 *
 * 1. "The web app struggles to keep the signup page dark when a user logs out —
 *     a foggy background leftover of the chosen white theme."
 *
 *    The auth shell is an always-dark island (`background: #050208`), but its
 *    word wall and its fade read the PAGE tokens. A light-theme user logging out
 *    therefore got a black screen with a WHITE veil laid over the middle of it
 *    (`rgba(242, 244, 251, …)` at up to 0.6 alpha) and near-invisible words.
 *    That veil is the fog. The shell now declares `data-surface="dark"` so the
 *    whole token set is dark inside it, and the light-theme overrides are gone.
 *
 * 2. "The home dashboard shouldn't use a link background or a coloured overlay —
 *    everything should be plain white like other pages."
 *
 *    A lavender canvas, two ambient blobs, a glow under every card, a translucent
 *    frost film and a "NO NAME / SOMEBODY" word wall behind the greeting. In the
 *    light theme the dashboard is now paper: white surfaces, a hairline border,
 *    one shadow. Scoped to light — the dark dashboard is untouched.
 *
 * 3. "All buttons globally should use the Whisper gradient."
 *
 *    The primary button carried a 40% black scrim over the brand ramp, the
 *    creator CTA used the theme accents instead, the auth CTA repeated the
 *    stops by hand with another angle, and the dashboard CTA ended in fuchsia
 *    (the retired campaign ramp). One ramp, one primary button.
 *
 * 4. "Continue with Google shouldn't automatically log the last used Gmail in."
 *
 *    Web: `prompt=select_account` on the OAuth call. Native: the cached Google
 *    account is cleared before the picker opens, so it has nothing to reuse.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const css = read("app/globals.css");
const webappCss = read("components/webapp/whisper-webapp.css");
const shell = read("components/auth/AuthShell.tsx");
const login = read("app/login/page.tsx");
const signup = read("app/signup/page.tsx");
const nativeGoogle = read("whisper-native/lib/googleAuth.ts");
const nativeTheme = read("whisper-native/lib/theme.ts");
const nativeGradientButton = read("whisper-native/components/GradientButton.tsx");

/* ------------------------------------------------------------------------- *
 *  1. THE AUTH SHELL IS DARK WHATEVER THE PAGE THINKS
 * ------------------------------------------------------------------------- */

/* The declaration that makes `--theme-text`, `--theme-bg` and the glass tokens
   resolve dark inside the shell. Without it the shell is black and its own
   words are painted with the light theme's ink. */
assert.match(
  shell,
  /<main className="auth-shell" data-surface="dark">/,
  "AuthShell must declare itself an always-dark surface"
);

/* `[data-surface="dark"]` has to be a real dark token re-declaration, not just
   a hook that sets the bridge colours. */
assert.match(css, /:root,\s*\n\[data-surface="dark"\] \{\s*\n\s*color-scheme: dark;/);

/* The two light-theme auth overrides were the fog. If either comes back, the
   sign-out screen goes grey again. */
assert.doesNotMatch(
  css,
  /:root\[data-theme="light"\]\s+\.auth-words-fade/,
  "the light-theme auth fade is the white veil that fogged the sign-in screen"
);
assert.doesNotMatch(
  css,
  /:root\[data-theme="light"\]\s+\.auth-words-row/,
  "the auth word wall is always on the dark ground; it has no light variant"
);

/* The shell still paints an opaque dark canvas — the fog must not be "fixed" by
   letting the page show through instead. */
assert.match(css, /\.auth-shell \{[^}]*background: #050208;/s);

/* ------------------------------------------------------------------------- *
 *  2. THE LIGHT DASHBOARD IS PAPER
 * ------------------------------------------------------------------------- */

/* The token reset. Every dashboard surface reads these, so one block flattens
   the canvas, the glow, the film and the frost at once. */
assert.match(css, /:root\[data-theme="light"\] \.dashboard-shell \{/);
for (const token of ["--dash-canvas-a", "--dash-glow-pink", "--dash-card", "--dash-frost"]) {
  assert.ok(
    css.includes(token),
    `the light dashboard reset must cover ${token}`
  );
}
assert.match(
  css,
  /:root\[data-theme="light"\] \.dashboard-shell \{[^}]*--dash-card: #ffffff;/s,
  "light dashboard cards must be opaque white"
);
assert.match(
  css,
  /:root\[data-theme="light"\] \.dashboard-shell \{[^}]*--dash-glow-violet: transparent;/s,
  "no coloured light behind light dashboard cards"
);

/* The welcome card: no gradient stack, no word wall. Both were the "coloured
   overlay" in the report's screenshot. */
assert.match(
  css,
  /:root\[data-theme="light"\] \.dashboard-shell \.dashboard-welcome-card \{[^}]*background-image: none;/s
);
assert.match(
  css,
  /:root\[data-theme="light"\] \.dashboard-word-wall/,
  "the ghosted words behind the greeting must be hidden in the light theme"
);
assert.match(css, /display: none;/, "the word wall rule must actually hide it");

/* Dark is untouched: every flattening rule is scoped to the light theme. */
assert.ok(
  !/^\.dashboard-word-wall \{\s*display: none;/m.test(css),
  "the word wall must not be hidden for the dark dashboard"
);

/* ------------------------------------------------------------------------- *
 *  3. ONE BRAND RAMP FOR EVERY PRIMARY BUTTON
 * ------------------------------------------------------------------------- */

assert.match(css, /--brand-gradient: linear-gradient\(135deg, #22d3ee, #3b82f6, #a855f7\);/);

/* The scrim. Its absence is the fix. */
assert.ok(
  !css.includes("linear-gradient(rgba(7, 9, 18, 0.4)"),
  "the black scrim dulling the brand ramp must not come back (globals.css)"
);
assert.ok(
  !webappCss.includes("linear-gradient(rgba(7, 9, 18, 0.4)"),
  "the black scrim dulling the brand ramp must not come back (webapp css)"
);

assert.match(css, /\.premium-button-primary \{[^}]*background-image: var\(--brand-gradient\);/s);
assert.match(css, /\.creator-btn-primary \{\s*background: var\(--brand-gradient\);/);
assert.match(css, /--auth-submit-bg: var\(--brand-gradient\);/);
assert.match(
  css,
  /:root\[data-theme="light"\] \.dashboard-shell \{[^}]*--dash-cta: var\(--brand-gradient\);/s,
  "the dashboard CTA must be the brand ramp, not the retired fuchsia ramp"
);
assert.ok(
  !css.includes("#c026d3"),
  "no button may be painted with the retired fuchsia ramp stop"
);

/* Native: one ramp, three stops, cyan → blue → purple, and the shared button
   paints with it. */
assert.match(nativeTheme, /BRAND_GRADIENT: BrandGradient = \["#22D3EE", "#3B82F6", "#A855F7"\]/);
assert.match(nativeTheme, /BRAND_GRADIENT_LIGHT: BrandGradient = BRAND_GRADIENT;/);
assert.match(nativeGradientButton, /colors=\{GRADIENT_COLORS\}/);

/* ------------------------------------------------------------------------- *
 *  4. THE GOOGLE BUTTON ALWAYS ASKS WHICH ACCOUNT
 * ------------------------------------------------------------------------- */

for (const [name, page] of [["login", login], ["signup", signup]]) {
  assert.match(
    page,
    /signInWithOAuth\(\{[\s\S]*?queryParams: \{ prompt: "select_account" \}/,
    `${name} must ask Google for the account chooser`
  );
}

/* `signOut()` comes BEFORE `signIn()`; the other order clears the session the
   person just created. */
const signOutAt = nativeGoogle.indexOf("await GoogleSignin.signOut();");
const signInAt = nativeGoogle.indexOf("const response = await GoogleSignin.signIn();");
assert.ok(signOutAt > 0, "native sign-in must clear the cached Google account");
assert.ok(signInAt > 0, "native sign-in must still open the picker");
assert.ok(signOutAt < signInAt, "the cache must be cleared BEFORE the picker opens");

/* Revoking is a different, destructive call — it must not be used to clear a
   session, because it removes Whisper from the person's Google account. */
assert.ok(
  !/GoogleSignin\.revokeAccess\(/.test(nativeGoogle),
  "clearing a session must not revoke the Google grant"
);

/* A failure to clear the cache must not kill the button. */
assert.match(nativeGoogle, /try \{\s*await GoogleSignin\.signOut\(\);\s*\} catch/);

console.log("auth-theme-buttons-and-google: ok");
