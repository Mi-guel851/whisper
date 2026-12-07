"use client";

import { useCallback, useState } from "react";
import { Loader2, Plus, ShieldOff, Unlock, UserCheck, UserX } from "lucide-react";

import { consoleFetch, useConsoleData } from "@/lib/admin/consoleClient";
import { runAdminAction } from "@/lib/admin/useAdminData";
import { useAdmin } from "@/components/admin/AdminShell";
import { useToast } from "@/components/ToastProvider";
import { ALL_ROLES, ROLE_LABELS, ROLE_SUMMARIES, type AdminRole } from "@/lib/admin/roles";
import {
  AdminBadge,
  AdminButton,
  AdminEmptyState,
  AdminErrorState,
  AdminField,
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
 * The admin team.
 *
 * Superadmin only. Adding an admin binds an existing Whisper account to a role;
 * no email is sent and no account is created. The person signs in at
 * /a-d-m-i-n/login with their own password and enrols an authenticator on their
 * first visit, which is why a new admin shows "No authenticator" until they do.
 *
 * WHAT THE GUARD RAILS ARE, AND WHY THEY ARE HERE RATHER THAN ONLY ON THE SERVER
 *
 * The server refuses to demote, deactivate or reset the last active superadmin,
 * and refuses any change to your own row. The buttons are disabled for the same
 * reasons, so the screen does not offer something that is guaranteed to fail —
 * but the server is what makes it true.
 */

type TeamMember = {
  id: string;
  user_id: string;
  email: string | null;
  role: AdminRole;
  is_active: boolean;
  totp_enabled: boolean;
  locked: boolean;
  last_login_at: string | null;
  last_login_ip: string | null;
  last_login_country: string | null;
  notes: string | null;
  created_at: string;
};

type TeamResponse = { admins: TeamMember[] };

export default function AdminTeamPage() {
  const { showToast } = useToast();
  const { admin: me } = useAdmin();
  const { data, loading, error, reload } = useConsoleData<TeamResponse>("admin-manage-admins");

  const [email, setEmail] = useState("");
  const [role, setRole] = useState<AdminRole>("moderator");
  const [notes, setNotes] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const create = useCallback(async () => {
    setCreating(true);
    setFormError(null);
    const result = await runAdminAction(() =>
      consoleFetch<{ admin: TeamMember }>("admin-manage-admins", {
        method: "POST",
        body: { email: email.trim(), role, notes: notes.trim() || null },
      })
    );
    setCreating(false);

    if (!result.ok) {
      setFormError(result.error);
      return;
    }
    setEmail("");
    setNotes("");
    showToast(`${ROLE_LABELS[role]} added. They can sign in and set up an authenticator.`, {
      variant: "success",
    });
    reload();
  }, [email, notes, reload, role, showToast]);

  const update = useCallback(
    async (id: string, patch: Record<string, unknown>, message: string) => {
      setBusyId(id);
      const result = await runAdminAction(() =>
        consoleFetch("admin-manage-admins", { method: "PATCH", body: { id, ...patch } })
      );
      setBusyId(null);
      if (!result.ok) {
        showToast(result.error, { variant: "error" });
        return;
      }
      showToast(message, { variant: "success" });
      reload();
    },
    [reload, showToast]
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-black text-[var(--admin-text)] sm:text-2xl">Team</h1>
        <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-[var(--admin-muted)]">
          Who may open the admin console, and in which role. Every change here is audited and revokes
          the affected admin&apos;s sessions.
        </p>
      </div>

      <AdminPanel title="Add an admin" subtitle="They need a Whisper account with this email address.">
        <div className="grid gap-3 p-4 sm:grid-cols-3 sm:p-5">
          <AdminField label="Email">
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="person@example.com"
              className={adminInputClass}
            />
          </AdminField>

          <AdminField label="Role" hint={ROLE_SUMMARIES[role]}>
            <select
              value={role}
              onChange={(event) => setRole(event.target.value as AdminRole)}
              className={adminInputClass}
            >
              {ALL_ROLES.map((option) => (
                <option key={option} value={option} className="bg-[#100b1e]">
                  {ROLE_LABELS[option]}
                </option>
              ))}
            </select>
          </AdminField>

          <AdminField label="Notes" hint="Optional. Visible to superadmins only.">
            <input
              type="text"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Contractor, ends March"
              maxLength={500}
              className={adminInputClass}
            />
          </AdminField>

          <div className="sm:col-span-3">
            {formError && (
              <p role="alert" className="mb-2 text-[12.5px] font-semibold text-red-300">
                {formError}
              </p>
            )}
            <AdminButton variant="primary" onClick={create} disabled={creating || !email.trim()}>
              {creating ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
              {creating ? "Adding…" : "Add admin"}
            </AdminButton>
          </div>
        </div>
      </AdminPanel>

      <AdminPanel title="Admins">
        {error ? (
          <AdminErrorState message={error.message} onRetry={reload} misconfigured={error.misconfigured} />
        ) : loading && !data ? (
          <AdminSkeletonRows rows={4} columns={6} />
        ) : !data || data.admins.length === 0 ? (
          <AdminEmptyState title="No admins" body="The first superadmin is inserted in the SQL editor." />
        ) : (
          <AdminTableScroll>
            <AdminTable
              head={
                <>
                  <AdminTh>Admin</AdminTh>
                  <AdminTh>Role</AdminTh>
                  <AdminTh>Security</AdminTh>
                  <AdminTh>Last sign-in</AdminTh>
                  <AdminTh className="text-right">Actions</AdminTh>
                </>
              }
            >
              {data.admins.map((member, index) => {
                const isSelf = member.id === me.id;
                const busy = busyId === member.id;
                return (
                  <AdminRow key={member.id} index={index}>
                    <AdminTd>
                      <p className="font-semibold">{member.email ?? "—"}</p>
                      {member.notes && (
                        <p className="mt-0.5 max-w-[16rem] truncate text-[11.5px] text-[var(--admin-muted)]">
                          {member.notes}
                        </p>
                      )}
                      {isSelf && <p className="mt-0.5 text-[11px] text-purple-300">you</p>}
                    </AdminTd>

                    <AdminTd>
                      <select
                        value={member.role}
                        disabled={isSelf || busy}
                        aria-label={`Role for ${member.email ?? "admin"}`}
                        onChange={(event) =>
                          update(member.id, { role: event.target.value }, "Role changed. Their sessions were revoked.")
                        }
                        className={`${adminInputClass} max-w-[10rem] py-1.5`}
                      >
                        {ALL_ROLES.map((option) => (
                          <option key={option} value={option} className="bg-[#100b1e]">
                            {ROLE_LABELS[option]}
                          </option>
                        ))}
                      </select>
                    </AdminTd>

                    <AdminTd>
                      <div className="flex flex-wrap gap-1.5">
                        {!member.is_active && <AdminBadge tone="danger">deactivated</AdminBadge>}
                        {member.totp_enabled ? (
                          <AdminBadge tone="success">authenticator</AdminBadge>
                        ) : (
                          <AdminBadge tone="warning" title="They cannot use the console until they enrol.">
                            no authenticator
                          </AdminBadge>
                        )}
                        {member.locked && <AdminBadge tone="danger">locked</AdminBadge>}
                      </div>
                    </AdminTd>

                    <AdminTd className="whitespace-nowrap text-[12px] text-[var(--admin-muted)]">
                      {member.last_login_at ? (
                        <>
                          <p>{new Date(member.last_login_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</p>
                          <p className="font-mono text-[11px]">
                            {member.last_login_ip ?? "—"}
                            {member.last_login_country ? ` · ${member.last_login_country}` : ""}
                          </p>
                        </>
                      ) : (
                        "never"
                      )}
                    </AdminTd>

                    <AdminTd className="text-right">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {member.locked && (
                          <AdminButton variant="ghost" disabled={busy} onClick={() => update(member.id, { unlock: true }, "Account unlocked.")}>
                            <Unlock size={13} />
                            Unlock
                          </AdminButton>
                        )}
                        {member.totp_enabled && !isSelf && (
                          <AdminButton
                            variant="ghost"
                            disabled={busy}
                            onClick={() =>
                              update(
                                member.id,
                                { reset_totp: true },
                                "Authenticator reset. They will enrol a new one at their next sign-in."
                              )
                            }
                            title="Clears the authenticator and revokes every session"
                          >
                            <ShieldOff size={13} />
                            Reset 2FA
                          </AdminButton>
                        )}
                        {!isSelf && (
                          <AdminButton
                            variant={member.is_active ? "danger" : "ghost"}
                            disabled={busy}
                            onClick={() =>
                              update(
                                member.id,
                                { is_active: !member.is_active },
                                member.is_active ? "Admin deactivated." : "Admin reactivated."
                              )
                            }
                          >
                            {member.is_active ? <UserX size={13} /> : <UserCheck size={13} />}
                            {member.is_active ? "Deactivate" : "Reactivate"}
                          </AdminButton>
                        )}
                      </div>
                    </AdminTd>
                  </AdminRow>
                );
              })}
            </AdminTable>
          </AdminTableScroll>
        )}
      </AdminPanel>

      <AdminPanel title="What each role can do">
        <dl className="divide-y divide-white/5">
          {ALL_ROLES.map((option) => (
            <div key={option} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 sm:px-5">
              <dt className="w-28 flex-none text-[13px] font-bold">{ROLE_LABELS[option]}</dt>
              <dd className="text-[12.5px] text-[var(--admin-muted)]">{ROLE_SUMMARIES[option]}</dd>
            </div>
          ))}
        </dl>
      </AdminPanel>
    </div>
  );
}
