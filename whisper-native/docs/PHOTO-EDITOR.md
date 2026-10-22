# Chat photo editor (WhatsApp-style composer) — 2026-10-22

The gallery/camera → send flow now opens a full-screen editor modelled on
the reference layout (top toolbar, dominant canvas, "^ Filters" expander,
caption bar, recipient + round send), rebuilt in Whisper's own theme
tokens. It replaces the old caption-only preview sheet; the send contract
(optimistic bubble → `sendPhotoMessage` → server row, failure restores the
editor with photo + caption intact, coin charge inside the existing RPC)
is unchanged.

## What works (all controls functional)

| Control | Implementation |
| --- | --- |
| Close (✕, top-left) | Exits to the chat; hardware back does the same |
| Save (download icon) | Bakes the current composition and writes it via `lib/safeMediaLibrary` (permission-gated, Expo-Go-safe), with toast feedback |
| HD toggle | Switches the upload tier in `sendPhotoMessage`: Standard 1280px/q0.65 (the historical fast view-once tier) vs HD 2048px/q0.88 — one policy object (`QUALITY_PROFILES` in `lib/photoEdit.ts`), so the badge changes real bytes |
| Crop / rotate | Aspect presets (1:1, 4:5, 9:16, 16:9, centred-crop maths in `computeCropRect`), rotate 90°, horizontal flip, full reset — all real `expo-image-manipulator` file operations. Geometry changes clear canvas-relative overlays (the panel says so up front); the filter survives |
| Stickers | The app's own sticker packs (`STICKER_PACKS`); tap to place, drag (Reanimated, no React re-render per move), tap to select, bin chip to remove, 12-overlay cap |
| Text | Inline entry + 7 legibility colours, draggable overlays with drop shadow |
| Draw | SVG stroke layer (Gesture Handler pan → polyline paths), colour row, undo, clear |
| Filters | 8 real `feColorMatrix` filters (`lib/photoFilters.ts`: Original/Mono/Noir/Sepia/Vivid/Fade/Cool/Warm) with live filtered thumbnails. The *same* matrix renders the preview and is baked into the sent file by `react-native-view-shot`, so WYSIWYG holds by construction |
| Caption | Multiline, themed, preserved across mode switches and through the failure-restore path; recipient chip shows the open conversation's name; the view-once mark rides the caption bar |
| Send | Single-shot (ref lock + busy state); bakes edits when present, sends the untouched file when pristine |

Camera: long-press the composer's photo button (gallery stays on tap,
unchanged). Captures pass the same coin gate and land in the same editor.

Theming: no forced-black canvas. Background, toolbar circles, panels,
caption bar and chips all read `COLORS` via `useStyles`, so light and
dark themes both keep contrast; the photo itself is never recoloured
unless a filter is chosen. The popup-opacity audit passes (opaque
`COLORS.surfaceSolid` shell).

## Verification (this sandbox — no device)

- `npx tsc --noEmit`: clean.
- `npx expo export --platform android`: succeeds (8MB Hermes bundle), so
  the full module graph (svg filters, gesture overlays, view-shot, the
  media-library shim) compiles and links at the JS level.
- Native suite: 804/805 — the one failure is the pre-existing AGP pin in
  a vendored module, untouched here. `tests/photo-editor.test.mjs` pins:
  matrix correctness (identity Original, Rec.601 mono, saturation at 1 =
  identity), crop geometry, tier ordering, every control wired to a real
  handler, theming tokens, and the gallery+camera → editor → send wiring.
- **Not verified here:** on-device rendering of `feColorMatrix` in the
  installed react-native-svg build, view-shot fidelity of transformed
  overlays, camera/album permission UX, keyboard behaviour across
  Android skins, and end-to-end delivery. Before release: run the
  PERFORMANCE.md §6 protocol plus an editor pass (pick, edit every tool,
  send HD + Standard, kill network mid-send, confirm restore) on a
  mid-range Android in both themes.

## Limitations (honest)

- Filter/crop rendering is verified at the JS/type level only; if a
  future react-native-svg dropped `feColorMatrix`, preview and capture
  would agree (both render through the same SVG), so sends could never
  silently differ from the preview — the filter would just no-op in both.
- Video is not editable here: chat media is photo-only today (view-once
  photos/voice), and this editor keeps that scope.
- Crop is preset-centred (no freeform pinch crop UI); rotate is 90°
  steps. Both are real manipulations of the sent file.
- HD raises the resize/compression caps; for a heavily overlaid photo
  the baked canvas resolution is the on-screen canvas size, so HD's win
  there is the gentler compression rather than more pixels.
