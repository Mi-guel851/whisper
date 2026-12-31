"use client";
import PublicWhisperForm from "@/components/profile/SendWhisperSheet";
import type { PublicBadgeType } from "@/shared/membership";
/** Standalone public form on the all-dark premium ground. No word wall, no
 *  glass: the card and the conversion CTA carry the page. */
export default function PublicLinkPage({ username, hasAvatar, badge = null }: { username: string; hasAvatar: boolean; badge?: PublicBadgeType | null }) {
  return <main className="public-whisper-page">
    <div className="public-whisper-shell">
      <div className="public-whisper-card">
        <PublicWhisperForm username={username} hasAvatar={hasAvatar} badge={badge} />
      </div>
    </div>
  </main>;
}
