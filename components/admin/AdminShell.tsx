"use client";
import { SPRING_VARIANTS } from "@/lib/springs";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  BadgeCheck,
  BarChart3,
  Coins,
  CreditCard,
  FileText,
  Flag,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  LineChart,
  LogOut,
  Megaphone,
  MessageSquare,
  ScrollText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Users,
  X,
} from "lucide-react";

import { ROLE_LABELS, type Permission } from "@/lib/admin/roles";
import { ADMIN_LOGIN_PATH, visibleRoutes, type AdminIcon, type AdminRoute } from "@/lib/admin/routes";
import { SIGNED_OUT_EVENT, consoleFetch } from "@/lib/admin/consoleClient";
import type { AdminIdentity } from "@/lib/admin/session";

/**
 * The shell every admin section renders inside.
 *
 * WHAT IT OWNS
 *
 *   1. THE IDENTITY, handed to it by the server. `app/admin/layout.tsx` reads
 *      the header the middleware set after it verified the session, so the
 *      shell never has to ask "who am I" — and cannot be fooled by an answer
 *      the browser made up, because the header is stripped from every incoming
 *      request before the middleware sets its own.
 *   2. NAVIGATION, filtered by role. A link an admin cannot open is not
 *      rendered; the middleware would redirect them away from it anyway.
 *   3. SIGNING OUT, which revokes the session on the server before the cookie
 *      is dropped.
 *
 * WHAT IT DOES NOT OWN
 *
 * Authorization. Hiding a link is a convenience; the middleware refuses the
 * page and the Edge Function behind every button refuses the action. A role
 * that edits this component's `visibleRoutes` call gains nothing.
 *
 * The sign-in page is not in here. It has its own address outside `/admin`
 * (`ADMIN_LOGIN_PATH`), so it renders in the root layout, with no sidebar and
 * no identity, and the middleware never lets an unauthenticated request
 * reach this component.
 */

const ICONS: Record<AdminIcon, typeof Users> = {
  overview: LayoutDashboard,
  users: Users,
  memberships: ShieldCheck,
  messages: MessageSquare,
  media: ImageIcon,
  moderation: ShieldAlert,
  content: FileText,
  verifications: BadgeCheck,
  coins: Coins,
  payments: CreditCard,
  announcements: Megaphone,
  reports: Flag,
  analytics: LineChart,
  audit: ScrollText,
  team: KeyRound,
  system: Terminal,
  settings: Settings,
};

type AdminContextValue = {
  admin: AdminIdentity;
  permissions: Permission[];
  /** True when the signed-in role holds `permission`. */
  can: (permission: Permission) => boolean;
};

const AdminContext = createContext<AdminContextValue | null>(null);

/**
 * The signed-in admin and what they may do.
 *
 * Throws outside the shell, which is the point: a page that renders admin data
 * has to be inside the shell, and a missing provider is a bug rather than a
 * degraded mode.
 */
export function useAdmin(): AdminContextValue {
  const value = useContext(AdminContext);
  if (!value) throw new Error("useAdmin must be used inside the admin shell.");
  return value;
}

function isActive(pathname: string, route: AdminRoute): boolean {
  if (route.href === "/admin") return pathname === "/admin";
  return pathname === route.href || pathname.startsWith(`${route.href}/`);
}

export default function AdminShell({
  admin,
  children,
}: {
  admin: AdminIdentity | null;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const reducedMotion = useReducedMotion();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  /* Any 401 from a console call means the session is gone. One listener, here,
     rather than a redirect in every page's error branch. */
  useEffect(() => {
    const onSignedOut = () => router.replace(ADMIN_LOGIN_PATH);
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
  }, [router]);

  /* A navigation closes the drawer, wired through the links rather than through
     an effect watching `pathname`: the tap is the event that should close it. */
  const navigate = useCallback((event: React.MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    setDrawerOpen(false);
  }, []);

  const signOut = useCallback(async () => {
    setSigningOut(true);
    try {
      /* Server-side revocation first. A cookie dropped without revoking the row
         leaves a token that works for the rest of its eight hours. */
      await consoleFetch("admin-logout", { method: "POST", body: {} });
    } catch {
      /* Even if the call failed the cookie is cleared by the 401 path or by the
         next login; there is nothing useful to say about it here. */
    }
    router.replace(ADMIN_LOGIN_PATH);
    router.refresh();
  }, [router]);

  const routes = useMemo(() => (admin ? visibleRoutes(admin.permissions) : []), [admin]);
  const groups = useMemo(() => {
    const out: Array<{ group: string; routes: AdminRoute[] }> = [];
    for (const route of routes) {
      const last = out[out.length - 1];
      if (last && last.group === route.group) last.routes.push(route);
      else out.push({ group: route.group, routes: [route] });
    }
    return out;
  }, [routes]);

  const activeLabel = useMemo(
    () => routes.find((route) => isActive(pathname, route))?.label ?? "Admin",
    [routes, pathname]
  );

  /* The middleware redirects an unauthenticated request before it gets here.
     Reaching this branch means the layout was rendered without the middleware
     (a misconfigured matcher, a stale build) — say so instead of rendering an
     empty console that looks like a bug in the data.

     The card offers a reload, not a link to the sign-in page. This is the one
     screen that could ever be shown to someone the gate did not vet, and a
     link here would tell them where the way in is. Reloading puts the request
     back through the middleware, which is the thing that was missing. */
  if (!admin) {
    return (
      <main className="grid min-h-screen place-items-center px-5 theme-bg-gradient text-[var(--admin-text)]">
        <div className="w-full max-w-sm rounded-[1.75rem] border border-[var(--admin-line)] bg-[var(--admin-surface)] p-7 text-center">
          <h1 className="text-xl font-black">Sign in required</h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--admin-muted)]">
            The admin console could not confirm your session.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 inline-block rounded-xl bg-purple-500/20 px-4 py-2.5 text-[13px] font-bold text-[var(--admin-text)]"
          >
            Reload
          </button>
        </div>
      </main>
    );
  }

  const context: AdminContextValue = {
    admin,
    permissions: admin.permissions,
    can: (permission) => admin.permissions.includes(permission),
  };

  return (
    <AdminContext.Provider value={context}>
      <div className="admin-shell min-h-screen theme-bg-gradient text-[var(--admin-text)] lg:flex">
        {/* Mobile header */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-[var(--admin-line)] bg-[var(--admin-chrome)] px-4 py-3 backdrop-blur-xl lg:hidden">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open admin navigation"
            aria-expanded={drawerOpen}
            aria-controls="admin-navigation-drawer"
            className="admin-mobile-control grid h-11 w-11 place-items-center rounded-xl border border-[var(--admin-line)]"
          >
            <BarChart3 size={17} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="truncate text-[13px] font-bold">Whisper Admin</p>
            <p className="truncate text-[11px] text-[var(--admin-muted)]">{activeLabel}</p>
          </div>
          <button
            type="button"
            onClick={signOut}
            disabled={signingOut}
            aria-label="Sign out"
            className="admin-mobile-control grid h-11 w-11 place-items-center rounded-xl border border-[var(--admin-line)]"
          >
            <LogOut size={16} />
          </button>
        </header>

        {/* Sidebar (desktop) */}
        <aside className="hidden w-60 flex-none border-r border-[var(--admin-line)] bg-[var(--admin-chrome)] lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col">
          <SidebarBody pathname={pathname} admin={admin} groups={groups} onSignOut={signOut} signingOut={signingOut} />
        </aside>

        {/* Drawer (mobile) */}
        <AnimatePresence>
          {drawerOpen && (
            <>
              <motion.div
                initial={reducedMotion ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: reducedMotion ? 0 : 0.15 }}
                onClick={() => setDrawerOpen(false)}
                className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm lg:hidden"
                aria-hidden
              />
              <motion.aside
                id="admin-navigation-drawer"
                initial={reducedMotion ? false : { x: "-100%" }}
                animate={{ x: 0 }}
                exit={{ x: "-100%" }}
                transition={reducedMotion ? { duration: 0 } : SPRING_VARIANTS.snappy}
                className="fixed inset-y-0 left-0 z-50 flex w-[16.5rem] flex-col border-r border-[var(--admin-line)] bg-[var(--admin-chrome)] lg:hidden"
                role="dialog"
                aria-label="Admin navigation"
              >
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close navigation"
                  className="admin-mobile-control absolute right-3 top-3 grid h-11 w-11 place-items-center rounded-xl border border-[var(--admin-line)]"
                >
                  <X size={15} />
                </button>
                <SidebarBody
                  pathname={pathname}
                  admin={admin}
                  groups={groups}
                  onSignOut={signOut}
                  signingOut={signingOut}
                  onNavigate={navigate}
                />
              </motion.aside>
            </>
          )}
        </AnimatePresence>

        <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
          <div className="mx-auto w-full max-w-[1400px]">{children}</div>
        </main>
      </div>
    </AdminContext.Provider>
  );
}

function SidebarBody({
  pathname,
  admin,
  groups,
  onSignOut,
  signingOut,
  onNavigate,
}: {
  pathname: string;
  admin: AdminIdentity;
  groups: Array<{ group: string; routes: AdminRoute[] }>;
  onSignOut: () => void;
  signingOut: boolean;
  onNavigate?: (event: React.MouseEvent) => void;
}) {
  return (
    <>
      <div className="flex items-center gap-2.5 border-b border-[var(--admin-line)] px-5 py-4">
        <div className="grid h-9 w-9 place-items-center rounded-xl bg-[linear-gradient(135deg,#22d3ee,#3b82f6,#a855f7)]">
          <ShieldCheck size={17} className="text-[var(--admin-text)]" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-[13.5px] font-black leading-tight">Whisper Admin</p>
          <p className="truncate text-[11px] text-[var(--admin-muted)]">Control center</p>
        </div>
      </div>

      <nav className="flex-1 space-y-3 overflow-y-auto p-3" aria-label="Admin sections">
        {groups.map(({ group, routes }) => (
          <div key={group}>
            <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--admin-muted)]/70">
              {group}
            </p>
            <div className="space-y-0.5">
              {routes.map((route) => {
                const Icon = ICONS[route.icon];
                const active = isActive(pathname, route);
                return (
                  <Link
                    key={route.href}
                    href={route.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={`admin-nav-link flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] font-semibold transition ${
                      active
                        ? "is-active text-[var(--admin-text)]"
                        : "text-[var(--admin-muted)] hover:bg-[var(--admin-hover)] hover:text-[var(--admin-text)]"
                    }`}
                  >
                    <Icon size={16} className={active ? "text-purple-300" : ""} />
                    <span className="truncate">{route.label}</span>
                    {active && <span aria-hidden className="ml-auto h-1.5 w-1.5 rounded-full bg-purple-400" />}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-[var(--admin-line)] p-3">
        <div className="mb-2 px-2">
          <p className="truncate text-[11.5px] font-semibold" title={admin.email ?? undefined}>
            {admin.email ?? "Admin"}
          </p>
          <p className="mt-0.5 inline-block rounded-md bg-purple-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-purple-200">
            {ROLE_LABELS[admin.role] ?? admin.role}
          </p>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          disabled={signingOut}
          className="admin-sign-out flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] font-semibold text-[var(--admin-muted)] transition hover:bg-[var(--admin-hover)] hover:text-[var(--admin-text)]"
        >
          <LogOut size={16} />
          {signingOut ? "Signing out…" : "Sign out"}
        </button>
      </div>
    </>
  );
}
