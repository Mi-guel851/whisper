import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { inflateSync } from "node:zlib";

/**
 * THE LAUNCHER ART, ASSERTED.
 *
 * The icon is the one asset whose mistakes are invisible in development and
 * permanent on a device: a transparent corner shows as black in every launcher,
 * a foreground that ignores Android's safe zone gets its outline clipped by the
 * mask the user chose, and a stray image dropped in the project root can end up
 * inside the APK. So the files that ship are read and measured here, with a
 * small PNG decoder rather than an image dependency — the tests run in CI with
 * nothing installed but Node.
 */

const root = new URL("../", import.meta.url);
const appJson = JSON.parse(readFileSync(new URL("app.json", root), "utf8")).expo;
const asset = (name) => readFileSync(new URL(`assets/${name}`, root));

/* -------------------------------------------------------------------------
 * A minimal PNG reader: 8-bit, non-interlaced, RGB or RGBA.
 * ---------------------------------------------------------------------- */

function decodePng(buffer) {
  assert.equal(buffer.readUInt32BE(0), 0x89504e47, "not a PNG");
  let offset = 8;
  let header = null;
  const idat = [];

  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        interlace: data[12],
      };
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }

  assert.ok(header, "PNG has no IHDR");
  assert.equal(header.bitDepth, 8, "the icon reader only handles 8-bit channels");
  assert.equal(header.interlace, 0, "the icon reader only handles non-interlaced PNGs");
  const channels = header.colorType === 6 ? 4 : header.colorType === 2 ? 3 : null;
  assert.ok(channels, `unsupported PNG colour type ${header.colorType}`);

  const raw = inflateSync(Buffer.concat(idat));
  const stride = header.width * channels;
  const pixels = Buffer.alloc(header.height * stride);
  let previous = Buffer.alloc(stride);

  for (let y = 0; y < header.height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const out = pixels.subarray(y * stride, (y + 1) * stride);
    for (let i = 0; i < stride; i += 1) {
      const a = i >= channels ? out[i - channels] : 0;
      const b = previous[i];
      const c = i >= channels ? previous[i - channels] : 0;
      let value = line[i];
      if (filter === 1) value += a;
      else if (filter === 2) value += b;
      else if (filter === 3) value += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[i] = value & 0xff;
    }
    previous = out;
  }

  return {
    ...header,
    channels,
    pixel(x, y) {
      const at = y * stride + x * channels;
      return {
        r: pixels[at],
        g: pixels[at + 1],
        b: pixels[at + 2],
        a: channels === 4 ? pixels[at + 3] : 255,
      };
    },
  };
}

/** The box containing every pixel with `a > threshold`, in canvas fractions. */
function opaqueBox(image, threshold = 200) {
  let minX = image.width;
  let minY = image.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < image.height; y += 2) {
    for (let x = 0; x < image.width; x += 2) {
      if (image.pixel(x, y).a > threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  assert.ok(maxX >= 0, "the image has no opaque pixels");
  return {
    left: minX / image.width,
    top: minY / image.height,
    right: maxX / image.width,
    bottom: maxY / image.height,
  };
}

/* -------------------------------------------------------------------------
 * The configuration, and the files it points at.
 * ---------------------------------------------------------------------- */

test("app.json points at launcher art that exists", () => {
  assert.equal(appJson.icon, "./assets/icon.png", "the legacy icon is the top-level `icon`");

  const adaptive = appJson.android.adaptiveIcon;
  assert.equal(adaptive.foregroundImage, "./assets/adaptive-icon.png");
  assert.equal(adaptive.monochromeImage, "./assets/adaptive-icon-monochrome.png");
  assert.equal(
    adaptive.backgroundImage,
    "./assets/android-icon-background.png",
    "the gradient field is the adaptive background — without it, API 26-32 paints the mark on `backgroundColor`"
  );

  for (const path of [
    appJson.icon,
    adaptive.foregroundImage,
    adaptive.monochromeImage,
    adaptive.backgroundImage,
  ]) {
    const bytes = readFileSync(new URL(path.replace("./", ""), root));
    assert.ok(bytes.length > 512, `${path} is empty`);
    assert.equal(bytes.readUInt32BE(0), 0x89504e47, `${path} must be a PNG`);
  }
});

test("the OS splash wordmark is centered with transparent square padding", () => {
  const splashLogo = decodePng(asset("splash-logo.png"));
  assert.equal(splashLogo.width, 700);
  assert.equal(splashLogo.height, 700);
  assert.equal(splashLogo.channels, 4);

  const box = opaqueBox(splashLogo, 200);
  assert.ok(box.left > 0.1 && box.right < 0.9, "the wordmark keeps breathing room around the Android splash mask");
  assert.ok(box.top > 0.25 && box.bottom < 0.75, "the wordmark is centered vertically on the square canvas");
  assert.ok(Math.abs((box.left + box.right) / 2 - 0.5) < 0.02, "the wordmark is centered horizontally");
});

test("the OS splash wordmark carries no dark stroke", () => {
  /* The first splash-logo wore the comp's dark background as an ~18 px black
     outline: its alpha was the letter mask dilated (MaxFilter(37)) with the
     photo's dark RGB kept underneath. Measured here so it cannot return: the
     opaque box (everything the OS frame would show as solid) may exceed the
     bright-ink box (the letters themselves) by only a feather — the soft
     backdrop shadow stays under the opaque threshold by design. */
  const splashLogo = decodePng(asset("splash-logo.png"));
  const box = (bright) => {
    let minX = splashLogo.width, minY = splashLogo.height, maxX = -1, maxY = -1;
    for (let y = 0; y < splashLogo.height; y++) {
      for (let x = 0; x < splashLogo.width; x++) {
        const px = splashLogo.pixel(x, y);
        if (px.a <= 200) continue;
        if (bright && !(px.r > 160 && px.g > 160 && px.b > 160)) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    return { minX, minY, maxX, maxY };
  };
  const opaque = box(false);
  const ink = box(true);
  const feather = 6; // px of anti-aliasing rim, in a 700 px field
  assert.ok(ink.minX - opaque.minX <= feather, "no dark rim on the left of the wordmark");
  assert.ok(opaque.maxX - ink.maxX <= feather, "no dark rim on the right of the wordmark");
  assert.ok(ink.minY - opaque.minY <= feather, "no dark rim above the wordmark");
  assert.ok(opaque.maxY - ink.maxY <= feather, "no dark rim below the wordmark");
  /* Same size as the stroked mark it replaces: 475x116 of ink in the field. */
  assert.ok(Math.abs(ink.maxX - ink.minX + 1 - 475) <= 4, "the wordmark keeps its width");
  assert.ok(Math.abs(ink.maxY - ink.minY + 1 - 116) <= 4, "the wordmark keeps its height");
});

test("the legacy icon is full-bleed — a launcher masks it, so it must have no transparent corners", () => {
  const icon = decodePng(asset("icon.png"));
  assert.equal(icon.width, 1024);
  assert.equal(icon.height, 1024);

  for (const [x, y] of [
    [0, 0],
    [icon.width - 1, 0],
    [0, icon.height - 1],
    [icon.width - 1, icon.height - 1],
  ]) {
    assert.equal(icon.pixel(x, y).a, 255, `corner ${x},${y} is transparent: every launcher mask would show black there`);
  }
});

test("the adaptive foreground keeps the mark inside Android's safe zone", () => {
  const fg = decodePng(asset("adaptive-icon.png"));
  assert.equal(fg.width, 1024);
  assert.equal(fg.height, 1024);
  assert.equal(fg.channels, 4, "the foreground must carry alpha");

  for (const [x, y] of [
    [0, 0],
    [fg.width - 1, fg.height - 1],
    [0, fg.height - 1],
    [fg.width - 1, 0],
  ]) {
    assert.equal(fg.pixel(x, y).a, 0, `corner ${x},${y} is painted: the foreground must be transparent outside the mark`);
  }

  /* Android shows the middle 72dp of a 108dp canvas and may mask it to a circle
     inscribed in that — 66.7% of the canvas. The mark's *solid* pixels (alpha
     above the soft halo) have to sit inside it, or a circular launcher clips
     the W's outline. */
  const box = opaqueBox(fg, 200);
  const margin = (1 - 72 / 108) / 2;
  assert.ok(box.left >= margin, `mark starts at ${box.left.toFixed(3)}, inside the safe zone is >= ${margin.toFixed(3)}`);
  assert.ok(box.top >= margin, `mark starts at ${box.top.toFixed(3)}`);
  assert.ok(box.right <= 1 - margin, `mark ends at ${box.right.toFixed(3)}`);
  assert.ok(box.bottom <= 1 - margin, `mark ends at ${box.bottom.toFixed(3)}`);
});

test("the adaptive background is the gradient field, opaque edge to edge", () => {
  const bg = decodePng(asset("android-icon-background.png"));
  assert.equal(bg.width, 1024);
  assert.equal(bg.height, 1024);
  assert.equal(bg.channels, 3, "the background is a flat field — no alpha to composite wrongly");

  /* A blue -> violet sweep: the left edge is blue-dominant and the right edge
     violet-dominant, and nothing in between is a checkerboard. */
  const left = bg.pixel(4, Math.floor(bg.height / 2));
  const mid = bg.pixel(Math.floor(bg.width / 2), Math.floor(bg.height / 2));
  const right = bg.pixel(bg.width - 5, Math.floor(bg.height / 2));
  assert.ok(left.b > left.r + 120, `left edge should be blue, got ${JSON.stringify(left)}`);
  assert.ok(right.r > 120 && right.b > 200, `right edge should be violet, got ${JSON.stringify(right)}`);
  assert.ok(mid.b > 200, `the middle should stay saturated, got ${JSON.stringify(mid)}`);
});

test("the monochrome icon is a single shape in one colour — never the gradient", () => {
  const mono = decodePng(asset("adaptive-icon-monochrome.png"));
  let painted = 0;
  for (let y = 0; y < mono.height; y += 4) {
    for (let x = 0; x < mono.width; x += 4) {
      const { r, g, b, a } = mono.pixel(x, y);
      if (a <= 200) continue;
      painted += 1;
      assert.ok(
        Math.max(r, g, b) - Math.min(r, g, b) <= 12,
        `pixel ${x},${y} is coloured (${r},${g},${b}) — Android tints the monochrome icon itself`
      );
    }
  }
  assert.ok(painted > 100, "the monochrome icon is blank");
});

/* -------------------------------------------------------------------------
 * The thing that prompted this test: a working image dropped at the root.
 * ---------------------------------------------------------------------- */

test("no stray image sits in the project root, and the EAS upload would refuse one anyway", () => {
  const rootFiles = readdirSync(new URL("./", root), { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);

  /* The two uploaded launch photographs are the documented exception: they are
     the source for `scripts/build-launch-assets.py`, excluded from the EAS
     upload, and read by `tests/splash.test.mjs`. The icon's own source is
     allowed by name if it is ever restored. Nothing else belongs here. */
  const documented = new Set([
    "img_20260925_232634.jpg",
    "img_20260926_003758.jpg",
    "icon-source.png",
  ]);
  const strays = rootFiles
    .filter((name) => /\.(png|jpe?g|webp|gif|bmp)$/i.test(name))
    .filter((name) => !documented.has(name));
  assert.deepEqual(strays, [], `remove these from the project root — the launcher art lives in assets/: ${strays.join(", ")}`);

  const easignore = readFileSync(new URL(".easignore", root), "utf8");
  for (const pattern of ["/2026*.png", "/icon*.png", "/*.jpg", "/*.webp"]) {
    assert.ok(
      easignore.includes(pattern),
      `.easignore must exclude root-level working images (${pattern}) so a stray file can never be uploaded or prebuilt against`
    );
  }
});

test("no downloaded or built artifact sits in the project root", () => {
  const rootFiles = readdirSync(new URL("./", root), { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);

  /* The image test above only guards pictures. A pip wheel downloaded for
     `scripts/build-app-icon.py` was committed at this root — the same mistake in
     a different extension, and one the APK verifier would never have looked at,
     because it only knows about images. Anything downloaded or produced, and
     never authored, is refused here by extension. */
  const artifacts = rootFiles.filter((name) => /\.(whl|tar\.gz|tgz|zip|apk|aab|ipa|jar|aar)$/i.test(name));
  assert.deepEqual(artifacts, [], `downloads and build outputs do not belong in the project root: ${artifacts.join(", ")}`);

  const gitignore = readFileSync(new URL(".gitignore", root), "utf8");
  const easignore = readFileSync(new URL(".easignore", root), "utf8");
  for (const pattern of ["*.whl", "*.zip", "*.apk"]) {
    assert.ok(gitignore.includes(pattern), `.gitignore must refuse ${pattern} in the project root`);
    assert.ok(easignore.includes(pattern), `.easignore must refuse ${pattern} so a download can never reach a build`);
  }
});

test("the verifier's stowaway check covers source art that is not named img_*", () => {
  const verifier = readFileSync(new URL("scripts/verify-apk.mjs", root), "utf8");
  /* The original pattern only matched `img_2026…`; a download named with its own
     date (the shape a pasted screenshot arrives in) slipped past it. */
  assert.ok(verifier.includes("2026\\d{4}_\\d+"), "the verifier must match a date-named image");
  assert.ok(verifier.includes("icon-source"), "the verifier must match the icon's own source");
});
