import { useCallPriority } from "@/lib/useCallPriority";
import { useEffect, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { usePathname } from "expo-router";
import TermsModal from "@/components/TermsModal";
import { useSession } from "@/lib/session";
import { setIntroPromptPending, setTermsPromptOpen } from "@/lib/promptBus";
import { createLoginTermsStore, loginIdentity } from "../../shared/loginTerms";

// A restored login is the same login even after process death. Token refreshes,
// navigation, foregrounding and profile polling must not re-arm consent.
const terms = createLoginTermsStore(AsyncStorage,
  error => console.warn("[terms] login marker storage unavailable:", error));

export default function TermsGate() {
  const callBusy = useCallPriority();
  const { session, loading } = useSession();
  const userId = session?.user.id;
  const login = loginIdentity(session);
  const currentLogin = useRef(login);
  useEffect(() => { currentLogin.current = login; return () => { currentLogin.current = null; }; }, [login]);
  const pathname = usePathname();
  const hidden = pathname === "/banned";
  const [pendingLogin, setPendingLogin] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const publish = (open: boolean) => {
      setTermsPromptOpen(open);
      setIntroPromptPending(open);
    };
    if (loading) { publish(true); return; }
    if (!userId || !login || hidden) { publish(false); return; }
    publish(true);
    void terms.hasAccepted(userId, login).then(accepted => {
      if (!alive) return;
      setPendingLogin(accepted ? null : login);
      publish(!accepted);
    });
    return () => { alive = false; };
  }, [hidden, loading, login, userId]);

  if (loading || hidden || !userId || !login || pendingLogin !== login || callBusy) return null;
  return <TermsModal key={login} login={login} onAccept={() => {
    if (currentLogin.current !== login) return;
    void terms.accept(userId, login);
    setPendingLogin(null);
    setTermsPromptOpen(false);
    setIntroPromptPending(false);
  }} />;
}
