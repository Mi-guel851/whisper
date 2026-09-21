import { useCallback, useEffect, useRef, useState } from "react";

import { supabase } from "./supabase";
import { useSession } from "./session";

/**
 * The whisper streak — native port of the web's `lib/useWhisperStreak.ts`.
 *
 * The server owns the rules through two RPCs:
 *   `whisper_streak_status` — read-only, safe on every mount.
 *   `whisper_check_in`      — the only writer, called from a button the user taps.
 *
 * A check-in is never implied: reading the streak does not record a visit.
 * When the migration behind the RPCs is not applied the read fails quietly and
 * the hook reports `streak: null`, which the UI treats as "hide the chip" —
 * never a fake zero.
 */

export type WhisperStreak = {
  cycleDay: number;
  run: number;
  longest: number;
  cyclesCompleted: number;
  checkedInToday: boolean;
};

export type StreakReward = { coins: number; cycle: number };

type StreakRow = {
  cycle_day: number;
  run_length: number;
  longest_run: number;
  cycles_completed: number;
  checked_in_today: boolean;
  cycle_completed?: boolean;
  awarded_coins?: number;
};

function num(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toStreak(row: StreakRow): WhisperStreak {
  return {
    cycleDay: num(row.cycle_day),
    run: num(row.run_length),
    longest: num(row.longest_run),
    cyclesCompleted: num(row.cycles_completed),
    checkedInToday: row.checked_in_today === true,
  };
}

/** The viewer's zone, so the day boundary matches their evening. */
function localZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function useWhisperStreak(): {
  streak: WhisperStreak | null;
  checkIn: () => Promise<StreakReward | null>;
  checkingIn: boolean;
  reward: StreakReward | null;
  dismissReward: () => void;
} {
  const { userId } = useSession();
  const [streak, setStreak] = useState<WhisperStreak | null>(null);
  const [checkingIn, setCheckingIn] = useState(false);
  const [reward, setReward] = useState<StreakReward | null>(null);

  const inFlight = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function read() {
      if (!userId) return;
      const { data, error } = await supabase.rpc("whisper_streak_status", { tz: localZone() });
      if (cancelled) return;
      if (error) {
        console.warn("[streak] read failed:", error.message);
        return;
      }
      const row = (Array.isArray(data) ? data[0] : data) as StreakRow | undefined;
      if (!row) return;
      setStreak(toStreak(row));
    }

    void read();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const checkIn = useCallback(async (): Promise<StreakReward | null> => {
    if (inFlight.current) return null;
    inFlight.current = true;
    setCheckingIn(true);

    try {
      const { data, error } = await supabase.rpc("whisper_check_in", { tz: localZone() });
      if (error) {
        console.warn("[streak] check-in failed:", error.message);
        return null;
      }

      const row = (Array.isArray(data) ? data[0] : data) as StreakRow | undefined;
      if (!row) return null;

      const next = toStreak(row);
      if (mounted.current) setStreak(next);

      const coins = num(row.awarded_coins);
      if (row.cycle_completed === true && coins > 0) {
        const earned: StreakReward = { coins, cycle: next.cyclesCompleted };
        if (mounted.current) setReward(earned);
        return earned;
      }
      return null;
    } finally {
      inFlight.current = false;
      if (mounted.current) setCheckingIn(false);
    }
  }, []);

  const dismissReward = useCallback(() => setReward(null), []);

  return { streak, checkIn, checkingIn, reward, dismissReward };
}
