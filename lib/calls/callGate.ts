"use client";

/**
 * The 7-day mutual-chat call gate — the client half of migration
 * 202610180002.
 *
 * The rule lives in the database (start_call_log raises WH100; end_call_log
 * refuses the first 'answered' on a gated conversation), so nothing here is
 * enforcement. This is the COURTESY layer: show people the lock, their real
 * progress, and the moment it lifts — without a refresh, on every device in
 * the conversation.
 *
 * `conversation_call_eligibility` is the single source of truth, and it is
 * realtime-backed by the two tables that can change the answer:
 *   - `conversation_chat_days` (a day's mutual flag can only turn ON, so an
 *     update is progress, never regression), and
 *   - `conversation_call_unlocks` (an INSERT is the lock lifting — permanent,
 *     which is why it is only ever celebrated once).
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { supabase } from "@/lib/supabase/client";

export const CALL_GATE_REQUIRED_DAYS = 7;

export type CallGate = {
  /** True when this account may place a call in this conversation. */
  eligible: boolean;
  /**
   * Whether the viewer's own plan includes calls. `false` is the normal Free
   * answer since 2026-11-18: calls are a Premium and Gold benefit and the
   * earned streak no longer admits one. Kept separate from `eligible` so the
   * copy can say WHY the lock is shut (upgrade) rather than replay a streak
   * that no longer opens anything.
   */
  membershipCalls: boolean;
  /** The current run of consecutive mutual days. */
  currentRun: number;
  /** The seven-day requirement, stated by the server (7). */
  requiredDays: number;
  /** Both sides have already messaged today — the day is banked. */
  mutualToday: boolean;
  /** When the lock lifted, for the ceremony and the "unlocked" copy. */
  unlockedAt: string | null;
};

/**
 * Loads eligibility for one conversation. Returns null when the answer is not
 * knowable (no conversation, RPC missing on an unmigrated database, network
 * down) — and the callers treat null as "say nothing", because a gate that
 * guesses is worse than a gate that is quiet.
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
  /**
   * True exactly once per session when eligibility turned from false to true
   * LIVE (a realtime event, not the first read): the moment both people
   * chatted on the seventh day and the lock lifted. The ceremony consumes it;
   * `dismissCeremony` clears it.
   */
  justUnlocked: boolean;
  dismissCeremony: () => void;
  refresh: () => Promise<void>;
};

export function useCallGate(
  conversationId: string | null | undefined,
  /** Both call buttons only exist for accepted friendships. */
  enabled: boolean
): UseCallGate {
  const [gateState, setGateState] = useState<{ conversationId: string | null | undefined; gate: CallGate | null }>(
    () => ({ conversationId, gate: null }),
  );
  const gate = gateState.conversationId === conversationId ? gateState.gate : null;
  const [justUnlocked, setJustUnlocked] = useState(false);
  /* The first read is not a ceremony — someone opening an unlocked
     conversation sees the unlocked state, not a replay of the day it
     happened. Only a false→true flip while this screen is open counts. */
  const wasEligibleRef = useRef<boolean | null>(null);

  const load = useCallback(async () => {
    if (!conversationId) return;
    const next = await fetchGate(conversationId);
    if (!next) return;
    setGateState((prev) => {
      const current = prev.conversationId === conversationId ? prev.gate : null;
      if (current && !current.eligible && next.eligible) setJustUnlocked(true);
      return { conversationId, gate: next };
    });
    if (wasEligibleRef.current === null) wasEligibleRef.current = next.eligible;
  }, [conversationId]);

  useEffect(() => {
    if (!conversationId || !enabled) return;
    let active = true;
    wasEligibleRef.current = null;

    void (async () => {
      const first = await fetchGate(conversationId);
      if (!active || !first) return;
      wasEligibleRef.current = first.eligible;
      setGateState({ conversationId, gate: first });
    })();

    const refresh = () => {
      void (async () => {
        if (!active) return;
        await load();
      })();
    };

    /* A chat-days row can only strengthen (a mutual day cannot un-happen),
       and an unlock row can only be inserted. Two subscriptions, one
       refresh: both collapse into "ask the source of truth again". */
    const channel = supabase
      .channel(`call-gate-${conversationId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "conversation_chat_days",
          filter: `conversation_id=eq.${conversationId}`,
        },
        refresh
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "conversation_call_unlocks",
          filter: `conversation_id=eq.${conversationId}`,
        },
        refresh
      )
      .on("postgres_changes", { event: "*", schema: "public", table: "membership_accounts" }, refresh)
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [conversationId, enabled, load]);

  return {
    gate,
    justUnlocked,
    dismissCeremony: () => setJustUnlocked(false),
    refresh: load,
  };
}
