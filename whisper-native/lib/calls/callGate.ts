import { useCallback, useEffect, useRef, useState } from "react";

import { subscribePostgres } from "@/lib/realtimeDispatch";
import { supabase } from "../supabase";
import { useSession } from "../session";

/**
 * The 7-day mutual-chat call gate — the native client half of migration
 * 202610180002.
 *
 * The rule lives in the database (start_call_log raises WH100; end_call_log
 * refuses the first 'answered' on a gated conversation), so nothing here is
 * enforcement. This is the COURTESY layer: show people the lock, their real
 * progress, and the moment it lifts — without a refresh.
 *
 * `conversation_call_eligibility` is the single source of truth, and it is
 * realtime-backed by the two tables that can change the answer:
 *   - `conversation_chat_days` (a mutual day can only turn ON), and
 *   - `conversation_call_unlocks` (an INSERT is the lock lifting — permanent).
 */

export const CALL_GATE_REQUIRED_DAYS = 7;

export type CallGate = {
  /** True once the conversation has earned calls — permanently. */
  eligible: boolean;
  /** Whether the viewer's plan includes calls (false on Free). */
  membershipCalls: boolean;
  /** The current run of consecutive mutual days. */
  currentRun: number;
  /** The seven-day requirement, stated by the server (7). */
  requiredDays: number;
  /** Both sides have already messaged today — the day is banked. */
  mutualToday: boolean;
  /** When the lock lifted. */
  unlockedAt: string | null;
};

/**
 * Loads eligibility for one conversation. Null when the answer is not knowable
 * (no conversation, RPC missing on an unmigrated database, network down) —
 * callers treat null as "say nothing", because a gate that guesses is worse
 * than a gate that is quiet. The server still refuses an illegal call.
 */
async function fetchGate(conversationId: string): Promise<CallGate | null> {
  const { data, error } = await supabase.rpc("conversation_call_eligibility", {
    p_conversation_id: conversationId,
  });
  if (error || !data) return null;

  const row = data as {
    eligible?: boolean;
    current_run?: number;
    required_days?: number;
    mutual_today?: boolean;
    unlocked_at?: string | null;
    membership_calls?: boolean;
  };
  if (typeof row.eligible !== "boolean") return null;

  return {
    eligible: row.eligible,
    membershipCalls: row.membership_calls === true,
    currentRun: Math.max(0, Number(row.current_run ?? 0)),
    requiredDays: Math.max(1, Number(row.required_days ?? CALL_GATE_REQUIRED_DAYS)),
    mutualToday: Boolean(row.mutual_today),
    unlockedAt: row.unlocked_at ?? null,
  };
}

export type UseCallGate = {
  gate: CallGate | null;
  /** True exactly once, when eligibility flipped false→true LIVE (a realtime
   * event, not the first read): the moment the seventh day banked. */
  justUnlocked: boolean;
  dismissCeremony: () => void;
  refresh: () => Promise<void>;
};

export function useCallGate(
  conversationId: string | null | undefined,
  /** The call button only exists for accepted, unblocked friendships. */
  enabled: boolean
): UseCallGate {
  const { userId } = useSession();
  const [gate, setGate] = useState<CallGate | null>(null);
  const [justUnlocked, setJustUnlocked] = useState(false);
  const wasEligibleRef = useRef<boolean | null>(null);

  const load = useCallback(async () => {
    if (!conversationId) return;
    const next = await fetchGate(conversationId);
    if (!next) return;
    setGate((prev) => {
      if (prev && !prev.eligible && next.eligible) setJustUnlocked(true);
      return next;
    });
  }, [conversationId]);

  useEffect(() => {
    if (!conversationId || !enabled) {
      setGate(null);
      return;
    }
    let active = true;
    wasEligibleRef.current = null;

    void (async () => {
      const first = await fetchGate(conversationId);
      if (!active || !first) return;
      wasEligibleRef.current = first.eligible;
      setGate(first);
    })();

    const refresh = () => {
      void (async () => {
        if (!active) return;
        await load();
      })();
    };

    /* Shared dispatch; membership_accounts is filtered to my own row —
       unfiltered, every membership change in the product woke this gate
       (RLS discarded most) and re-ran the eligibility RPC. */
    const stops = [
      subscribePostgres({ table: "conversation_chat_days", filter: `conversation_id=eq.${conversationId}` }, refresh),
      subscribePostgres({ table: "conversation_call_unlocks", event: "INSERT", filter: `conversation_id=eq.${conversationId}` }, refresh),
      ...(userId
        ? [subscribePostgres({ table: "membership_accounts", filter: `user_id=eq.${userId}` }, refresh)]
        : []),
    ];

    return () => {
      active = false;
      for (const stop of stops) stop();
    };
  }, [conversationId, enabled, load, userId]);

  return {
    gate,
    justUnlocked,
    dismissCeremony: () => setJustUnlocked(false),
    refresh: load,
  };
}
