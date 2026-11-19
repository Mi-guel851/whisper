import { kvDeleteAsync, kvGetAsync, kvKeysAsync, kvSetAsync } from "./storage";

const prefix = (userId: string) => `payments:pending:${userId}:`;
export type PendingCoinPayment = { reference: string; coins: number };

// References only, never tokens or card details. One record per checkout so
// starting another purchase cannot overwrite a paid but unsettled purchase.
export async function rememberCoinPayment(userId: string, payment: PendingCoinPayment) {
  await kvSetAsync(prefix(userId) + payment.reference, JSON.stringify(payment));
}

export async function forgetCoinPayment(userId: string, reference: string) {
  await kvDeleteAsync(prefix(userId) + reference);
}

export async function pendingCoinPayments(userId: string): Promise<PendingCoinPayment[]> {
  const payments: PendingCoinPayment[] = [];
  for (const key of await kvKeysAsync(prefix(userId))) {
    try {
      const item = JSON.parse(await kvGetAsync(key) ?? "null") as PendingCoinPayment | null;
      if (item && /^[a-zA-Z0-9_-]{1,200}$/.test(item.reference)
        && Number.isSafeInteger(item.coins) && item.coins > 0) payments.push(item);
    } catch { /* An invalid local record is not evidence of a paid charge. */ }
  }
  return payments;
}
