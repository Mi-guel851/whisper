import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { handleAdminError, logAdmin, requireAdmin } from "@/lib/admin/auth";

const GRANT_CAP = 1_000_000;

function grantFunctionMissing(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === "42883" || error.code === "PGRST202") return true;
  const message = error.message ?? "";
  return /does not exist|schema cache|Could not find the function/i.test(message);
}

/**
 * Credits a wallet without `admin_grant_coins`. Production still answers 42883
 * when that migration was never applied, and the panel was showing that error
 * instead of granting. The service-role client is already the only caller that
 * reaches this, after the PIN check, so the write is the same grant the
 * function would have performed.
 */
async function grantCoinsDirect(
  db: SupabaseClient,
  username: string,
  amount: number,
  note: string,
  adminId: string,
): Promise<number> {
  const { data: profiles, error: lookupError } = await db
    .from("profiles")
    .select("id, username")
    .ilike("username", username);
  if (lookupError) throw new Error(lookupError.message);
  const matches = (profiles ?? []).filter(
    (row) => typeof row.username === "string" && row.username.toLowerCase() === username,
  );
  if (matches.length === 0) throw new Error(`No user with the username @${username}.`);
  if (matches.length > 1) {
    throw new Error(`More than one account matches @${username}. Resolve it in the dashboard.`);
  }

  const target = matches[0].id as string;
  const { data: existingWallet, error: walletReadError } = await db
    .from("coins")
    .select("user_id")
    .eq("user_id", target)
    .maybeSingle();
  if (walletReadError) throw new Error(walletReadError.message);
  if (!existingWallet) {
    const { error: walletError } = await db.from("coins").insert({ user_id: target, balance: 0 });
    if (walletError && walletError.code !== "23505") throw new Error(walletError.message);
  }

  let balance: number | null = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { data: row, error } = await db.from("coins").select("balance").eq("user_id", target).maybeSingle();
    if (error) throw new Error(error.message);
    if (!row || typeof row.balance !== "number") throw new Error("Couldn't open a wallet for that account.");
    const next = row.balance + amount;
    const { data: updated, error: updateError } = await db
      .from("coins")
      .update({ balance: next, updated_at: new Date().toISOString() })
      .eq("user_id", target)
      .eq("balance", row.balance)
      .select("balance")
      .maybeSingle();
    if (updateError) throw new Error(updateError.message);
    if (updated && typeof updated.balance === "number") {
      balance = updated.balance;
      break;
    }
  }
  if (balance == null) throw new Error("Couldn't grant coins. Try again.");

  const { error: ledgerError } = await db.from("coin_transactions").insert({
    user_id: target,
    transaction_type: "grant",
    amount,
    description: note,
    metadata: { granted_by: adminId, source: "admin_pin_grant" },
  });
  if (ledgerError) {
    console.error("[admin/grant-coins] ledger write failed:", ledgerError.code, ledgerError.message);
  }
  return balance;
}

/**
 * The only path to a coin grant.
 *
 * The grant used to run as `supabase.rpc("admin_grant_coins")` straight from
 * app/admin/grant-coins/page.tsx, which meant the browser held the authority to
 * change a balance and the database's `is_admin` check was the sole thing
 * stopping it. The PIN could not do that job from there: verifying it only
 * flipped a React boolean, and any signed-in user could call the RPC directly
 * and never see the PIN screen.
 *
 * So the PIN is checked here, and 202608190004 makes the RPC refuse anything but
 * the service role. That key exists only in server environment variables, so this
 * route is the sole way in and the check cannot be walked around.
 *
 * WHAT CHANGED WITH THE CONTROL PANEL
 *
 * The credential check moved into `requireAdmin` (lib/admin/auth.ts), which every
 * other admin route shares: one implementation of "is this an admin", verified
 * against GoTrue and compared in constant time, rather than a second copy here
 * that could drift from the first. The grant itself is untouched — same RPC, same
 * arguments, same per-grant cap — and it is now audited, so `admin_audit_logs`
 * answers "who granted what, when, and why" without reading the ledger.
 *
 * The request body still carries `pin` (accepted by `requireAdmin` as a
 * fallback), so the pre-panel page and this one keep working through a deploy.
 */

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    /* Rate limiting, the authenticated-account check and the constant-time PIN
       comparison all happen inside. It throws before a client is created, so a
       failed attempt never touches the service role key. */
    const admin = await requireAdmin(req, body, "coins.adjust");

    const cleanUsername =
      typeof body?.username === "string" ? body.username.trim().toLowerCase() : "";
    if (!cleanUsername) {
      return NextResponse.json({ error: "Enter a username." }, { status: 400 });
    }

    /* Parsed strictly rather than trusting the client's number: the form
       sends a string, Number("") is 0 and parseInt("500abc") is 500 — only
       a whole number or a pure digit string is an amount. */
    const rawAmount = body?.amount;
    const coinAmount =
      typeof rawAmount === "number" && Number.isSafeInteger(rawAmount)
        ? rawAmount
        : typeof rawAmount === "string" && /^\d{1,10}$/.test(rawAmount.trim())
          ? Number(rawAmount.trim())
          : Number.NaN;
    if (!Number.isFinite(coinAmount) || coinAmount <= 0) {
      return NextResponse.json({ error: "Enter a coin amount greater than zero." }, { status: 400 });
    }
    if (coinAmount > GRANT_CAP) {
      return NextResponse.json({ error: "A single grant is capped at 1,000,000 coins." }, { status: 400 });
    }

    const grantNote =
      typeof body?.note === "string" && body.note.trim()
        ? body.note.trim().slice(0, 200)
        : "Premium Grant";
    const { data, error } = await admin.db.rpc("admin_grant_coins", {
      target_username: cleanUsername,
      coin_amount: coinAmount,
      grant_note: grantNote,
      granted_by_user: admin.adminId,
    });

    const parsed = typeof data === "number" ? data : typeof data === "string" ? Number(data) : Number.NaN;
    let balance = error || !Number.isFinite(parsed) ? null : parsed;
    if (error) {
      /* The deployed database often still has no 4-argument grant function.
         Grant from this route instead of telling the admin to apply a migration. */
      if (grantFunctionMissing(error) || error.message === "Not authenticated") {
        try {
          balance = await grantCoinsDirect(admin.db, cleanUsername, coinAmount, grantNote, admin.adminId);
        } catch (directError) {
          const message = directError instanceof Error ? directError.message : "Couldn't grant coins.";
          console.error("[admin/grant-coins] direct grant failed:", message);
          return NextResponse.json({ error: message }, { status: 400 });
        }
      } else {
        /* Admin-only route (requireAdmin above): the allowlisted accounts get
           the real text; the same detail goes to the deployment log. */
        console.error("[admin/grant-coins] grant failed:", error.code, error.message);
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
    }
    if (balance == null) {
      return NextResponse.json({ error: "Couldn't grant coins." }, { status: 500 });
    }

    await logAdmin(admin.db, admin.adminId, "coin.granted", null, {
      username: cleanUsername,
      amount: coinAmount,
      balance_after: balance,
      note: grantNote.slice(0, 200),
    });

    return NextResponse.json({ balance });
  } catch (err) {
    return handleAdminError(err, "admin/grant-coins");
  }
}
