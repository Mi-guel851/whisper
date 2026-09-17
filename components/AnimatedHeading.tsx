"use client";

import { Fragment } from "react";
import { motion } from "framer-motion";
import { ease } from "@/lib/motion";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";

const LEAD = "Say what you actually think.";
const ACCENT = "Anonymously.";

/**
 * The hero headline, revealed word by word.
 *
 * The entrance cascades per *word* — six nodes for this line. A per-character
 * cascade here was once the worst frame budget on the site: 39 motion
 * components each animating an uncompositable `filter` on the largest text on
 * the page. Per-word keeps the left-to-right read at a fraction of the cost.
 *
 * The final word carries the marketing gradient (violet -> magenta -> ember,
 * from `.theme-accent-text`) as a static fill. An earlier version swept a
 * travelling highlight through every word; the landing's reference design
 * reads calmer with one gradient word and five white ones, so the shimmer
 * went away and the emphasis stayed.
 */
export default function AnimatedHeading({ className = "" }: { className?: string }) {
  const reduced = useSafeReducedMotion();

  const words = LEAD.split(" ");

  return (
    <h1 className={`hero-title ${className}`} style={{ color: "var(--bridge-text)" }}>
      {words.map((word, index) => (
        <Fragment key={`${word}-${index}`}>
          <motion.span
            // inline-block so the transform applies; the space that follows is a
            // real text node outside it, so the browser can still wrap here.
            className="inline-block"
            initial={
              reduced
                ? { opacity: 0 }
                : { opacity: 0, y: "0.35em", filter: "blur(10px)" }
            }
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            transition={{
              duration: reduced ? 0.2 : 0.66,
              delay: reduced ? 0 : index * 0.075,
              ease: ease.outExpo,
            }}
          >
            {word}
          </motion.span>{" "}
        </Fragment>
      ))}
      <motion.span
        className="theme-accent-text inline-block"
        initial={
          reduced
            ? { opacity: 0 }
            : { opacity: 0, y: "0.35em", filter: "blur(10px)" }
        }
        animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
        transition={{
          duration: reduced ? 0.2 : 0.66,
          delay: reduced ? 0 : words.length * 0.075,
          ease: ease.outExpo,
        }}
      >
        {ACCENT}
      </motion.span>
    </h1>
  );
}
