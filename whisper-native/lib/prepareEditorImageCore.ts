export type PreparedEditorImage = { uri: string; width: number; height: number };

/** The platform adapters do the real decoding; this owns the safety contract. */
export async function prepareEditorImageCore(
  uri: string, width: number, height: number, maxSide: number,
  deps: {
    platform: string;
    prepareAndroid?: (uri: string, side: number) => Promise<PreparedEditorImage>;
    resize: (uri: string, width: number, height: number) => Promise<PreparedEditorImage>;
  },
): Promise<PreparedEditorImage> {
  if (!uri || !(Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 && Number.isFinite(maxSide) && maxSide > 0)) {
    throw new Error("Couldn't read this photo's dimensions.");
  }
  let result: PreparedEditorImage;
  if (deps.platform === "android" && deps.prepareAndroid) {
    // The Android adapter samples as it decodes and normalizes EXIF first.
    result = await deps.prepareAndroid(uri, maxSide);
  } else if (Math.max(width, height) <= maxSide) {
    result = { uri, width, height };
  } else if (deps.platform === "android") {
    throw new Error("Update Whisper to safely edit large photos on this device.");
  } else {
    const scale = maxSide / Math.max(width, height);
    result = await deps.resize(uri, Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  }
  if (!result?.uri || !Number.isFinite(result.width) || !Number.isFinite(result.height)
    || result.width <= 0 || result.height <= 0 || Math.max(result.width, result.height) > maxSide) {
    throw new Error("Couldn't safely prepare this photo.");
  }
  return result;
}
