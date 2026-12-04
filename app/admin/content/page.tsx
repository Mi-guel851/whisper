"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { ExternalLink, Loader2, RotateCcw, Trash2 } from "lucide-react";

import type { AdminReportsPage } from "@/lib/admin/client";
import { consoleFetch, useConsoleData } from "@/lib/admin/consoleClient";
import { runAdminAction } from "@/lib/admin/useAdminData";
import { useAdmin } from "@/components/admin/AdminShell";
import { useToast } from "@/components/ToastProvider";
import {
  AdminBadge,
  AdminButton,
  AdminEmptyState,
  AdminErrorState,
  AdminPanel,
  AdminRow,
  AdminSkeletonRows,
  AdminTable,
  AdminTableScroll,
  AdminTd,
  AdminTh,
  adminInputClass,
} from "@/components/admin/primitives";

/**
 * Content — removing public posts, reversibly.
 *
 * The queue is the report queue: this is the same `admin_reports_page` read
 * model the Reports page uses, with a different verb on it. Reports say what
 * users objected to; this page is where a moderator removes the post itself.
 *
 * WHAT REMOVING DOES
 *
 * `admin-delete-content` hides the post (`public_feed_posts.hidden`, through
 * the existing `admin_set_post_hidden`) and records when, by whom and why. The
 * row is not deleted: the removal is reversible from here for thirty days,
 * after which `admin_purge_deleted_content` clears it. That grace period is the
 * difference between a moderation decision and a data-loss bug.
 *
 * The reason is required and is shown on the audit trail. A removal nobody can
 * explain is a removal nobody can appeal.
 */

const TABS = [
  { key: "pending", label: "Reported" },
  { key: "reviewing", label: "In review" },
  { key: "resolved", label: "Resolved" },
  { key: "dismissed", label: "Dismissed" },
] as const;

export default function AdminContentPage() {
  const { showToast } = useToast();
  const { can } = useAdmin();
  const [status, setStatus] = useState<string>("pending");
  const [removing, setRemoving] = useState<{ postId: string; author: string } | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data, loading, error: loadError, reload } = useConsoleData<AdminReportsPage>("admin-get-reports", {
    query: { status, limit: 50 },
  });

  const canDelete = can("content.delete");

  const restore = useCallback(
    async (postId: string) => {
      setBusy(true);
      const result = await runAdminAction(() =>
        consoleFetch<{ ok: boolean }>("admin-delete-content", {
          method: "POST",
          body: { post_id: postId, restore: true },
        })
      );
      setBusy(false);
      if (!result.ok) {
        showToast(result.error, { variant: "error" });
        return;
      }
      showToast("Post restored.", { variant: "success" });
      reload();
    },
    [reload, showToast]
  );

  const remove = useCallback(async () => {
    if (!removing) return;
    setBusy(true);
    setError(null);
    const result = await runAdminAction(() =>
      consoleFetch<{ ok: boolean; purge_after?: string }>("admin-delete-content", {
        method: "POST",
        body: { post_id: removing.postId, reason: reason.trim() },
      })
    );
    setBusy(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }
    setRemoving(null);
    setReason("");
    showToast("Post removed. It can be restored for 30 days.", { variant: "success" });
    reload();
  }, [reason, reload, removing, showToast]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-black text-[var(--admin-text)] sm:text-2xl">Content</h1>
        <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-[var(--admin-muted)]">
          Reported public posts. Removing a post hides it from every reader at once and keeps the row,
          so the decision can be reversed for 30 days. Nothing here touches private messages: no role
          can read those, so no role can delete one.
        </p>
      </div>

      {!canDelete && (
        <AdminPanel>
          <AdminEmptyState
            title="Read-only"
            body="Your role can read this queue but cannot remove content."
          />
        </AdminPanel>
      )}

      <AdminPanel
        actions={
          <div className="-mx-1 flex gap-1 overflow-x-auto px-1">
            {TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setStatus(tab.key)}
                aria-pressed={status === tab.key}
                className={`flex-none whitespace-nowrap rounded-lg px-3 py-1.5 text-[12px] font-bold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-400/70 ${
                  status === tab.key
                    ? "bg-purple-500/20 text-purple-200"
                    : "text-[var(--admin-muted)] hover:bg-[var(--admin-hover)] hover:text-[var(--admin-text)]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        }
      >
        {loadError ? (
          <AdminErrorState message={loadError.message} onRetry={reload} misconfigured={loadError.misconfigured} />
        ) : loading && !data ? (
          <AdminSkeletonRows rows={6} columns={4} />
        ) : !data || data.reports.length === 0 ? (
          <AdminEmptyState
            title="Nothing to review"
            body="Posts that users report from the public feed appear here."
          />
        ) : (
          <AdminTableScroll>
            <AdminTable
              head={
                <>
                  <AdminTh>Post</AdminTh>
                  <AdminTh>Reason</AdminTh>
                  <AdminTh>Filed</AdminTh>
                  <AdminTh className="text-right">Actions</AdminTh>
                </>
              }
            >
              {data.reports.map((report, index) => (
                <AdminRow key={report.id} index={index}>
                  <AdminTd>
                    <div className="min-w-0 max-w-md">
                      {report.author_username ? (
                        <Link
                          href={`/admin/users/${report.author_id}`}
                          className="inline-flex items-center gap-1 text-[13px] font-bold text-[var(--admin-text)] hover:text-purple-300"
                        >
                          @{report.author_username}
                          <ExternalLink size={11} />
                        </Link>
                      ) : (
                        <span className="text-[13px] text-[var(--admin-muted)]">deleted account</span>
                      )}
                      <p className="mt-1 whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-[var(--admin-text)]/90">
                        {report.post_excerpt || <span className="text-[var(--admin-muted)]">no text</span>}
                      </p>
                    </div>
                  </AdminTd>

                  <AdminTd>
                    <AdminBadge tone={report.reason === "self_harm" ? "danger" : "warning"}>
                      {report.reason.replace(/_/g, " ")}
                    </AdminBadge>
                    {report.details && (
                      <p className="mt-1.5 max-w-[14rem] text-[11.5px] italic text-[var(--admin-muted)]">
                        “{report.details}”
                      </p>
                    )}
                  </AdminTd>

                  <AdminTd className="whitespace-nowrap text-[12px] text-[var(--admin-muted)]">
                    {new Date(report.created_at).toLocaleString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </AdminTd>

                  <AdminTd className="text-right">
                    {!canDelete || !report.post_id ? (
                      <span className="text-[12px] text-[var(--admin-muted)]">—</span>
                    ) : report.post_deleted_at ? (
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <AdminBadge tone="danger" title={new Date(report.post_deleted_at).toLocaleString()}>
                          removed
                        </AdminBadge>
                        <AdminButton variant="ghost" disabled={busy} onClick={() => restore(report.post_id!)}>
                          <RotateCcw size={13} />
                          Restore
                        </AdminButton>
                      </div>
                    ) : (
                      <AdminButton
                        variant="danger"
                        onClick={() => {
                          setRemoving({ postId: report.post_id!, author: report.author_username ?? "this account" });
                          setReason("");
                          setError(null);
                        }}
                      >
                        <Trash2 size={13} />
                        Remove
                      </AdminButton>
                    )}
                  </AdminTd>
                </AdminRow>
              ))}
            </AdminTable>
          </AdminTableScroll>
        )}
      </AdminPanel>

      {removing && (
        <AdminPanel title="Remove this post?" subtitle={`Posted by @${removing.author}`}>
          <div className="space-y-3 p-4 sm:p-5">
            <p className="text-[12.5px] leading-relaxed text-[var(--admin-muted)]">
              The post disappears from the public feed immediately. The row is kept, with your reason,
              and anyone with content.delete can restore it for 30 days before it is purged.
            </p>

            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={3}
              maxLength={500}
              placeholder="Why this post is being removed (at least 10 characters)"
              className={`${adminInputClass} resize-none`}
            />

            {error && (
              <p role="alert" className="text-[12.5px] font-semibold text-red-300">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2">
              <AdminButton variant="ghost" onClick={() => setRemoving(null)} disabled={busy}>
                Cancel
              </AdminButton>
              <AdminButton variant="danger" onClick={remove} disabled={busy || reason.trim().length < 10}>
                {busy ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                {busy ? "Removing…" : "Remove post"}
              </AdminButton>
            </div>
          </div>
        </AdminPanel>
      )}
    </div>
  );
}
