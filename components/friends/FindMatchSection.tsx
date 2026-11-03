"use client";

import { motion } from "framer-motion";
import { Loader2, Radar, Sparkles, UserPlus } from "lucide-react";

import { COUNTRIES } from "@/lib/countries";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";
import { respectMotion, spring, staggerContainer, staggerItem } from "@/lib/motion";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";
import RadarSweep from "@/components/RadarSweep";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import PersonAvatar from "./PersonAvatar";
import SectionHeader, { SectionBody } from "./SectionHeader";
import type { MatchCandidate } from "./types";

function regionLabel(countryCode: string | null | undefined) {
  if (!countryCode) return "Nearby";
  return COUNTRIES.find((country) => country.code === countryCode)?.name ?? "Nearby";
}

/**
 * Find a Match — the hub's one *moment*.
 *
 * It stays out of the tab bar on purpose. The four tabs are stable lists; a
 * radar is an event: you tap it, it sweeps, it answers, and it is over. Tucking
 * an event into a tab makes a one-shot gesture look like a permanent section.
 *
 * Results arrive as a two-column grid of faces rather than as a list of rows,
 * for the same reason. A list of rows says "here is more of the same"; a grid
 * of faces says "here is who the sweep turned up", and it fits twice as many
 * people in the same screen height — which matters because the whole promise
 * of this feature is *someone new*.
 */
export default function FindMatchSection({
  state,
  sweepMs,
  candidates,
  busyId,
  myCountryCode,
  onlineSet,
  hasMore,
  nameOf,
  isVerified,
  onScan,
  onScanAgain,
  onClose,
  onAddFriend,
}: {
  state: "idle" | "scanning" | "results";
  sweepMs: number;
  candidates: MatchCandidate[];
  busyId: string | null;
  myCountryCode: string | null | undefined;
  onlineSet: ReadonlySet<string>;
  hasMore: boolean;
  nameOf: (id: string) => string;
  isVerified: (id: string) => boolean;
  onScan: () => void;
  onScanAgain: () => void;
  onClose: () => void;
  onAddFriend: (id: string) => void;
}) {
  const reduced = useSafeReducedMotion();

  if (state === "idle") {
    return (
      <SectionBody>
        <div className="match-card">
          <span className="match-card-glow" aria-hidden />

          <span className="match-card-icon" aria-hidden>
            <Radar size={20} />
          </span>

          <span className="match-card-copy">
            <span className="match-card-title">Find a Match</span>
            <span className="match-card-detail">
              Sweep for people active in your region — your chosen country only, never a location.
            </span>
          </span>

          <motion.button
            type="button"
            className="match-card-scan"
            onClick={onScan}
            whileTap={reduced ? undefined : { scale: 0.95 }}
            transition={spring.snappy}
          >
            <Sparkles size={14} aria-hidden />
            Scan
          </motion.button>
        </div>
      </SectionBody>
    );
  }

  if (state === "scanning") {
    return (
      <SectionBody>
        <div className="match-scanning">
          <RadarSweep durationMs={sweepMs} />
        </div>
      </SectionBody>
    );
  }

  return (
    <section className="friend-section" aria-labelledby="friends-match-results">
      <SectionHeader
        id="friends-match-results"
        title="Matches on this sweep"
        count={candidates.length}
        countNoun={candidates.length === 1 ? "person" : "people"}
        action={{ label: "Close", onClick: onClose }}
      />

      <SectionBody className="mt-3">
        {candidates.length === 0 ? (
          <div className="match-empty">
            <Radar size={20} aria-hidden />
            <p className="match-empty-title">No matches on this sweep</p>
            <p className="match-empty-detail">
              Everyone who fits is already a friend, has a request in flight, or has opted out of the
              radar. New people appear as they join and set their country.
            </p>
          </div>
        ) : (
          <motion.ul
            className="match-grid"
            variants={respectMotion(staggerContainer(0.05), reduced)}
            initial="hidden"
            animate="visible"
          >
            {candidates.map((candidate) => {
              const online = onlineSet.has(candidate.profile_id);
              const sameRegion = Boolean(myCountryCode) && candidate.country_code === myCountryCode;
              const name = nameOf(candidate.profile_id);
              const busy = busyId === candidate.profile_id;

              return (
                <motion.li key={candidate.profile_id} variants={staggerItem} className="match-tile">
                  <PersonAvatar
                    src={generatedAvatarUrl(candidate.profile_id)}
                    size={56}
                    online={online}
                  />

                  <span className="match-tile-name">
                    <span className="match-tile-name-text">{name}</span>
                    {isVerified(candidate.profile_id) && <VerifiedBadge size="compact" userId={candidate.profile_id} />}
                  </span>

                  <span className="match-tile-region" data-same={sameRegion || undefined}>
                    {sameRegion ? "Your region" : regionLabel(candidate.country_code)}
                  </span>

                  {candidate.active_recent && <span className="match-tile-active">Active recently</span>}

                  <button
                    type="button"
                    className="match-tile-add"
                    onClick={() => onAddFriend(candidate.profile_id)}
                    disabled={busy}
                    aria-label={`Add ${name} as a friend`}
                  >
                    {busy ? (
                      <Loader2 size={15} className="animate-spin" aria-hidden />
                    ) : (
                      <>
                        <UserPlus size={15} aria-hidden />
                        Add
                      </>
                    )}
                  </button>
                </motion.li>
              );
            })}
          </motion.ul>
        )}

        {hasMore && (
          <button type="button" className="friend-more" onClick={onScanAgain}>
            <Radar size={15} aria-hidden />
            Scan again
          </button>
        )}
      </SectionBody>
    </section>
  );
}
