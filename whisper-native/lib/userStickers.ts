import * as FileSystem from "expo-file-system";

import { CLOUDINARY_FOLDERS, UploadError, discardUpload, isCloudinaryUrl, uploadImage } from "@/lib/uploads";
import { supabase } from "@/lib/supabase";

export type UserSticker = {
  id: string;
  user_id: string;
  name: string;
  media_url: string;
  mime_type: string;
  is_animated: boolean;
  is_favorite: boolean;
  source_message_id: string | null;
  width: number | null;
  height: number | null;
  created_at: string;
};

const MAX_STICKER_BYTES = 2_097_152;

function imageFormat(contentType: string | undefined, sourceUrl: string) {
  const normalized = (contentType ?? "").split(";")[0].trim().toLowerCase();
  const allowed: Record<string, { mimeType: string; extension: string }> = {
    "image/png": { mimeType: "image/png", extension: "png" },
    "image/webp": { mimeType: "image/webp", extension: "webp" },
    "image/gif": { mimeType: "image/gif", extension: "gif" },
    "image/jpeg": { mimeType: "image/jpeg", extension: "jpg" },
  };
  if (allowed[normalized]) return allowed[normalized];

  try {
    const extension = new URL(sourceUrl).pathname.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
    if (extension === "png" || extension === "webp" || extension === "gif" || extension === "jpg" || extension === "jpeg") {
      return allowed[extension === "jpg" || extension === "jpeg" ? "image/jpeg" : `image/${extension}`];
    }
  } catch {
    // `isCloudinaryUrl` is the actual URL guard; this fallback only detects a file format.
  }
  return { mimeType: "image/png", extension: "png" };
}

/**
 * Copy a received Whisper sticker into the signed-in user's own Cloudinary
 * folder before adding it to their collection. Keeping a URL to the sender's
 * asset would make a saved sticker disappear if its creator later deletes it.
 */
export async function saveReceivedSticker({
  userId,
  accessToken,
  messageId,
  mediaUrl,
  name,
}: {
  userId: string;
  accessToken: string;
  messageId: string;
  mediaUrl: string;
  name?: string | null;
}): Promise<{ sticker: UserSticker; alreadySaved: boolean }> {
  if (!userId || !accessToken) throw new UploadError("Your session expired. Sign in again.", "UNAUTHORIZED");
  if (!isCloudinaryUrl(mediaUrl)) {
    throw new UploadError("Only Whisper stickers can be saved to your collection.", "UNSUPPORTED_SOURCE");
  }

  const { data: existing, error: lookupError } = await supabase
    .from("user_stickers")
    .select("*")
    .eq("user_id", userId)
    .eq("source_message_id", messageId)
    .maybeSingle();
  if (lookupError) throw new Error("Couldn't check your sticker collection. Please try again.");
  if (existing) return { sticker: existing as UserSticker, alreadySaved: true };

  const cacheDirectory = FileSystem.cacheDirectory;
  if (!cacheDirectory) throw new Error("Device storage is unavailable. Please try again.");

  const temporaryUri = `${cacheDirectory.replace(/\/$/, "")}/whisper-sticker-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`;
  let copiedUrl: string | null = null;

  try {
    const download = await FileSystem.downloadAsync(mediaUrl, temporaryUri);
    if (download.status < 200 || download.status >= 300) {
      throw new Error("Couldn't download that sticker. Please try again.");
    }

    const fileInfo = await FileSystem.getInfoAsync(download.uri, { size: true });
    if (!fileInfo.exists) throw new Error("Couldn't download that sticker. Please try again.");
    const fileSize = typeof (fileInfo as { size?: number }).size === "number"
      ? (fileInfo as { size: number }).size
      : undefined;
    if (fileSize === 0 || (fileSize !== undefined && fileSize > MAX_STICKER_BYTES)) {
      throw new UploadError("That sticker is too large to save (2 MB max).", "VALIDATION");
    }

    const contentType = download.headers?.["Content-Type"] ?? download.headers?.["content-type"];
    const format = imageFormat(contentType, mediaUrl);
    const fileName = `saved-sticker-${Date.now()}.${format.extension}`;
    const uploaded = await uploadImage(
      { uri: download.uri, mimeType: format.mimeType, fileName, fileSize },
      `${CLOUDINARY_FOLDERS.stickers}/${userId}`,
      accessToken,
      { preserveTransparency: true }
    );
    copiedUrl = uploaded.url;

    const stickerName = (name?.trim() || "Saved sticker").slice(0, 64);
    const { data, error } = await supabase
      .from("user_stickers")
      .insert({
        user_id: userId,
        name: stickerName,
        media_url: uploaded.url,
        mime_type: format.mimeType,
        is_animated: format.mimeType === "image/gif",
        is_favorite: false,
        source_message_id: messageId,
        width: uploaded.width || null,
        height: uploaded.height || null,
      })
      .select("*")
      .single();

    if (error || !data) {
      if (error?.code === "23505") {
        const { data: raced } = await supabase
          .from("user_stickers")
          .select("*")
          .eq("user_id", userId)
          .eq("source_message_id", messageId)
          .maybeSingle();
        if (raced) {
          void discardUpload(uploaded.url, accessToken);
          copiedUrl = null;
          return { sticker: raced as UserSticker, alreadySaved: true };
        }
      }
      throw new Error("Couldn't save that sticker. Please try again.");
    }

    copiedUrl = null;
    return { sticker: data as UserSticker, alreadySaved: false };
  } catch (error) {
    if (copiedUrl) void discardUpload(copiedUrl, accessToken);
    if (error instanceof UploadError) throw error;
    throw error instanceof Error ? error : new Error("Couldn't save that sticker.");
  } finally {
    void FileSystem.deleteAsync(temporaryUri, { idempotent: true }).catch(() => {});
  }
}
