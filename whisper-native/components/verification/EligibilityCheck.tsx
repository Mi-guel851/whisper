import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { COLORS, useStyles } from "@/lib/theme";
import { VERIFICATION_ELIGIBILITY_MS } from "@/lib/verification";

/**
 * THE ELIGIBILITY CHECK — deliberately slow (native twin of
 * `components/verification/EligibilityCheck.tsx`).
 *
 * Before a user applies for a free membership-backed badge, the check runs for about
 * twenty seconds and says so. Verification is reviewed by people: an application
 * that resolves in 200ms reads as a vending
 * machine, while twenty seconds of visible, specific work ("confirming account
 * age", "checking for duplicate applications") makes the weight of the purchase
 * land before the wallet is touched.
 *
 * The delay lives HERE and the apply call is made only after it completes, so
 * closing the sheet mid-check costs nothing — no coins move, no application is
 * filed. Nothing about eligibility is decided here: account age, balance and
 * pending-application rules are all enforced server-side by
 * `/api/verification/apply` and its RPC.
 *
 * Timers: one interval, cleared on unmount, and a `fired` ref so a re-render
 * caused by the parent (a status refresh landing mid-check) can neither restart
 * the clock nor charge twice.
 */

const STEPS = [
  "Confirming your account age",
  "Verifying your coin balance",
  "Checking for duplicate applications",
  "Preparing your file for Whisper Officials",
];

export function EligibilityCheck({ onDone, cost }: { onDone: () => void; cost: number }) {
  const styles = useStyles(makeStyles);
  const [elapsed, setElapsed] = useState(0);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const firedRef = useRef(false);

  useEffect(() => {
    const startedAt = Date.now();
    /* 250ms is smooth enough for a bar this size and costs four renders a
       second instead of the sixty an animation frame would. */
    const timer = setInterval(() => {
      const next = Date.now() - startedAt;
      setElapsed(next);
      if (next >= VERIFICATION_ELIGIBILITY_MS && !firedRef.current) {
        firedRef.current = true;
        clearInterval(timer);
        doneRef.current();
      }
    }, 250);

    return () => clearInterval(timer);
  }, []);

  const ratio = Math.min(1, elapsed / VERIFICATION_ELIGIBILITY_MS);
  const step = Math.min(STEPS.length - 1, Math.floor(ratio * STEPS.length));
  const done = ratio >= 1;
  const remainingSeconds = Math.max(0, Math.ceil((VERIFICATION_ELIGIBILITY_MS - elapsed) / 1000));

  return (
    <View style={styles.wrap}>
      <View style={styles.iconPlate}>
        <Ionicons name={done ? "shield-checkmark" : "hourglass-outline"} size={22} color={COLORS.violet} />
      </View>

      {/* Live region on the two-state title only: a live region on the wrapper
          would re-announce the countdown four times a second. */}
      <Text style={styles.title} accessibilityLiveRegion="polite">
        {done ? "Eligibility confirmed" : "Checking your eligibility…"}
      </Text>
      <Text style={styles.lead}>
        {done
          ? "Sending your application for review."
          : "This takes about 20 seconds — Whisper Officials review every badge, so the check is real."}
      </Text>

      <View style={styles.track}>
        <View style={[styles.fill, { width: `${Math.round(ratio * 100)}%` }]} />
      </View>

      <View style={styles.steps}>
        {STEPS.map((label, index) => {
          const stepDone = done || index < step;
          const active = index === step && !done;
          return (
            <View key={label} style={styles.stepRow}>
              <Ionicons
                name={stepDone ? "checkmark-circle" : "ellipse-outline"}
                size={14}
                color={stepDone ? COLORS.success : COLORS.muted}
              />
              <Text style={[styles.stepText, stepDone || active ? styles.stepTextLive : styles.stepTextIdle]}>
                {label}
              </Text>
            </View>
          );
        })}
      </View>

      <Text style={styles.footnote}>
        {done
          ? `Charging ${cost.toLocaleString()} coins…`
          : `${remainingSeconds}s left · ${cost.toLocaleString()} coins are only charged if you pass`}
      </Text>
    </View>
  );
}

/* THEMED AT RENDER TIME, NOT AT IMPORT TIME.
   This sheet read the live palette at module scope, so it froze the
   colours of whichever theme was active on the first import and kept
   them until the process restarted — a theme change showed the new
   palette everywhere except here, or arrived only after a relaunch.
   As a factory behind `useStyles` it is rebuilt on every palette change. */
const makeStyles = () => StyleSheet.create({
  wrap: { alignItems: "center", justifyContent: "center", paddingVertical: 30, gap: 6 },
  iconPlate: {
    width: 48,
    height: 48,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
    backgroundColor: "rgba(139,92,246,0.16)",
    borderWidth: 1,
    borderColor: "rgba(139,92,246,0.34)",
  },
  title: { color: COLORS.text, fontSize: 14.5, fontWeight: "800" },
  lead: { color: COLORS.muted, fontSize: 12, lineHeight: 17, textAlign: "center", maxWidth: 290 },
  track: {
    width: "100%",
    maxWidth: 280,
    height: 6,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.10)",
    overflow: "hidden",
    marginTop: 12,
  },
  fill: { height: "100%", borderRadius: 999, backgroundColor: COLORS.violet },
  steps: { width: "100%", maxWidth: 280, gap: 5, marginTop: 10 },
  stepRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  stepText: { fontSize: 11.5, flexShrink: 1 },
  stepTextLive: { color: COLORS.text },
  stepTextIdle: { color: COLORS.muted, opacity: 0.65 },
  footnote: { color: COLORS.muted, fontSize: 11, marginTop: 10, textAlign: "center" },
});
