import { getSupabaseAdmin } from "@/lib/supabase/admin";
import {
  abuseMessage,
  analyzeFeedDraft,
  type AbuseKind,
  type AbuseVerdict,
} from "@/shared/feedAbusePolicy";

/**
 * The server half of the structural abuse rules in `shared/feedAbusePolicy.ts`.
 *
 * The policy itself judges text and is deliberately pure, so it can run inside a
 * composer keystroke. Two of its rules need facts only the server has:
 *
 *   - whether this exact text was already published by this account today, and
 *   - how old the account is (links are held back for the first day, the classic
 *     spam ramp).
 *
 * Both are read here, with the service role, and never trusted from the client.
 * Nothing in this module throws: if the context cannot be read, the policy still
 * runs with what it has, because a database blip must not become a moderation
 * bypass *or* a publishing outage. Content moderation itself (keywords, the
 * provider classifier, the three-strike system) is a different layer and lives
 * in `engine.ts` / `publicContent.ts`.
 */

export type FeedAbuseCheck = AbuseVerdict & {
  /** Null when the account's own creation date could not be read. */
  accountAgeHours: number | null;
  /** True when recent posts could not be read, so duplicate rules were skipped. */
  contextIncomplete: boolean;
};

const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;
const RECENT_LIMIT = 40;

/** The message a refused author sees — one sentence, from the shared policy. */
export { abuseMessage };

export async function checkFeedAbuse(input: {
  userId: string;
  body: string;
  kind: AbuseKind;
}): Promise<FeedAbuseCheck> {
  let recentBodies: string[] = [];
  let accountAgeHours: number | null = null;
  let contextIncomplete = false;

  try {
    const admin = getSupabaseAdmin();

    const [recent, account] = await Promise.all([
      admin
        .from("public_feed_posts")
        .select("body")
        .eq("author_id", input.userId)
        .gte("created_at", new Date(Date.now() - RECENT_WINDOW_MS).toISOString())
        .order("created_at", { ascending: false })
        .limit(RECENT_LIMIT),
      admin.auth.admin.getUserById(input.userId),
    ]);

    if (recent.error) {
      contextIncomplete = true;
      console.warn("[feed-abuse] recent posts unavailable:", recent.error.message);
    } else {
      recentBodies = (recent.data ?? [])
        .map((row) => (typeof row.body === "string" ? row.body : ""))
        .filter(Boolean);
    }

    /* Account age comes from GoTrue, not `profiles.created_at` — the profile
       timestamp is writable by its owner, which is exactly the column a spammer
       would prefer we trusted. An unknown age skips the new-account rule. */
    const createdAt = account?.data?.user?.created_at;
    if (createdAt) {
      const parsed = Date.parse(createdAt);
      if (Number.isFinite(parsed)) accountAgeHours = (Date.now() - parsed) / 3_600_000;
    }
  } catch (err) {
    contextIncomplete = true;
    console.warn("[feed-abuse] context unavailable:", err instanceof Error ? err.message : String(err));
  }

  const verdict = analyzeFeedDraft(input.body, {
    kind: input.kind,
    recentBodies,
    accountAgeHours,
  });
  return { ...verdict, accountAgeHours, contextIncomplete };
}

/**
 * Record a refused or flagged draft in `moderation_events`, the same table the
 * keyword and provider verdicts write to, so one admin queue shows every kind of
 * moderation decision. Never throws: a logging failure must not change the
 * answer the author already received.
 *
 * A structural refusal is NOT a strike. Strikes exist for prohibited content;
 * a duplicate post or a wall of characters is a five-second fix, and turning it
 * into a step toward a permanent ban would be indefensible.
 */
export async function logFeedAbuse(
  verdict: AbuseVerdict,
  input: { userId: string; contentId?: string | null; contentType: "post" | "reply" },
): Promise<void> {
  const codes = [...verdict.rejections, ...verdict.reviews].map((violation) => violation.code);
  if (codes.length === 0) return;
  const action = verdict.verdict === "reject" ? "blocked" : "flagged";
  try {
    const { error } = await getSupabaseAdmin().from("moderation_events").insert({
      content_id: input.contentId ?? null,
      content_type: input.contentType,
      user_id: input.userId,
      action,
      category: `abuse:${codes[0]}`.slice(0, 100),
      confidence: verdict.verdict === "reject" ? 1 : 0.5,
      reason: `Structural abuse guard: ${codes.join(", ")}`.slice(0, 300),
    });
    if (error) console.warn("[feed-abuse] moderation log failed:", error.message);
  } catch (err) {
    console.warn("[feed-abuse] moderation log error:", err instanceof Error ? err.message : String(err));
  }
}
