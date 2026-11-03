/**
 * In-memory stand-in for @supabase/supabase-js, deep enough to run the real
 * public-feed post-creation route handlers end to end.
 *
 * Why this exists: the moderation guarantee is "a blocked post is never
 * inserted". That claim can only be tested by calling the actual route handler
 * and then looking at what the client was asked to insert. So every insert
 * into public_feed_posts is recorded in `state.inserts`, and the test asserts
 * on that array — not on a reimplementation of the route.
 *
 * The blocklist is served from the same stub, so the moderation engine runs
 * against real code and fake data, exactly as in
 * tests/verification/stubs/admin.mjs.
 */

export const SERVICE_ROLE_KEY = "service-role-key";
export const USER_ID = "11111111-1111-1111-1111-111111111111";
export const VALID_TOKEN = "valid-token";

/**
 * The fake blocklist. It contains `kill` — the term the hotfix is specified
 * against — plus every multi-word term from the starter list in
 * 202609160001_verification_and_moderation.sql, so the "all keywords use the
 * same system" claim is exercised on real phrases and not only on one word.
 */
export const KEYWORDS = [
  { keyword: "kill", category: "threat", severity: "block" },
  { keyword: "kill yourself", category: "threat", severity: "block" },
  { keyword: "kys", category: "threat", severity: "block" },
  { keyword: "i will find you", category: "threat", severity: "block" },
  { keyword: "i will kill you", category: "threat", severity: "block" },
  { keyword: "hang yourself", category: "threat", severity: "block" },
  { keyword: "slut", category: "harassment", severity: "block" },
  { keyword: "whore", category: "harassment", severity: "block" },
  { keyword: "bitch", category: "harassment", severity: "block" },
  { keyword: "retard", category: "slur", severity: "block" },
  { keyword: "retarded", category: "slur", severity: "block" },
  { keyword: "faggot", category: "slur", severity: "block" },
  { keyword: "nigger", category: "slur", severity: "block" },
  { keyword: "nigga", category: "slur", severity: "block" },
  { keyword: "n1gger", category: "evasion", severity: "block" },
  { keyword: "cunt", category: "slur", severity: "block" },
  { keyword: "fuck you", category: "harassment", severity: "block" },
  { keyword: "eat shit", category: "harassment", severity: "block" },
  { keyword: "you are worthless", category: "harassment", severity: "review" },
  { keyword: "nobody likes you", category: "harassment", severity: "review" },
  { keyword: "porn", category: "sexual", severity: "block" },
  { keyword: "xxx videos", category: "sexual", severity: "block" },
  { keyword: "nudes for", category: "sexual", severity: "block" },
  { keyword: "sexting", category: "sexual", severity: "review" },
  { keyword: "onlyfans", category: "spam", severity: "block" },
  { keyword: "dm me for", category: "spam", severity: "block" },
  { keyword: "follow my instagram", category: "spam", severity: "review" },
  { keyword: "double your money", category: "spam", severity: "block" },
  { keyword: "crypto giveaway", category: "spam", severity: "block" },
  { keyword: "free vbucks", category: "spam", severity: "block" },
  { keyword: "earn money fast", category: "spam", severity: "review" },
  { keyword: "click my link", category: "spam", severity: "review" },
  { keyword: "whatsapp me", category: "spam", severity: "review" },
];

export const state = {
  /** Rows handed to an insert into public_feed_posts. */
  inserts: [],
  /** Calls to create_whisper_creator_post — the RPC write path. */
  rpcWrites: [],
  moderationEvents: [],
  debits: [],
  refunds: [],
};

export function resetState() {
  state.inserts.length = 0;
  state.rpcWrites.length = 0;
  state.moderationEvents.length = 0;
  state.debits.length = 0;
  state.refunds.length = 0;
}

/** Every way this codebase can put a post in the public feed. */
export function feedWrites() {
  return state.inserts.length + state.rpcWrites.length;
}

/** A thenable chainable query builder, the shape supabase-js hands back. */
function makeQuery(result) {
  const builder = {
    _result: result,
    select: () => builder,
    insert: (rows) => {
      builder._inserted = rows;
      return builder;
    },
    update: () => builder,
    delete: () => builder,
    upsert: () => builder,
    eq: () => builder,
    neq: () => builder,
    in: () => builder,
    gt: () => builder,
    gte: () => builder,
    lt: () => builder,
    lte: () => builder,
    like: () => builder,
    ilike: () => builder,
    is: () => builder,
    not: () => builder,
    or: () => builder,
    order: () => builder,
    limit: () => builder,
    range: () => builder,
    single: async () => {
      if (builder._inserted) {
        state.inserts.push(...(Array.isArray(builder._inserted) ? builder._inserted : [builder._inserted]));
      }
      return builder._result;
    },
    maybeSingle: async () => builder._result,
    then(onFulfilled, onRejected) {
      return Promise.resolve(builder._result).then(onFulfilled, onRejected);
    },
  };
  return builder;
}

const CREATED_POST = {
  id: "post-0000",
  author_id: USER_ID,
  body: "",
  whisper_link: "/u/tester",
  created_at: "2026-09-25T00:00:00.000Z",
  expires_at: "2026-09-26T00:00:00.000Z",
  parent_post_id: null,
  view_count: 0,
  topic: null,
  image_preview: null,
  poll_options: null,
};

function makeClient(key) {
  const isService = key === SERVICE_ROLE_KEY;

  const rpc = async (name, args) => {
    if (name === "membership_feed_photo_limit") return { data: 10, error: null };
    if (name === "approve_feed_content") return { data: null, error: null };
    if (name === "record_public_moderation_violation") { state.moderationEvents.push({ action: "blocked", category: args?.p_category ?? "policy" }); return { data: { strikes: 1, banned: false, ban_id: null }, error: null }; }
    if (name === "admin_mark_sessions_revoked") return { data: null, error: null };
    switch (name) {
      case "consume_action_rate_limit":
        return { data: { allowed: true, retry_after_seconds: 120 }, error: null };
      case "rate_limit_consume":
        return { data: { allowed: true, retry_after_seconds: 30 }, error: null };
      case "user_is_banned":
        return { data: false, error: null };
      case "debit_whisper_coins":
        state.debits.push(2);
        return { data: 100, error: null };
      case "refund_whisper_coins_for":
        state.refunds.push(2);
        return { data: null, error: null };
      case "is_whisper_creator":
        return { data: true, error: null };
      case "create_whisper_creator_post":
        state.rpcWrites.push(args ?? {});
        return { data: { ...CREATED_POST, author_role: "whisper_creator" }, error: null };
      default:
        return { data: null, error: { message: `unexpected rpc in test: ${name}` } };
    }
  };

  const from = (table) => {
    switch (table) {
      case "blocked_keywords":
        return makeQuery({ data: KEYWORDS, error: null });
      case "moderation_events":
        return makeQuery({
          data: null,
          error: null,
          insert: undefined,
        });
      case "profiles":
        return makeQuery({
          data: { username: "tester", is_verified: false, verification_expires_at: null },
          error: null,
        });
      case "public_feed_posts":
        return makeQuery({ data: CREATED_POST, error: null });
      default:
        return makeQuery({ data: null, error: { message: `unexpected table in test: ${table}` } });
    }
  };

  /* moderation_events rows are recorded on insert, not on read. */
  const wrappedFrom = (table) => {
    const query = from(table);
    if (table !== "moderation_events") return query;
    const originalInsert = query.insert.bind(query);
    query.insert = (rows) => {
      state.moderationEvents.push(...(Array.isArray(rows) ? rows : [rows]));
      return originalInsert(rows);
    };
    return query;
  };

  return {
    auth: {
      getUser: async (token) =>
        token === VALID_TOKEN
          ? { data: { user: { id: USER_ID, email: "tester@example.com" } }, error: null }
          : { data: { user: null }, error: { message: "invalid token" } },
      getSession: async () => ({ data: { session: null }, error: null }),
    },
    from: wrappedFrom,
    rpc,
    channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
    removeChannel: () => {},
    ...(isService ? {} : {}),
  };
}

export function createClient(url, key) {
  return makeClient(key);
}
