/**
 * THE AUTH REDESIGN — reference hierarchy, Whisper branding, small logo.
 *
 * The reference screens (Create Account / Sign In / Reset Password) set the
 * arrangement: a top-left back chevron, a small centred brand, a large
 * centred title, pill fields with leading icons, a full-width pill CTA on
 * the brand ramp, an "or continue with" divider, glass secondary pills, a
 * centred footnote, and the consent card with a round check. The logo is
 * sized and minimal — never the large hero lockup. Colours stay Whisper's:
 * the one brand ramp (cyan → blue → purple) on every primary control, the
 * theme-following shell (dark byte-identical to the original room, light
 * ported from the native LIGHT_CHROME), no new palette.
 *
 * This suite pins that arrangement on both clients without locking the
 * auth logic, which the older suites already cover.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const css = read("app/globals.css");
const shell = read("components/auth/AuthShell.tsx");
const login = read("app/login/page.tsx");
const signup = read("app/signup/page.tsx");
const forgot = read("app/forgot-password/page.tsx");
const changePassword = read("app/change-password/page.tsx");
const effects = read("app/requested-effects.css");
const completeProfile = read("app/complete-profile/page.tsx");

const nativeTokens = read("whisper-native/components/ui/tokens.ts");
const nativeBrand = read("whisper-native/components/ui/AuthBrand.tsx");
const nativeButton = read("whisper-native/components/ui/AuthButton.tsx");
const nativeInput = read("whisper-native/components/ui/GlowInput.tsx");
const webInput = css;
const nativeBackground = read("whisper-native/components/ui/AuthBackground.tsx");
const nativeGeometry = read("whisper-native/components/ui/authLayout.ts");
const nativeLogin = read("whisper-native/app/(auth)/login.tsx");
const nativeSignup = read("whisper-native/app/(auth)/signup.tsx");
const nativeForgot = read("whisper-native/app/forgot-password.tsx");

/* ------------------------------------------------------------------ */
/* Web: frameless column, glass fields, pill controls, small brand     */
/* ------------------------------------------------------------------ */

/* No enclosing card: the form floats on the shell, as the reference draws
   it. The conic rim and the dark inner panel are gone. */
assert.doesNotMatch(css, /\.auth-card \{[^}]*conic-gradient/s, "the auth card must not wear the conic rim");
assert.doesNotMatch(css, /\.auth-card-inner \{[^}]*backdrop-filter/s, "the frameless column must not blur a panel");
assert.match(css, /\.auth-card-inner \{[^}]*display: flex;/s, "the auth column stacks its children");

/* 2026-12-30 pages redesign (X + Facebook, Whisper branding): fields are
   SOLID high-contrast rectangles — glass no longer fights readability —
   and the CTA stays a pill. */
assert.match(css, /AUTH PAGES REDESIGN/, "the approved pages redesign is present");
assert.match(css, /\.auth-input-wrap \{[^}]*border-radius: 14px;/s, "auth fields are 14px rounded rectangles, not capsules");
assert.match(css, /\.auth-input-wrap \{[^}]*background: #0b0b10;/s, "dark fields are solid, not glass");
assert.match(css, /\.auth-google \{[^}]*background: #ffffff;/s, "Google is the white door");
assert.match(css, /\.auth-layout \{/, "desktop split layout exists");
assert.match(css, /@media \(min-width: 1024px\) \{[\s\S]*?\.auth-hero \{/, "brand hero panel on desktop");
assert.match(shell, /auth-hero/, "shell renders the desktop brand hero");
assert.match(shell, /Say it/, "hero carries the approved headline");
assert.match(css, /\.auth-input-wrap \{[^}]*min-height: 3\.5rem;/s, "auth fields are 56 tall");
assert.match(css, /\.auth-submit \{[^}]*border-radius: var\(--radius-full\);/s, "the primary CTA is a pill");
assert.match(css, /\.auth-submit \{[^}]*min-height: 3\.5rem;/s, "the primary CTA is 56 tall");
assert.match(css, /--auth-gradient: linear-gradient\(90deg, #06b6d4, #8b5cf6\);/, "auth CTA uses the approved mockup gradient exactly");
assert.match(css, /--auth-submit-bg: var\(--auth-gradient\);/, "the CTA rides the mockup auth ramp, not the app-wide blue-middle brand ramp");
assert.match(css, /\.auth-google \{[^}]*border-radius: var\(--radius-full\);/s, "the Google door is a pill");

/* Persistent labels identify fields even while placeholders are truncated or filled. */
assert.match(css, /\.auth-label \{[^}]*display: block;/s, "field labels remain visible");

/* Brand lockup: mark + wordmark in one row (mockup top bar). */
assert.match(css, /\.auth-brand \{[^}]*flex-direction: row;/s, "the brand is a row lockup");
/* 2026-12-28: the mark is drawn on its own — no gradient tile, no dark inner
   plate — and at 44px it fills the place the 42px tile took without moving the
   wordmark. Still a lockup, never a hero. */
assert.match(css, /\.auth-brand-mark \{[^}]*width: 38px;/s, "the form-column brand mark is 38px");
assert.doesNotMatch(css, /\.auth-brand-mark-inner/, "no dark plate inside the mark");
assert.doesNotMatch(css, /\.auth-brand-mark \{[^}]*background:/s, "and no gradient tile behind it");
assert.match(shell, /auth-brand-mark/, "AuthBrand renders the plain mark");
assert.match(shell, /auth-brand-accent/, "the wordmark carries the reference's split ink");
assert.doesNotMatch(shell, /AuthWordWall/, "the drifting word wall is the public page's backdrop, not an auth one");
assert.doesNotMatch(effects, /\.auth-shell \.auth-card::before/, "no travelling conic rim on the auth screens");
assert.doesNotMatch(shell, /auth-aurora/, "the retired aurora spans are gone from the shell");
assert.match(css, /:root:not\(\[data-theme="light"\]\):not\(\[data-theme="mono"\]\) \.auth-shell,[\s\S]*?background-color: #050508;/, "dark-theme auth ground is all-dark like the mockup (mono keeps its neutral glows)");
assert.match(css, /:root:not\(\[data-theme="light"\]\) \.auth-shell \.auth-waves,[\s\S]*?display: none;/, "dark theme hides the old wash waves/blooms");
assert.match(css, /\.auth-brand-accent \{[^}]*background-image: var\(--auth-gradient-bright\);[^}]*background-clip: text;/s, "wordmark accent clips gradient to text, never a block");
assert.match(shell, /auth-wave-glint/, "a bright dash travels the wire rim");
assert.match(css, /@keyframes auth-wire-travel/, "the wire light moves from one end to the other");
assert.match(shell, /className="auth-waves"/, "the shell paints the reference wave ribbons");
assert.match(shell, /#22d3ee/, "the waves use the brand ramp's own stops");
assert.match(shell, /#a855f7/, "the waves end on the ramp's purple");

/* Consent card with a round check. */
assert.match(css, /\.auth-check \{[^}]*border-radius: var\(--radius-xl\);/s, "consent is a card");
assert.match(css, /\.auth-check input\[type="checkbox"\] \{[^}]*border-radius: var\(--radius-full\);/s, "the consent check is round");
assert.match(signup, /auth-check-icon/, "signup's consent card carries the shield");
assert.match(signup, /Privacy &amp; Terms/, "signup's consent card names Privacy & Terms");
assert.match(signup, /ShieldCheck/, "the shield is the brand's own icon, not an emoji");
assert.match(signup, /className="auth-google"/, "signup's Google door is the white pill");

/* Back chevron: a small circle, top-left, on the screens that have one. */
assert.match(css, /\.auth-back \{[^}]*border-radius: var\(--radius-full\);/s, "the back control is a circle");
assert.match(signup, /auth-back/, "signup has the reference's back chevron");
assert.match(forgot, /auth-back/, "reset has the reference's back chevron");
/* The forced password change is trapped by design: no way back, ever. */
assert.doesNotMatch(changePassword, /auth-back/, "change-password must not gain a back door");
assert.match(changePassword, /AuthBrand/, "change-password still carries the small brand");

/* Reference hierarchy on the three pictured screens. */
assert.match(login, /auth-welcome/, "login's heading is the welcome line, not a second hero title");
assert.match(login, />Welcome back</, "login heading matches the mockup");
assert.doesNotMatch(login, /auth-title/, "login does not add a large title under the wordmark");
assert.match(login, /Continue with Google/, "login's Google door is labelled, not an icon tile");
assert.match(login, /Sign In/, "login's CTA reads Sign In");
assert.match(login, /ArrowRight/, "login's CTA carries the reference arrow");
assert.match(login, /or continue with/, "login's divider names the secondary doors");
assert.match(login, /Recovery Key/, "login surfaces the recovery-key door");
assert.match(login, /Create one/, "login's footnote matches the reference");
assert.match(forgot, /Reset Password/, "reset's title matches the reference");
assert.match(forgot, /Regain access to your account using your Recovery Key\./, "reset's subtitle matches the reference");
assert.match(forgot, /AuthWaveAccent/, "reset carries the reference ribbon between copy and fields");
assert.match(forgot, /AuthBrand/, "reset carries the small brand, not a key badge");
assert.doesNotMatch(forgot, /auth-badge/, "reset drops the badge for the reference hierarchy");
assert.match(completeProfile, /auth-check-icon/, "complete-profile's consent uses the same card");
assert.match(completeProfile, /<AuthShell>/, "complete profile stands on the same glowing shell as login");
assert.match(read("app/setup/page.tsx"), /<AuthShell>/, "choose-username stands on the same shell");
assert.match(read("app/change-password/page.tsx"), /<AuthShell>/, "change-password stands on the same shell");
assert.match(read("components/auth/ComingSoonGate.tsx"), /<AuthShell>/, "the closed-signup gate stands on the same shell");
assert.match(read("app/choose-platform/page.tsx"), /AuthAtmosphere/, "platform choice, including its loading state, uses the glowing ground");
assert.doesNotMatch(read("app/choose-platform/page.tsx"), /bg-\[#050208\]/, "platform choice must not fall back to a plain black field");

/* ------------------------------------------------------------------ */
/* Native: same hierarchy, same pill geometry, same small brand        */
/* ------------------------------------------------------------------ */

assert.match(nativeTokens, /controlHeight: 56/, "native CTAs are 56 tall like the web pills");
assert.match(nativeTokens, /controlRadius: 28/, "native CTAs are pills");
/* The fields are NOT pills any more: both clients draw the Apple-style 14px
   rectangle, with the same 5.5% film and 12% hairline the web field paints. */
assert.match(nativeTokens, /inputRadius: 14/, "native fields are 14px rounded rectangles, like the web");
assert.match(nativeTokens, /inputRest: "#0b0b10"/, "dark fields are solid #0b0b10, like the web redesign");
assert.match(nativeTokens, /backgroundTop: "#050508"/, "dark ground is flat #050508");
assert.match(nativeTokens, /ctaColors: \["#06b6d4", "#8b5cf6"\]/, "native CTA ramp is the mockup gradient exactly");
assert.match(nativeTokens, /accentColors: \["#22d3ee", "#a855f7"\]/, "wordmark ramp is the bright variant");
assert.match(nativeTokens, /cornerGlowTop: "rgba\(14,116,144,0\.28\)"/, "faint cyan corner glow");
assert.match(nativeTokens, /cornerGlowBottom: "rgba\(126,34,206,0\.24\)"/, "faint purple corner glow");
assert.match(nativeTokens, /googleBackground: "#ffffff"/, "native Google door is the white pill");
assert.match(read("whisper-native/components/ui/AuthGlass.tsx"), /light: AUTH\.inputRest/, "native auth fields stay dark even when the phone theme is light");
assert.match(nativeTokens, /inputHairline: "rgba\(255,255,255,0\.16\)"/, "1.5pt 0.16 border defines the solid rectangle");
assert.match(webInput, /\.auth-input-wrap \{[^}]*border-radius: 14px;/s, "and the web draws the same corner");
assert.match(nativeTokens, /markSize: 38/, "the native mark is the redesign 38px ghost");
assert.match(nativeTokens, /wordmarkSize: 21/, "the native wordmark is ~21px extrabold");

/* 2026-12-28: the native compact lockup drops the gradient square and its
   `#0b0716` inner plate, exactly as the web dropped `.auth-brand-mark-inner`.
   The mark itself is the tile now. */
assert.doesNotMatch(nativeBrand, /compactMarkInner|compactMark:/, "the native brand has no bordered square");
assert.match(nativeBrand, /<BrandMark size=\{38\} \/>/, "the native brand draws the 38px mark plainly, in a row");
assert.match(nativeBrand, /flexDirection: "row"/, "brand is a left-aligned row lockup");
assert.match(nativeBrand, /accentColors/, "per rides the bright ramp");
assert.match(nativeBrand, /Whis/, "the native wordmark splits the reference ink");
assert.match(nativeBrand, /AUTH\.textOnAuth/, "the native wordmark rides the chrome's theme-aware ink");
assert.match(nativeBrand, /MaskedView/, "the wordmark accent uses the actual brand gradient, not a flat approximation");
assert.match(nativeButton, /googleSep/, "the native Google pill carries the divider");
assert.match(nativeButton, /chrome\.ctaColors/, "the native CTA rides the mockup ramp on dark");
assert.match(nativeButton, /authPillShadow/, "primary pill carries the violet shadow");
assert.match(nativeButton, /secondaryBorder/, "secondary door is a transparent outline");
assert.doesNotMatch(nativeButton, /#6B7280/, "a disabled native CTA keeps the brand ramp, like .auth-submit:disabled");
assert.match(nativeButton, /inactive && styles\.inactive/, "a disabled native CTA only drops opacity");
assert.match(nativeInput, /hideLabel/, "native fields can be placeholder-only");
assert.doesNotMatch(nativeBackground, /WordWall/, "the native auth shell carries no word wall either");
assert.match(nativeBackground, /chrome\.solid/, "dark ground is the solid redesign material");
assert.match(nativeBackground, /auth-corner-top/, "only a faint cyan corner glow on dark");
assert.match(nativeBackground, /auth-corner-bottom/, "only a faint purple corner glow on dark");
assert.match(nativeGeometry, /\$\{y\(120\)\} C \$\{x\(240\)\}/, "the rim retains the web wire control points");
assert.match(nativeBackground, /strokeWidth=\{1\.6\}/, "the rim line is the web's hairline");
assert.match(nativeBackground, /GLINT_DASH = 110/, "the glint is the web's short dash");
assert.match(nativeBackground, /GLINT_GAP = 1680/, "the glint gap is the web's, scaled into screen pixels");
assert.match(nativeGeometry, /bottom: wire\(n => h - padding - n \* depth \/ 180\)/, "the bottom rim stays inside the safe viewport");
assert.match(nativeBackground, /top: insets\.top, bottom: insets\.bottom/, "both native system bars are outside the decorative viewport");
assert.match(nativeBackground, /overflow: "hidden"/, "the safe viewport clips all rim strokes and glints");
assert.match(nativeBackground, /id=\{rimGradientId\}/, "both rims share the gradient that already paints the top wire");
assert.match(nativeBackground, /d=\{geometry\.bottom\}/, "the bottom rim is a path in that same SVG, not a second view Android can drop");
assert.doesNotMatch(nativeBackground, /svgHeight - lowestPaint/, "subtracting the SVG slack is what hid the bottom rim");
assert.doesNotMatch(nativeBackground, /stroke="#021018"/, "the bottom rim is the web gradient wire, not a dark groove");
assert.doesNotMatch(nativeBackground, /strokeWidth=\{10\}/, "an unblurred 10px halo is the cyan ribbon");
assert.doesNotMatch(nativeBackground, /preserveAspectRatio="none"/, "a stretched viewBox is what fattened the hairline");
assert.doesNotMatch(nativeBackground, /viewBox="0 0 1440 180"/, "the rim is drawn in screen pixels, not a stretched 1440-wide box");
assert.doesNotMatch(nativeBackground, /borderRadius: 220/, "the auth wash is a gradient, not two clipped circles");
assert.match(nativeBackground, /width=\{rimWidth\}/, "the top and bottom rim lights have a real screen width");
assert.match(nativeBackground, /strokeDashoffset/, "the native wire light travels the rim");
assert.match(nativeBackground, /AuthWaveAccent/, "the native shell paints the wave ribbons");
assert.match(nativeBackground, /#22d3ee/, "the native waves use the brand stops");

assert.match(nativeLogin, /title="Welcome back"/, "native login heading matches the web");
assert.match(nativeLogin, /Log in to your Whisper account\./, "native login subtitle matches the web");
assert.doesNotMatch(nativeLogin, /Welcome Back/, "native login does not keep the old hero title");
assert.doesNotMatch(nativeLogin, /<GoogleButton\s+compact/, "native login Google door is the full-width white pill, not an icon tile");
assert.match(nativeLogin, /Sign In/, "native login's CTA reads Sign In");
assert.match(nativeLogin, /arrow-forward/, "native login's CTA carries the arrow");
assert.match(nativeLogin, /or continue with/, "native login's divider matches the web");
assert.match(nativeLogin, /Recovery Key/, "native login surfaces the recovery-key door");
assert.match(nativeLogin, /Create one/, "native login's footnote matches the web");
assert.doesNotMatch(nativeLogin, /GlassCard/, "native login is frameless like the web");
assert.doesNotMatch(nativeSignup, /GlassCard/, "native signup is frameless like the web");
assert.match(nativeSignup, /Privacy & Terms/, "native signup's consent card names Privacy & Terms");
assert.match(nativeSignup, /variant="google"/, "native signup Google door is the white pill");
assert.match(nativeSignup, /Create your account/, "native signup heading matches the web");
assert.match(nativeSignup, /shield-check/, "native signup's consent card carries the web shield");
assert.match(nativeSignup, /consentCheckOn/, "native signup's consent check is round and fills when agreed");
assert.match(read("whisper-native/app/complete-profile.tsx"), /<AuthShell/, "native complete profile uses the same glowing ground");
assert.match(read("whisper-native/app/change-password.tsx"), /<AuthShell/, "native change-password uses the same glowing ground");
assert.match(read("whisper-native/app/(auth)/signup-email.tsx"), /<AuthShell/, "native email signup uses the same glowing ground");
assert.match(nativeForgot, /Reset Password/, "native reset's title matches the web");
assert.match(nativeForgot, /Regain access to your account using your Recovery Key\./, "native reset's subtitle matches the web");
assert.doesNotMatch(nativeForgot, /GlassCard/, "native reset is frameless like the web");
assert.doesNotMatch(read("whisper-native/app/change-password.tsx"), /BackButton/, "native change-password has no back door, matching the web trap");
assert.match(read("whisper-native/components/ui/AuthParts.tsx"), /backCircleSolid/, "the native back control is the redesign solid disc");
assert.match(read("whisper-native/components/ui/AuthParts.tsx"), /AuthSteps/, "step chips exist for forgot-password");
assert.match(read("whisper-native/components/ui/AuthParts.tsx"), /whi-sper\.me\/@/, "link preview shows the username link");
assert.match(read("whisper-native/components/Screen.tsx"), /authGround/, "a native auth Screen cannot flash the light theme behind the wash");
assert.match(read("whisper-native/app/change-password.tsx"), /Change Your Password/, "native change-password uses the web title");
assert.match(read("whisper-native/app/change-password.tsx"), /You must set a new password before continuing/, "native change-password uses the web subtitle");
assert.match(read("whisper-native/app/change-password.tsx"), /Contact support/, "native change-password keeps the support escape");
assert.match(read("whisper-native/app/change-password.tsx"), /Sign out/, "native change-password keeps the sign-out escape");
assert.match(read("whisper-native/app/complete-profile.tsx"), /detailsPage === "credentials" \? "Choose a username and a secure password\." : "Set your country and phone number, then review your privacy choices\."/,
  "native complete-profile gives each setup page its current instructions");
assert.match(read("whisper-native/app/complete-profile.tsx"), /Finish Setup/, "native recovery step uses the web button");
assert.match(read("whisper-native/app/forgot-password.tsx"), /life-buoy/, "native reset's support link carries the web life-buoy");

console.log("auth-redesign: ok");
