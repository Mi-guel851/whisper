/**
 * THE RULES OF A PINNED WHISPER — pure, so the tests can run them.
 *
 * X lets one post open a profile, and lets the account change which one. The
 * rules that decide whether a whisper may be pinned at all are here rather than
 * inside the screen, for one reason: they are the part that can be wrong in a
 * way nobody notices until a stranger's whisper is sitting at the top of
 * somebody's profile as their own headline.
 *
 * WHAT IS *NOT* HERE
 *
 * The one-pin-per-account rule is a primary key (`profile_pins.user_id`), and
 * who may pin what is a row policy in `202610170001_profile_pin.sql`. This file
 * only explains the same rule to the person tapping: which rows get the option,
 * what it says, and where the pinned card goes. The server is what enforces it —
 * a client that skipped every check here would still be refused.
 *
 * THE ONE REFUSAL WORTH SAYING OUT LOUD
 *
 * Whisper's whispers expire 24 hours after they are written, and nothing can
 * extend that (`202608080001`). A pinned whisper therefore disappears when the
 * whisper does — X's pinned posts do not. That is a fact of this feed, not a
 * bug, and it is the reason `pinRefusal` refuses an expired row instead of
 * offering a pin that would be gone before it was read.
 */
/** The label the card wears. One string, so grid and thread cannot drift. */
export const PIN_MARKER = "Pinned";

/**
 * How many whispers may open one profile. The database keeps this rule (the
 * constraint trigger in 202610270002); the clients pre-check it so the menu
 * can explain a full pin rail before offering a fourth pin.
 */
export const MAX_PROFILE_PINS = 3;
export const PIN_LIMIT_NOTE = "You can pin up to three whispers.";

/** X's own wording for the two menu entries. */
export const PIN_MENU_LABEL = "Pin to profile";
export const UNPIN_MENU_LABEL = "Unpin from profile";

/**
 * The composer's own prefix for a row that has no database row yet. Named here
 * rather than imported: this file is loaded bare by the tests, and a relative
 * import without an extension does not resolve under Node's type stripping.
 * `tests/feed-profile-pin.test.mjs` pins this literal to `lib/ownPosts.ts`, so
 * the two cannot drift apart.
 */
const PENDING_POST_PREFIX = "pending-";

/** The whisper's own window is the pin's window (see the note above). */
export const PIN_DETAIL = "On your profile, for as long as the whisper lasts";

export type PinnablePost = {
  id: string;
  author_id: string;
  expires_at?: string | null;
};

/** Why a whisper cannot be pinned — `null` means it can. */
export type PinRefusal = "not-own" | "pending" | "expired" | "not-verified";

export function pinRefusal(
  post: PinnablePost,
  viewerId: string | null | undefined,
  /**
   * Whether the viewer holds a live Whisper Verified badge. Pinning is a
   * badge privilege — the database refuses everyone else (the trigger in
   * 202610270002), and this is the same rule told to the person before they
   * tap. `null` / unknown reads as refused: an unresolved badge must never
   * offer a pin the server will reject.
   */
  viewerVerified: boolean | null = null,
  now: number = Date.now()
): PinRefusal | null {
  /* Not signed in, or somebody else's whisper. Pinning is an owner's act: the
     pinned card is the account's own headline, so it cannot be a stranger's
     words. The server refuses this too, against `author_id`. */
  if (!viewerId || post.author_id !== viewerId) return "not-own";
  if (viewerVerified !== true) return "not-verified";
  /* A row the composer put on screen has a client-minted id and no database
     row behind it yet — there is nothing to point a pin at. */
  if (post.id.startsWith(PENDING_POST_PREFIX)) return "pending";
  /* An expired whisper is already invisible; a pin on it would be a label on
     nothing. Unreadable timestamps are left to the server to judge. */
  const expiry = post.expires_at ? new Date(post.expires_at).getTime() : Number.NaN;
  if (Number.isFinite(expiry) && expiry <= now) return "expired";
  return null;
}

export function canPinPost(
  post: PinnablePost,
  viewerId: string | null | undefined,
  viewerVerified: boolean | null = null,
  now: number = Date.now()
): boolean {
  return pinRefusal(post, viewerId, viewerVerified, now) === null;
}

/**
 * The sentence for a refusal, for the case where the tap got that far. Safe to
 * show: no database text, no codes, nothing a user cannot act on.
 */
export function pinRefusalMessage(reason: PinRefusal): string {
  switch (reason) {
    case "not-verified":
      return "Pinning is available to Whisper Verified accounts.";
    case "not-own":
      return "You can only pin your own whispers.";
    case "pending":
      return "This whisper is still sending. Try again in a moment.";
    case "expired":
      return "That whisper has expired, so it can't be pinned.";
  }
}

export function pinMenuLabel(isPinned: boolean): string {
  return isPinned ? UNPIN_MENU_LABEL : PIN_MENU_LABEL;
}

/**
 * The pinned row, first.
 *
 * Returns the rows untouched when the pin is not among them — an expired or
 * deleted pin shows nothing rather than an empty slot at the top of a profile.
 * The caller fetches the pinned whisper separately when it is missing from the
 * loaded window, which is also how a pin older than the newest forty posts still
 * opens the profile.
 *
 * Stability matters more than cleverness here: everything except the pinned row
 * keeps the order the server sent, so the grid below the pin still reads newest
 * first.
 */
export function applyPin<T extends { post: { id: string } }>(
  rows: readonly T[],
  pinnedPostId: string | null | undefined
): { rows: T[]; pinnedKey: string | null } {
  const copy = [...rows];
  if (!pinnedPostId) return { rows: copy, pinnedKey: null };

  const index = copy.findIndex((row) => row.post.id === pinnedPostId);
  if (index === -1) return { rows: copy, pinnedKey: null };
  if (index === 0) return { rows: copy, pinnedKey: pinnedPostId };

  const [pinned] = copy.splice(index, 1);
  copy.unshift(pinned);
  return { rows: copy, pinnedKey: pinnedPostId };
}

/**
 * The multi-pin twin of `applyPin`: pinned rows lead the timeline in pin
 * order (oldest pin first), each exactly once, and the rest keep their
 * recency order with the pinned ids removed so nothing renders twice.
 */
export function applyPins<T extends { post: { id: string } }>(
  rows: readonly T[],
  pinnedIds: readonly string[]
): { rows: T[]; pinnedKeys: Set<string> } {
  const byId = new Map(rows.map((row) => [row.post.id, row]));
  const pinnedRows = pinnedIds
    .map((id) => byId.get(id))
    .filter((row): row is T => Boolean(row));
  const pinnedKeys = new Set(pinnedRows.map((row) => row.post.id));
  const rest = rows.filter((row) => !pinnedKeys.has(row.post.id));
  return { rows: [...pinnedRows, ...rest], pinnedKeys };
}

/**
 * Deleting the pinned whisper unpins it — the database cascades the row, and
 * this is the same answer for the copy already on screen.
 */
export function nextPinAfterDelete(
  pinnedPostId: string | null | undefined,
  deletedPostId: string
): string | null {
  return pinnedPostId === deletedPostId ? null : pinnedPostId ?? null;
}
