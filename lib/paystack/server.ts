/**
 * The Paystack server client — one place that knows the base URL, the secret key
 * and the timeout, and nothing else.
 *
 * SERVER-ONLY. `PAYSTACK_SECRET_KEY` is the HMAC key Paystack signs webhooks
 * with *and* the bearer token for the transaction API. It must never reach a
 * client bundle: the routes that import this file are all `app/api/**`, and
 * every wallet-moving decision below is made on the server.
 *
 * The three calls the payment system needs:
 *
 *   verifyPaystackTransaction — the fallback path. Given a reference, returns
 *     the gateway's own verdict even when no webhook ever arrived.
 *   listPaystackTransactions  — the reconciliation path. Enumerates successful
 *     charges in a window so an uncredited payment can be found rather than
 *     waited for.
 *   paystackRequest           — the common transport (timeout, no redirects,
 *     JSON in, JSON out, no secrets in errors).
 *
 * ERROR DISCIPLINE: a failure to *reach* Paystack is never reported as a failed
 * payment. The callers distinguish `unavailable` (retryable; the money may well
 * have moved) from `failed` (the gateway says this charge did not succeed).
 */

import type { PaystackTransaction } from "./shared";

const PAYSTACK_BASE = "https://api.paystack.co";

/** Set explicitly rather than inherited: a request that leaves this process
 *  without a key is a configuration error, not a guest checkout. */
export function paystackSecret(): string | null {
  const key = process.env.PAYSTACK_SECRET_KEY;
  return key && key.trim() ? key.trim() : null;
}

export function paystackConfigured(): boolean {
  return paystackSecret() !== null;
}

/** Anything the transport could not complete. Never contains the key. */
export class PaystackTransportError extends Error {
  readonly status: number;

  constructor(message: string, status = 0) {
    super(message);
    this.name = "PaystackTransportError";
    this.status = status;
  }
}

export async function paystackRequest<T>(
  path: string,
  init: RequestInit = {}
): Promise<{ ok: boolean; status: number; body: T | null }> {
  const secret = paystackSecret();
  if (!secret) throw new PaystackTransportError("Paystack is not configured on this server", 503);

  let response: Response;
  try {
    response = await fetch(`${PAYSTACK_BASE}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
      // A redirect here means the request did not go where it was aimed.
      redirect: "error",
      signal: init.signal ?? AbortSignal.timeout(15_000),
      cache: "no-store",
    });
  } catch (err) {
    /* The URL is not logged: the failure mode that matters to the caller is
       "we could not ask", and the key is in the header, not the message. */
    throw new PaystackTransportError(
      err instanceof Error && err.name === "TimeoutError"
        ? "Paystack did not answer in time"
        : "Paystack could not be reached",
      504
    );
  }

  let body: T | null = null;
  try {
    body = (await response.json()) as T;
  } catch {
    body = null;
  }

  return { ok: response.ok, status: response.status, body };
}

export type PaystackVerifyOutcome =
  /** The gateway says the charge succeeded. `transaction` is the source of truth. */
  | { kind: "success"; transaction: PaystackTransaction }
  /** Still settling (card 3DS hand-off, bank transfer, USSD). Not a failure. */
  | { kind: "pending"; transaction: PaystackTransaction }
  /** Abandoned / failed / reversed. Coins must not move. */
  | { kind: "failed"; transaction: PaystackTransaction }
  /** We could not ask, or the answer was unreadable. Retryable. */
  | { kind: "unavailable"; reason: string };

const PENDING_STATUSES = new Set(["pending", "ongoing", "processing", "queued"]);

/**
 * Ask Paystack what actually happened to a reference.
 *
 * This is the ONLY way the browser path learns a charge's fate, and it is what
 * separates "the iframe said thank you" from "the money moved". A gateway 4xx
 * for an unknown reference is reported as `failed` (there is no such charge);
 * a 5xx, a timeout or an unparseable body is `unavailable`, because treating a
 * temporary gateway fault as a failed payment is how a paid reference gets
 * discarded.
 */
export async function verifyPaystackTransaction(reference: string): Promise<PaystackVerifyOutcome> {
  try {
    const { ok, status, body } = await paystackRequest<{
      status?: boolean;
      message?: string;
      data?: PaystackTransaction;
    }>(`/transaction/verify/${encodeURIComponent(reference)}`);

    const data = body?.data;
    if (!ok || !body?.status || !data || typeof data !== "object") {
      // Unknown reference, wrong server key and gateway throttling are not proof
      // of a failed payment. Keep the reference for verification/recovery.
      return { kind: "unavailable", reason: `gateway status ${status}` };
    }

    if (data.reference !== reference) return { kind: "unavailable", reason: "gateway transaction reference mismatch" };
    const txStatus = typeof data.status === "string" ? data.status : "";
    if (txStatus === "success") return { kind: "success", transaction: data };
    if (PENDING_STATUSES.has(txStatus)) return { kind: "pending", transaction: data };
    if (["failed", "abandoned", "reversed"].includes(txStatus)) return { kind: "failed", transaction: data };
    return { kind: "unavailable", reason: "unrecognized payment state" };
  } catch (err) {
    return {
      kind: "unavailable",
      reason: err instanceof Error ? err.message : "gateway unreachable",
    };
  }
}

export type PaystackTransactionPage = {
  transactions: PaystackTransaction[];
  page: number;
  pageCount: number;
  total: number;
};

/**
 * Successful transactions in a window, newest first — the input to the
 * reconciliation report.
 *
 * `from`/`to` are ISO strings; Paystack filters on transaction creation time.
 * Pagination is explicit (`page`, `perPage` ≤ 100) because an unbounded pull on
 * a busy account is how a report endpoint becomes a timeout.
 */
export async function listPaystackTransactions(options: {
  from: string;
  to: string;
  status?: "success" | "failed" | "abandoned";
  page?: number;
  perPage?: number;
}): Promise<PaystackTransactionPage> {
  const params = new URLSearchParams({
    from: options.from,
    to: options.to,
    status: options.status ?? "success",
    page: String(Math.max(1, Math.trunc(options.page ?? 1))),
    perPage: String(Math.min(100, Math.max(1, Math.trunc(options.perPage ?? 100)))),
  });

  const { ok, body } = await paystackRequest<{
    status?: boolean;
    message?: string;
    data?: PaystackTransaction[];
    meta?: { page?: number; pageCount?: number; total?: number };
  }>(`/transaction?${params.toString()}`);

  if (!ok || !body?.status || !Array.isArray(body.data)) {
    throw new PaystackTransportError(
      typeof body?.message === "string" ? body.message : "Paystack transaction list failed"
    );
  }

  return {
    transactions: body.data,
    page: Number(body.meta?.page ?? options.page ?? 1),
    pageCount: Number(body.meta?.pageCount ?? 1),
    total: Number(body.meta?.total ?? body.data.length),
  };
}

/** Native uses Paystack's own HTTPS checkout, initialized with this server key. */
export async function initializeHostedCheckout(input: {
  reference: string; amount: number; currency: string; email: string;
  userId: string; coins: number; region: string; callbackUrl: string;
}): Promise<string> {
  const { ok, body } = await paystackRequest<{ status?: boolean; message?: string; data?: { authorization_url?: unknown; reference?: unknown } }>("/transaction/initialize", {
    method: "POST", body: JSON.stringify({ reference: input.reference, amount: input.amount,
      currency: input.currency, email: input.email, callback_url: input.callbackUrl,
      metadata: { user_id: input.userId, coins: input.coins, region: input.region } }),
  });
  const data = body?.data;
  if (!ok || body?.status !== true || data?.reference !== input.reference || typeof data.authorization_url !== "string") {
    /* Keep the provider's own words in the error. "Invalid reference",
       "Invalid email" and "Amount too small" are the three ways initialize is
       actually refused, and they are the difference between an operator fixing
       configuration and guessing at it. The message is logged, never returned
       to the client (the route answers with its own curated sentence). */
    const provider = typeof body?.message === "string" && body.message.trim() ? body.message.trim() : null;
    throw new PaystackTransportError(
      provider ? `Paystack refused the checkout: ${provider}` : "Paystack could not prepare checkout",
      503
    );
  }
  const url = new URL(data.authorization_url);
  if (url.protocol !== "https:" || url.hostname !== "checkout.paystack.com" || url.username || url.password) {
    throw new PaystackTransportError("Paystack returned an invalid checkout URL", 503);
  }
  return url.href;
}
