"use client";

import { useCallback, useMemo, useState } from "react";
import { RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import { adminFetch, withQuery } from "@/lib/admin/client";
import { runAdminAction, useAdminData } from "@/lib/admin/useAdminData";
import { useToast } from "@/components/ToastProvider";
import { useAdmin } from "@/components/admin/AdminShell";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";
import { AdminBadge, AdminButton, AdminEmptyState, AdminErrorState, AdminPanel, AdminSkeletonRows, AdminTable, AdminTableScroll, AdminTd, AdminTh } from "@/components/admin/primitives";
import type { VerificationEligibility } from "@/shared/member-verification";
import type { MembershipSubscription } from "@/shared/membership";

type QueueRow = {
  id: string; user_id: string; username: string | null; display_name: string | null; avatar_url: string | null;
  status: "pending" | "approved" | "rejected" | "expired"; badge_type: "blue" | "white" | "legacy_blue"; is_legacy: boolean;
  amount_paid: number; submitted_at: string; reviewed_at: string | null; rejection_reason: string | null;
  activated_at: string | null; expires_at: string | null; tier: "free" | "premium" | "gold";
  current_subscription: MembershipSubscription | null; account_created_at: string | null; reviewed_by: string | null;
  eligibility: VerificationEligibility; previous_bans: number; confirmed_violations: number; reports: number;
  moderation_strikes: number; integrity: { baseline_passed?: boolean; enhanced_passed?: boolean; notes?: string | null } | null;
  badge_status: "active" | "suspended" | "expired" | "revoked" | null; suspension_reason: string | null;
};
const TABS = [{ key: "pending", label: "Pending" }, { key: "approved", label: "Approved" }, { key: "rejected", label: "Rejected" }, { key: "expired", label: "Expired" }] as const;
type TabKey = (typeof TABS)[number]["key"];
const TONE: Record<QueueRow["status"], "warning" | "success" | "danger" | "neutral"> = { pending: "warning", approved: "success", rejected: "danger", expired: "neutral" };
const fmt = (v: string | null) => v && Number.isFinite(new Date(v).getTime()) ? new Date(v).toLocaleString() : "—";
const badgeLabel = (t: QueueRow["badge_type"]) => t === "white" ? "White" : t === "legacy_blue" ? "Legacy Blue" : "Blue";

export default function AdminVerificationsPage() {
  const { showToast } = useToast();
  const { admin } = useAdmin();
  const [tab, setTab] = useState<TabKey>("pending");
  const { data, loading, error, reload } = useAdminData<{ applications: QueueRow[] }>(withQuery("/api/admin/verifications", { status: tab, limit: 100 }));
  const applications = useMemo(() => data?.applications ?? [], [data]);
  const [target, setTarget] = useState<QueueRow | null>(null);
  const [confirming, setConfirming] = useState<"approve" | "reject" | null>(null);
  const [reason, setReason] = useState("");
  const [integrity, setIntegrity] = useState(false);
  const [enhanced, setEnhanced] = useState(false);
  const [legacyAck, setLegacyAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [badgeReason, setBadgeReason] = useState("");
  const [violation, setViolation] = useState({ category: "community", reason: "", confirmed: true });
  const close = useCallback(() => { setTarget(null); setConfirming(null); setReason(""); setIntegrity(false); setEnhanced(false); setLegacyAck(false); setBusy(false); setBadgeReason(""); setViolation({ category: "community", reason: "", confirmed: true }); }, []);
  const open = (row: QueueRow) => { close(); setTarget(row); setIntegrity(Boolean(row.integrity?.baseline_passed)); setEnhanced(Boolean(row.integrity?.enhanced_passed)); };

  const review = async (approve: boolean) => {
    if (!target) return;
    setBusy(true);
    const result = await runAdminAction(() => adminFetch<{ success: boolean }>(`/api/admin/verifications/${target.id}/${approve ? "approve" : "reject"}`, {
      method: "POST", body: approve ? { integrity: blueReview ? false : integrity, enhanced: blueReview ? false : enhanced, legacy_ack: legacyAck } : { reason: reason.trim() || null },
    }));
    setBusy(false);
    if (!result.ok) { showToast(result.error, { variant: "error" }); return; }
    showToast(approve ? "Application approved. Badge eligibility is now server-enforced." : "Application rejected.", { variant: "success" });
    close(); reload();
  };
  const setSuspension = async (suspend: boolean) => {
    if (!target || badgeReason.trim().length < 3) { showToast("Add a reason of at least 3 characters.", { variant: "error" }); return; }
    setBusy(true);
    const result = await runAdminAction(() => adminFetch<{ success: boolean }>("/api/admin/verifications/suspension", { method: "POST", body: { user_id: target.user_id, badge_type: target.badge_type, suspend, reason: badgeReason.trim() } }));
    setBusy(false);
    if (!result.ok) { showToast(result.error, { variant: "error" }); return; }
    showToast(suspend ? "Badge suspended." : "Badge restored.", { variant: "success" }); setBadgeReason(""); reload();
  };
  const recordViolation = async () => {
    if (!target || violation.reason.trim().length < 3) { showToast("Add a violation reason of at least 3 characters.", { variant: "error" }); return; }
    setBusy(true);
    const result = await runAdminAction(() => adminFetch<{ success: boolean }>("/api/admin/verifications/violations", { method: "POST", body: { user_id: target.user_id, category: violation.category, reason: violation.reason.trim(), confirmed: violation.confirmed } }));
    setBusy(false);
    if (!result.ok) { showToast(result.error, { variant: "error" }); return; }
    showToast(violation.confirmed ? "Confirmed violation recorded." : "Unconfirmed note recorded. It does not disqualify the account.", { variant: "success" });
    setViolation({ category: "community", reason: "", confirmed: true }); reload();
  };

  const e = target?.eligibility;
  const blueReview = target?.badge_type === "blue" && !target.is_legacy;
  const canApprove = target?.is_legacy ? legacyAck : blueReview
    ? Boolean(e?.eligible && e.active_membership && e.badge_type === "blue" && e.no_recent_violations)
    : Boolean(integrity && (target?.badge_type !== "white" || enhanced) && e?.eligible);
  /* The database lets a superadmin review their own application and refuses
     everyone else. Say which case this is before the click, not after it. */
  const ownApplication = target !== null && target.user_id === admin.user_id;
  const selfReviewAllowed = admin.role === "superadmin";
  const blockedBySelfReview = ownApplication && !selfReviewAllowed;
  return <>
    <AdminPanel title="Verification queue" subtitle="Blue: active Premium/Gold + seven clean days, then human approval. White/Gold and legacy reviews keep their existing rules. Payment never grants a badge." actions={<AdminButton onClick={reload} disabled={loading}><RefreshCw size={14} className={loading ? "animate-spin" : ""} />Refresh</AdminButton>}>
      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Application status">{TABS.map(t => <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} className={`rounded-full px-4 py-1.5 text-xs font-bold uppercase tracking-wide ${tab === t.key ? "bg-gradient-to-r from-cyan-400 to-purple-500 text-black" : "border border-white/10 bg-white/[0.04] text-white/60"}`}>{t.label}</button>)}</div>
      {loading ? <AdminSkeletonRows rows={5} columns={6} /> : error ? <AdminErrorState message={error.message} onRetry={reload} /> : applications.length === 0 ? <AdminEmptyState title="No applications" body="Nothing in this status right now." /> : <AdminTableScroll><AdminTable head={<tr><AdminTh>Applicant</AdminTh><AdminTh>Badge</AdminTh><AdminTh>Plan</AdminTh><AdminTh>Submitted</AdminTh><AdminTh>Status</AdminTh><AdminTh>Eligibility</AdminTh><AdminTh /></tr>}>{applications.map(a => <tr key={a.id}>
          <AdminTd><div className="flex items-center gap-3"><img src={a.avatar_url || generatedAvatarUrl(a.user_id)} alt="" className="h-9 w-9 rounded-full object-cover" /><div className="min-w-0"><p className="truncate text-sm font-semibold text-white">{a.display_name || a.username || "Unknown"}</p><p className="truncate text-xs text-white/40">@{a.username || "—"}{a.is_legacy ? " · legacy paid" : ""}</p>{a.user_id === admin.user_id && <p className="text-[10px] font-bold uppercase tracking-wide text-amber-300">Your application</p>}</div></div></AdminTd>
          <AdminTd><AdminBadge tone={a.badge_type === "white" ? "neutral" : "success"}>{badgeLabel(a.badge_type)}</AdminBadge></AdminTd>
          <AdminTd><span className="text-xs capitalize text-white/70">{a.tier}</span></AdminTd>
          <AdminTd><span className="text-xs text-white/60">{fmt(a.submitted_at)}</span></AdminTd>
          <AdminTd><AdminBadge tone={TONE[a.status]}>{a.status}</AdminBadge>{a.badge_status === "suspended" && <span className="ml-2 text-xs text-amber-300">suspended</span>}</AdminTd>
          <AdminTd><span className="text-xs text-white/70">{a.eligibility?.badge_type === "blue" ? (a.eligibility.no_recent_violations ? "✔️ Clean 7 days" : "✖️ Recent violation") : `${a.eligibility?.activity_days ?? 0}/${a.eligibility?.required_activity_days ?? 30} days`}</span></AdminTd>
          <AdminTd><AdminButton onClick={() => open(a)}>{a.status === "pending" ? "Review" : "Details"}</AdminButton></AdminTd>
        </tr>)}
      </AdminTable></AdminTableScroll>}
    </AdminPanel>

    {target && <div data-spring-press className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Application review" onClick={ev => { if (ev.target === ev.currentTarget) close(); }}>
      <div className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-white/10 bg-[#0d0b18] p-6 shadow-2xl">
        <div className="flex items-start gap-3"><img src={target.avatar_url || generatedAvatarUrl(target.user_id)} alt="" className="h-12 w-12 rounded-full object-cover" /><div className="min-w-0 flex-1"><h2 className="truncate text-lg font-bold text-white">{target.display_name || target.username || "Applicant"}</h2><p className="text-xs text-white/40">@{target.username || "—"} · {badgeLabel(target.badge_type)} · {target.tier}</p></div><AdminBadge tone={TONE[target.status]}>{target.status}</AdminBadge></div>
        <dl className="mt-5 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
          <div><dt className="text-white/40">Submitted</dt><dd className="text-white/80">{fmt(target.submitted_at)}</dd></div>
          <div><dt className="text-white/40">Account created</dt><dd className="text-white/80">{fmt(target.account_created_at)}</dd></div>
          <div><dt className="text-white/40">Current paid period ends</dt><dd className="text-white/80">{fmt(target.current_subscription?.expires_at ?? null)}</dd></div>
          <div><dt className="text-white/40">Reviewed by / at</dt><dd className="break-all text-white/80">{target.reviewed_by ?? "Not reviewed"} · {fmt(target.reviewed_at)}</dd></div>
          <div><dt className="text-white/40">Legacy payment</dt><dd className="text-white/80">{target.amount_paid} coins</dd></div>
          <div><dt className="text-white/40">Badge expiry</dt><dd className="text-white/80">{fmt(target.expires_at)}</dd></div>
          <div><dt className="text-white/40">Previous bans</dt><dd className="text-white/80">{target.previous_bans}</dd></div>
          <div><dt className="text-white/40">Confirmed violations</dt><dd className="text-white/80">{target.confirmed_violations}</dd></div>
          <div><dt className="text-white/40">Reports / strikes</dt><dd className="text-white/80">{target.reports} / {target.moderation_strikes}</dd></div>
        </dl>
        {e && <div className="mt-5 rounded-xl border border-white/10 bg-white/[0.03] p-4"><p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-white/60"><ShieldAlert size={14} /> Server eligibility</p><ul className="mt-3 grid gap-2 text-xs text-white/70 sm:grid-cols-2">
          {e.badge_type === "blue" ? <>
            <li className={e.active_membership ? "text-emerald-300" : "text-rose-300"}>{e.active_membership ? "✔️ Active Premium" : "✖️ No Active Premium"}{e.active_membership ? ` (${target.tier})` : ""}</li>
            <li className={e.no_recent_violations ? "text-emerald-300" : "text-rose-300"}>{e.no_recent_violations ? "✔️ No violations in the last 7 days" : "✖️ Recent violation detected"}</li>
          </> : <>
            <li>Membership: {e.active_membership ? "eligible" : "not eligible"}</li><li>Activity: {e.activity_days}/{e.required_activity_days} days</li><li>No prior bans: {e.no_previous_bans ? "yes" : "no"}</li><li>No confirmed violations: {e.no_confirmed_violations ? "yes" : "no"}</li><li>Baseline integrity: {e.integrity_passed ? "passed" : "pending"}</li><li>Enhanced integrity: {e.enhanced_integrity_passed ? "passed" : "pending"}</li>
          </>}
        </ul><p className="mt-3 text-[11px] text-white/40">{blueReview ? "Only existing recorded violations count. Both checks run again atomically on approval. Private moderation evidence stays in the moderation board." : "Unconfirmed reports do not disqualify. Blue approval never implies White approval."}</p></div>}
        {target.rejection_reason && !blueReview && <p className="mt-4 rounded-xl border border-rose-400/20 bg-rose-500/10 p-3 text-xs text-rose-200">Previous rejection: {target.rejection_reason}</p>}
        {target.suspension_reason && <p className="mt-4 rounded-xl border border-amber-400/20 bg-amber-500/10 p-3 text-xs text-amber-200">Suspension: {target.suspension_reason}</p>}

        {ownApplication && <p className="mt-5 rounded-xl border border-amber-400/20 bg-amber-500/10 p-4 text-xs leading-relaxed text-amber-200">{selfReviewAllowed
          ? "This is your own application. A superadmin may review their own badge; the review is recorded as a self-review in the audit trail."
          : "This is your own application. Only a superadmin can review their own badge, so another admin has to review this one. Sign in with a different admin account to do it."}</p>}
        {target.status === "pending" && !blockedBySelfReview && <>
          <div className="mt-5 space-y-2 rounded-xl border border-white/10 p-4 text-xs text-white/70">
            {target.is_legacy ? <label className="flex items-start gap-2"><input type="checkbox" checked={legacyAck} onChange={ev => setLegacyAck(ev.target.checked)} className="mt-0.5" /><span>This is a legacy paid application. I acknowledge the original purchase and approve a legacy Blue badge for one month without removing the paid entitlement.</span></label> : blueReview ? <p className="text-emerald-200">Blue requires only the two eligibility checks above and your explicit approval. No activity or integrity-review prerequisite.</p> : <>
              <label className="flex items-center gap-2"><input type="checkbox" checked={integrity} onChange={ev => setIntegrity(ev.target.checked)} />Baseline account-integrity review passed</label>
              {target.badge_type === "white" && <label className="flex items-center gap-2"><input type="checkbox" checked={enhanced} onChange={ev => setEnhanced(ev.target.checked)} />Enhanced Gold integrity review passed</label>}
            </>}
          </div>
          {confirming === null ? <div className="mt-5 flex gap-2"><button type="button" disabled={!canApprove} onClick={() => setConfirming("approve")} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 px-4 py-2.5 text-sm font-black text-black disabled:opacity-40"><ShieldCheck size={15} />Approve</button><button type="button" onClick={() => setConfirming("reject")} className="flex-1 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-2.5 text-sm font-black text-rose-200">Reject</button></div>
          : <div className="mt-5 rounded-xl border border-white/10 bg-white/[0.03] p-4"><p className="text-sm font-semibold text-white">{confirming === "approve" ? "Confirm approval?" : "Reason for rejection (optional)"}</p>{confirming === "reject" && <textarea value={reason} onChange={ev => setReason(ev.target.value.slice(0, 1000))} rows={2} className="mt-2 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-white" placeholder={blueReview ? "Internal review note — not shared with the applicant" : "Shown to the applicant."} />}<div className="mt-3 flex gap-2"><AdminButton onClick={() => setConfirming(null)} disabled={busy}>Cancel</AdminButton><button type="button" disabled={busy} onClick={() => void review(confirming === "approve")} className="flex-1 rounded-lg bg-white px-4 py-2 text-sm font-black text-black disabled:opacity-50">{busy ? "Saving…" : confirming === "approve" ? "Confirm approval" : "Confirm rejection"}</button></div></div>}
        </>}

        {target.badge_status && <div className="mt-5 rounded-xl border border-white/10 p-4"><p className="text-xs font-bold uppercase tracking-wide text-white/60">Badge state · {target.badge_status}</p><textarea value={badgeReason} onChange={ev => setBadgeReason(ev.target.value.slice(0, 1000))} rows={2} className="mt-2 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-white" placeholder="Reason for suspension or restoration" /><div className="mt-2 flex gap-2"><AdminButton disabled={busy} onClick={() => void setSuspension(true)}>Suspend badge</AdminButton><AdminButton disabled={busy || target.badge_status !== "suspended"} onClick={() => void setSuspension(false)}>Restore badge</AdminButton></div></div>}

        <details className="mt-5 rounded-xl border border-white/10 p-4 text-xs text-white/70"><summary className="cursor-pointer font-semibold">Record a violation or note</summary><div className="mt-3 grid gap-2"><select value={violation.category} onChange={ev => setViolation(v => ({ ...v, category: ev.target.value }))} className="rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-white"><option value="community">Community guidelines</option><option value="hate_speech">Hate speech</option><option value="integrity">Account integrity</option><option value="other">Other</option></select><textarea value={violation.reason} onChange={ev => setViolation(v => ({ ...v, reason: ev.target.value.slice(0, 1000) }))} rows={2} className="rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-white" placeholder="Moderator reason" /><label className="flex items-center gap-2"><input type="checkbox" checked={violation.confirmed} onChange={ev => setViolation(v => ({ ...v, confirmed: ev.target.checked }))} />Confirmed violation (unconfirmed notes do not disqualify)</label><AdminButton disabled={busy} onClick={() => void recordViolation()}>Record</AdminButton></div></details>
        <div className="mt-5 flex justify-end"><AdminButton onClick={close}>Close</AdminButton></div>
      </div>
    </div>}
  </>;
}
