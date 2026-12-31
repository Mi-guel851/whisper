"use client";

/**
 * Settings rows each read one profile column on mount — five queries to
 * open Settings, replayed on every revisit. This caches each row's
 * loaded value in the standard SWR session cache ("slow" TTL, 60s):
 * seed synchronously, fresh revisit skips the query, toggle writes
 * through. Account-keyed via swrKey; dropped on account switch.
 */
import { peekSession } from "@/lib/supabase/session";
import { peekSwr, writeSwr, swrFresh, swrKey } from "@/lib/swrCache";

export function peekSetting<T>(name: string): { uid: string; value: T; fresh: boolean } | null {
  const uid = peekSession()?.user?.id;
  if (!uid) return null;
  const entry = peekSwr<T>(swrKey(uid, "setting", name));
  return entry ? { uid, value: entry.value, fresh: swrFresh(entry, "slow") } : null;
}

export function writeSetting<T>(uid: string, name: string, value: T): void {
  writeSwr(swrKey(uid, "setting", name), value);
}
