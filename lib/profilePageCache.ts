"use client";

/**
 * Profile-surface adapter over the standard SWR session cache
 * (lib/swrCache.ts). Kept as a named module so profile call sites read
 * clearly; all TTL/dedupe/bounds/account-isolation behaviour lives in
 * the shared implementation. Profile TTL class is "page" (30s).
 */
import {
  peekSwr,
  writeSwr,
  swrFresh,
  revalidateSwr,
  SWR_TTL,
} from "./swrCache";

export const PROFILE_REVALIDATE_MS = SWR_TTL.page;

type Entry<T> = { value: T; at: number };

export function peekProfileCache<T>(key: string): Entry<T> | null {
  return peekSwr<T>(key);
}

export function writeProfileCache<T>(key: string, value: T): void {
  writeSwr(key, value);
}

export function profileCacheFresh(entry: Entry<unknown> | null): boolean {
  return swrFresh(entry, PROFILE_REVALIDATE_MS);
}

export function revalidateProfileCache<T>(
  key: string,
  load: () => Promise<T>
): Promise<T> {
  return revalidateSwr(key, load);
}
