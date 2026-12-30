import { localAccount } from "./localFirst/account";
import { withAccountDb } from "./localFirst/database";
import { isOnline } from "./net";
/** Anonymous handles come ONLY from profiles.anon_name. The loading label is
 * intentionally generic; local UUID hashes collide and are not identities. */
import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { withReadDeadline } from "./readDeadline";
import { generatedAvatarPixelSize } from "./avatarSizeCore";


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
export function generatedAvatarUrl(userId: string, sizeDp?: number): string {
  const pixels = generatedAvatarPixelSize(sizeDp);
  const cacheKey = `${userId}:${pixels}`;
  const cached = avatarCache.get(cacheKey);
  if (cached) return cached;

  const style = AVATAR_STYLES[hashUserId(userId) % AVATAR_STYLES.length];
  const url = `https://api.dicebear.com/9.x/${style}/png?size=${pixels}&seed=${encodeURIComponent(userId)}`;

  avatarCache.set(cacheKey, url);
  if (avatarCache.size > 1024) avatarCache.delete(avatarCache.keys().next().value!);
  return url;
}

/* ---------------------------------------------------------------------------
 * Stored names — one query per screen, never one per row
 * ------------------------------------------------------------------------ */

const storedNames = new Map<string, string>();
/**
 * How long a "no stored name" answer is trusted before asking again.
 *
 * The negative answer is usually transient -- the profile row (or its
 * handle) is created moments after the account -- so caching it for the
 * whole session pins the generic "Anonymous user" label on someone who has
 * since been minted a handle. Five minutes bounds the re-ask rate per id
 * (one chunked query, shared with every other pending id) while
 * guaranteeing the label upgrades on a later mount. Keep in step with
 * lib/anonNames.ts on web. Failed reads are never negative-cached here;
 * they stay retryable on the next invocation.
 */
export const ANON_NAME_NEGATIVE_CACHE_TTL_MS = 5 * 60 * 1000;
/** Ids already asked about and answered with nothing, with the expiry of
 * that answer. Stops re-asking per mount, without pinning the label. */
const resolvedEmpty = new Map<string, number>();
function markResolvedEmpty(id: string) {
  resolvedEmpty.set(id, Date.now() + ANON_NAME_NEGATIVE_CACHE_TTL_MS);
}
/** True while a negative answer is fresh; an expired entry is dropped so
 * the caller re-asks. */
function isResolvedEmpty(id: string) {
  const expiry = resolvedEmpty.get(id);
  if (expiry === undefined) return false;
  if (expiry > Date.now()) return true;
  resolvedEmpty.delete(id);
  return false;
}
const listeners = new Set<() => void>();

let version = 0;
let inFlight: Promise<void> | null = null;
const pendingNames = new Set<string>();
const requestingNames = new Set<string>();
const CACHE_LIMIT = 4096;
function trimNameCaches() {
  while (storedNames.size > CACHE_LIMIT) storedNames.delete(storedNames.keys().next().value!);
  while (resolvedEmpty.size > CACHE_LIMIT) resolvedEmpty.delete(resolvedEmpty.keys().next().value!);
}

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
export async function networkEnsureAnonNames(userIds: (string | null | undefined)[]): Promise<void> {
  for (const id of userIds) {
    if (id && !storedNames.has(id) && !isResolvedEmpty(id) && !requestingNames.has(id)) pendingNames.add(id);
  }
  if (!pendingNames.size && !inFlight) return;
  if (!inFlight) {
    // Start in a microtask so the cards mounted in this render share one batch.
    const run = Promise.resolve().then(async () => {
      while (pendingNames.size) {
        const ids = [...pendingNames].slice(0, CHUNK);
        for (const id of ids) { pendingNames.delete(id); requestingNames.add(id); }
        const { data, error } = await withReadDeadline(() => Promise.resolve(supabase.from("profiles").select("id, anon_name").in("id", ids)));
        for (const id of ids) requestingNames.delete(id);
        if (error) continue; // Failed reads stay retryable on a later invocation.
        let changed = false;
        for (const row of data ?? []) {
          if (row.anon_name) {
            changed = storedNames.get(row.id) !== row.anon_name || changed;
            storedNames.set(row.id, row.anon_name);
            resolvedEmpty.delete(row.id);
          }
        }
        for (const id of ids) if (!storedNames.has(id)) markResolvedEmpty(id);
        trimNameCaches();
        if (changed) notify();
      }
    });
    const settled = run.catch(() => { pendingNames.clear(); requestingNames.clear(); }).finally(() => {
      if (inFlight === settled) inFlight = null;
    });
    inFlight = settled;
  }
  await inFlight;
  if (pendingNames.size) await ensureAnonNames([]);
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

    const unsubscribe = subscribeAnonNames(() => setNames(previous => {
      const next = current.map(id => anonNameFor(id));
      return next.length === previous.length && next.every((name, index) => name === previous[index]) ? previous : next;
    }));
    void ensureAnonNames(current);

    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return names;
}


let namesDiskOwner: string | null = null;
let namesDiskTask: Promise<void> | null = null;
const persistedNames = new Map<string, string>();
async function hydrateSavedNames(owner: string) {
 if (namesDiskOwner !== owner) { namesDiskOwner = owner; namesDiskTask = null; persistedNames.clear(); }
 if (!namesDiskTask) {
  const task = withAccountDb(owner, db => db.getAllAsync<{ id: string; body: string }>("SELECT id,body FROM profiles ORDER BY updated_at DESC LIMIT 8192")).then(rows => {
   if (localAccount() !== owner || namesDiskOwner !== owner) return;
   let changed = false;
   for (const row of rows) {
    try { const value = JSON.parse(row.body); if (typeof value.anon_name === "string") {
     persistedNames.set(row.id, value.anon_name);
     if (!storedNames.has(row.id)) { storedNames.set(row.id, value.anon_name); changed = true; }
    } } catch {}
   }
   trimNameCaches(); if (changed) notify();
  }).catch(() => { if (namesDiskTask === task) namesDiskTask = null; });
  namesDiskTask = task;
 }
 await namesDiskTask;
}
export async function ensureAnonNames(userIds: readonly string[]): Promise<void> {
 const owner = localAccount();
 if (owner) await hydrateSavedNames(owner);
 if (!isOnline()) return;
 await networkEnsureAnonNames(userIds as string[]);
 if (!owner || localAccount() !== owner) return;
 const changed = [...new Set(userIds)].flatMap(id => {
  const name = storedNames.get(id); return name && persistedNames.get(id) !== name ? [{ id, name }] : [];
 });
 if (!changed.length) return;
 await withAccountDb(owner, async db => { await db.withTransactionAsync(async () => {
  /* Merge into any full profile row already stored: a REPLACE of a bare
     {anon_name} fragment would erase the username/bio/avatar the profile
     surfaces read offline from this same table. */
  for (const { id, name } of changed) {
   const existing = await db.getFirstAsync<{ body: string }>("SELECT body FROM profiles WHERE id=?", [id]);
   let body: Record<string, unknown> = { id, anon_name: name };
   if (existing) { try { const parsed: unknown = JSON.parse(existing.body); if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = { ...(parsed as Record<string, unknown>), anon_name: name }; } catch {} }
   await db.runAsync("INSERT OR REPLACE INTO profiles(id,body,updated_at) VALUES(?,?,?)", [id, JSON.stringify(body), Date.now()]);
  }
 }); }).then(() => { if (localAccount() === owner) for (const { id, name } of changed) persistedNames.set(id, name); }).catch(() => {});
}
