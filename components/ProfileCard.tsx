"use client";
// ProfileCard.tsx


import { useEffect, useState } from "react";
import Link from "next/link";
import { User, Pencil, Camera } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { getCachedSession } from "@/lib/supabase/session";
import { getMyDisplayName } from "@/lib/chatNames";
import SectionLoadingBar from "./SectionLoadingBar";
import GlassPanel from "./GlassPanel";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import { fetchMyVerificationStatus } from "@/lib/verification";

type Profile = {
  id: string;
  display_name: string | null;
  username: string;
  bio: string | null;
  avatar_url: string | null;
};

export default function ProfileCard() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  /* Server-computed; true only while moderator-approved and unexpired. */
  const [verified, setVerified] = useState(false);

  useEffect(() => {
    async function loadProfile() {
      const session = await getCachedSession();

      if (!session) {
        setLoading(false);
        return;
      }

      const { data } = await supabase
        .from("profiles")
        .select("id,username,bio,avatar_url")
        .eq("id", session.user.id)
        .single();

      if (data) {
        const displayName = await getMyDisplayName().catch(() => null);
        setProfile({ ...data, display_name: displayName });
      }
      setLoading(false);

      fetchMyVerificationStatus()
        .then((status) => setVerified(Boolean(status?.verified)))
        .catch(() => {});
    }

    loadProfile();
  }, []);

  return (
    <GlassPanel className="rounded-3xl p-6">
      <SectionLoadingBar loading={loading} />

      {!loading && profile && (
        <>
          <div className="flex items-center gap-5">

            <div className="relative">

              {profile.avatar_url ? (
                <img
                  src={profile.avatar_url}
                  alt="Avatar"
                  className="h-24 w-24 rounded-full object-cover border-4 border-purple-500"
                />
              ) : (
                <div
                  className="flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-br from-purple-600 to-purple-600"
                  style={{ color: "var(--profile-brand-ink)" }}
                >
                  <User size={40} />
                </div>
              )}

              <div
                className="absolute bottom-0 right-0 rounded-full bg-purple-500 p-2"
                style={{ color: "var(--profile-brand-ink)" }}
              >
                <Camera size={16} />
              </div>

            </div>

            <div className="flex-1">

              <h2 className="flex flex-wrap items-center gap-2 text-3xl font-bold text-white">
                <span>{profile.display_name || "New User"}</span>
                {verified && <VerifiedBadge size="compact" className="profile-verified-badge" userId={profile?.id} />}
              </h2>

              <p className="text-purple-400">
                @{profile.username}
              </p>

              <p className="mt-2 text-gray-400">
                {profile.bio || "No bio yet."}
              </p>

            </div>

          </div>

          <Link
            href="/profile"
            className="mt-6 flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 to-purple-600 p-4 font-bold text-white transition hover:scale-105"
          >
            <Pencil size={18} />
            Edit Profile
          </Link>
        </>
      )}

    </GlassPanel>
  );
}