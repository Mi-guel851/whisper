/**
 * admin-get-volume — message and media counts, and nothing else.
 *
 * WHY THIS IS NOT `admin-get-analytics`
 *
 * The Media and Messages pages are open to roles that do not hold
 * `analytics.view`: a content admin may see how many images exist, a moderator
 * may see how many messages were sent. `admin_platform_stats` computes the
 * whole platform in one cached call — users, coins, bans, the report queue —
 * and handing that to a role whose page shows six of the numbers would make
 * "view analytics" a permission in name only. So the same cached aggregate is
 * read here and projected down to the keys each scope is allowed to see. The
 * browser never receives the rest.
 *
 *   GET ?scope=messages   requires messages.view
 *   GET ?scope=media      requires media.view
 *
 * Message *contents* are not counted here and are not readable by any role:
 * this is row counts, nothing else.
 */

import { jsonResponse, methodNotAllowed, requireRole, serveAdmin } from "../_shared/adminAuth.ts";
import type { Permission } from "../_shared/adminRoles.ts";

type Scope = {
  permission: Permission;
  totals: readonly string[];
  today: readonly string[];
};

const SCOPES: Record<string, Scope> = {
  messages: {
    permission: "messages.view",
    totals: ["total_whispers", "total_direct_messages", "total_feed_posts"],
    today: ["whispers_today", "whispers_yesterday", "direct_messages_today", "feed_posts_today"],
  },
  media: {
    permission: "media.view",
    totals: [
      "total_whisper_images",
      "total_chat_images",
      "total_feed_images",
      "total_whispers",
      "total_direct_messages",
      "total_feed_posts",
    ],
    today: ["whisper_images_today", "chat_images_today", "feed_images_today"],
  },
};

function pick(source: Record<string, unknown> | undefined, keys: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of keys) {
    const value = source?.[key];
    out[key] = typeof value === "number" ? value : 0;
  }
  return out;
}

serveAdmin("admin-get-volume", async (req) => {
  if (req.method !== "GET") return methodNotAllowed(["GET"]);

  const scopeKey = new URL(req.url).searchParams.get("scope") ?? "";
  const scope = SCOPES[scopeKey];
  if (!scope) {
    return jsonResponse({ error: "Choose scope=messages or scope=media.", code: "bad_request" }, 400);
  }

  /* The scope is chosen before the session is checked, so an unknown scope
     answers 400 for anyone; the permission check below is what decides
     whether this caller may read the one they asked for. */
  const auth = await requireRole(req, scope.permission);
  if (!auth.ok) return auth.response;
  const { supabase } = auth.ctx;

  const { data, error } = await supabase.rpc("admin_platform_stats", { p_force: false });
  if (error) {
    console.error("[admin-get-volume] stats failed:", error.code, error.message);
    return jsonResponse(
      {
        error:
          error.code === "42883"
            ? "The statistics function is missing. Apply supabase/migrations/202609080001_admin_control_center.sql."
            : "Could not load the volume figures.",
        code: "query_failed",
      },
      error.code === "42883" ? 400 : 500
    );
  }

  const stats = (data ?? {}) as {
    totals?: Record<string, unknown>;
    today?: Record<string, unknown>;
    computed_at?: string;
    generated_at?: string;
  };

  /* Read-only and already cached, so it is not audited: the page view that
     led here is not a decision about a person. */
  return jsonResponse({
    scope: scopeKey,
    totals: pick(stats.totals, scope.totals),
    today: pick(stats.today, scope.today),
    computed_at: stats.computed_at ?? null,
    generated_at: stats.generated_at ?? null,
  });
});
