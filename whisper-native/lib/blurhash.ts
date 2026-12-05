/**
 * BLURHASH — the placeholder a photo is born with.
 *
 * A timeline photo used to appear as a hole: `LoadingImage`'s skeleton, or
 * nothing at all, until the real bytes decoded. On a mid-range Android on a
 * marginal link, that hole is the difference between "this app streams" and
 * "this app loads". A blurhash is a ~30-byte string that decodes into a soft
 * colour field in the shape of the photo, so the photo is *already there* at
 * the moment the card mounts and the real bytes simply replace it.
 *
 * WHY WE COMPUTE IT OURSELVES
 * ---------------------------
 * The hash has to exist before the first viewer asks for the image, and the
 * server never sees the bytes (Cloudinary is unsigned-direct from the device).
 * The optional `expo-blurhash` route was rejected: it is another native module
 * for a job that runs exactly once per upload, off the critical path, and this
 * repo has been removing managed modules, not adding them.
 *
 * THE PIPELINE (all of it cheap, all of it off the UI thread's critical path)
 * --------------------------------------------------------------------------
 *   1. `lib/blurhashUpload.ts` resizes the *prepared upload* — the one that is
 *      already going to the cloud — down to a 32px-wide PNG and hands back
 *      base64. This is the same native decode the upload already paid for, at
 *      thumbnail size, so it costs single-digit milliseconds on device.
 *   2. The PNG is inflated with `pako` (pure JS zlib; no Buffer, no Node
 *      built-ins) into raw RGBA — `lib/blurhashPng.ts` does that in ~1ms for a
 *      32×32 image.
 *   3. `encodeBlurhash` walks the pixels into a 4×3 DCT and emits the string.
 *      The maths is the reference algorithm, written out in `encodeBlurhash`
 *      below, and tested against hand-computed vectors in
 *      `tests/blurhash.test.mjs`.
 *
 * FAILURE IS ALWAYS ACCEPTABLE. A photo that cannot be hashed still uploads;
 * its card falls back to the solid placeholder it used before. Nothing here is
 * allowed to throw into an upload path.
 */

/* This module deliberately imports NOTHING but the pure PNG decoder: no expo
   modules, no I/O. It is the layer a test can execute. */

/** Width the sample is reduced to. The reference implementation uses ~32px;
 * anything smaller loses structure, anything larger costs frames for detail a
 * blurred placeholder cannot show. */
export const BLURHASH_SAMPLE_WIDTH = 32;
/** 4×3 is the component count the reference implementation defaults to: enough
 * for a sky-over-land photo to read as "sky over land", few enough that the
 * string stays ~30 bytes. */
export const BLURHASH_COMPONENTS_X = 4;
export const BLURHASH_COMPONENTS_Y = 3;

const ALPHABET =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~";

function sRGBToLinear(value: number): number {
  const v = value / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearTosRGB(value: number): number {
  const v = Math.max(0, Math.min(1, value));
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

function signPow(value: number, exp: number): number {
  return Math.sign(value) * Math.pow(Math.abs(value), exp);
}

function encodeDC(value: number[]): number {
  const r = Math.round(linearTosRGB(value[0]) * 255);
  const g = Math.round(linearTosRGB(value[1]) * 255);
  const b = Math.round(linearTosRGB(value[2]) * 255);
  return (r << 16) + (g << 8) + b;
}

function quantiseAC(component: number, maximumValue: number): number {
  const quantised = Math.floor(
    Math.max(0, Math.min(18, Math.floor(signPow(component / maximumValue, 0.5) * 9 + 9.5)))
  );
  return quantised;
}

function encodeAC(value: number[], maximumValue: number): number {
  return (
    quantiseAC(value[0], maximumValue) * 19 * 19 +
    quantiseAC(value[1], maximumValue) * 19 +
    quantiseAC(value[2], maximumValue)
  );
}

/** Base-83, least significant digit first — the reference implementation's
 *  `encode83`, which is what makes the string decodable everywhere else. */
function encode83(value: number, length: number): string {
  let result = "";
  for (let i = 0; i < length; i++) {
    result += ALPHABET[Math.floor(value / Math.pow(83, i)) % 83];
  }
  return result;
}

/**
 * Encode raw RGBA pixels into a blurhash — the reference algorithm
 * (woltapp/blurhash, MIT), with the pixel buffer handed in rather than decoded
 * by a canvas. DC carries the average colour; the AC factors carry the 4×3 DCT
 * that makes the placeholder look like the photo instead of a grey box.
 */
export function encodeBlurhash(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  componentX: number = BLURHASH_COMPONENTS_X,
  componentY: number = BLURHASH_COMPONENTS_Y
): string {
  if (!width || !height) throw new Error("blurhash: empty image");
  if (rgba.length < width * height * 4) throw new Error("blurhash: pixel buffer too small");

  const factors: number[][] = [];
  for (let j = 0; j < componentY; j++) {
    for (let i = 0; i < componentX; i++) {
      const normalisation = i === 0 && j === 0 ? 1 : 2;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const basis =
            Math.cos((Math.PI * i * x) / width) * Math.cos((Math.PI * j * y) / height);
          const index = 4 * (x + width * y);
          r += basis * sRGBToLinear(rgba[index]);
          g += basis * sRGBToLinear(rgba[index + 1]);
          b += basis * sRGBToLinear(rgba[index + 2]);
        }
      }
      const scale = normalisation / (width * height);
      factors.push([r * scale, g * scale, b * scale]);
    }
  }

  let hash = ALPHABET[componentX - 1 + (componentY - 1) * 9];
  const maximumValue =
    factors.length > 1
      ? Math.max(...factors.slice(1).map((factor) => Math.max(...factor.map(Math.abs))))
      : 1;
  const quantisedMaximumValue = Math.max(0, Math.min(82, Math.floor(maximumValue * 166 - 0.5)));
  hash += encode83(quantisedMaximumValue, 1);
  const acMaximum = (quantisedMaximumValue + 1) / 166;

  hash += encode83(encodeDC(factors[0]), 4);
  for (let i = 1; i < factors.length; i++) {
    hash += encode83(encodeAC(factors[i], acMaximum), 2);
  }
  return hash;
}
