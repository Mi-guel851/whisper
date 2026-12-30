import { kvGet, kvSet } from "@/lib/storage";
import { supabase } from "@/lib/supabase";

/**
 * THE TEMPORARY-PASSWORD FLAG, CACHED.
 *
 * The root layout checks this on every route change (the web
 * PasswordChangeGate's native twin). Uncached, that was a network query per
 * navigation — and one on the launch path. The flag changes only when an
 * admin sets a temporary password or the user replaces it, so the device
 * caches the last server answer in MMKV (keyed by userId, so an account
 * switch can never inherit it) and revalidates in the background:
 *
 *   - cached answer → returned immediately; if it is older than the
 *     revalidate window, one background fetch refreshes it for the next
 *     route change;
 *   - no cache, or `force` (the after-auth routing decision, where routing
 *     past a live temporary password is the one mistake that matters) →
 *     the server is asked and awaited;
 *   - a failed read is "not flagged" only when there is no cache — the same
 *     failure mode the web login uses. With a cache, a failure keeps the
 *     cached answer rather than inventing one.
 *
 * The change-password screen writes `noteMustChangePassword(userId, false)`
 * the moment it clears the flag server-side, so a cached `true` can never
 * bounce the user straight back into the trap they just left.
 */

const REVALIDATE_AFTER_MS = 30_000;

function cacheKey(userId: string): string {
  return `must-change-password:${userId}`;
}

type CachedFlag = { value: boolean; at: number };

function readCached(userId: string): CachedFlag | null {
  try {
    const raw = kvGet(cacheKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedFlag>;
    if (typeof parsed.value !== "boolean" || typeof parsed.at !== "number") return null;
    return { value: parsed.value, at: parsed.at };
  } catch {
    return null;
  }
}

/** Records a server-confirmed flag value (e.g. just cleared on-device). */
export function noteMustChangePassword(userId: string, value: boolean): void {
  if (!userId) return;
  try {
    kvSet(cacheKey(userId), JSON.stringify({ value, at: Date.now() } satisfies CachedFlag));
  } catch {}
}

const inFlight = new Map<string, Promise<boolean | null>>();

function fetchFlag(userId: string): Promise<boolean | null> {
  const existing = inFlight.get(userId);
  if (existing) return existing;
  const task = (async (): Promise<boolean | null> => {
    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("must_change_password")
        .eq("id", userId)
        .maybeSingle();
      if (error) return null;
      const value = data?.must_change_password === true;
      noteMustChangePassword(userId, value);
      return value;
    } catch {
      return null;
    } finally {
      inFlight.delete(userId);
    }
  })();
  inFlight.set(userId, task);
  return task;
}

/** True only when the profile row itself says the temporary password is still live. */
export async function mustChangePassword(
  userId: string,
  options: { force?: boolean } = {}
): Promise<boolean> {
  if (!userId) return false;
  const cached = readCached(userId);
  if (cached && !options.force) {
    if (Date.now() - cached.at > REVALIDATE_AFTER_MS) {
      void fetchFlag(userId);
    }
    return cached.value;
  }
  const fresh = await fetchFlag(userId);
  return fresh ?? cached?.value ?? false;
}
