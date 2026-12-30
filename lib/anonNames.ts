"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { supabase } from "@/lib/supabase/client";
import { anonymousDisplayName } from "@/lib/anonymousIdentity";

/** Only the stored database handle is an identity. Before it arrives, the
 * shared, visibly generic label is not claimed to be globally unique. */

/** Resolved names. A cached entry always wins over the deterministic label. */
const names = new Map<string, string>();

/**
 * How long a "no stored name" answer is trusted before asking again.
 *
 * The negative answer is usually transient -- the profile row (or its
 * handle) is created moments after the account, e.g. at /setup after a
 * first Google sign-in -- so caching it for the whole tab session pins the
 * generic "Anonymous user" label on someone who has since been minted a
 * handle. Five minutes bounds the re-ask rate per id (one chunked query,
 * shared with every other pending id) while guaranteeing the label
 * upgrades on a later mount. Keep in step with whisper-native/lib/identity.ts.
 */
export const ANON_NAME_NEGATIVE_CACHE_TTL_MS = 5 * 60 * 1000;

/** Ids we asked about and got nothing for, with the expiry of that answer.
 * Prevents re-asking every mount, without pinning the generic label. */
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

/** Ids waiting for the next flush. */
const pending = new Set<string>();

let flushScheduled = false;
let version = 0;
const listeners = new Set<() => void>();

/* Supabase sends `in` filters in the query string, so a very long list turns
   into a URL a proxy may refuse. Chunked well below any practical limit. */
const CHUNK = 80;

function notify() {
  version += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getVersion() {
  return version;
}

async function fetchChunk(ids: string[]) {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, anon_name")
    .in("id", ids);

  if (error) {
    /* Pre-migration this is "column profiles.anon_name does not exist". Marking
       the ids resolved (for the TTL above) means we ask at most once per TTL
       window, instead of retrying on every screen that renders a name --
       and a handle minted after the error still appears once it lapses. */
    for (const id of ids) markResolvedEmpty(id);
    return false;
  }

  let changed = false;
  for (const row of data ?? []) {
    const stored = (row as { id: string; anon_name: string | null }).anon_name;
    if (stored) {
      names.set(row.id, stored);
      resolvedEmpty.delete(row.id);
      changed = true;
    } else {
      markResolvedEmpty(row.id);
    }
  }

  /* Ids that came back with no row at all -- a deleted account still
     referenced by an old conversation, or an account whose profile row has
     not been created yet. The TTL is what separates those two: the deleted
     account costs one re-ask per window, the new account gets its handle. */
  for (const id of ids) {
    if (!names.has(id)) markResolvedEmpty(id);
  }

  return changed;
}

function scheduleFlush() {
  if (flushScheduled) return;
  flushScheduled = true;

  /* A microtask, so every component mounting in the same commit lands in one
     request. A timeout would work too but would put a visible flip a frame or
     two later than it needs to be. */
  void Promise.resolve().then(async () => {
    flushScheduled = false;
    const ids = [...pending];
    pending.clear();
    if (ids.length === 0) return;

    let changed = false;
    for (let index = 0; index < ids.length; index += CHUNK) {
      // Sequential on purpose: this is a background refinement of text that is
      // already on screen, and it should not open eight sockets to do it.
      const chunkChanged = await fetchChunk(ids.slice(index, index + CHUNK));
      changed = changed || chunkChanged;
    }

    if (changed) notify();
  });
}

function request(ids: readonly (string | null | undefined)[]) {
  let queued = false;
  for (const id of ids) {
    if (!id || names.has(id) || isResolvedEmpty(id) || pending.has(id)) continue;
    pending.add(id);
    queued = true;
  }
  if (queued) scheduleFlush();
}

/** Synchronous read. Safe outside React — used by non-hook helpers. */
export function anonNameOf(userId?: string | null) {
  if (!userId) return anonymousDisplayName(userId);
  return names.get(userId) ?? anonymousDisplayName(userId);
}

/**
 * One name, awaited.
 *
 * For imperative code that owns the name as state rather than reading it during
 * render — the Chat header, which resolves its counterpart once inside the same
 * effect that loads the conversation. Resolves from the cache when it can, so a
 * thread opened from the Inbox costs no extra request at all.
 *
 * Notifies subscribers on a fresh hit, so a `useAnonNames` consumer mounted
 * elsewhere on the screen picks the name up from the same fetch.
 */
export async function resolveAnonName(userId: string) {
  if (names.has(userId) || isResolvedEmpty(userId)) return anonNameOf(userId);

  const changed = await fetchChunk([userId]);
  if (changed) notify();

  return anonNameOf(userId);
}

/**
 * Resolves anonymous names for a set of users.
 *
 * Pass every id the caller is about to render. The returned function is what
 * goes in the markup; it re-renders once, when the batch lands.
 */
export function useAnonNames(ids: readonly (string | null | undefined)[]) {
  const snapshot = useSyncExternalStore(subscribe, getVersion, getVersion);

  /* `ids` is a fresh array on every render, so the effect is keyed on its
     contents rather than its identity. `request` is idempotent — already-known
     and already-queued ids fall straight through. */
  const key = ids.filter(Boolean).join(",");

  useEffect(() => {
    request(ids);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  /* A fresh closure per snapshot rather than `anonNameOf` itself. Returning the
     module function directly would hand back the same reference forever, and a
     memoised child taking this as a prop would never re-render when a name
     arrived. */
  return useCallback(
    (userId?: string | null) => anonNameOf(userId),
    [snapshot]
  );
}
