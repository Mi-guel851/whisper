"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase/client";
import Background from "../components/Background";
import Hero from "../components/Hero";
import Navbar from "../components/Navbar";
import LandingTopDownloadBanner from "../components/home/LandingTopDownloadBanner";
import StatsStrip from "../components/home/StatsStrip";
import Features from "../components/Features";
import Testimonials from "../components/home/Testimonials";
import HowItWorks from "../components/HowItWorks";
import ClosingCTA from "../components/ClosingCTA";
import Footer from "../components/Footer";
import BrandedLoader from "../components/BrandedLoader";

export default function Home() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) {
        router.replace("/dashboard");
      } else {
        setChecking(false);
      }
    });
  }, [router]);

  /* THE SESSION GATE IS AN OVERLAY, NOT AN EARLY RETURN (2026-12-29).
   *
   * This page used to `return <BrandedLoader />` while it asked Supabase for a
   * session. The check runs in an effect, so it never resolved during render —
   * which meant the HTML the server sent for `/` was a spinner and nothing else.
   * Googlebot executes JavaScript and still saw the landing; the crawlers behind
   * AI answers (GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, CCBot) mostly
   * do not, so for them Whisper's front door was a blank page. "Fully indexed"
   * cannot happen to a document with no words in it.
   *
   * So the landing always renders, and the loader is a cover ON TOP of it while
   * the session check is in flight. Human behaviour is unchanged — the cover is
   * still opaque, still fades in late, and a signed-in visitor is still sent to
   * the dashboard — but the document now contains the hero, the features, the
   * steps and the footer no matter who asks for it.
   *
   * The gate cover keeps the landing's own colour scope: `theme-bg-gradient`
   * resolves against the LANDING tokens here, not the global (light) ones, so
   * there is still no white flash before the night canvas. */
  return (
    <main
      data-surface="dark"
      className="landing-dark-theme theme-bg-gradient min-h-screen relative overflow-x-hidden"
    >
      {checking && (
        <div
          className="fixed inset-0 z-[60] grid place-items-center"
          style={{ background: "var(--theme-bg)" }}
        >
          <BrandedLoader fullScreen={false} label="Loading Whisper" />
        </div>
      )}
      <Background />
      <div className="surface-grain" aria-hidden />

      {/* Sticky hero block.
          
          `lg:` only. The hero column is a single stack below `lg` — navbar,
          eyebrow, heading, copy, two CTAs, the store lockup, social proof and
          the device mockup come to roughly 1330px against a 740px phone
          viewport. A `sticky top-0` box that is taller than the viewport pins
          its top and leaves the rest of itself permanently below the fold, so
          the mockup, the social proof and — because they scroll *behind* it —
          the download banner and every section under it were unreachable on a
          phone. From `lg` the hero is two columns and comfortably shorter than
          the viewport, which is the only width where pinning does what it was
          meant to do. */}
      <div
        className="relative z-20 overflow-hidden lg:sticky lg:top-0"
        style={{
          background: "color-mix(in srgb, var(--theme-bg) 92%, transparent)",
          backdropFilter: "blur(12px)",
          WebkitBackdropFilter: "blur(12px)",
        }}
      >
        <Navbar />
        <Hero />
        {/* Blur feather at the bottom edge — frosts content scrolling under.
            Only meaningful while the block above is pinned, so it is `lg:` too:
            unpinned it would sit over the download banner and blur it. */}
        <div
          className="hidden lg:block"
          style={{
            position: "absolute",
            bottom: "-40px",
            left: 0,
            right: 0,
            height: "80px",
            backdropFilter: "blur(80px) saturate(180%)",
            WebkitBackdropFilter: "blur(80px) saturate(180%)",
            maskImage: "linear-gradient(to bottom, black 0%, transparent 100%)",
            WebkitMaskImage: "linear-gradient(to bottom, black 0%, transparent 100%)",
            pointerEvents: "none",
            zIndex: 30,
          }}
        />
      </div>

      {/* Top Android download banner — prominent at top of scrollable landing, before stats */}
      <LandingTopDownloadBanner />

      {/* Scrollable content */}
      <div className="relative z-10">
        <StatsStrip />
        <Features />
        <Testimonials />
        <HowItWorks />
        <ClosingCTA />
        <Footer />
      </div>
    </main>
  );
}
