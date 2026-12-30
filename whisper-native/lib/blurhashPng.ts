/**
 * A minimal PNG → RGBA decoder, for blurhash sampling only.
 *
 * WHY BY HAND. The device has no `<canvas>`. `expo-image-manipulator` can only
 * hand back a file or base64 — never raw pixels — so *somebody* has to inflate
 * the IDAT stream. The options were `pngjs` (Node streams, `Buffer`, `zlib`:
 * unavailable and heavy) or ~120 lines that cover the one narrow case we
 * produce ourselves: an 8-bit, non-interlaced, RGB or RGBA PNG written by the
 * native encoder, a few hundred bytes after resize.
 *
 * Every unsupported shape throws. Callers of `blurhashForLocalImage` treat a
 * throw as "no placeholder", which is the correct outcome for a photo we cannot
 * sample: the card falls back to its solid plate and the upload still happens.
 */
/* Inflate-only entry: the pako root ESM bundle ships deflate+gzip too
   (~230KB source) for one inflate call in the whole app. */
import { inflate } from "pako/lib/inflate.js";

export type DecodedPng = { rgba: Uint8ClampedArray; width: number; height: number };

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

const readUint32 = (bytes: Uint8Array, offset: number) =>
  ((bytes[offset] << 24) |
    (bytes[offset + 1] << 16) |
    (bytes[offset + 2] << 8) |
    bytes[offset + 3]) >>>
  0;

export function decodePngToRgba(bytes: Uint8Array): DecodedPng {
  for (let i = 0; i < SIGNATURE.length; i++) {
    if (bytes[i] !== SIGNATURE[i]) throw new Error("blurhash: not a PNG");
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlaced = false;
  const idat: Uint8Array[] = [];
  let idatLength = 0;

  let offset = 8;
  while (offset < bytes.length) {
    const length = readUint32(bytes, offset);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    );
    const start = offset + 8;
    if (type === "IHDR") {
      width = readUint32(bytes, start);
      height = readUint32(bytes, start + 4);
      bitDepth = bytes[start + 8];
      colorType = bytes[start + 9];
      interlaced = bytes[start + 12] !== 0;
    } else if (type === "IDAT") {
      idat.push(bytes.subarray(start, start + length));
      idatLength += length;
    } else if (type === "IEND") {
      break;
    }
    offset = start + length + 4; // length + payload + CRC
  }

  if (!width || !height) throw new Error("blurhash: PNG has no size");
  if (bitDepth !== 8) throw new Error("blurhash: only 8-bit PNGs are sampled");
  if (interlaced) throw new Error("blurhash: interlaced PNGs are not sampled");
  if (!idat.length) throw new Error("blurhash: PNG has no pixels");

  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!channels) throw new Error("blurhash: only RGB and RGBA PNGs are sampled");

  const compressed = new Uint8Array(idatLength);
  let at = 0;
  for (const chunk of idat) {
    compressed.set(chunk, at);
    at += chunk.length;
  }
  const raw = inflate(compressed);

  const stride = width * channels;
  const rgba = new Uint8ClampedArray(width * height * 4);
  /* PNG scanlines are filtered against the pixel to the left (Sub), above
     (Up), above-left (Average), and/or the Paeth predictor. Undo each in place
     before widening to RGBA. */
  const prior = new Uint8Array(stride);
  const line = new Uint8Array(stride);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const source = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const value = raw[source + x];
      const left = x >= channels ? line[x - channels] : 0;
      const up = prior[x];
      const upLeft = x >= channels ? prior[x - channels] : 0;
      let restored: number;
      switch (filter) {
        case 0:
          restored = value;
          break;
        case 1:
          restored = value + left;
          break;
        case 2:
          restored = value + up;
          break;
        case 3:
          restored = value + ((left + up) >> 1);
          break;
        case 4: {
          /* Paeth predictor: whichever neighbour the gradient points at. */
          const estimate = left + up - upLeft;
          const distanceLeft = Math.abs(estimate - left);
          const distanceUp = Math.abs(estimate - up);
          const distanceUpLeft = Math.abs(estimate - upLeft);
          const candidate =
            distanceLeft <= distanceUp && distanceLeft <= distanceUpLeft
              ? left
              : distanceUp <= distanceUpLeft
                ? up
                : upLeft;
          restored = value + candidate;
          break;
        }
        default:
          throw new Error(`blurhash: unknown PNG filter ${filter}`);
      }
      line[x] = restored & 0xff;
    }

    for (let x = 0; x < width; x++) {
      const s = x * channels;
      const d = (y * width + x) * 4;
      rgba[d] = line[s];
      rgba[d + 1] = line[s + 1];
      rgba[d + 2] = line[s + 2];
      rgba[d + 3] = channels === 4 ? line[s + 3] : 255;
    }
    prior.set(line);
  }

  return { rgba, width, height };
}
