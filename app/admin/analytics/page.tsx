"use client";

import { useState } from "react";

import type { AdminStats } from "@/lib/admin/client";
import { useConsoleData } from "@/lib/admin/consoleClient";
import { useAdmin } from "@/components/admin/AdminShell";
import {
  AdminBadge,
  AdminEmptyState,
  AdminErrorState,
  AdminPanel,
  AdminRow,
  AdminSkeletonCards,
  AdminStatCard,
  AdminTable,
  AdminTableScroll,
  AdminTd,
  AdminTh,
} from "@/components/admin/primitives";

/**
 * Analytics — the platform's numbers.
 *
 * `admin-get-analytics` returns two things and the difference between them is
 * the whole design: platform aggregates, which every role with
 * `analytics.view` sees, and revenue, which only `revenue.view` (superadmin
 * and finance) sees. An analyst can tell you how many users there are. They
 * cannot tell you what the business earned, and this page does not pretend
 * otherwise — the revenue panel is simply absent, not blurred.
 *
 * Amounts are minor units because that is what the payment provider settles
 * in. Dividing by 100 for display is this page's only arithmetic.
 */

type Revenue = {
  available: boolean;
  currencies?: Array<{ currency: string; purchases: number; gross_minor_units: number }>;
  credited_purchases?: number;
  truncated?: boolean;
};

type AnalyticsResponse = {
  range: string;
  since: string;
  platform: AdminStats;
  revenue: Revenue | null;
};

const RANGES = [
  { key: "7d", label: "7 days" },
  { key: "30d", label: "30 days" },
  { key: "90d", label: "90 days" },
] as const;

const number = (value: number | undefined) => (value === undefined ? "—" : value.toLocaleString("en-US"));

function majorUnits(minor: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(minor / 100);
  } catch {
    /* A currency code the runtime does not know. Show the number, not an error. */
    return `${(minor / 100).toLocaleString("en-US")} ${currency}`;
  }
}

export default function AdminAnalyticsPage() {
  const { can } = useAdmin();
  const [range, setRange] = useState<string>("30d");
  const { data, loading, error, reload } = useConsoleData<AnalyticsResponse>("admin-get-analytics", {
    query: { range },
  });

  const totals = data?.platform?.totals;
  const today = data?.platform?.today;
  const canSeeRevenue = can("revenue.view");

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-black text-[var(--admin-text)] sm:text-2xl">Analytics</h1>
        <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-[var(--admin-muted)]">
          Platform totals are cached for five minutes. Revenue is limited to superadmin and finance.
        </p>
      </div>

      {error ? (
        <AdminPanel>
          <AdminErrorState message={error.message} onRetry={reload} misconfigured={error.misconfigured} />
        </AdminPanel>
      ) : loading && !data ? (
        <AdminSkeletonCards count={8} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <AdminStatCard label="Users" value={number(totals?.total_users)} hint={`${number(today?.users_today)} today`} tone="accent" />
            <AdminStatCard label="Whispers" value={number(totals?.total_whispers)} hint={`${number(today?.whispers_today)} today`} />
            <AdminStatCard label="Direct messages" value={number(totals?.total_direct_messages)} hint={`${number(today?.direct_messages_today)} today`} />
            <AdminStatCard label="Feed posts" value={number(totals?.total_feed_posts)} hint={`${number(today?.feed_posts_today)} today`} />
            <AdminStatCard label="Coins held" value={number(totals?.coins_held)} />
            <AdminStatCard label="Coins spent" value={number(totals?.coins_spent)} />
            <AdminStatCard label="Banned users" value={number(totals?.banned_users)} tone={(totals?.banned_users ?? 0) > 0 ? "warning" : "default"} />
            <AdminStatCard
              label="Open reports"
              value={number((totals?.pending_reports ?? 0) + (totals?.reviewing_reports ?? 0))}
              hint={`${number(totals?.pending_reports)} pending`}
              tone={(totals?.pending_reports ?? 0) > 0 ? "danger" : "success"}
            />
          </div>

          <AdminPanel
            title="New accounts"
            subtitle="Daily sign-ups over the last 30 days"
          >
            {!data?.platform?.registrations?.length ? (
              <AdminEmptyState title="No registration history" />
            ) : (
              <div className="flex h-32 items-end gap-1 px-4 py-4 sm:px-5" role="img" aria-label="Daily new accounts, last 30 days">
                {data.platform.registrations.map((day) => {
                  const peak = Math.max(1, ...data.platform.registrations.map((d) => d.count));
                  return (
                    <div
                      key={day.date}
                      title={`${day.date}: ${day.count}`}
                      className="flex-1 rounded-t bg-purple-500/40"
                      style={{ height: `${Math.max(4, Math.round((day.count / peak) * 100))}%` }}
                    />
                  );
                })}
              </div>
            )}
          </AdminPanel>

          {canSeeRevenue && (
            <AdminPanel
              title="Revenue"
              subtitle={`Coin purchases since ${data?.since ? new Date(data.since).toLocaleDateString() : "—"}`}
              actions={
                <div className="-mx-1 flex gap-1 overflow-x-auto px-1">
                  {RANGES.map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      onClick={() => setRange(option.key)}
                      aria-pressed={range === option.key}
                      className={`flex-none whitespace-nowrap rounded-lg px-3 py-1.5 text-[12px] font-bold transition ${
                        range === option.key
                          ? "bg-purple-500/20 text-purple-200"
                          : "text-[var(--admin-muted)] hover:bg-[var(--admin-hover)] hover:text-[var(--admin-text)]"
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              }
            >
              {!data?.revenue?.available ? (
                <AdminEmptyState
                  title="Revenue is not available"
                  body="The purchase ledger could not be read. Everything else on this page is unaffected."
                />
              ) : !data.revenue.currencies?.length ? (
                <AdminEmptyState title="No purchases in this range" />
              ) : (
                <AdminTableScroll>
                  <AdminTable
                    head={
                      <>
                        <AdminTh>Currency</AdminTh>
                        <AdminTh>Purchases</AdminTh>
                        <AdminTh>Gross</AdminTh>
                      </>
                    }
                  >
                    {data.revenue.currencies.map((row, index) => (
                      <AdminRow key={row.currency} index={index}>
                        <AdminTd className="font-bold">{row.currency}</AdminTd>
                        <AdminTd className="tabular-nums">{number(row.purchases)}</AdminTd>
                        <AdminTd className="tabular-nums">{majorUnits(row.gross_minor_units, row.currency)}</AdminTd>
                      </AdminRow>
                    ))}
                  </AdminTable>
                  {data.revenue.truncated && (
                    <p className="px-4 py-3 text-[12px] text-amber-200/80">
                      This range holds more purchases than one page can show. Narrow it for an exact total.
                    </p>
                  )}
                </AdminTableScroll>
              )}
            </AdminPanel>
          )}

          {!canSeeRevenue && (
            <AdminPanel>
              <AdminEmptyState
                title="Revenue is not part of your role"
                body="Platform figures are available to every analyst. Revenue is limited to superadmin and finance."
                action={<AdminBadge tone="neutral">revenue.view</AdminBadge>}
              />
            </AdminPanel>
          )}
        </>
      )}
    </div>
  );
}
