import type { RealtimeChannel } from "@supabase/supabase-js";

import { subscriptionTopic } from "./realtime";
import { supabase } from "./supabase";

/**
 * Per-table realtime dispatch (phase 4 structural).
 *
 * The app had ~28 `supabase.channel(...)` sites, each screen opening its
 * own channel even when another mounted screen already subscribed to the
 * exact same (table, event, filter) binding — one DM reaction woke the
 * sync engine, the inbox and the open conversation through three separate
 * channels, and a notifications insert woke the badge watcher and the
 * activity tab through two. Every channel is a server-side subscription
 * plus a client wake-up per event.
 *
 * This registry keys channels by binding: the first subscriber for a
 * binding opens the one channel, later subscribers join its handler set,
 * and the channel is removed (after a short remount grace) when the last
 * handler leaves. Handlers receive the raw postgres_changes payload and
 * branch on `payload.eventType` themselves, so subscribers should prefer
 * `event: "*"` over three single-event bindings for the same table.
 *
 * Filters stay the caller's job and matter: an unfiltered binding is only
 * acceptable where RLS already scopes delivery to the viewer
 * (message_reactions, chat_name_versions — participant/peer policies).
 * Everything else must carry its row filter.
 */

export type PostgresBinding = {
  table: string;
  /** Defaults to "*": one binding for insert/update/delete. */
  event?: "INSERT" | "UPDATE" | "DELETE" | "*";
  filter?: string;
};

export type PostgresPayload = {
  eventType: "INSERT" | "UPDATE" | "DELETE";
  new: Record<string, unknown>;
  old: Record<string, unknown>;
  [key: string]: unknown;
};

type Handler = (payload: PostgresPayload) => void;

type Entry = {
  channel: RealtimeChannel;
  handlers: Set<Handler>;
  closeTimer: ReturnType<typeof setTimeout> | null;
};

const entries = new Map<string, Entry>();

/** Remount grace: a screen that unmounts and remounts in the same breath
 *  (tab return, route replay) rejoins the live channel instead of paying
 *  a leave + rejoin — and cannot collide with the dying topic. */
const CLOSE_GRACE_MS = 300;

export function postgresBindingKey(binding: PostgresBinding): string {
  return `${binding.table}|${binding.event ?? "*"}|${binding.filter ?? ""}`;
}

export function subscribePostgres(binding: PostgresBinding, handler: Handler): () => void {
  const key = postgresBindingKey(binding);
  let entry = entries.get(key);
  if (!entry) {
    const handlers = new Set<Handler>();
    const channel = supabase.channel(subscriptionTopic(`dispatch-${binding.table}`));
    channel
      .on(
        "postgres_changes",
        {
          event: binding.event ?? "*",
          schema: "public",
          table: binding.table,
          ...(binding.filter ? { filter: binding.filter } : {}),
        },
        (payload: PostgresPayload) => {
          for (const listener of [...handlers]) {
            try {
              listener(payload);
            } catch {
              console.warn(`[realtime] ${binding.table} handler failed`);
            }
          }
        }
      )
      .subscribe();
    entry = { channel, handlers, closeTimer: null };
    entries.set(key, entry);
  }
  if (entry.closeTimer) {
    clearTimeout(entry.closeTimer);
    entry.closeTimer = null;
  }
  entry.handlers.add(handler);
  const owned = entry;
  return () => {
    owned.handlers.delete(handler);
    if (owned.handlers.size || owned.closeTimer) return;
    owned.closeTimer = setTimeout(() => {
      owned.closeTimer = null;
      if (owned.handlers.size) return;
      if (entries.get(key) === owned) entries.delete(key);
      void supabase.removeChannel(owned.channel);
    }, CLOSE_GRACE_MS);
  };
}

/** Live binding count, for guard tests and diagnostics. */
export function postgresDispatchBindingCount(): number {
  return entries.size;
}
