# Welcome reference restoration — 2026-10-29

## Cause

The previous welcome was made from the two photographed artwork layers. A later
launch optimization removed them and redrew the screen using ghost stickers,
new text, a different central icon and simple corner shapes. That changed both
the images and their placement. The screenshot mismatch was a design change,
not a failed font or a missing profile download.

## Restored

- `welcome-base.webp` and `welcome-orbit.webp` are the original historical
  files. The base supplies the background, original ghost, typography, copy,
  gradient Start button and corner waves; the transparent orbit supplies the
  nine portraits. Their content and pixel dimensions are pinned by tests.
- The source canvas is aspect-fitted without cropping. The original portrait
  ring starts at 61° (the supplied reference frame) and then completes a turn
  every 64 seconds. It stays at that angle under reduced motion and while the
  launch overlay is present.
- The transparent Start hit target now encloses the entire actual painted pill,
  including its lower edge. It has an accessible label, visible press feedback,
  a double-tap guard and guarded replace/push navigation to the auth flow.
- `expo-image` downscales the layers to the view rather than stretching a
  full-resolution decode. Both must be displayed before the signed-out splash
  reveals them, but the existing five-second floor and nine-second launch limit
  remain. A failed or stalled image first switches to a complete static 61°
  composite, then to an accessible emergency screen if that also fails.
  Signed-in and other routes do not wait on the welcome artwork.

## What was checked, and what remains

A software composite of the restored layers was compared with the supplied
720×1576 reference screenshot: the reference frame fits the source at 720 px
wide, approximately 43 px from the top. The 61° static fallback had a mean
absolute difference of about 2.03/255 per RGB channel over the 720×1410 content
region, excluding the system bars. Resampling and JPEG compression prevent a
pixel-identical comparison; this is a comparison of artwork, **not** a screenshot
from the running app.

The automated tests cover the exact artwork hashes, responsive geometry, the
Start target and navigation guard, display readiness, reduced motion, errors and
timeouts. Android and iOS Expo exports include all three artwork files. No
Android or iOS device/emulator was available for this pass, so appearance, navigation,
system bars, startup time and memory still need a release-build device check.

On a device, force-stop and cold-open while signed out; compare the entire first
screen to the reference, tap the middle and lower edge of Start, then verify
signup/back navigation. Repeat with reduced motion enabled, different phone sizes,
and an older/low-memory Android. Also cold-open signed in to confirm the splash
does not wait for welcome art. The five-second launch floor is intentional.
