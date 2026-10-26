import { Platform } from "react-native";
import * as Device from "expo-device";

import { supabase } from "@/lib/supabase";

/**
 * ONE ACTIVITY LOG FOR EVERY PLATFORM - the native half.
 *
 * The web and native activity pages used to keep separate LOCAL lists, so
 * the phone and the browser never agreed on where the account had been
 * used. Both now record into `public.login_activities` (migration
 * 202610260001) and read the same list back.
 *
 * Rows carry platform + coarse device label only: no IPs, no coordinates.
 * RLS confines reads and writes to the owner.
 */

export type LoginActivityRow = {
  id: string;
  platform: "web" | "android" | "ios";
  device: string | null;
  browser: string | null;
  created_at: string;
};

/** One row per app launch, not per render: the flag resets with the process. */
let launchRecorded = false;

export function recordLoginLaunch(userId: string | null): void {
  if (!userId || launchRecorded) return;
  launchRecorded = true;
  void supabase
    .from("login_activities")
    .insert({
      user_id: userId,
      platform: Platform.OS === "ios" ? "ios" : "android",
      device: Device.modelName || Device.deviceName || null,
    })
    .then(({ error }) => {
      /* A lagging deployment (migration not applied yet) must not poison
         the next launch: allow one retry per process. */
      if (error) launchRecorded = false;
    });
}

export async function fetchLoginActivity(userId: string, limit = 30): Promise<LoginActivityRow[]> {
  const { data, error } = await supabase
    .from("login_activities")
    .select("id, platform, device, browser, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as LoginActivityRow[];
}
