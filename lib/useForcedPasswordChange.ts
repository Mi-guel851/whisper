"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { getCachedSession, onSessionChange } from "@/lib/supabase/session";

/**
 * Whether the signed-in account is holding a temporary password an admin set.
 *
 * THE HONEST VERSION OF WHAT THIS IS
 *
 * It reads a column. `profiles.must_change_password` is written by
 * supabase/functions/admin-reset-password with the service role key and cleared
 * by the user themselves on /change-password. Nothing in this hook, or in
 * `components/PasswordChangeGate.tsx`, prevents a determined person with
 * devtools open from clearing it with one PATCH — and 202610060001 §C2 allows
 * that on purpose, because the alternative (refusing the clear until the
 * database can prove a new password was set) has a failure mode worse than the
 * hole: a real person permanently locked out of their own account.
 *
 * This is the same trade `lib/bans.ts` documents for BanGate, and for the same
 * structural reason: the session lives in localStorage
 * (lib/supabase/client.ts uses the default browser storage), so there is no
 * server-side gate this app could put in `middleware.ts`. A middleware that
 * "checked the session" here would be checking nothing.
 *
 * What the flag is for is the honest part: making sure the person who was
 * handed a temporary password is actually asked to replace it, on every
 * platform and every route, instead of it quietly becoming their permanent
 * password.
 *
 * WHY A MODULE-LEVEL CACHE RATHER THAN A PER-COMPONENT FETCH
 *
 * Two components need the same answer at the same moment — the gate in the root
 * layout and the /change-password page — and a third (the login screen) needs
 * it once, synchronously enough to pick a redirect target. Three copies of the
 * same query on one navigation is the pattern `lib/supabase/session.ts` exists
 * to remove, so this follows that file's shape: resolve once, keep it, republish
 * on `onAuthStateChange`.
 */

export type ForcedPasswordState = {
  mustChange: boolean;
  /** When the temporary password was issued, if the profile carries it. */
  tempSetAt: string | null;
};

const CLEAR: ForcedPasswordState = { mustChange: false, tempSetAt: null };

let cachedUserId: string | null = null;
let cached: ForcedPasswordState = CLEAR;
let resolved = false;
let inflight: Promise<ForcedPasswordState> | null = null;
let listening = false;

const listeners = new Set<() => void>();

function publish() {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      /* One bad subscriber must not stop the others from being told. */
    }
  });
}

function ensureListening() {
  if (listening) return;
  listening = true;

  /* A sign-out, a sign-in as somebody else, or a token refresh that lands on a
     different account all invalidate the cached answer. Supabase fires
     INITIAL_SESSION on attach and again on every one of those. */
  onSessionChange((session) => {
    const userId = session?.user?.id ?? null;
    if (userId !== cachedUserId) {
      cachedUserId = userId;
      cached = CLEAR;
      resolved = false;
      inflight = null;
      publish();
    }
  });
}

async function readProfileFlag(userId: string): Promise<ForcedPasswordState> {
  const { data, error } = await supabase
    .from("profiles")
    .select("must_change_password, temp_password_set_at")
    .eq("id", userId)
    .maybeSingle();

  /* An error here is treated as "not flagged", exactly as useBanStatus treats a
     missing `my_ban_status`. The realistic cause is a deployment that has not
     had 202610060001 applied, and the alternative — trapping every signed-in
     user on /change-password because one column is missing — is a much worse
     outage than a gate that does not fire. */
  if (error) return CLEAR;

  const row = data as
    | { must_change_password?: boolean | null; temp_password_set_at?: string | null }
    | null;

  if (!row || row.must_change_password !== true) return CLEAR;

  return { mustChange: true, tempSetAt: row.temp_password_set_at ?? null };
}

/**
 * The current answer, fetching it if nobody has yet.
 *
 * `force` skips the cache; the gate passes it on a manual re-check, and the
 * change-password page passes it after a successful update as a backstop.
 */
export async function readForcedPasswordChange(force = false): Promise<ForcedPasswordState> {
  ensureListening();

  const session = await getCachedSession();
  const userId = session?.user?.id ?? null;

  if (!userId) {
    if (cachedUserId !== null || cached !== CLEAR || resolved) {
      cachedUserId = null;
      cached = CLEAR;
      resolved = true;
      inflight = null;
      publish();
    }
    return CLEAR;
  }

  /* A different account than the cache holds: the cached value is about
     somebody else and must not be served even for one render. */
  if (userId !== cachedUserId) {
    cachedUserId = userId;
    cached = CLEAR;
    resolved = false;
    inflight = null;
  }

  if (resolved && !force) return cached;
  if (inflight && !force) return inflight;

  inflight = readProfileFlag(userId)
    .then((next) => {
      cached = next;
      resolved = true;
      inflight = null;
      publish();
      return next;
    })
    .catch(() => {
      /* A failed read is not a "no change required" answer. Leave the cache
         unresolved so the next caller retries rather than trusting a wrong
         value — but return CLEAR for this caller, so a dead network does not
         lock anyone out of the app. */
      inflight = null;
      return CLEAR;
    });

  return inflight;
}

/**
 * Called by /change-password the moment a new password is set.
 *
 * Without it the gate would keep redirecting until its next re-read resolved —
 * a user who just did the thing being told to do it again, for a few hundred
 * milliseconds, is exactly the kind of bug that reads as "the app is broken".
 * Optimistic and then verified: the state is cleared immediately and
 * `readForcedPasswordChange(true)` re-reads behind it, so a write that silently
 * did not land still traps the user rather than letting them through.
 */
export function markPasswordChanged(): void {
  cached = CLEAR;
  resolved = true;
  inflight = null;
  publish();
  void readForcedPasswordChange(true);
}

export function useForcedPasswordChange(): ForcedPasswordState & {
  checking: boolean;
  recheck: () => void;
} {
  const [state, setState] = useState<ForcedPasswordState>(resolved ? cached : CLEAR);
  const [checking, setChecking] = useState(!resolved);
  const [tick, setTick] = useState(0);

  const recheck = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    ensureListening();

    /* Subscribed as well as fetching, so a sign-out or a password change that
       happens in another component reaches this one without a re-mount. */
    const onChange = () => {
      setState(cached);
      setChecking(false);
    };
    listeners.add(onChange);

    return () => {
      listeners.delete(onChange);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    void readForcedPasswordChange(tick > 0).then((next) => {
      if (cancelled) return;
      setState(next);
      setChecking(false);
    });

    return () => {
      cancelled = true;
    };
  }, [tick]);

  return { ...state, checking, recheck };
}
