"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase/client";
import { getCachedSession } from "@/lib/supabase/session";

import BackButton from "@/components/BackButton";
import StatsRow from "@/components/StatsRow";
import ActivityChart from "@/components/ActivityChart";
import RecentMessages from "@/components/RecentMessages";
import BottomNavigation from "@/components/BottomNavigation";
import { Skeleton, SkeletonRow } from "@/components/Skeleton";

export default function AnalyticsPage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    async function checkAuth() {
      const session = await getCachedSession();

      if (!session) {
        router.push("/login");
        return;
      }

      setChecking(false);
    }

    checkAuth();
  }, [router]);

  if (checking) {
    /* The analytics frame with its contents emptied: back button, title,
       the stat tiles, the chart card and the recent-messages rows, each in
       the slot the settled page fills — the numbers land in place. */
    return (
      <main className="relative min-h-screen overflow-hidden theme-bg-gradient pb-36" aria-busy="true">
        <div className="relative mx-auto max-w-4xl space-y-5 p-6">
          <BackButton />
          <div className="mt-4" aria-hidden="true">
            <Skeleton height="1.8rem" width="38%" rounded="md" />
            <Skeleton className="mt-2" height="0.85rem" width="55%" rounded="sm" />
          </div>
          <div className="grid grid-cols-3 gap-3" aria-hidden="true">
            {Array.from({ length: 3 }, (_, index) => (
              <div
                key={index}
                className="rounded-2xl p-4"
                style={{ background: "var(--theme-glass)", border: "1px solid var(--theme-glass-border)" }}
              >
                <Skeleton height="0.65rem" width="60%" rounded="sm" />
                <Skeleton className="mt-3" height="1.6rem" width="70%" rounded="md" />
              </div>
            ))}
          </div>
          <Skeleton height={220} width="100%" rounded="xl" />
          <div
            className="overflow-hidden rounded-2xl"
            style={{ background: "var(--theme-glass)", border: "1px solid var(--theme-glass-border)" }}
            aria-hidden="true"
          >
            {Array.from({ length: 4 }, (_, index) => (
              <SkeletonRow key={index} />
            ))}
          </div>
        </div>
        <BottomNavigation />
      </main>
    );
  }

  return (
    <main className="relative min-h-screen overflow-hidden theme-bg-gradient pb-36">
      <div className="pointer-events-none absolute -top-40 -left-40 h-[500px] w-[500px] rounded-full bg-purple-600/10 blur-[180px]" />
      <div className="pointer-events-none absolute top-1/3 right-[-150px] h-[420px] w-[420px] rounded-full bg-purple-600/10 blur-[180px]" />

      <div className="relative mx-auto max-w-4xl space-y-5 p-6">
        <BackButton />
        
        <div className="mt-4">
          <h1 className="page-title text-white mb-2">Analytics</h1>
          <p className="page-subtitle">Your activity and engagement overview</p>
        </div>

        <StatsRow />
        <ActivityChart />
        <RecentMessages />
      </div>

      <BottomNavigation />
    </main>
  );
}