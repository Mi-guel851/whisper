"use client";

import { Check, Loader2, X } from "lucide-react";
import type { UsernameAvailability as Availability } from "@/lib/usernameAvailability";

/**
 * The live line under a username field: checking / available / taken /
 * invalid / couldn't-check, plus tappable checked-available suggestions
 * when the name is taken. Announced politely; the input keeps its own
 * single focus stroke — this never draws a second one.
 */
export default function UsernameAvailability({
  availability,
  onPick,
  variant = "auth",
}: {
  availability: Availability;
  onPick: (username: string) => void;
  variant?: "auth" | "profile";
}) {
  const { status, message, suggestions } = availability;
  if (status === "idle") return null;

  return (
    <div className={`username-availability is-${variant}`} aria-live="polite">
      <p className={`username-availability-line is-${status}`}>
        {status === "checking" && <Loader2 size={14} className="animate-spin" aria-hidden />}
        {status === "available" && <Check size={14} aria-hidden />}
        {(status === "taken" || status === "invalid") && <X size={14} aria-hidden />}
        <span>{message}</span>
      </p>
      {status === "taken" && suggestions.length > 0 && (
        <div className="username-availability-suggestions">
          <span>Try:</span>
          {suggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              className="username-availability-chip"
              onClick={() => onPick(suggestion)}
              aria-label={`Use username ${suggestion}`}
            >
              @{suggestion}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
