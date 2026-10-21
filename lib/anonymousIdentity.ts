/** A neutral loading label, NOT a handle. Only profiles.anon_name is unique.
 * Hashing UUIDs into a finite local vocabulary can collide (and disagree with
 * the server); never present that as someone's anonymous identity. */
export function anonymousDisplayName(_userId?: string | null): string {
  void _userId; // Preserve the old caller signature without deriving a handle.
  return "Anonymous user";
}
