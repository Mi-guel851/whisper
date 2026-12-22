import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * The full Unicode emoji set, organised the way the web chat organises it.
 *
 * `data.json` is a verbatim copy of the web repo's `lib/emoji/data.json`
 * (unicode-emoji-json / Unicode CLDR, Emoji 15.1): every emoji grouped in
 * CLDR order with its English name kept for search. The glyphs render from
 * the device's own emoji font — exactly what web does in the browser, and
 * what WhatsApp does on the same platforms.
 *
 * The JSON is ~50KB, so it is parsed lazily the first time the picker opens
 * rather than at module load.
 */

export type EmojiEntry = [emoji: string, name: string];

export type EmojiGroup = {
  name: string;
  emojis: EmojiEntry[];
};

export type EmojiCategory = {
  id: string;
  /** Short label for the category strip. */
  label: string;
  /** The glyph that fronts the category tab. */
  icon: string;
  emojis: EmojiEntry[];
};

/** Display metadata per CLDR group, in the order the strip shows them — the
    web repo's CATEGORY_META, one for one. */
const CATEGORY_META: Record<string, { id: string; label: string; icon: string }> = {
  "Smileys & Emotion": { id: "smileys", label: "Smileys & Emotion", icon: "😀" },
  "People & Body": { id: "people", label: "People", icon: "👋" },
  "Animals & Nature": { id: "nature", label: "Animals & Nature", icon: "🐻" },
  "Food & Drink": { id: "food", label: "Food & Drink", icon: "🍔" },
  "Travel & Places": { id: "travel", label: "Travel & Places", icon: "✈️" },
  Activities: { id: "activities", label: "Activities", icon: "⚽" },
  Objects: { id: "objects", label: "Objects", icon: "💡" },
  Symbols: { id: "symbols", label: "Symbols", icon: "❤️" },
  Flags: { id: "flags", label: "Flags", icon: "🏳️" },
};

let cache: EmojiCategory[] | null = null;

/* Metro resolves `require` against the bundle graph exactly like an import;
   declaring it here keeps the deferred JSON load from depending on node
   types being present in every consumer's tsconfig. */
declare const require: (path: string) => unknown;

/** Synchronous peek only: never parses the dataset on the render/tap path. */
export const peekEmojiCategories = (): EmojiCategory[] | null => cache;

export async function loadEmojiCategories(): Promise<EmojiCategory[]> {
  if (cache) return cache;
  /* Metro has no code-splitting, but the `require` only runs on first open,
     so the 50KB parse is still deferred off the chat's start-up path. */
  const raw = require("./data.json") as EmojiGroup[];
  cache = raw
    .filter((group) => CATEGORY_META[group.name])
    .map((group) => ({ ...CATEGORY_META[group.name], emojis: group.emojis }));
  return cache;
}

/** Case-insensitive substring search over emoji names, capped — the web's
    searchEmojis, same limit. */
export function searchEmojis(
  categories: EmojiCategory[],
  query: string,
  cap = 120
): EmojiEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const hits: EmojiEntry[] = [];
  for (const category of categories) {
    for (const entry of category.emojis) {
      if (entry[1].includes(needle)) {
        hits.push(entry);
        if (hits.length >= cap) return hits;
      }
    }
  }
  return hits;
}

/* ── Recents ───────────────────────────────────────────────────────────────
   AsyncStorage instead of localStorage, the same key and cap as the web's
   lib/chatMedia.ts. Devices do not sync recents: they are a typing-speed
   feature, not data, exactly as the web comments say. */

const RECENT_EMOJI_KEY = "whisper.recentEmojis";
export const RECENT_EMOJI_CAP = 40;

/* One in-flight read per process, shared by every panel mount: the picker
   used to re-read (and re-parse) AsyncStorage on every cold mount, which is
   part of why a first open after (re)mounting paid an extra async hop while
   the sheet animation was already running. `pushRecentEmoji` replaces the
   cached value, so reads never go stale within the process. */
let recentsCache: Promise<string[]> | null = null;

async function readRecentEmojisUncached(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(RECENT_EMOJI_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string").slice(0, RECENT_EMOJI_CAP)
      : [];
  } catch {
    return [];
  }
}

export async function readRecentEmojis(): Promise<string[]> {
  if (!recentsCache) recentsCache = readRecentEmojisUncached();
  return recentsCache;
}

// Serialise the read/modify/write operation, not just the disk write. Two fast
// selections can otherwise both read the same baseline and lose the first tap.
let recentWrites: Promise<unknown> = Promise.resolve();
export function pushRecentEmoji(emoji: string): Promise<string[]> {
  const task = recentWrites.then(async () => {
    const next = [
      emoji,
      ...(await readRecentEmojis()).filter((value) => value !== emoji),
    ].slice(0, RECENT_EMOJI_CAP);
    recentsCache = Promise.resolve(next);
    try {
      await AsyncStorage.setItem(RECENT_EMOJI_KEY, JSON.stringify(next));
    } catch {
      // Recents are a convenience; keep the in-memory result on disk failure.
      console.warn("[emoji] Could not save recent selections.");
    }
    return next;
  });
  recentWrites = task.catch(() => undefined);
  return task;
}
