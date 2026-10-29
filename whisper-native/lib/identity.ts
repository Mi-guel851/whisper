/** Anonymous handles come ONLY from profiles.anon_name. The loading label is
 * intentionally generic; local UUID hashes collide and are not identities. */
import { useEffect, useState } from "react";
import { supabase } from "./supabase";

export function anonymousDisplayName(_userId?: string | null): string {
  return "Anonymous user";
}

/** Stable avatar style selection is not an identity claim. */
export function hashUserId(userId: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < userId.length; index += 1) {
    value ^= userId.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

/* ---------------------------------------------------------------------------
 * Generated avatars
 * ------------------------------------------------------------------------ */

/**
 * Six DiceBear styles, rotated by the same FNV-1a hash as the name. One style
 * for every user read as variations of a single character; six keeps each face
 * fixed forever while making a column of them scannable.
 */
const AVATAR_STYLES = [
  "adventurer",
  "lorelei",
  "notionists",
  "open-peeps",
  "personas",
  "micah",
] as const;

const avatarCache = new Map<string, string>();

/** The system-generated face for a user id. Stable across devices and renders. */
export function generatedAvatarUrl(userId: string): string {
  const cached = avatarCache.get(userId);
  if (cached) return cached;

  const style = AVATAR_STYLES[hashUserId(userId) % AVATAR_STYLES.length];
  const url = `https://api.dicebear.com/9.x/${style}/png?size=160&seed=${encodeURIComponent(userId)}`;

  avatarCache.set(userId, url);
  return url;
}

/* ---------------------------------------------------------------------------
 * Stored names — one query per screen, never one per row
 * ------------------------------------------------------------------------ */

const storedNames = new Map<string, string>();
/** Ids already asked about and answered with nothing. Stops re-asking per mount. */
const resolvedEmpty = new Set<string>();
const listeners = new Set<() => void>();

let version = 0;
let inFlight: Promise<void> | null = null;

/** Supabase sends `in` filters in the query string; chunk well below any limit. */
const CHUNK = 80;

function notify() {
  version += 1;
  for (const listener of listeners) listener();
}

export function subscribeAnonNames(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function anonNamesVersion() {
  return version;
}

/**
 * The best name we have right now, synchronously.
 *
 * Called during render, so it can never await. Returns the stored name when it
 * has arrived and the neutral label until then — a blank name is never a
 * valid state.
 */
export function anonNameFor(userId?: string | null): string {
  if (!userId) return "Anonymous user";
  return storedNames.get(userId) ?? anonymousDisplayName(userId);
}

/**
 * Fetches any of these names we do not have yet.
 *
 * Coalesced into one request per chunk and safe to call from every card: a
 * screen with forty posts asks for forty ids and makes one round trip.
 */
export async function ensureAnonNames(userIds: (string | null | undefined)[]): Promise<void> {
  const wanted = [
    ...new Set(
      userIds.filter(
        (id): id is string => Boolean(id) && !storedNames.has(id as string) && !resolvedEmpty.has(id as string)
      )
    ),
  ];

  if (wanted.length === 0) {
    if (inFlight) await inFlight;
    return;
  }

  inFlight = (async () => {
    let changed = false;

    for (let index = 0; index < wanted.length; index += CHUNK) {
      const ids = wanted.slice(index, index + CHUNK);
      const { data, error } = await supabase.from("profiles").select("id, anon_name").in("id", ids);

      if (error) {
        // A transport failure is not proof that no anonymous name exists.
        // Leave the ids retryable after reconnect rather than freezing the
        // generic placeholder for the rest of this process.
        continue;
      }

      for (const row of data ?? []) {
        const stored = (row as { id: string; anon_name: string | null }).anon_name;
        if (stored) {
          storedNames.set(row.id, stored);
          changed = true;
        } else {
          resolvedEmpty.add(row.id);
        }
      }

      for (const id of ids) {
        if (!storedNames.has(id)) resolvedEmpty.add(id);
      }
    }

    if (changed) notify();
  })().catch(() => {
    // A rejected transport (not just a PostgREST { error }) leaves missing
    // names retryable. Callers deliberately fire-and-forget this decoration;
    // it must not surface as an app-wide unhandled-rejection incident.
  }).finally(() => {
    inFlight = null;
  });

  await inFlight;
}

/** Drops a cached name so the next read re-derives it. Used after a profile edit. */
export function forgetAnonName(userId: string) {
  storedNames.delete(userId);
  resolvedEmpty.delete(userId);
}

/* ---------------------------------------------------------------------------
 * React bindings
 * ------------------------------------------------------------------------ */

/**
 * The name to render for a user id, and the fetch that upgrades it.
 *
 * Subscribes to the module-level store rather than holding the name in local
 * state, so a name that lands for a card in one list is already there when the
 * same author appears in another — and so forty cards do not each subscribe to
 * their own query.
 */
export function useAnonName(userId?: string | null): string {
  const [name, setName] = useState(() => anonNameFor(userId));

  useEffect(() => {
    if (!userId) return;
    setName(anonNameFor(userId));

    const unsubscribe = subscribeAnonNames(() => setName(anonNameFor(userId)));
    void ensureAnonNames([userId]);

    return unsubscribe;
  }, [userId]);

  return name;
}

/** Resolves several authors at once — the feed card and its parent, for example. */
export function useAnonNames(userIds: (string | null | undefined)[]): string[] {
  const [names, setNames] = useState(() => userIds.map((id) => anonNameFor(id)));
  const key = userIds.join("|");

  useEffect(() => {
    const current = key ? key.split("|") : [];
    setNames(current.map((id) => anonNameFor(id)));

    const unsubscribe = subscribeAnonNames(() => setNames(current.map((id) => anonNameFor(id))));
    void ensureAnonNames(current);

    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return names;
}
