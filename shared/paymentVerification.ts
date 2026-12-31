/** A checkout callback is a hint, never proof that money or coins moved. */
export type PaymentVerification =
  | { kind: "credited"; balance: number; coins: number }
  | { kind: "pending" }
  | { kind: "network" }
  | { kind: "rejected"; error: string; terminal?: boolean };

export function paymentVerification(status: number, body: unknown): PaymentVerification {
  const value = body && typeof body === "object" ? body as Record<string, unknown> : {};
  // 202 is an HTTP success status, but it is NOT a completed purchase.
  if (status === 202) return { kind: "pending" };
  // Preserve the reference for authentication refresh, throttling and outages.
  if (status === 401 || status === 408 || status === 429 || status >= 500) return { kind: "network" };
  if (status === 200 && value.success === true
    && typeof value.balance === "number" && Number.isSafeInteger(value.balance) /* may be negative: a refund clawback debt the next credit repays */
    && typeof value.coins === "number" && Number.isSafeInteger(value.coins) && value.coins > 0) {
    return { kind: "credited", balance: value.balance, coins: value.coins };
  }
  if (status >= 200 && status < 300) return { kind: "network" }; // malformed confirmation: never invent a balance
  return { kind: "rejected", error: "We couldn't confirm that payment. Please check its status before trying again.",
    ...(value.definitiveFailure === true ? { terminal: true } : {}) };
}

/** Once success starts verification, a WebView dismissal cannot cancel it. */
export function checkoutCallbacks<T>(verify: () => Promise<T>, finish: (result: T) => void,
  cancelled: T, failed: T, interrupted: T) {
  let phase: "open" | "verifying" | "finished" = "open";
  return {
    onSuccess: async () => {
      if (phase !== "open") return;
      phase = "verifying";
      let result: T;
      try { result = await verify(); } catch { result = interrupted; }
      phase = "finished";
      finish(result);
    },
    onCancel: () => {
      if (phase !== "open") return;
      phase = "finished";
      finish(cancelled);
    },
    onError: () => {
      if (phase !== "open") return;
      phase = "finished";
      finish(failed);
    },
  };
}
