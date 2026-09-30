/**
 * WHAT A CACHE PAYLOAD IS ALLOWED TO CONTAIN, AND WHAT IT IS NOT.
 *
 * `JSON.stringify` turns a `Set` or a `Map` into `{}`: no error, no warning, an
 * empty object. Every other lossy case is visible — a `Date` comes back as a
 * string you can see, a function disappears — but this one is silent and it
 * leaves behind a value that still *looks* like the right shape.
 *
 * That is exactly how the friends screen came to crash. Its cached bundle held
 * `RelatedUserIds` — three live `Set`s — and `writeCache` serialised them into
 * `{"friendIds":{},"pendingIds":{},"blockedUserIds":{}}`. The next cold launch
 * hydrated that, the first render called `blockedIds.has(...)`, and the screen
 * died with "undefined is not a function" before a single row could paint. The
 * declared type said `Set<string>` the whole time, which is why it survived
 * four rounds of static reading: TypeScript checks the type, not the disk.
 *
 * So the rule for this app: cache payloads are JSON-safe by construction —
 * arrays of ids, plain rows — and `Set`s are rebuilt on the way in. The two
 * functions below are the two halves of that contract, and every screen that
 * caches an id collection uses them:
 *
 *   write:  blocked: asIdArray(blocked)      // Set<string>  → string[]
 *   read:   setLocked(asIdSet(saved.locked)) // string[] | {} → Set<string>
 *
 * `guardJsonSafety` is the belt: it is handed to `JSON.stringify` by
 * `writeCache`, sees the raw value before it is mangled, and names the key the
 * first time a payload breaks the rule.
 */

/** Keys already warned about — a hot screen must not spam the console. */
const warnedUnsafe = new Set<string>();

/**
 * A `JSON.stringify` replacer that reports a `Set`/`Map` instead of quietly
 * writing `{}` for it. The replacer is called with the raw value (before any
 * conversion), so it costs one `instanceof` per value on a payload that is
 * already being walked.
 */
export function guardJsonSafety(key: string) {
  return (path: string, value: unknown): unknown => {
    if (value instanceof Set || value instanceof Map) {
      if (!warnedUnsafe.has(key)) {
        warnedUnsafe.add(key);
        console.warn(
          `[cache] ${key}: ${path || "payload"} is a ${value.constructor.name}; JSON stores it as {} — ` +
            "cache an array and rebuild it on read (asIdSet/asIdArray)."
        );
      }
    }
    return value;
  };
}

/**
 * Rebuilds a `Set<string>` from whatever the cache actually holds.
 *
 * Three inputs are real: the array this app writes, the `{}` an older build
 * wrote for a `Set` (a cache is outlived, not migrated — those rows are still
 * on people's phones), and nothing at all. The last two both mean "no ids", and
 * returning an empty Set is what keeps a stale entry from becoming a crash.
 */
export function asIdSet(value: unknown): Set<string> {
  if (value instanceof Set) return new Set(value as Iterable<string>);
  if (!Array.isArray(value)) return new Set<string>();
  return new Set(value.filter((id): id is string => typeof id === "string" && id.length > 0));
}

/** The write half of `asIdSet`: an id collection as the cache stores it. */
export function asIdArray(value: Iterable<string> | null | undefined): string[] {
  if (!value) return [];
  return [...value];
}
