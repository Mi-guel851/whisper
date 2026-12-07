/**
 * admin-get-reports — the moderation queue.
 *
 * `admin_reports_page` returns reports with the reported post's body and the
 * reported author's username. Neither is public: a post expires after 24 hours,
 * and the author is anonymous by design. That is why this is a server function
 * behind `reports.view` and not a query the browser can issue.
 */

import { jsonResponse, methodNotAllowed, requireRole, serveAdmin } from "../_shared/adminAuth.ts";
import { clampInt } from "../_shared/adminCore.ts";

const STATUSES = new Set(["all", "pending", "reviewing", "resolved", "dismissed"]);

serveAdmin("admin-get-reports", async (req) => {
  if (req.method !== "GET") return methodNotAllowed(["GET"]);

  const auth = await requireRole(req, "reports.view");
  if (!auth.ok) return auth.response;
  const { supabase } = auth.ctx;

  const params = new URL(req.url).searchParams;
  const statusParam = params.get("status") ?? "pending";
  const status = STATUSES.has(statusParam) ? statusParam : "pending";
  const limit = clampInt(params.get("limit"), 25, 1, 100);
  const offset = clampInt(params.get("offset"), 0, 0, 5000);

  const { data, error } = await supabase.rpc("admin_reports_page", {
    p_status: status,
    p_limit: limit,
    p_offset: offset,
  });

  if (error) {
    console.error("[admin-get-reports] query failed:", error.code, error.message);
    return jsonResponse(
      {
        error:
          error.code === "42883"
            ? "The moderation read model is missing. Apply supabase/migrations/202609080001_admin_control_center.sql."
            : "Could not load the report queue.",
        code: "query_failed",
      },
      error.code === "42883" ? 400 : 500
    );
  }

  /* The removal state of each reported post, so the Content page can show
     "removed" and offer a restore without a second function. One indexed read
     for the page's post ids; `admin_reports_page` predates the soft-delete
     columns and does not project them. */
  const page = (data ?? { reports: [], counts: {} }) as {
    reports: Array<Record<string, unknown>>;
    counts: Record<string, number>;
  };

  const postIds = page.reports
    .map((report) => report.post_id)
    .filter((id): id is string => typeof id === "string");

  if (postIds.length > 0) {
    const { data: posts, error: postsError } = await supabase
      .from("public_feed_posts")
      .select("id, hidden, deleted_at")
      .in("id", postIds);

    if (postsError) {
      console.error("[admin-get-reports] post state lookup failed:", postsError.message);
    } else {
      const byId = new Map((posts ?? []).map((post) => [post.id as string, post]));
      page.reports = page.reports.map((report) => {
        const post = typeof report.post_id === "string" ? byId.get(report.post_id) : undefined;
        return {
          ...report,
          post_hidden: post?.hidden === true,
          post_deleted_at: post?.deleted_at ?? null,
        };
      });
    }
  }

  return jsonResponse(page);
});
