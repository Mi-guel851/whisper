"use client";

import { Check, X } from "lucide-react";
import { checkPassword } from "@/lib/passwordStrength";

/**
 * The live password checker under the "Password" field on signup.
 *
 * A four-segment bar coloured by score, the word next to it, and the three
 * things the rule actually requires, ticked as they are met. It renders
 * nothing until the user starts typing, so an empty form isn't shouting.
 */
const BAR_COLOURS = ["#ef4444", "#ef4444", "#f59e0b", "#22c55e", "#22d3ee"];

export default function PasswordStrength({ password }: { password: string }) {
  if (!password) return null;
  const result = checkPassword(password);
  const colour = BAR_COLOURS[result.score];

  const rows: { ok: boolean; text: string }[] = [
    { ok: result.checks.length, text: "At least 8 characters" },
    { ok: result.checks.letter, text: "Contains a letter" },
    { ok: result.checks.digit, text: "Contains a number" },
  ];

  return (
    <div className="mt-2 space-y-2" aria-live="polite">
      <div className="flex items-center gap-2">
        <div className="flex flex-1 gap-1">
          {[0, 1, 2, 3].map((i) => (
            <span
              key={i}
              className="h-1 flex-1 rounded-full transition-colors duration-200"
              style={{ background: i < result.score ? colour : "var(--auth-strength-track)" }}
            />
          ))}
        </div>
        <span className="text-xs font-semibold" style={{ color: colour }}>
          {result.label}
        </span>
      </div>
      <ul className="space-y-0.5">
        {rows.map((row) => (
          <li
            key={row.text}
            className="flex items-center gap-1.5 text-[12px]"
            style={{ color: row.ok ? "var(--auth-success)" : "var(--theme-text-muted, #7a7a8a)" }}
          >
            {row.ok ? <Check size={12} strokeWidth={3} /> : <X size={12} strokeWidth={2.5} />}
            {row.text}
          </li>
        ))}
      </ul>
    </div>
  );
}
