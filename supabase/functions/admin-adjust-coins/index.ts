/**
 * admin-adjust-coins — crediting or debiting a wallet.
 *
 *   POST { username, amount, direction: "credit" | "debit", note }
 *
 * Both directions run through Postgres functions that refuse any call carrying
 * a user JWT, so there is no route from a browser to a balance change:
 * `admin_grant_coins` (202608190004) and `admin_deduct_coins` (202612030006).
 * They share their shape on purpose — same username resolution, same
 * case-only-duplicate refusal, same 1,000,000 ceiling, and one guarded UPDATE
 * so two concurrent calls cannot take a wallet below zero.
 *
 * The ledger row is written by the function itself: `grant` with a positive
 * amount, `spend` with a negative one. A reversal is therefore visible as a
 * reversal rather than as a second grant.
 *
 * THE BUDGET IS TEN AN HOUR
 *
 * Ten is far past a finance admin correcting a mistake and far short of a
 * script emptying the float. Every adjustment is in the audit trail with the
 * admin's id, the amount and the balance after, so the damage from a
 * compromised finance account is bounded and attributable.
 */

import { jsonResponse, methodNotAllowed, readJsonBody, requireRole, serveAdmin } from "../_shared/adminAuth.ts";

const MAX_AMOUNT = 1_000_000;

serveAdmin("admin-adjust-coins", async (req) => {
  if (req.method !== "POST") return methodNotAllowed(["POST"]);

  const auth = await requireRole(req, "coins.adjust", { action: "coins" });
  if (!auth.ok) return auth.response;
  const { supabase, admin, audit } = auth.ctx;

  const body = await readJsonBody(req);
  const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  const direction = body.direction === "debit" ? "debit" : body.direction === "credit" ? "credit" : null;

  if (!username || username.length > 60 || !direction) {
    return jsonResponse({ error: "Enter a username and choose credit or debit.", code: "bad_request" }, 400);
  }

  /* Parsed strictly rather than trusted from the client: a form sends a
     string, Number("") is 0 and parseInt("500abc") is 500 — only a whole
     number or a pure digit string is an amount. */
  const rawAmount = body.amount;
  const amount =
    typeof rawAmount === "number" && Number.isSafeInteger(rawAmount)
      ? rawAmount
      : typeof rawAmount === "string" && /^\d{1,10}$/.test(rawAmount.trim())
        ? Number(rawAmount.trim())
        : Number.NaN;
  if (!Number.isFinite(amount) || amount <= 0) {
    return jsonResponse({ error: "Enter an amount greater than zero.", code: "bad_request" }, 400);
  }
  if (amount > MAX_AMOUNT) {
    return jsonResponse(
      { error: `A single adjustment is capped at ${MAX_AMOUNT.toLocaleString("en-US")} coins.`, code: "bad_request" },
      400
    );
  }

  const note =
    typeof body.note === "string" && body.note.trim()
      ? body.note.trim().slice(0, 200)
      : direction === "credit"
        ? "Premium Grant"
        : "Admin deduction";

  const { data, error } =
    direction === "credit"
      ? await supabase.rpc("admin_grant_coins", {
          target_username: username,
          coin_amount: amount,
          grant_note: note,
          granted_by_user: admin.userId,
        })
      : await supabase.rpc("admin_deduct_coins", {
          target_username: username,
          coin_amount: amount,
          deduct_note: note,
          deducted_by_user: admin.userId,
        });

  if (error) {
    /* The function's own refusals ("No user with the username @x", "That
       account does not have enough coins", a case-only duplicate) are the
       useful message and are safe to show: the caller is a finance admin. */
    const clientError = /No user|More than one account|not have enough coins|Enter a|capped at/.test(error.message);
    if (!clientError) console.error("[admin-adjust-coins] rpc failed:", error.code, error.message);
    return jsonResponse(
      { error: clientError ? error.message : "Could not adjust that wallet.", code: clientError ? "rejected" : "adjust_failed" },
      clientError ? 400 : 500
    );
  }

  const balance = typeof data === "number" ? data : Number(data);

  await audit({
    action: direction === "credit" ? "coin.granted" : "coin.deducted",
    targetTable: "coins",
    targetId: username,
    newValue: { amount: direction === "credit" ? amount : -amount, balance_after: Number.isFinite(balance) ? balance : null },
    metadata: { username, note },
  });

  return jsonResponse({ balance: Number.isFinite(balance) ? balance : null, direction, amount });
});
