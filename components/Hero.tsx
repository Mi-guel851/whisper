"use client";

import { motion } from "framer-motion";
import { ArrowRight, Play } from "lucide-react";
import AnimatedHeading from "./AnimatedHeading";
import CountUp from "./home/CountUp";
import PhoneMockup from "./PhoneMockup";
import { ButtonLink } from "./Button";
import ShimmerButton from "./ui/ShimmerButton";
import { ease, respectMotion, staggerContainer, staggerItem } from "@/lib/motion";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";
import { useRouter } from "next/navigation";
import { Capacitor } from "@capacitor/core";
import { shouldShowPlatformChoice } from "@/lib/platformChoice";

const HEADING_SETTLE = 0.3;

/* The trust pill's avatar stack: the brand ramp in miniature — the same
   cyan → blue → purple the Start button, every primary control in the app and
   the app-wide canvas gradient are built from. The landing used to run a
   campaign palette of its own (violet, magenta, ember); it now wears the
   product's one gradient, so a visitor meets the same colour on the site as
   they do after signing in. */
const PILL_AVATARS = [
  { letter: "A", background: "#22d3ee" },
  { letter: "R", background: "#3b82f6" },
  { letter: "M", background: "#a855f7" },
];

/** The scoreboard under the CTAs. Numbers lead, labels whisper. */
const HERO_STATS = [
  { value: "2.4M+", label: "Messages received" },
  { value: "870K+", label: "Anonymous images" },
  { value: "99.9%", label: "Real-time delivery" },
];

/* -------------------------------------------------------------------------- */

/**
 * One of the glass notification chips orbiting the phone.
 *
 * Two layers on purpose: the outer one owns the entrance (sliding in from the
 * phone's side with a slight overshoot, like the reference design), and the
 * inner one owns the endless drift. Merging them into a single transform would
 * restart the float every time the entrance re-rendered.
 */
function HeroChip({
  side,
  className = "",
  delay = 0.9,
  children,
}: {
  side: "left" | "right";
  className?: string;
  delay?: number;
  children: React.ReactNode;
}) {
  const reduced = useSafeReducedMotion();

  return (
    <motion.div
      className={`hero-chip flex ${className}`}
      initial={reduced ? { opacity: 0 } : { opacity: 0, x: side === "left" ? -24 : 24 }}
      animate={reduced ? { opacity: 1 } : { opacity: 1, x: 0 }}
      transition={{ delay, duration: 0.6, ease: [0.34, 1.56, 0.64, 1] }}
    >
      <motion.div
        className="flex items-center gap-2.5"
        animate={reduced ? undefined : { y: [0, -6, 0] }}
        transition={{
          delay: delay + 0.7,
          duration: 5,
          repeat: Infinity,
          ease: "easeInOut",
        }}
      >
        {children}
      </motion.div>
    </motion.div>
  );
}

/* -------------------------------------------------------------------------- */

export default function Hero() {
  const reduced = useSafeReducedMotion();
  const router = useRouter();
  const handleCreateLink = (e: React.MouseEvent) => {
    e.preventDefault();
    let isNative = false;
    try { isNative = Capacitor.isNativePlatform(); } catch {}
    router.push(shouldShowPlatformChoice(isNative) ? "/choose-platform" : "/signup");
  };

  return (
    <section className="relative mx-auto grid max-w-7xl grid-cols-1 items-center gap-12 px-4 pb-12 pt-24 sm:px-8 sm:pb-20 sm:pt-28 lg:grid-cols-[1.05fr_0.95fr] lg:gap-8 lg:pb-24 lg:pt-32">
      {/* --- Copy column --- */}
      <motion.div
        className="relative z-10 text-center lg:text-left"
        variants={respectMotion(staggerContainer(0.075, HEADING_SETTLE), reduced)}
        initial="hidden"
        animate="visible"
      >
        {/* Trust pill: avatar stack + live pulse + today's volume. */}
        <motion.div
          variants={respectMotion(staggerItem, reduced)}
          className="home-pill mb-6 inline-flex max-w-full"
        >
          <span className="flex shrink-0 -space-x-1.5" aria-hidden>
            {PILL_AVATARS.map(({ letter, background }) => (
              <span
                key={letter}
                className="grid h-5 w-5 place-items-center rounded-full border-2 text-[8px] font-extrabold text-white"
                style={{ background, borderColor: "var(--theme-bg)" }}
              >
                {letter}
              </span>
            ))}
          </span>
          <span className="hero-chip-live shrink-0" aria-hidden />
          <span className="truncate">
            <CountUp to={120000} suffix="+" /> messages sent today
          </span>
        </motion.div>

        <AnimatedHeading className="mx-auto max-w-[15ch] lg:mx-0" />

        <motion.p
          variants={respectMotion(staggerItem, reduced)}
          className="mx-auto mt-5 max-w-md text-base leading-7 sm:text-[17px] sm:leading-[1.7] lg:mx-0"
          style={{ color: "var(--bridge-text-secondary)" }}
        >
          Your link. Your inbox. No names, no traces — just honest messages
          from the people who know you.
        </motion.p>

        <motion.div
          variants={respectMotion(staggerItem, reduced)}
          className="mt-8 flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-center lg:justify-start"
        >
          <ShimmerButton className="w-full sm:w-auto">
            <a
              href="/signup"
              onClick={handleCreateLink}
              className="premium-button premium-button-primary h-11 px-6 text-[15px] rounded-full w-full inline-flex items-center justify-center gap-2 font-bold whitespace-nowrap"
            >
              Create My Link
              <ArrowRight size={18} />
            </a>
          </ShimmerButton>
          <ButtonLink
            href="/#how-it-works"
            variant="outline"
            size="md"
            className="h-11 w-full sm:w-auto"
            icon={<Play size={15} fill="currentColor" />}
          >
            See how it works
          </ButtonLink>
        </motion.div>

        {/* No store badge here. The hero is the pitch, not the download page:
            the Play lockup sat under the wordmark's sight-line and crowded
            the CTA pair, and removing it is what makes the section read
            clean and premium. The Android offer lives in the banner under
            the hero, the menu, the closing CTA and the footer. */}

        {/* --- Scoreboard ---
            Three stats, two dividers and four gaps measured ~312px — wider
            than a 320px phone's 288px column, so the row overflowed its own
            section. Base sizes fit 288px; sm+ restores the full measure. */}
        <motion.div
          variants={respectMotion(staggerItem, reduced)}
          className="mt-9 flex flex-wrap items-center justify-center gap-x-4 gap-y-3 sm:gap-7 lg:justify-start"
        >
          {HERO_STATS.map((stat, index) => (
            <div key={stat.label} className="flex items-center gap-4 sm:gap-7">
              {index > 0 && (
                <span
                  aria-hidden
                  className="h-9 w-px shrink-0"
                  style={{ background: "rgba(255, 255, 255, 0.09)" }}
                />
              )}
              <div className="text-center lg:text-left">
                <p
                  className="text-lg font-extrabold leading-tight tracking-[-0.025em] tabular-nums sm:text-[22px]"
                  style={{ color: "var(--bridge-text)" }}
                >
                  {stat.value}
                </p>
                <p
                  className="mt-0.5 text-[11px] font-medium sm:text-xs"
                  style={{ color: "var(--bridge-text-muted)" }}
                >
                  {stat.label}
                </p>
              </div>
            </div>
          ))}
        </motion.div>
      </motion.div>

      {/* --- Device column ---
          The live CSS mockup (not a static render): an anonymous conversation
          playing out on the phone, side-on and larger than the old image, with
          the OS-level notification chips orbiting it. On phones the device
          leads — the reference layout — so the product is the first thing seen
          before the pitch. */}
      <motion.div
        className="relative order-first flex items-center justify-center lg:order-none"
        initial={reduced ? { opacity: 0 } : { opacity: 0, y: 44 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{
          duration: reduced ? 0.2 : 0.8,
          delay: reduced ? 0 : 0.4,
          ease: ease.outExpo,
        }}
      >
        <div className="relative w-fit">
          {/* Ambient bloom behind the device. */}
          <div
            aria-hidden
            className="pointer-events-none absolute left-1/2 top-1/2 -z-10 h-[130%] w-[170%] -translate-x-1/2 -translate-y-1/2 rounded-full"
            style={{
              background:
                "radial-gradient(closest-side, rgba(34, 211, 238, 0.22), rgba(139, 92, 246, 0.10) 55%, transparent 75%)",
              filter: "blur(30px)",
            }}
          />

          {/* Widths, not heights. The plate carries the hardware's own
              aspect ratio, so one number sizes the whole device — and the
              `lg` cap is a viewport-height calculation, not a taste call:
              the hero is `lg:sticky`, and a pinned block taller than the
              viewport leaves its bottom permanently below the fold (see the
              note in app/page.tsx). `49.33vh - 142px` is the widest 0.4933
              phone that still fits under the navbar and the section's
              padding. On tall screens the 300px cap wins and the device is
              full size. */}
          <PhoneMockup
            widthClassName="w-[min(62vw,244px)] sm:w-[286px] lg:w-[min(27vw,300px,calc(49.33vh-142px))]"
            className="phone-live"
          />

          {/* Chip: new message arriving (top-left). Mobile positions overlap the
              glass like a real notification — beside the phone, never past the
              viewport edge (see the compact sizing below 40rem). */}
          <HeroChip side="left" delay={1.0} className="left-[-14%] top-[5%] max-[22.5rem]:left-[-6%] sm:left-[-24%] sm:top-[7%] xl:left-[-38%]">
            <span
              aria-hidden
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-base"
              style={{
                background: "rgba(34, 211, 238, 0.16)",
                border: "1px solid rgba(34, 211, 238, 0.35)",
              }}
            >
              👻
            </span>
            <span>
              <span className="hero-chip-title block">New anonymous message</span>
              <span className="hero-chip-sub block">Just now · tap to read</span>
            </span>
            <span className="hero-chip-live" aria-hidden />
          </HeroChip>

          {/* Chip: who's on your link right now (top-right). */}
          <HeroChip side="right" delay={1.35} className="right-[-12%] top-[-3%] max-[22.5rem]:right-[-4%] sm:right-[-20%] sm:top-[-2%] xl:right-[-32%]">
            <span className="flex shrink-0 -space-x-1" aria-hidden>
              {PILL_AVATARS.map(({ letter, background }) => (
                <span
                  key={letter}
                  className="grid h-[18px] w-[18px] place-items-center rounded-full border-[1.5px] text-[7px] font-extrabold text-white"
                  style={{ background, borderColor: "rgba(14, 14, 26, 0.9)" }}
                >
                  {letter}
                </span>
              ))}
            </span>
            <span>
              <span className="hero-chip-title block">12 viewing</span>
              <span className="hero-chip-sub block">your link now</span>
            </span>
          </HeroChip>

          {/* Chip: today's volume (bottom-right). */}
          <HeroChip side="right" delay={1.7} className="bottom-[15%] right-[-10%] flex-col max-[22.5rem]:right-[-3%] sm:bottom-[16%] sm:right-[-18%] xl:right-[-28%]">
            <span className="text-center">
              <span className="block text-[22px] font-black leading-none tracking-[-0.03em] text-white">
                +18
              </span>
              <span className="hero-chip-sub block">new today</span>
            </span>
          </HeroChip>

          {/* Chip: a reaction landing (bottom-left). */}
          <HeroChip side="left" delay={2.05} className="bottom-[3%] left-[-12%] max-[22.5rem]:left-[-5%] sm:bottom-[4%] sm:left-[-22%] xl:left-[-34%]">
            <span aria-hidden className="text-lg leading-none">❤️</span>
            <span>
              <span className="hero-chip-title block">Someone reacted</span>
              <span className="hero-chip-sub block">to your reply</span>
            </span>
          </HeroChip>
        </div>
      </motion.div>
    </section>
  );
}
