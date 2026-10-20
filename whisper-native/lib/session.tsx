import type { Session, User } from "@supabase/supabase-js";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AppState } from "react-native";
import { router } from "expo-router";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { hydrateAccount, resetAccount } from "./account";
import { registerForPushNotifications, watchPushTokenRefresh } from "./push";
import { enterDeviceSession, releaseDeviceSession } from "./deviceSession";
import { isOnline } from "./net";
import {
  clearMirroredSession,
  mirrorStoredSession,
  readStoredSession,
} from "./sessionRestore";
import { subscribeToAuthChanges, supabase, withAuthTimeout } from "./supabase";
import { activityKey, isInactive } from "./sessionActivity";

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
 * Push registration is here because it must happen exactly once per signed-in
 * user: a screen would re-register on every mount, and the tab bar re-mounts on
 * every tab switch.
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

/** `promise`, or `fallback` after `ms`. The real call is never cancelled: its
 *  result still arrives, it just cannot hold the launch any more. */
function bounded<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    promise.catch(() => fallback),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

export type SessionContextValue = {
  session: Session | null;
  user: User | null;
  userId: string | null;
  loading: boolean;
  /** Marks the app signed out: clears the session and every cached badge. */
  signOut: () => Promise<void>;
  /** Re-registers this device for push — used when the switch is turned back on. */
  refreshPush: () => Promise<void>;
  refreshSession: () => Promise<void>;
};

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  /* The push registration is one-per-user; this is the guard that makes the
     effect idempotent under React's double-invoked effects in development. */
  const [pushedFor, setPushedFor] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let initializing = true;
    const subscription = subscribeToAuthChanges((event, next) => {
      if (cancelled || initializing) return;

      /* AN OFFLINE DEVICE CANNOT KNOW A SESSION WAS REVOKED. supabase-js gives
         up on a refresh it cannot complete and reports the session gone; taken
         at face value, that is a signed-in user thrown back to the login screen
         for the crime of opening the app in a tunnel. While offline the event is
         ignored and the stored session stands — connectivity returning is what
         decides it, and a real revocation is then honoured within one refresh. */
      if (event === "SIGNED_OUT" && !isOnline()) return;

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
      try {
        stored = await readStoredSession();
      } catch (error) {
        console.warn("[session] could not read the stored session", error);
      }
      if (cancelled) return;

      if (stored?.user?.id) {
        const key = activityKey(stored.user.id);
        const previous = await AsyncStorage.getItem(key).catch(() => null);
        if (isInactive(previous)) {
          /* A local decision from a local stamp — this one stands offline. */
          await withAuthTimeout("signOut", () => supabase.auth.signOut({ scope: "local" })).catch(() => null);
          await clearMirroredSession();
          initializing = false;
          if (!cancelled) {
            setSession(null);
            setLoading(false);
          }
          return;
        }
        await AsyncStorage.setItem(key, String(Date.now())).catch(() => null);
        if (cancelled) return;
        setSession(stored);
        setLoading(false);
      }

      /* ---------------------------------------------------------------- *
       * 2. THE NETWORK ANSWER — may improve it, must never remove it.     *
       * ---------------------------------------------------------------- */
      try {
        const result = await bounded(
          withAuthTimeout("getSession", () => supabase.auth.getSession()),
          SESSION_RESTORE_BUDGET_MS,
          null
        );
        if (!result) {
          /* Deliberately not an error: offline, or a refresh that is still in
             flight. The stored session above is already on screen. */
          console.warn("[session] session refresh exceeded its budget — keeping the stored session");
        }
        if (result?.error) console.warn("[session] could not refresh session", result.error);
        const restored = result?.data.session ?? null;
        if (restored?.user?.id) {
          await mirrorStoredSession(restored);
          if (!cancelled) setSession(restored);
        } else if (!stored) {
          /* Nothing on the device and nothing from the server: this is the only
             way to the login screen. */
          if (!cancelled) setSession(null);
        }
      } catch (error) {
        // Storage/network failures are not evidence of three weeks of inactivity.
        console.warn("[session] session refresh failed; keeping the stored session", error);
      } finally {
        initializing = false;
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, []);

  const userId = session?.user?.id ?? null;

  useEffect(() => {
    if (!userId) return;
    let disposed = false;
    const updateActivity = async () => {
      if (AppState.currentState !== "active") return;
      try {
        const key = activityKey(userId);
        const previous = await AsyncStorage.getItem(key);
        if (disposed) return;
        if (isInactive(previous)) {
          await withAuthTimeout("signOut", () => supabase.auth.signOut({ scope: "local" }));
          if (!disposed) setSession(null);
          return;
        }
        await AsyncStorage.setItem(key, String(Date.now()));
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
    const heartbeat = setInterval(() => void updateActivity(), 60 * 60 * 1000);
    return () => {
      disposed = true;
      listener.remove();
      clearInterval(heartbeat);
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
      void enterDeviceSession(userId).catch((error) => {
        console.warn("[session] device session not entered:", error);
      });
      return watchPushTokenRefresh(userId);
    }
    return undefined;
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setPushedFor(null);
      return;
    }
    if (pushedFor === userId) return;

    setPushedFor(userId);
    void registerForPushNotifications(userId).catch((error) => {
      /* A refused permission or an FCM-less build is not a reason to block the
         app. The profile column is what actually gates delivery. */
      console.warn("[session] push registration skipped:", error);
    });
  }, [pushedFor, userId]);

  const signOut = useCallback(async () => {
    /* The device lets go of the account before the session is cleared: the
       token revocation below needs the session, and nothing may be shown for
       this account once it has started to leave. */
    if (userId) {
      try {
        await releaseDeviceSession(userId, { revokeToken: true });
      } catch (error) {
        console.warn("[session] could not release this device:", error);
      }
    }
    /* Local scope: the refresh token on the server is harmless once the device
       has forgotten it, and a failed network call must not trap somebody in an
       account they asked to leave. */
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
    /* The mirror goes with the session: it must never be a way back in for an
       account this device was told to leave. */
    await clearMirroredSession();
    setSession(null);

    /* THEN LEAVE. Setting the session to null is not a navigation: the user was
       left standing inside Settings, the Profile tab or a conversation, looking
       at a shell that no longer has an owner — which is what "logout kept me in
       the app" reports. `dismissTo` pops the whole stack back to the start
       surface rather than pushing another screen onto it, so there is nothing to
       step back into, and the cached rows behind it go with it. A cold
       6-hour-inactivity sign-out takes the same path, which is the point: that
       one is not a user choice and must still not strand them in a dead shell. */
    try {
      router.dismissTo("/" as never);
    } catch {
      router.replace("/" as never);
    }
  }, [userId]);

  const refreshPush = useCallback(async () => {
    if (!userId) return;
    await registerForPushNotifications(userId, { prompt: true });
  }, [userId]);

  const refreshSession = useCallback(async () => {
    try {
      const { data, error } = await withAuthTimeout("getSession", () => supabase.auth.getSession());
      if (error) throw error;
      setSession(data.session ?? null);
    } catch (error) {
      console.warn("[session] could not refresh the local session:", error);
    }
  }, []);

  const value = useMemo(
    () => ({
      session,
      user: session?.user ?? null,
      userId,
      loading,
      signOut,
      refreshPush,
      refreshSession,
    }),
    [loading, refreshPush, refreshSession, session, signOut, userId]
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) throw new Error("useSession must be used inside <SessionProvider>");
  return context;
}

/** The access token, or an empty string — the shape every authed fetch wants. */
export function useAccessToken(): string {
  const { session } = useSession();
  return session?.access_token ?? "";
}
