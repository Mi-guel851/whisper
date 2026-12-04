/**
 * admin-get-user-detail — one account, in full.
 *
 * The only endpoint that returns an unmasked email and phone number, and the
 * reason the audit trail exists: every call writes `user.viewed`, so the record
 * of who opened whose private details is as complete as the record of who
 * changed them. An admin who reads a phone number they had no business reading
 * is traceable afterwards.
 *
 * `?masked=1` returns the same shape with the two fields redacted. The console
 * uses it for a re-render that does not need them (after a ban, after a coin
 * adjustment), so the sensitive values are fetched once per account rather than
 * on every refresh.
 */

import { jsonResponse, methodNotAllowed, requireRole, serveAdmin } from "../_shared/adminAuth.ts";
import { isUuid } from "../_shared/adminCore.ts";
import { isTempPasswordExpired, maskEmail, maskPhone } from "../_shared/adminMask.ts";

type Detail = {
  profile?: {
    username?: string;
    email?: string | null;
    phone_number?: string | null;
    must_change_password?: boolean;
    temp_password_set_at?: string | null;
    temp_password_expired?: boolean;
  } & Record<string, unknown>;
} & Record<string, unknown>;

serveAdmin("admin-get-user-detail", async (req) => {
  if (req.method !== "GET") return methodNotAllowed(["GET"]);

  const auth = await requireRole(req, "users.view");
  if (!auth.ok) return auth.response;
  const { supabase, audit } = auth.ctx;

  const params = new URL(req.url).searchParams;
  const id = params.get("id") ?? "";
  if (!isUuid(id)) {
    return jsonResponse({ error: "That is not a valid user id.", code: "bad_request" }, 400);
  }

  const { data, error } = await supabase.rpc("admin_user_detail", { p_user_id: id });
  if (error) {
    console.error("[admin-get-user-detail] query failed:", error.code, error.message);
    return jsonResponse(
      {
        error:
          error.code === "42883"
            ? "The admin read model is missing. Apply supabase/migrations/202609080001_admin_control_center.sql."
            : "Could not load that account.",
        code: "query_failed",
      },
      error.code === "42883" ? 400 : 500
    );
  }

  const detail = (data ?? {}) as Detail;

  /* Audited before the response is built: a function that returns and then
     logs can lose the entry when the isolate is frozen, and the entry is the
     more important of the two. */
  await audit({
    action: "user.viewed",
    targetUserId: id,
    targetTable: "profiles",
    targetId: id,
    metadata: { username: detail.profile?.username ?? null, masked: params.get("masked") === "1" },
  });

  /* The temporary-password flag, merged in here rather than added to
     `admin_user_detail`: re-declaring that function to carry one boolean would
     fork it from the canonical copy for no gain. A failure is swallowed,
     because the rest of the detail is worth more than this badge. */
  if (detail.profile) {
    const { data: flagRow } = await supabase
      .from("profiles")
      .select("must_change_password, temp_password_set_at")
      .eq("id", id)
      .maybeSingle();

    if (flagRow) {
      const mustChange = (flagRow as { must_change_password?: boolean }).must_change_password === true;
      const setAt = (flagRow as { temp_password_set_at?: string | null }).temp_password_set_at ?? null;
      detail.profile.must_change_password = mustChange;
      detail.profile.temp_password_set_at = setAt;
      detail.profile.temp_password_expired = mustChange && isTempPasswordExpired(setAt);
    }

    if (params.get("masked") === "1") {
      detail.profile = {
        ...detail.profile,
        email: maskEmail(detail.profile.email),
        phone_number: maskPhone(detail.profile.phone_number),
      };
    }
  }

  return jsonResponse(detail);
});
