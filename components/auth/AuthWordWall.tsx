import { whisperLane } from "@/lib/whisperWords";

/**
 * THE AUTH WORD DRIFT — the same wall the native app paints behind its auth
 * shell (§3), as one pure-CSS marquee.
 *
 * Five full-width rows, alternating direction, 34–60 seconds per loop, each
 * row the whole screen twice over so the seam is never visible: the track
 * holds two identical runs and the keyframes shift exactly one run
 * (`translateX(-50%)`). Compositor-only — transform is the animated property
 * with `will-change`, so there is no JS per frame and no work for the main
 * thread while somebody types.
 *
 * The row table is the MIRROR of `AUTH_ROWS` in
 * `whisper-native/components/WordWall.tsx` — same tops, sizes, speeds,
 * directions and slants — and the text comes from the same `whisperLane`
 * slices of the shared dictionary. The two files are the two renderers of one
 * design; if you change one, change the other.
 *
 * `prefers-reduced-motion` pauses the rows (present, still), and the shell
 * paints its own vignette above this layer, so contrast against the form is
 * the dark card it has always been.
 */

type DriftRow = {
  key: string;
  top: string;
  fontSize: number;
  /** Seconds for one half-width shift — a full loop at this speed. */
  duration: number;
  leftward: boolean;
  rotate: number;
  /** whisperLane rotation, so rows never lead with the same word. */
  rotation: number;
};

const AUTH_ROWS: readonly DriftRow[] = [
  { key: "d0", top: "5%", fontSize: 38, duration: 46, leftward: true, rotate: -3, rotation: 0 },
  { key: "d1", top: "23%", fontSize: 24, duration: 60, leftward: false, rotate: 2, rotation: 11 },
  { key: "d2", top: "40%", fontSize: 32, duration: 34, leftward: true, rotate: -1.5, rotation: 23 },
  { key: "d3", top: "57%", fontSize: 22, duration: 52, leftward: false, rotate: 2.5, rotation: 31 },
  { key: "d4", top: "75%", fontSize: 42, duration: 40, leftward: true, rotate: -2, rotation: 47 },
];

/* Deterministic, module scope, no `Math.random()`: server render and client
   hydration must agree. One row's run = its lane's words, doubled, joined by
   the wall's middot — the same string the native rows paint. */
const RUNS: readonly string[] = AUTH_ROWS.map((row, index) => {
  const lane = whisperLane(index, AUTH_ROWS.length, row.rotation).join(" · ");
  return `${lane} · ${lane} · `;
});

export default function AuthWordWall() {
  return (
    <div className="auth-words" aria-hidden="true">
      {AUTH_ROWS.map((row, index) => (
        <div
          key={row.key}
          className="auth-words-row"
          style={{
            top: row.top,
            fontSize: row.fontSize,
            transform: `rotate(${row.rotate}deg)`,
          }}
        >
          <div
            className={`auth-words-track ${row.leftward ? "is-leftward" : "is-rightward"}`}
            style={{ animationDuration: `${row.duration}s` }}
          >
            <span className="auth-words-run">{RUNS[index]}</span>
            <span className="auth-words-run">{RUNS[index]}</span>
          </div>
        </div>
      ))}
      <div className="auth-words-fade" />
    </div>
  );
}
