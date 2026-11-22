import sharp from "sharp";

// Fallback for legacy storage or accounts that disable delivery transforms.
// Work is serial and bounded; full originals never leave this server path.
let tail: Promise<unknown> = Promise.resolve();
let queued = 0;
export function makeFeedThumbnail(bytes: ArrayBuffer, variant: "feed" | "grid") {
  if (bytes.byteLength > 8 * 1024 * 1024 || queued >= 8) return Promise.resolve(null);
  queued++;
  const task = tail.catch(() => {}).then(async () => {
    try {
      const output = await sharp(Buffer.from(bytes), { limitInputPixels: 20_000_000, animated: false, sequentialRead: true })
        .rotate().resize(variant === "grid" ? 320 : 960, variant === "grid" ? 320 : 640, { fit: "cover", withoutEnlargement: true })
        .webp({ quality: 76, effort: 2 }).toBuffer();
      return { bytes: Uint8Array.from(output).buffer, contentType: "image/webp" };
    } catch { return null; }
    finally { queued--; }
  });
  tail = task.then(() => {}, () => {});
  return task;
}
