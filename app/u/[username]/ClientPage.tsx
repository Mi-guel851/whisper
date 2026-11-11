"use client";
import PublicWhisperForm from "@/components/profile/SendWhisperSheet";
/** No profile queries, realtime presence, stats, badges, bio or profile navigation. */
export default function PublicLinkPage({ username, hasAvatar }: { username: string; hasAvatar: boolean }) {
  return <main className="min-h-dvh px-4 py-12" style={{ background: "var(--theme-bg)", color: "var(--theme-text)" }}>
    <div className="mx-auto max-w-lg overflow-hidden rounded-[28px] border" style={{ background: "var(--theme-elevated)", borderColor: "var(--theme-border)" }}>
      <PublicWhisperForm username={username} hasAvatar={hasAvatar} />
    </div>
    <p className="mx-auto mt-5 max-w-lg text-center text-xs" style={{ color: "var(--theme-text-muted)" }}>Private replies. No public profile or activity is shown here.</p>
  </main>;
}
