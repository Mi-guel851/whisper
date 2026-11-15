"use client";
import AuthWordWall from "@/components/auth/AuthWordWall";
import PublicWhisperForm from "@/components/profile/SendWhisperSheet";
/** Standalone public form; the word wall contains only Whisper's shared vocabulary. */
export default function PublicLinkPage({ username, hasAvatar }: { username: string; hasAvatar: boolean }) {
  return <main className="public-whisper-page">
    <AuthWordWall />
    <div className="public-whisper-card">
      <PublicWhisperForm username={username} hasAvatar={hasAvatar} />
    </div>
  </main>;
}
