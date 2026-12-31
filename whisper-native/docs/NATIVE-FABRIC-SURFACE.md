# Phase D — Surgical native Fabric surface: assessment & design

Status: **deferred by design.** No native code ships in the finesse branch.
This document is the deliverable: chosen surface, architecture, interface,
fallback, rollout/rollback, and the measured trigger criteria that would
justify building it. Shipping unverifiable Kotlin/Swift blind would violate
the finesse programme's own safety rule.

## Verdict

Do not implement a native Fabric component now. ~80% of Metrolist-style
finesse was reachable in JS (Phases A–C: one motion scheme, morphs, sheet
velocity, Skia, baseline-profile scaffolding). The remaining structural
ceiling — JS list cells vs native-draw cells — only matters if device
profiling proves JS cell rendering is the frame-budget offender. No such
profile exists yet; `docs/DEVICE-PROFILING.md` budgets are unmeasured.

## Chosen future surface (when triggered)

A narrowly scoped **text-only feed cell**. The existing JS `FeedCard`
(~778 lines: avatars, badges, linkified text, link previews, polls, photos,
quoted posts, actions, menus, morph targets, gradients) stays for photo,
poll, quoted, translation, focal/thread and rich variants. Chat bubbles are
a poorer first surface (media, voice, stickers, animated emoji, reactions,
replies, view-once). Inbox rows are simpler but have no evidence of being
hottest.

## Trigger criteria (all required)

On a release build, reproduced on ≥1 mid-range (preferably also low-end)
device, scripted populated-feed scroll (`measure:profile`):

- janky frames > 5%, or frame p90 > 16.7 ms at 60 Hz (> ~8.3 ms at 120 Hz),
  or fps < 55; **and**
- profiling attributes misses materially to JS/render/commit work for
  ordinary text cells after FlashList config, image sizing/decoding and
  re-render causes are checked; **and**
- text-only posts are a large enough share of the failing trace that a
  native subset can plausibly move p90/jank.

## Architecture (when built)

- Codegen spec (`codegenConfig` in package.json) for one Fabric component,
  e.g. `WhisperFeedTextCellView`; Kotlin (Android) + Swift (iOS)
  implementations with identical layout metrics.
- Props (flat, serialisable): post id, author name/handle, avatar URI,
  verified tier, body text + link ranges, timestamp label, counts
  (like/repost/reply), liked/reposted/saved booleans, theme tokens
  (dark coloured / mono — both AA), typography role sizes.
- Events: onPress, onAuthorPress, onLike, onRepost, onReply, onMenu —
  JS keeps all state, networking, optimistic updates and navigation.
- Recycling: full state reset on bind; no retained per-post state native-side.
- Accessibility: native content descriptions mirroring JS card, 48dp targets.
- Morph integration: cell exposes measured rect for Phase B overlay morphs,
  or morph is skipped for native cells (graceful fade fallback).

## Fallback, rollout, rollback

- JS `FeedCard` remains the fallback forever: older binaries, rich variants,
  feature-flag off, native view registration failure.
- Rollout behind a remote/local flag, % ramp, frame metrics compared via
  `measure:compare` before/after on same device.
- Rollback = flag off (OTA JS) — no store release needed to disable.
- Native code itself is **store-build gated** and bumps runtime version;
  bundle with other native work (biometric, predictive back, baseline
  profile) so users pay one update.

## Costs

- Effort: ~2–4 weeks for one cell both platforms incl. text measurement
  parity, theming/mono, a11y, recycling tests, device QA.
- Maintenance: every feed-card design change becomes two implementations
  for the text subset; drift risk is the main long-term cost.
- OTA: cell visuals frozen between store builds; JS fallback keeps OTA
  fixes possible by disabling the flag.

## Why deferred

No device evidence JS cells miss budgets; image decode/network/list config
may dominate. Baseline profile (Phase C) and motion/morph work may close
the perceived gap first. Revisit only when trigger criteria are met with
real numbers — never on feel alone.
