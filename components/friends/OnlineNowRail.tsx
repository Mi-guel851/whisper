"use client";

import { motion } from "framer-motion";
import { spring } from "@/lib/motion";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";
import SectionHeader, { SectionBody } from "./SectionHeader";
import PersonAvatar from "./PersonAvatar";
import type { HubPerson } from "./types";

/**
 * Who is around right now — the first thing a social hub owes you.
 *
 * A horizontal rail rather than a list, because presence is a *glance*: the
 * question "is anyone about?" should be answerable without reading names, so
 * the faces carry the information and the labels are secondary. Tapping a face
 * opens that chat directly, which makes this the fastest path in the whole app
 * from opening the screen to sending a message.
 *
 * `moreCount` is everyone else online who is not in the rail — mostly people
 * you have not added. The `+N` tile hands off to the Active tab rather than
 * expanding in place, so this rail stays one row tall however busy the app
 * gets.
 */
export default function OnlineNowRail({
  people,
  moreCount,
  onOpen,
  onSeeAll,
  busyId = null,
}: {
  people: HubPerson[];
  moreCount: number;
  onOpen: (id: string) => void;
  onSeeAll: () => void;
  busyId?: string | null;
}) {
  const reduced = useSafeReducedMotion();
  const total = people.length + moreCount;

  if (total === 0) return null;

  return (
    <section className="friend-section" aria-labelledby="friends-online-now">
      <SectionHeader
        id="friends-online-now"
        title="Online now"
        live
        count={total}
        countNoun={total === 1 ? "person" : "people"}
        action={{ label: "See all", onClick: onSeeAll }}
      />

      <SectionBody delay={0.04}>
        <div className="friend-rail">
          {people.map((person, index) => (
            <motion.button
              key={person.id}
              type="button"
              className="rail-tile"
              onClick={() => onOpen(person.id)}
              disabled={busyId === person.id}
              aria-label={`Message ${person.name}`}
              initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.86, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ ...spring.snappy, delay: reduced ? 0 : index * 0.035 }}
              whileTap={reduced ? undefined : { scale: 0.93 }}
            >
              <PersonAvatar src={person.avatarUrl} size={58} online />
              <span className="rail-name">{person.name}</span>
            </motion.button>
          ))}

          {moreCount > 0 && (
            <motion.button
              type="button"
              className="rail-tile rail-tile-more"
              onClick={onSeeAll}
              aria-label={`See ${moreCount} more people online`}
              initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.86 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ ...spring.snappy, delay: reduced ? 0 : people.length * 0.035 }}
              whileTap={reduced ? undefined : { scale: 0.93 }}
            >
              <span className="rail-more">
                <span>+{moreCount}</span>
              </span>
              <span className="rail-name">more</span>
            </motion.button>
          )}
        </div>
      </SectionBody>
    </section>
  );
}
