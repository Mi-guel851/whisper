import Link from "next/link";

/**
 * Not-found for a public whisper link, same geometry as the live page:
 * dark-auth ground (#050508 + corner glows), no outer container, card + bottom block.
 * Says the link is unavailable without confirming the account existed.
 */
export default function PublicWhisperNotFound() {
  return (
    <main className="public-whisper-page">
      <div className="pw-column">
        <div className="pw-card">
          <div className="pw-card-header">
            <span className="pw-avatar pw-avatar-fallback" aria-hidden>W</span>
            <div className="min-w-0">
              <p className="pw-username"><span className="truncate">Whisper</span></p>
              <p className="pw-prompt-line">send me anonymous messages!</p>
            </div>
          </div>
          <div className="pw-message-area pw-status-area">
            <h1 className="text-lg font-bold">This link is unavailable</h1>
            <p className="mt-1 text-sm leading-relaxed" style={{ color: "var(--pw-tint-muted)" }}>
              The anonymous message link you opened doesn’t lead anywhere right now. Check the spelling, or get a link of your own.
            </p>
          </div>
        </div>
        <p className="pw-lock-row">🔒 anonymous q&amp;a</p>
        <Link href="/" className="pw-pill pw-send">Go to Whisper home</Link>
        <div className="pw-bottom">
          <p className="pw-social">👇 People are sending anonymous messages on Whisper 👇</p>
          <Link href="/signup" className="pw-pill pw-cta-shake">Get your own messages!</Link>
          <p className="pw-legal">
            <a href="/terms" className="underline-offset-2 hover:underline">Terms</a>
            {"  "}
            <a href="/privacy" className="underline-offset-2 hover:underline">Privacy</a>
          </p>
        </div>
      </div>
    </main>
  );
}
