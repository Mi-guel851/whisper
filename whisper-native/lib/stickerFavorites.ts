import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * STICKER FAVOURITES — the WhatsApp "star a sticker" tray, device-local.
 *
 * A favourite is the sticker's `media_url` (a bundled `/stickers/…` path or a
 * Cloudinary url — exactly what a message row carries), so favouriting costs
 * nothing server-side and the tray renders from the same sources the thread
 * already renders. Capped like recents: a favourites tray nobody scrolls is
 * the point of it.
 */

const KEY = "whisper:stickerFavorites";
export const STICKER_FAVORITES_CAP = 60;

export async function readStickerFavorites(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string").slice(0, STICKER_FAVORITES_CAP)
      : [];
  } catch {
    return [];
  }
}

export async function addStickerFavorite(url: string): Promise<string[]> {
  const next = [url, ...(await readStickerFavorites()).filter((value) => value !== url)].slice(
    0,
    STICKER_FAVORITES_CAP
  );
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* A storage hiccup costs a favourite, not a message. */
  }
  return next;
}

export async function removeStickerFavorite(url: string): Promise<string[]> {
  const next = (await readStickerFavorites()).filter((value) => value !== url);
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* see above */
  }
  return next;
}

export async function isStickerFavorite(url: string): Promise<boolean> {
  return (await readStickerFavorites()).includes(url);
}
