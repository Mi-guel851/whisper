"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

/**
 * Only PUBLIC/STATIC help and legal pages may be saved as offline HTML. An old
 * worker serialized the whole DOM on *every* page (including revealed chat
 * names and account details), which cannot be revoked when the name owner
 * chooses Hide. No inbox, chat, profile, feed or form is eligible for a
 * snapshot. The worker checks the same route allowlist independently.
 *
 * Even on a safe route the root layout can show session-specific prompts, so
 * serialize ONLY the explicitly marked page <main> plus script-free <head>,
 * never the rest of the DOM. Prior unsafe caches are deleted on SW activation.
 */
const SAFE_SNAPSHOT_ROUTES = new Set([
  "/privacy", "/terms", "/community-guidelines", "/help-center",
]);
const SETTLE_MS = 2200;
const MAX_SNAPSHOT_CHARS = 1_500_000;

function serialize(): string | null {
  const clone = document.documentElement.cloneNode(true) as HTMLElement;
  const main = clone.querySelector("main[data-safe-snapshot]");
  const body = clone.querySelector("body");
  if (!main || !body) return null; // Never fall back to the entire DOM.
  body.replaceChildren(main);
  clone.querySelectorAll("script").forEach((node) => node.remove());
  clone
    .querySelectorAll(
      '[data-snapshot-exclude], [data-sw-restore-note], [role="dialog"], [role="alertdialog"], [role="alert"], [role="status"]'
    )
    .forEach((node) => node.remove());

  const html = "<!DOCTYPE html>\n" + clone.outerHTML;
  return html.length > MAX_SNAPSHOT_CHARS ? null : html;
}

export default function PageSnapshotter() {
  const pathname = usePathname();
  const lastPosted = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("serviceWorker" in navigator)) return;

    function capture() {
      const controller = navigator.serviceWorker?.controller;
      if (!controller) return;

      const path = window.location.pathname;
      // Do not even serialize sensitive pages or hand their DOM to the worker.
      // A revealed chat name must disappear from offline HTML on Hide.
      if (!SAFE_SNAPSHOT_ROUTES.has(path)) return;

      let html: string | null = null;
      try {
        html = serialize();
      } catch {
        /* A DOM that cannot be cloned is not worth an error report. */
        return;
      }
      if (!html || html === lastPosted.current) return;

      lastPosted.current = html;
      controller.postMessage({ type: "save-snapshot", path, html, at: Date.now() });
    }

    const settle = setTimeout(capture, SETTLE_MS);

    function onVisibilityChange() {
      if (document.visibilityState === "hidden") capture();
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", capture);

    return () => {
      clearTimeout(settle);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", capture);
    };
  }, [pathname]);

  return null;
}
