"use client";

import { useEffect, useRef } from "react";
import { Search, X } from "lucide-react";

/**
 * The hub's one search field.
 *
 * It is deliberately not a per-tab filter chip row. Four tabs each with their
 * own filters is four ways to ask the same question; a single field that
 * narrows whichever list you are looking at is the behaviour every social app
 * has landed on, and it survives the tab count changing.
 *
 * Two details worth keeping: the count pill is `aria-live="polite"` so a
 * screen reader hears "3 results" as the query narrows, and `/` focuses the
 * field from anywhere on the page (the keyboard affordance a list-heavy
 * surface is expected to have on desktop).
 */
export default function FriendSearchField({
  value,
  onChange,
  resultCount = null,
  placeholder = "Search friends…",
}: {
  value: string;
  onChange: (value: string) => void;
  /** Live count for the visible list; null hides the pill. */
  resultCount?: number | null;
  placeholder?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable) return;
      event.preventDefault();
      inputRef.current?.focus();
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="friend-search">
      <Search size={16} className="friend-search-icon" aria-hidden />

      <input
        ref={inputRef}
        type="search"
        className="friend-search-input"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label="Search friends"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
      />

      {value.length > 0 && resultCount !== null && (
        <span className="friend-search-count" aria-live="polite">
          {resultCount}
        </span>
      )}

      {value.length > 0 && (
        <button
          type="button"
          className="friend-search-clear"
          onClick={() => {
            onChange("");
            inputRef.current?.focus();
          }}
          aria-label="Clear search"
        >
          <X size={13} aria-hidden />
        </button>
      )}
    </div>
  );
}
