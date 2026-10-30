"use client";

import { useCallback, useMemo, useState } from "react";
import { RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";

import { adminFetch, withQuery } from "@/lib/admin/client";
import { runAdminAction, useAdminData } from "@/lib/admin/useAdminData";
import { useToast } from "@/components/ToastProvider";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";
import { VERIFICATION_COST } from "@/lib/verification";
import {
  AdminBadge,
  AdminButton,
  AdminEmptyState,
  AdminErrorState,
  AdminPanel,
  AdminSkeletonRows,
  AdminTable,
  AdminTableScroll,
  AdminTd,
  AdminTh,
} from "@/components/admin/primitives";

/**
 * The verification review queue.
 *
 * Authorization is NOT this page: it is the three-part gate in
 * lib/admin/auth.ts that every route below re-runs per request (validated
 * session + allowlisted email + PIN), plus service-role-only RPCs at the
 * database. Hiding this screen would protect nothing; the approvals are
 * impossible without passing both.
 *
 * Approve and reject each require an explicit confirmation, and the RPCs
 * refuse anything that is not `pending` under a row lock — so two moderators
 * double-clicking produce exactly one verdict.
 */

type QueueRow = {
  id: string;
  user_id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  status: "pending" | "approved" | "rejected" | "expired";
  amount_paid: number;
  submitted_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
  reviewed_by_username: string | null;
  rejection_reason: string | null;
  activated_at: string | null;
  expires_at: string | null;
  coin_balance: number;
  verification_active: boolean;
  verification_expires_at: string | null;
  application_count: number;
};

type QueueResponse = { applications: QueueRow[] };

const TABS = [
  { key: "pending", label: "Pending" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
  { key: "expired", label: "Expired" },
] as const;

type TabKey = (typeof TABS)[number]["key"];

const STATUS_TONE: Record<QueueRow["status"], "warning" | "success" | "danger" | "neutral"> = {
  pending: "warning",
  approved: "success",
  rejected: "danger",
  expired: "neutral",
};

function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : "—";
}

export default function AdminVerificationsPage() {
  const { showToast } = useToast();

  const [tab, setTab] = useState<TabKey>("pending");
  const { data, loading, error, reload } = useAdminData<QueueResponse>(
    withQuery("/api/admin/verifications", { status: tab, limit: 100 })
  );

  const applications = useMemo(() => data?.applications ?? [], [data]);

  /* The application being reviewed in the dialog. */
  const [reviewTarget, setReviewTarget] = useState<QueueRow | null>(null);
  const [confirming, setConfirming] = useState<"approve" | "reject" | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [busy, setBusy] = useState(false);

  const closeReview = useCallback(() => {
    setReviewTarget(null);
    setConfirming(null);
    setRejectReason("");
    setBusy(false);
  }, []);

  const approve = useCallback(async () => {
    if (!reviewTarget) return;
    setBusy(true);
    const result = await runAdminAction(() =>
      adminFetch<{ success: boolean; expires_at?: string }>(
        `/api/admin/verifications/${reviewTarget.id}/approve`,
        { method: "POST", body: {} }
      )
    );
    setBusy(false);

    if (!result.ok) {
      showToast(result.error, { variant: "error" });
      if (!result.misconfigured) setConfirming(null);
      return;
    }

    showToast("Application approved — badge active for one month.", { variant: "success" });
    closeReview();
    reload();
  }, [reviewTarget, showToast, closeReview, reload]);

  const reject = useCallback(async () => {
    if (!reviewTarget) return;
    setBusy(true);
    const result = await runAdminAction(() =>
      adminFetch<{ success: boolean }>(
        `/api/admin/verifications/${reviewTarget.id}/reject`,
        { method: "POST", body: { reason: rejectReason.trim() || null } }
      )
    );
    setBusy(false);

    if (!result.ok) {
      showToast(result.error, { variant: "error" });
      if (!result.misconfigured) setConfirming(null);
      return;
    }

    showToast("Application rejected.", { variant: "success" });
    closeReview();
    reload();
  }, [reviewTarget, rejectReason, showToast, closeReview, reload]);

  return (
    <>
      <AdminPanel
        title="Verification queue"
        subtitle="Paid verification applications. Payment buys a review — the badge only activates when you approve it, and it expires one month later."
        actions={
          <AdminButton onClick={reload} disabled={loading}>
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            Refresh
          </AdminButton>
        }
      >
        <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Application status">
          {TABS.map((entry) => (
            <button
              key={entry.key}
              type="button"
              role="tab"
              aria-selected={tab === entry.key}
              onClick={() => setTab(entry.key)}
              className={`rounded-full px-4 py-1.5 text-xs font-bold uppercase tracking-wide transition ${
                tab === entry.key
                  ? "bg-gradient-to-r from-cyan-400 to-purple-500 text-black"
                  : "border border-white/10 bg-white/[0.04] text-white/60 hover:text-white"
              }`}
            >
              {entry.label}
            </button>
          ))}
        </div>

        {loading ? (
          <AdminSkeletonRows rows={5} columns={6} />
        ) : error ? (
          <AdminErrorState message={error.message} onRetry={reload} />
        ) : applications.length === 0 ? (
          <AdminEmptyState
            title={tab === "pending" ? "No pending applications" : `No ${tab} applications`}
            body={
              tab === "pending"
                ? `New verification applications will appear here the moment a user pays the ${VERIFICATION_COST}-coin fee.`
                : "Nothing reviewed in this bucket yet."
            }
          />
        ) : (
          <AdminTableScroll>
            <AdminTable
              head={
                <>
                  <AdminTh>Applicant</AdminTh>
                  <AdminTh>Application</AdminTh>
                  <AdminTh>Submitted</AdminTh>
                  <AdminTh>Status</AdminTh>
                  <AdminTh>Payment</AdminTh>
                  <AdminTh>Current badge</AdminTh>
                  <AdminTh>{""}</AdminTh>
                </>
              }
            >
              {applications.map((application) => (
                <tr key={application.id} className="border-t border-white/5">
                  <AdminTd>
                    <div className="flex items-center gap-2.5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={application.avatar_url || generatedAvatarUrl(application.user_id)}
                        alt=""
                        className="h-8 w-8 flex-none rounded-full object-cover"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-white">
                          {application.display_name || application.username || "Unknown"}
                        </p>
                        <p className="truncate text-xs text-white/40">
                          @{application.username || "—"} · {application.application_count}{" "}
                          application{application.application_count === 1 ? "" : "s"}
                        </p>
                      </div>
                    </div>
                  </AdminTd>
                  <AdminTd>
                    <span className="font-mono text-xs text-white/50">
                      {application.id.slice(0, 8)}…
                    </span>
                  </AdminTd>
                  <AdminTd>
                    <span className="text-xs text-white/60">{formatDate(application.submitted_at)}</span>
                  </AdminTd>
                  <AdminTd>
                    <AdminBadge tone={STATUS_TONE[application.status]}>{application.status}</AdminBadge>
                  </AdminTd>
                  <AdminTd>
                    <span className="text-xs font-semibold text-amber-200/90">
                      {application.amount_paid} coins ✓
                    </span>
                  </AdminTd>
                  <AdminTd>
                    {application.verification_active ? (
                      <span className="text-xs font-semibold text-emerald-300">Active</span>
                    ) : (
                      <span className="text-xs text-white/40">Inactive</span>
                    )}
                  </AdminTd>
                  <AdminTd>
                    {application.status === "pending" ? (
                      <AdminButton onClick={() => setReviewTarget(application)}>Review</AdminButton>
                    ) : (
                      <AdminButton onClick={() => setReviewTarget(application)}>Details</AdminButton>
                    )}
                  </AdminTd>
                </tr>
              ))}
            </AdminTable>
          </AdminTableScroll>
        )}
      </AdminPanel>

      {/* ── Review dialog ─────────────────────────────────────────────────── */}
      {reviewTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Application review"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeReview();
          }}
        >
          <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-white/10 bg-[#0d0b18] p-6 shadow-2xl">
            <div className="flex items-start gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={reviewTarget.avatar_url || generatedAvatarUrl(reviewTarget.user_id)}
                alt=""
                className="h-12 w-12 flex-none rounded-full object-cover"
              />
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-lg font-bold text-white">
                  {reviewTarget.display_name || reviewTarget.username || "Unknown applicant"}
                </h2>
                <p className="truncate text-xs text-white/40">
                  @{reviewTarget.username || "—"} · {reviewTarget.user_id.slice(0, 8)}…
                </p>
              </div>
              <AdminBadge tone={STATUS_TONE[reviewTarget.status]}>{reviewTarget.status}</AdminBadge>
            </div>

            <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
              <div>
                <dt className="text-white/40">Application ID</dt>
                <dd className="mt-0.5 font-mono text-white/80">{reviewTarget.id}</dd>
              </div>
              <div>
                <dt className="text-white/40">Submitted</dt>
                <dd className="mt-0.5 text-white/80">{formatDate(reviewTarget.submitted_at)}</dd>
              </div>
              <div>
                <dt className="text-white/40">Payment</dt>
                <dd className="mt-0.5 font-semibold text-amber-200/90">
                  {reviewTarget.amount_paid} coins received
                </dd>
              </div>
              <div>
                <dt className="text-white/40">Wallet balance</dt>
                <dd className="mt-0.5 text-white/80">{reviewTarget.coin_balance} coins</dd>
              </div>
              <div>
                <dt className="text-white/40">Current verification</dt>
                <dd className="mt-0.5 text-white/80">
                  {reviewTarget.verification_active
                    ? `Active until ${formatDate(reviewTarget.verification_expires_at)}`
                    : "Inactive"}
                </dd>
              </div>
              <div>
                <dt className="text-white/40">Application history</dt>
                <dd className="mt-0.5 text-white/80">
                  {reviewTarget.application_count} total
                </dd>
              </div>
              {reviewTarget.reviewed_at && (
                <div className="col-span-2">
                  <dt className="text-white/40">Reviewed</dt>
                  <dd className="mt-0.5 text-white/80">
                    {formatDate(reviewTarget.reviewed_at)}
                    {reviewTarget.reviewed_by_username ? ` by @${reviewTarget.reviewed_by_username}` : ""}
                    {reviewTarget.rejection_reason ? ` — "${reviewTarget.rejection_reason}"` : ""}
                  </dd>
                </div>
              )}
              {reviewTarget.expires_at && (
                <div className="col-span-2">
                  <dt className="text-white/40">Badge window</dt>
                  <dd className="mt-0.5 text-white/80">
                    {formatDate(reviewTarget.activated_at)} → {formatDate(reviewTarget.expires_at)}
                  </dd>
                </div>
              )}
            </dl>

            <div className="mt-5 rounded-xl border border-white/8 bg-white/[0.03] px-3.5 py-3 text-[0.6875rem] leading-relaxed text-white/45">
              <p className="flex items-center gap-1.5 font-semibold uppercase tracking-wide text-white/55">
                <ShieldAlert size={12} aria-hidden /> Review checklist
              </p>
              <p className="mt-1">
                Approval activates the badge for one calendar month and notifies the applicant. Payment
                alone never justifies approval — check the account for abuse, spam or impersonation
                before deciding.
              </p>
            </div>

            {/* Confirmations happen inline: the first tap reveals the second. */}
            {reviewTarget.status === "pending" && confirming === null && (
              <div className="mt-5 flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfirming("approve")}
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 px-4 py-2.5 text-sm font-black text-black transition hover:brightness-110"
                >
                  <ShieldCheck size={15} aria-hidden /> Approve
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming("reject")}
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-2.5 text-sm font-black text-rose-200 transition hover:bg-rose-500/20"
                >
                  Reject
                </button>
              </div>
            )}

            {confirming === "approve" && (
              <div className="mt-5 rounded-xl border border-emerald-400/25 bg-emerald-500/10 p-4">
                <p className="text-sm font-semibold text-emerald-200">
                  Approve this application?
                </p>
                <p className="mt-1 text-xs text-emerald-200/70">
                  The badge activates immediately and expires one month from now. The applicant is
                  notified in-app.
                </p>
                <div className="mt-3 flex gap-2">
                  <AdminButton onClick={() => setConfirming(null)} disabled={busy}>
                    Cancel
                  </AdminButton>
                  <button
                    type="button"
                    onClick={() => void approve()}
                    disabled={busy}
                    className="flex-1 rounded-lg bg-emerald-400 px-4 py-2 text-sm font-black text-black transition hover:brightness-110 disabled:opacity-50"
                  >
                    {busy ? "Approving…" : "Confirm approval"}
                  </button>
                </div>
              </div>
            )}

            {confirming === "reject" && (
              <div className="mt-5 rounded-xl border border-rose-400/25 bg-rose-500/10 p-4">
                <label className="text-sm font-semibold text-rose-200" htmlFor="reject-reason">
                  Reason for rejection <span className="font-normal text-rose-200/60">(optional)</span>
                </label>
                <textarea
                  id="reject-reason"
                  value={rejectReason}
                  onChange={(event) => setRejectReason(event.target.value.slice(0, 200))}
                  rows={2}
                  maxLength={200}
                  placeholder="Shown to the applicant in their notification."
                  className="mt-2 w-full resize-none rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-white outline-none focus:border-rose-300/40"
                />
                <p className="mt-1 text-right text-[0.625rem] text-white/35">
                  {200 - rejectReason.length} characters left
                </p>
                <div className="mt-2 flex gap-2">
                  <AdminButton onClick={() => setConfirming(null)} disabled={busy}>
                    Cancel
                  </AdminButton>
                  <button
                    type="button"
                    onClick={() => void reject()}
                    disabled={busy}
                    className="flex-1 rounded-lg bg-rose-400 px-4 py-2 text-sm font-black text-black transition hover:brightness-110 disabled:opacity-50"
                  >
                    {busy ? "Rejecting…" : "Confirm rejection"}
                  </button>
                </div>
              </div>
            )}

            {reviewTarget.status !== "pending" && (
              <div className="mt-5">
                <AdminButton onClick={closeReview}>Close</AdminButton>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
