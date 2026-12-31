# Whisper Native — device profiling checklist (release build)

The one-command runbook for answering "is it WhatsApp-fast?" with numbers from
a real phone. It extends `docs/PERFORMANCE.md` §6/§6.1/§6.2: same timing ring
(`lib/screenTiming.ts`, published as `__WHISPER_SCREEN_TIMINGS__`), same
checkpoint registry, now with budgets, a direct-DM cold start, feed-scroll
fps/jank, and PASS/FAIL verdicts computed by the script — never by eye.

**Nothing here is a result until you run it.** The budgets below are targets.
A number from Expo Go, a dev client, or a debug APK is not a profile; the
script detects a debuggable build and says so in the report.

## Budgets (WhatsApp-class targets, mid-range 60 Hz phone)

Judge a low-end (≤3 GB RAM) phone on the p90 column, and never average two
phones together — every report records device, Android version, refresh rate
and build version.

| Checkpoint | Budget | Captured by |
| --- | --- | --- |
| `cold-start-logged-in` | median ≤ 1200 ms, p90 ≤ 2000 ms | adb `am start -W`, force-stop between runs |
| `cold-start-logged-out` | median ≤ 1000 ms, p90 ≤ 1600 ms | adb, signed out (welcome screen) |
| `cold-start-direct-dm` | median ≤ 1500 ms, p90 ≤ 2500 ms | adb VIEW intent on `https://whi-sper.me/chat/<id>` |
| `tab-switch-warm` | median ≤ 150 ms, p90 ≤ 300 ms | timing ring, worst tab quoted |
| `sheet-open` | median ≤ 200 ms, p90 ≤ 350 ms | ring `checkpoint:sheet-open`, else screen-record |
| `chat-open` | median ≤ 300 ms, p90 ≤ 700 ms | ring, conversation route, cached history |
| `sync-burst` | median ≤ 1000 ms, p90 ≤ 2500 ms | ring `checkpoint:sync-burst`, else reconnect timing |
| `feed-warm-paint` | median ≤ 400 ms, p90 ≤ 800 ms | ring, feed route on refocus |
| `feed-scroll` | fps ≥ 55, janky ≤ 5 %, frame p90 ≤ 16.7 ms | adb `gfxinfo framestats`, scripted scroll |

On a 120 Hz phone the frame-p90 budget halves (≈8.3 ms); the report records
`refreshHz` so the verdict can be read in context. `node
scripts/measure-android.mjs --budgets` prints this table; `--runbook` prints
the short version of this checklist.

## Step 0 — set up the phone (once per session)

- [ ] Install the **release** APK/AAB build under test (EAS production
      profile). Not Expo Go, not a dev client.
- [ ] USB debugging on, phone connected, `adb devices` shows it as `device`
      (accept the RSA prompt on the phone if it says `unauthorized`).
- [ ] Charge > 50 %, battery saver OFF, phone cool to the touch (a hot phone
      throttles and every number lies), same Wi-Fi for before/after runs.
- [ ] Sign in with a real account that has a populated feed, an inbox with
      several conversations, and one conversation with cached history.
- [ ] Open that conversation once so its history is cached, then note its id:
      share/copy the chat link — the UUID after `/chat/` is the `--dm-id`.
      (The id is used to build the deep link and is **not** written into the
      report.)
- [ ] Let the app sit open ~1 minute so first-run sync, image caches and JIT
      warm-up are not billed to the cold starts. The script force-stops
      between runs, so each start is still cold.

## Step 1 — the one command (logged-in, the headline run)

From `whisper-native/`:

```sh
npm run measure:profile -- --label release-1.5.0 --auth-state logged-in --dm-id <conversation-uuid>
```

What runs automatically over adb, in order:

1. Preflight: package installed? build debuggable? (add `--require-release`
   to refuse a debuggable build outright).
2. Cold start ×5 (`--runs N` to change; 10 for a number you'll quote),
   force-stop between runs.
3. Direct-DM cold start ×5: force-stop, then a VIEW intent on the chat link —
   the notification-tap path, landing straight in the conversation.
4. Feed scroll: scripted swipes with `gfxinfo framestats` — fps, janky %,
   frame p50/p90/p95/p99. **Keep the feed tab in front** while this runs.
5. Memory (PSS) after start and after scroll.
6. Then it **pauses** for the manual loops (Step 2). Battery windows are
   opt-in: add `--battery` for the 5-minute foreground + 5-minute background
   drain measurement (10 minutes total).

## Step 2 — manual loops while it pauses

Drive these on the phone, warm, in any order. Each needs ≥10 samples for a
median/p90 worth quoting; the ring keeps the last 20 per route.

- [ ] **Tab switch:** cycle through all tabs ≥10 times, letting each settle
      ~1 s. The slowest tab is the one quoted.
- [ ] **Chat open:** open the cached conversation and go back ≥10 times.
- [ ] **Feed warm paint:** leave the feed tab and return ≥10 times.
- [ ] **Sheet open:** open/close a sheet (message actions, attach menu)
      ≥10 times. If the ring has no `checkpoint:sheet-open` row (the mark is
      not wired to a call site yet), screen-record at the highest frame rate
      available and count frames from tap to sheet settled; note the median
      in the report's checkpoint row by hand and say it was frame-counted.
- [ ] **Sync burst:** airplane mode ON, send a message (it queues in the
      outbox), wait 30 s, airplane mode OFF, time until the message shows
      sent and the inbox is current. Repeat 3×. Same ring caveat as sheet:
      `checkpoint:sync-burst` if present, else your stopwatch median, labelled
      as such. The UI must stay responsive throughout — a fast drain that
      freezes the feed is a FAIL regardless of the number.
- [ ] Press Enter in the terminal when done.

## Step 3 — merge the timing ring and read the verdicts

The ring lives in the app's JS (`__WHISPER_SCREEN_TIMINGS__`), so adb cannot
read it. Export it right after Step 2, before force-stopping the app:

1. Attach the React Native inspector / Hermes debugger to the release build
   (or the dev-menu JS console where available) and evaluate
   `JSON.stringify(__WHISPER_SCREEN_TIMINGS__)`.
2. Save the output as `ring.json` in `whisper-native/`. Each row is
   `{route, samples, medianMs, p90Ms, lastMs}`.
3. Merge it into the report the script wrote:

```sh
node scripts/measure-android.mjs --ingest-ring reports/<run>.json ring.json
```

This fills the checkpoint medians/p90s (tab routes collapse to the worst
tab), keeps every ring row verbatim in `ringRows`, recomputes the budget
verdicts and prints them. A checkpoint with no numbers reads
`not measured` — that is a finding, not a pass. If the ring is empty, the
build was not a release build or no navigation happened; redo Steps 1–2.

## Step 4 — logged-out cold start

Sign out (welcome screen), then:

```sh
npm run measure:profile -- --label release-1.5.0-logged-out --auth-state logged-out --no-prompt
```

Cold start only; no `--dm-id`, no manual loops. Sign back in afterwards.
`--compare` refuses to silently diff a logged-in report against a logged-out
one — it warns, because they are different numbers.

## Step 5 — compare two builds

Same phone, same Wi-Fi, same auth state, back to back if possible:

```sh
node scripts/measure-android.mjs --compare reports/<before>.json reports/<after>.json
```

Under ~3 % is noise on one phone. A real regression (or win) needs the same
comparison on a second device, ideally one low-end and one mid/high-refresh.

## Results template

`docs/perf-results-template.json` is the blank shape of a report — every
field, numbers `null`, budgets included. Regenerate or copy it with:

```sh
node scripts/measure-android.mjs --template [path]
```

Use it when a run was captured by hand (frame-counted sheet, stopwatch sync)
so hand-filled numbers land in the same shape the script produces. Rules:
unmeasured stays `null` (never `0`), and a FAIL is never hand-edited into a
PASS — verdicts are recomputed by `--ingest-ring`/`--compare`.

## Finesse checks (Phases A–C, device-observed)

These are not timing-ring checkpoints; they are frame/feel checks with
budgets, printed by `node scripts/measure-android.mjs --budgets` and
hand-filled into the template's `finesse` block (`observed: null` until
seen on a device — never pre-filled):

- **Morph/sheet frames:** avatar→profile and card→detail morphs, sheet
  drag/fling release, ≥10× warm under `gfxinfo framestats` (or 120 fps
  screen-record). Budget: janky ≤5 %, frame p90 ≤16.7 ms at 60 Hz; no
  clone left behind, no one-frame jump on sheet release.
- **Skia surfaces:** feed/inbox skeleton sheen (one canvas per screen) and
  voice record/playback waveforms, in **both** themes — mono must show no
  violet anywhere — plus the reduced-motion fallback (static pulse /
  meter-only bars). No layout shift when content swaps in.
- **Predictive back:** Android 13–16 gesture QA (pushed screen,
  drawer/sheet/modal, call screen, root double-press exit); every gesture
  commits exactly once.
- **Baseline profile:** native builds only. Generation, fresh-install
  verification (`dumpsys package dexopt` → `speed-profile`) and the
  before/after cold-start comparison live in `docs/BASELINE-PROFILE.md`
  (`node scripts/measure-android.mjs --baseline-profile` prints the short
  version). The committed profile is a placeholder until generated on a
  device; no improvement percentage is claimed before that measurement.

## What to send back

- The report JSON(s) from `reports/` (logged-in + logged-out), after
  `--ingest-ring`.
- Phone model, Android version, RAM if known, and whether it is the low-end
  or the mid/high device.
- Anything that felt wrong during the loops (a freeze, a blank sheet, a
  message that did not drain) — with which loop and roughly when. Feelings
  plus numbers find bugs; either alone misses half of them.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `no device attached` (exit 2) | Cable/USB debugging, `adb devices`, accept the RSA prompt. The script exits 2 rather than inventing numbers. |
| `… is not installed` | Install the release build; check `WHISPER_PACKAGE` if the package id differs. |
| `DEBUGGABLE` warning | You installed a dev/debug build. Install the release APK; `--require-release` makes this a hard stop. |
| Direct-DM lands on the feed | The `--dm-id` must be a conversation UUID from a `/chat/<uuid>` link, and you must be signed in as a participant. |
| Ring export is `[]` | Dev build (ring is release-only), or the app was force-stopped after the loops. Re-run Steps 1–3 without killing the app in between. |
| Numbers wildly worse than last time | Hot phone, battery saver, background updates, or a different Wi-Fi. Cool down, charge, re-run before concluding anything. |
| Feed-scroll fps looks low but janky % is fine | fps is frames over the scripted window (approximate); janky % and frame p90 are the verdict numbers. |
