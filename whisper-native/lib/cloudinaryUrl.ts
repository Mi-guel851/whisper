/**
 * Cloudinary URL grammar, on its own.
 *
 * This used to live inside `lib/uploads.ts`, which pulls in the Supabase client,
 * expo-file-system and the whole upload pipeline. The blurhash store needs only
 * the public id of a delivery URL — and it is imported by feed components that
 * render photos — so the parser moved here to keep that import light and to
 * break the `uploads ⇄ blurhashStore` cycle.
 */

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

