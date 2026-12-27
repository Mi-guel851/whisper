# Dashboard & appearance pass — 2026-12-27

Three asks from the user's screenshots, on both clients:

1. the native theme picker must look like the web picker;
2. tapping a dashboard post card must open the post — fully;
3. the "Public feed" heading goes, and "View all" moves under the cards as a
   subtle control that blends into the page.

Everything below was written against the existing design system: no new
libraries, no new colours, no second state store, no web-only behaviour that
the native app cannot mirror.

---

## 1. Appearance (`whisper-native/app/appearance.tsx`)

The picker was a local array with drifted copy: **"Deep Dark", "Luminous",
"Follow the device"**, in a different order from the site, with different
swatches. The ids were already `system | light | dark | mono`, so nothing that
was stored on a device changed — only the words around it.

**New source of truth:** `whisper-native/lib/themeChoices.ts` — the native twin
of `lib/themes.ts`, same ids, same order, same three-band swatches:

| order | id | name (web + native) | swatch |
| --- | --- | --- | --- |
| 1 | `system` | System | `#FFFFFF · #8B5CF6 · #000000` |
| 2 | `light` | Light | `#FFFFFF · #F5F5F5 · #EC4899` |
| 3 | `dark` | Dark | `#000000 · #111111 · #8B5CF6` |
| 4 | `mono` | Black & White | `#000000 · #16181C · #FFFFFF` |

The screen itself:

- an intro block — "Choose a theme" with one line of explanation, in place of
  the old all-caps kicker;
- one row per theme: the 50dp three-band swatch, the name, a one-line native
  blurb (`lib/themeChoices.ts` carries it, the web does not need it), and a
  selection mark — the **gradient check** when active, a hollow ring otherwise;
- the active row sits in a **brand-gradient ring**: the ramp is painted under
  the row and shows only through the 1.5dp inset, so it reads as a gradient
  hairline rather than a flat accent border;
- each row is a `radio` with `accessibilityState.selected`, a `vibrate("tap")`
  on a real change only, and `choice.id` handed to `setThemeId` unchanged;
- the footnote is the web's signed-out note, answered for signed-in devices:
  "On this phone, signed in or out" / "Your theme stays put while you are
  signed out…" and "On this phone and your account" when there is a session.
  The picker is never gated behind a session read.

## 2. The card opens the post (`components/home/AppHomePostCard.tsx`)

The handler was not missing — it was **too small**. `onPress={onOpen}` wrapped
the head, the body and the media, then closed *before* the footer row of icons.
Everything below that line (the action row, its padding, the lower part of the
card) was dead surface, which a person reads as "the card doesn't open".

- one `Pressable` now wraps the whole card, with the footer row as a child;
- the footer's controls keep their own presses and call `stopPropagation()`,
  so a like, a repost, a share or the AI button never doubles as "open";
- the card still routes to `ROUTES.POST_DETAIL` (`/whisper-detail?postId=…`),
  which renders the root post, its thread and the composer — the post fully.

On the web dashboard (`components/dashboard/PublicFeedPreview.tsx`) the same
gap existed in a different shape: the click handler sat on the body paragraph
only. The `<article>` is now the click surface, using
`components/feed/FeedPostCard.tsx`'s own guards — an interactive descendant
(`button, a, input, textarea, select, [role='dialog']`), a nested post, or a
live text selection does **not** navigate. The body row keeps the keyboard path
(`role="link"`, Enter/Space) so Tab users lose nothing.

## 3. The heading goes; the exit moves under the cards

Both clients, same shape:

- **no "Public feed" heading** and no gradient pill above the preview — the
  cards are the section. The web section keeps `aria-label="Public feed"`; the
  native screen simply starts the list after the people rail;
- **"View all whispers"** is now one muted line under the last card and above
  the stat ticker: `COLORS.muted` / `--theme-text-muted`, no fill, no border, no
  gradient, 44dp press target, lifting to the text colour only on hover/press;
- it hides when there is nothing to view (offline, empty preview, loading), so
  it never offers a door into a screen that cannot answer.

Net effect on the dashboard: one full row of chrome removed above the fold, no
competing gradient call to action, and the page reads top-to-bottom as hero →
people → whispers → your numbers.

## Files

| file | what changed |
| --- | --- |
| `whisper-native/lib/themeChoices.ts` | **new** — the picker's one native copy |
| `whisper-native/app/appearance.tsx` | reskinned picker, parity copy, footnote |
| `whisper-native/components/home/AppHomePostCard.tsx` | whole card is the tap target |
| `whisper-native/app/(tabs)/feed.tsx` | heading removed, trailing View all |
| `components/dashboard/PublicFeedPreview.tsx` | heading removed, trailing View all, card-wide click |
| `app/globals.css` | `.dashboard-feed-more*`, card cursor, heading rules retired |
| `whisper-native/docs/GLASS-COVERAGE.md` | regenerated (`npm run glass:coverage`) |
| `whisper-native/tests/helpers/native-design-harness.cjs` | accepts `extraMocks`, so provider-backed screens can be rendered |

## Guards

| test | pins |
| --- | --- |
| `tests/mono-theme-parity.test.mjs` | ids, order, names and swatches identical on both clients |
| `whisper-native/tests/appearance-picker.test.mjs` | one list, radios, gradient ring/check, footnote, never gated |
| `whisper-native/tests/appearance-render.test.mjs` | the screen actually mounts: four rows in order, one selected, both footnotes |
| `whisper-native/tests/home-card-tap.test.mjs` | one press target around the footer; controls stop propagation; route |
| `tests/dashboard-feed-card-tap.test.mjs` | article-wide click with FeedPostCard's guards; no heading; exit placement |
| `whisper-native/tests/home-parity.test.mjs` | new section order, no gradient chrome, muted trail link |
| `tests/dashboard-home-parity.test.mjs` | both clients: no heading, same trailing copy |
| `whisper-native/tests/dark-first-auth-drift-and-nav.test.mjs` | the three drifted labels stay gone |

Validation: `tsc --noEmit` clean on both projects; native suite **1829 pass /
3 fail** — the same three failures the branch carried before this pass (SDK
gateway error events, Android checkout back cancellation, AGP pinning);
`expo export --platform android` succeeds; the dashboard and theme guards
(`dashboard-home-parity`, `dashboard-redesign`, `native-flat-controls`,
`theme-layout-regressions`) all pass.
