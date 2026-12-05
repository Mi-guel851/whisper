/**
 * THE DEVICE HALF OF BLURHASH: local image URI in, hash out.
 *
 * Kept apart from `lib/blurhash.ts` on purpose. That module is pure maths — it
 * has no expo imports, no I/O, and is what `tests/blurhash.test.mjs` executes
 * against reference vectors. This one touches the native image pipeline, so it
 * is only ever loaded on device (and mocked in tests), and it can fail without
 * endangering the maths.
 */
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

import {
  BLURHASH_SAMPLE_WIDTH,
  encodeBlurhash,
} from "./blurhash";
import { decodePngToRgba } from "./blurhashPng";

/**
 * Hash a local image URI. Returns null on any failure — a photo without a
 * placeholder is a cosmetic loss, an upload blocked by hashing is not.
 */
export async function blurhashForLocalImage(uri: string): Promise<string | null> {
  try {
    const context = ImageManipulator.manipulate(uri).resize({ width: BLURHASH_SAMPLE_WIDTH });
    const rendered = await context.renderAsync();
    const result = await rendered.saveAsync({
      format: SaveFormat.PNG,
      base64: true,
      compress: 1,
    });
    if (!result.base64) return null;
    const { rgba, width, height } = decodePngToRgba(base64ToBytes(result.base64));
    return encodeBlurhash(rgba, width, height);
  } catch {
    return null;
  }
}

/** Base64 → bytes, without Node's Buffer (it does not exist on device). */
export function base64ToBytes(base64: string): Uint8Array {
  const binary = globalThis.atob
    ? globalThis.atob(base64)
    : /* istanbul ignore next — every RN runtime has atob */
      (() => {
        throw new Error("blurhash: no base64 decoder");
      })();
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
