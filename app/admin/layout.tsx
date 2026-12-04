import { headers } from "next/headers";

import AdminShell from "@/components/admin/AdminShell";
import { readIdentity } from "@/lib/admin/session";

/**
 * Every /admin route renders inside the shell.
 *
 * This is a layout and not a per-page wrapper so that navigation between
 * sections does not remount the sidebar or the drawer — and so that a new
 * section cannot be added without the shell, which is the failure mode a shared
 * shell exists to prevent.
 *
 * WHERE THE IDENTITY COMES FROM
 *
 * `middleware.ts` verified the session with the `admin-verify-session` Edge
 * Function and put the result in `x-admin-identity`, after deleting any header
 * of that name the request arrived with. Reading it here is how the sidebar
 * knows which links to render; it is not how anything is authorized. Every
 * request the console makes is checked again by the Edge Function behind it.
 *
 * The layout is dynamic (it reads headers), which is what an admin console
 * should be: nothing about it is cacheable.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = readIdentity(await headers());
  return <AdminShell admin={admin}>{children}</AdminShell>;
}
