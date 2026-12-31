"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Capacitor } from "@capacitor/core";
import { supabase } from "@/lib/supabase/client";
import { capacitorRouteForHttpsUrl } from "@/shared/appLinkRouting";

/**
 * Native deep links + OAuth callback, one entry point.
 *
 * WHAT CHANGED, AND WHY IT MATTERS
 *
 * This handler used to fish `access_token` / `refresh_token` out of the URL
 * (fragment or query) and feed them to `setSession` — the implicit flow, where
 * the user's long-lived credentials travel through the OS URL machinery:
 * browser history, Android's `appUrlOpen` intent extras, every proxy that ever
 * logs a redirect. Even un-logged, a link tapped from chat or an email is a
 * token delivered over an attacker-visible channel.
 *
 * The replacement is the PKCE code exchange: the redirect carries a
 * single-use, ~60-second, verifier-bound `?code=`, useless to anyone who
 * intercepts it without the challenge this webview generated. The handler
 * therefore accepts EXACTLY one credential-ish parameter, `code`, and any
 * URL that still carries `access_token`/`refresh_token` is refused outright —
 * logged as a stale-app hint rather than consumed, so an old server-side
 * redirect (implicit configured in the dashboard) fails loudly at the config
 * level instead of quietly re-opening the hole.
 *
 * Deep links gained the routes the notification paths actually emit
 * (`/public-feed?post=`, `/premium`, `/notifications`) and lost the
 * `whisperapp://feed → /feed` mapping that pointed at a route which does not
 * exist — every feed notification was silently 404-ing into a client-side
 * not-found.
 *
 * Nothing here logs URLs, hashes, codes, or session data — a fragment may
 * still carry one on an old OS, and "we don't log it" is a promise only this
 * file can keep.
 *
 * ACTION BUTTONS (20260912)
 *
 * FCMMessagingService builds NotificationCompat actions for each type
 * (friend_request Accept/Decline, message Reply/View, whisper View,
 * call Answer/Decline). Each action fires a whisperapp:// deep link with
 * query params the handlers below understand, and for calls the Decline
 * path also attempts end_call_log(declined) directly so the call ends even
 * if JS hasn't mounted yet.
 */
export default function AppUrlHandler() {
  const router = useRouter();

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    async function setupDeepLinks() {
      const { App } = await import("@capacitor/app");
      const { Browser } = await import("@capacitor/browser");

      const SAFE_ROUTE = /^\/[a-zA-Z0-9_\-./?=&%+]*$/;

      function routeForUrl(url: URL): string | null {
        const host = url.host;
        const path = url.pathname;
        const postId = url.searchParams.get("post");
        const whisperId = url.searchParams.get("whisperId");
        const action = url.searchParams.get("action");
        const id = url.searchParams.get("id");
        const reply = url.searchParams.get("reply");
        const quickReply = url.searchParams.get("quickReply");
        const answer = url.searchParams.get("answer");
        const callId = url.searchParams.get("callId") ?? url.searchParams.get("call_id");
        const callerName = url.searchParams.get("callerName") ?? url.searchParams.get("caller_name");
        const callerAvatar = url.searchParams.get("callerAvatar") ?? url.searchParams.get("caller_avatar");
        const conversation = path.replace(/^\//, "");

        switch (host) {
          case "inbox":
            return "/notifications?tab=inbox";
          case "chat":
            if (!conversation) return "/notifications?tab=inbox";
            // Preserve reply/answer/caller prefetch params for instant call screen
            {
              const params = new URLSearchParams();
              if (reply) params.set("reply", reply);
              // Android's notification RemoteInput hands the typed message
              // back through this deep link. Preserve it so ChatPage can submit
              // the reply rather than dropping the user's action on launch.
              if (quickReply) params.set("quickReply", quickReply.slice(0, 500));
              if (answer) params.set("answer", answer);
              if (callId) params.set("callId", callId);
              if (callerName) params.set("callerName", callerName);
              if (callerAvatar) params.set("callerAvatar", callerAvatar);
              const qs = params.toString();
              return `/chat/${encodeURIComponent(conversation)}${qs ? "?" + qs : ""}`;
            }
          case "call":
            // Spec deep link is /call/{id}?answer=true — route to chat's call screen
            // Keep the same answer/caller prefetch so the call screen can render instantly
            if (!conversation) return "/dashboard";
            {
              const params = new URLSearchParams();
              // answer=true or action=decline are the two terminal affordances
              if (answer) params.set("answer", answer);
              if (action) params.set("action", action);
              if (callId) params.set("callId", callId);
              if (callerName) params.set("callerName", callerName);
              if (callerAvatar) params.set("callerAvatar", callerAvatar);
              // Also handle legacy ?callId param on call host
              const qs = params.toString();
              return `/chat/${encodeURIComponent(conversation)}${qs ? "?" + qs : ""}`;
            }
          case "friends":
            if (action && (action === "accept" || action === "decline") && id) {
              return `/friends?action=${encodeURIComponent(action)}&id=${encodeURIComponent(id)}`;
            }
            return "/friends";
          case "feed":
            // The feed lives at /public-feed; /feed never existed.
            return postId && /^[0-9a-f-]{36}$/i.test(postId)
              ? `/public-feed?post=${encodeURIComponent(postId)}`
              : "/public-feed";
          case "wallet":
          case "coins":
            // Paystack return (whisperapp://coins) lands on the wallet.
            return "/coins";
          case "notifications":
            if (whisperId) return `/notifications?tab=whispers&whisperId=${encodeURIComponent(whisperId)}`;
            return "/notifications";
          case "whisper":
            // View whisper deep link
            if (conversation) return `/notifications?tab=whispers&whisperId=${encodeURIComponent(conversation)}`;
            return "/notifications";
          case "complete-profile":
            // The OAuth redirect target — keep it reachable from the scheme.
            return "/complete-profile";
          case "dashboard":
            return "/dashboard";
          default:
            return null;
        }
      }

      async function handleUrl(urlStr: string) {
        // Never log callback URLs: fragments may still carry tokens on
        // deployments configured for the legacy implicit flow.

        let url: URL;
        try {
          url = new URL(urlStr);
        } catch {
          return;
        }

        // Force close any in-app browser — the flow is over either way.
        try {
          await Browser.close();
        } catch {
          /* Already closed. */
        }

        // 1. Navigation (from notifications).
        if (url.protocol === "whisperapp:") {
          const code = url.searchParams.get("code");

          if (code) {
            // 2. OAuth callback (PKCE). The code is single-use and bound to
            // the verifier this client generated; exchange it and nothing else.
            const errorParam = url.searchParams.get("error");
            if (errorParam) {
              // Provider-side refusal; the message is operator-facing at most.
              console.warn("[deeplink] OAuth provider returned an error, no exchange attempted");
              router.push("/login");
              return;
            }
            try {
              const { data, error } = await supabase.auth.exchangeCodeForSession(code);
              if (error) throw error;
              if (data.session) {
                router.push("/complete-profile");
              }
            } catch {
              console.warn("[deeplink] code exchange failed");
              router.push("/login");
            }
            return;
          }

          // Legacy implicit callbacks are REFUSED. The only thing they carry
          // that this client can act on is the problem itself: a token in a
          // URL. Fix it at the source (Auth → URL Configuration / the redirect
          // the app requests), not here.
          const params = new URLSearchParams(url.hash ? url.hash.slice(1) : "");
          if (url.searchParams.has("access_token") || params.has("access_token")) {
            console.error(
              "[deeplink] implicit-flow callback refused — this app must sign in through the PKCE (code) flow; update the deployment's Auth redirect configuration"
            );
            router.push("/login");
            return;
          }

          // Call Decline action: end the call even before navigation so the
          // ringing notification clears and the server row is not left ringing.
          if (url.host === "call" && url.searchParams.get("action") === "decline") {
            const callId = url.searchParams.get("callId") ?? url.searchParams.get("call_id");
            if (callId) {
              // Best-effort RPC; if the session isn't ready the callSession
              // will also handle it when the overlay mounts.
              void supabase.rpc("end_call_log", { p_call_id: callId, p_outcome: "declined" }).then(() => {}, () => {});
              // Also force-clear any phantom ringing rows for this user
              void supabase.rpc("force_clear_my_calls", { p_user_id: null }).then(() => {}, () => {});
            }
          }
          // Call Answer action: the JS callSession will handle the explicit
          // end_call_log(answered) on the Accept button — we just navigate.
          // Pre-fetched caller_name/avatar are already in the URL for instant render.

          const route = routeForUrl(url);
          if (route && SAFE_ROUTE.test(route)) {
            router.push(route);
          }
          return;
        }

        // 2. Verified https App Link / Universal Link delivered to the shell.
        //    This used to be ignored entirely, so a shared /post/<id> opened
        //    the app and lost its destination. Route ONLY the allowlist
        //    (shared/appLinkRouting.ts): the claimed /post/ /chat/ /call/
        //    prefixes, plus /u/, /public-feed, /notifications which OLD
        //    installed shells still claim — this handler ships with the
        //    website, so it rescues those binaries without a new APK.
        //    Query params are preserved (sensitive keys stripped there);
        //    anything else is not routed.
        if (url.protocol === "https:" || url.protocol === "http:") {
          const route = capacitorRouteForHttpsUrl(urlStr);
          if (route && SAFE_ROUTE.test(route)) {
            router.push(route);
          }
        }
      }

      // Handle the URL when the app is already open
      App.addListener("appUrlOpen", (data: { url: string }) => {
        void handleUrl(data.url);
      });

      // Handle the URL when the app is launched from a link
      void App.getLaunchUrl()
        .then((launchUrl) => {
          if (launchUrl?.url) return handleUrl(launchUrl.url);
        })
        .catch(() => {});
    }

    void setupDeepLinks();
  }, [router]);

  return null;
}
