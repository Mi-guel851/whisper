"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, Check } from "lucide-react";
import GlassPanel from "@/components/GlassPanel";
import BottomNavigation from "@/components/BottomNavigation";
import { useTheme } from "@/components/ThemeProvider";
import { themeList } from "@/lib/themes";
import { supabase } from "@/lib/supabase/client";

export default function AppearancePage() {
  const router = useRouter();
  const { themeId, setThemeId } = useTheme();
  /* Whether an account exists changes what the pick is REPLICATED to, not whether
     it may be made: a theme belongs to the device (see components/ThemeProvider).
     The gate used to hide the picker while signed out, because "signed out means
     dark" was the policy — which is why a chosen theme vanished the moment a
     person signed out. */
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  useEffect(() => {
    let alive = true;
    void supabase.auth.getSession().then(({ data: { session } }) => {
      if (alive) setSignedIn(Boolean(session));
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (alive) setSignedIn(Boolean(session));
    });
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  return (
    <main className="min-h-screen theme-bg-gradient text-white pb-28">
      <div className="mx-auto max-w-xl lg:max-w-3xl p-6">
        <div className="flex items-center gap-3">
          <button
            onClick={() => router.back()}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/5 transition hover:bg-white/10"
          >
            <ChevronLeft size={18} />
          </button>
          <span className="text-sm font-black tracking-wide">APPEARANCE</span>
        </div>

        <p className="mb-4 mt-6 text-xs font-bold uppercase tracking-widest text-gray-500">
          Choose a theme
        </p>

        {signedIn === false ? (
          <GlassPanel className="rounded-2xl p-5">
            <p className="text-sm font-semibold text-white">
              Your theme lives on this device, so it stays put signed out.
            </p>
            <p className="mt-1 text-xs text-gray-400">
              Sign in and Whisper copies the pick to your account, so a new device
              opens the way you left this one — and dark is only what a device that
              was never asked shows.
            </p>
          </GlassPanel>
        ) : null}

        <div className="space-y-3">
          {themeList.map((t) => {
            const active = t.id === themeId;
            return (
              <GlassPanel
                key={t.id}
                className={`flex cursor-pointer items-center gap-4 rounded-2xl p-4 transition ${
                  active ? "ring-2 ring-white/40" : ""
                }`}
                onClick={() => setThemeId(t.id)}
              >
                <div
                  className="flex h-12 w-12 shrink-0 overflow-hidden rounded-xl border"
                  style={{ borderColor: "var(--theme-border-strong)" }}
                >
                  {t.swatch.map((c, i) => (
                    <div key={i} className="h-full w-1/3" style={{ background: c }} />
                  ))}
                </div>
                <div className="flex-1">
                  <p className="font-semibold text-white">{t.name}</p>
                </div>
                {active && (
                  <div className="flex h-6 w-6 items-center justify-center rounded-full premium-gradient">
                    <Check size={14} style={{ color: "var(--theme-accent-contrast)" }} />
                  </div>
                )}
              </GlassPanel>
            );
          })}
        </div>
      </div>
      <BottomNavigation />
    </main>
  );
}