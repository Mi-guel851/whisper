import { Heart } from "lucide-react";
import type { CSSProperties } from "react";
import { LIKE_BURST_HEARTS } from "@/shared/likeBurst";

const BLUES = ["#38bdf8", "#0ea5e9", "#60a5fa", "#2563eb", "#7dd3fc", "#0d74d4"];

/** The like fountain. Remount (via `key`) to play it again. */
export function LikeBurstHearts() {
  return (
    <span className="feed-like-burst" aria-hidden>
      {LIKE_BURST_HEARTS.map((heart, index) => (
        <i
          key={index}
          style={
            {
              "--burst-x": heart.x,
              "--burst-y": heart.y,
              "--burst-r": heart.rotate,
              "--burst-s": heart.size,
              "--burst-d": heart.delay,
              "--burst-c": BLUES[index % BLUES.length],
            } as CSSProperties
          }
        >
          <Heart size={heart.size} fill="currentColor" strokeWidth={0} />
        </i>
      ))}
    </span>
  );
}
