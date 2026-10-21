import { createHash } from "node:crypto";
import { cache } from "react";
import { createClient } from "@supabase/supabase-js";
import { CLOUDINARY_CLOUD_NAME, CLOUDINARY_FOLDERS, cloudinaryPublicId, isCloudinaryUrl } from "@/lib/cloudinary";
import { captionCardUrl, publicPostPhotoUrl } from "@/lib/postUrl";

/** Only the existing public_feed_posts schema is involved. Feed posts have a
 * body and (optionally) photos; there is no video or video-poster column. */
export const POST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type PublicPost = {
  id: string;
  author_id: string;
  body: string;
  created_at: string;
  expires_at: string;
  hidden: boolean;
  image_path: string | null;
  is_view_once: boolean;
};

const READ_TIMEOUT_MS = 4_000;
const MAX_PREVIEW_BYTES = 8 * 1024 * 1024;
const PREVIEW_MIME = /^image\/(jpeg|jpg|png|webp|gif|avif)$/i;

/** Per-request no-store reads prevent edits/moderation/expiry from persisting
 * in Next's Data or Full Route caches. Anonymous queries enforce Postgres RLS;
 * the service role ONLY resolves a path after that check has succeeded. */
function dbClient(key: string | undefined) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => fetch(input, {
      ...init, cache: "no-store", signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    }) },
  });
}
const publicClient = () => dbClient(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
const privateClient = () => dbClient(process.env.SUPABASE_SERVICE_ROLE_KEY);

/** The same read is used by generateMetadata and the page. React's cache is
 * request-scoped: it deduplicates their work but never preserves a post across
 * requests, where expiry, moderation and edits could make it unsafe. */
export const getPublicPost = cache(async (id: string): Promise<PublicPost | null> => {
  if (!POST_ID.test(id)) return null;
  const db = publicClient();
  if (!db) return null;
  try {
    const { data, error } = await db.from("public_feed_posts")
      .select("id,author_id,body,created_at,expires_at,hidden,is_view_once")
      .eq("id", id).eq("hidden", false)
      .gt("expires_at", new Date().toISOString()).maybeSingle();
    if (error || !data) return null;
    const row = data as Omit<PublicPost, "image_path">;
    // Check again after the query: a post can expire during a slow response.
    if (row.hidden !== false || !POST_ID.test(row.id) || row.id.toLowerCase() !== id.toLowerCase() ||
        typeof row.body !== "string" || !Number.isFinite(Date.parse(row.expires_at)) ||
        Date.parse(row.expires_at) <= Date.now()) return null;

    // A previous guest migration granted SELECT on the *whole* table. The
    // corresponding grant repair removes image_path from all browser roles.
    // Never ask for it with anon, even on databases not yet repaired.
    const admin = privateClient();
    if (!admin) return { ...row, image_path: null };
    const { data: media, error: mediaError } = await admin.from("public_feed_posts")
      .select("image_path").eq("id", row.id).eq("hidden", false)
      .gt("expires_at", new Date().toISOString()).maybeSingle();
    if (!media && !mediaError) return null; // hidden/deleted between the reads
    if (mediaError) return { ...row, image_path: null };
    return { ...row, image_path: media?.image_path ?? null };
  } catch {
    // Unavailable DB and protected post deliberately have the same result.
    return null;
  }
});

/** Only indexes 1..3 are in the side table; index 0 is ALWAYS image_path on the
 * post. Only query the gallery for an ordinary photo being displayed on-page. */
export async function getPublicGalleryIndexes(postId: string): Promise<number[]> {
  const db = publicClient();
  if (!db) return [];
  try {
    const { data, error } = await db.from("public_feed_post_photos")
      .select("image_index").eq("post_id", postId)
      .order("image_index", { ascending: true }).limit(3);
    if (error) return []; // pre-gallery deployments still show the primary
    return (data ?? []).map((row) => Number(row.image_index))
      .filter((index) => Number.isInteger(index) && index >= 1 && index <= 3);
  } catch {
    return [];
  }
}

/** Control characters/bidi overrides don't belong in social titles. Next's
 * Metadata API and React escape the returned strings when serializing HTML;
 * never interpolate a caption into a hand-written meta tag or raw SVG. */
export function captionExcerpt(body: string, limit = 200): string {
  const text = body.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ").trim();
  const chars = Array.from(text);
  return chars.length > limit ? `${chars.slice(0, limit - 1).join("").trimEnd()}…` : text;
}

/** The provider-facing image URL changes when the primary media or caption
 * changes. The digest reveals neither the caption nor the Cloudinary folder. */
export function postPreviewVersion(post: PublicPost): string {
  return createHash("sha256")
    .update(JSON.stringify([post.id, post.body, post.image_path, post.is_view_once]))
    .digest("hex").slice(0, 16);
}

/** Do not allow an arbitrary URL from a database field to become an SSRF or an
 * og:image. Legacy keys must belong to this post's author in the private
 * feed-photos bucket; Cloudinary delivery must be from our feed-photos folder. */
export function feedPhotoSource(path: string | null, authorId: string): "cloudinary" | "storage" | null {
  if (!path || path.length > 700 || !POST_ID.test(authorId)) return null;
  if (isCloudinaryUrl(path)) {
    const url = new URL(path);
    const uploadPrefix = `/${CLOUDINARY_CLOUD_NAME}/image/upload/`;
    if (!url.pathname.startsWith(uploadPrefix) || url.search || url.hash) return null;
    const ownerFolder = `${CLOUDINARY_FOLDERS.feedPhotos}/${authorId}/`;
    // Only direct upload responses (with an optional numeric Cloudinary version),
    // not user-controlled transformation chains such as remote fetch overlays.
    const tail = url.pathname.slice(uploadPrefix.length).replace(/^v[0-9]+\//, "");
    if (!tail.startsWith(ownerFolder)) return null;
    const filename = tail.slice(ownerFolder.length);
    const directFile = /^[a-z0-9][a-z0-9_-]*(?:\.[a-z0-9_-]+)*\.(?:jpe?g|png|webp|gif|avif)$/i.test(filename);
    return directFile && cloudinaryPublicId(path)?.startsWith(ownerFolder) ? "cloudinary" : null;
  }
  // No signed URLs, data: URIs, path traversal, slashes in the filename, etc.
  return path.startsWith(`${authorId}/`) &&
    /^[0-9a-f-]{36}\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,110}\.(jpe?g|png|webp|gif|avif)$/i.test(path) &&
    !path.includes("..") ? "storage" : null;
}

/** A HEAD to the allowlisted image host, or Storage's object-info API for a
 * legacy private key. Only run after an anonymous, RLS-authorized post read.
 * On timeout, missing media, wrong MIME or oversized files use the caption
 * card; no image bytes are downloaded just to build metadata. */
export const hasUsablePhoto = cache(async (post: PublicPost): Promise<boolean> => {
  if (post.is_view_once !== false) return false;
  const source = feedPhotoSource(post.image_path, post.author_id);
  if (!source || !post.image_path) return false;

  try {
    if (source === "cloudinary") {
      const response = await fetch(post.image_path, {
        method: "HEAD", redirect: "error", cache: "no-store",
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      });
      const type = (response.headers.get("content-type") ?? "").split(";")[0].trim();
      const size = response.headers.get("content-length");
      return response.ok && PREVIEW_MIME.test(type) &&
        (size === null || (Number.isFinite(Number(size)) && Number(size) >= 0 && Number(size) <= MAX_PREVIEW_BYTES));
    }

    // The bucket is private. Never mint a public URL or a signed URL for it.
    // Service-role access is strictly for the file *after* the post passed RLS;
    // the public proxy below repeats that authorization on every byte request.
    const admin = privateClient();
    if (!admin) return false;
    const { data, error } = await admin.storage.from("feed-photos").info(post.image_path);
    if (error || !data) return false;
    const type = data.contentType ?? data.metadata?.mimetype ?? "";
    const size = data.size ?? data.metadata?.size;
    return PREVIEW_MIME.test(type) && typeof size === "number" &&
      size >= 0 && size <= MAX_PREVIEW_BYTES;
  } catch {
    return false;
  }
});

export async function postSocialImage(post: PublicPost) {
  const excerpt = captionExcerpt(post.body, 100);
  const version = postPreviewVersion(post);
  if (await hasUsablePhoto(post)) {
    // The only public URL is our re-authorizing proxy, not a Cloudinary owner
    // path or an expiring signed Storage URL. Dimensions of uploads aren't in
    // this schema; do not advertise made-up width/height for real photos.
    return { url: publicPostPhotoUrl(post.id, version), alt: excerpt ? `Photo on Whisper: ${excerpt}` : "Photo on Whisper" };
  }
  return {
    url: captionCardUrl(post.id, version),
    alt: excerpt ? `Whisper post: ${excerpt}` : "Whisper post",
    width: 1200, height: 630,
  };
}
