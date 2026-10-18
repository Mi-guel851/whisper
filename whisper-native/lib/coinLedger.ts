import { useCallback, useState } from "react";

import type { CoinReceipt } from "@/components/CoinReceiptSheet";
import {
  fetchTransferReceipt,
  isTransferTransaction,
  receiptFromTransaction,
  type WalletReceipt,
} from "@/lib/coins";
import type { CoinTransaction } from "@/lib/types";

/**
 * THE LEDGER'S RECEIPT PATH — shared by the coin store and `app/coin-history.tsx`.
 *
 * Two paths, and which one a row takes is not a style choice — it is the web
 * page's `handleOpenReceipt`, ported once so both native surfaces answer a tap
 * identically:
 *
 *   - A **transfer** has a counterparty, a fee and a server-issued reference, and
 *     the two masked wallet addresses on it are only ever produced by the
 *     database. `get_transfer_receipt` is the sole source for those, so a
 *     transfer costs one round trip (and the row spins while it flies).
 *   - **Everything else** — a purchase, a spend, a refund, a streak reward, an
 *     admin grant — is a settled single-sided fact whose ledger row already holds
 *     every field the receipt shows, so it is built locally and opens in the same
 *     frame as the tap. Inventing a server call there would add latency to data
 *     the client is already holding.
 *
 * The `receiptLoadingId` guard makes a second tap on an in-flight row a no-op
 * rather than a duplicate request.
 */
export function useWalletReceipts(onError: (message: string) => void) {
  const [receipt, setReceipt] = useState<CoinReceipt | null>(null);
  const [receiptLoadingId, setReceiptLoadingId] = useState<string | null>(null);

  const open = useCallback(
    async (tx: CoinTransaction) => {
      if (!isTransferTransaction(tx)) {
        setReceipt(toSheetReceipt(receiptFromTransaction(tx)));
        return;
      }

      if (receiptLoadingId) return;
      setReceiptLoadingId(tx.id);
      try {
        const fetched = await fetchTransferReceipt(tx.reference as string);
        if (!fetched) {
          onError("Couldn't open that receipt.");
          return;
        }
        setReceipt(toSheetReceipt(fetched));
      } finally {
        setReceiptLoadingId(null);
      }
    },
    [onError, receiptLoadingId]
  );

  const close = useCallback(() => setReceipt(null), []);

  return { receipt, receiptLoadingId, open, close, setReceipt };
}

/** Maps the database receipt shape onto the sheet's props, keeping the web
 *  modal's conditional rows: fee only for transfers, counterparty only when the
 *  database masked one, "New balance" only for a completed send. */
export function toSheetReceipt(receipt: WalletReceipt): CoinReceipt {
  const incoming = receipt.direction === "in";
  return {
    status: receipt.status,
    amount: receipt.amount,
    typeLabel: receipt.type_label || "Coin Transfer",
    detail: receipt.detail ?? null,
    createdAt: receipt.created_at,
    reference: receipt.reference,
    direction: receipt.direction,
    hasFee: receipt.has_fee !== false,
    fee: receipt.fee,
    senderAddress: receipt.sender_address,
    recipientAddress: receipt.recipient_address,
    failureReason: receipt.failure_reason,
    newBalance:
      typeof receipt.balance === "number" && receipt.status === "completed" && !incoming
        ? receipt.balance
        : undefined,
  };
}

/** One failed-send receipt, for the two paths that can produce it: the RPC threw
 *  (nothing was committed — no coins moved) or the network never answered. The
 *  wording is the web's, character for character, because it is the sentence
 *  that tells someone their money did not leave. */
export function failedTransferReceipt(amount: number, reason: string): CoinReceipt {
  return {
    status: "failed",
    reference: "—",
    amount,
    hasFee: true,
    fee: 0,
    detail: null,
    createdAt: new Date().toISOString(),
    failureReason: reason,
  };
}
