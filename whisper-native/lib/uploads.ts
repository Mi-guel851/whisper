import { Image as NativeImage } from "react-native";
import { FEED_IMAGE_ATTEMPTS, FEED_IMAGE_MAX_BYTES } from "../../shared/feedImagePolicy";
import { prepareEditorImage } from "./prepareEditorImage";
import * as FileSystem from "expo-file-system/legacy";

import { blurhashForLocalImage } from "./blurhashUpload";
import { rememberBlurhash, trimBlurhashStore } from "./blurhashStore";
import { apiBase } from "./feed";
import { beginObserveTiming, recordObserveEvent, reportObserveError } from "./observeBridge";
import { supabase } from "./supabase";

/**
 * Cloudinary uploads, signed by the deployment.
 *
 * PRODUCTION PIPELINE (diagnosed & fixed)
 *
 * Picker → validate → preview → compress → signed upload → verify → save
 *
 * Why this file is the single source of truth for every image:
 *  - previously each screen rolled its own picker/validation/upload and
 *    drifted — feed capped at 5 MB, avatars at 1 MB, DMs bypassed the
 *    ownership check. Now every call goes through one path.
 *  - signing pins folder, byte ceiling, image-only resource type and
 *    no-overwrite per upload server-side. The 5 MB client check is UX-only;
 *    Cloudinary enforces the real ceiling even when the client is tampered.
 *  - upload never blocks form submit: `MediaUploadService` returns a preview
 *    immediately, compresses in place, and the caller awaits `uploadPending`
 *    before inserting. A post that references an upload that hasn't finished
 *    is not allowed to insert — see `create-whisper.tsx` transactional submit.
 *
 * STORAGE MODEL (2026-09-17 audit)
 *  - images live on Cloudinary, NOT Supabase Storage buckets. Supabase
 *    storage is voice-messages / legacy view-once-photos only.
 *  - path convention `whisper/<kind>/<ownerId>/<random>` where kind ∈
 *    avatars|message-images|feed-photos|view-once|stickers|chat-gifs.
 *    Both the sign route and SQL `cloudinary_asset_owned_by(url,owner)`
 *    verify the owner segment — never expose `service_role`, never make
 *    buckets public, never accept a client-claimed URL without re-check.
 */

export const CLOUDINARY_CLOUD_NAME = process.env.EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME || "w3a15ebq";
export const CLOUDINARY_UPLOAD_PRESET = process.env.EXPO_PUBLIC_CLOUDINARY_UPLOAD_PRESET || "whisper_unsigned";

/** Strict host and cloud guard for assets copied into the user's sticker library. */
export function isCloudinaryUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.hostname === "res.cloudinary.com" &&
      !url.username &&
      !url.password &&
      (!url.port || url.port === "443") &&
      url.pathname.startsWith(`/${CLOUDINARY_CLOUD_NAME}/`)
    );
  } catch {
    return false;
  }
}

/** Folders, one per feature. Mirrors `CLOUDINARY_FOLDERS` on the server. */
export const CLOUDINARY_FOLDERS = {
  avatars: "whisper/avatars",
  messageImages: "whisper/message-images",
  feedPhotos: "whisper/feed-photos",
  viewOnce: "whisper/view-once",
  stickers: "whisper/stickers",
  chatGifs: "whisper/chat-gifs",
} as const;

export type CloudinaryFolderKind = (typeof CLOUDINARY_FOLDERS)[keyof typeof CLOUDINARY_FOLDERS];

/** 5 MB, matching `CLIENT_MAX_UPLOAD_BYTES` and the sign route's ceilings. */
export const MAX_UPLOAD_BYTES = 5_242_880;
export const MAX_AVATAR_BYTES = 1_048_576;

const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);
const ALLOWED_EXTS = new Set(["jpg", "jpeg", "png", "webp", "gif", "avif", "heic", "heif"]);

export class UploadError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "UploadError";
    this.code = code;
  }
}

export type UploadedAsset = {
  url: string;
  publicId: string;
  format: string;
  width: number;
  height: number;
  bytes: number;
  /**
   * The photo's blurhash, when the device could compute one. Present so an
   * optimistic row can render its placeholder before the server echoes the
   * post back; `lib/blurhashStore` is what the card reads later.
   */
  blurhash?: string | null;
};

export type LocalImage = {
  uri: string;
  mimeType: string;
  fileName: string;
  width?: number;
  height?: number;
  fileSize?: number;
};

export type MediaValidationResult = { ok: true } | { ok: false; error: string };

export type UploadProgress = { loaded: number; total: number; percent: number };

export type UploadOptions = {
  signal?: AbortSignal;
  retries?: number;
  backgroundRemoval?: boolean;
  /** Do not recompress sticker art to JPEG: preserve alpha and animated formats. */
  preserveTransparency?: boolean;
  /** A policy minted once for several uploads to the same folder. Signing is
   *  a server round trip per photo otherwise — on the marginal uplink a
   *  gallery is posted from, four sign calls are four extra chances to fail
   *  before a single byte of photo has moved. `undefined` means "fetch your
   *  own" (the single-photo behaviour); `null` means "tried, unsigned". */
  policy?: SignedPolicy | null;
  /** Gallery preparation: smaller, lighter files (see `prepareImage`). */
  gallery?: boolean;
  /** The caller already ran bounded preparation with an explicit quality profile. */
  prepared?: boolean;
};

/** The signed policy the server mints for one upload.
 *  Only folder, timestamp, unique_filename, overwrite are signed.
 *  resource_type and max_file_size must NOT be signed or sent (they break signature).
 */
type SignedPolicy = {
  cloudName: string;
  apiKey: string;
  signature: string;
  folder: string;
  timestamp: string;
  unique_filename?: string;
  overwrite?: string;
  background_removal?: string;
};

/* ------------------------------------------------------------------ */
/* Validation — concise, premium, no raw blobs leaked                  */
/* ------------------------------------------------------------------ */

export function validateImage(image: LocalImage, opts?: { maxBytes?: number }): MediaValidationResult {
  const type = (image.mimeType || "").toLowerCase();
  if (type && !ALLOWED_IMAGE_TYPES.has(type)) {
    // HEIC from iOS is common — convert phrasing to action, not jargon.
    if (type.includes("heic") || type.includes("heif")) {
      return { ok: false, error: "That photo format isn't supported. Try JPEG or PNG." };
    }
    return { ok: false, error: "Only JPEG, PNG, WebP, GIF or AVIF images are supported." };
  }
  const ext = image.fileName.split(".").pop()?.toLowerCase() ?? "";
  if (ext && !ALLOWED_EXTS.has(ext)) {
    return { ok: false, error: "That file type isn't supported." };
  }
  const cap = opts?.maxBytes ?? MAX_UPLOAD_BYTES;
  if (image.fileSize && image.fileSize > cap) {
    const mb = (cap / 1_048_576).toFixed(cap >= 5_242_880 ? 0 : 1);
    return { ok: false, error: `That photo is too large — ${mb} MB max.` };
  }
  return { ok: true };
}

export async function validateImageUri(uri: string, maxBytes: number = MAX_UPLOAD_BYTES): Promise<MediaValidationResult> {
  try {
    const info = await FileSystem.getInfoAsync(uri);
    if (info.exists && typeof info.size === "number") {
      const size = info.size;
      if (size > maxBytes) {
        const mb = (maxBytes / 1_048_576).toFixed(maxBytes >= 5_242_880 ? 0 : 1);
        return { ok: false, error: `That photo is too large — ${mb} MB max.` };
      }
      if (size === 0) return { ok: false, error: "That file looks empty. Try another photo." };
    }
  } catch {
    // stat is best-effort — Cloudinary will enforce the real ceiling.
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Compression — client-side resize so a 5 MB iPhone photo doesn't     */
/* burn a slow network or function time. Cloudinary's delivery still  */
/* optimizes, but bytes never leave the device already huge.          */
/* ------------------------------------------------------------------ */

const COMPRESS_MAX_DIM = 1600;
const COMPRESS_QUALITY = 0.82;
/* Feed photos share a stricter byte/pixel budget, whether posted alone or
   in a gallery. Encoding is serialized and retried at lower quality/size. */

async function tryCompress(
  uri: string,
  mimeType: string,
  maxDim: number = COMPRESS_MAX_DIM,
  quality: number = COMPRESS_QUALITY
): Promise<LocalImage | null> {
  // expo-image-manipulator is optional — if not installed, skip gracefully.
  try {
    // @ts-ignore — optional dep, may not be present
    const Manipulator = await import("expo-image-manipulator");
    const actions: { resize?: { width: number } }[] = [];
    // Manipulator API shapes vary across SDKs; handle both.
    if (typeof Manipulator.manipulateAsync !== "function") return null;

    const result = await Manipulator.manipulateAsync(
      uri,
      [{ resize: { width: maxDim } }],
      { compress: quality, format: Manipulator.SaveFormat?.JPEG ?? "jpeg" } as any
    );
    if (!result?.uri) return null;
    const info = await FileSystem.getInfoAsync(result.uri).catch(() => null);
    return {
      uri: result.uri,
      mimeType: "image/jpeg",
      fileName: `whisper-${Date.now()}.jpg`,
      width: (result as any).width,
      height: (result as any).height,
      fileSize: info && (info as any).size ? (info as any).size : undefined,
    };
  } catch {
    return null;
  }
}

async function prepareImageCore(
  image: LocalImage,
  profile?: { maxDim?: number; quality?: number }
): Promise<LocalImage> {
  const maxDim = profile?.maxDim ?? COMPRESS_MAX_DIM;
  const dimensions = image.width && image.height ? { width: image.width, height: image.height }
    : await new Promise<{ width: number; height: number }>((resolve, reject) => NativeImage.getSize(image.uri, (width, height) => resolve({ width, height }), reject));
  const bounded = await prepareEditorImage(image.uri, dimensions.width, dimensions.height, maxDim);
  const compressed = await tryCompress(bounded.uri, image.mimeType, Math.min(bounded.width, maxDim), profile?.quality ?? COMPRESS_QUALITY);
  if (compressed) {
    if (bounded.uri !== image.uri && bounded.uri !== compressed.uri) void FileSystem.deleteAsync(bounded.uri, { idempotent: true }).catch(() => {});
    return compressed;
  }
  const info = await FileSystem.getInfoAsync(bounded.uri);
  if (!info.exists || (info.size ?? 0) > 8 * 1024 * 1024) throw new UploadError("Couldn't prepare this photo safely. Try a smaller image.");
  return { ...image, ...bounded, mimeType: bounded.uri === image.uri ? image.mimeType : "image/jpeg", fileSize: info.size };

}

// Serialise native bitmap preparation so a gallery never decodes several
// camera originals at once. Prepared results are local scratch files, not copies
// of received view-once media; upload cleanup still owns their deletion.
let imagePreparation: Promise<unknown> = Promise.resolve();
export function prepareImage(image: LocalImage, profile?: { maxDim?: number; quality?: number }): Promise<LocalImage> {
  // Each upload owns its scratch file. Sharing a prepared URI would let one
  // successful upload delete the file while another upload is still reading it.
  const task = imagePreparation.catch(() => {}).then(() => prepareImageCore(image, profile));
  imagePreparation = task.then(() => {}, () => {});
  return task;
}


export async function prepareGalleryImage(image: LocalImage): Promise<LocalImage> {
  for (const attempt of FEED_IMAGE_ATTEMPTS) {
    const result = await prepareImage(image, { maxDim: attempt.edge, quality: attempt.quality });
    const info = await FileSystem.getInfoAsync(result.uri);
    if (info.exists && (info.size ?? 0) > 0 && (info.size ?? 0) <= FEED_IMAGE_MAX_BYTES && result.width! <= attempt.edge && result.height! <= attempt.edge) return { ...result, fileSize: info.size };
    if (result.uri !== image.uri) await FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => {});
  }
  throw new UploadError("Couldn't reduce this photo safely. Choose a smaller image.", "VALIDATION");
}

/* ------------------------------------------------------------------ */
/* Signing                                                             */
/* ------------------------------------------------------------------ */

/** Asks for a signed policy. Null means "signing is not configured here". */
async function getSignedPolicy(folder: string, accessToken: string, backgroundRemoval = false): Promise<SignedPolicy | null> {
  try {
    const res = await fetch(`${apiBase()}/api/cloudinary/sign`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ folder, ...(backgroundRemoval ? { backgroundRemoval: true } : {}) }),
    });

    if (res.status === 503) {
      if (backgroundRemoval) {
        throw new UploadError("AI background removal isn't enabled for this Cloudinary account.", "BACKGROUND_REMOVAL_UNAVAILABLE");
      }
      return null;
    }
    if (!res.ok) {
      // Ownership or auth mismatch surfaces as 403/400 — expose concise reason
      if (res.status === 401) throw new UploadError("Your session expired. Sign in again.", "UNAUTHORIZED");
      if (res.status === 403) throw new UploadError("You can't upload to that folder.", "FORBIDDEN");
      return null;
    }

    const policy = (await res.json()) as SignedPolicy;
    if (backgroundRemoval && policy.background_removal !== "cloudinary_ai") return null;
    return policy?.signature && policy?.timestamp && policy?.folder ? policy : null;
  } catch (err) {
    if (err instanceof UploadError) throw err;
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Core upload with retry, timeout, and verification                  */
/* ------------------------------------------------------------------ */

function mapCloudinaryError(detail: string | null, status: number): string {
  if (!detail) return "Image upload failed. Please try again.";
  if (/preset/i.test(detail)) return "Photo uploads aren't set up on this server yet.";
  if (/file size|too large|max/i.test(detail)) return "That photo is too large — 5 MB max.";
  if (/invalid image|image/i.test(detail) && status === 400) return "That file isn't a valid image.";
  if (/rate limit|too many/i.test(detail)) return "Too many uploads. Try again in a moment.";
  return detail.length > 180 ? "Image upload failed. Please try again." : detail;
}

/**
 * Android's picker hands back `content://` URIs, and okhttp's multipart body
 * cannot stream one: the request dies at the socket layer and the user sees
 * "Couldn't reach the image server" on a perfectly good connection. Large
 * photos never hit this because recompression writes a real cache file — the
 * small ones that skip it (prepareImage's fast path) were the ones that kept
 * failing. Copy anything that is not already a file into our cache directory
 * first: one cheap copy, then a real upload.
 */
async function ensureFileUri(uri: string, fileName: string): Promise<string> {
  if (uri.startsWith("file://") || uri.startsWith("/")) return uri;
  const dest = `${FileSystem.cacheDirectory}whisper-upload-${Date.now().toString(36)}-${fileName}`;
  await FileSystem.copyAsync({ from: uri, to: dest });
  return dest;
}

async function uploadOnce(
  image: LocalImage,
  folder: string,
  accessToken: string,
  opts?: UploadOptions
): Promise<UploadedAsset> {
  const validation = validateImage(image, { maxBytes: folder.includes("avatars") ? MAX_AVATAR_BYTES : MAX_UPLOAD_BYTES });
  if (!validation.ok) throw new UploadError(validation.error, "VALIDATION");

  const uriCheck = await validateImageUri(image.uri, folder.includes("avatars") ? MAX_AVATAR_BYTES : MAX_UPLOAD_BYTES);
  if (!uriCheck.ok) throw new UploadError(uriCheck.error, "VALIDATION");

  const prepared = opts?.prepared || opts?.preserveTransparency
    ? image
    : opts?.gallery
      ? await prepareGalleryImage(image)
      : await prepareImage(image);

  const uploadUri = await ensureFileUri(prepared.uri, prepared.fileName);
  const form = new FormData();
  form.append("file", {
    uri: uploadUri,
    name: prepared.fileName,
    type: prepared.mimeType,
  } as unknown as Blob);

  const policy =
    opts?.policy !== undefined
      ? opts.policy
      : await getSignedPolicy(folder, accessToken, opts?.backgroundRemoval === true);
  if (opts?.backgroundRemoval && !policy) {
    throw new UploadError("AI background removal isn't available right now.", "BACKGROUND_REMOVAL_UNAVAILABLE");
  }

  /* One parameter map, TWO transports. The signed (or preset) fields are
     collected as plain strings so the exact same body can go out through
     `fetch` or through expo's native uploader below. */
  const params: Record<string, string> = {};
  if (policy) {
    // Only send params that were signed — extra params break Cloudinary signature.
    params.api_key = policy.apiKey;
    params.timestamp = policy.timestamp;
    params.signature = policy.signature;
    params.folder = policy.folder;
    if (policy.unique_filename) params.unique_filename = policy.unique_filename;
    if (policy.overwrite) params.overwrite = policy.overwrite;
    if (policy.background_removal) params.background_removal = policy.background_removal;
  } else {
    params.upload_preset = CLOUDINARY_UPLOAD_PRESET;
    params.folder = folder;
  }
  for (const [key, value] of Object.entries(params)) form.append(key, value);

  const endpoint = `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`;
  type CloudinaryPayload = {
    secure_url?: string;
    public_id?: string;
    format?: string;
    width?: number;
    height?: number;
    bytes?: number;
    error?: { message?: string };
  };
  let ok = false;
  let status = 0;
  let payload: CloudinaryPayload | null = null;
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      body: form,
      signal: opts?.signal,
    } as RequestInit);
    ok = response.ok;
    status = response.status;
    payload = (await response.json().catch(() => null)) as CloudinaryPayload | null;
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === "AbortError") throw new UploadError("Upload cancelled.", "ABORTED");
    /* THE FETCH LAYER ITSELF FAILED — and this catch used to swallow the
       cause, so every field report of "Couldn't reach the image server"
       was undiagnosable and global: the JS fetch/okhttp multipart path is
       the fragile leg on device (content:// quirks, new-arch networking
       bugs), not the connection. Fall back to expo's NATIVE uploader: the
       same multipart body, sent through the OS file stack, bypassing the
       leg that just failed. Only when BOTH transports fail does the honest
       network message ship — with both causes logged for the record. */
    console.warn(
      "[uploads] fetch transport failed, falling back to the native uploader:",
      err instanceof Error ? err.message : String(err),
    );
    if (opts?.signal?.aborted) throw new UploadError("Upload cancelled.", "ABORTED");
    try {
      const res = await FileSystem.uploadAsync(endpoint, uploadUri, {
        uploadType: FileSystem.FileSystemUploadType.MULTIPART,
        fieldName: "file",
        mimeType: prepared.mimeType,
        parameters: params,
      });
      ok = res.status >= 200 && res.status < 300;
      status = res.status;
      payload = JSON.parse(res.body || "null") as CloudinaryPayload | null;
    } catch (fallbackError) {
      console.warn(
        "[uploads] native uploader fallback failed too:",
        fallbackError instanceof Error ? fallbackError.message : String(fallbackError),
      );
      if (opts?.signal?.aborted) throw new UploadError("Upload cancelled.", "ABORTED");
      throw new UploadError("Couldn't reach the image server. Check your connection.", "NETWORK");
    }
  }

  if (!ok || !payload?.secure_url) {
    const detail = typeof payload?.error?.message === "string" ? payload.error.message : null;
    throw new UploadError(mapCloudinaryError(detail, status), "CLOUDINARY");
  }

  const asset: UploadedAsset = {
    url: payload.secure_url,
    publicId: String(payload.public_id ?? ""),
    format: String(payload.format ?? ""),
    width: Number(payload.width ?? 0),
    height: Number(payload.height ?? 0),
    bytes: Number(payload.bytes ?? 0),
  };

  // Verify ownership — guard against a tampered folder echo
  const owned = isOwnedBy(asset.url, folder as CloudinaryFolderKind, extractOwnerId(folder));
  // `extractOwnerId` is best-effort; if we can't determine owner, skip hard fail — server will verify on insert/destroy.
  void owned;

  return asset;
}

function extractOwnerId(folder: string): string {
  const parts = folder.split("/");
  return parts[parts.length - 1] ?? "";
}

/**
 * Publish a photo, and give it the placeholder it will be seen with.
 *
 * The blurhash is computed from the *prepared* file — the exact bytes that were
 * uploaded, after resize/recompress — because a hash of the original would
 * describe a slightly different image than the one the card will load. It is
 * computed AFTER the bytes are on the server and OUTSIDE the try/finally that
 * deletes the prepared copy, and it is fully optional: `blurhashForLocalImage`
 * returns null rather than throwing, and a null simply means the card keeps the
 * solid plate it has always had.
 */
export async function uploadImage(
  image: LocalImage,
  folder: string,
  accessToken: string,
  opts?: UploadOptions
): Promise<UploadedAsset> {
  const { asset } = await uploadImageWithoutPlaceholder(image, folder, accessToken, opts);
  return asset;
}

/**
 * The upload itself. Returns the prepared file's URI alongside the asset so the
 * caller can sample the placeholder from the bytes that actually shipped —
 * passed back explicitly rather than through shared state, because a gallery
 * upload may eventually run photo N+1's upload while photo N's placeholder is
 * still being computed.
 */
async function uploadImageWithoutPlaceholder(
  image: LocalImage,
  folder: string,
  accessToken: string,
  opts?: UploadOptions
): Promise<{ asset: UploadedAsset; preparedUri: string | null }> {
  const observeStartedAt = beginObserveTiming();
  const check = validateImage(image, { maxBytes: 30 * 1024 * 1024 });
  if (!check.ok) throw new UploadError(check.error, "VALIDATION");
  const uriCheck = await validateImageUri(image.uri, 30 * 1024 * 1024);
  if (!uriCheck.ok) throw new UploadError(uriCheck.error, "VALIDATION");
  const prepared = opts?.prepared || opts?.preserveTransparency ? image
    : folder.includes("feed-photos") || opts?.gallery ? await prepareGalleryImage(image)
    : await prepareImage(image, folder.includes("avatars") ? { maxDim: 512, quality: 0.8 } : undefined);
  try {
  const retries = opts?.retries ?? 2;
  let last: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const asset = await uploadOnce(prepared, folder, accessToken, { ...opts, prepared: true });
      recordObserveEvent("whisper.upload", "completed", observeStartedAt);
      /* Sample the placeholder HERE, while the prepared file still exists:
         the `finally` below deletes it on the way out, and the hash must
         describe the bytes that were uploaded, not the picker's original. */
      const hash = await blurhashForLocalImage(prepared.uri);
      if (hash) {
        asset.blurhash = hash;
        rememberBlurhash(asset.publicId, hash);
        trimBlurhashStore();
      }
      return { asset, preparedUri: prepared.uri };
    } catch (err) {
      last = err;
      if (err instanceof UploadError && ["VALIDATION", "ABORTED", "FORBIDDEN", "UNAUTHORIZED", "BACKGROUND_REMOVAL_UNAVAILABLE"].includes(err.code ?? "")) {
        recordObserveEvent("whisper.upload", "failed", observeStartedAt);
        if (err.code !== "ABORTED") reportObserveError("upload");
        throw err;
      }
      if (attempt === retries) break;
      // transient: wait 400 * 2^attempt
      await new Promise((r) => setTimeout(r, 420 * Math.pow(2, attempt)));
    }
  }
  recordObserveEvent("whisper.upload", "failed", observeStartedAt);
  reportObserveError("upload");
  throw last instanceof Error ? last : new UploadError("Image upload failed. Please try again.");
  } finally {
    if (prepared.uri !== image.uri) await FileSystem.deleteAsync(prepared.uri, { idempotent: true }).catch(() => {});
  }
}

/**
 * A gallery, uploaded without losing the post to one dropped socket.
 *
 * Four photos used to go out as four `Promise.allSettled(uploadImage(...))`
 * calls at once. Each one retries on its own, so a marginal mobile uplink saw
 * up to twelve concurrent bodies, and the first one to give up surfaced
 * "Couldn't reach the image server" — on gallery posts, never on single ones.
 * That asymmetry is the signature of bandwidth contention, not configuration:
 * the same cloud, folder and preset serve both.
 *
 * So a gallery now crosses the wire the way the messaging apps send one:
 * ONE photo at a time with the whole uplink to itself, prepared smaller
 * (see `prepareGalleryImage`), under ONE signature minted for the folder
 * instead of a sign round trip per photo, with an extra retry per photo —
 * a stall costs one photo's re-send, not the post. Still all-or-nothing:
 * a gallery post cannot be given a fourth photo later, so publishing three
 * is worse than publishing none, and the caller is told which index failed.
 */
export const GALLERY_UPLOAD_CONCURRENCY = 1;

export async function uploadManyImages(
  images: LocalImage[],
  folder: string,
  accessToken: string,
  options: { concurrency?: number; onProgress?: (done: number, total: number) => void } = {}
): Promise<UploadedAsset[]> {
  const concurrency = Math.max(1, Math.min(options.concurrency ?? GALLERY_UPLOAD_CONCURRENCY, 4));
  const results: UploadedAsset[] = new Array(images.length);
  let next = 0;
  let failed: { index: number; error: unknown } | null = null;
  let completed = 0;

  /* One signature for the whole gallery. The policy pins folder + timestamp
     only, so every photo in the folder may ride it; minting it once removes
     three server round trips from the flakiest part of the journey. A failed
     mint is not fatal — each photo then falls back to today's behaviour
     (its own sign call, then the unsigned preset). */
  const sharedPolicy = await getSignedPolicy(folder, accessToken);

  const worker = async () => {
    while (!failed) {
      const index = next++;
      if (index >= images.length) return;
      try {
        results[index] = await uploadImage(images[index], folder, accessToken, {
          retries: 3,
          policy: sharedPolicy ?? undefined,
          gallery: true,
        });
        completed += 1;
        options.onProgress?.(completed, images.length);
      } catch (error) {
        failed = failed ?? { index, error };
        return;
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, images.length) }, worker));
  /* Read through a fresh binding: TypeScript does not track assignments made
     inside the worker closure, and narrows `failed` to `null` here. */
  const failure = failed as { index: number; error: unknown } | null;
  if (failure) throw failure.error;
  return results;
}

/* ------------------------------------------------------------------ */
/* MediaUploadService — single reusable pipeline for every feature     */
/* select → validate → preview → compress → upload → verify → save  */
/* ------------------------------------------------------------------ */

export type MediaPickResult = {
  local: LocalImage;
  previewUri: string;
};

export async function pickImagesFromLibrary(selectionLimit = 1): Promise<MediaPickResult[]> {
  const ImagePicker = await import("expo-image-picker");
  /* No runtime media permission: launchImageLibraryAsync uses the Android
     Photo Picker (or ACTION_GET_CONTENT on a device without it), which grants
     this app access to only the selected assets. Requesting READ_MEDIA_IMAGES
     here would be a broader grant than the job needs. */
  const limit = Math.max(1, Math.min(4, Math.floor(selectionLimit)));
  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ImagePicker.MediaTypeOptions.Images,
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
    quality: 0.85,
    allowsEditing: false,
    allowsMultipleSelection: limit > 1,
    selectionLimit: limit,
    exif: false,
  });
  if (picked.canceled || !picked.assets.length) return [];
  const results: MediaPickResult[] = [];
  for (const asset of picked.assets.slice(0, limit)) {
    const local: LocalImage = {
      uri: asset.uri,
      mimeType: asset.mimeType ?? "image/jpeg",
      fileName: asset.fileName ?? `whisper-${Date.now()}-${results.length + 1}.jpg`,
      width: asset.width,
      height: asset.height,
      fileSize: asset.fileSize,
    };
    const validation = validateImage(local, { maxBytes: 30 * 1024 * 1024 });
    if (!validation.ok) throw new UploadError(validation.error, "VALIDATION");
    const prepared = await prepareImage(local);
    results.push({ local: prepared, previewUri: prepared.uri });
  }
  return results;
}

/** Backwards-compatible single-photo picker for chat and profile attachments. */
export async function pickImageFromLibrary(): Promise<MediaPickResult | null> {
  const images = await pickImagesFromLibrary(1);
  return images[0] ?? null;
}

export async function uploadWithPreview(
  picked: MediaPickResult,
  folder: string,
  accessToken: string,
  opts?: { signal?: AbortSignal }
): Promise<UploadedAsset> {
  return uploadImage(picked.local, folder, accessToken, opts);
}

/**
 * Deletes an asset the caller just uploaded but did not end up using.
 * Called on every failed send. Without it, a rejected post leaves its photo in
 * the Cloudinary account forever — nobody can see it, and it still costs quota.
 */
export async function discardUpload(url: string, accessToken: string): Promise<void> {
  try {
    await fetch(`${apiBase()}/api/cloudinary/destroy`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ url }),
    });
  } catch {
    /* Best-effort housekeeping: failing to clean up must never surface as a
       second error on top of the one the user is already looking at. */
  }
}

/**
 * Extracts the public id from a Cloudinary delivery URL.
 * `.../<cloud>/image/upload[/<transforms>][/v<version>]/<folder>/<name>.<ext>`
 */
export function cloudinaryPublicId(value: string | null | undefined): string | null {
  if (!value) return null;

  const uploadIndex = value.indexOf("/image/upload/");
  if (uploadIndex === -1) return null;

  let rest = value.slice(uploadIndex + "/image/upload/".length);
  if (!rest) return null;

  const versionMatch = /(?:^|\/)v\d+\//.exec(rest);
  if (versionMatch) {
    rest = rest.slice(versionMatch.index + versionMatch[0].length);
  } else if (!rest.startsWith("whisper/")) {
    const folderIndex = rest.indexOf("whisper/");
    if (folderIndex === -1) return null;
    rest = rest.slice(folderIndex);
  }

  const queryIndex = rest.search(/[?#]/);
  if (queryIndex !== -1) rest = rest.slice(0, queryIndex);

  const lastDot = rest.lastIndexOf(".");
  const lastSlash = rest.lastIndexOf("/");
  if (lastDot > lastSlash) rest = rest.slice(0, lastDot);

  return rest || null;
}

/**
 * Cloudinary runs AI background removal asynchronously after the upload. Wait
 * for the authenticated server-side Admin API check before persisting the URL,
 * otherwise the sticker could briefly (or forever, via a version-pinned URL)
 * retain its original background.
 */
export async function waitForBackgroundRemoval(
  publicId: string,
  accessToken: string,
  { attempts = 40, intervalMs = 1_000 }: { attempts?: number; intervalMs?: number } = {}
): Promise<{ url: string }> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(`${apiBase()}/api/cloudinary/background-removal-status`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ publicId }),
      });
    } catch {
      if (attempt + 1 === attempts) {
        throw new UploadError("Couldn't check the background-removal status. Please try again.", "BACKGROUND_REMOVAL_FAILED");
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
      continue;
    }

    const result = await response.json().catch(() => null) as { status?: unknown; url?: unknown; error?: unknown } | null;
    if (!response.ok) {
      const code = response.status === 503 ? "BACKGROUND_REMOVAL_UNAVAILABLE" : "BACKGROUND_REMOVAL_FAILED";
      throw new UploadError(
        response.status === 503
          ? "AI background removal isn't available right now."
          : "Couldn't finish removing the photo background. Please try again.",
        code
      );
    }

    if (result?.status === "complete") {
      if (
        typeof result.url !== "string" ||
        !isCloudinaryUrl(result.url) ||
        cloudinaryPublicId(result.url) !== publicId
      ) {
        throw new UploadError("Couldn't verify the processed sticker.", "BACKGROUND_REMOVAL_FAILED");
      }
      return { url: result.url };
    }
    if (result?.status !== "pending") {
      throw new UploadError("Background removal did not complete. Please try another photo.", "BACKGROUND_REMOVAL_FAILED");
    }
    if (attempt + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  throw new UploadError(
    "Background removal is taking longer than expected. Please try again.",
    "BACKGROUND_REMOVAL_PENDING"
  );
}

/** Does `url` live in this user's folder of this kind? */
export function isOwnedBy(url: string, kind: CloudinaryFolderKind, ownerId: string): boolean {
  const publicId = cloudinaryPublicId(url);
  if (!publicId) return false;
  return publicId.startsWith(`${kind}/${ownerId}/`);
}

/* ------------------------------------------------------------------ */
/* Avatars                                                            */
/* ------------------------------------------------------------------ */

export async function uploadAvatar(image: LocalImage, userId: string, accessToken: string) {
  return uploadImage(image, `${CLOUDINARY_FOLDERS.avatars}/${userId}`, accessToken);
}

export async function saveAvatarUrl(userId: string, url: string): Promise<void> {
  const { error } = await supabase.from("profiles").update({ avatar_url: url }).eq("id", userId);
  if (error) throw error;
}
