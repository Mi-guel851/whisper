/**
 * admin-get-analytics — the platform's numbers.
 *
 * Two kinds of figure, and the distinction is the point:
 *
 *   • PLATFORM aggregates — users, whispers, posts, coins held and spent,
 *     bans, the report queue. `admin_platform_stats` computes them, cached for
 *     five minutes. Every role with `analytics.view` sees these.
 *   • REVENUE — what people actually paid. Only `revenue.view` (superadmin and
 *     finance) sees it. An analyst can tell you how many users there are; they
 *     cannot tell you what the business earned. The two are separate
 *     permissions because "the dashboard shows numbers" is not the same
 *     decision as "this person may see the books".
 *
 * The revenue figures are aggregated here, from `coin_purchase_records`, rather
 * than by a new database function: they are a bounded read (one page, one
 * range) and the shape of the answer is still settling. `truncated` says so
 * honestly when the range holds more rows than the page cap.
 */

import { jsonResponse, methodNotAllowed, requireRole, serveAdmin } from "../_shared/adminAuth.ts";

const RANGES: Record<string, number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
};
const REVENUE_ROW_CAP = 5000;

type PurchaseRow = {
  amount_minor_units: number | null;
  currency: string | null;
  status: string | null;
  credited_at: string | null;
};

serveAdmin("admin-get-analytics", async (req) => {
  if (req.method !== "GET") return methodNotAllowed(["GET"]);

  const auth = await requireRole(req, "analytics.view");
  if (!auth.ok) return auth.response;
  const { supabase, admin } = auth.ctx;

  const params = new URL(req.url).searchParams;
  const rangeKey = params.get("range") ?? "30d";
  const days = RANGES[rangeKey] ?? 30;
  const force = params.get("refresh") === "1";
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  const { data: stats, error } = await supabase.rpc("admin_platform_stats", { p_force: force });
  if (error) {
    console.error("[admin-get-analytics] stats failed:", error.code, error.message);
    return jsonResponse(
      {
        error:
          error.code === "42883"
            ? "The statistics function is missing. Apply supabase/migrations/202609080001_admin_control_center.sql."
            : "Could not load the platform statistics.",
        code: "query_failed",
      },
      error.code === "42883" ? 400 : 500
    );
  }

  /* Read-only, so a view is not audited: an admin opening the dashboard fifty
     times an hour would bury the entries that matter. Opening an account IS
     audited (admin-get-user-detail), because that is a decision about a person. */
  const response: Record<string, unknown> = {
    range: rangeKey in RANGES ? rangeKey : "30d",
    since,
    platform: stats,
    revenue: null,
  };

  if (admin.permissions.includes("revenue.view")) {
    const { data: rows, error: revenueError } = await supabase
      .from("coin_purchase_records")
      .select("amount_minor_units, currency, status, credited_at")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(REVENUE_ROW_CAP);

    if (revenueError) {
      console.error("[admin-get-analytics] revenue failed:", revenueError.message);
      response.revenue = { available: false };
    } else {
      const byCurrency: Record<string, { currency: string; purchases: number; gross_minor_units: number }> = {};
      let credited = 0;
      for (const row of (rows ?? []) as PurchaseRow[]) {
        const currency = (row.currency ?? "NGN").toUpperCase();
        const bucket = (byCurrency[currency] ??= { currency, purchases: 0, gross_minor_units: 0 });
        bucket.purchases += 1;
        bucket.gross_minor_units += Number(row.amount_minor_units ?? 0);
        if (row.credited_at) credited += 1;
      }

      response.revenue = {
        available: true,
        currencies: Object.values(byCurrency).sort((a, b) => b.gross_minor_units - a.gross_minor_units),
        credited_purchases: credited,
        /* Amounts are minor units (kobo, cents) because that is what the payment
           provider settles in. The UI divides by 100 for the major unit. */
        truncated: (rows ?? []).length === REVENUE_ROW_CAP,
      };
    }
  }

  return jsonResponse(response);
});
