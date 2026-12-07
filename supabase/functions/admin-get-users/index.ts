/**
 * admin-get-users — the Users table.
 *
 * The same read model the legacy route uses (`admin_users_page` /
 * `admin_users_count`, both service-role-only), with the same promise: a page
 * of rows, never the user base, and never an unmasked email or phone number.
 *
 * The masking happens here, on the server. A value that reaches the browser in
 * full can be read in full — from the network tab, from React DevTools, from a
 * screenshot — so "the table only renders the masked one" is a rendering
 * decision, not a privacy guarantee. The detail endpoint is the one place the
 * full values are returned, and that call is audited.
 */

import { jsonResponse, methodNotAllowed, requireRole, serveAdmin } from "../_shared/adminAuth.ts";
import { clampInt } from "../_shared/adminCore.ts";
import { isTempPasswordExpired, maskEmail, maskPhone } from "../_shared/adminMask.ts";

const STATUSES = new Set([
  "all",
  "active",
  "banned",
  "new",
  "high_coins",
  "recently_active",
  "pending_reset",
]);
const MAX_PAGE_SIZE = 50;

serveAdmin("admin-get-users", async (req) => {
  if (req.method !== "GET") return methodNotAllowed(["GET"]);

  const auth = await requireRole(req, "users.view");
  if (!auth.ok) return auth.response;
  const { supabase } = auth.ctx;

  const params = new URL(req.url).searchParams;
  const search = (params.get("q") ?? "").trim().slice(0, 120) || null;
  const statusParam = params.get("status") ?? "all";
  const status = STATUSES.has(statusParam) ? statusParam : "all";
  const limit = clampInt(params.get("limit"), 25, 1, MAX_PAGE_SIZE);
  const afterTs = params.get("afterTs");
  const afterId = params.get("afterId");

  const [{ data: rows, error: rowsError }, { data: total, error: countError }] = await Promise.all([
    supabase.rpc("admin_users_page", {
      p_search: search,
      p_status: status,
      p_limit: limit,
      p_after_ts: afterTs ?? null,
      p_after_id: afterId ?? null,
    }),
    supabase.rpc("admin_users_count", { p_search: search, p_status: status }),
  ]);

  if (rowsError || countError) {
    const error = rowsError ?? countError;
    console.error("[admin-get-users] query failed:", error?.code, error?.message);
    return jsonResponse(
      {
        error:
          error?.code === "42883"
            ? "The admin read model is missing. Apply supabase/migrations/202609080001_admin_control_center.sql."
            : "Could not load users.",
        code: "query_failed",
      },
      error?.code === "42883" ? 400 : 500
    );
  }

  /* Destructured rather than spread: the unmasked values are pulled out and not
     put back. A `...row` spread would quietly send the full address of every
     user on the page, and masking a value that is still in the payload protects
     nothing. */
  const users = (rows ?? []).map((row: Record<string, unknown>) => {
    const { email, phone_number, ...rest } = row as Record<string, unknown> & {
      email?: string | null;
      phone_number?: string | null;
    };
    const mustChange = rest.must_change_password === true;
    return {
      ...rest,
      phone_masked: maskPhone(phone_number),
      email_masked: maskEmail(email),
      temp_password_expired:
        mustChange && isTempPasswordExpired((rest.temp_password_set_at as string | null) ?? null),
    };
  });

  const last = users[users.length - 1] as { created_at?: string; id?: string } | undefined;

  return jsonResponse({
    users,
    total,
    nextCursor:
      users.length === limit && last?.created_at && last?.id
        ? { afterTs: last.created_at, afterId: last.id }
        : null,
  });
});
