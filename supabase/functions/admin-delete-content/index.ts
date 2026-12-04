/**
 * admin-delete-content — removing a public post or reply, reversibly.
 *
 *   POST { post_id, reason }               soft delete
 *   POST { post_id, restore: true }        undo
 *
 * WHAT "DELETE" MEANS HERE
 *
 * The row stays. `public_feed_posts.hidden` is set through the existing
 * `admin_set_post_hidden`, which is what makes the post vanish from every
 * reader at once — the SELECT policy is `expires_at > now() and not hidden`,
 * and the feed functions all carry the same clause. On top of that this writes
 * `deleted_at`, `deleted_by` and `delete_reason` (202612030005), which is what
 * makes the removal accountable ("when, by whom, why") and reversible.
 *
 * Nothing is hard-deleted here. `admin_purge_deleted_content` removes rows
 * whose `deleted_at` is more than thirty days old; it is called opportunistically
 * from this function, because this deployment has no scheduler.
 *
 * PRIVATE MESSAGES ARE OUT OF SCOPE, ON PURPOSE
 *
 * No role in this product may read `messages` or `direct_messages`, so no role
 * may delete one either: a delete-by-id capability would be a way to probe for
 * the existence of private correspondence. Moderation of private content
 * belongs behind a report, which does not exist for messages today.
 */

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

import { jsonResponse, methodNotAllowed, readJsonBody, requireRole, serveAdmin } from "../_shared/adminAuth.ts";
import { isUuid } from "../_shared/adminCore.ts";

const PURGE_GRACE_DAYS = 30;

/** Best-effort housekeeping: one call in twenty-five purges the expired trash. */
async function maybePurge(supabase: SupabaseClient): Promise<void> {
  const draw = new Uint32Array(1);
  crypto.getRandomValues(draw);
  if (draw[0] % 25 !== 0) return;
  const { error } = await supabase.rpc("admin_purge_deleted_content");
  if (error) console.warn("[admin-delete-content] purge unavailable:", error.message);
}

serveAdmin("admin-delete-content", async (req) => {
  if (req.method !== "POST") return methodNotAllowed(["POST"]);

  const auth = await requireRole(req, "content.delete", { action: "delete" });
  if (!auth.ok) return auth.response;
  const { supabase, admin, audit } = auth.ctx;

  const body = await readJsonBody(req);
  const postId = typeof body.post_id === "string" ? body.post_id.trim() : "";
  if (!isUuid(postId)) {
    return jsonResponse({ error: "That is not a valid post id.", code: "bad_request" }, 400);
  }

  const { data: post, error: lookupError } = await supabase
    .from("public_feed_posts")
    .select("id, author_id, body, hidden, deleted_at, parent_post_id, created_at")
    .eq("id", postId)
    .maybeSingle();

  if (lookupError) {
    console.error("[admin-delete-content] lookup failed:", lookupError.message);
    return jsonResponse({ error: "Could not read that post.", code: "query_failed" }, 500);
  }
  if (!post) {
    return jsonResponse({ error: "No such post.", code: "not_found" }, 404);
  }

  const row = post as {
    id: string;
    author_id: string;
    body: string | null;
    hidden: boolean;
    deleted_at: string | null;
    parent_post_id: string | null;
  };

  if (body.restore === true) {
    if (!row.deleted_at) {
      return jsonResponse({ error: "That post has not been removed.", code: "not_removed" }, 409);
    }
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "Restored by an admin";

    const { error: rpcError } = await supabase.rpc("admin_set_post_hidden", {
      p_post_id: postId,
      p_hidden: false,
      p_admin_id: admin.userId,
      p_reason: reason,
    });
    if (rpcError) {
      console.error("[admin-delete-content] restore failed:", rpcError.code, rpcError.message);
      return jsonResponse({ error: "Could not restore that post.", code: "restore_failed" }, 500);
    }

    const { error: clearError } = await supabase
      .from("public_feed_posts")
      .update({ deleted_at: null, deleted_by: null, delete_reason: null })
      .eq("id", postId);
    if (clearError) console.error("[admin-delete-content] could not clear the removal record:", clearError.message);

    await audit({
      action: "content.restored",
      targetUserId: row.author_id,
      targetTable: "public_feed_posts",
      targetId: postId,
      oldValue: { hidden: true, deleted_at: row.deleted_at },
      newValue: { hidden: false, deleted_at: null },
      metadata: { reason: reason.slice(0, 200) },
    });

    return jsonResponse({ ok: true, post_id: postId, deleted_at: null });
  }

  if (row.deleted_at) {
    return jsonResponse({ error: "That post has already been removed.", code: "already_removed" }, 409);
  }

  /* The reason is required, and its length is a constraint on the table
     (202612030005) as well as a check here. A removal nobody can explain is a
     removal nobody can appeal. */
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason.length < 10 || reason.length > 500) {
    return jsonResponse(
      { error: "Give a reason of at least 10 characters.", code: "bad_request" },
      400
    );
  }

  /* The existing RPC is what hides the post, and it writes its own row to the
     product's audit log. The console's trail gets its own row below, with the
     before and after state. */
  const { error: rpcError } = await supabase.rpc("admin_set_post_hidden", {
    p_post_id: postId,
    p_hidden: true,
    p_admin_id: admin.userId,
    p_reason: reason,
  });
  if (rpcError) {
    console.error("[admin-delete-content] hide failed:", rpcError.code, rpcError.message);
    return jsonResponse({ error: "Could not remove that post.", code: "delete_failed" }, 500);
  }

  const deletedAt = new Date().toISOString();
  const { error: stampError } = await supabase
    .from("public_feed_posts")
    .update({ deleted_at: deletedAt, deleted_by: admin.id, delete_reason: reason })
    .eq("id", postId);

  if (stampError) {
    /* The post is hidden but the removal is not recorded, which is the one
       state this function exists to prevent. Say so rather than return a
       cheerful success. */
    console.error("[admin-delete-content] could not record the removal:", stampError.message);
    return jsonResponse(
      { error: "The post was hidden, but the removal could not be recorded. Check the audit log.", code: "record_failed" },
      500
    );
  }

  await audit({
    action: "content.deleted",
    targetUserId: row.author_id,
    targetTable: "public_feed_posts",
    targetId: postId,
    oldValue: { hidden: row.hidden, deleted_at: null },
    newValue: { hidden: true, deleted_at: deletedAt },
    metadata: { reason: reason.slice(0, 200), is_reply: row.parent_post_id !== null },
  });

  await maybePurge(supabase);

  return jsonResponse({
    ok: true,
    post_id: postId,
    deleted_at: deletedAt,
    purge_after: new Date(Date.now() + PURGE_GRACE_DAYS * 24 * 60 * 60 * 1000).toISOString(),
  });
});
