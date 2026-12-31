"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import {
  UsernameAvailabilityController,
  normalizeUsername,
  type UsernameAvailability,
  type UsernameBatchCheck,
} from "@/shared/usernameAvailability";

export {
  usernameBlocksSubmit,
  type UsernameAvailability,
  type UsernameAvailabilityStatus,
} from "@/shared/usernameAvailability";

function isMissingRpc(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    /function .* does not exist/i.test(error.message ?? "")
  );
}

/**
 * Batched availability probe. Prefers the `username_availability` RPC
 * (202612310006: normalized, reserved + tombstoned aware, own name reads
 * available) and falls back to the profiles lookup every form used before
 * until that migration is applied. Any failure resolves names to null
 * ("unknown") so the field never blocks submit on a broken check.
 */
export const checkUsernamesAvailable: UsernameBatchCheck = async (names) => {
  const wanted = [...new Set(names.map(normalizeUsername).filter(Boolean))].slice(0, 16);
  const verdicts = new Map<string, boolean | null>(wanted.map((name) => [name, null]));
  if (!wanted.length) return verdicts;

  const { data, error } = await supabase.rpc("username_availability", {
    p_usernames: wanted,
  } as never);
  if (!error && Array.isArray(data)) {
    for (const row of data as { username: string; available: boolean }[]) {
      verdicts.set(normalizeUsername(row.username), Boolean(row.available));
    }
    return verdicts;
  }
  if (error && !isMissingRpc(error)) return verdicts;

  // Pre-migration fallback: the same profiles read the submit path used.
  // Stored handles are lowercase (DB trigger), so an exact match on the
  // normalized name is the case-insensitive check; reserved names are
  // already refused client-side by the shared controller.
  const { data: rows, error: fallbackError } = await supabase
    .from("profiles")
    .select("username")
    .in("username", wanted);
  if (fallbackError || !rows) return verdicts;
  const taken = new Set(rows.map((row) => normalizeUsername(row.username ?? "")));
  for (const name of wanted) verdicts.set(name, !taken.has(name));
  return verdicts;
};

const IDLE: UsernameAvailability = { status: "idle", username: "", message: null, suggestions: [] };

/**
 * Live availability for a username field: debounced, race-safe, and quiet
 * when there is nothing to say. `currentUsername` is the signed-in user's
 * existing handle (edit-profile), which always reads as available.
 */
export function useUsernameAvailability(
  value: string,
  options: { currentUsername?: string | null; enabled?: boolean } = {},
): UsernameAvailability {
  const [availability, setAvailability] = useState<UsernameAvailability>(IDLE);
  const controllerRef = useRef<UsernameAvailabilityController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new UsernameAvailabilityController(checkUsernamesAvailable, setAvailability);
  }
  const { currentUsername, enabled } = options;

  useEffect(() => {
    controllerRef.current?.setValue(value, { currentUsername, enabled });
  }, [value, currentUsername, enabled]);

  useEffect(() => () => controllerRef.current?.dispose(), []);

  return availability;
}
