/**
 * The password rule for /change-password, and only for /change-password.
 * Native twin of `lib/forcedPasswordChange.ts` — same three rows, same predicate.
 */
import { PASSWORD_MIN_LENGTH } from "@/lib/passwordStrength";

export { PASSWORD_MIN_LENGTH };

export type ForcedPasswordCheck = {
  valid: boolean;
  checks: {
    length: boolean;
    digit: boolean;
    symbol: boolean;
  };
  met: 0 | 1 | 2 | 3;
};

export const FORCED_PASSWORD_RULES: ReadonlyArray<{
  key: keyof ForcedPasswordCheck["checks"];
  text: string;
}> = [
  { key: "length", text: `At least ${PASSWORD_MIN_LENGTH} characters` },
  { key: "digit", text: "At least one number" },
  { key: "symbol", text: "At least one special character" },
];

export function checkForcedPassword(password: string): ForcedPasswordCheck {
  const value = password ?? "";
  const checks = {
    length: value.length >= PASSWORD_MIN_LENGTH,
    digit: /\d/.test(value),
    symbol: /[^A-Za-z0-9\s]/.test(value),
  };
  const met = (Number(checks.length) + Number(checks.digit) + Number(checks.symbol)) as 0 | 1 | 2 | 3;
  return { valid: checks.length && checks.digit && checks.symbol, checks, met };
}

export const FORCED_PASSWORD_RULE_MESSAGE =
  "Use at least 8 characters with a number and a special character.";
