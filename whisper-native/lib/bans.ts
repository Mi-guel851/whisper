import { markLocalRevocation } from "./localFirst/account";
import { useCallback, useEffect, useRef, useState } from "react";

import { subscribeToAuthChanges, supabase, withAuthTimeout } from "./supabase";
import { useForegroundInterval } from "./foregroundInterval";

/**
 * Ban status — the native port of the web app's `lib/bans.ts`.
 *
 * One RPC (`my_ban_status`, migration 202609080001) answers whether the
 * signed-in account is banned, why, and until when. A database without the
 * migration has no function — treated as "not banned" rather than an error,
 * because the alternative blocks every signed-in user on a missing migration
 * (and the triggers, the real gate, would be missing too). The status
 * re-checks every 60 seconds — **while the app is in the foreground only**.
 * A background app polling a ban endpoint is pure battery cost for a verdict
 * nobody is looking at; the check re-runs on the way back to `active` and on
 * every auth transition, which are the only moments the answer can matter.
 */

export type BanStatus = {
  banned: boolean;
  reason: string | null;
  duration: "permanent" | "temporary" | null;
  expiresAt: string | null;
  createdAt: string | null;
};

const NOT_BANNED: BanStatus = {
  banned: false,
  reason: null,
  duration: null,
  expiresAt: null,
  createdAt: null,
};

const RECHECK_MS = 60_000;

export function useBanStatus(): BanStatus & { checking: boolean; recheck: () => void } {
  const [status, setStatus] = useState<BanStatus>(NOT_BANNED);
  const [checking, setChecking] = useState(true);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const { data: sessionData, error: sessionError } = await withAuthTimeout("getSession", () =>
        supabase.auth.getSession()
      );
      if (sessionError) throw sessionError;
      if (!alive.current) return;
      if (!sessionData.session) {
        setStatus(NOT_BANNED);
        setChecking(false);
        return;
      }

      const { data, error } = await supabase.rpc("my_ban_status");
      if (!alive.current) return;
      if (error) throw error;

      const row = (Array.isArray(data) ? data[0] : data) as
        | { banned?: boolean; reason?: string | null; duration?: "permanent" | "temporary" | null; expires_at?: string | null; created_at?: string | null }
        | null;

      if (!row || row.banned !== true) {
        markLocalRevocation(sessionData.session.user.id,false);
        setStatus(NOT_BANNED);
        setChecking(false);
        return;
      }

      markLocalRevocation(sessionData.session.user.id,true);
      setStatus({
        banned: true,
        reason: row.reason ?? null,
        duration: row.duration ?? null,
        expiresAt: row.expires_at ?? null,
        createdAt: row.created_at ?? null,
      });
      setChecking(false);
    } catch (error) {
      console.warn("[bans] could not refresh ban status:", error);
      // A network error cannot lift a previously confirmed ban. Keep the
      // last server verdict until a successful recheck says otherwise.
      if (alive.current) setChecking(false);
    }
  }, []);

  /* Foreground-only heartbeat (lib/foregroundInterval.ts). This used to be a
     bare `setInterval`, which kept firing while the app sat in the background. */
  useForegroundInterval(load, RECHECK_MS);

  useEffect(() => {
    void load();
    const subscription = subscribeToAuthChanges((event) => {
      if (event === "SIGNED_OUT") {
        setStatus(NOT_BANNED);
        setChecking(false);
      } else if (event === "SIGNED_IN" || event === "INITIAL_SESSION") {
        /* A ban created through the shared admin database must be checked as
           soon as the native session arrives, not only on the 60s heartbeat. */
        void load();
      }
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [load]);

  const recheck = useCallback(() => void load(), [load]);

  return { ...status, checking, recheck };
}

/** "May 4, 2026 at 3:00 PM" — the web's formatBanExpiry, same shape. */
export function formatBanExpiry(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
