import { useCallPriority } from "@/lib/useCallPriority";
import { useEffect, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { usePathname } from "expo-router";
import TermsModal from "@/components/TermsModal";
import { MotionPresence } from "@/components/SpringModal";
import { useFirstFramePainted } from "@/lib/firstFrame";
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
  const firstFramePainted = useFirstFramePainted();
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

  /* Never present consent over a not-yet-painted destination: dismissing a
     native dialog onto one is how first open went blank black until
     background/foreground forced a redraw. There is no splash phase to wait
     for any more — the signal is the destination's first painted frame
     (lib/firstFrame, marked by the root layout), plus a real route: the
     index redirect ("/") is not a destination the modal may cover. */
  const onDestination = pathname !== "/" && pathname !== "/index";
  const show = !loading && !hidden && !!userId && !!login && pendingLogin === login && !callBusy && firstFramePainted && onDestination;
  /* MotionPresence lives HERE, outside the modal, so Agree runs the retained
     slide-down outro instead of unmounting a live native dialog window in
     one commit (the blank-frame bug). Prompt flags clear after the outro so
     the next first-run prompt cannot stack onto the exiting modal. */
  return <MotionPresence>{show && login ? <TermsModal key={login} login={login} onAccept={() => {
    if (currentLogin.current !== login) return;
    void terms.accept(userId!, login);
    setPendingLogin(null);
    setTimeout(() => { setTermsPromptOpen(false); setIntroPromptPending(false); }, 550);
  }} /> : null}</MotionPresence>;
}
