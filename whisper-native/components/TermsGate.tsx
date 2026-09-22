import { useEffect, useState } from "react";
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
 */
export default function TermsGate() {
  const { userId } = useSession();
  const pathname = usePathname();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let alive = true;
    setVisible(false);
    setTermsPromptOpen(false);
    setIntroPromptPending(false);

    if (!userId || pathname === "/banned") return () => {
      alive = false;
    };

    const checkTerms = async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("terms_accepted")
        .eq("id", userId)
        .maybeSingle();

      if (!alive) return;
      /* A missing column/migration should not deadlock a login. When the shared
         profile row is available, an explicit false is the only condition that
         opens the required prompt. This re-check also picks up a terms reset
         made by the shared admin panel while the app is already open. */
      const needsTerms = !error && data?.terms_accepted !== true;
      setVisible(needsTerms);
      setTermsPromptOpen(needsTerms);
      setIntroPromptPending(needsTerms);
    };

    void checkTerms();
    const refreshTimer = setInterval(() => void checkTerms(), 60_000);

    return () => {
      clearInterval(refreshTimer);
      alive = false;
    };
  }, [pathname, userId]);

  if (!visible) return null;
  return (
    <TermsModal
      onAccept={() => {
        setVisible(false);
        setTermsPromptOpen(false);
        setIntroPromptPending(false);
      }}
    />
  );
}
