import { AppState } from "react-native";
import type { RealtimeChannel } from "@supabase/supabase-js";

import { subscribeToAuthChanges, supabase } from "./supabase";
import { GLOBAL_PRESENCE_TOPIC } from "./presenceTopicCore";

/**
 * Global presence — the native port of the web app's
 * `lib/realtime/presence.ts`.
 *
 * One shared realtime channel (`whisper-presence`); everyone tracks
 * `{ online_at }`, and subscribers get the id list on every sync. The DM list
 * and the friends screen both read this, which is why it is a singleton: two
 * channels tracking the same user would each double the traffic and neither
 * would agree.
 *
 * The web's repair loop is carried whole: listener-first subscribe (a channel
 * rebuild still reaches dots registered before the handshake), exponential
 * retry 1s→30s, a 25s re-affirm that re-tracks (an automatic rejoin does not
 * carry the old payload — without it we would watch everyone while being
 * invisible ourselves), and a throttled `profiles.last_active_at` stamp. The
 * browser's `online`/`visibilitychange` repair triggers become this
 * platform's AppState "active".
 *
 * THE LIFECYCLE RULE (2026-10-06)
 *
 * Presence is the one piece of realtime state with an owner, and the owner is
 * the signed-in account — so this manager owns the whole life of the channel,
 * not just its repair:
 *
 *   • signing out DISCONNECTS. Every sign-out in the app goes through
 *     `supabase.auth.signOut`, so the binding below catches all of them
 *     (settings, inactivity, a ban). Without it the channel kept the departed
 *     user marked online for every other client until the socket died.
 *   • a different account on the same device REBUILDS. The presence key is
 *     fixed when the channel is created, so a live channel would announce the
 *     previous user forever and never announce the new one: the new user's dots
 *     would never light, and the old user's face would stay lit on friends'
 *     phones. Rebuilding is the only correct answer.
 */

export type PresenceUser = { id: string };

/* Global topic until the coordinated scoped-presence rollout flips
   SCOPED_PRESENCE_ENABLED (lib/presenceTopicCore.ts). */
const CHANNEL_TOPIC = GLOBAL_PRESENCE_TOPIC;
const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 30_000;
const REAFFIRM_MS = 25_000;
const ACTIVITY_STAMP_MIN_MS = 10 * 60_000;

let lastActivityStampAt = 0;

function stampActivity(userId: string) {
  const now = Date.now();
  if (now - lastActivityStampAt < ACTIVITY_STAMP_MIN_MS) return;
  lastActivityStampAt = now;
  /* Promise.resolve around the builder: PostgREST's builder thenables resolve
     to a `PromiseLike`, and `.catch` only exists on real Promises. */
  void Promise.resolve(
    supabase
      .from("profiles")
      .update({ last_active_at: new Date(now).toISOString() })
      .eq("id", userId)
  ).then(({ error }) => {
    if (error) {
      /* RLS not updated for the column, or a legacy schema — reset the
         throttle so the next attempt gets a fresh try. */
      lastActivityStampAt = 0;
    }
  }).catch((error) => {
    lastActivityStampAt = 0;
    console.warn("[presence] could not stamp activity:", error);
  });
}

type InterestListener = {
  getIds: () => Iterable<string>;
  listener: (online: ReadonlySet<string>) => void;
  last: ReadonlySet<string> | null;
};

class PresenceManager {
  private channel: RealtimeChannel | null = null;
  private listeners = new Set<(users: PresenceUser[]) => void>();
  private interestListeners = new Set<InterestListener>();
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  private users: PresenceUser[] = [];
  private userId: string | null = null;
  private live = false;
  private opening: Promise<void> | null = null;
  private attempts = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private reaffirmTimer: ReturnType<typeof setInterval> | null = null;
  private appStateSub: { remove(): void } | null = null;
  private authSub: { unsubscribe(): void } | null = null;
  private closing: Promise<void> | null = null;
  /** Whether this device is currently announced via track(). Backgrounding
      untracks (below), so "live channel" and "announced" are distinct. */
  private tracked = false;

  async connect(userId: string) {
    this.bindToAppState();
    this.bindToAuth();
    /* A different account than the one this channel announces (or a fresh
       sign-in after a sign-out): the key was fixed at channel creation, so the
       old socket can only be repaired by replacing it. */
    if (this.userId !== userId && (this.channel || this.live)) {
      await this.disconnect();
    }
    this.userId = userId;
    if (this.live && this.channel) return;
    if (this.opening) {
      await this.opening;
      return;
    }
    this.opening = this.open();
    try {
      await this.opening;
    } finally {
      this.opening = null;
    }
  }

  /** Snapshot of the current online ids, without subscribing. */
  currentIds(): string[] {
    return this.users.map((user) => user.id);
  }

  subscribe(listener: (users: PresenceUser[]) => void): () => void {
    this.listeners.add(listener);
    listener(this.users);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Interest-scoped subscription (phase 4): the listener is called only
   * when the online subset of the ids it cares about actually changes,
   * with that subset. The global channel syncs the whole roster on every
   * join/leave anywhere in the product; before this, every subscriber
   * (inbox, friends, discover, conversation header, people rail)
   * reconciled on every stranger's arrival. `getIds` is read at emit
   * time, so a changing roster (inbox rows) needs no resubscription.
   *
   * The topic itself stays global: web and native share
   * `whisper-presence`, so scoping the wire needs a coordinated
   * server+web rollout (migration 202612310002 prepares the RLS for
   * per-user presence topics; the client fallback is this channel).
   */
  subscribeInterest(
    getIds: () => Iterable<string>,
    listener: (online: ReadonlySet<string>) => void
  ): () => void {
    const entry: InterestListener = { getIds, listener, last: null };
    this.interestListeners.add(entry);
    this.notifyInterest(entry, true);
    return () => {
      this.interestListeners.delete(entry);
    };
  }

  private notifyInterest(entry: InterestListener, force = false) {
    const online = new Set(this.users.map((user) => user.id));
    const subset = new Set<string>();
    for (const id of entry.getIds()) if (online.has(id)) subset.add(id);
    const last = entry.last;
    if (
      !force && last &&
      last.size === subset.size &&
      [...subset].every((id) => last.has(id))
    ) return;
    entry.last = subset;
    entry.listener(subset);
  }

  private emit(immediate = false) {
    /* Coalesce sync bursts: a reconnect replays the roster as many syncs,
       and each used to reconcile every subscriber. One trailing emit per
       200ms window carries the same final state; disconnect passes
       immediate so dots go dark on sign-out without delay. */
    if (!immediate) {
      if (this.emitTimer) return;
      this.emitTimer = setTimeout(() => {
        this.emitTimer = null;
        this.emit(true);
      }, 200);
      return;
    }
    if (this.emitTimer) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    for (const listener of [...this.listeners]) listener(this.users);
    for (const entry of [...this.interestListeners]) this.notifyInterest(entry);
  }

  /** The web binds repairs to `online` + `visibilitychange`; the app's
      equivalent is coming back to the foreground. */
  private bindToAppState() {
    if (this.appStateSub) return;
    this.appStateSub = AppState.addEventListener("change", (state) => {
      /* Backgrounded is not online: untrack so friends' dots go dark now,
         not whenever the OS eventually kills the socket. The channel stays
         joined (cheap, and its sync keeps our own list warm); only the
         announcement is withdrawn. `inactive` is ignored — it is the iOS
         app-switcher transient, and untracking on it would flap every dot
         for a cancelled swipe. */
      if (state === "background") {
        if (this.channel && this.tracked) {
          this.tracked = false;
          void Promise.resolve(this.channel.untrack()).catch(() => {});
        }
        return;
      }
      if (state !== "active" || !this.userId) return;
      if (this.live && this.channel) {
        if (!this.tracked) void this.retrack(this.channel, this.userId);
        return;
      }
      void this.connect(this.userId).catch((error) => {
        console.warn("[presence] could not reconnect after foregrounding:", error);
      });
    });
  }

  /** Sign-out is a lifecycle event, not a screen leaving: see the class
      comment. Bound once, from the first `connect`. */
  private bindToAuth() {
    if (this.authSub) return;
    this.authSub = subscribeToAuthChanges((event) => {
      if (event === "SIGNED_OUT") {
        void this.disconnect().catch((error) => console.warn("[presence] sign-out cleanup failed:", error));
      }
    });
  }

  /** Stops announcing this device and empties every subscriber's list, so the
      dots go dark immediately rather than at the next sync. */
  async disconnect(): Promise<void> {
    this.userId = null;
    this.live = false;
    this.attempts = 0;
    this.clearRetry();
    this.stopReaffirming();
    await this.close();
    if (this.users.length > 0) {
      this.users = [];
      this.emit(true);
    }
  }

  /** Announce this device, unless it backgrounded while the track was in
      flight — in which case withdraw again immediately rather than leaving
      a ghost dot behind the app switcher. */
  private async retrack(channel: RealtimeChannel, userId: string): Promise<void> {
    await channel.track({ online_at: new Date().toISOString() });
    if (this.channel !== channel || this.userId !== userId) return;
    if (AppState.currentState === "background") {
      this.tracked = false;
      await Promise.resolve(channel.untrack()).catch(() => {});
      return;
    }
    this.tracked = true;
  }

  /** Removes the channel and waits for the leave to reach the server, which is
      also what removes it from the client's channel list (see `open`). */
  private async close(): Promise<void> {
    /* Serialise first: two callers — a disconnect and the rebuild that follows
       it — must not both take the channel, and a second close must not return
       while the first leave is still in flight. */
    if (this.closing) await this.closing;
    const channel = this.channel;
    this.channel = null;
    this.tracked = false;
    if (!channel) return;
    this.closing = (async () => {
      try {
        await supabase.removeChannel(channel);
      } catch (error) {
        console.warn("[presence] could not remove the channel", error);
      } finally {
        this.closing = null;
      }
    })();
    await this.closing;
  }

  private async open(): Promise<void> {
    const userId = this.userId;
    if (!userId) return;

    /* A rebuild creates a second channel on this fixed topic, and realtime-js
       dedupes channels by topic: so long as any predecessor still sits in the
       client's channel list, `channel(whisper-presence)` returns that
       already-joined channel and the `.on("presence")` below throws. The
       predecessor leaves the list when its adapter closes — which is exactly
       what removeChannel awaits. */
    /* realtime-js dedupes by topic: opening `whisper-presence` while the
       previous leave is still clearing returns the *old*, already-joined
       channel and the `.on("presence")` below throws. So a rebuild waits for
       any in-flight removal, then for a channel that is still attached. */
    if (this.closing) await this.closing;
    if (this.channel) await this.close();

    await new Promise<void>((settle) => {
      const channel = supabase.channel(CHANNEL_TOPIC, { config: { presence: { key: userId } } });

      channel
        .on("presence", { event: "sync" }, () => {
          const state = channel.presenceState() as Record<string, { online_at?: string }[]>;
          const ids = Object.keys(state);
          /* Sync fires far more often than membership changes. Reusing the
             array (and skipping the emit) when the id set is unchanged keeps
             every subscriber — inbox, friends, discover, conversation —
             from re-rendering on a no-op presence heartbeat. */
          if (ids.length === this.users.length && ids.every((id, i) => this.users[i]?.id === id)) return;
          this.users = ids.map((id) => ({ id }));
          this.emit();
        })
        .subscribe(async (status) => {
          if (status === "SUBSCRIBED") {
            this.live = true;
            this.attempts = 0;
            this.clearRetry();
            /* Re-track on every SUBSCRIBED — see the class comment. */
            try {
              await this.retrack(channel, userId);
            } catch {
              this.live = false;
              this.scheduleRetry();
              settle();
              return;
            }
            stampActivity(userId);
            this.startReaffirming();
            settle();
            return;
          }
          if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            this.live = false;
            this.tracked = false;
            this.stopReaffirming();
            /* Resolve rather than reject: recovery is this class's problem. */
            settle();
            this.scheduleRetry();
          }
        });

      this.channel = channel;
    });
  }

  private scheduleRetry() {
    if (this.retryTimer || !this.userId) return;
    if (AppState.currentState === "background") return;
    const delay = Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** this.attempts);
    this.attempts += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.userId || this.live) return;
      void this.connect(this.userId).catch((error) => {
        console.warn("[presence] reconnect failed:", error);
      });
    }, delay);
  }

  private clearRetry() {
    if (!this.retryTimer) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private startReaffirming() {
    if (this.reaffirmTimer) return;
    /* NO PERIODIC RE-TRACK. Every track() is a presence diff broadcast to
       every member of this global channel: at scale, N clients re-tracking
       every 25s is a self-inflicted broadcast storm (and a JS wake-up on
       every phone) for state that has not changed. Presence persists while
       the channel is joined, and the SUBSCRIBED handler above re-tracks on
       every (re)join — which is the only moment the payload can be missing.
       This timer now only stamps last_active_at (itself throttled to 10m). */
    this.reaffirmTimer = setInterval(() => {
      if (!this.live || !this.channel) return;
      if (AppState.currentState !== "active") return;
      if (this.userId) stampActivity(this.userId);
    }, REAFFIRM_MS);
  }

  private stopReaffirming() {
    if (!this.reaffirmTimer) return;
    clearInterval(this.reaffirmTimer);
    this.reaffirmTimer = null;
  }
}

export const presenceManager = new PresenceManager();
