#!/usr/bin/env python3
"""Regenerate the launcher/adaptive icon set from `icon-source.png`.

Run from anywhere with `python -m pip install Pillow` then
`python whisper-native/scripts/build-app-icon.py`.

WHY THE SOURCE IS KEPT AND WHY IT IS NOT UPLOADED

`icon-source.png` is the uploaded artwork — the real thing, 1920px, with the
rounded square's corners transparent. It is the source for this script, exactly
as the two uploaded JPGs are the source for `build-launch-assets.py`: kept in the
repository, excluded from the EAS upload in `.easignore`. Nothing in the bundle
may `require()` it, or Metro would fail to resolve a file that is not in the
upload.

WHAT IT PRODUCES

  assets/icon.png                     full-bleed field + the mark, 1024
  assets/adaptive-icon.png            the mark alone, on transparency, sized for
                                      Android's safe zone (108dp canvas shows
                                      72dp; the mark stays inside that)
  assets/android-icon-background.png  the field alone, opaque, 1024 — this is the
                                      adaptive icon's BACKGROUND, which is what
                                      stops APIs 26-32 drawing the mark on
                                      `backgroundColor` (near-black) instead
  assets/adaptive-icon-monochrome.png the mark as a solid silhouette, white on
                                      transparent, for Android 13+ themed icons

The legacy icon is full-bleed on purpose: a launcher masks it (squircle, circle,
teardrop — the user chooses), and a letterboxed rounded square inside another
mask reads as a smaller icon with black corners. Filling the field to the edges
from the artwork's own gradient means every mask looks right.

MEASURED FROM THE SOURCE, NOT GUESSED

The field is a pure horizontal sweep — the artwork's own top row and bottom row
agree to within a couple of levels — sampled at 25%/75% and extrapolated to the
edges, so the fill matches the artwork exactly and the seam where the opaque
rounded square ends is invisible. The mark's white fill and its dark band are
lifted from the source's own pixels and re-inked (white, black) rather than
copied with a gradient fringe around them.
"""
from pathlib import Path
import sys

try:
    from PIL import Image, ImageDraw, ImageFilter
except ImportError:  # pragma: no cover
    sys.exit("Pillow is required: python -m pip install Pillow")

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "icon-source.png"
ASSETS = ROOT / "assets"
CANVAS = 1024

# The mark inside the adaptive icon, as a fraction of the 108dp canvas. Android
# shows the middle 72dp (66.7%) and may mask it to a circle inscribed in that,
# so the mark's height must leave a margin: 0.56 of the canvas is 60dp, which
# clears a circle of 72dp with room for the outline and the halo.
ADAPTIVE_MARK_HEIGHT = 0.56
GLOW = (150, 192, 255)
GLOW_ALPHA = 90          # of 255, at the silhouette, falling off outward
SHADOW_ALPHA = 46


def load_source() -> tuple[Image.Image, tuple[int, int, int, int]]:
    """The artwork, and the box its opaque content occupies."""
    art = Image.open(SRC).convert("RGBA")
    box = art.getchannel("A").point(lambda a: 255 if a > 8 else 0).getbbox()
    if box is None:
        sys.exit(f"{SRC.name} has no opaque pixels")
    return art, box


def field_colours(art: Image.Image, box: tuple[int, int, int, int]) -> tuple[tuple[int, int, int], tuple[int, int, int]]:
    """The gradient's two ends, solved from samples well inside the edge."""
    x0, y0, x1, y1 = box
    width = x1 - x0
    y = y0 + int((y1 - y0) * 0.05)          # a strip the mark never reaches
    a = art.getpixel((x0 + int(width * 0.25), y))[:3]
    b = art.getpixel((x0 + int(width * 0.75), y))[:3]
    left = tuple(round(a[i] + (a[i] - b[i]) / 2) for i in range(3))    # at 0.00
    right = tuple(round(b[i] + (b[i] - a[i]) / 2) for i in range(3))   # at 1.00
    return left, right


def gradient(size: int, left: tuple[int, int, int], right: tuple[int, int, int]) -> Image.Image:
    """A horizontal sweep in `size`, drawn as one row and stretched — exact, and
    it keeps the sweeps banding-free without a per-pixel loop."""
    row = Image.new("RGB", (size, 1))
    px = row.load()
    for x in range(size):
        f = x / (size - 1)
        px[x, 0] = tuple(round(left[i] + (right[i] - left[i]) * f) for i in range(3))
    return row.resize((size, size), Image.BICUBIC)


def masks(art: Image.Image, box: tuple[int, int, int, int], size: int):
    """The mark's white fill, and its whole silhouette (fill + dark band)."""
    crop = art.crop(box)
    w, h = crop.size
    scale = size / max(w, h)
    crop = crop.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.LANCZOS)
    px = crop.load()
    white = Image.new("L", crop.size, 0)
    ink = Image.new("L", crop.size, 0)
    wp, ip = white.load(), ink.load()
    for y in range(crop.size[1]):
        for x in range(crop.size[0]):
            r, g, b, alpha = px[x, y]
            if alpha < 40:
                continue
            if r > 185 and g > 185 and b > 185:       # the letter's fill
                wp[x, y] = 255
                ip[x, y] = 255
            elif max(r, g, b) < 90:                    # its outline
                ip[x, y] = 255
    # Close the antialiased seam between fill and band so the silhouette is solid.
    ink = ink.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.MinFilter(3))
    return white, ink


def place(mask: Image.Image, size: int, height_fraction: float, offset: tuple[int, int] = (0, 0)):
    """Centre a mask on a `size` canvas at the requested height."""
    scale = (size * height_fraction) / mask.height
    resized = mask.resize((max(1, round(mask.width * scale)), round(mask.height * scale)), Image.LANCZOS)
    out = Image.new("L", (size, size), 0)
    out.paste(resized, ((size - resized.width) // 2 + offset[0], (size - resized.height) // 2 + offset[1]))
    return out


def main() -> None:
    if not SRC.exists():
        sys.exit(f"missing {SRC.relative_to(ROOT)} — the uploaded artwork is the source for this script")

    art, box = load_source()
    left, right = field_colours(art, box)
    fill = gradient(CANVAS, left, right)
    print(f"field  {left} -> {right}")

    # ---- the legacy icon: the artwork, full bleed -------------------------
    content = Image.new("RGBA", art.size, (0, 0, 0, 0))
    content.paste(art, (0, 0))
    scaled = content.resize((CANVAS, CANVAS), Image.LANCZOS)
    icon = fill.convert("RGBA")
    icon = Image.alpha_composite(icon, scaled)
    icon.convert("RGB").save(ASSETS / "icon.png")
    print("wrote  assets/icon.png")

    # ---- the field on its own, as the adaptive background ------------------
    fill.save(ASSETS / "android-icon-background.png")
    print("wrote  assets/android-icon-background.png")

    # ---- the mark alone, for the adaptive foreground -----------------------
    white, silhouette = masks(art, box, CANVAS)
    base_white = place(white, CANVAS, ADAPTIVE_MARK_HEIGHT)
    base_ink = place(silhouette, CANVAS, ADAPTIVE_MARK_HEIGHT)

    x, y = base_ink.getbbox()[:2]
    wide, tall = base_ink.width, base_ink.height
    shadow = base_ink.filter(ImageFilter.GaussianBlur(14)).point(lambda a: int(a * SHADOW_ALPHA / 255))
    glow = base_ink.filter(ImageFilter.GaussianBlur(26)).point(lambda a: int(a * GLOW_ALPHA / 255))

    fg = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    for layer, colour, offset in (
        (shadow, (0, 0, 0), (5, 7)),
        (glow, GLOW, (0, 0)),
        (base_ink, (0, 0, 0), (0, 0)),
        (base_white, (255, 255, 255), (0, 0)),
    ):
        tinted = Image.new("RGBA", (CANVAS, CANVAS), colour + (0,))
        tinted.putalpha(layer)
        if offset != (0, 0):
            shifted = Image.new("RGBA", (CANVAS, CANVAS), colour + (0,))
            shifted.paste(tinted, offset)
            tinted = shifted
        fg = Image.alpha_composite(fg, tinted)
    fg.save(ASSETS / "adaptive-icon.png")
    print("wrote  assets/adaptive-icon.png")

    # ---- the same mark as a single solid shape, for themed icons -----------
    mono = Image.new("RGBA", (CANVAS, CANVAS), (255, 255, 255, 0))
    mono.putalpha(base_ink)
    mono.save(ASSETS / "adaptive-icon-monochrome.png")
    print("wrote  assets/adaptive-icon-monochrome.png")

    # ---- a masked preview, so a human can check it without a device --------
    preview = fg.copy()
    if (ASSETS / "android-icon-background.png").exists():
        preview = Image.alpha_composite(fill.convert("RGBA"), preview)
    preview.convert("RGB").resize((384, 384), Image.LANCZOS).save("/tmp/icon-preview-adaptive.png")
    icon.convert("RGB").resize((384, 384), Image.LANCZOS).save("/tmp/icon-preview-legacy.png")


if __name__ == "__main__":
    main()
