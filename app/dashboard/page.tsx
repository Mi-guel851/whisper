"use client";

import "../dashboard-native.css";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { supabase } from "@/lib/supabase/client";
import { getMyDisplayName } from "@/lib/chatNames";
import { getCachedSession, peekSession } from "@/lib/supabase/session";
import { peekSwr, writeSwr, swrFresh, revalidateSwr, swrKey } from "@/lib/swrCache";
import { presenceManager } from "@/lib/realtime/presence";

import ActivityChart from "@/components/ActivityChart";
import BottomNavigation from "@/components/BottomNavigation";
import { Skeleton } from "@/components/Skeleton";
import FeedSkeleton from "@/components/feed/FeedSkeleton";
import DailyWhisperCard from "@/components/DailyWhisperCard";
import RecentMessages from "@/components/RecentMessages";
import AnonymousLinkHero from "@/components/dashboard/AnonymousLinkHero";
import HomePeopleRail from "@/components/dashboard/HomePeopleRail";
import HomeStatsRow from "@/components/dashboard/HomeStatsRow";
import DashboardRightRail from "@/components/dashboard/DashboardRightRail";
import DashboardSidebar from "@/components/dashboard/DashboardSidebar";
import DashboardTopbar from "@/components/dashboard/DashboardTopbar";
import PublicFeedPreview from "@/components/dashboard/PublicFeedPreview";
import type { DashboardProfile } from "@/components/dashboard/types";
import { useDashboardFeed } from "@/components/dashboard/useDashboardFeed";

type ProfileRow = DashboardProfile & { profile_completed: boolean | null };

function DashboardExperience({ profile }: { profile: DashboardProfile }) {
  const feed = useDashboardFeed(profile.id);

  return (
    <main className="dashboard-shell dashboard-native theme-bg-gradient">
      <div className="dashboard-ambient" aria-hidden />
      <div className="surface-grain" aria-hidden />
      <DashboardSidebar profile={profile} />
      <DashboardTopbar profile={profile} />

      <div className="dashboard-center-column">
        {/* Native Home order, retained as one responsive web column. */}
        <div className="grid gap-3">
          {/* SECTION 1 — the anonymous link hero: cover art, first card. */}
          <AnonymousLinkHero profile={profile} />

          {/* SECTION 2 — the people rail: friends first, radar top-up. */}
          <HomePeopleRail userId={profile.id} />

          {/* SECTION 3 — exactly three real public-feed posts. Post creation
              stays on the full feed, never on this dashboard. */}
          <PublicFeedPreview feed={feed} />

          {/* SECTION 4 — the three live stat tiles, above the disclosures. */}
          <HomeStatsRow userId={profile.id} />
        </div>

        <details id="engagement" className="dashboard-details">
          <summary>Activity & recent whispers <span>View details</span></summary>
          <div className="dashboard-insights-grid">
            <ActivityChart initialUserId={profile.id} />
            <RecentMessages initialUserId={profile.id} />
          </div>
        </details>
        <details className="dashboard-details">
          <summary>Need something to share? <span>Daily prompt</span></summary>
          <DailyWhisperCard initialUsername={profile.username} />
        </details>
      </div>

      <DashboardRightRail />

      <div className="dashboard-bottom-nav"><BottomNavigation /></div>
    </main>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  /* SWR seed: a revisit paints the dashboard instantly from the session
     cache instead of replaying skeleton + profile + display-name
     queries. Only completed profiles are cached; stale entries
     revalidate silently below. */
  const [profile, setProfile] = useState<DashboardProfile | null>(() => {
    const uid = peekSession()?.user?.id;
    return uid ? peekSwr<DashboardProfile>(swrKey(uid, "dashboard-profile"))?.value ?? null : null;
  });
  const [checking, setChecking] = useState(() => profile === null);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      const session = await getCachedSession();
      if (cancelled) return;

      if (!session) {
        router.replace("/login");
        return;
      }

      /* Presence is session-scoped and process-wide. Connecting here is
         idempotent; it must survive navigation so friends and nav badges do not
         pay another WebSocket handshake on every page. */
      void presenceManager.connect(session.user.id);

      const cacheKey = swrKey(session.user.id, "dashboard-profile");
      const cached = peekSwr<DashboardProfile>(cacheKey);
      if (cached) {
        setProfile(cached.value);
        setChecking(false);
        if (swrFresh(cached, "page")) return; // fresh: zero DB queries
      }

      const load = async (): Promise<DashboardProfile | null> => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id,username,avatar_url,push_notifications,profile_completed")
        .eq("id", session.user.id)
        .single();

      const row = data as ProfileRow | null;
      if (error || !row?.profile_completed || !row.username) return null;
      const displayName = await getMyDisplayName().catch(() => null);
      return {
        id: row.id,
        username: row.username,
        display_name: displayName,
        avatar_url: row.avatar_url,
        push_notifications: Boolean(row.push_notifications),
      };
      };
      const next = cached
        ? await revalidateSwr(cacheKey, async () => (await load()) ?? cached.value).catch(() => cached.value)
        : await load().then((v) => { if (v) writeSwr(cacheKey, v); return v; });
      if (cancelled) return;
      if (!next) {
        router.replace("/complete-profile");
        return;
      }
      setProfile(next);
      setChecking(false);
    }

    void init();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (checking || !profile) {
    /* The dashboard's own shell, emptied: the sidebar and topbar keep their
       grid cells (so the centre column never shifts sideways when they
       settle), the right rail and bottom nav are static chrome and render
       for real, and the four centre sections — link hero, people rail, feed
       preview, stat tiles — shimmer in the order they will fill. This
       replaces the full-screen branded spinner the gate used to park on. */
    return (
      <main className="dashboard-shell dashboard-native theme-bg-gradient" aria-busy="true">
        <div className="dashboard-ambient" aria-hidden />
        <div className="surface-grain" aria-hidden />
        <aside className="dashboard-sidebar" aria-hidden="true">
          <div className="flex flex-col gap-3 p-4">
            <Skeleton width={44} height={44} rounded="lg" />
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} height={40} width="100%" rounded="lg" />
            ))}
          </div>
        </aside>
        <header className="dashboard-topbar" aria-hidden="true">
          <Skeleton width={34} height={34} rounded="full" />
          <Skeleton height={38} width="42%" rounded="full" />
          <div className="ml-auto flex gap-2">
            <Skeleton width={34} height={34} rounded="full" />
            <Skeleton width={34} height={34} rounded="full" />
          </div>
        </header>

        <div className="dashboard-center-column">
          <div className="grid gap-3" aria-hidden="true">
            <Skeleton height={176} width="100%" rounded="xl" />
            <div className="flex gap-3 overflow-hidden">
              {Array.from({ length: 5 }, (_, index) => (
                <div key={index} className="flex flex-col items-center gap-2">
                  <Skeleton width={58} height={58} rounded="full" />
                  <Skeleton height="0.6rem" width={38} rounded="sm" />
                </div>
              ))}
            </div>
            <FeedSkeleton rows={3} />
            <div className="grid grid-cols-3 gap-3">
              {Array.from({ length: 3 }, (_, index) => (
                <Skeleton key={index} height={84} width="100%" rounded="xl" />
              ))}
            </div>
          </div>
        </div>

        <DashboardRightRail />

        <div className="dashboard-bottom-nav"><BottomNavigation /></div>
      </main>
    );
  }

  return (
    <>
      <DashboardExperience profile={profile} />
    </>
  );
}
