/**
 * The temporary password an admin reset hands out.
 *
 * Lives in `_shared` rather than inside admin-reset-password/index.ts for one
 * reason: index.ts calls `Deno.serve` at module scope and imports from esm.sh,
 * so nothing outside the Edge Runtime can load it. Keeping the generator in a
 * module with no Deno globals and no remote imports means
 * tests/admin-password-reset.test.mjs can import it and actually run it, rather
 * than re-implementing the same regexes against the source text and calling
 * that a check.
 *
 * THE ALPHABET
 *
 * Four classes, minus the glyphs that are ambiguous when a password is read off
 * a screen and typed into a phone: `0`/`O`, `1`/`l`/`I`.
 *
 * Dropping five of sixty-two characters costs well under a bit of entropy per
 * position on a 12-character password — roughly 68 bits either way, against an
 * attacker who has to guess online through GoTrue. Readability is worth more
 * here than those bits, because the whole delivery mechanism is a human copying
 * this out of a modal and pasting it into a DM. `components/admin/
 * TempPasswordDialog.tsx` renders it large and monospace for the same reason.
 *
 * Symbols are restricted to ones that survive a chat app, a URL and an unquoted
 * shell: no quotes, no backslash, no backtick, no space.
 *
 * WHY THIS IS STRONGER THAN WHAT IT REPLACES
 *
 * lib/passwordStrength.ts asks for 8+ characters with a letter and a digit —
 * which is exactly the shape a machine-generated handover password has. The
 * replacement the user is asked for at /change-password has to be a
 * meaningfully different kind of secret (lib/forcedPasswordChange.ts), and
 * starting them off with all four classes is what makes that step feel like a
 * change rather than a chore.
 */

const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const LOWER = "abcdefghijkmnopqrstuvwxyz";
const DIGITS = "23456789";
const SYMBOLS = "!@#$%&*?+=";
const ALL = `${UPPER}${LOWER}${DIGITS}${SYMBOLS}`;

export const TEMP_PASSWORD_LENGTH = 12;

/**
 * Unbiased integer in [0, max). Rejection sampling, not `% max`.
 *
 * `crypto.getRandomValues` gives uniform bytes; taking a remainder does not,
 * because the top of the range has fewer preimages than the bottom. It is a
 * small bias at these alphabet sizes and a large one at 251, and the fix is two
 * lines, so there is no reason to ship the biased version.
 */
export function randomInt(max: number): number {
  if (!Number.isInteger(max) || max <= 0) throw new RangeError("max must be a positive integer");
  /* Largest multiple of `max` that fits in a 32-bit draw; anything at or above
     it is redrawn, so no residue is over-represented. */
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buffer = new Uint32Array(1);
  let value = 0;
  do {
    crypto.getRandomValues(buffer);
    value = buffer[0];
  } while (value >= limit);
  return value % max;
}

function pick(alphabet: string): string {
  return alphabet[randomInt(alphabet.length)];
}

/**
 * A 12-character temporary password with at least one of each class.
 *
 * One character is drawn from each class first, the rest from the union, and
 * the result is Fisher-Yates shuffled with the same CSPRNG — so the four
 * guaranteed characters are not sitting in the first four positions, where an
 * attacker who had guessed the scheme could narrow the search.
 */
export function generateTempPassword(): string {
  const chars = [pick(UPPER), pick(LOWER), pick(DIGITS), pick(SYMBOLS)];
  while (chars.length < TEMP_PASSWORD_LENGTH) chars.push(pick(ALL));

  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const swap = chars[i];
    chars[i] = chars[j];
    chars[j] = swap;
  }
  return chars.join("");
}
