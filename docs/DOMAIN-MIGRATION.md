# Custom domain migration — `https://whi-sper.me`

**Status:** code complete on `arena/7f9e2847-whisper`; external dashboards still to be configured (checklist below).
**Canonical public origin:** `https://whi-sper.me`
**Legacy origin (kept alive):** `https://whisper-anonymous.vercel.app`
**Hosting:** unchanged — Vercel serves the web app and `/api/*`; Supabase, Cloudinary, Firebase and Expo Updates keep their own endpoints.

> This document is the contract for the migration. Every host decision in the
> code is derived from `shared/publicOrigins.ts`; every rendering decision is
> derived from `lib/siteUrl.ts` (web) and `whisper-native/lib/publicUrls.ts`
> (native). If you change the domain again, those three files and this document
> are the only places that should need to change.

---

## 1. The origins, separated

| # | Concept | Variable | Value | Notes |
|---|---|---|---|---|
| 1 | Public website | `NEXT_PUBLIC_SITE_URL` | `https://whi-sper.me` | canonical; falls back to it when unset **or invalid** |
| 2 | Application API | `NEXT_PUBLIC_API_ORIGIN` | unset → same as #1 | only set it if `/api/*` ever moves off the web host |
| 3 | Supabase project | `NEXT_PUBLIC_SUPABASE_URL` / `EXPO_PUBLIC_SUPABASE_URL` | `https://<project>.supabase.co` | **never** the custom domain |
| 4 | Auth callbacks | (dashboard only) | `https://<project>.supabase.co/auth/v1/callback` | Google redirects here, not to the website |
| 5 | Media | (implicit) | `https://res.cloudinary.com`, `https://<project>.supabase.co/storage/v1` | never rewritten |
| 6 | Infrastructure | (implicit) | `https://u.expo.dev`, `https://fcm.googleapis.com`, `stun:`/`turn:` | never rewritten |

Native equivalents: `EXPO_PUBLIC_SITE_URL` (#1), `EXPO_PUBLIC_API_BASE_URL`
(#2, with `EXPO_PUBLIC_API_URL` as the legacy alias). Both are inlined at build
time — a value that is wrong when the APK is built cannot be fixed later without
a new build or an OTA that re-bundles the JS.

---

## 2. What the code does now

### Canonical host and redirect

`middleware.ts` permanently redirects **browser navigation** from
`whisper-anonymous.vercel.app` (and `www.whi-sper.me`, if the operator adds it)
to `https://whi-sper.me`, preserving the pathname and the query string, with
`308`.

Deliberately **not** redirected:

* `/api/*` on the legacy host — older APKs have the legacy base URL baked into
  their bytes and the Paystack webhook may still be registered there.
* any method other than `GET`/`HEAD` — a permanent redirect of a POST is a lost
  request.
* any other host — Vercel previews (`whisper-anonymous-git-<branch>.vercel.app`),
  localhost, E2B/Arena previews and staging keep serving where they are.

`next.config.ts` declares **no** competing redirect rule on purpose (one place
owns the decision).

### Web metadata

`app/layout.tsx` sets `metadataBase`, Open Graph, Twitter card and a canonical
`/`. `app/sitemap.ts` and `app/robots.ts` derive both the URLs and the sitemap
reference from `siteOrigin()`. `app/manifest.ts` uses same-origin paths only.
Profile previews (`app/u/[username]/layout.tsx`), shared posts
(`app/post/[id]/page.tsx`) and the OG image routes all use the canonical
builders in `lib/postUrl.ts` / `lib/siteUrl.ts`.

### Share links and clipboard

`lib/useWhisperShare.ts` and `components/LinkCard.tsx` use `shareOrigin()` /
`shareProfileUrl()`: the current origin on a preview or localhost, the canonical
origin when the page is being served from the legacy host. A link minted on the
retired host is now impossible.

### Native

Every fallback that used to be the Vercel hostname now resolves through
`whisper-native/lib/publicUrls.ts`, which falls back to `https://whi-sper.me` and
recognises the legacy host for normalisation. Covers profile links, feed post
shares, friend invites, support/legal links, the WebView destination, API base,
TURN-credential fetch, link previews and the AI proxy.

### App links

* Android: `whisper-native/plugins/withWhisperAppLinks.js` +
  `plugins/appLinkFilters.js` add a verified `https` filter for `whi-sper.me`
  on every prebuild, scoped to the routes the native app actually renders:
  `/public-feed` (exact), `/post/*`, `/chat/*`, `/call/*`.
  The committed Capacitor shell’s
  `android/app/src/main/AndroidManifest.xml` claims a wider set
  (`/u/`, `/post/`, `/public-feed`, `/chat/`, `/call/`, `/notifications`)
  because that shell renders the website itself in a WebView.
* iOS: `whisper-native/app.json` → `expo.ios.associatedDomains =
  ["applinks:whi-sper.me"]`, with the same native-only paths in the AASA
  document. The iOS build needs the **Associated Domains** capability in its
  provisioning profile; EAS adds it from `app.json` on the next build, but a
  manually managed profile must be regenerated.
* **`/post/<id>` opens in the app; `/u/<username>` stays on the website.**
  A shared public post resolves natively: `app/post/[id].tsx` forwards to
  `whisper-detail`, the screen a notification tap already opens, and
  `app/+native-intent.ts` turns the delivered https URL into that route
  (`expo-router` ships `prefixes: []`, so an https URL is not a path it can
  match unaided — a claim without that mapping would open the app and leave the
  reader on whatever screen was mounted). Without the app installed, the same
  URL is the website's own post page: app when installed, web when not, which
  is exactly what a verified link is for.
  The anonymous-message page stays website-only on purpose — the app has no
  username compose screen, and its `/u/[username]` route hands the URL to the
  browser, so a verified claim would open the app and then ask the system to
  open the same verified link again. If app-first whisper links are wanted
  later, the fix is a native `/u/<username>` screen that composes in-app (not a
  redirect), and then adding `/u/` to both declarations.
* Documents served by the site:
  `/.well-known/assetlinks.json` (`lib/appLinks.ts`) and
  `/.well-known/apple-app-site-association`.
  **Neither invents an identifier.** Without `ANDROID_APP_LINK_SHA256` the
  assetlinks document is a valid empty list; without `APPLE_TEAM_ID` the AASA
  route answers 404. In both cases links fall back to the website.

### Payments

The Paystack IPN endpoint path is unchanged (`/api/paystack/webhook`). Only the
host in the documentation and in the hosted-checkout `callbackUrl` moved. The
route still verifies `x-paystack-signature`, credits idempotently through the
existing purchase record, and is still served by the legacy host for clients
already pointed there.

### Notifications

FCM payloads carry **relative app routes** (`/inbox`, `/notifications`,
`/public-feed?post=…`), not absolute URLs, so nothing in the notification
pipeline needed a domain change. Firebase project, tokens, channels, Quick
Reply, Mark as Read, Mute, Open Chat and background/incoming-call behaviour are
untouched.

### Database

No public application URL is stored in the database. `public_feed_posts.whisper_link`
is a **relative path** (`/u/<username>`), and notification metadata uses routes.
There is therefore **no data migration** in this change — and none should be
introduced: rewriting user-generated text would destroy content, and the legacy
host still redirects anyway.

---

## 3. Legacy references intentionally preserved

| Location | Why it stays |
|---|---|
| `shared/publicOrigins.ts` (`LEGACY_PUBLIC_ORIGINS`, `LEGACY_PUBLIC_HOSTS`) | the single declaration that makes the redirect and normalisation work |
| `middleware.ts` (comment) | documents which hosts are redirected and why `/api/*` is exempt |
| `lib/admin/announcements.ts` `ALLOWED_HOSTS` | announcements drafted pre-migration must keep validating; the button lands on the canonical site via the 308 |
| `whisper-native/REMATCH.md` | tells the operator to keep the old Supabase redirect entry **until the old host is retired** |
| this document | the migration record |
| `supabase/migrations/**` | historical, already applied — never edited |
| `design/**` reference mockups | not shipped UI |

Everything else in `app/`, `components/`, `lib/`, `shared/`, `public/` and
`whisper-native/{app,lib,components,plugins}` is asserted by
`tests/domain-migration.test.mjs` to contain **no** reference to the legacy host.

---

## 4. External configuration checklist

Do these in order. Nothing below is optional unless marked so.

### 4.1 Namecheap — DNS for `whi-sper.me`

1. Vercel → project `whisper-anonymous` → **Settings → Domains → Add**.
   Type `whi-sper.me` and add it. Vercel then shows the **exact** records it
   wants for this project — copy those; do not copy from a blog post.
2. As of today Vercel’s standard target for a project domain is:
   * apex `whi-sper.me` → `A` record to `76.76.21.21`
   * `www` → `CNAME` to `cname.vercel-dns.com`
   **Treat these as the expected default only.** If the dialog shows a different
   value (Vercel changes these per project/region), use the dialog’s value.
3. Namecheap → **Domain List → whi-sper.me → Manage → Advanced DNS**:
   * remove Namecheap’s default `URL Redirect Record` / parking `A` record for `@`
   * `A Record`, Host `@`, Value `76.76.21.21` (or Vercel’s shown value), TTL Automatic
   * `CNAME Record`, Host `www`, Value `cname.vercel-dns.com`, TTL Automatic
   * keep the existing `MX`/`TXT` records (email) untouched
4. Back in Vercel, wait for both domains to show **Valid Configuration**
   (usually minutes, up to 24 h for propagation). Vercel issues the TLS
   certificate automatically.
5. **Optional but recommended:** add `www.whi-sper.me` as a second domain and let
   the middleware redirect it to the apex (already implemented). Do **not** set
   `www` as the primary domain.

Verify:

```bash
dig +short A  whi-sper.me          # → the Vercel anycast IP
dig +short CNAME www.whi-sper.me   # → cname.vercel-dns.com.
curl -sSI https://whi-sper.me | head -5                       # 200, valid cert
curl -sSI https://www.whi-sper.me | grep -iE "^(HTTP|location)"  # 308 → https://whi-sper.me/
curl -sSI "https://whisper-anonymous.vercel.app/u/foo?x=1" | grep -iE "^(HTTP|location)"
# → 308, location: https://whi-sper.me/u/foo?x=1
curl -sS -o /dev/null -w '%{http_code}\n' -X POST \
  https://whisper-anonymous.vercel.app/api/paystack/webhook
# → not 308 (401/503/200 depending on signature/secret) — API must not redirect
```

### 4.2 Vercel — environment variables and domain

Project → **Settings → Environment Variables**. Production (and Preview where it
makes sense):

| Variable | Environment | New value | Required | Notes |
|---|---|---|---|---|
| `NEXT_PUBLIC_SITE_URL` | Production | `https://whi-sper.me` | **mandatory** | canonical origin; must have no path and no trailing slash |
| `NEXT_PUBLIC_SITE_URL` | Preview | leave unset (or the preview URL) | optional | previews derive their own origin; an unset value falls back to canonical for metadata only |
| `NEXT_PUBLIC_API_ORIGIN` | — | leave **unset** | optional | only if `/api/*` ever leaves this host |
| `ANDROID_APP_LINK_SHA256` | Production | comma-separated SHA-256 fingerprints | **mandatory for verified app links** | see §4.9 |
| `ANDROID_APP_LINK_PACKAGE` | Production | `com.whisper.app` | optional | default already matches |
| `APPLE_TEAM_ID` | Production | your 10-character Apple Team ID | mandatory only for iOS universal links | AASA answers 404 while unset |
| `APPLE_APP_LINK_BUNDLE_ID` | Production | `com.whisper.app` | optional | default already matches |

Also: **Settings → Domains** — `whi-sper.me` must be the **primary** domain;
`whisper-anonymous.vercel.app` must stay attached (do **not** remove it — older
APKs and any stale integration still call it). Do not enable Vercel’s
“Redirect to primary domain” for `api`-bearing traffic unless you have confirmed
that it leaves `/api/*` reachable on the legacy host; the middleware redirect
already handles browsers.

Redeploy after changing variables (`NEXT_PUBLIC_*` values are baked at build
time).

### 4.3 Supabase — authentication

Dashboard → **Authentication → URL Configuration**:

| Field | Value | Required | Retain old? |
|---|---|---|---|
| Site URL | `https://whi-sper.me` | **mandatory** | no — this is the fallback for links |
| Redirect URLs | `https://whi-sper.me/**` | **mandatory** | — |
| Redirect URLs | `https://whisper-anonymous.vercel.app/**` | keep | **yes**, until the legacy host is retired |
| Redirect URLs | `whisper://**` | keep | yes — native OAuth/confirmation links |
| Redirect URLs | `http://localhost:3000/**` | keep (dev) | optional |

**Do not** replace the Google callback. Supabase → **Authentication →
Providers → Google** → “Callback URL (for OAuth)” stays
`https://<project>.supabase.co/auth/v1/callback`. The website only supplies
`redirectTo` values (`/complete-profile`, `/dashboard`), which the allowlist
above must accept.

Email templates (Authentication → Email Templates): if any template contains an
absolute link to the old host, update it to `{{ .SiteURL }}` (recommended) or
`https://whi-sper.me`. The repository does not contain the templates, so this is
a dashboard check.

Verify: sign in with Google on `https://whi-sper.me/login`, complete profile,
sign out, request a password reset, and open the recovery link. The magic link
must return to `whi-sper.me`, never to `whisper-anonymous.vercel.app`.

### 4.4 Google Cloud Console — OAuth client

**APIs & Services → Credentials → OAuth 2.0 Client IDs → (Web client)**:

* **Authorized JavaScript origins** — add `https://whi-sper.me`.
  Keep `https://whisper-anonymous.vercel.app` while it still serves.
* **Authorized redirect URIs** — unchanged:
  `https://<project>.supabase.co/auth/v1/callback`.
* **OAuth consent screen → Authorized domains** — add `whi-sper.me` (keep
  `supabase.co`, and the old Vercel domain until it is retired).

Native Android Google Sign-In is unchanged: same package `com.whisper.app`, same
SHA-1 registrations, same `google-services.json` (see
`whisper-native/docs/GOOGLE-SIGNIN-SETUP.md`). Do not regenerate it for this
migration.

### 4.5 Paystack

Dashboard → **Settings → API Keys & Webhooks**:

| Field | New value | Existing value | Required | Notes |
|---|---|---|---|---|
| Live Webhook URL | `https://whi-sper.me/api/paystack/webhook` | `https://whisper-anonymous.vercel.app/api/paystack/webhook` | **mandatory** | path unchanged |
| Callback URL (only if you use Payment Pages/Links) | `https://whi-sper.me/coins` | same path on old host | optional | coins are credited by the webhook, not the redirect |

Keep the old webhook registered until the new one has a full day of successful
deliveries, then remove it. Pending transactions are unaffected: references and
the `coin_purchases` ledger are host-independent, and settlement is idempotent.

Verify: a ₦100 live (or test-mode) purchase on `https://whi-sper.me/coins`,
then check Paystack → **Transactions → (reference) → Webhook attempts** shows a
`200` from `whi-sper.me`, and the wallet credited exactly once. Re-send the same
event from the dashboard and confirm the balance does not change.

### 4.6 Firebase — nothing to do

**Corrected 2026-11-30.** This section previously told the operator to add
`whi-sper.me` under *Firebase → Authentication → Settings → Authorized
domains*. That was wrong for this product, and the setting is not even visible
on a project with Authentication disabled.

Whisper does **not** use Firebase Authentication:

* no `firebase` package is installed in either app (`package.json`,
  `whisper-native/package.json`);
* nothing calls `getAuth`, `signInWithPopup`, `signInWithRedirect` or any other
  Firebase Auth API;
* sign-in is Supabase (`signInWithOAuth` in `app/login/page.tsx` /
  `app/signup/page.tsx`, `signInWithIdToken` in the native
  `whisper-native/lib/googleAuth.ts`), and the Google identity comes from native
  Google Sign-In.

Firebase's “Authorized domains” list only governs **Firebase Auth's** own
OAuth/handler domains. Adding `whi-sper.me` there would change nothing, and its
absence cannot break the new domain. The domain allowlist that actually matters
is Supabase's (§4.3) and the Google OAuth client + consent screen (§4.4).

Firebase is used for **FCM push only**. Payloads carry relative app routes, so
the project, `google-services.json`, the service-account key, tokens, channels
and notification actions are all host-independent. There is no FCM callback URL
to edit.

If Firebase Auth is ever introduced (phone auth, Firebase-provider OAuth, etc.),
*then* add `whi-sper.me` to its authorized domains as part of that work.

Verify anyway, because the switch touches shared links inside notifications:
trigger a message with the app backgrounded on an installed build; the push must
arrive, open the chat, and any link it carries must resolve on `whi-sper.me`.

### 4.7 Expo / EAS

```bash
cd whisper-native
# create or update the values the app inlines (production environment)
eas env:create --environment production --name EXPO_PUBLIC_SITE_URL   --value "https://whi-sper.me" --visibility plaintext
eas env:create --environment production --name EXPO_PUBLIC_API_BASE_URL --value "https://whi-sper.me" --visibility plaintext
# if EXPO_PUBLIC_API_URL already exists, update it the same way (or `eas env:update`)
eas env:list --environment production
```

Keep: project id `3da60b01-d9c1-4966-ac16-456dbf0d7d7c`, slug `whisper`,
`runtimeVersion.policy = appVersion`, channel `production`, `google-services.json`,
keystore, `com.whisper.app`.

`npm run check:env` must pass before an OTA (`EXPO_PUBLIC_*` are inlined at
bundle time; a stale value is invisible until someone shares a link).

### 4.8 GitHub Actions

`.github/workflows/native-ota.yml` needs **no domain change**. It reads
`EXPO_TOKEN` (repository or `production` environment secret) and pulls the
values from EAS, so §4.7 is the single source. No new secret is required.

Optional: a `production` environment reviewer rule already gates the publish
job; keep it.

### 4.9 App-link identifiers (the one genuinely missing input)

* **Android SHA-256.** From the certificate(s) actually used to sign the APK:

  ```bash
  # EAS build (recommended)
  eas credentials --platform android          # shows the keystore + SHA-256
  # or from a local keystore
  keytool -list -v -keystore release.keystore -alias <alias> | grep SHA256
  # or from the built APK
  apksigner verify --print-certs app-release.apk | grep SHA-256
  ```

  Put every certificate that can install the app into
  `ANDROID_APP_LINK_SHA256` (comma-separated), including the **Google Play App
  Signing** certificate if Play re-signs your bundle (Play Console → Setup → App
  signing). Missing one only affects devices signed with that key.

* **Apple Team ID.** Apple Developer → **Membership** → Team ID (10 chars).

Until both are set, every claimed link (including `/post/<id>`) opens the
website on the respective platform — correct behaviour, just not “app-first”.
Clients already installed keep their OTA channel either way.

---

## 5. Deployment sequence

1. Merge this branch to `main` (or deploy the branch as a preview and verify
   first — the redirect is inert on preview hosts).
2. Vercel: add the domain and set `NEXT_PUBLIC_SITE_URL=https://whi-sper.me`
   (Production), then redeploy. `.github/workflows/native-ota.yml` now also runs
   `tests/app-links.test.mjs` in its validate job, so a native change that drops
   the app-link declaration fails CI instead of silently shipping.
3. Verify §4.1 and §4.2 checks pass (DNS, cert, 308s, `/api/*` unaffected).
4. Supabase + Google (§4.3, §4.4). Run the sign-in/recovery checks.
5. Paystack (§4.5). Run a real low-value purchase and confirm the webhook.
6. Firebase: nothing to do (§4.6). EAS (§4.7).
7. Publish the native update: `npm run check:ota` then `eas update --channel
   production --platform android`. This carries the **JS** changes (links,
   fallbacks, support URLs).
8. Build and distribute the new APK (§6) so Android App Links are actually
   declared and verified. Set `ANDROID_APP_LINK_SHA256` **before** the build is
   published so verification can succeed on first launch.
9. Only after 1–2 weeks of clean traffic: consider removing the legacy
   Supabase/Google redirect entries. Keep the legacy Vercel domain attached
   indefinitely for old APKs — it costs nothing and prevents a hard break.

### Rollback

* Code: revert the merge commit; the legacy host never stopped serving.
* Vercel: clear `NEXT_PUBLIC_SITE_URL` (falls back to canonical) or set it to
  the legacy host and redeploy — every link builder follows it.
* Supabase: restore the previous Site URL. Keep both redirect patterns in place
  during the whole transition so a rollback cannot break sign-in.
* Paystack: re-point the webhook to the legacy host; it still answers.

---

## 6. OTA vs. new native build

| Change | Delivery |
|---|---|
| Share/invite/support/legal URLs, `EXPO_PUBLIC_*` fallbacks, API base, `whisperLink`, feed post links, AI proxy, TURN fetch | **OTA-compatible** (JavaScript only) — no native config changed |
| iOS `associatedDomains` (`applinks:whi-sper.me`) | **new build required** (entitlement is compiled into the binary) |
| Android verified App Link intent filter (`autoVerify`, host, paths) | **new build required** (manifest is compiled into the APK) |
| `/.well-known/*` documents, web metadata, redirects | server-only (Vercel deploy) |

Verdict: an OTA **only** migrates links and API fallbacks for existing installs;
`https://whi-sper.me/u/<name>` will still open the browser on those devices until
they update to a build containing the intent filter. Do not raise
`runtimeVersion` for the JS-only changes (the shipped runtime is compatible);
do bump `versionCode`/`version` for the app-link build.

---

## 7. Browser storage, sessions and installed PWAs

Cookies, `localStorage` (the Supabase session, the theme preference) and service
worker caches are **origin-scoped** and do not migrate. Consequences:

* a signed-in user on the legacy host will be signed in again on
  `whi-sper.me`; the legacy host redirects, so their next visit lands on the new
  origin and asks them to sign in. This is expected and safe — no token is
  passed through a query parameter or a public redirect.
* a PWA installed from the old host remains a separate install; uninstall and
  reinstall from `whi-sper.me` if you want the new one. The new manifest is
  same-origin, so a fresh install is correct.
* the service worker registers per origin; there is no stale cache path from the
  old origin to the new one.
* auth cookies remain `SameSite`/`Secure` as before; the OAuth round trip goes
  through Supabase’s own callback, not the site’s.

---

## 8. SEO / Search Console

1. Add `https://whi-sper.me` as a **Domain** property in Google Search Console
   (DNS TXT verification — easiest with Namecheap).
2. Submit `https://whi-sper.me/sitemap.xml` under **Sitemaps**.
3. If `whisper-anonymous.vercel.app` is already indexed, use **Settings → Change
   of Address** on the old property and point it at the new one. The permanent
   308 is what allows this; the sitemap and canonical tags already agree.
4. Do not keep a second sitemap under the old hostname.

---

## 9. Testing

Automated (run in CI / locally):

```bash
npm ci
node tests/domain-migration.test.mjs            # origin rules, redirect, metadata, app-link docs
node tests/post-previews.test.mjs               # canonical/og:url/share-image behaviour
node --test whisper-native/tests/app-links.test.mjs
npm run test:domain                              # both of the above
npx tsc --noEmit                                 # web type-check
npm run build                                    # production build (no network to prod)
cd whisper-native && npm run typecheck && npm run check:ota
```

Manual, after deployment (what these cannot prove):

* `https://whi-sper.me` serves with a valid certificate; `/login` works.
* Legacy URL with a path **and** query redirects to the same path+query.
* `https://whisper-anonymous.vercel.app/api/paystack/webhook` does **not**
  redirect.
* WhatsApp/X/Telegram unfurl of `https://whi-sper.me/u/<name>` and
  `https://whi-sper.me/post/<id>` shows the correct host and image.
* Paystack purchase + webhook delivery (see §4.5).
* Push notification tap opens the right screen.
* Android: `adb shell pm get-app-links com.whisper.app` shows
  `whi-sper.me: verified` after launching the new build once with a valid
  certificate fingerprint published. Then `adb shell am start -a
  android.intent.action.VIEW -d "https://whi-sper.me/public-feed"` opens the
  app, while `https://whi-sper.me/u/<name>` still opens the browser.
* iOS: `swcutil dl -d whi-sper.me` on a device, or tap a link from Messages.

`npm run check:env` additionally warns when an inlined `EXPO_PUBLIC_SITE_URL` /
`EXPO_PUBLIC_API_BASE_URL` / `EXPO_PUBLIC_API_URL` still names the retired host,
so an APK that would keep minting old links is caught before it ships.

### Results in this environment (2026-11-30)

| Check | Result |
|---|---|
| `npx tsc --noEmit` (web) | pass |
| `npm run typecheck` (native) | pass |
| `npm run build` (web, `NEXT_PUBLIC_SITE_URL=https://whi-sper.me`) | pass — 112 static pages, `/.well-known/*`, `sitemap.xml`, `robots.txt` all built |
| `node tests/domain-migration.test.mjs` | pass |
| `node --test whisper-native/tests/app-links.test.mjs` | pass |
| `npm test` in `whisper-native` | 1530 pass / 0 fail |
| root `npm test` (via `run-all-tests.mjs`) | 24 failures — **the identical 24 that fail on the base commit `81cda05`** (verified against a clean worktree of `main`: same list, unrelated to the domain: `call-session`, `ui-premium`, `verification-moderation`, `privacy-copy-parity`, emoji benchmarks, etc.). The migration test passes. |

Live-server checks (`next start`, then `curl`):

| Check | Observed |
|---|---|
| `Host: whisper-anonymous.vercel.app` `GET /u/mfoniso?ref=story&x=1` | `308 → https://whi-sper.me/u/mfoniso?ref=story&x=1` |
| same host, `POST /api/paystack/webhook` | **not redirected** (503 without a secret, as designed) |
| `Host: www.whi-sper.me` `GET /post/abc` | `308 → https://whi-sper.me/post/abc` |
| `Host: whisper-anonymous-git-feature.vercel.app` | `200` (previews untouched) |
| `Host: whi-sper.me` | `200` (no redirect loop) |
| `/robots.txt` | `Host: https://whi-sper.me`, `Sitemap: https://whi-sper.me/sitemap.xml` |
| `/sitemap.xml` | six `https://whi-sper.me/...` entries |
| `/` metadata | canonical `https://whi-sper.me/`, `og:url`/`og:image`/`twitter:*` on the canonical host |
| `/u/mfoniso` metadata | canonical + `og:url = https://whi-sper.me/u/mfoniso`, `noindex` retained |
| `/.well-known/assetlinks.json` | `200 []` (no fingerprint configured yet), 5-minute cache |
| `/.well-known/apple-app-site-association` | `404` (no team id configured yet) |

Not executable from here: DNS, TLS issuance, Paystack delivery, push delivery,
store builds and real-device App Link/Universal Link verification. Those are
the operator checks listed above.

---

## 10. Known blockers / operator inputs

| Blocker | Impact | Fix |
|---|---|---|
| DNS not yet pointed at Vercel | `whi-sper.me` does not resolve | §4.1 |
| `ANDROID_APP_LINK_SHA256` unknown | Android links stay in the browser | §4.9 |
| `APPLE_TEAM_ID` unknown | iOS universal links disabled (AASA 404) | §4.9 |
| `NEXT_PUBLIC_SITE_URL` not set in Vercel | metadata falls back to canonical anyway (safe), but set it explicitly | §4.2 |
| Paystack webhook still on the legacy host | works, but the old hostname stays load-bearing | §4.5 |
| A Firebase service-account private key is committed as `fcm-only.env` | **security** issue unrelated to this migration | rotate the key, delete the file from the repo and from git history (out of scope here; flagged for the owner) |

---

## Appendix — files touched by this migration

```
.github/workflows/native-ota.yml
README.md
android/app/src/main/AndroidManifest.xml
app/.well-known/apple-app-site-association/route.ts
app/.well-known/assetlinks.json/route.ts
app/api/paystack/initialize/route.ts
app/api/paystack/webhook/route.ts
app/help-center/page.tsx
app/layout.tsx
app/login/page.tsx
app/manifest.ts
app/opengraph-image.tsx
app/robots.ts
app/signup/page.tsx
app/sitemap.ts
app/u/[username]/layout.tsx
capacitor.config.ts
components/EditProfileModal.tsx
components/LinkCard.tsx
components/ShareCard.tsx
components/dashboard/WhisperPhoneMockup.tsx
components/feed/FeedComposer.tsx
components/profile/ProfileShared.tsx
components/webapp/WhisperWebApp.tsx
docs/PAYSTACK-FEES-AND-ANDROID-CHECKOUT.md
docs/payment-verification-review.md
docs/paystack-production-recovery.md
docs/social-post-previews.md
lib/admin/announcements.ts
lib/ai/server/README.md
lib/ai/server/knowledge.ts
lib/appLinks.ts
lib/postUrl.ts
lib/siteUrl.ts
lib/useWhisperShare.ts
middleware.ts
next.config.ts
package.json
public/mobile/index.html
public/offline.html
shared/publicOrigins.ts
supabase/functions/whispers-ai/knowledge.ts
tests/domain-migration.test.mjs
tests/mobile-app.test.mjs
tests/post-previews.smoke.mjs
tests/post-previews.test.mjs
tests/share-card-links.test.cjs
tests/webapp-tabs.test.mjs
tests/whisper-ai-groq.test.mjs
whisper-native/.env.example
whisper-native/BUILD-ANDROID.md
whisper-native/README.md
whisper-native/REMATCH.md
whisper-native/app.json
whisper-native/app/(auth)/signup-email.tsx
whisper-native/app/(tabs)/feed.tsx
whisper-native/app/banned.tsx
whisper-native/app/conversation.tsx
whisper-native/app/create-whisper.tsx
whisper-native/app/friends.tsx
whisper-native/app/help.tsx
whisper-native/app/settings.tsx
whisper-native/app/u/[username].tsx
whisper-native/components/WebsitePreview.tsx
whisper-native/components/home/AnonymousLinkHero.tsx
whisper-native/components/home/WhisperLinkCard.tsx
whisper-native/docs/GLASS-COVERAGE.md
whisper-native/lib/calls/iceServers.ts
whisper-native/lib/chatMedia.ts
whisper-native/lib/dms.ts
whisper-native/lib/feed.ts
whisper-native/lib/feedViewRecording.ts
whisper-native/lib/profile.ts
whisper-native/lib/publicUrls.ts
whisper-native/lib/whispersAi.ts
whisper-native/plugins/appLinkFilters.js
whisper-native/plugins/withWhisperAppLinks.js
whisper-native/scripts/check-env.mjs
whisper-native/tests/android-build.test.mjs
whisper-native/tests/app-links.test.mjs
whisper-native/tests/home-parity.test.mjs
```
