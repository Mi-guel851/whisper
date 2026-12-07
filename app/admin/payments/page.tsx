"use client";

import { useCallback, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, RotateCcw, ShieldCheck } from "lucide-react";

import { adminFetch } from "@/lib/admin/client";
import { runAdminAction, useAdminData } from "@/lib/admin/useAdminData";
import { useToast } from "@/components/ToastProvider";
import {
  AdminBadge,
  AdminButton,
  AdminEmptyState,
  AdminErrorState,
  AdminPanel,
  AdminRow,
  AdminSkeletonRows,
  AdminStatCard,
  AdminTable,
  AdminTableScroll,
  AdminTd,
  AdminTh,
  adminInputClass,
} from "@/components/admin/primitives";

/**
 * Payments: a read-only reconciliation report, and a deliberate recovery action.
 *
 * WHY THE TWO ARE SEPARATE
 *
 * This page exists because real money was taken before the webhook was
 * configured, and successful Paystack charges can exist with no coins behind
 * them. Loading the report NEVER credits anything — it is a classification of
 * what Paystack recorded against what Whisper's ledger says. Crediting happens
 * only after an administrator selects specific references and presses a second,
 * explicit approval, which names the references in the request and lands in the
 * admin audit log.
 *
 * That shape is on purpose. A "credit everything outstanding" button would be a
 * machine minting coins from a report nobody read — and if the report is wrong
 * (a charge matched to the wrong owner, an amount from another currency), the
 * mistake is irreversible money.
 */

type ReconciliationEntry = {
  reference: string;
  verdict: "credited" | "legacy_credited" | "recoverable" | "ambiguous" | "not_successful" | "unmatched";
  action: "none" | "credit" | "review";
  path: "purchase" | "legacy" | null;
  userId: string | null;
  coins: number | null;
  amountMinorUnits: number | null;
  currency: string | null;
  paidAt: string | null;
  channel: string | null;
  customerEmail: string | null;
  purchaseStatus: string | null;
  creditCoins: number | null;
  reasons: string[];
};

type ReconciliationReport = {
  window: { from: string; to: string };
  scanned: { transactions: number; ledgerRows: number };
  summary: {
    credited: number;
    legacyCredited: number;
    recoverable: number;
    ambiguous: number;
    notSuccessful: number;
    coinsPendingRecovery: number;
  };
  entries: ReconciliationEntry[];
  paystack?: { pagesRead: number; pageCount: number; totalReported: number; truncated: boolean };
};

type RecoveryResponse = {
  summary: { requested: number; credited: number; replayed: number; needsAttention: number };
  results: { reference: string; outcome: string; coins?: number; balance?: number; reason?: string }[];
};

const VERDICT_TONE: Record<ReconciliationEntry["verdict"], "success" | "warning" | "danger" | "accent" | "neutral"> = {
  credited: "success",
  legacy_credited: "accent",
  recoverable: "warning",
  ambiguous: "danger",
  not_successful: "neutral",
  unmatched: "neutral",
};

function formatNaira(minorUnits: number | null) {
  if (minorUnits == null) return "—";
  return `₦${(minorUnits / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

export default function AdminPaymentsPage() {
  const { showToast } = useToast();
  const {
    data: report,
    loading,
    error,
    reload,
  } = useAdminData<ReconciliationReport>("/api/admin/payments/reconciliation?pages=3");

  const [selected, setSelected] = useState<string[]>([]);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const recoverable = useMemo(
    () => (report?.entries ?? []).filter((entry) => entry.verdict === "recoverable"),
    [report]
  );

  const selectedEntries = useMemo(
    () => recoverable.filter((entry) => selected.includes(entry.reference)),
    [recoverable, selected]
  );

  const selectedCoins = selectedEntries.reduce((sum, entry) => sum + (entry.coins ?? 0), 0);

  const toggle = useCallback((reference: string) => {
    setSelected((current) =>
      current.includes(reference) ? current.filter((value) => value !== reference) : [...current, reference]
    );
  }, []);

  const recover = useCallback(async () => {
    if (selected.length === 0) return;
    setBusy(true);
    const result = await runAdminAction(() =>
      adminFetch<RecoveryResponse>("/api/admin/payments/reconciliation", {
        method: "POST",
        body: {
          references: selected,
          /* The exact literal the server requires. An accidental click cannot
             produce it, and neither can a script that found the endpoint. */
          confirm: "credit-verified-payments",
          reason: reason.trim() || "historical uncredited payment",
        },
      })
    );
    setBusy(false);

    if (!result.ok) {
      showToast(result.error, { variant: "error" });
      return;
    }

    const { credited, replayed, needsAttention } = result.value.summary;
    showToast(
      `${credited} credited, ${replayed} already settled${
        needsAttention ? `, ${needsAttention} still need attention` : ""
      }.`,
      { variant: needsAttention ? "warning" : "success" }
    );
    setApprovalOpen(false);
    setSelected([]);
    setReason("");
    reload();
  }, [selected, reason, showToast, reload]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-[var(--admin-text)] sm:text-2xl">Payments</h1>
          <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-[var(--admin-muted)]">
            Paystack&apos;s successful charges, joined against Whisper&apos;s purchase records and coin
            ledger. Loading this report credits nothing. Recovery is a separate, approved action for
            the references you select, and every recovery is written to the audit log.
          </p>
        </div>
        <AdminButton variant="subtle" onClick={reload} disabled={loading}>
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          Re-scan
        </AdminButton>
      </div>

      {error ? (
        <AdminErrorState message={error.message} onRetry={reload} misconfigured={error.misconfigured} />
      ) : loading && !report ? (
        <AdminSkeletonRows rows={5} columns={5} />
      ) : !report ? (
        <AdminEmptyState title="No report" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <AdminStatCard
              label="Recoverable"
              value={report.summary.recoverable}
              hint={`${report.summary.coinsPendingRecovery.toLocaleString()} coins pending`}
              tone={report.summary.recoverable > 0 ? "warning" : "default"}
            />
            <AdminStatCard
              label="Ambiguous"
              value={report.summary.ambiguous}
              hint="Needs manual review"
              tone={report.summary.ambiguous > 0 ? "danger" : "default"}
            />
            <AdminStatCard label="Credited" value={report.summary.credited} hint="Purchase + ledger agree" tone="success" />
            <AdminStatCard
              label="Legacy credited"
              value={report.summary.legacyCredited}
              hint="Credited before purchase records"
              tone="accent"
            />
          </div>

          <p className="text-[11.5px] text-[var(--admin-muted)]">
            Window {new Date(report.window.from).toLocaleDateString()} →{" "}
            {new Date(report.window.to).toLocaleDateString()} · {report.scanned.transactions} gateway
            transactions · {report.scanned.ledgerRows} ledger rows
            {report.paystack?.truncated
              ? ` · Paystack reports ${report.paystack.totalReported} in this window, ${report.scanned.transactions} read`
              : ""}
          </p>

          {recoverable.length > 0 && (
            <AdminPanel
              title="Recovery candidates"
              subtitle="Paid at Paystack, no coin credit, and every detail resolves. Select what you have reviewed."
              actions={
                <AdminButton
                  variant="primary"
                  disabled={selected.length === 0 || busy}
                  onClick={() => setApprovalOpen(true)}
                >
                  <ShieldCheck size={14} />
                  Review {selected.length || ""}
                </AdminButton>
              }
            >
              <AdminTableScroll>
                <AdminTable
                  head={
                    <>
                      <AdminTh />
                      <AdminTh>Reference</AdminTh>
                      <AdminTh>Owner</AdminTh>
                      <AdminTh className="text-right">Coins</AdminTh>
                      <AdminTh className="text-right">Paid</AdminTh>
                      <AdminTh>Why</AdminTh>
                    </>
                  }
                >
                  {recoverable.map((entry, index) => (
                    <AdminRow key={entry.reference} index={index}>
                      <AdminTd>
                        <input
                          type="checkbox"
                          aria-label={`Select ${entry.reference}`}
                          checked={selected.includes(entry.reference)}
                          onChange={() => toggle(entry.reference)}
                          className="h-4 w-4 rounded border-[var(--admin-line)]"
                        />
                      </AdminTd>
                      <AdminTd className="max-w-[14rem] truncate font-mono text-[11.5px] text-[var(--admin-text)]">
                        {entry.reference}
                      </AdminTd>
                      <AdminTd className="max-w-[10rem] truncate text-[11.5px] text-[var(--admin-muted)]">
                        {entry.userId ?? "—"}
                      </AdminTd>
                      <AdminTd className="admin-numeric text-right font-bold">
                        {(entry.coins ?? 0).toLocaleString()}
                      </AdminTd>
                      <AdminTd className="admin-numeric text-right text-[12px]">
                        {formatNaira(entry.amountMinorUnits)}
                      </AdminTd>
                      <AdminTd className="max-w-[20rem] text-[11.5px] leading-relaxed text-[var(--admin-muted)]">
                        {entry.reasons.join("; ")}
                      </AdminTd>
                    </AdminRow>
                  ))}
                </AdminTable>
              </AdminTableScroll>
            </AdminPanel>
          )}

          {approvalOpen && (
            <AdminPanel
              title="Approve recovery"
              subtitle={`${selectedEntries.length} payment(s) · ${selectedCoins.toLocaleString()} coins · this cannot be undone`}
              actions={
                <AdminButton variant="ghost" onClick={() => setApprovalOpen(false)} disabled={busy}>
                  Cancel
                </AdminButton>
              }
            >
              <div className="space-y-3 p-4">
                <ul className="max-h-44 space-y-1 overflow-y-auto rounded-xl border border-[var(--admin-line)] p-3 font-mono text-[11.5px] text-[var(--admin-muted)]">
                  {selectedEntries.map((entry) => (
                    <li key={entry.reference} className="flex justify-between gap-3">
                      <span className="truncate">{entry.reference}</span>
                      <span className="flex-none">{(entry.coins ?? 0).toLocaleString()} coins</span>
                    </li>
                  ))}
                </ul>
                <label className="block">
                  <span className="mb-1.5 block text-[11.5px] font-semibold text-[var(--admin-muted)]">
                    Reason (recorded in the audit log)
                  </span>
                  <input
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder="historical uncredited payment"
                    maxLength={200}
                    className={adminInputClass}
                  />
                </label>
                <p className="flex items-start gap-2 text-[11.5px] leading-relaxed text-[var(--admin-muted)]">
                  <AlertTriangle size={14} className="mt-0.5 flex-none text-[var(--admin-warning)]" />
                  Each reference is re-verified with Paystack at the moment you approve. A charge that is
                  not successful, or whose owner or quantity cannot be established, is refused rather than
                  guessed. A payment already credited is reported as a replay and credits nothing.
                </p>
                <AdminButton variant="primary" onClick={recover} disabled={busy || selected.length === 0}>
                  {busy ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                  {busy ? "Crediting…" : `Credit ${selectedEntries.length} verified payment(s)`}
                </AdminButton>
              </div>
            </AdminPanel>
          )}

          <AdminPanel
            title="All charges in this window"
            subtitle="Read-only classification — nothing here credits anything."
            actions={
              <AdminButton variant="subtle" onClick={reload} disabled={loading}>
                <RotateCcw size={13} />
                Reload
              </AdminButton>
            }
          >
            {report.entries.length === 0 ? (
              <AdminEmptyState title="Nothing in this window" body="No charges or purchases were recorded." />
            ) : (
              <AdminTableScroll>
                <AdminTable
                  head={
                    <>
                      <AdminTh>Verdict</AdminTh>
                      <AdminTh>Reference</AdminTh>
                      <AdminTh className="text-right">Coins</AdminTh>
                      <AdminTh className="text-right">Amount</AdminTh>
                      <AdminTh>Detail</AdminTh>
                    </>
                  }
                >
                  {report.entries.map((entry, index) => (
                    <AdminRow key={`${entry.reference}-${entry.verdict}`} index={index}>
                      <AdminTd>
                        <AdminBadge tone={VERDICT_TONE[entry.verdict]}>
                          {entry.verdict.replace("_", " ")}
                        </AdminBadge>
                      </AdminTd>
                      <AdminTd className="max-w-[14rem] truncate font-mono text-[11.5px]">
                        {entry.reference}
                      </AdminTd>
                      <AdminTd className="admin-numeric text-right font-bold">
                        {entry.coins != null ? entry.coins.toLocaleString() : "—"}
                      </AdminTd>
                      <AdminTd className="admin-numeric text-right text-[12px]">
                        {formatNaira(entry.amountMinorUnits)}
                      </AdminTd>
                      <AdminTd className="max-w-[22rem] text-[11.5px] leading-relaxed text-[var(--admin-muted)]">
                        {entry.reasons.join("; ")}
                      </AdminTd>
                    </AdminRow>
                  ))}
                </AdminTable>
              </AdminTableScroll>
            )}
          </AdminPanel>
        </>
      )}
    </div>
  );
}
