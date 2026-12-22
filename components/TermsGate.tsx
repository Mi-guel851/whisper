"use client";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import TermsModal from "@/components/TermsModal";
import { peekSession } from "@/lib/supabase/session";
import { usePromptSession } from "@/lib/usePromptSession";
import { setTermsPromptOpen } from "@/lib/promptBus";
import { createLoginTermsStore, loginIdentity } from "@/shared/loginTerms";

const terms = createLoginTermsStore({
  getItem: async key => window.localStorage.getItem(key),
  setItem: async (key, value) => window.localStorage.setItem(key, value),
}, error => console.warn("[terms] login marker storage unavailable:", error));

export default function TermsGate() {
  const session = usePromptSession();
  const ready = session !== undefined;
  const login = loginIdentity(session ?? null);
  const userId = session?.user.id;
  const pathname = usePathname();
  const [pendingLogin, setPendingLogin] = useState<string | null>(null);
  const hidden = !pathname || ["/", "/login", "/signup", "/forgot-password", "/banned"].includes(pathname) ||
    pathname.startsWith("/u/") || pathname.startsWith("/auth/");

  useEffect(() => {
    let alive = true;
    if (!ready) { setTermsPromptOpen(true); return; }
    if (!userId || !login || hidden) { setTermsPromptOpen(false); return; }
    setTermsPromptOpen(true);
    void terms.hasAccepted(userId, login).then(accepted => {
      if (!alive) return;
      setPendingLogin(accepted ? null : login);
      setTermsPromptOpen(!accepted);
    });
    return () => { alive = false; };
  }, [hidden, login, ready, userId]);

  if (!userId || !login || pendingLogin !== login || hidden) return null;
  return <TermsModal key={login} login={login} onAccept={() => {
    if (loginIdentity(peekSession() ?? null) !== login) return;
    void terms.accept(userId, login);
    setPendingLogin(null);
    setTermsPromptOpen(false);
  }} />;
}
