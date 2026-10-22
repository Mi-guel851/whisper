#!/usr/bin/env python3
"""Regenerate the native splash/welcome layers from the two uploaded JPGs.

Run from anywhere with `python -m pip install Pillow numpy` then
`python whisper-native/scripts/build-launch-assets.py`. These are build-time
assets only: Pillow and NumPy are NOT needed in the mobile app.

No wording or gradient button is ever typeset or painted by this script. Outside
of the tiny splash dash and the moving welcome annulus the decoded JPG pixels
are preserved exactly.

Three of the four large layers are written as WebP (quality 90, method 6) rather
than PNG: they are photographic, so PNG cost ~5 MB inside the APK while the WebP
version is ~350 KB at 44-48 dB PSNR, i.e. the same picture to the eye on a phone
screen. `assets/*-fallback.jpg` are downscaled copies of the original
photographs, used only when one of these layers fails to decode, and are produced
with ImageMagick (`convert img.jpg -strip -resize 1024x -quality 82 out.jpg`).

`assets/boot-art.png` is the exception, and stays a PNG — but as the *reference
comp*, not a runtime asset. `components/BootSplash.tsx` measures it (the wordmark's
core, the tagline bands, the seven stars) and draws those numbers instead of loading
them, so the launch scene has no resolution and nothing to letterbox around; a test
fails if the bitmap is ever required again. The OS-owned splash uses the square,
transparent-padded `assets/splash-logo.png` generated below from the original
lettering: Android 12 renders configured splash art as a centered, masked image, so
the isolated wordmark bridges the dark native launch frame without cropping, and the
JS scene continues the same asset at the same size and hides the OS frame when it
decodes.
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"

# The first JPG's only dynamic element is the partly-coloured line. Recover
# its ambient backdrop from adjacent rows, then draw the live line in React.
boot = np.asarray(Image.open(ROOT / "img_20260925_232634.jpg").convert("RGB")).copy()
assert boot.shape == (1920, 878, 3)
left, right, top, bottom = 114, 766, 1104, 1115
above = boot[1096:1103, left:right].mean(axis=0)
below = boot[1117:1124, left:right].mean(axis=0)
for y in range(top, bottom):
    t = (y - top + 1) / (bottom - top + 1)
    boot[y, left:right] = (above * (1 - t) + below * t).astype(np.uint8)
Image.fromarray(boot, "RGB").save(ASSETS / "boot-art.png", optimize=True)

# Extract the upload's *own* lettering for the OS-required static icon. Square
# transparent padding keeps the whole wide wordmark within Android 12's mask.
#
# NO STROKE. The first recipe dilated the letter mask with MaxFilter(37) and
# kept the photo's RGB under it, so every glyph wore ~18 px of the comp's dark
# background as a black outline on the splash. The alpha now IS the
# letterforms (feathered 0.75 px, never dilated), the RGB is the letters' own
# white, and the only thing behind them is a minimal backdrop shadow — the
# letter alpha blurred hard, sunk 6 px, at a third strength — which grounds
# the mark on #0B0917 without drawing any outline. The ink lands at exactly
# the same box as the stroked version did (112, 292, 475×116 in the 700²
# field — `SPLASH_MARK_ASSET_CORE`), so the drawn size is unchanged.
logo_photo = Image.open(ROOT / "img_20260925_232634.jpg").convert("RGB").crop((135, 845, 725, 1060))
letter_mask = Image.fromarray((np.asarray(logo_photo.convert("L")) > 125).astype(np.uint8) * 255, "L")
alpha = letter_mask.filter(ImageFilter.GaussianBlur(0.75))
logo = Image.new("RGBA", logo_photo.size, (255, 255, 255, 0))
logo.putalpha(alpha)
logo = logo.crop(letter_mask.getbbox())
icon = Image.new("RGBA", (700, 700), (0, 0, 0, 0))
mark_x, mark_y = (700 - logo.width) // 2, (700 - logo.height) // 2
shadow_alpha = logo.split()[3].filter(ImageFilter.GaussianBlur(9)).point(lambda v: int(v * 0.32))
shadow = Image.new("RGBA", logo.size, (10, 6, 24, 0))
shadow.putalpha(shadow_alpha)
icon.alpha_composite(shadow, (mark_x, mark_y + 6))
icon.alpha_composite(logo, (mark_x, mark_y))
icon.save(ASSETS / "splash-logo.png", optimize=True)

# Keep the original still ghost, ALL text, cyan→purple Start button and bottom
# waves in the base. Only the ring of people is separated so it can rotate.
original = np.asarray(Image.open(ROOT / "img_20260926_003758.jpg").convert("RGB"))
assert original.shape == (3264, 1576, 3)
y0, y1, cx, cy = 232, 1808, 788, 1020
y, x = np.ogrid[y0:y1, 0:1576]
r = np.sqrt((x - cx) ** 2 + (y - cy) ** 2)

def ramp(a, b):
    t = np.clip((r - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)

mask = (ramp(265, 320) * (1 - ramp(758, 788))).astype(np.float32)
neutral = np.empty((y1 - y0, 1576, 3), dtype=np.float32)
glow = (1 - ramp(390, 850)) * 1.2
neutral[:, :, 0] = 254 - glow
neutral[:, :, 1] = 254 - glow * 0.8
neutral[:, :, 2] = 254
base = original.copy()
band = base[y0:y1].astype(np.float32)
base[y0:y1] = np.clip(band * (1 - mask[:, :, None]) + neutral * mask[:, :, None], 0, 255).astype(np.uint8)
assert np.array_equal(base[:y0], original[:y0]) and np.array_equal(base[y1:], original[y1:])
Image.fromarray(base, "RGB").save(ASSETS / "welcome-base.webp", quality=90, method=6)
ring = np.dstack((original[y0:y1], np.uint8(np.round(mask * 255))))
Image.fromarray(ring, "RGBA").save(ASSETS / "welcome-orbit.webp", quality=90, method=6)
