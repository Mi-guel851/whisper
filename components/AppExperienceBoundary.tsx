"use client";
import { usePathname } from "next/navigation";
import NotificationProvider from "@/components/NotificationProvider";
import PushNotificationsProvider from "@/components/PushNotificationsProvider";
import AppUrlHandler from "@/components/AppUrlHandler";
import NativeShell from "@/components/NativeShell";
import ServiceWorkerRegistrar from "@/components/ServiceWorkerRegistrar";
import PageSnapshotter from "@/components/PageSnapshotter";
import OfflineHandler from "@/components/OfflineHandler";
import WhispersAiAssistant from "@/components/ai/WhispersAiAssistant";
import TermsGate from "@/components/TermsGate";
import SocialFollowPrompt from "@/components/SocialFollowPrompt";
import AnnouncementPrompt from "@/components/AnnouncementPrompt";
import PremiumExpirationReminder from "@/components/membership/PremiumExpirationReminder";
import BanGate from "@/components/BanGate";
import PasswordChangeGate from "@/components/PasswordChangeGate";
import AdminDebugGate from "@/components/AdminDebugGate";
import CallSessionProvider from "@/components/calls/CallSessionProvider";
import SessionKeepAlive from "@/components/SessionKeepAlive";

/** Shared web links are a standalone compose surface, even for signed-in visitors. */
export default function AppExperienceBoundary({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname?.startsWith("/u/")) return <>{children}</>;
  return <>
    <OfflineHandler /><AppUrlHandler /><NativeShell /><ServiceWorkerRegistrar /><PageSnapshotter />
    <NotificationProvider><PushNotificationsProvider>
      {children}
      <TermsGate /><WhispersAiAssistant /><SocialFollowPrompt /><AnnouncementPrompt /><PremiumExpirationReminder />
      <CallSessionProvider /><SessionKeepAlive />
    </PushNotificationsProvider></NotificationProvider>
    <AdminDebugGate /><PasswordChangeGate /><BanGate />
  </>;
}
