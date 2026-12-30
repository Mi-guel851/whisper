/**
 * The system-generated avatar for a registered user.
 *
 * Seeded by user id, so the seed/URL is unique per user by construction — two
 * accounts cannot land on the same seed, and it needs no storage or assignment
 * step. The RENDERED face can still repeat: each style has a finite option
 * space and DiceBear 9 seeds a 32-bit PRNG, so at millions of users identical
 * faces are expected (see docs/anonymous-identity-rollout.md). Zero face
 * duplication needs DB-assigned tuples (v2 design there), not a seed. It is also stable: the same user is the same face on
 * every device and every render.
 *
 * What *did* repeat is the look. Every avatar came from one DiceBear style, so a
 * screen full of them read as variations of a single character rather than as
 * different people. Rotating the style by the same hash multiplies the visual
 * range by six while keeping each user's own face fixed forever.
 *
 * Note this changes the face of most existing accounts once, the first time this
 * ships. That is the point — the old faces were the ones that looked alike — and
 * these are generated placeholders, not anything a user chose or uploaded. An
 * uploaded picture lives in `profiles.avatar_url` and is never touched by this.
 */

/* Six styles that share a flat, friendly illustration vibe, so a mixed list
   still looks like one product. Deliberately no `bottts`/`shapes`/`identicon`:
   those are objects and patterns, and half the users would stop having a face. */
const AVATAR_STYLES = [
  "adventurer",
  "lorelei",
  "notionists",
  "open-peeps",
  "personas",
  "micah",
] as const;

/**
 * FNV-1a, matching `components/home/Avatar.tsx`. A character sum would cluster
 * badly here: user ids are UUIDs that share most of their alphabet, so the low
 * bits of a sum barely move and most users would land on the same style.
 */
function hash(seed: string) {
  let value = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    value ^= seed.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

const avatarCache = new Map<string, string>();

export function generatedAvatarUrl(userId: string) {
  const cached = avatarCache.get(userId);
  if (cached) return cached;

  const tuple = avatarTuples.get(userId);
  const url = tuple
    ? `https://api.dicebear.com/9.x/${tuple.style}/svg?seed=${tuple.seed}`
    : `https://api.dicebear.com/9.x/${AVATAR_STYLES[hash(userId) % AVATAR_STYLES.length]}/svg?seed=${encodeURIComponent(userId)}`;

  avatarCache.set(userId, url);
  return url;
}

/* ---------------------------------------------------------------------------
 * v2 DB-assigned face tuples (migration 202612310004)
 *
 * New accounts own a unique (style, seed) tuple assigned by the database:
 * zero tuple duplication, opaque numeric seed instead of the account UUID.
 * Existing accounts stay v1 (the derivation above) forever. Callers that
 * have fetched tuples (generated_avatars_for RPC) register them here; until
 * then — or while the migration is unapplied — generatedAvatarUrl keeps
 * returning the v1 face, so nothing renders blank. Keep in step with
 * whisper-native/lib/identity.ts.
 * ------------------------------------------------------------------------ */

export type GeneratedAvatarTuple = { style: string; seed: number };

const V2_STYLES = new Set(["adventurer", "lorelei", "notionists", "micah"]);
const avatarTuples = new Map<string, GeneratedAvatarTuple>();

export function isGeneratedAvatarTuple(value: unknown): value is GeneratedAvatarTuple {
  if (!value || typeof value !== "object") return false;
  const tuple = value as { style?: unknown; seed?: unknown };
  return (
    typeof tuple.style === "string" &&
    V2_STYLES.has(tuple.style) &&
    typeof tuple.seed === "number" &&
    Number.isInteger(tuple.seed) &&
    tuple.seed >= 0 &&
    tuple.seed < 2147483648
  );
}

/** Records a fetched tuple; invalid values are ignored (v1 fallback stays). */
export function registerGeneratedAvatarTuple(userId: string, tuple: unknown): boolean {
  if (!isGeneratedAvatarTuple(tuple)) return false;
  avatarTuples.set(userId, tuple);
  avatarCache.delete(userId);
  while (avatarTuples.size > 4096) avatarTuples.delete(avatarTuples.keys().next().value!);
  return true;
}

export function generatedAvatarTupleFor(userId: string): GeneratedAvatarTuple | null {
  return avatarTuples.get(userId) ?? null;
}
