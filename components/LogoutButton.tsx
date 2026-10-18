"use client";

import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase/client";

/* A quiet, premium sign-out control.

   The old treatment was a full-width solid red slab — the loudest thing on
   the sheet for the least-used action. This one is a compact pill contained
   in its own frosted liquid-glass chip: a hairline red-tinted rim and a
   softened error-colour label instead of a shouting fill, so it reads as
   "destructive, handled with care" in BOTH themes — every colour below is a
   semantic token or a color-mix of one, never a fixed palette value. */
export default function LogoutButton() {
  const router = useRouter();

  async function logout() {
    await supabase.auth.signOut();
    /* Out of the app, and all the way out. `replace` alone leaves the RSC cache
       holding the signed-in tree, so the dashboard shell can repaint over the
       landing page for a frame or two — which is the "logout kept me inside the
       app" complaint. `refresh` re-renders the layout against the now-empty
       session, which is what makes the start page the start page. */
    router.replace("/");
    router.refresh();
  }

  return (
    <div className="flex justify-center px-6 pb-2 pt-6">
      <button
        onClick={logout}
        type="button"
        className="flex items-center gap-2 rounded-full font-semibold transition-transform active:scale-[0.97]"
        style={{
          minHeight: 44,
          padding: "12px 20px",
          fontSize: 12.5,
          letterSpacing: "0.02em",
          color: "color-mix(in srgb, var(--theme-error) 82%, var(--theme-text))",
          background:
            "linear-gradient(155deg, color-mix(in srgb, var(--theme-text) 8%, transparent), color-mix(in srgb, var(--theme-text) 2%, transparent)), color-mix(in srgb, var(--theme-surface-solid) 55%, transparent)",
          border: "1px solid color-mix(in srgb, var(--theme-error) 28%, var(--theme-border))",
          backdropFilter: "blur(18px) saturate(160%)",
          WebkitBackdropFilter: "blur(18px) saturate(160%)",
          boxShadow:
            "var(--elev-1), inset 0 1px 0 color-mix(in srgb, var(--theme-text) 9%, transparent)",
        }}
      >
        <LogOut size={13} aria-hidden />
        Logout
      </button>
    </div>
  );
}
