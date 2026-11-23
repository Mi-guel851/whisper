/**
 * Double for @supabase/supabase-js: one in-memory ledger plus the
 * purchase-record functions from 202611200001.
 *
 * The semantics it mirrors, faithfully enough for the tests to be meaningful:
 *
 *   credit_verified_payment  — a reference credits at most one purchase row; a
 *                              second settlement returns the current balance.
 *   begin_coin_purchase      — a pending row per reference; a reference is
 *                              never re-owned.
 *   get_coin_purchase        — the row, or null for a legacy reference.
 *   fulfill_coin_purchase    — amount/currency must match the row; the credit
 *                              and the `credited` transition happen together;
 *                              a replay reports already_credited.
 *   coin_payment_reconciliation — purchases full-outer-joined with credits.
 *
 * What it does NOT emulate: transactional rollback under concurrency (that is
 * tests/sql/coin-purchase-records.check.mjs, against real Postgres) and RLS.
 */

export const state = {
  /** access token -> user id */
  users: new Map(),
  /** user id -> the email GoTrue returns (admin allowlist checks it) */
  userEmails: new Map(),
  /** user id -> coin balance */
  wallets: new Map(),
  /** one entry per REFERENCE that was ever credited (the DB's replay guard) */
  creditedReferences: new Set(),
  /** the credit calls the routes made, in order */
  credits: [],
  /** every rpc call, for assertions on what was asked for */
  rpcCalls: [],
  /** reference -> server-created purchase record */
  purchases: new Map(),
  /** when set, every rpc resolves with this error (simulating a dead service role) */
  rpcError: null,
};

export function reset(ledger) {
  state.users = new Map(ledger?.users ?? []);
  state.userEmails = new Map(ledger?.userEmails ?? []);
  state.wallets = new Map(ledger?.wallets ?? []);
  state.creditedReferences = new Set();
  state.credits = [];
  state.rpcCalls = [];
  state.purchases = new Map();
  state.rpcError = null;
}

export function seedUser(token, userId, balance = 0, email = null) {
  state.users.set(token, userId);
  state.wallets.set(userId, balance);
  if (email) state.userEmails.set(userId, email);
}

/** The route-side record is created by begin_coin_purchase; tests can forge one
    directly to represent a purchase opened before the test started. */
export function seedPurchase(row) {
  state.purchases.set(row.reference, {
    id: `purchase-${state.purchases.size + 1}`,
    reference: row.reference,
    user_id: row.user_id,
    coins: row.coins,
    amount_minor_units: row.amount_minor_units,
    currency: row.currency ?? "NGN",
    region: row.region ?? "ngn",
    status: row.status ?? "pending",
    provider_transaction_id: null,
    provider_channel: null,
    provider_paid_at: null,
    credited_at: row.credited_at ?? null,
    credited_transaction_id: null,
    customer_email: row.customer_email ?? null,
    created_at: new Date().toISOString(),
  });
}

const err = (message, code = "P0001") => Promise.resolve({ data: null, error: { message, code } });

function currentBalance(userId) {
  return state.wallets.get(userId) ?? 0;
}

const ledger = {
  rpc(fn, args) {
    state.rpcCalls.push({ fn, args });
    if (state.rpcError) {
      return Promise.resolve({ data: null, error: { message: state.rpcError, code: "XX000" } });
    }

    if (fn === "credit_verified_payment") {
      const { target_user, payment_reference, coin_amount } = args;
      if (state.creditedReferences.has(payment_reference)) {
        /* The replay guard: same answer a second caller gets, no second row. */
        return Promise.resolve({ data: currentBalance(target_user), error: null });
      }
      const next = currentBalance(target_user) + coin_amount;
      state.wallets.set(target_user, next);
      state.creditedReferences.add(payment_reference);
      state.credits.push({ ...args });
      return Promise.resolve({ data: next, error: null });
    }

    if (fn === "payment_settlement_ready") return Promise.resolve({ data: true, error: null });
    if (fn === "begin_coin_purchase") {
      const {
        target_user,
        payment_reference,
        coin_amount,
        amount_minor_units,
        currency_code,
        pricing_region,
        billing_email,
      } = args;
      const existing = state.purchases.get(payment_reference);
      if (existing) {
        if (existing.user_id !== target_user) {
          return err("Payment reference belongs to another account", "42501");
        }
        return Promise.resolve({ data: existing, error: null });
      }
      const row = {
        id: `purchase-${state.purchases.size + 1}`,
        reference: payment_reference,
        user_id: target_user,
        coins: coin_amount,
        amount_minor_units: Number(amount_minor_units),
        currency: String(currency_code).toUpperCase(),
        region: pricing_region,
        status: "pending",
        provider_transaction_id: null,
        provider_channel: null,
        provider_paid_at: null,
        credited_at: null,
        credited_transaction_id: null,
        customer_email: billing_email ?? null,
        created_at: new Date().toISOString(),
      };
      state.purchases.set(payment_reference, row);
      return Promise.resolve({ data: row, error: null });
    }

    if (fn === "get_coin_purchase") {
      const row = state.purchases.get(args.payment_reference) ?? null;
      return Promise.resolve({ data: row, error: null });
    }

    if (fn === "fulfill_coin_purchase" || fn === "fulfill_coin_purchase_with_fees") {
      const row = state.purchases.get(args.p_reference);
      if (!row) return err("Unknown purchase reference", "P0002");
      if (row.currency !== String(args.p_provider_currency ?? "").toUpperCase()) {
        return err("Currency mismatch", "22000");
      }
      const gross = Number(args.p_provider_amount_minor_units), fees = Number(args.p_provider_fees_minor_units);
      const feeAdjusted = fn === "fulfill_coin_purchase_with_fees" && Number.isSafeInteger(fees) && fees > 0 && fees < gross && gross - fees === Number(row.amount_minor_units);
      if (Number(row.amount_minor_units) !== gross && !feeAdjusted) {
        return err("Amount mismatch", "22000");
      }
      if (row.credited_at) {
        return Promise.resolve({
          data: [
            {
              purchase_user_id: row.user_id,
              purchased_coins: row.coins,
              wallet_balance: currentBalance(row.user_id),
              already_credited: true,
            },
          ],
          error: null,
        });
      }
      if (state.creditedReferences.has(row.reference)) {
        /* The ledger already carries this reference (a legacy credit or an
           earlier partial run): do not move the wallet again. */
        row.credited_at = new Date().toISOString();
        row.status = "credited";
        return Promise.resolve({
          data: [
            {
              purchase_user_id: row.user_id,
              purchased_coins: row.coins,
              wallet_balance: currentBalance(row.user_id),
              already_credited: true,
            },
          ],
          error: null,
        });
      }
      const next = currentBalance(row.user_id) + Number(row.coins);
      state.wallets.set(row.user_id, next);
      state.creditedReferences.add(row.reference);
      row.status = "credited";
      row.credited_at = new Date().toISOString();
      row.provider_transaction_id = args.p_provider_transaction_id ?? null;
      row.provider_channel = args.p_provider_channel ?? null;
      row.provider_paid_at = args.p_provider_paid_at ?? null;
      state.credits.push({
        target_user: row.user_id,
        payment_reference: row.reference,
        coin_amount: Number(row.coins),
        amount_minor_units: Number(row.amount_minor_units),
        currency_code: row.currency,
      });
      return Promise.resolve({
        data: [
          {
            purchase_user_id: row.user_id,
            purchased_coins: row.coins,
            wallet_balance: next,
            already_credited: false,
          },
        ],
        error: null,
      });
    }

    if (fn === "mark_coin_purchase_failed") {
      const row = state.purchases.get(args.payment_reference);
      if (row && !row.credited_at) {
        row.status = "failed";
        row.failure_reason = args.reason ?? null;
      }
      return Promise.resolve({ data: Boolean(row), error: null });
    }

    if (fn === "coin_payment_reconciliation") {
      const rows = [];
      const creditedByReference = new Map();
      for (const credit of state.credits) {
        creditedByReference.set(credit.payment_reference, credit);
      }
      const seen = new Set();
      for (const purchase of state.purchases.values()) {
        const credit = creditedByReference.get(purchase.reference);
        seen.add(purchase.reference);
        rows.push({
          payment_reference: purchase.reference,
          purchase_user_id: purchase.user_id,
          purchase_coins: purchase.coins,
          purchase_amount_minor_units: purchase.amount_minor_units,
          purchase_currency: purchase.currency,
          purchase_status: purchase.status,
          purchase_created_at: purchase.created_at,
          purchase_credited_at: purchase.credited_at,
          credit_user_id: credit?.target_user ?? null,
          credit_coins: credit?.coin_amount ?? null,
          credit_created_at: credit ? new Date().toISOString() : null,
        });
      }
      for (const credit of state.credits) {
        if (seen.has(credit.payment_reference)) continue;
        rows.push({
          payment_reference: credit.payment_reference,
          purchase_user_id: null,
          purchase_coins: null,
          purchase_amount_minor_units: null,
          purchase_currency: null,
          purchase_status: null,
          purchase_created_at: null,
          purchase_credited_at: null,
          credit_user_id: credit.target_user,
          credit_coins: credit.coin_amount,
          credit_created_at: new Date().toISOString(),
        });
      }
      return Promise.resolve({ data: rows, error: null });
    }

    if (fn === "admin_log") {
      return Promise.resolve({ data: null, error: null });
    }

    return Promise.resolve({ data: null, error: null });
  },
  auth: {
    async getUser(token) {
      const userId = state.users.get(token);
      return userId
        ? {
            data: {
              user: {
                id: userId,
                email: state.userEmails.get(userId) ?? null,
              },
            },
            error: null,
          }
        : { data: { user: null }, error: { message: "invalid token" } };
    },
  },
};

export function createClient() {
  return ledger;
}

export default { createClient };
