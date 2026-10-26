import { supabase } from "@/lib/supabase";

/**
 * ONE ACTIVITY LOG FOR EVERY PLATFORM - the web half.
 *
 * Mirror of whisper-native/lib/loginActivity.ts: every client records its
 * own sign-in row into `public.login_activities` (migration 202610260001)
 * and reads the same shared list, so the phone and the browser finally
 * agree on where the account has been used.
 */

export type LoginActivityRow = {
  id: string;
  platform: "web" | "android" | "ios";
  device: string | null;
  browser: string | null;
  created_at: string;
};

function describeBrowser(): { device: string; browser: string } {
  if (typeof navigator === "undefined") return { device: "This device", browser: "Web" };
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\//.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : "Browser";
  const os = /Windows/.test(ua)
    ? "Windows"
    : /Mac OS X/.test(ua)
      ? "macOS"
      : /Android/.test(ua)
        ? "Android"
        : /iPhone|iPad/.test(ua)
          ? "iOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "this device";
  return { device: os, browser };
}

/** One row per browser session (tab-group), not per page load. */
export function recordLoginLaunch(userId: string | null): void {
  if (!userId || typeof sessionStorage === "undefined") return;
  const flag = "whisper-login-activity-recorded";
  if (sessionStorage.getItem(flag)) return;
  sessionStorage.setItem(flag, "1");
  const { device, browser } = describeBrowser();
  void supabase
    .from("login_activities")
    .insert({ user_id: userId, platform: "web", device, browser })
    .then(({ error }) => {
      if (error) sessionStorage.removeItem(flag);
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
