import { randomUUID } from "node:crypto";
import { CLOUDINARY_CLOUD_NAME, CLOUDINARY_FOLDERS, cloudinaryPublicId } from "@/lib/cloudinary";
import { signUploadParams } from "@/lib/cloudinary.server";

export const PUBLIC_WHISPER_IMAGE_BYTES = 1_048_576;

/** Recipient-id-bearing storage paths stay server-side, including upload replies. */
export async function uploadPublicWhisperImage(file: File, recipientId: string): Promise<string> {
  if (file.size > PUBLIC_WHISPER_IMAGE_BYTES || !/^image\/(jpeg|png|webp|gif|avif|heic|heif)$/.test(file.type)) {
    throw new Error("Choose a supported image under 1 MB.");
  }
  const folder = `${CLOUDINARY_FOLDERS.messageImages}/${recipientId}`;
  const params = { folder, public_id: randomUUID(), timestamp: String(Math.floor(Date.now() / 1000)), overwrite: "false" };
  const auth = signUploadParams(params);
  if (!auth) throw new Error("Image sending is unavailable. Please try later.");
  const form = new FormData();
  for (const [key, value] of Object.entries(params)) form.set(key, value);
  form.set("file", file); form.set("api_key", auth.apiKey); form.set("signature", auth.signature);
  const response = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`, {
    method: "POST", body: form, redirect: "error", signal: AbortSignal.timeout(20_000),
  });
  const payload = await response.json().catch(() => null);
  const url = payload?.secure_url;
  if (!response.ok || typeof url !== "string" || !cloudinaryPublicId(url)?.startsWith(`${folder}/`)) {
    throw new Error("Image upload failed. Please try again.");
  }
  return url;
}

/** Bound the multipart body even when Content-Length is absent or dishonest. */
export async function readPublicWhisperForm(req: Request): Promise<FormData> {
  const limit = PUBLIC_WHISPER_IMAGE_BYTES + 65_536;
  if (!req.body || !req.headers.get("content-type")?.startsWith("multipart/form-data;") || Number(req.headers.get("content-length")) > limit) {
    throw new Error("Invalid form");
  }
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) { await reader.cancel(); throw new Error("Form too large"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const body = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return new Response(body, { headers: { "content-type": req.headers.get("content-type")! } }).formData();
}
