/**
 * In-memory stand-in for lib/supabase/admin's service client — enough surface
 * for the moderation engine's blocklist read:
 *
 *   admin.from("blocked_keywords").select(...).eq("active", true).limit(n)
 */

const KEYWORDS = [
  { keyword: "kill yourself", category: "threat", severity: "block" },
  { keyword: "kys", category: "threat", severity: "block" },
  { keyword: "i will find you", category: "threat", severity: "block" },
  { keyword: "i will kill you", category: "threat", severity: "block" },
  { keyword: "hang yourself", category: "threat", severity: "block" },
  { keyword: "nigger", category: "slur", severity: "block" },
  { keyword: "nigga", category: "slur", severity: "block" },
  { keyword: "faggot", category: "slur", severity: "block" },
  { keyword: "cunt", category: "slur", severity: "block" },
  { keyword: "retard", category: "slur", severity: "block" },
  { keyword: "slut", category: "harassment", severity: "block" },
  { keyword: "whore", category: "harassment", severity: "block" },
  { keyword: "nobody likes you", category: "harassment", severity: "review" },
  { keyword: "porn", category: "sexual", severity: "block" },
  { keyword: "onlyfans", category: "spam", severity: "block" },
];

export function getSupabaseAdmin() {
  return {
    from(table) {
      if (table !== "blocked_keywords") {
        throw new Error(`unexpected table in moderation test: ${table}`);
      }
      const query = {
        select() {
          return query;
        },
        eq() {
          return query;
        },
        limit() {
          return Promise.resolve({ data: KEYWORDS, error: null });
        },
        then(resolve) {
          return Promise.resolve({ data: KEYWORDS, error: null }).then(resolve);
        },
      };
      return query;
    },
  };
}
