"use client";

import { useEffect, useState } from "react";
import { ShieldCheck, Monitor, Smartphone, Clock3 } from "lucide-react";
import BackButton from "@/components/BackButton";
import GlassPanel from "@/components/GlassPanel";
import EmptyState from "@/components/ui/EmptyState";
import { supabase } from "@/lib/supabase/client";
import { getCachedSession } from "@/lib/supabase/session";
import { fetchLoginActivity, recordLoginLaunch, type LoginActivityRow } from "@/lib/loginActivity";

type ActivityEntry = {
  id: string;
  title: string;
  detail: string;
  timestamp: string;
  device: string;
  browser: string;
  os: string;
};

function detectDeviceInfo() {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";

  let device = "Desktop";
  if (/iPhone/i.test(ua)) device = "iPhone";
  else if (/iPad/i.test(ua)) device = "iPad";
  else if (/Android/i.test(ua)) device = "Android phone";
  else if (/Macintosh/i.test(ua)) device = "Mac computer";
  else if (/Windows/i.test(ua)) device = "Windows PC";
  else if (/Linux/i.test(ua)) device = "Linux device";

  let browser = "Browser";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/Chrome|CriOS/i.test(ua)) browser = "Chrome";
  else if (/Firefox/i.test(ua)) browser = "Firefox";
  else if (/Safari/i.test(ua)) browser = "Safari";
  else if (/SamsungBrowser/i.test(ua)) browser = "Samsung Internet";

  let os = "Unknown OS";
  if (/Windows/i.test(ua)) os = "Windows";
  else if (/Mac OS X/i.test(ua)) os = "macOS";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/Linux/i.test(ua)) os = "Linux";

  return { device, browser, os };
}

function formatTimestamp(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Recently";

  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function getStorageKey(userId?: string | null) {
  return userId ? `whisper-activity-log:${userId}` : "whisper-activity-log:guest";
}

function toEntry(row: LoginActivityRow): ActivityEntry {
  return {
    id: row.id,
    title: row.platform === "web" ? "Successful login" : row.platform === "ios" ? "iPhone or iPad" : "Android device",
    detail:
      row.platform === "web"
        ? `${row.browser ?? "Browser"} on ${row.device ?? "this device"}`
        : `Whisper app · ${row.device ?? row.platform}`,
    timestamp: row.created_at,
    device: row.device ?? row.platform,
    browser: row.browser ?? (row.platform === "web" ? "Web" : "Whisper app"),
    os: row.device ?? row.platform,
  };
}

export default function ActivityLogPage() {
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;

    async function syncActivity() {
      const session = await getCachedSession();
      if (!session?.user?.id) {
        if (isMounted) {
          setEntries([]);
          setLoading(false);
        }
        return;
      }
      /* One shared row per browser session, then the shared list: the phone
         and the browser now read the SAME activity, newest first. */
      recordLoginLaunch(session.user.id);
      try {
        const rows = await fetchLoginActivity(session.user.id);
        if (isMounted) setEntries(rows.map(toEntry));
      } catch {
        /* Migration not applied on the linked project yet: the legacy
           local list keeps the page useful instead of an error card. */
        let storedEntries: ActivityEntry[] = [];
        if (typeof window !== "undefined") {
          const raw = window.localStorage.getItem(getStorageKey(session.user.id));
          if (raw) {
            try {
              storedEntries = JSON.parse(raw) as ActivityEntry[];
            } catch {
              storedEntries = [];
            }
          }
        }
        if (isMounted) setEntries(storedEntries);
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    syncActivity();

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if ((event === "SIGNED_IN" || event === "INITIAL_SESSION") && session) {
        recordLoginLaunch(session.user.id);
        void syncActivity();
      }
    });

    return () => {
      isMounted = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  return (
    <main className="relative min-h-screen overflow-hidden theme-bg-gradient text-white px-4 py-16 pb-28">
      <div className="absolute -top-40 -left-40 h-96 w-96 rounded-full bg-purple-600/20 blur-[150px]" />
      <div className="relative z-10 mx-auto max-w-xl lg:max-w-4xl">
        <BackButton />

        <div className="mb-6">
          <h1 className="page-title">Activity Log</h1>
          <p className="page-subtitle mt-2">
            Recent sign-ins and the device used to access your account.
          </p>
        </div>

        {loading ? (
          <div className="rounded-3xl border border-white/10 bg-white/5 p-4 text-sm text-gray-300">
            Loading recent login activity...
          </div>
        ) : entries.length === 0 ? (
          <GlassPanel className="rounded-3xl">
            <EmptyState
              icon={<ShieldCheck size={26} />}
              title="No sign-ins recorded"
              description="Every login shows up here with the device and browser used, so anything unfamiliar is easy to spot."
            />
          </GlassPanel>
        ) : (
          <div className="space-y-3">
            {entries.map((entry) => (
              <div key={entry.id} className="rounded-3xl border border-white/10 bg-white/5 p-4">
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-purple-500/15 text-purple-300">
                    <ShieldCheck size={18} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-white">{entry.title}</p>
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-300">
                        Login
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-gray-300">{entry.detail}</p>
                    <div className="mt-3 flex flex-wrap gap-3 text-xs text-gray-400">
                      <span className="flex items-center gap-1">
                        <Monitor size={13} />
                        {entry.device}
                      </span>
                      <span className="flex items-center gap-1">
                        <Smartphone size={13} />
                        {entry.browser}
                      </span>
                      <span className="flex items-center gap-1">
                        <Clock3 size={13} />
                        {formatTimestamp(entry.timestamp)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}