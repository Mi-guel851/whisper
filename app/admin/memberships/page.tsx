"use client";

import { useMemo, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { adminFetch, withQuery } from "@/lib/admin/client";
import { runAdminAction, useAdminData } from "@/lib/admin/useAdminData";
import { useToast } from "@/components/ToastProvider";
import { AdminBadge, AdminButton, AdminEmptyState, AdminErrorState, AdminPanel, AdminSkeletonRows, AdminTable, AdminTableScroll, AdminTd, AdminTh, adminInputClass } from "@/components/admin/primitives";

type Row = Record<string, unknown>;
const VIEWS = [{ key: "members", label: "Members" }, { key: "history", label: "Subscription history" }, { key: "transactions", label: "Membership transactions" }, { key: "activity", label: "Activity days" }, { key: "audit", label: "Audit" }, { key: "suspicious", label: "Abuse signals" }] as const;
type ViewKey = (typeof VIEWS)[number]["key"];
const fmt = (v: unknown) => typeof v === "string" && Number.isFinite(new Date(v).getTime()) ? new Date(v).toLocaleString() : "—";
const str = (v: unknown) => v === null || v === undefined ? "—" : String(v);
const num = (v: unknown) => typeof v === "number" ? v : Number(v ?? 0);

export default function AdminMembershipsPage() {
  const { showToast } = useToast();
  const [view, setView] = useState<ViewKey>("members");
  const [userQuery, setUserQuery] = useState("");
  const [user, setUser] = useState<string | null>(null);
  const { data, loading, error, reload } = useAdminData<{ view: ViewKey; data: unknown }>(withQuery("/api/admin/memberships", { view, limit: 100, ...(user ? { user } : {}) }));
  const rows = useMemo(() => Array.isArray(data?.data) ? data!.data as Row[] : [], [data]);
  const suspicious = !Array.isArray(data?.data) && data?.data ? data.data as Record<string, Row[]> : null;
  const [activityTarget, setActivityTarget] = useState<Row | null>(null);
  const [activityReason, setActivityReason] = useState("");
  const [busy, setBusy] = useState(false);

  const reviewActivity = async (qualified: boolean) => {
    if (!activityTarget || activityReason.trim().length < 3) { showToast("Add a review reason of at least 3 characters.", { variant: "error" }); return; }
    setBusy(true);
    const result = await runAdminAction(() => adminFetch<{ success: boolean }>("/api/admin/memberships/activity", { method: "POST", body: { user_id: activityTarget.user_id, day: activityTarget.activity_day, qualified, reason: activityReason.trim() } }));
    setBusy(false);
    if (!result.ok) { showToast(result.error, { variant: "error" }); return; }
    showToast("Activity day reviewed.", { variant: "success" }); setActivityTarget(null); setActivityReason(""); reload();
  };

  return <AdminPanel title="Memberships" subtitle="Server-authoritative tiers, manual renewals, usage, permanent unlocks, activity and audited admin actions." actions={<AdminButton onClick={reload} disabled={loading}><RefreshCw size={14} className={loading ? "animate-spin" : ""} />Refresh</AdminButton>}>
    <div className="mb-4 flex flex-wrap items-center gap-2 px-3.5">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Membership view">{VIEWS.map(v => <button key={v.key} type="button" role="tab" aria-selected={view === v.key} onClick={() => setView(v.key)} className="admin-chip uppercase tracking-wide">{v.label}</button>)}</div>
      <form className="ml-auto flex items-center gap-2" onSubmit={ev => { ev.preventDefault(); setUser(userQuery.trim() || null); }}><label className="sr-only" htmlFor="membership-user">Filter by user id</label><input id="membership-user" value={userQuery} onChange={ev => setUserQuery(ev.target.value)} placeholder="User UUID (optional)" className={`${adminInputClass} w-64`} /><AdminButton type="submit"><Search size={14} />Filter</AdminButton></form>
    </div>
    {loading ? <AdminSkeletonRows rows={6} columns={6} /> : error ? <AdminErrorState message={error.message} onRetry={reload} /> : view === "suspicious" ? <div className="grid gap-4 lg:grid-cols-3">{(["unbound_photos", "high_rate_windows", "disqualified_activity"] as const).map(key => <section key={key} className="rounded-2xl border border-white/10 bg-white/[0.03] p-4"><h3 className="text-sm font-bold capitalize text-white">{key.replaceAll("_", " ")}</h3><p className="mt-1 text-xs text-white/40">{suspicious?.[key]?.length ?? 0} recent signals</p><div className="mt-3 max-h-80 space-y-2 overflow-y-auto">{(suspicious?.[key] ?? []).map((row, i) => <pre key={i} className="whitespace-pre-wrap break-words rounded-lg border border-[var(--admin-line)] bg-[var(--admin-input)] p-2 text-[10px] text-[var(--admin-text-secondary)]">{JSON.stringify(row, null, 2)}</pre>)}</div></section>)}</div>
      : rows.length === 0 ? <AdminEmptyState title="No records" body="Nothing matches this view yet." /> : <AdminTableScroll><AdminTable head={<>{view === "members" && <><AdminTh>User</AdminTh><AdminTh>Tier</AdminTh><AdminTh>Balance</AdminTh><AdminTh>Current period</AdminTh><AdminTh>Usage</AdminTh><AdminTh>Badge</AdminTh><AdminTh>Activity</AdminTh><AdminTh>Unlocks</AdminTh></>}
          {view === "history" && <><AdminTh>User</AdminTh><AdminTh>Tier</AdminTh><AdminTh>Status</AdminTh><AdminTh>Period</AdminTh><AdminTh>Price</AdminTh><AdminTh>Request</AdminTh></>}
          {view === "transactions" && <><AdminTh>User</AdminTh><AdminTh>Amount</AdminTh><AdminTh>Description</AdminTh><AdminTh>When</AdminTh><AdminTh>Metadata</AdminTh></>}
          {view === "activity" && <><AdminTh>User</AdminTh><AdminTh>UTC day</AdminTh><AdminTh>Source</AdminTh><AdminTh>Qualified</AdminTh><AdminTh>Review</AdminTh><AdminTh /></>}
          {view === "audit" && <><AdminTh>Admin</AdminTh><AdminTh>Action</AdminTh><AdminTh>Target</AdminTh><AdminTh>When</AdminTh><AdminTh>Metadata</AdminTh></>}</>}>{rows.map((row, i) => <tr key={str(row.id ?? row.user_id ?? i)}>
          {view === "members" && <><AdminTd><p className="text-sm font-semibold text-white">{str(row.display_name || row.username)}</p><p className="font-mono text-[10px] text-white/40">{str(row.user_id)}</p></AdminTd><AdminTd><AdminBadge tone={row.tier === "gold" ? "warning" : row.tier === "premium" ? "success" : "neutral"}>{str(row.tier)}</AdminBadge></AdminTd><AdminTd className="whitespace-nowrap">{num(row.balance)} coins</AdminTd><AdminTd><span className="text-xs text-white/60"><span className="block whitespace-nowrap">{fmt(row.starts_at)}</span><span className="block whitespace-nowrap">→ {fmt(row.expires_at)}</span></span></AdminTd><AdminTd><pre className="max-w-56 whitespace-pre-wrap break-words text-[10px] text-white/60">{JSON.stringify(row.usage ?? {})}</pre></AdminTd><AdminTd>{str(row.badge)}</AdminTd><AdminTd className="whitespace-nowrap">{num(row.activity_days)} days</AdminTd><AdminTd>{num(row.permanent_unlocks)}</AdminTd></>}
          {view === "history" && <><AdminTd>{str(row.username)}<p className="font-mono text-[10px] text-white/40">{str(row.user_id)}</p></AdminTd><AdminTd>{str(row.tier)}</AdminTd><AdminTd><AdminBadge tone={row.status === "active" ? "success" : "neutral"}>{str(row.status)}</AdminBadge></AdminTd><AdminTd><span className="text-xs text-white/60"><span className="block whitespace-nowrap">{fmt(row.starts_at)}</span><span className="block whitespace-nowrap">→ {fmt(row.expires_at)}</span></span></AdminTd><AdminTd className="whitespace-nowrap">{num(row.price_coins)} coins</AdminTd><AdminTd><span className="font-mono text-[10px] text-white/40">{str(row.request_key)}</span></AdminTd></>}
          {view === "transactions" && <><AdminTd>{str(row.username)}<p className="font-mono text-[10px] text-white/40">{str(row.user_id)}</p></AdminTd><AdminTd>{num(row.amount)}</AdminTd><AdminTd>{str(row.description)}</AdminTd><AdminTd>{fmt(row.created_at)}</AdminTd><AdminTd><pre className="max-w-xs whitespace-pre-wrap text-[10px] text-white/50">{JSON.stringify(row.metadata ?? {})}</pre></AdminTd></>}
          {view === "activity" && <><AdminTd>{str(row.username)}<p className="font-mono text-[10px] text-white/40">{str(row.user_id)}</p></AdminTd><AdminTd>{str(row.activity_day)}</AdminTd><AdminTd>{str(row.source)}</AdminTd><AdminTd><AdminBadge tone={row.qualified ? "success" : "danger"}>{row.qualified ? "yes" : "no"}</AdminBadge></AdminTd><AdminTd><span className="text-xs text-white/50">{str(row.review_reason)}</span></AdminTd><AdminTd><AdminButton onClick={() => { setActivityTarget(row); setActivityReason(""); }}>Review</AdminButton></AdminTd></>}
          {view === "audit" && <><AdminTd>{str(row.admin_username || row.admin_user_id)}</AdminTd><AdminTd>{str(row.action)}</AdminTd><AdminTd><span className="font-mono text-[10px] text-white/40">{str(row.target_user_id)}</span></AdminTd><AdminTd>{fmt(row.created_at)}</AdminTd><AdminTd><pre className="max-w-xs whitespace-pre-wrap text-[10px] text-white/50">{JSON.stringify(row.metadata ?? {})}</pre></AdminTd></>}
        </tr>)}
      </AdminTable></AdminTableScroll>}
    {activityTarget && <div className="admin-dialog-overlay fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Review activity day"><div className="admin-dialog w-full max-w-md p-6"><h2 className="text-lg font-bold text-white">Review activity day</h2><p className="mt-1 text-xs text-white/50">{str(activityTarget.username)} · {str(activityTarget.activity_day)} · {str(activityTarget.source)}</p><textarea value={activityReason} onChange={ev => setActivityReason(ev.target.value.slice(0, 1000))} rows={3} className={`${adminInputClass} mt-4`} placeholder="Required review reason" /><div className="mt-4 flex flex-wrap gap-2"><AdminButton disabled={busy} onClick={() => setActivityTarget(null)}>Cancel</AdminButton><AdminButton disabled={busy} onClick={() => void reviewActivity(false)}>Mark unqualified</AdminButton><AdminButton disabled={busy} onClick={() => void reviewActivity(true)}>Mark qualified</AdminButton></div></div></div>}
  </AdminPanel>;
}
