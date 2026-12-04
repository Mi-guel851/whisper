"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";

import { useConsoleData } from "@/lib/admin/consoleClient";
import { useDebounced } from "@/lib/admin/useAdminData";
import {
  AdminBadge,
  AdminButton,
  AdminEmptyState,
  AdminErrorState,
  AdminPanel,
  AdminRow,
  AdminSearchInput,
  AdminSkeletonRows,
  AdminTable,
  AdminTableScroll,
  AdminTd,
  AdminTh,
} from "@/components/admin/primitives";

/**
 * The console's audit trail.
 *
 * `admin_actions`, read by `admin-get-audit-log` under `audit.view`, which
 * only superadmin holds. Every console action is here: what was done, by which
 * admin and in which role, from which address, against which record, with the
 * state before and after. Denied attempts are here too — "who tried to do what
 * they were not allowed to" is the question the trail exists to answer.
 *
 * The table has no client-readable policy (202612030003), so this page is the
 * only way to see it, and every read is itself a request a superadmin made.
 *
 * Filters: an action prefix (`user.`, `auth.`, `content.`), a status, and the
 * keyset cursor. There is no delete, and no export: an audit log an admin can
 * edit is not an audit log.
 */

type AuditEntry = {
  id: string;
  action_type: string;
  status: "success" | "failed" | "blocked";
  created_at: string;
  admin_email: string | null;
  role: string | null;
  ip_address: string | null;
  user_agent: string | null;
  target_table: string | null;
  target_id: string | null;
  target_user_id: string | null;
  old_value: unknown;
  new_value: unknown;
  metadata: Record<string, unknown> | null;
};

type AuditResponse = { entries: AuditEntry[]; nextCursor: { before: string; beforeId: string } | null };

const STATUSES = ["all", "success", "failed", "blocked"] as const;

function shortJson(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = JSON.stringify(value);
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
}

export default function AdminAuditPage() {
  const [action, setAction] = useState("");
  const [status, setStatus] = useState<string>("all");
  const [cursor, setCursor] = useState<{ before: string; beforeId: string } | null>(null);
  const debouncedAction = useDebounced(action.trim(), 350);

  const { data, loading, error, reload } = useConsoleData<AuditResponse>("admin-get-audit-log", {
    query: {
      limit: 50,
      action: debouncedAction || undefined,
      status,
      before: cursor?.before,
      beforeId: cursor?.beforeId,
    },
  });

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-black text-[var(--admin-text)] sm:text-2xl">Audit log</h1>
        <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-[var(--admin-muted)]">
          Every console action, every denied attempt and every sign-in, with the role, the address and
          the record it touched. Append-only: nothing here can be edited or removed.
        </p>
      </div>

      <AdminPanel
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-48">
              <AdminSearchInput
                value={action}
                onChange={(value) => {
                  setAction(value);
                  setCursor(null);
                }}
                placeholder="user. auth. content."
                label="Filter by action prefix"
              />
            </div>
            <div className="-mx-1 flex gap-1 overflow-x-auto px-1">
              {STATUSES.map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => {
                    setStatus(option);
                    setCursor(null);
                  }}
                  aria-pressed={status === option}
                  className={`flex-none whitespace-nowrap rounded-lg px-3 py-1.5 text-[12px] font-bold transition ${
                    status === option
                      ? "bg-purple-500/20 text-purple-200"
                      : "text-[var(--admin-muted)] hover:bg-[var(--admin-hover)] hover:text-[var(--admin-text)]"
                  }`}
                >
                  {option}
                </button>
              ))}
            </div>
            <AdminButton
              variant="ghost"
              onClick={() => {
                setCursor(null);
                reload();
              }}
            >
              <RefreshCw size={13} />
              Refresh
            </AdminButton>
          </div>
        }
      >
        {error ? (
          <AdminErrorState message={error.message} onRetry={reload} misconfigured={error.misconfigured} />
        ) : loading && !data ? (
          <AdminSkeletonRows rows={8} columns={6} />
        ) : !data || data.entries.length === 0 ? (
          <AdminEmptyState
            title="Nothing matches"
            body="Try a different action prefix or status."
          />
        ) : (
          <>
            <AdminTableScroll>
              <AdminTable
                head={
                  <>
                    <AdminTh>When</AdminTh>
                    <AdminTh>Action</AdminTh>
                    <AdminTh>Admin</AdminTh>
                    <AdminTh>Record</AdminTh>
                    <AdminTh>From</AdminTh>
                    <AdminTh>Detail</AdminTh>
                  </>
                }
              >
                {data.entries.map((entry, index) => (
                  <AdminRow key={entry.id} index={index}>
                    <AdminTd className="whitespace-nowrap text-[12px] text-[var(--admin-muted)]">
                      {new Date(entry.created_at).toLocaleString(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                        second: "2-digit",
                      })}
                    </AdminTd>

                    <AdminTd>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[12.5px] font-bold">{entry.action_type}</span>
                        {entry.status !== "success" && (
                          <AdminBadge tone={entry.status === "blocked" ? "danger" : "warning"}>
                            {entry.status}
                          </AdminBadge>
                        )}
                      </div>
                    </AdminTd>

                    <AdminTd className="text-[12.5px]">
                      <p className="font-semibold">{entry.admin_email ?? "—"}</p>
                      {entry.role && <p className="text-[11px] text-[var(--admin-muted)]">{entry.role}</p>}
                    </AdminTd>

                    <AdminTd className="text-[12px] text-[var(--admin-muted)]">
                      {entry.target_table ? (
                        <>
                          <p className="font-semibold text-[var(--admin-text)]/80">{entry.target_table}</p>
                          <p className="max-w-[12rem] truncate font-mono text-[11px]" title={entry.target_id ?? ""}>
                            {entry.target_id}
                          </p>
                        </>
                      ) : (
                        "—"
                      )}
                    </AdminTd>

                    <AdminTd className="whitespace-nowrap font-mono text-[11.5px] text-[var(--admin-muted)]">
                      {entry.ip_address ?? "—"}
                    </AdminTd>

                    <AdminTd>
                      <div className="max-w-[22rem] space-y-1 text-[11.5px] text-[var(--admin-muted)]">
                        {entry.old_value !== null && entry.old_value !== undefined && (
                          <p className="break-all">
                            <span className="font-semibold text-[var(--admin-text)]/70">before </span>
                            {shortJson(entry.old_value)}
                          </p>
                        )}
                        {entry.new_value !== null && entry.new_value !== undefined && (
                          <p className="break-all">
                            <span className="font-semibold text-[var(--admin-text)]/70">after </span>
                            {shortJson(entry.new_value)}
                          </p>
                        )}
                        {entry.metadata && Object.keys(entry.metadata).length > 0 && (
                          <p className="break-all">{shortJson(entry.metadata)}</p>
                        )}
                      </div>
                    </AdminTd>
                  </AdminRow>
                ))}
              </AdminTable>
            </AdminTableScroll>

            <div className="flex items-center justify-between gap-3 border-t border-[var(--admin-line)] px-4 py-3 sm:px-5">
              <p className="text-[12px] text-[var(--admin-muted)]">
                {cursor ? "Older entries" : "Newest entries"}
              </p>
              <div className="flex gap-2">
                {cursor && (
                  <AdminButton variant="ghost" onClick={() => setCursor(null)}>
                    Newest
                  </AdminButton>
                )}
                <AdminButton
                  variant="ghost"
                  disabled={!data.nextCursor}
                  onClick={() => data.nextCursor && setCursor(data.nextCursor)}
                >
                  Older
                </AdminButton>
              </div>
            </div>
          </>
        )}
      </AdminPanel>
    </div>
  );
}
