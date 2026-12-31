"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { fetchVerifiedAuthorBadgeRecords, type VerifiedBadgeRecord } from "@/lib/verification";
import type { PublicBadgeType } from "@/shared/membership";

/**
 * Verified states for a set of users, in one batch.
 *
 * The same architecture as `useAnonNames`, with one deliberate difference: a
 * TTL. A name is forever, but a badge is a 7-day window — so a cached answer
 * older than five minutes is re-asked rather than trusted. Five minutes is
 * honest either way: a badge that lapsed seconds ago vanishing on the next
 * navigation is correct behaviour, and a badge that was just approved
 * appearing within minutes is close enough to live for every surface that
 * renders one (chat headers, inbox rows, friends lists).
 *
 * Design constraints, mirroring the names module:
 *
 *  1. **Never render wrong.** Until an answer arrives the resolver returns
 *     false and no badge renders. A badge that appears a beat late is a
 *     refinement; a badge that appears and then vanishes is a lie being
 *     corrected in public.
 *  2. **One query per screen, not one per row.** Callers ask for the ids they
 *     are about to render; requests inside the same tick coalesce into a
 *     single `verified_author_ids` call. Answers are cached per tab, so
 *     navigating back costs nothing until the TTL lapses.
 *  3. **Degrade, don't break.** If the RPC does not exist yet — the migration
 *     is applied by hand — the failed ids are marked resolved-empty and no
 *     badge renders. One failed request, then silence.
 */

type Entry = { verified: boolean; at: number; badge?: VerifiedBadgeRecord };

/** Resolved states. Fresh entries win; stale ones are re-asked. */
const states = new Map<string, Entry>();

/** Ids we asked about while the RPC was unavailable. Asked once per tab. */
const resolvedEmpty = new Set<string>();

/** Ids waiting for the next flush. */
const pending = new Set<string>();

let flushScheduled = false;
let version = 0;
let expiryTimer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

/** A cached answer is trusted for five minutes — see the note above. */
const TTL_MS = 5 * 60 * 1000;

/* `verified_author_ids` slices defensively at 200; chunked well below that. */
const CHUNK = 100;

function notify() {
  version += 1;
  for (const listener of listeners) listener();
}

/** The official badge's expiry is Postgres infinity, serialised literally. */
function badgeLive(expiresAt: string): boolean {
  return expiresAt === "infinity" || new Date(expiresAt).getTime() > Date.now();
}

function expireCachedBadges() {
  let changed = false;
  for (const [id, entry] of states) {
    if (entry.badge && !badgeLive(entry.badge.expiresAt)) {
      states.delete(id);
      changed = true;
    }
  }
  if (changed) notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Rendered badges must disappear at their server expiry, even on a screen
  // that never remounts. One clock per tab, not one timer per badge.
  if (!expiryTimer) expiryTimer = setInterval(expireCachedBadges, 1_000);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && expiryTimer) { clearInterval(expiryTimer); expiryTimer = null; }
  };
}

/** Membership changed/expired: re-ask, never trust the previous paid period. */
export function invalidateVerifiedUser(userId: string) {
  states.delete(userId);
  resolvedEmpty.delete(userId);
  pending.add(userId);
  notify();
  scheduleFlush();
}

function getVersion() {
  return version;
}

function isFresh(entry: Entry | undefined): entry is Entry {
  return Boolean(entry) && Date.now() - (entry as Entry).at < TTL_MS && (!(entry as Entry).badge || badgeLive((entry as Entry).badge!.expiresAt));
}

async function fetchChunk(ids: string[]) {
  let badges = new Map<string, VerifiedBadgeRecord>();
  try { badges = await fetchVerifiedAuthorBadgeRecords(ids); } catch { return false; }
  let changed = false;
  for (const id of ids) {
    const badge = badges.get(id);
    const next = Boolean(badge && badgeLive(badge.expiresAt));
    const prev = states.get(id);
    if (!prev || prev.verified !== next || prev.badge?.type !== badge?.type) changed = true;
    states.set(id, { verified: next, at: Date.now(), badge });
  }
  return changed;
}

function scheduleFlush() {
  if (flushScheduled) return;
  flushScheduled = true;

  /* A microtask, so every component mounting in the same commit lands in one
     request — the friends screen renders four lists through one hook call. */
  void Promise.resolve().then(async () => {
    flushScheduled = false;
    const ids = [...pending];
    pending.clear();
    if (ids.length === 0) return;

    let changed = false;
    for (let index = 0; index < ids.length; index += CHUNK) {
      const chunkChanged = await fetchChunk(ids.slice(index, index + CHUNK));
      changed = changed || chunkChanged;
    }

    if (changed) notify();
  });
}

function request(ids: readonly (string | null | undefined)[]) {
  let queued = false;
  for (const id of ids) {
    if (!id || pending.has(id) || resolvedEmpty.has(id)) continue;
    /* Fresh answers stand; stale ones are re-asked so an expired badge cannot
       outlive its window by more than the TTL. */
    if (isFresh(states.get(id))) continue;
    pending.add(id);
    queued = true;
  }
  if (queued) scheduleFlush();
}

/** Synchronous read. False until a fresh answer says otherwise. */
export function isVerifiedCached(userId?: string | null): boolean {
  if (!userId) return false;
  const entry = states.get(userId);
  return Boolean(entry?.verified && entry.badge && badgeLive(entry.badge.expiresAt));
}

/**
 * Resolves verified states for a set of users.
 *
 * Pass every id the caller is about to render. The returned function is what
 * goes in the markup; it re-renders once, when the batch lands.
 */
export function useVerifiedUsers(ids: readonly (string | null | undefined)[]) {
  const snapshot = useSyncExternalStore(subscribe, getVersion, getVersion);

  /* `ids` is a fresh array on every render, so the effect is keyed on its
     contents rather than its identity. `request` is idempotent. */
  const key = ids.filter(Boolean).join(",");

  useEffect(() => {
    request(ids);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  /* A fresh closure per snapshot rather than `isVerifiedCached` itself, so a
     memoised child taking this as a prop re-renders when an answer arrives. */
  return useCallback(
    (userId?: string | null) => isVerifiedCached(userId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snapshot]
  );
}

export function verifiedBadgeType(userId?: string | null): PublicBadgeType | null {
  if (!userId) return null;
  const entry = states.get(userId);
  return entry?.badge && badgeLive(entry.badge.expiresAt) ? entry.badge.type : null;
}
export function useVerifiedBadgeType(userId?: string | null): PublicBadgeType | null {
  useVerifiedUsers([userId]);
  const snapshot = useSyncExternalStore(subscribe, getVersion, getVersion);
  void snapshot;
  return verifiedBadgeType(userId);
}
