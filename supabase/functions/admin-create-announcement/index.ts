/**
 * admin-create-announcement — publishing to the whole product.
 *
 * An announcement is the one admin action that reaches every user at once, so
 * it is the one where a mistake is a broadcast. The validation is the same
 * module the Next.js route uses (`_shared/adminAnnouncements.ts`, a copy of
 * lib/admin/announcements.ts that a test keeps in step), and the same rules are
 * constraints on `public.announcements`: the constraint is the guarantee, the
 * validator is what turns a violation into a sentence an admin can act on.
 *
 * The call to action cannot point anywhere: internal routes, a `/u/<handle>`
 * profile, or an https host on a short allowlist. That is what stops an
 * announcement from being a phishing channel wearing Whisper's name.
 */

import { jsonResponse, methodNotAllowed, readJsonBody, requireRole, serveAdmin } from "../_shared/adminAuth.ts";
import { validateAnnouncement } from "../_shared/adminAnnouncements.ts";

serveAdmin("admin-create-announcement", async (req) => {
  if (req.method !== "POST") return methodNotAllowed(["POST"]);

  const auth = await requireRole(req, "announcements.create");
  if (!auth.ok) return auth.response;
  const { supabase, admin, audit } = auth.ctx;

  const body = await readJsonBody(req);
  const validation = validateAnnouncement(body);
  if (!validation.ok) {
    return jsonResponse({ error: validation.error, code: "invalid_announcement" }, 400);
  }
  const payload = validation.value;

  const { data: id, error } = await supabase.rpc("admin_create_announcement", {
    p_payload: payload,
    p_by: admin.userId,
  });

  if (error) {
    console.error("[admin-create-announcement] create failed:", error.code, error.message);
    return jsonResponse({ error: "Could not create that announcement.", code: "create_failed" }, 500);
  }

  await audit({
    action: payload.active ? "announcement.published" : "announcement.created",
    targetTable: "announcements",
    targetId: typeof id === "string" ? id : null,
    newValue: {
      kind: payload.kind,
      audience: payload.audience,
      active: payload.active,
      startsAt: payload.startsAt,
      endsAt: payload.endsAt,
    },
  });

  return jsonResponse({ id });
});
