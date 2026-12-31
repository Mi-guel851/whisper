"use client";
import PublicWhisperForm from "@/components/profile/SendWhisperSheet";
import type { PublicBadgeType } from "@/shared/membership";
/** Standalone public form: full-bleed brand gradient, no outer container —
 *  the profile card, Send pill and bottom conversion block sit directly on
 *  the background (NGL geometry, Whisper brand). */
export default function PublicLinkPage({ username, hasAvatar, badge = null }: { username: string; hasAvatar: boolean; badge?: PublicBadgeType | null }) {
  return <main className="public-whisper-page">
    <PublicWhisperForm username={username} hasAvatar={hasAvatar} badge={badge} />
  </main>;
}
