import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { clientIp, consumeLocal, rateLimitedResponse } from "@/lib/apiGuard";

/**
 * Records feed impressions — the views behind every analytics number.
 *
 * WHY A ROUTE INSTEAD OF THE RPC
 *
 * `record_public_feed_impressions` is the documented writer, and it is still
 * called as a fallback. But it is a hand-applied database function, and the
 * version that has actually been deployed on this project is broken in a way
 * that silently discards whole batches: it lost the `on conflict ... do nothing`
 * that the ledger's `(post_id, viewer_id)` key requires, so the second view of a
 * post raises 23505, Postgres aborts the insert, and the client throws away the
 * entire batch. Views stop counting for anyone who has scrolled the feed for
 * more than a couple of seconds — which is everybody.
 *
 * Rewriting that function needs SQL. This route does not: it writes the same
 * ledger rows with the service role using `ignoreDuplicates`, which is a real
 * `ON CONFLICT DO NOTHING` by construction. It is correct on a database that has
 * the fix, on one that has the broken function, and on one where the function
 * was never created. The counter on the post is still maintained by the
 * database's own trigger, so the number the feed renders stays authoritative.
 *
 * WHY IT ALSO SERVES SIGNED-OUT READERS
 *
 * This is the reason the counters stayed at zero through three migrations. The
 * public feed is public — `Anyone can view active feed posts` is a policy, not
 * an aspiration — and most people who open a shared link are not signed in. The
 * signed-in ledger cannot represent them at all: `viewer_id` is `not null
 * references profiles(id)`. So before this, a signed-out reader counted for
 * exactly nothing, and the route answered 401 to a client that then discarded
 * the batch.
 *
 * A guest is now a first-class viewer, identified by an opaque random id in an
 * httpOnly cookie (`whisper-visitor`) and recorded in
 * `public_feed_post_guest_views`. Same dedupe rule, same counter trigger, one
 * number on the post. The visitor key is a random UUID and nothing else — no IP,
 * no fingerprint, no profile — because its only job is to stop one browser
 * inflating a count by refreshing.
 *
 * WHAT IT WILL NOT DO
 *
 *  - count a view by the post's own author (the trigger would happily do it;
 *    the rule is that you are not an audience for yourself),
 *  - count a view on an expired post,
 *  - count the same viewer twice on one post (the ledger's primary key is the
 *    deduplication; repeat views are a no-op, not an error),
 *  - trust the body for identity. The viewer is the session's user, or the
 *    cookie's visitor key, always.
 */
const MAX_IDS = 200;

/** The guest identity cookie. One year, httpOnly, same-site lax. */
const VISITOR_COOKIE = "whisper-visitor";
const VISITOR_MAX_AGE = 60 * 60 * 24 * 365;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Viewer =
  | { kind: "user"; id: string }
  | { kind: "guest"; key: string; isNew: boolean };

function missingTable(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  return /relation .* does not exist|could not find the table/i.test(error.message ?? "");
}

/**
 * Who is reading?
 *
 * A valid Bearer token wins. Anything else is a guest — including an expired or
 * revoked token, because somebody holding a dead session on a public feed is a
 * stranger, not an error. Their reads still count; they simply cannot write.
 *
 * The cookie is only trusted if it is a UUID. A cookie is attacker-controlled
 * input, and an arbitrary string would let one browser mint unlimited
 * `visitor_key`s and inflate a post. Anything that is not a UUID is replaced.
 */
async function resolveViewer(req: NextRequest): Promise<Viewer> {
  const authHeader = req.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (supabaseUrl && anonKey) {
      const supabaseAuth = createClient(supabaseUrl, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const {
        data: { user },
      } = await supabaseAuth.auth.getUser(authHeader.slice("Bearer ".length));
      if (user) return { kind: "user", id: user.id };
    }
  }

  const existing = req.cookies.get(VISITOR_COOKIE)?.value ?? "";
  if (UUID_RE.test(existing)) return { kind: "guest", key: existing.toLowerCase(), isNew: false };

  return { kind: "guest", key: crypto.randomUUID(), isNew: true };
}

function withVisitorCookie<T extends Response>(response: T, viewer: Viewer): T {
  if (viewer.kind !== "guest" || !viewer.isNew) return response;
  /* `cookies.set` lives on NextResponse; the plain `Response` the rate limiter
     returns does not carry it. Setting the header directly works for both and
     keeps this helper honest about what it needs. */
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.headers.append(
    "Set-Cookie",
    `${VISITOR_COOKIE}=${viewer.key}; Path=/; Max-Age=${VISITOR_MAX_AGE}; HttpOnly; SameSite=Lax${secure}`
  );
  return response;
}

export async function POST(req: NextRequest) {
  let viewer: Viewer | null = null;

  try {
    const body = await req.json().catch(() => null);
    const raw: unknown = body?.postIds;
    if (!Array.isArray(raw)) {
      return NextResponse.json({ error: "postIds must be an array" }, { status: 400 });
    }

    /* Dedupe here as well as in the database: a retried flush and a page that
       renders one post twice both send the same id more than once. */
    const postIds = [...new Set(raw.filter((id): id is string => typeof id === "string" && id.length > 0))].slice(
      0,
      MAX_IDS
    );

    if (postIds.length === 0) return NextResponse.json({ counts: [] });

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceKey) {
      console.error("[feed/view] Supabase environment variables are not set.");
      return NextResponse.json({ error: "Server not configured" }, { status: 500 });
    }

    const who = await resolveViewer(req);
    viewer = who;

    /* The IN-MEMORY limiter only, deliberately.
     *
     * `consume()` is the durable one, and it FAILS CLOSED: a database fault in
     * `rate_limit_consume` answers "retry in 30s" for every request. For a
     * money endpoint that is the right trade; for a view counter it silently
     * turns "analytics is broken" into "analytics is broken and the client is
     * retrying a 429 forever". The ledger's primary key already caps a script
     * at one row per post, and the body is capped at 200 ids, so the cheap
     * limiter is enough: it is a speed bump that cannot refuse a real reader.
     */
    const identity = who.kind === "user" ? who.id : who.key;
    const guard = consumeLocal("feed-impression", `${identity}:${clientIp(req.headers)}`, 300, 60_000);
    if (guard) return withVisitorCookie(rateLimitedResponse(guard), who);

    const supabaseAdmin: SupabaseClient = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    /* Which of these may this person legitimately view? One read decides it, so
       an id that was deleted, expired, or is their own post is never written. */
    const { data: rows, error: readError } = await supabaseAdmin
      .from("public_feed_posts")
      .select("id,author_id,expires_at,view_count")
      .in("id", postIds)
      .eq("hidden", false);

    if (readError) {
      console.error("[feed/view] post read failed:", readError.message);
      return NextResponse.json({ error: "Could not read posts" }, { status: 503 });
    }

    const liveRows = ((rows ?? []) as {
      id: string;
      author_id: string;
      expires_at: string;
      view_count: number | null;
    }[]).filter((row) => new Date(row.expires_at).getTime() > Date.now());

    // A direct POST to this endpoint must not count an impression for a post
    // the caller blocked/reported, even though the service role can read it.
    // Check both directions of each block, like the ranked feed and permalink.
    const blockedAuthors = new Set<string>();
    const reportedPosts = new Set<string>();
    if (who.kind === "user" && liveRows.length) {
      const authorIds = [...new Set(liveRows.map((row) => row.author_id))];
      const [outgoing, incoming, reports] = await Promise.all([
        supabaseAdmin.from("blocked_users").select("blocked_user_id")
          .eq("user_id", who.id).in("blocked_user_id", authorIds),
        supabaseAdmin.from("blocked_users").select("user_id")
          .eq("blocked_user_id", who.id).in("user_id", authorIds),
        supabaseAdmin.from("public_feed_reports").select("post_id")
          .eq("reporter_id", who.id).in("post_id", liveRows.map((row) => row.id)),
      ]);
      if (outgoing.error || incoming.error || reports.error) {
        console.error("[feed/view] viewer visibility check failed");
        return withVisitorCookie(NextResponse.json({ error: "Could not record" }, { status: 503 }), who);
      }
      for (const row of outgoing.data ?? []) blockedAuthors.add(row.blocked_user_id);
      for (const row of incoming.data ?? []) blockedAuthors.add(row.user_id);
      for (const row of reports.data ?? []) reportedPosts.add(row.post_id);
    }

    const countable = liveRows.filter((row) =>
      /* A guest has no account to exclude as author; signed-in authors never
         count toward their own posts, including through a shared link. */
      (who.kind === "guest" || row.author_id !== who.id) &&
      !blockedAuthors.has(row.author_id) && !reportedPosts.has(row.id)
    );

    if (countable.length > 0) {
      const table = who.kind === "user" ? "public_feed_post_views" : "public_feed_post_guest_views";

      /* Two separate calls rather than one variable row shape: `viewer_id` and
         `visitor_key` are different columns on different tables, and the client's
         insert type is keyed on the column names it was given. */
      const { error: insertError } =
        who.kind === "user"
          ? await supabaseAdmin
              .from("public_feed_post_views")
              .upsert(
                countable.map((row) => ({ post_id: row.id, viewer_id: who.id })),
                { onConflict: "post_id,viewer_id", ignoreDuplicates: true }
              )
          : await supabaseAdmin
              .from("public_feed_post_guest_views")
              .upsert(
                countable.map((row) => ({ post_id: row.id, visitor_key: who.key })),
                { onConflict: "post_id,visitor_key", ignoreDuplicates: true }
              );

      if (insertError && missingTable(insertError)) {
        /* No ledger on this deployment, so there is no way to deduplicate a
           view — and an inflated counter (every reload counting again) is worse
           than an honest zero. The client keeps what it has. */
        console.warn(
          `[feed/view] ${table} is missing; impressions cannot be recorded. ` +
            "Apply supabase/migrations/202610200004_repair_views_and_duplicate_notifications.sql " +
            "and 202610200005_public_feed_guest_views.sql."
        );
        return withVisitorCookie(NextResponse.json({ error: "Impression storage unavailable" }, { status: 503 }), who);
      }

      if (insertError) {
        console.error("[feed/view] impression insert failed:", insertError.message, insertError.code);
        return withVisitorCookie(NextResponse.json({ error: "Could not record" }, { status: 503 }), who);
      }
    }

    /* The database's trigger has already folded each landing row into
       `view_count`, so read the authoritative totals back rather than counting
       client-side. Only the ids this request was allowed to touch. */
    const ids = countable.map((row) => row.id);
    if (ids.length === 0) return withVisitorCookie(NextResponse.json({ counts: [] }), who);

    const { data: counts, error: countError } = await supabaseAdmin
      .from("public_feed_posts")
      .select("id,view_count")
      .in("id", ids);

    if (countError) {
      console.error("[feed/view] count read failed:", countError.message);
      return withVisitorCookie(NextResponse.json({ error: "Count read failed" }, { status: 503 }), who);
    }

    return withVisitorCookie(
      NextResponse.json({
        counts: ((counts ?? []) as { id: string; view_count: number | null }[]).map((row) => ({
          post_id: row.id,
          view_count: Number(row.view_count) || 0,
        })),
        viewer: who.kind,
      }),
      who
    );
  } catch (error) {
    console.error("[feed/view] route error:", error);
    const response = NextResponse.json({ error: "Server error" }, { status: 500 });
    return viewer ? withVisitorCookie(response, viewer) : response;
  }
}

/**
 * GET — a read-only health check for view recording.
 *
 * "Analytics still shows zero" has five possible causes and they look identical
 * from the outside: the page is not running the new bundle, the route is not
 * deployed, the signed-in ledger is missing, the guest ledger is missing, or the
 * counter trigger is gone. This answers which one, without a database console:
 *
 *   curl -s https://…/api/feed/view            # as a guest
 *   curl -s -H "Authorization: Bearer <token>" https://…/api/feed/view
 *
 * It writes nothing. `countersBehindLedger > 0` with `ledgerRows > 0` is the
 * signature of a missing counter trigger: views are being recorded but never
 * folded into the number the UI reads.
 */
export async function GET(req: NextRequest) {
  const checks: Record<string, unknown> = { route: "feed-view/3" };

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  checks.serviceRoleConfigured = Boolean(serviceKey);
  if (!supabaseUrl || !serviceKey) {
    return NextResponse.json({ error: "Server not configured", checks }, { status: 500 });
  }

  const viewer = await resolveViewer(req);
  checks.viewer = viewer.kind;

  const supabaseAdmin: SupabaseClient = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  /* Both ledgers, because either one missing produces the same symptom in the
     feed and they are fixed by different migrations. */
  const ledger = await supabaseAdmin
    .from("public_feed_post_views")
    .select("post_id", { count: "exact", head: true });
  checks.ledgerTable = !ledger.error;
  if (ledger.error) checks.ledgerError = ledger.error.message;
  checks.ledgerRows = ledger.count ?? 0;

  const guestLedger = await supabaseAdmin
    .from("public_feed_post_guest_views")
    .select("post_id", { count: "exact", head: true });
  checks.guestLedgerTable = !guestLedger.error;
  if (guestLedger.error) checks.guestLedgerError = guestLedger.error.message;
  checks.guestLedgerRows = guestLedger.count ?? 0;

  /* Does the recorder function exist? An empty batch touches nothing. */
  const rpc = await supabaseAdmin.rpc("record_public_feed_impressions", { post_ids: [] });
  checks.recorderFunction = !rpc.error;
  if (rpc.error) checks.recorderError = `${rpc.error.code ?? ""} ${rpc.error.message}`.trim();

  /* Are the counters keeping up with the ledgers? A delta here means a counter
     trigger is missing, which is invisible from the feed itself. */
  const sample = await supabaseAdmin
    .from("public_feed_posts")
    .select("id,view_count")
    .order("created_at", { ascending: false })
    .limit(50);

  if (!sample.error) {
    const posts = (sample.data ?? []) as { id: string; view_count: number | null }[];
    const ids = posts.map((row) => row.id);
    const counts = new Map(posts.map((row) => [row.id, Number(row.view_count) || 0]));

    const [signedIn, guests] = await Promise.all([
      ids.length
        ? supabaseAdmin.from("public_feed_post_views").select("post_id").in("post_id", ids)
        : Promise.resolve({ data: [], error: null }),
      ids.length && checks.guestLedgerTable
        ? supabaseAdmin.from("public_feed_post_guest_views").select("post_id").in("post_id", ids)
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (!signedIn.error && !guests.error) {
      const ledgerCounts = new Map<string, number>();
      for (const row of [
        ...((signedIn.data ?? []) as { post_id: string }[]),
        ...((guests.data ?? []) as { post_id: string }[]),
      ]) {
        ledgerCounts.set(row.post_id, (ledgerCounts.get(row.post_id) ?? 0) + 1);
      }
      let behind = 0;
      for (const [id, count] of counts) {
        if ((ledgerCounts.get(id) ?? 0) > count) behind += 1;
      }
      checks.sampledPosts = ids.length;
      checks.countersBehindLedger = behind;
    }
  }

  checks.verdict =
    !checks.ledgerTable
      ? "the signed-in ledger is missing — apply 202610200004_repair_views_and_duplicate_notifications.sql"
      : !checks.guestLedgerTable
        ? "the guest ledger is missing — signed-out readers cannot be counted; apply 202610200005_public_feed_guest_views.sql"
        : (checks.countersBehindLedger as number) > 0
          ? "views are recorded but view_count is behind — a counter trigger is missing (202610200005 re-creates both)"
          : "recording path looks healthy; a zero counter here means no other viewer has looked yet";

  return withVisitorCookie(NextResponse.json({ checks }), viewer);
}

