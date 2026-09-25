import AsyncStorage from "@react-native-async-storage/async-storage";
import type { ImageSourcePropType } from "react-native";

import { CLOUDINARY_CLOUD_NAME } from "@/lib/uploads";

/**
 * Chat media — the native port of the web repo's `lib/chatMedia.ts`.
 *
 * A sticker message is an ordinary `direct_messages` row with `media_url` +
 * `media_kind = 'sticker'`. Bundled Whisper packs are stored on the row as the
 * web's same-origin path (`/stickers/<pack>/<file>.webp`) — the database CHECK
 * constraint only admits that shape or our Cloudinary cloud — so a sticker
 * sent from the app renders on the web and vice versa.
 *
 * Natively a relative path means nothing to an <Image>, so the artwork itself
 * ships inside the app bundle (assets/stickers is a copy of the web's
 * public/stickers) and `stickerSource` maps the stored path back to it. A path
 * the bundle does not know (a pack added on the web later) falls back to the
 * web origin, so it still loads.
 */

declare const require: (path: string) => number;

export type StickerDef = {
  /** Stable id, used for the recents list. */
  id: string;
  /** What goes on the message row — web-compatible. */
  url: string;
  name: string;
};

export type StickerPack = {
  id: string;
  name: string;
  icon: string;
  stickers: StickerDef[];
};

const BUNDLED: Record<string, number> = {
  "/stickers/whisp/joy.webp": require("../assets/stickers/whisp/joy.webp"),
  "/stickers/whisp/love.webp": require("../assets/stickers/whisp/love.webp"),
  "/stickers/whisp/cry.webp": require("../assets/stickers/whisp/cry.webp"),
  "/stickers/whisp/sad.webp": require("../assets/stickers/whisp/sad.webp"),
  "/stickers/whisp/thumbs.webp": require("../assets/stickers/whisp/thumbs.webp"),
  "/stickers/whisp/angry.webp": require("../assets/stickers/whisp/angry.webp"),
  "/stickers/whisp/sleep.webp": require("../assets/stickers/whisp/sleep.webp"),
  "/stickers/whisp/huh.webp": require("../assets/stickers/whisp/huh.webp"),
  "/stickers/whisp/party.webp": require("../assets/stickers/whisp/party.webp"),
  "/stickers/whisp/wow.webp": require("../assets/stickers/whisp/wow.webp"),
  "/stickers/whisp/happy.webp": require("../assets/stickers/whisp/happy.webp"),
  "/stickers/whisp/cool.webp": require("../assets/stickers/whisp/cool.webp"),
  "/stickers/vibes/heart.webp": require("../assets/stickers/vibes/heart.webp"),
  "/stickers/vibes/hello.webp": require("../assets/stickers/vibes/hello.webp"),
  "/stickers/vibes/think.webp": require("../assets/stickers/vibes/think.webp"),
  "/stickers/vibes/facepalm.webp": require("../assets/stickers/vibes/facepalm.webp"),
  "/stickers/vibes/kiss.webp": require("../assets/stickers/vibes/kiss.webp"),
  "/stickers/vibes/trophy.webp": require("../assets/stickers/vibes/trophy.webp"),
  "/stickers/vibes/shy.webp": require("../assets/stickers/vibes/shy.webp"),
  "/stickers/vibes/fire.webp": require("../assets/stickers/vibes/fire.webp"),
  "/stickers/vibes/letter.webp": require("../assets/stickers/vibes/letter.webp"),
  "/stickers/moods2/cheer.webp": require("../assets/stickers/moods2/cheer.webp"),
  "/stickers/moods2/laugh.webp": require("../assets/stickers/moods2/laugh.webp"),
  "/stickers/moods2/wink.webp": require("../assets/stickers/moods2/wink.webp"),
  "/stickers/moods2/loveyou.webp": require("../assets/stickers/moods2/loveyou.webp"),
  "/stickers/moods2/embarrassed.webp": require("../assets/stickers/moods2/embarrassed.webp"),
  "/stickers/moods2/shocked.webp": require("../assets/stickers/moods2/shocked.webp"),
  "/stickers/moods2/yay.webp": require("../assets/stickers/moods2/yay.webp"),
  "/stickers/moods2/smug.webp": require("../assets/stickers/moods2/smug.webp"),
};

function pack(id: string, name: string, names: [file: string, label: string][]): StickerPack {
  const stickers = names.map(([file, label]) => ({
    id: `${id}/${file}`,
    url: `/stickers/${id}/${file}.webp`,
    name: label,
  }));
  return { id, name, icon: stickers[0].url, stickers };
}

export const STICKER_PACKS: StickerPack[] = [
  pack("whisp", "Whisp Moods", [
    ["joy", "Crying with laughter"],
    ["love", "Heart eyes"],
    ["cry", "Crying"],
    ["sad", "Sad"],
    ["thumbs", "Thumbs up"],
    ["angry", "Fuming"],
    ["sleep", "Sleepy"],
    ["huh", "Confused"],
    ["party", "Party time"],
    ["wow", "Shocked"],
    ["happy", "Happy"],
    ["cool", "Too cool"],
  ]),
  pack("vibes", "Whisp Vibes", [
    ["heart", "Big hug heart"],
    ["hello", "Hello there"],
    ["think", "Hmm, thinking"],
    ["facepalm", "Facepalm"],
    ["kiss", "Blowing a kiss"],
    ["trophy", "Champion"],
    ["shy", "Shy"],
    ["fire", "On fire"],
    ["letter", "Love letter"],
  ]),
  pack("moods2", "Whisp Feelings", [
    ["cheer", "Cheering"],
    ["laugh", "LOL"],
    ["wink", "Wink"],
    ["loveyou", "Sending love"],
    ["embarrassed", "Embarrassed"],
    ["shocked", "Shocked"],
    ["yay", "Yay!"],
    ["smug", "Smug"],
  ]),
];

/** Bundled stickers are square 512s; senders record this on the row. */
export const BUNDLED_STICKER_SIZE = 512;

function webOrigin(): string {
  return (process.env.EXPO_PUBLIC_SITE_URL || process.env.EXPO_PUBLIC_API_BASE_URL || "https://whisper-anonymous.vercel.app").replace(/\/$/, "");
}

/** Where a rendered media URL may point. Mirrors the DB constraint. */
export function isAllowedChatMediaUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  if (/^\/stickers\/[a-zA-Z0-9/._-]+$/.test(value)) return true;
  const match = /^https:\/\/([^/]+)(\/.*)?$/.exec(value);
  if (!match) return false;
  const host = match[1];
  const path = match[2] ?? "/";
  if (host === "res.cloudinary.com") return path.startsWith(`/${CLOUDINARY_CLOUD_NAME}/`);
  if (host === "media.tenor.com") return true;
  if (/^media\d*\.giphy\.com$/.test(host)) return true;
  return false;
}

/** The image source for a stored sticker/GIF URL, or null if it isn't allowed. */
export function stickerSource(url: string | null | undefined): ImageSourcePropType | null {
  if (!url || !isAllowedChatMediaUrl(url)) return null;
  const bundled = BUNDLED[url];
  if (bundled) return bundled;
  if (url.startsWith("/")) return { uri: `${webOrigin()}${url}` };
  return { uri: url };
}

/* ── Recents ── AsyncStorage, capped, newest first — the web's localStorage keys. */

const RECENT_STICKER_KEY = "whisper.recentStickers";
const RECENT_STICKER_CAP = 24;

export async function readRecentStickers(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(RECENT_STICKER_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string").slice(0, RECENT_STICKER_CAP)
      : [];
  } catch {
    return [];
  }
}

export async function pushRecentSticker(url: string): Promise<string[]> {
  const next = [url, ...(await readRecentStickers()).filter((v) => v !== url)].slice(0, RECENT_STICKER_CAP);
  try {
    await AsyncStorage.setItem(RECENT_STICKER_KEY, JSON.stringify(next));
  } catch {
    /* Recents are a nicety, not a requirement. */
  }
  return next;
}

/** Resolve a recents URL back to a named sticker where possible. */
export function stickerDefForUrl(url: string): StickerDef {
  for (const p of STICKER_PACKS) {
    const hit = p.stickers.find((s) => s.url === url);
    if (hit) return hit;
  }
  return { id: url, url, name: "Sticker" };
}
