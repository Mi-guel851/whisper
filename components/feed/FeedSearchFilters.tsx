"use client";

import { memo, useEffect, useState, useSyncExternalStore } from "react";
import { CalendarDays, Check, Heart, Image as ImageIcon, Link2, SlidersHorizontal, Sparkles, BarChart3, X } from "lucide-react";

import { vibrate, HAPTIC } from "@/lib/haptics";
import { isSearchFilteringServerSide, subscribeSearchFiltering } from "@/lib/feedApi";
import {
  activeFilterChips,
  calendarDate,
  clearFilterToken,
  parseSearchQuery,
  toggleFilterToken,
  type FeedFilterChip,
  type FeedFilterKey,
} from "@/lib/feedSearchFilters";

/**
 * The filter row under the search box.
 *
 * X's search does not have a separate "advanced" screen any more: the operators
 * are typed into the same field and mirrored as chips under it. That is what
 * this is — the chips are a *view* of the query string, and every one of them
 * writes a token, so typing `filter:photos` lights the Photos chip and pressing
 * Photos types the token. One representation, no drift, and the search stays
 * shareable as a URL.
 *
 * The operators the chips cover are the ones a feed can actually answer with an
 * index already in place: media, polls, links, the verified badge, a like floor
 * and a date window. Author (`from:`) is a text field because a handle has to be
 * spelled, and the date fields are dates rather than "last week" presets that a
 * second person reading the same URL would interpret differently.
 */

const QUICK_TOGGLES: { token: string; label: string; icon: typeof ImageIcon }[] = [
  { token: "filter:photos", label: "Photos", icon: ImageIcon },
  { token: "filter:polls", label: "Polls", icon: BarChart3 },
  { token: "filter:links", label: "Links", icon: Link2 },
  { token: "filter:verified", label: "Verified", icon: Sparkles },
  { token: "min_likes:50", label: "50+ likes", icon: Heart },
];

const DAY_LABELS = [
  { days: 0, label: "Today" },
  { days: 6, label: "This week" },
  { days: 29, label: "This month" },
];

type Props = {
  /** The committed search string, tokens included. */
  value: string;
  onChange: (next: string) => void;
};

function FeedSearchFiltersBase({ value, onChange }: Props) {
  const filters = parseSearchQuery(value);
  const chips = activeFilterChips(filters);
  /* Optimistic before the first search: a filter row that warns on mount about
     a server it has not asked yet would be wrong most of the time. */
  const serverFiltering = useSyncExternalStore(subscribeSearchFiltering, isSearchFilteringServerSide, () => true);
  const [panelOpen, setPanelOpen] = useState(false);
  const [handle, setHandle] = useState(filters.author ?? "");
  const [likes, setLikes] = useState(filters.minLikes === null ? "" : String(filters.minLikes));
  const [since, setSince] = useState(filters.since ? filters.since.slice(0, 10) : "");
  const [until, setUntil] = useState(filters.until ? new Date(Date.parse(filters.until) - 1).toISOString().slice(0, 10) : "");

  /* The panel is a form over the same string, so a token removed from a chip
     above has to disappear from the fields below it. */
  useEffect(() => {
    setHandle(filters.author ?? "");
    setLikes(filters.minLikes === null ? "" : String(filters.minLikes));
    setSince(filters.since ? filters.since.slice(0, 10) : "");
    setUntil(filters.until ? new Date(Date.parse(filters.until) - 1).toISOString().slice(0, 10) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const commit = (next: string) => {
    vibrate(HAPTIC.tap);
    onChange(next);
  };

  const applyField = (key: FeedFilterKey, token: string | null) => commit(token ? setField(value, key, token) : clearFilterToken(value, key));

  const quickChip = (chip: { token: string; label: string; icon: typeof ImageIcon }) => {
    const Icon = chip.icon;
    const pressed = chips.some((active) => active.token === chip.token);
    return (
      <button
        key={chip.token}
        type="button"
        className={`feed-filter-chip${pressed ? " is-on" : ""}`}
        aria-pressed={pressed}
        onClick={() => commit(toggleFilterToken(value, chip.token))}
      >
        <Icon size={13} aria-hidden />
        {chip.label}
        {pressed ? <Check size={12} aria-hidden /> : null}
      </button>
    );
  };

  const activeChip = (chip: FeedFilterChip) => (
    <button
      key={chip.key}
      type="button"
      className="feed-filter-active"
      onClick={() => commit(clearFilterToken(value, chip.key))}
      aria-label={`Remove filter ${chip.label}`}
    >
      {chip.label}
      <X size={12} aria-hidden />
    </button>
  );

  return (
    <div className="feed-filters">
      <div className="feed-filter-row" role="group" aria-label="Search filters">
        {QUICK_TOGGLES.map(quickChip)}
        {DAY_LABELS.map((day) => {
          const token = `since:${calendarDate(day.days)}`;
          const pressed = Boolean(filters.since && filters.since.slice(0, 10) === calendarDate(day.days));
          return (
            <button
              key={day.label}
              type="button"
              className={`feed-filter-chip${pressed ? " is-on" : ""}`}
              aria-pressed={pressed}
              onClick={() => {
                /* Presets are exclusive: two "since" dates cannot both apply,
                   and the newest one is the narrower answer. */
                const without = clearFilterToken(value, "since");
                commit(pressed ? without : [without, token].filter(Boolean).join(" "));
              }}
            >
              <CalendarDays size={13} aria-hidden />
              {day.label}
            </button>
          );
        })}
        <button
          type="button"
          className={`feed-filter-chip feed-filter-more${panelOpen ? " is-on" : ""}`}
          aria-expanded={panelOpen}
          onClick={() => {
            vibrate(HAPTIC.tap);
            setPanelOpen((open) => !open);
          }}
        >
          <SlidersHorizontal size={13} aria-hidden />
          More
        </button>
      </div>

      {chips.length > 0 && (
        <div className="feed-filter-active-row" aria-label="Active filters">
          {chips.map(activeChip)}
          <button type="button" className="feed-filter-clear" onClick={() => commit(clearAll(value))}>
            Clear all
          </button>
        </div>
      )}

      {filters.invalid.length > 0 && (
        <p className="feed-filter-error" role="status">
          {filters.invalid.join(", ")} {filters.invalid.length === 1 ? "isn't" : "aren't"} a filter we can read — use a
          date like 2026-10-01 or a whole number of likes.
        </p>
      )}

      {/* A DATABASE WITHOUT THE SEARCH MIGRATION IS A NARROWER ANSWER, and the
          one thing this row must not do is present it as the same answer. The
          filters still apply — over the page that has been loaded — so a photo
          search can honestly say "nothing on this page" while older photos
          exist. Detected from the first failed call, hence the subscription. */}
      {chips.length > 0 && !serverFiltering && (
        <p className="feed-filter-note" role="status">
          Filters cover the posts loaded so far — this server hasn't had the search update applied.
        </p>
      )}

      {panelOpen && (
        <div className="feed-filter-panel">
          <label className="feed-filter-field">
            <span>From</span>
            <input
              type="text"
              value={handle}
              placeholder="@handle"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(event) => setHandle(event.target.value.replace(/^@/, "").replace(/\s+/g, ""))}
              onBlur={() => applyField("author", handle ? `from:${handle}` : null)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  applyField("author", handle ? `from:${handle}` : null);
                }
              }}
              aria-label="Only posts from this username"
            />
          </label>

          <label className="feed-filter-field">
            <span>Min likes</span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              value={likes}
              placeholder="0"
              onChange={(event) => setLikes(event.target.value.replace(/[^\d]/g, ""))}
              onBlur={() => applyField("minLikes", likes ? `min_likes:${likes}` : null)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  applyField("minLikes", likes ? `min_likes:${likes}` : null);
                }
              }}
              aria-label="Minimum likes"
            />
          </label>

          <label className="feed-filter-field">
            <span>Since</span>
            <input
              type="date"
              value={since}
              max={until || undefined}
              onChange={(event) => {
                setSince(event.target.value);
                applyField("since", event.target.value ? `since:${event.target.value}` : null);
              }}
              aria-label="Posts on or after this date"
            />
          </label>

          <label className="feed-filter-field">
            <span>Until</span>
            <input
              type="date"
              value={until}
              min={since || undefined}
              onChange={(event) => {
                setUntil(event.target.value);
                applyField("until", event.target.value ? `until:${event.target.value}` : null);
              }}
              aria-label="Posts on or before this date"
            />
          </label>
        </div>
      )}
    </div>
  );
}

/**
 * Replaces one filter token in the string, leaving the free text and the other
 * tokens intact. `clearFilterToken` is the removal half; this is the write half.
 */
function setField(raw: string, key: FeedFilterKey, token: string): string {
  const without = clearFilterToken(raw, key);
  return `${without} ${token}`.trim();
}

/** Everything but the free text — "Clear filters", not "clear the search term". */
function clearAll(raw: string): string {
  const filters = parseSearchQuery(raw);
  return filters.text;
}

export const FeedSearchFilters = memo(FeedSearchFiltersBase);
export default FeedSearchFilters;
