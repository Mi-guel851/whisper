"use client";

import { useEffect } from "react";
import { supabase } from "@/lib/supabase/client";
import { getCachedSession } from "@/lib/supabase/session";
import { Capacitor } from "@capacitor/core";

export function FcmTokenSync() {
  useEffect(() => {
    async function syncToken() {
      if (!Capacitor.isNativePlatform()) return;

      const session = await getCachedSession();
      if (!session) return;

      try {
        const { PushNotifications } = await import("@capacitor/push-notifications");

        const permission = await PushNotifications.requestPermissions();
        if (permission.receive !== "granted") return;

        await PushNotifications.register();

        PushNotifications.addListener("registration", async (token) => {
          /* AUDIT 2026-10-06 §4. The token itself is not logged. An FCM
             registration token authorises push delivery to this device, and in
             the Capacitor build console.log lands in Android logcat, where
             anything holding READ_LOGS — or anyone with adb on a developer
             build — can read it back. The event is worth recording; the
             credential is not. */
          console.log("FCM token synced to profiles.fcm_token");
          await supabase
            .from("profiles")
            .update({ fcm_token: token.value })
            .eq("id", session.user.id);
        });

      } catch (err) {
        console.error("FCM sync failed:", err);
      }
    }

    syncToken();
  }, []);

  return null;
}