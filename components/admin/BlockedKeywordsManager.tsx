"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";

import { adminFetch } from "@/lib/admin/client";
import { runAdminAction, useAdminData } from "@/lib/admin/useAdminData";
import { useToast } from "@/components/ToastProvider";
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
 * The feed blocklist.
 *
 * The table behind this (public.blocked_keywords) is unreadable by ordinary
 * users — RLS on, zero policies — so this panel, which sits behind the admin
 * gate, is the only surface where these terms are ever listed. The moderation
 * engine reads the same table server-side with the service key and caches it
 * for 60 seconds; every mutation here invalidates that cache on the server.
 */

type KeywordRow = {
  id: string;
  keyword: string;
  category: string;
  severity: "block" | "review";
  active: boolean;
  created_at: string;
};

const CATEGORIES = ["abuse", "harassment", "threat", "slur", "sexual", "spam", "evasion"] as const;

export default function BlockedKeywordsManager() {
  const { showToast } = useToast();
  const { data, loading, error, reload } = useAdminData<{ keywords: KeywordRow[] }>(
    "/api/admin/blocked-keywords"
  );

  const [newKeyword, setNewKeyword] = useState("");
  const [newCategory, setNewCategory] = useState<string>("abuse");
  const [newSeverity, setNewSeverity] = useState<"block" | "review">("block");
  const [adding, setAdding] = useState(false);

  async function addKeyword() {
    const keyword = newKeyword.trim();
    if (!keyword || adding) return;
    setAdding(true);

    const result = await runAdminAction(() =>
      adminFetch<{ success: boolean }>("/api/admin/blocked-keywords", {
        method: "POST",
        body: { keyword, category: newCategory, severity: newSeverity },
      })
    );

    setAdding(false);
    if (!result.ok) {
      showToast(result.error, { variant: "error" });
      return;
    }
    setNewKeyword("");
    showToast("Keyword added to the blocklist.", { variant: "success" });
    reload();
  }

  async function toggleKeyword(row: KeywordRow) {
    const result = await runAdminAction(() =>
      adminFetch<{ success: boolean }>(`/api/admin/blocked-keywords/${row.id}`, {
        method: "PATCH",
        body: { active: !row.active },
      })
    );
    if (!result.ok) {
      showToast(result.error, { variant: "error" });
      return;
    }
    reload();
  }

  async function removeKeyword(row: KeywordRow) {
    const result = await runAdminAction(() =>
      adminFetch<{ success: boolean }>(`/api/admin/blocked-keywords/${row.id}`, {
        method: "DELETE",
      })
    );
    if (!result.ok) {
      showToast(result.error, { variant: "error" });
      return;
    }
    showToast("Keyword removed.", { variant: "success" });
    reload();
  }

  const keywords = data?.keywords ?? [];

  return (
    <AdminPanel
      title="Blocked keywords"
      subtitle="Server-side feed moderation. Terms never ship to clients; matched posts are refused with one generic sentence."
    >
      <div className="p-4">
        <div className="mb-4 flex flex-col gap-2 sm:flex-row">
          <input
            value={newKeyword}
            onChange={(event) => setNewKeyword(event.target.value.slice(0, 100))}
            placeholder="Add a keyword or phrase…"
            aria-label="New keyword"
            maxLength={100}
            className="flex-1 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-hover)] px-3.5 py-2.5 text-[13px] text-[var(--admin-text)] outline-none placeholder:text-[var(--admin-muted)] focus:border-[var(--admin-accent-strong)]"
          />
          <select
            value={newCategory}
            onChange={(event) => setNewCategory(event.target.value)}
            aria-label="Category"
            className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-hover)] px-3 py-2.5 text-[13px] text-[var(--admin-text)] outline-none"
          >
            {CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
          <select
            value={newSeverity}
            onChange={(event) => setNewSeverity(event.target.value === "review" ? "review" : "block")}
            aria-label="Severity"
            className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-hover)] px-3 py-2.5 text-[13px] text-[var(--admin-text)] outline-none"
          >
            <option value="block">block — refuse the post</option>
            <option value="review">review — publish, flag for eyes</option>
          </select>
          <AdminButton onClick={() => void addKeyword()} disabled={adding || !newKeyword.trim()}>
            <Plus size={14} />
            {adding ? "Adding…" : "Add"}
          </AdminButton>
        </div>

        {error ? (
          <AdminErrorState message={error.message} onRetry={reload} misconfigured={error.misconfigured} />
        ) : loading && keywords.length === 0 ? (
          <AdminSkeletonRows rows={5} columns={4} />
        ) : keywords.length === 0 ? (
          <AdminEmptyState title="No keywords on the list" />
        ) : (
          <AdminTableScroll>
            <AdminTable
              head={
                <>
                  <AdminTh>Keyword</AdminTh>
                  <AdminTh>Category</AdminTh>
                  <AdminTh>Severity</AdminTh>
                  <AdminTh>Status</AdminTh>
                  <AdminTh className="text-right">Actions</AdminTh>
                </>
              }
            >
              {keywords.map((row) => (
                <tr key={row.id} className="border-t border-[var(--admin-line)]">
                  <AdminTd>
                    <span className="text-[13px] font-semibold text-[var(--admin-text)]">
                      {row.keyword}
                    </span>
                  </AdminTd>
                  <AdminTd>
                    <span className="text-[12px] text-[var(--admin-muted)]">{row.category}</span>
                  </AdminTd>
                  <AdminTd>
                    <AdminBadge tone={row.severity === "block" ? "danger" : "warning"}>
                      {row.severity}
                    </AdminBadge>
                  </AdminTd>
                  <AdminTd>
                    <AdminBadge tone={row.active ? "success" : "neutral"}>
                      {row.active ? "active" : "disabled"}
                    </AdminBadge>
                  </AdminTd>
                  <AdminTd className="text-right">
                    <div className="flex justify-end gap-1.5">
                      <AdminButton variant="ghost" onClick={() => void toggleKeyword(row)}>
                        {row.active ? "Disable" : "Enable"}
                      </AdminButton>
                      <AdminButton variant="danger" onClick={() => void removeKeyword(row)}>
                        <Trash2 size={13} />
                      </AdminButton>
                    </div>
                  </AdminTd>
                </tr>
              ))}
            </AdminTable>
          </AdminTableScroll>
        )}
      </div>
    </AdminPanel>
  );
}
