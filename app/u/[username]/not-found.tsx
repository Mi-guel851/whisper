import Link from "next/link";

/**
 * Premium dark not-found for a public whisper link. Says the link is
 * unavailable without confirming whether the account ever existed, and
 * offers the same get-your-own door as the live page.
 */
export default function PublicWhisperNotFound() {
  return (
    <main className="public-whisper-page">
      <div className="public-whisper-shell">
        <div className="public-whisper-card">
          <div className="px-6 py-10 text-center sm:px-8">
            <p className="text-sm font-bold uppercase tracking-[0.18em]" style={{ color: "var(--profile-brand-blue-ink)" }}>
              Whisper
            </p>
            <h1 className="mt-3 text-2xl font-extrabold" style={{ color: "var(--theme-text)" }}>
              This link is unavailable
            </h1>
            <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed" style={{ color: "var(--theme-text-secondary)" }}>
              The anonymous message link you opened doesn’t lead anywhere right now. Check the spelling, or get a link of your own.
            </p>
            <Link
              href="/signup"
              className="pw-cta-shake mt-6 block rounded-full p-4 font-bold transition hover:opacity-90"
              style={{ color: "var(--profile-brand-ink)", background: "var(--profile-brand-gradient)", boxShadow: "var(--elev-1)" }}
            >
              Get your own anonymous messages
            </Link>
            <Link href="/" className="mt-4 inline-block text-sm font-semibold" style={{ color: "var(--theme-text-secondary)" }}>
              Go to Whisper home
            </Link>
          </div>
        </div>
      </div>
    </main>
  );
}
