/**
 * ONE password rule for the whole product — web and native import the same
 * logic (the native copy at `whisper-native/lib/passwordStrength.ts` is
 * byte-identical; keep them in step).
 *
 * THE RULE
 *   A password is accepted only when it is
 *     • at least 8 characters, and
 *     • alphanumeric — it contains at least one letter AND at least one digit.
 *   Anything else cannot complete signup, on either platform.
 *
 * THE METER
 *   On top of the hard rule, a 0–4 score drives the strength bar the user
 *   sees while typing: length ≥ 12, mixed case, and a symbol each add a
 *   point. "Weak" is anything that fails the rule; "Fair" passes the rule;
 *   "Good"/"Strong" are progressively better than the minimum.
 */

export type PasswordCheck = {
  /** Meets the hard rule — the only thing that gates submit. */
  valid: boolean;
  /** 0–4, for the bar. 0–1 weak, 2 fair, 3 good, 4 strong. */
  score: 0 | 1 | 2 | 3 | 4;
  label: "Weak" | "Fair" | "Good" | "Strong";
  checks: {
    length: boolean;
    letter: boolean;
    digit: boolean;
    long: boolean;
    mixedCase: boolean;
    symbol: boolean;
  };
};

export const PASSWORD_MIN_LENGTH = 8;

export function checkPassword(password: string): PasswordCheck {
  const value = password ?? "";
  const checks = {
    length: value.length >= PASSWORD_MIN_LENGTH,
    letter: /[A-Za-z]/.test(value),
    digit: /\d/.test(value),
    long: value.length >= 12,
    mixedCase: /[a-z]/.test(value) && /[A-Z]/.test(value),
    symbol: /[^A-Za-z0-9\s]/.test(value),
  };
  const valid = checks.length && checks.letter && checks.digit;

  let score: 0 | 1 | 2 | 3 | 4 = 0;
  if (!valid) {
    score = value.length >= 4 && (checks.letter || checks.digit) ? 1 : 0;
  } else {
    const extras = Number(checks.long) + Number(checks.mixedCase) + Number(checks.symbol);
    score = extras >= 3 ? 4 : extras === 2 ? 3 : 2;
  }

  const label = score <= 1 ? "Weak" : score === 2 ? "Fair" : score === 3 ? "Good" : "Strong";
  return { valid, score, label, checks };
}

/** The single sentence shown when someone submits a password that fails the rule. */
export const PASSWORD_RULE_MESSAGE = "Use at least 8 characters with both letters and numbers.";
