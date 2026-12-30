import { armForegroundInterval } from "./foregroundInterval";
import { kvSet,kvGetAsync } from "./storage";
import { setLocalAccount } from "./localFirst/account";
import { isDefinitiveAuthFailure } from "./authFailureCore";
import type { Session, User } from "@supabase/supabase-js";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AppState } from "react-native";
import { router } from "expo-router";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { hydrateAccount, resetAccount } from "./account";
import { registerForPushNotifications, watchPushTokenRefresh } from "./push";
import { revokeVoipPushToken, uploadVoipPushToken, watchVoipPushToken } from "./calls/voipPushToken";
import { enterDeviceSession, releaseDeviceSession } from "./deviceSession";
import { isOnline, onForeground, onReconnect } from "./net";
import { startPushRegistrationRetry } from "./pushRegistrationRetry";
import { scheduleIdleTask } from "./idleTask";
import {
  clearMirroredSession,
  forgetStoredSession,
  mirrorStoredSession,
  readStoredSession,
} from "./sessionRestore";
import { subscribeToAuthChanges, supabase, withAuthTimeout } from "./supabase";
import { activityKey } from "./sessionActivity";
import { clearTranscriptMemory } from "./transcriptMemory";

/**
 * Who is signed in.
 *
 * One provider, mounted above the navigator, and the auth state lives here
 * rather than on a screen because *three* things need it at once and they are
 * not on the same screen: the navigator (which picks the stack), the tab bar's
 * badges, and every query in the app.
 *
 * TWO DECISIONS WORTH SPELLING OUT
 *
 *  1. `getSession()` first, `onAuthStateChange` second, and the listener is
 *     registered inside the same effect. Supabase's client persists to
 *     AsyncStorage, so on a cold start there is a real session to find and it is
 *     found synchronously enough to skip the login screen entirely — which is
 *     what makes "open the app and you are already in" work.
 *
 *  2. `TOKEN_REFRESHED` updates only the session value. User-id keyed effects
 *     remain stable, but native API requests that explicitly attach
 *     `session.access_token` must receive the refreshed JWT; retaining the old
 *     token made protected view-once requests fail after backgrounding.
 *
 * Push registration is owned here, rather than by a screen that re-mounts on
 * every tab switch. An initial failure is retried on foreground or reconnect,
 * without an always-running poll or background service.
 */

/**
 * How long a cold start may wait for a NETWORK answer about the session.
 *
 * The session itself no longer waits on this. It is read from the device's own
 * storage first (see `lib/sessionRestore`), so the app knows who is signed in
 * before this budget is even relevant, and offline it opens signed-in and
 * complete.
 *
 * What this budget still governs is the *refresh*: when the stored access token
 * has expired, `supabase.auth.getSession()` first awaits a token exchange, and
 * on a slow or half-broken network that request has no timeout of its own. The
 * old code let that block the launch — and, worse, treated the empty result as
 * "signed out", which is how a signed-in user met a login screen on a plane.
 *
 * Past the budget the *stored* session stands and the refresh lands late through
 * `onAuthStateChange`. Only a device with no stored session at all is signed
 * out.
 */
const SESSION_RESTORE_BUDGET_MS = 3_500;

/**
 * Whether an auth failure is the NETWORK'S fault rather than the server's
 * verdict. A retryable failure (dead radio, DNS, our own request budget) must
 * never end a session — an offline device cannot know a session was revoked.
 * Only an explicit server token/session rejection ends the saved session;
 * unknown failures remain inconclusive. A confirmed revocation must still
 * be honored to avoid a ghost state: cached name and photo, every query 401,
 * "sign in" behind every action.
 */
function isRetryableAuthFailure(error: unknown): boolean {
  if (!error) return false;
  const status = Number((error as { status?: unknown }).status);
  if (status === 408 || status === 429 || status >= 500) return true;
  const name = String((error as { name?: string }).name ?? "");
  if (name === "AuthRetryableFetchError" || name === "AuthUnknownError") return true;
  const message = String((error as { message?: unknown }).message ?? error);
  return /timed? ?out|failed to fetch|network|socket|econn|enotfound|abort/i.test(message);
}

export type SessionContextValue = {
  session: Session | null;
  user: User | null;
  userId: string | null;
  loading: boolean;
  /** Marks the app signed out: clears the session and every cached badge. */
  signOut: () => Promise<void>;
  /** Re-registers this device for push; false means it was not registered. */
  refreshPush: () => Promise<boolean>;
  refreshSession: () => Promise<void>;
};

const SessionContext = createContext<SessionContextValue | null>(null);

/**
 * Split contexts (phase 4): a token refresh mints a new session object,
 * and with one context every consumer (~60, all mounted tabs included)
 * re-rendered even though only a handful read the token. Identity
 * consumers subscribe to the identity context, whose value changes only
 * when who-is-signed-in actually changes; `useSession` merges both for
 * the consumers that genuinely need the session/token.
 */
export type SessionIdentity = Omit<SessionContextValue, "session">;
const SessionIdentityContext = createContext<SessionIdentity | null>(null);
const SessionTokenContext = createContext<{ session: Session | null } | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [session, setSessionState] = useState<Session | null>(null);
  const setSession = useCallback((next: Session | null) => {
    setLocalAccount(next?.user?.id ?? null);
    /* Bail on identity-equal sessions: TOKEN_REFRESHED/foreground paths
       mint a fresh object for the same user+token, and every useSession
       consumer (53 files, all mounted tabs) re-rendered for nothing. */
    setSessionState((previous) =>
      previous?.user?.id === next?.user?.id &&
      previous?.access_token === next?.access_token
        ? previous
        : next
    );
  }, []);
  const [loading, setLoading] = useState(true);
  const explicitSignOut = useRef(false);
  const authGeneration = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let initializing = true;
    let verifyingSignOut = false;
    let restoreBudgetTimer: ReturnType<typeof setTimeout> | undefined;
    const subscription = subscribeToAuthChanges((event, next) => {
      if (cancelled || initializing) return;

      // SDK events carry no rejection reason; online state alone is not proof.
      if (event === "SIGNED_OUT" && !explicitSignOut.current) {
        if (verifyingSignOut) return;
        verifyingSignOut = true;
        const generation = authGeneration.current;
        // Leave Supabase's callback/lock before calling another auth method.
        setTimeout(() => {
          void (async () => {
            try {
              const stored = await readStoredSession();
              if (cancelled || explicitSignOut.current || generation !== authGeneration.current || !stored) return;
              const result = await withAuthTimeout("verify saved session", () => supabase.auth.setSession({
                access_token: stored.access_token, refresh_token: stored.refresh_token,
              }));
              if (cancelled || explicitSignOut.current || generation !== authGeneration.current) return;
              if (result.data.session?.user?.id) {
                setSession(result.data.session);
                await mirrorStoredSession(result.data.session);
              } else if (isDefinitiveAuthFailure(result.error)) {
                await forgetStoredSession();
                if (!cancelled && generation === authGeneration.current) setSession(null);
              }
            } catch {
              // Inconclusive storage/network failures preserve sign-in.
            } finally { verifyingSignOut = false; }
          })();
        }, 0);
        return;
      }
      if (event === "SIGNED_OUT") void forgetStoredSession();
      if (event === "SIGNED_IN") { kvSet("whisper-explicit-logout","0"); explicitSignOut.current = false; authGeneration.current += 1; }

      if (event === "TOKEN_REFRESHED") {
        setSession(next ?? null);
        void mirrorStoredSession(next ?? null);
        return;
      }
      setSession(next ?? null);
      if (event === "SIGNED_IN") void mirrorStoredSession(next ?? null);
      setLoading(false);
      if (event === "SIGNED_IN" && next?.user?.id) {
        void AsyncStorage.setItem(activityKey(next.user.id), String(Date.now())).catch((error) =>
          console.warn("[session] could not save activity", error)
        );
      }
    });

    void (async () => {
      /* ---------------------------------------------------------------- *
       * 1. THE DEVICE'S OWN SESSION — local, immediate, network-free.     *
       *                                                                   *
       * This is the step that makes an offline launch work: the app knows *
       * who is signed in from storage alone, so the shell, the tabs and   *
       * every cached screen can open while the radio is down.             *
       * ---------------------------------------------------------------- */
      let stored: Session | null = null;
      /* The logout marker and the stored session read in parallel — neither
         waits on the other, and readStoredSession honours the marker itself,
         so a logged-out device still gets no session back. */
      const [explicitLogout, storedResult] = await Promise.all([
        /* A marker read that FAILS is not a "0": adopting the stored session
           anyway could resurrect an account this device was told to leave.
           The throw lands in the outer catch, which releases the loading
           gate without erasing anything. */
        kvGetAsync("whisper-explicit-logout"),
        readStoredSession().catch((error) => {
          console.warn("[session] could not read the stored session", error);
          return null;
        }),
      ]);
      if(explicitLogout==="1"){explicitSignOut.current=true;initializing=false;setSession(null);setLoading(false);return;}
      stored = storedResult;
      if (cancelled) return;

      if (stored?.user?.id) {
        const key = activityKey(stored.user.id);
        // Activity bookkeeping is not part of restoring the local account.
        void AsyncStorage.setItem(key, String(Date.now())).catch(() =>
          console.warn("[session] Could not save launch activity.")
        );
        if (cancelled) return;
        setSession(stored);
        setLoading(false);
      } else {
        /* LOGGED OUT OPENS IMMEDIATELY. No stored session means the welcome
           page is the destination; it must not wait on the network
           getSession() below (up to the 3.5s restore budget on a slow
           radio). The network answer still lands through settle() /
           onAuthStateChange and flips a late-discovered session into the
           app — it just never gates the first frame. */
        setLoading(false);
      }

      /* ---------------------------------------------------------------- *
       * 2. THE NETWORK ANSWER — may improve the stored session, and may   *
       *    remove it ONLY when the SERVER says it is dead.                *
       *                                                                   *
       * Three outcomes, three behaviours — conflating them is the ghost:  *
       *   live session   → adopt it (and refresh the mirror);             *
       *   transport fail → keep the stored session, decide on next resume;*
       *   server verdict → the refresh token is invalid/rotated: forget   *
       *                  every local copy and show the login screen.      *
       * A fourth case: supabase-js holds NOTHING (crash between adapter   *
       * writes, lost hot store) while the device copy exists — that copy  *
       * gets one revival attempt through `setSession` before it is either *
       * adopted or proven dead. The old code parked the stored session on *
       * screen forever in exactly these cases: cached name and photo,     *
       * every query 401 on the stale JWT, "sign in" behind every action.  *
       * ---------------------------------------------------------------- */
      type AuthAnswer =
        | { kind: "result"; result: Awaited<ReturnType<typeof supabase.auth.getSession>> }
        | { kind: "failure"; error: unknown };

      const restoreGeneration = authGeneration.current;
      const declareSessionDead = async (verdict: unknown): Promise<void> => {
        if (cancelled || authGeneration.current !== restoreGeneration) return;
        explicitSignOut.current = true;
        authGeneration.current += 1;
        setLocalAccount(null);
        kvSet("whisper-explicit-logout","1");
        console.warn("[session] server rejected the stored session — signing out cleanly", verdict);
        await withAuthTimeout("signOut", () => supabase.auth.signOut({ scope: "local" })).catch(() => null);
        await forgetStoredSession();
        if (!cancelled) {
          setSession(null);
          setLoading(false);
        }
      };

      const settle = async (answer: AuthAnswer): Promise<void> => {
        if (cancelled || authGeneration.current !== restoreGeneration) return;
        if (answer.kind === "failure") {
          // Our own budget or the radio: not evidence about the session.
          console.warn("[session] session refresh failed; keeping the stored session", answer.error);
          return;
        }
        const { data, error } = answer.result;
        const live = data.session ?? null;
        if (live?.user?.id) {
          await mirrorStoredSession(live);
          if (!cancelled && authGeneration.current === restoreGeneration && !explicitSignOut.current) setSession(live);
          return;
        }
        if (isRetryableAuthFailure(error)) {
          console.warn("[session] auth unreachable; keeping the stored session", error);
          return;
        }
        if (isDefinitiveAuthFailure(error)) {
          await declareSessionDead(error);
          return;
        }
        /* No session and no error: supabase-js's own storage came up empty.
           Try the device's copy against the server before trusting or
           dropping it — a valid refresh token there means a full revival. */
        if (stored?.access_token && stored?.refresh_token) {
          try {
            const revived = await withAuthTimeout("setSession", () =>
              supabase.auth.setSession({
                access_token: stored.access_token,
                refresh_token: stored.refresh_token,
              })
            );
            if (cancelled || authGeneration.current !== restoreGeneration || explicitSignOut.current) return;
            if (revived.data.session?.user?.id) {
              await mirrorStoredSession(revived.data.session);
              if (!cancelled && authGeneration.current === restoreGeneration && !explicitSignOut.current) setSession(revived.data.session);
              return;
            }
            if (isDefinitiveAuthFailure(revived.error)) {
              await declareSessionDead(revived.error);
              return;
            }
            console.warn("[session] stored session revival inconclusive; keeping it for now", revived.error);
          } catch (revivalError) {
            if (isDefinitiveAuthFailure(revivalError)) {
              await declareSessionDead(revivalError);
              return;
            }
            console.warn("[session] stored session revival unreachable; keeping it for now", revivalError);
          }
          return;
        }
        /* Nothing on the device and nothing from the server: the only way to
           the login screen. */
        if (!cancelled) setSession(null);
      };

      const pending: Promise<AuthAnswer> = withAuthTimeout("getSession", () => supabase.auth.getSession())
        .then((result) => ({ kind: "result" as const, result }))
        .catch((error) => ({ kind: "failure" as const, error }));

      try {
        const raced = await Promise.race([
          pending,
          new Promise<null>((resolve) => { restoreBudgetTimer = setTimeout(() => resolve(null), SESSION_RESTORE_BUDGET_MS); }),
        ]);
        if (raced) {
          await settle(raced);
        } else {
          /* Deliberately not an error: offline, or a refresh that is still in
             flight. The stored session above is already on screen — and the
             real answer, whenever it lands, is still applied. */
          console.warn("[session] session refresh exceeded its budget — keeping the stored session");
          void pending.then((late) => settle(late)).catch(() => undefined);
        }
      } catch (error) {
        // Storage/network failures are not evidence that an account was signed out.
        console.warn("[session] session refresh failed; keeping the stored session", error);
      } finally {
        if (restoreBudgetTimer !== undefined) clearTimeout(restoreBudgetTimer);
        initializing = false;
        if (!cancelled) setLoading(false);
      }
    })().catch(() => {
      // Even a failed initial logout-marker read must release the loading
      // gate. Never erase saved credentials because storage is unavailable.
      console.warn("[session] Local session initialization unavailable.");
      initializing = false;
      if (!cancelled) setLoading(false);
    });

    return () => {
      cancelled = true;
      if (restoreBudgetTimer !== undefined) clearTimeout(restoreBudgetTimer);
      subscription.unsubscribe();
    };
  }, []);

  const userId = session?.user?.id ?? null;

  useEffect(() => {
    if (!userId) return;
    let disposed = false;
    const updateActivity = async () => {
      const generation = authGeneration.current;
      if (AppState.currentState !== "active") return;
      try {
        const key = activityKey(userId);
        if (disposed) return;
        await AsyncStorage.setItem(key, String(Date.now()));
        /* THEN MAKE THE SESSION CURRENT. A phone app spends hours backgrounded
           with the refresh timer suspended; the token in React state can be
           long expired by the time the app resumes, and every screen that
           attaches `session.access_token` by hand would 401 — reads coming
           back empty (0 friends, no conversations, no badge) while the shell
           still looks signed in. `getSession()` refreshes only when the token
           is actually near expiry, so on a warm resume this is a local read. */
        if (!isOnline()) return;
        const { data } = await withAuthTimeout("getSession", () => supabase.auth.getSession());
        if (disposed || explicitSignOut.current || generation !== authGeneration.current) return;
        let fresh = data.session ?? null;
        if (!fresh && !disposed && !explicitSignOut.current) {
          const stored = await readStoredSession();
          if (stored && !disposed && !explicitSignOut.current) {
            const recovered = await withAuthTimeout("recover reconnect session", () => supabase.auth.setSession({
              access_token: stored.access_token, refresh_token: stored.refresh_token,
            }));
            if (disposed || explicitSignOut.current || generation !== authGeneration.current) return;
            fresh = recovered.data.session ?? null;
            if (!disposed && isDefinitiveAuthFailure(recovered.error)) {
              explicitSignOut.current = true;
              authGeneration.current += 1;
              await forgetStoredSession();
              if (!disposed) setSession(null);
            }
          }
        }
        if (fresh?.user?.id && !disposed && !explicitSignOut.current) {
          setSession(fresh);
          void mirrorStoredSession(fresh);
        }
      } catch (error) {
        // Never sign out because local storage or a network request failed.
        console.warn("[session] activity tracking unavailable", error);
      }
    };
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void updateActivity();
      else if (state === "background") {
        void AsyncStorage.setItem(activityKey(userId), String(Date.now())).catch((error) =>
          console.warn("[session] could not save background activity", error)
        );
      }
    });
    /* Hourly activity heartbeat, foreground-only. A background hour that still
       stamped activity was also a background hour that told the server "this
       user is here" — wrong, and it woke the radio to say it. */
    const disarmHeartbeat = armForegroundInterval(() => updateActivity(), 60 * 60 * 1000);
    return () => {
      disposed = true;
      listener.remove();
      disarmHeartbeat();
    };
  }, [userId]);

  /* THE ACCOUNT IS WARM BEFORE ANY SCREEN ASKS FOR IT.
     *
     * Identity, the verified badge and the coin balance were only hydrated by
     * whichever component happened to mount first (the feed hero, the drawer,
     * the profile header). Opening the drawer from a cold start therefore
     * painted the frame the store did not have yet — an empty handle, no badge,
     * no balance — and corrected itself a moment later. Starting the store here,
     * with the session, means the first screen that reads it already has the
     * cached answer and reconciles in the background. */
  useEffect(() => {
    if (userId) void hydrateAccount(userId);
    else resetAccount();
  }, [userId]);

  /* The device's side of the account, for every way it can change — including
     the auth layer ending a session without `signOut` being called. Signing in
     opens the presentation gate and the queue for this account; a token rotation
     is registered for it; leaving the account releases whatever it left behind. */
  const previousUserRef = useRef<string | null>(null);
  useEffect(() => {
    const previous = previousUserRef.current;
    previousUserRef.current = userId;
    /* Released before entered: the device session queues transitions in order,
       so an account switch never leaves the previous account's gate open. */
    if (previous && previous !== userId) {
      void releaseDeviceSession(previous, { revokeToken: false }).catch((error) => {
        console.warn("[session] device not released:", error);
      });
    }
    if (userId) {
      /* Entering the device session (push-presentation gate, outbox/intent
         ownership) is not first-frame work: idle-defer it (bounded at 1s).
         Release above stays immediate — leaving an account must never wait.
         If the account changes again before the idle slot, the cleanup
         cancels the entry so a stale account is never entered. */
      const idle = scheduleIdleTask(() => {
        void enterDeviceSession(userId).catch((error) => {
          console.warn("[session] device session not entered:", error);
        });
      });
      const stopWatch = watchPushTokenRefresh(userId);
      /* PushKit rotation, once the native bridge exists; no-op until then. */
      const stopVoipWatch = watchVoipPushToken(userId);
      return () => {
        idle.cancel();
        stopWatch();
        stopVoipWatch();
      };
    }
    return undefined;
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    /* Push registration is not first-frame work: it reads permissions, asks
       the OS for a token and writes it to the server, none of which the
       first paint waits on. Deferring the whole retry machine to the first
       idle slot (bounded at 1s by scheduleIdleTask) keeps that chain off
       the launch path; a token that rotates in that second is still caught
       by watchPushTokenRefresh above, and the prompt path (refreshPush)
       stays immediate because it is a user action. */
    let stop: (() => void) | null = null;
    const idle = scheduleIdleTask(() => {
      stop = startPushRegistrationRetry({
        register: () => {
          /* VoIP token rides the same idle registration slot; guarded
             no-op on Android / pre-bridge binaries / unapplied migration. */
          void uploadVoipPushToken(userId).catch(() => {});
          return registerForPushNotifications(userId);
        },
        canRetry: () => AppState.currentState === "active" && isOnline(),
        onForeground,
        onReconnect,
      });
    });
    return () => {
      idle.cancel();
      stop?.();
    };
  }, [userId]);

  const signOut = useCallback(async () => {
    /* LEAVE FIRST, CLEAN UP BEHIND THE WELCOME PAGE.
     *
     * The old order nulled the session, then ran the device-token release and
     * the auth sign-out serially on the network (seconds on a slow radio, up
     * to the auth timeout), and only then navigated — so the user stood in a
     * signed-out tab shell for the whole cleanup, and the final
     * `dismissTo("/")` could push the start surface ON TOP of that shell
     * (whenever `/` was not already in the stack, e.g. a cold start that
     * redirected straight into the tabs), leaving Back a route back into it.
     *
     * Now the frame the user taps Sign out is the frame they leave: marker,
     * transcript wipe and session null are synchronous, the whole stack is
     * dismissed and its root replaced with the welcome page, so there is no
     * signed-out shell underneath and Back has nothing to re-enter. The
     * RootShell signed-out gate (app/_layout.tsx) is the second lock for any
     * path that ends a session without coming through here. Cleanup then runs
     * in the background, in its original order — device release (token
     * revocation needs the auth session) before the auth sign-out — and is
     * generation-guarded: if a new account signs in while it is still
     * running, the destructive auth/mirror steps are skipped rather than
     * signing the new account out from under itself. */
    explicitSignOut.current = true;
    authGeneration.current += 1;
    const generation = authGeneration.current;
    kvSet("whisper-explicit-logout","1");
    /* The RAM transcript snapshot holds message text: it must not survive
       into the signed-out surface or the next account on this phone. */
    clearTranscriptMemory();
    setSession(null);
    try {
      if (typeof router.canDismiss === "function" && router.canDismiss()) router.dismissAll();
    } catch { /* a stack that cannot dismiss is still replaced below */ }
    try {
      router.replace("/(auth)/onboarding" as never);
    } catch {
      try { router.replace("/" as never); } catch { /* gate in RootShell retries */ }
    }

    void (async () => {
      if (userId) {
        try {
          /* Revoke the VoIP token while the auth session still exists;
             best-effort, never blocks leaving. */
          await revokeVoipPushToken(userId).catch(() => {});
          await releaseDeviceSession(userId, { revokeToken: true });
        } catch (error) {
          console.warn("[session] could not release this device:", error);
        }
      }
      /* A new sign-in supersedes this cleanup: its session and mirror are
         not this sign-out's to clear. */
      if (generation !== authGeneration.current) return;
      /* Local scope: the refresh token on the server is harmless once the
         device has forgotten it, and a failed network call must not trap
         somebody in an account they asked to leave. */
      try {
        const { error } = await withAuthTimeout("signOut", () => supabase.auth.signOut({ scope: "local" }));
        if (error) console.warn("[session] Supabase could not clear the local session:", error);
      } catch (error) {
        console.warn("[session] Supabase could not clear the local session:", error);
      }
      if (userId) {
        try {
          await AsyncStorage.removeItem(activityKey(userId));
        } catch (error) {
          console.warn("[session] could not clear account activity:", error);
        }
      }
      if (generation !== authGeneration.current) return;
      /* The mirror goes with the session: it must never be a way back in for
         an account this device was told to leave. */
      await clearMirroredSession();
    })();
  }, [userId]);

  const refreshPush = useCallback(async () => {
    if (!userId) return false;
    return Boolean(await registerForPushNotifications(userId, { prompt: true }));
  }, [userId]);

  const refreshSession = useCallback(async () => {
    const generation = authGeneration.current;
    try {
      const { data, error } = await withAuthTimeout("getSession", () => supabase.auth.getSession());
      if (error) throw error;
      // A refresh started by the old account must never sign it back in after
      // logout, nor replace a newly established account on late completion.
      if (explicitSignOut.current || generation !== authGeneration.current) return;
      /* Adopt a live session; never null the state on an empty answer — an
         empty `getSession` while a stored session exists is either a
         transport gap (the SIGNED_OUT verdict path handles the real death)
         or a hot-store miss the next cold start revives. Nulling here would
         strand a signed-in shell mid-use. */
      const fresh = data.session ?? null;
      if (fresh?.user?.id) {
        setSession(fresh);
        void mirrorStoredSession(fresh);
      }
    } catch (error) {
      console.warn("[session] could not refresh the local session:", error);
    }
  }, []);

  /* Stabilize the user object across token refreshes: supabase mints a
     fresh user per session object, but identity only changes when the
     account or its profile fields do. */
  const stableUserRef = useRef<User | null>(null);
  const rawUser = session?.user ?? null;
  if (
    !rawUser ||
    !stableUserRef.current ||
    stableUserRef.current.id !== rawUser.id ||
    stableUserRef.current.email !== rawUser.email ||
    stableUserRef.current.updated_at !== rawUser.updated_at
  ) {
    stableUserRef.current = rawUser;
  }
  const user = stableUserRef.current;

  const identity = useMemo<SessionIdentity>(
    () => ({ user, userId, loading, signOut, refreshPush, refreshSession }),
    [loading, refreshPush, refreshSession, signOut, user, userId]
  );
  const token = useMemo(() => ({ session }), [session]);
  const value = useMemo<SessionContextValue>(
    () => ({ session, ...identity }),
    [identity, session]
  );

  return (
    <SessionIdentityContext.Provider value={identity}>
      <SessionTokenContext.Provider value={token}>
        <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
      </SessionTokenContext.Provider>
    </SessionIdentityContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) throw new Error("useSession must be used inside <SessionProvider>");
  return context;
}

/** Identity only — does not re-render on token refresh. */
export function useSessionIdentity(): SessionIdentity {
  const context = useContext(SessionIdentityContext);
  if (!context) throw new Error("useSessionIdentity must be used inside <SessionProvider>");
  return context;
}

/** The signed-in user id (or null) — the common case, refresh-proof. */
export function useUserId(): string | null {
  return useSessionIdentity().userId;
}

/** The access token, or an empty string — the shape every authed fetch wants. */
export function useAccessToken(): string {
  const context = useContext(SessionTokenContext);
  if (!context) throw new Error("useAccessToken must be used inside <SessionProvider>");
  return context.session?.access_token ?? "";
}


