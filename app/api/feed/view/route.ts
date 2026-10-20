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
 * WHAT IT WILL NOT DO
 *
 *  - count a view by the post's own author (the trigger would happily do it;
 *    the rule is that you are not an audience for yourself),
 *  - count a view on an expired post,
 *  - count the same viewer twice on one post (the ledger's primary key is the
 *    deduplication; repeat views are a no-op, not an error),
 *  - trust the body for identity. The viewer is the session's user, always.
 */
const MAX_IDS = 200;

function missingTable(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  return /relation .* does not exist|could not find the table/i.test(error.message ?? "");
}

export async function POST(req: NextRequest) {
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

    const authHeader = req.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !anonKey || !serviceKey) {
      console.error("[feed/view] Supabase environment variables are not set.");
      return NextResponse.json({ error: "Server not configured" }, { status: 500 });
    }

    const supabaseAuth = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const accessToken = authHeader.slice("Bearer ".length);
    const {
      data: { user },
      error: userError,
    } = await supabaseAuth.auth.getUser(accessToken);
    if (userError || !user) {
      return NextResponse.json({ error: "Invalid session" }, { status: 401 });
    }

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
    const guard = consumeLocal("feed-impression", `${user.id}:${clientIp(req.headers)}`, 300, 60_000);
    if (guard) return rateLimitedResponse(guard);

    const supabaseAdmin: SupabaseClient = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    /* Which of these may this person legitimately view? One read decides it, so
       an id that was deleted, expired, or is their own post is never written. */
    const { data: rows, error: readError } = await supabaseAdmin
      .from("public_feed_posts")
      .select("id,author_id,expires_at,view_count")
      .in("id", postIds);

    if (readError) {
      console.error("[feed/view] post read failed:", readError.message);
      return NextResponse.json({ error: "Could not read posts" }, { status: 503 });
    }

    const now = Date.now();
    const countable = ((rows ?? []) as {
      id: string;
      author_id: string;
      expires_at: string;
      view_count: number | null;
    }[]).filter(
      (row) =>
        row.author_id !== user.id &&
        new Date(row.expires_at).getTime() > now
    );

    if (countable.length > 0) {
      const { error: insertError } = await supabaseAdmin
        .from("public_feed_post_views")
        .upsert(
          countable.map((row) => ({ post_id: row.id, viewer_id: user.id })),
          { onConflict: "post_id,viewer_id", ignoreDuplicates: true }
        );

      if (insertError && missingTable(insertError)) {
        /* No ledger on this deployment, so there is no way to deduplicate a
           view — and an inflated counter (every reload counting again) is worse
           than an honest zero. The client keeps what it has. */
        console.warn(
          "[feed/view] public_feed_post_views is missing; impressions cannot be recorded. " +
            "Apply supabase/migrations/202608030001_public_feed_metrics.sql."
        );
        return NextResponse.json({ counts: [] });
      }

      if (insertError) {
        console.error("[feed/view] impression insert failed:", insertError.message, insertError.code);
        return NextResponse.json({ error: "Could not record" }, { status: 503 });
      }
    }

    /* The database's trigger has already folded each landing row into
       `view_count`, so read the authoritative totals back rather than counting
       client-side. Only the ids this request was allowed to touch. */
    const ids = countable.map((row) => row.id);
    if (ids.length === 0) return NextResponse.json({ counts: [] });

    const { data: counts, error: countError } = await supabaseAdmin
      .from("public_feed_posts")
      .select("id,view_count")
      .in("id", ids);

    if (countError) {
      console.error("[feed/view] count read failed:", countError.message);
      return NextResponse.json({ counts: [] });
    }

    return NextResponse.json({
      counts: ((counts ?? []) as { id: string; view_count: number | null }[]).map((row) => ({
        post_id: row.id,
        view_count: Number(row.view_count) || 0,
      })),
    });
  } catch (error) {
    console.error("[feed/view] route error:", error);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}

/**
 * GET — a read-only health check for view recording.
 *
 * "Analytics still shows zero" has four possible causes and they look identical
 * from the outside: the page is not running the new bundle, the route is not
 * deployed, the ledger table is missing, or the counter trigger is gone. This
 * answers which one, without a database console:
 *
 *   curl -s -H "Authorization: Bearer <token>" https://…/api/feed/view
 *
 * It writes nothing. `countersBehindLedger > 0` with `ledgerRows > 0` is the
 * signature of a missing `public_feed_view_count_trigger`: views are being
 * recorded but never folded into the number the UI reads.
 */
export async function GET(req: NextRequest) {
  const checks: Record<string, unknown> = { route: "feed-view/2" };

  const authHeader = req.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  checks.serviceRoleConfigured = Boolean(serviceKey);
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return NextResponse.json({ error: "Server not configured", checks }, { status: 500 });
  }

  const supabaseAuth = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const {
    data: { user },
    error: userError,
  } = await supabaseAuth.auth.getUser(authHeader.slice("Bearer ".length));
  if (userError || !user) {
    return NextResponse.json({ error: "Invalid session", checks }, { status: 401 });
  }

  const supabaseAdmin: SupabaseClient = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  /* Is the ledger table reachable at all? */
  const ledger = await supabaseAdmin
    .from("public_feed_post_views")
    .select("post_id,viewer_id", { count: "exact", head: true });
  checks.ledgerTable = !ledger.error;
  if (ledger.error) checks.ledgerError = ledger.error.message;
  checks.ledgerRows = ledger.count ?? 0;

  /* Does the recorder function exist? An empty batch touches nothing. */
  const rpc = await supabaseAdmin.rpc("record_public_feed_impressions", { post_ids: [] });
  checks.recorderFunction = !rpc.error;
  if (rpc.error) checks.recorderError = `${rpc.error.code ?? ""} ${rpc.error.message}`.trim();

  /* Are the counters keeping up with the ledger? A delta here means the
     `view_count` trigger is missing, which is invisible from the feed. */
  const sample = await supabaseAdmin
    .from("public_feed_posts")
    .select("id,view_count")
    .order("created_at", { ascending: false })
    .limit(50);
  if (!sample.error) {
    const ids = (sample.data ?? []).map((row: { id: string }) => row.id);
    const counts = new Map(
      ((sample.data ?? []) as { id: string; view_count: number | null }[]).map((row) => [
        row.id,
        Number(row.view_count) || 0,
      ])
    );
    const rows = ids.length
      ? await supabaseAdmin.from("public_feed_post_views").select("post_id").in("post_id", ids)
      : { data: [], error: null };
    if (!rows.error) {
      const ledgerCounts = new Map<string, number>();
      for (const row of (rows.data ?? []) as { post_id: string }[]) {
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
      ? "the ledger table is missing — analytics cannot record"
      : !checks.recorderFunction
        ? "the recorder function is missing (the route still writes, so this is expected on an un-migrated database)"
        : (checks.countersBehindLedger as number) > 0
          ? "views are recorded but view_count is behind — the public_feed_view_count_trigger is missing"
          : "recording path looks healthy; a zero counter here means no other viewer has looked yet";

  return NextResponse.json({ checks });
}
