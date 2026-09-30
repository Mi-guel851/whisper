import type { Session, User } from "@supabase/supabase-js";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AppState } from "react-native";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { registerForPushNotifications } from "./push";
import { supabase } from "./supabase";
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
 *  2. The listener ignores `TOKEN_REFRESHED`. A refreshed token is the same user
 *     with a newer string; treating it as a state change re-runs every effect
 *     that depends on `session`, which on this app means the badges, the push
 *     registration and every screen's first query — every hour, for no reason.
 *     `refreshSession` covers the one case that genuinely needs the new token.
 *
 * Push registration is here because it must happen exactly once per signed-in
 * user: a screen would re-register on every mount, and the tab bar re-mounts on
 * every tab switch.
 */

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
    const { data: subscription } = supabase.auth.onAuthStateChange((event, next) => {
      if (cancelled || initializing || event === "TOKEN_REFRESHED") return;
      setSession(next ?? null);
      setLoading(false);
      if (event === "SIGNED_IN" && next?.user?.id) {
        void AsyncStorage.setItem(activityKey(next.user.id), String(Date.now())).catch((error) =>
          console.warn("[session] could not save activity", error)
        );
      }
    });

    void (async () => {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) console.warn("[session] could not restore session", error);
        const restored = data.session;
        if (restored?.user?.id) {
          const key = activityKey(restored.user.id);
          const previous = await AsyncStorage.getItem(key);
          if (isInactive(previous)) {
            await supabase.auth.signOut({ scope: "local" });
            if (!cancelled) setSession(null);
          } else {
            await AsyncStorage.setItem(key, String(Date.now()));
            if (!cancelled) setSession(restored);
          }
        } else if (!cancelled) setSession(null);
      } catch (error) {
        // Storage/network failures are not evidence of three weeks of inactivity.
        console.warn("[session] session restoration failed", error);
      } finally {
        initializing = false;
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      subscription.subscription.unsubscribe();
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
          await supabase.auth.signOut({ scope: "local" });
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
    /* Local scope: the refresh token on the server is harmless once the device
       has forgotten it, and a failed network call must not trap somebody in an
       account they asked to leave. */
    await supabase.auth.signOut({ scope: "local" });
    if (userId) await AsyncStorage.removeItem(activityKey(userId));
    setSession(null);
  }, [userId]);

  const refreshPush = useCallback(async () => {
    if (!userId) return;
    await registerForPushNotifications(userId);
  }, [userId]);

  const refreshSession = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    setSession(data.session ?? null);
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
