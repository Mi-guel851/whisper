"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { supabase } from "@/lib/supabase/client";
import { getMyDisplayName } from "@/lib/chatNames";
import { getCachedSession } from "@/lib/supabase/session";
import { presenceManager } from "@/lib/realtime/presence";

import ActivityChart from "@/components/ActivityChart";
import BottomNavigation from "@/components/BottomNavigation";
import BrandedLoader from "@/components/BrandedLoader";
import DailyWhisperCard from "@/components/DailyWhisperCard";
import RecentMessages from "@/components/RecentMessages";
import TermsModal from "@/components/TermsModal";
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
    <main className="dashboard-shell theme-bg-gradient">
      <div className="dashboard-ambient" aria-hidden />
      <div className="surface-grain" aria-hidden />
      <DashboardSidebar profile={profile} />
      <DashboardTopbar profile={profile} />

      <div className="dashboard-center-column">
        {/* The top of Home follows the reference order: scenic anonymous-link
            hero, friend suggestions, then a three-post public-feed preview.
            Existing stats and secondary tools remain available below. */}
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
  const [profile, setProfile] = useState<DashboardProfile | null>(null);
  const [checking, setChecking] = useState(true);
  const [showTerms, setShowTerms] = useState(false);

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

      const { data, error } = await supabase
        .from("profiles")
        .select("id,username,avatar_url,push_notifications,profile_completed")
        .eq("id", session.user.id)
        .single();

      if (cancelled) return;
      const row = data as ProfileRow | null;
      if (error || !row?.profile_completed || !row.username) {
        router.replace("/complete-profile");
        return;
      }

      const termsShownThisSession = sessionStorage.getItem("whisper-terms-shown") === "true";
      if (!termsShownThisSession) {
        sessionStorage.setItem("whisper-terms-shown", "true");
        setShowTerms(true);
      }

      const displayName = await getMyDisplayName().catch(() => null);
      if (cancelled) return;
      setProfile({
        id: row.id,
        username: row.username,
        display_name: displayName,
        avatar_url: row.avatar_url,
        push_notifications: Boolean(row.push_notifications),
      });
      setChecking(false);
    }

    void init();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (checking || !profile) return <BrandedLoader />;

  return (
    <>
      <DashboardExperience profile={profile} />
      {showTerms && <TermsModal onAccept={() => setShowTerms(false)} />}
    </>
  );
}
