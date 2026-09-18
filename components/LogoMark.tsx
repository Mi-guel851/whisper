/**
 * Logo mark.
 *
 * The brand gradient in a small rounded square wrapped around the ghost glyph,
 * optionally followed by the "Whisper" wordmark. Used where the app needs its
 * own mark at chrome scale — the dashboard app bar and the web app's bar.
 *
 * Drawn as inline SVG rather than the /ghost.png asset: at 26px, beside 15px
 * type, the raster ghost's drop shadow read as a smudge and its interior
 * detail disappeared. The vector glyph stays crisp at any density and costs no
 * request. The gradient is the app's existing brand gradient — no new colors.
 *
 * `components/Logo.tsx` (the raster ghost + wordmark) is untouched: the
 * marketing header and footer still use it.
 */
export default function LogoMark({
  size = 26,
  glyph = 16,
  wordmark = false,
  className = "",
}: {
  /** Side of the rounded square, in px. */
  size?: number;
  /** Side of the ghost glyph inside it, in px. */
  glyph?: number;
  /** Render the "Whisper" wordmark beside the mark. */
  wordmark?: boolean;
  className?: string;
}) {
  return (
    <span className={`logo-mark-group ${className}`.trim()}>
      <span
        className="logo-mark"
        style={{ width: size, height: size, borderRadius: Math.max(6, Math.round(size * 0.31)) }}
        aria-hidden="true"
      >
        <svg
          width={glyph}
          height={glyph}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          focusable="false"
        >
          <path d="M12 3a7 7 0 0 0-7 7v9.6l2.3-1.9 2.2 1.9 2.5-1.9 2.5 1.9 2.2-1.9L19 19.6V10a7 7 0 0 0-7-7Z" />
          <path d="M9.6 10.4h.01" />
          <path d="M14.4 10.4h.01" />
        </svg>
      </span>
      {wordmark && <span className="logo-mark-wordmark">Whisper</span>}
    </span>
  );
}
