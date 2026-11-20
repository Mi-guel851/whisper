"use client";
import AuthWordWall from "@/components/auth/AuthWordWall";
import PublicWhisperForm from "@/components/profile/SendWhisperSheet";
import type { BadgeType } from "@/shared/membership";
/** Standalone public form; the word wall contains only Whisper's shared vocabulary. */
export default function PublicLinkPage({ username, hasAvatar, badge = null }: { username: string; hasAvatar: boolean; badge?: BadgeType | null }) {
  return <main className="public-whisper-page">
    <AuthWordWall />
    <div className="public-whisper-card">
      <PublicWhisperForm username={username} hasAvatar={hasAvatar} badge={badge} />
    </div>
  </main>;
}
