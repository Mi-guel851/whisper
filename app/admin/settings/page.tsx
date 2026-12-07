"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { Laptop, Loader2, LogOut, ShieldCheck, Smartphone, X } from "lucide-react";

import { consoleFetch, useConsoleData } from "@/lib/admin/consoleClient";
import { runAdminAction } from "@/lib/admin/useAdminData";
import { ADMIN_LOGIN_PATH } from "@/lib/admin/routes";
import { ROLE_LABELS, ROLE_SUMMARIES } from "@/lib/admin/roles";
import { useAdmin } from "@/components/admin/AdminShell";
import { useToast } from "@/components/ToastProvider";
import {
  AdminBadge,
  AdminButton,
  AdminEmptyState,
  AdminErrorState,
  AdminPanel,
  AdminSkeletonRows,
} from "@/components/admin/primitives";

/**
 * Settings — your own account, and the sessions attached to it.
 *
 * The only page in the console that every role can open, and it has no
 * privileged data on it: who you are, what your role lets you do, and where
 * you are signed in. A session list is the one place an admin can notice that
 * they are signed in on a machine they forgot about.
 *
 * Revoking a session kills the row, not just the cookie. The other device is
 * signed out on its next request, wherever it is.
 */

type SessionRow = {
  id: string;
  current: boolean;
  device: string;
  ip_address: string | null;
  country: string | null;
  created_at: string;
  last_active_at: string;
  expires_at: string;
  revoked: boolean;
};

export default function AdminSettingsPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const { admin, permissions } = useAdmin();
  const { data, loading, error, reload } = useConsoleData<{ sessions: SessionRow[] }>("admin-logout");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const revoke = useCallback(
    async (session: SessionRow) => {
      setBusyId(session.id);
      const result = await runAdminAction(() =>
        consoleFetch<{ ok: boolean; signed_out?: boolean }>("admin-logout", {
          method: "POST",
          body: { session_id: session.id },
        })
      );
      setBusyId(null);

      if (!result.ok) {
        showToast(result.error, { variant: "error" });
        return;
      }
      if (session.current) {
        /* Revoking your own session is signing out. The proxy clears the cookie
           when the function says so; this sends the browser to the login page. */
        router.replace(ADMIN_LOGIN_PATH);
        router.refresh();
        return;
      }
      showToast("Session revoked.", { variant: "success" });
      reload();
    },
    [reload, router, showToast]
  );

  const signOutEverywhereElse = useCallback(async () => {
    setSigningOut(true);
    const result = await runAdminAction(() =>
      consoleFetch<{ ok: boolean; revoked: number }>("admin-logout", { method: "POST", body: { all: true } })
    );
    setSigningOut(false);
    if (!result.ok) {
      showToast(result.error, { variant: "error" });
      return;
    }
    showToast(
      result.value.revoked === 1 ? "1 other session revoked." : `${result.value.revoked} other sessions revoked.`,
      { variant: "success" }
    );
    reload();
  }, [reload, showToast]);

  const live = (data?.sessions ?? []).filter((session) => !session.revoked);
  const others = live.filter((session) => !session.current);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-black text-[var(--admin-text)] sm:text-2xl">Settings</h1>
        <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-[var(--admin-muted)]">
          Your account, what your role allows, and the devices you are signed in on.
        </p>
      </div>

      <AdminPanel title="Account">
        <dl className="grid gap-x-6 gap-y-4 p-4 sm:grid-cols-2 lg:grid-cols-3 sm:p-5">
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-[var(--admin-muted)]">Email</dt>
            <dd className="mt-1 text-[13px] font-semibold">{admin.email ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-[var(--admin-muted)]">Role</dt>
            <dd className="mt-1">
              <AdminBadge tone="accent">{ROLE_LABELS[admin.role] ?? admin.role}</AdminBadge>
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-[var(--admin-muted)]">
              Two-factor
            </dt>
            <dd className="mt-1">
              {admin.totp_enabled ? (
                <AdminBadge tone="success">authenticator enrolled</AdminBadge>
              ) : (
                <AdminBadge tone="warning">not enrolled</AdminBadge>
              )}
            </dd>
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-[var(--admin-muted)]">
              What this role can do
            </dt>
            <dd className="mt-1 text-[12.5px] leading-relaxed text-[var(--admin-muted)]">
              {ROLE_SUMMARIES[admin.role]}
            </dd>
            <dd className="mt-2 flex flex-wrap gap-1.5">
              {permissions.map((permission) => (
                <span
                  key={permission}
                  className="rounded-md bg-[var(--admin-hover)] px-2 py-1 font-mono text-[11px] text-[var(--admin-muted)]"
                >
                  {permission}
                </span>
              ))}
            </dd>
          </div>
        </dl>
      </AdminPanel>

      <AdminPanel
        title="Sessions"
        subtitle="A session ends eight hours after the last request, and twenty-four hours after it was created."
        actions={
          others.length > 0 ? (
            <AdminButton variant="ghost" onClick={signOutEverywhereElse} disabled={signingOut}>
              {signingOut ? <Loader2 size={14} className="animate-spin" /> : <LogOut size={14} />}
              Sign out everywhere else
            </AdminButton>
          ) : undefined
        }
      >
        {error ? (
          <AdminErrorState message={error.message} onRetry={reload} misconfigured={error.misconfigured} />
        ) : loading && !data ? (
          <AdminSkeletonRows rows={3} columns={3} />
        ) : live.length === 0 ? (
          <AdminEmptyState title="No active sessions" body="Sign in again to start one." />
        ) : (
          <ul className="divide-y divide-[var(--admin-line)]">
            {live.map((session) => (
              <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="mt-0.5 grid h-9 w-9 flex-none place-items-center rounded-xl bg-[var(--admin-hover)]">
                    {/iphone|android|mobile/i.test(session.device) ? (
                      <Smartphone size={16} className="text-[var(--admin-muted)]" />
                    ) : (
                      <Laptop size={16} className="text-[var(--admin-muted)]" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-semibold">
                      {session.device || "Unknown device"}
                      {session.current && (
                        <span className="ml-2 text-[11px] font-bold uppercase tracking-wide text-[var(--admin-accent)]">
                          this device
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 text-[12px] text-[var(--admin-muted)]">
                      <span className="font-mono">{session.ip_address ?? "—"}</span>
                      {session.country ? ` · ${session.country}` : ""} · last active{" "}
                      {new Date(session.last_active_at).toLocaleString(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </p>
                  </div>
                </div>

                <AdminButton
                  variant={session.current ? "ghost" : "danger"}
                  disabled={busyId === session.id}
                  onClick={() => revoke(session)}
                >
                  {busyId === session.id ? <Loader2 size={14} className="animate-spin" /> : <X size={14} />}
                  {session.current ? "Sign out" : "Revoke"}
                </AdminButton>
              </li>
            ))}
          </ul>
        )}
      </AdminPanel>

      <AdminPanel title="How sign-in works here">
        <ul className="space-y-2.5 p-4 text-[12.5px] leading-relaxed text-[var(--admin-muted)] sm:p-5">
          <li className="flex items-start gap-2.5">
            <ShieldCheck size={14} className="mt-0.5 flex-none" />
            <span>
              Password, then a code from your authenticator. Five wrong codes lock the account for fifteen
              minutes.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <ShieldCheck size={14} className="mt-0.5 flex-none" />
            <span>
              The session token is in an httpOnly cookie: pages cannot read it, and it is never sent anywhere
              but this site.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <ShieldCheck size={14} className="mt-0.5 flex-none" />
            <span>
              Signing in from a new country is allowed and recorded. A changed address or country is noted on
              the session and in the audit log.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <ShieldCheck size={14} className="mt-0.5 flex-none" />
            <span>
              If you lose your authenticator, a superadmin can reset it from Team. That revokes every session
              you hold, so nobody else can use the account in the meantime.
            </span>
          </li>
        </ul>
      </AdminPanel>
    </div>
  );
}
