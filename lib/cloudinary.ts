import { prepareFeedImage } from "./imagePreview";
/**
 * Cloudinary image storage.
 *
 * Every image in Whisper — avatars, anonymous whisper photos, feed photos and
 * chat view-once photos — is uploaded from the browser straight to Cloudinary
 * through this module. Voice notes are *not* here: audio stays in the Supabase
 * `voice-messages` bucket, and the routes that serve it are untouched.
 *
 * This file is client-safe by construction. It reads only `NEXT_PUBLIC_*`
 * variables and the unsigned upload preset, so importing it into a component
 * cannot leak `CLOUDINARY_API_SECRET`. Anything that needs the secret — deleting
 * an asset, in particular — lives in `lib/cloudinary.server.ts` and is only ever
 * imported by API routes.
 *
 * Folder convention: `whisper/<kind>/<owner-id>/<random>`. The owner segment is
 * load-bearing, not decoration — it is what `/api/cloudinary/destroy` checks
 * before it will delete anything, the same way the old storage policies checked
 * `split_part(name, '/', 1) = auth.uid()`. Keep it as the last folder segment.
 */

/** Hardcoded fallback so a missing env var degrades to the right cloud. */
export const CLOUDINARY_CLOUD_NAME =
  process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || "w3a15ebq";

export const CLOUDINARY_UPLOAD_PRESET =
  process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET || "whisper_unsigned";

/** Folders, one per feature. Mirrors what the Supabase buckets used to be. */
export const CLOUDINARY_FOLDERS = {
  avatars: "whisper/avatars",
  messageImages: "whisper/message-images",
  feedPhotos: "whisper/feed-photos",
  viewOnce: "whisper/view-once",
  /** User-created stickers. Owner id is the last folder segment, as always. */
  stickers: "whisper/stickers",
  /** GIFs re-hosted from the GIF provider at send time. */
  chatGifs: "whisper/chat-gifs",
} as const;

export type CloudinaryFolderKind =
  (typeof CLOUDINARY_FOLDERS)[keyof typeof CLOUDINARY_FOLDERS];

export class CloudinaryUploadError extends Error {}

export type CloudinaryUpload = {
  /** `secure_url` — the https delivery URL. This is what goes in the database. */
  url: string;
  /** Identifier the Admin API needs to delete the asset. */
  publicId: string;
  format: string;
  width: number;
  height: number;
  bytes: number;
};

/**
 * Uploads one image and returns its delivery URL.
 *
 * Unsigned, straight from the browser to Cloudinary — the bytes never transit a
 * Vercel function, which is the same shape the Supabase Storage uploads had and
 * the reason a 5MB photo on a phone doesn't burn function time.
 *
 * `Blob` is accepted alongside `File` because `prepareFeedImage` hands back a
 * canvas-encoded Blob rather than the original File. Cloudinary derives the
 * format from the bytes, so a nameless Blob uploads fine; the third argument
 * only exists to give it a nicer `original_filename`.
 */
/** The two ceilings the browser can enforce as UX before bytes leave the
 *  device. They are NOT the security boundary — Cloudinary enforces its own
 *  plan limits provider-side regardless of what a tampered client claims.
 *  max_file_size is NOT a valid signed upload param (it's a preset concept),
 *  so we don't sign it; including it breaks the signature. These checks exist
 *  to fail fast with a readable message. */
export const CLIENT_MAX_UPLOAD_BYTES = 5_242_880;
const CLIENT_ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

export class CloudinaryValidationError extends CloudinaryUploadError {}

type SignedPolicy = {
  cloudName: string;
  apiKey: string;
  signature: string;
  folder: string;
  timestamp: string;
  unique_filename: string;
  overwrite: string;
};

/**
 * Ask the server for a signed upload policy for `folder`.
 *
 * Null means "signing is not available here" — a server that predates the
 * route, an unconfigured Cloudinary secret, or a rejected folder — and every
 * caller falls back to the unsigned preset rather than losing the feature.
 */
async function getSignedPolicy(folder: string | undefined): Promise<SignedPolicy | null> {
  if (!folder) return null;
  try {
    /* Lazy import keeps the browser session client out of this module's
       server-side graph — API routes import the folder constants from here,
       and a top-level client import would drag browser auth into them. */
    const { supabase } = await import("@/lib/supabase/client");
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    const response = await fetch("/api/cloudinary/sign", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ folder }),
    });
    if (!response.ok) return null;
    const policy = (await response.json()) as SignedPolicy;
    return policy?.signature && policy?.timestamp && policy?.folder ? policy : null;
  } catch {
    return null;
  }
}

/** Appends either the signed policy or the unsigned preset (fallback) to an upload form.
 *  IMPORTANT: Only append params that were included in the signature.
 *  Cloudinary excludes file, cloud_name, resource_type, api_key from signing.
 *  Sending extra params (like resource_type or max_file_size) that weren't signed
 *  causes "Invalid Signature".
 */
async function appendAuthFields(form: FormData, folder: string | undefined): Promise<void> {
  const policy = await getSignedPolicy(folder);
  if (policy) {
    // Sorted alphabetically for canonical string: folder, overwrite, timestamp, unique_filename
    // Only these + api_key + signature + file should be in the POST body.
    form.append("api_key", policy.apiKey);
    form.append("timestamp", policy.timestamp);
    form.append("signature", policy.signature);
    form.append("folder", policy.folder);
    form.append("unique_filename", policy.unique_filename);
    form.append("overwrite", policy.overwrite);
    return;
  }
  form.append("upload_preset", CLOUDINARY_UPLOAD_PRESET);
  if (folder) form.append("folder", folder);
}

export async function uploadToCloudinary(
  file: File | Blob,
  folder?: string,
  filename?: string
): Promise<CloudinaryUpload> {
  let name = filename || (file instanceof File ? file.name : "upload");
  const declaredType = file.type || (file instanceof File ? file.type : "");
  if (declaredType && !CLIENT_ALLOWED_IMAGE_TYPES.has(declaredType)) {
    throw new CloudinaryValidationError("Only JPEG, PNG, WebP, GIF or AVIF images can be uploaded.");
  }
  // A large camera original is reduced before enforcing the upload ceiling.
  // Preserve sticker alpha/animated artwork; flattening it would destroy it.
  if (file.size > 30 * 1024 * 1024) throw new CloudinaryValidationError("Choose a photo smaller than 30 MB.");
  if (typeof document !== "undefined" && file.type !== "image/gif" && !/\/(stickers|chat-gifs)(?:\/|$)/.test(folder ?? "")) {
    const prepared = await prepareFeedImage(file);
    file = prepared.upload;
    name = name.replace(/\.[^.]+$/, "") + "." + prepared.extension;
  }
  if (file.size > CLIENT_MAX_UPLOAD_BYTES) {
    throw new CloudinaryValidationError("That image is too large (5 MB max).");
  }

  const form = new FormData();
  form.append("file", file, name);
  await appendAuthFields(form, folder);

  let response: Response;
  try {
    response = await fetch(
      `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`,
      { method: "POST", body: form }
    );
  } catch {
    /* Offline, or the request was cut off mid-body. Worth its own message: the
       generic Cloudinary error text below would read as a rejection. */
    throw new CloudinaryUploadError("Couldn't reach the image server. Check your connection.");
  }

  const payload = await response.json().catch(() => null);

  if (!response.ok || !payload?.secure_url) {
    const detail =
      typeof payload?.error?.message === "string" ? payload.error.message : null;
    throw new CloudinaryUploadError(
      /* The one misconfiguration worth naming, because it is the only failure
         here that a user retrying cannot fix. */
      detail && /preset/i.test(detail)
        ? "Photo uploads aren't set up on this server yet."
        : detail || "Image upload failed. Please try again."
    );
  }

  return {
    url: payload.secure_url as string,
    publicId: payload.public_id as string,
    format: String(payload.format ?? ""),
    width: Number(payload.width ?? 0),
    height: Number(payload.height ?? 0),
    bytes: Number(payload.bytes ?? 0),
  };
}

/**
 * Several photos, without losing the whole post to one dropped request.
 *
 * A gallery post is up to four files, and the first version of this shipped
 * them as `Promise.allSettled(files.map(uploadToCloudinary))` — four parallel
 * multi-megabyte bodies over one mobile connection. When any one of them is cut
 * off, `fetch` rejects and the uploader reports "Couldn't reach the image
 * server"; the author sees a network error on a four-photo post and a working
 * one-photo post, which is exactly the report this exists to fix.
 *
 * Two changes, both about the shape of the traffic rather than its size:
 *
 *   1. at most two uploads in flight, so a phone's uplink is not split four
 *      ways and one stalled socket does not starve the rest;
 *   2. a single retry, 700ms apart, only for transport failures — the failure
 *      that is worth retrying. A rejected file (too large, wrong type, bad
 *      preset) is a decision and is never retried.
 *
 * Fails as a whole: a gallery post must not publish three of four photos,
 * because the missing one cannot be added afterwards. The caller is given the
 * index that failed so it can say which photo to try again.
 */
export const UPLOAD_CONCURRENCY = 2;

export async function uploadManyToCloudinary(
  files: Array<{ file: File | Blob; filename: string }>,
  folder: string,
  options: { concurrency?: number; retryDelayMs?: number } = {}
): Promise<CloudinaryUpload[]> {
  const concurrency = Math.max(1, Math.min(options.concurrency ?? UPLOAD_CONCURRENCY, 4));
  const retryDelayMs = options.retryDelayMs ?? 700;
  const results: CloudinaryUpload[] = new Array(files.length);
  let next = 0;
  let failed: { index: number; error: unknown } | null = null;

  const attempt = async (index: number, entry: { file: File | Blob; filename: string }) => {
    try {
      return await uploadToCloudinary(entry.file, folder, entry.filename);
    } catch (error) {
      /* Only a transport failure is worth a second attempt. */
      if (error instanceof CloudinaryUploadError && /reach the image server/i.test(error.message)) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        return await uploadToCloudinary(entry.file, folder, entry.filename);
      }
      throw error;
    }
  };

  const worker = async () => {
    while (!failed) {
      const index = next++;
      if (index >= files.length) return;
      try {
        results[index] = await attempt(index, files[index]);
      } catch (error) {
        failed = failed ?? { index, error };
        return;
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, worker));

  /* Fresh binding: TypeScript does not track assignments made in the worker
     closure and narrows `failed` to `null` at this point. */
  const failure = failed as { index: number; error: unknown } | null;
  if (failure) throw failure.error;
  return results;
}

/**
 * Re-hosts a remote image (in practice: a GIF picked from the GIF provider)
 * into our cloud.
 *
 * Cloudinary's upload endpoint accepts an https URL as the `file` value and
 * fetches it server-side, so the bytes go provider → Cloudinary directly; the
 * phone uploads a form field, not a file. This is what keeps chat GIFs on our
 * own storage (one host to allowlist, one place to delete from) instead of
 * hot-linking a third-party CDN forever.
 *
 * The caller passes the provider's *small* rendition (Tenor "tinygif" /
 * GIPHY "fixed_height_small"), so what lands in Cloudinary is already low-KB;
 * `chatGifDisplayUrl` below squeezes it further at delivery time.
 */
export async function uploadRemoteToCloudinary(
  remoteUrl: string,
  folder: string
): Promise<CloudinaryUpload> {
  /* Only http(s), and nothing with credentials in the URL: Cloudinary fetches
     this string, so a `file://`, a private-network host, or an attacker-typed
     `user:pass@` prefix has to fail here, not at the provider. */
  let parsed: URL;
  try {
    parsed = new URL(remoteUrl);
  } catch {
    throw new CloudinaryUploadError("Couldn't save that GIF. Please try again.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new CloudinaryUploadError("Couldn't save that GIF. Please try again.");
  }
  if (parsed.username || parsed.password) {
    throw new CloudinaryUploadError("Couldn't save that GIF. Please try again.");
  }

  const form = new FormData();
  form.append("file", parsed.toString());
  await appendAuthFields(form, folder);

  let response: Response;
  try {
    response = await fetch(
      `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`,
      { method: "POST", body: form }
    );
  } catch {
    throw new CloudinaryUploadError("Couldn't reach the image server. Check your connection.");
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.secure_url) {
    /* The provider's error text is for the console, not the toast: it is
       Cloudinary's own wording about its own internals. */
    console.error("[cloudinary] remote upload failed:", payload?.error);
    throw new CloudinaryUploadError("Couldn't save that GIF. Please try again.");
  }

  return {
    url: payload.secure_url as string,
    publicId: payload.public_id as string,
    format: String(payload.format ?? ""),
    width: Number(payload.width ?? 0),
    height: Number(payload.height ?? 0),
    bytes: Number(payload.bytes ?? 0),
  };
}

/**
 * Delivery URL for a chat GIF, with the transformations that keep it cheap:
 * `f_auto` lets Cloudinary serve animated WebP/AVIF to browsers that take it
 * (a fraction of GIF's size for the same frames), `q_auto:low` because chat
 * GIFs are reaction media viewed at bubble size, and a width cap so a large
 * original can never ship megabytes into a thread. No-op for non-Cloudinary
 * URLs, so provider-hosted fallbacks render untouched.
 */
export function chatGifDisplayUrl(value: string): string {
  if (!isCloudinaryUrl(value)) return value;
  return value.replace("/image/upload/", "/image/upload/f_auto,q_auto:low,w_480,c_limit/");
}

/**
 * True for a delivery URL from *our* cloud.
 *
 * Used everywhere a stored value has to be classified: rows written before this
 * migration hold a Supabase object key, rows written after hold a Cloudinary
 * URL, and both have to keep working. The cloud-name check is the security half
 * — a server route that fetches whatever URL a column happens to contain is an
 * SSRF, so the host and the cloud are both pinned.
 */
export function isCloudinaryUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.hostname === "res.cloudinary.com" &&
      !url.username && !url.password && (!url.port || url.port === "443") &&
      url.pathname.startsWith(`/${CLOUDINARY_CLOUD_NAME}/`)
    );
  } catch {
    return false;
  }
}

/**
 * Recovers the `public_id` from a delivery URL.
 *
 * Nothing stores the public id separately — the database columns hold the URL —
 * so deletion has to read it back out. The shape is
 * `/<cloud>/image/upload[/<transforms>][/v<version>]/<folder>/<name>.<ext>`,
 * and the public id is the folder-and-name part with the extension dropped.
 *
 * Returns null rather than a guess for anything that isn't one of our URLs;
 * every caller treats null as "don't delete".
 */
export function cloudinaryPublicId(value: string | null | undefined): string | null {
  if (!isCloudinaryUrl(value)) return null;

  const segments = new URL(value as string).pathname.split("/").filter(Boolean);
  const uploadAt = segments.indexOf("upload");
  if (uploadAt === -1) return null;

  let rest = segments.slice(uploadAt + 1);

  /* Transformation segments, if the URL was built for rendering rather than read
     straight from an upload response. They are `w_400,c_fill` style — a leading
     two-or-three letter key and an underscore. Our folder names ("whisper") do
     not match that, so this cannot eat a real path segment. */
  while (rest.length > 1 && /^[a-z]{1,3}_[^/]*$/.test(rest[0])) rest = rest.slice(1);

  // `v1712345678` — a version pin, not part of the id.
  if (rest.length > 1 && /^v\d+$/.test(rest[0])) rest = rest.slice(1);
  if (rest.length === 0) return null;

  const joined = rest.join("/");
  const dot = joined.lastIndexOf(".");
  const slash = joined.lastIndexOf("/");
  // Only strip a real extension — a dot inside a folder name is not one.
  return dot > slash ? joined.slice(0, dot) : joined;
}

/**
 * Throws away an upload the caller has just made.
 *
 * The rollback half of every "upload, then do the risky thing" flow: a photo is
 * in Cloudinary before the coins are spent or the row is inserted, so a failure
 * after that point has to take the asset with it or it becomes an orphan nobody
 * will ever collect. Deleting needs the API secret, so this goes through
 * `/api/cloudinary/destroy` rather than talking to Cloudinary directly.
 *
 * Deliberately never throws. Every caller is already on a failure path with a
 * message to show the user, and "the rollback also failed" is a log line, not a
 * second toast.
 */
export async function discardCloudinaryUpload(
  url: string | null | undefined,
  accessToken: string | null | undefined
): Promise<void> {
  if (!isCloudinaryUrl(url) || !accessToken) return;
  try {
    await fetch("/api/cloudinary/destroy", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ url }),
    });
  } catch (error) {
    console.warn("[cloudinary] could not discard an orphaned upload:", error);
  }
}
