import { useCallPriority } from "@/lib/useCallPriority";
import { useEffect, useState } from "react";
import { armForegroundInterval } from "@/lib/foregroundInterval";
import { usePathname } from "expo-router";

import TermsModal from "@/components/TermsModal";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { setIntroPromptPending, setTermsPromptOpen } from "@/lib/promptBus";

/**
 * The terms prompt belongs to the authenticated session shell, not the tab
 * navigator. That matters for deep links, incomplete profiles and users who
 * sign in directly into a conversation: every successful login gets the same
 * consent gate before native content is usable.
 *
 * SHOW IT EVERY LOGIN — the web's contract, ported. The web dashboard keys the
 * prompt on `sessionStorage["whisper-terms-shown"]`: a fresh login session
 * asks, a navigation inside the same session does not. The module flag below
 * is exactly that `sessionStorage`: a JS context IS an app session on native,
 * so a cold start or a sign-out → sign-in shows the gate again even when the
 * database already has `terms_accepted = true`. It used to gate on that column
 * alone — accept once, never ask again — which made the prompt disappear
 * forever after the first login and left the two platforms telling different
 * promises to the same user.
 *
 * The profile read is kept for the second half of the rule: an admin who
 * RESETS an account's terms (moderation action) re-arms the gate mid-session,
 * and the 60s poll picks that up while the app is open. An explicit
 * `terms_accepted = false` is always a hard open, flag or not.
 */

/** The native twin of the web's `sessionStorage` marker: lives for one JS
 *  session, cleared by a sign-out (below) and by the app process restarting. */
let shownThisSession = false;

export default function TermsGate() {
  const callBusy = useCallPriority();
  const { userId } = useSession();
  const pathname = usePathname();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let alive = true;

    const close = () => {
      setVisible(false);
      setTermsPromptOpen(false);
      setIntroPromptPending(false);
    };

    /* Signed out: the next sign-in is a fresh login session again, so the
       marker resets exactly where the web's sessionStorage would clear. */
    if (!userId) {
      shownThisSession = false;
      close();
      return () => {
        alive = false;
      };
    }

    if (pathname === "/banned") {
      close();
      return () => {
        alive = false;
      };
    }

    const checkTerms = async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("terms_accepted")
        .eq("id", userId)
        .maybeSingle();

      if (!alive) return;
      /* A missing column/migration should not deadlock a login. When the shared
         profile row is available, an explicit false is the hard requirement. */
      const revokedByAdmin = !error && data?.terms_accepted === false;
      const firstLoginThisSession = !shownThisSession;

      const open = firstLoginThisSession || revokedByAdmin;
      if (open) shownThisSession = true;
      setVisible(open);
      setTermsPromptOpen(open);
      setIntroPromptPending(open);
    };

    void checkTerms();
    /* Foreground-only: a terms re-check for a screen nobody can see is a
       wake-up with no possible outcome. One catch-up read happens on return. */
    const disarm = armForegroundInterval(() => checkTerms(), 60_000);

    return () => {
      disarm();
      alive = false;
    };
  }, [pathname, userId]);

  if (!visible || callBusy) return null;
  return (
    <TermsModal
      onAccept={() => {
        shownThisSession = true;
        setVisible(false);
        setTermsPromptOpen(false);
        setIntroPromptPending(false);
      }}
    />
  );
}
