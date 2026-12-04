"use client";

import { useCallback, useEffect, useState } from "react";

import { AdminRequestError, SIGNED_OUT_EVENT } from "@/lib/admin/client";
import type { AdminError } from "@/lib/admin/useAdminData";

/**
 * The browser's side of the console API.
 *
 * Every call goes to `/api/admin/console/<function>`, which forwards it to the
 * matching Edge Function with the session token from the httpOnly cookie. The
 * browser never holds a credential: `credentials: "same-origin"` makes the
 * cookie ride along, and there is nothing in JavaScript for a cross-site script
 * to steal.
 *
 * `x-whisper-console: 1` is not a credential either. It is the CSRF half of the
 * proxy's check: a cross-site form cannot set a custom header, and a cross-site
 * `fetch` that sets one is stopped by the preflight.
 */

export { AdminRequestError, SIGNED_OUT_EVENT };

export type ConsoleFetchOptions = {
  method?: "GET" | "POST" | "PATCH";
  query?: Record<string, string | number | null | undefined>;
  body?: unknown;
  signal?: AbortSignal;
};

export async function consoleFetch<T>(fn: string, options: ConsoleFetchOptions = {}): Promise<T> {
  const url = new URL(`/api/admin/console/${fn}`, window.location.origin);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value === null || value === undefined || value === "") continue;
    url.searchParams.set(key, String(value));
  }

  const response = await fetch(url, {
    method: options.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      "x-whisper-console": "1",
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    credentials: "same-origin",
    cache: "no-store",
    signal: options.signal,
  });

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    /* A non-JSON body from a proxy or an error page. Handled below. */
  }

  if (!response.ok) {
    const body = (payload ?? {}) as { error?: string; code?: string };
    if (response.status === 401 && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(SIGNED_OUT_EVENT));
    }
    throw new AdminRequestError(
      body.error ?? `Request failed (${response.status}).`,
      response.status,
      body.code === "configuration_error"
    );
  }

  return payload as T;
}

function toAdminError(cause: unknown): AdminError {
  let message = cause instanceof Error ? cause.message : "Request failed.";
  if (/failed to fetch|network request failed|load failed/i.test(message)) {
    message = "Couldn't reach the server. Check your connection and try again.";
  }
  return {
    message,
    misconfigured: cause instanceof AdminRequestError && cause.misconfigured,
  };
}

/**
 * One console request, its loading flag, its error, and a way to re-run it.
 *
 * The same contract as `useAdminData` in lib/admin/useAdminData.ts — the pages
 * that moved to the console read the same three values and render the same
 * skeleton and error states — with `fn` and a query object in place of a path.
 */
export function useConsoleData<T>(
  fn: string,
  options: { query?: Record<string, string | number | null | undefined>; skip?: boolean } = {}
) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<AdminError | null>(null);
  const [doneKey, setDoneKey] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const queryKey = JSON.stringify(options.query ?? {});
  const skipped = Boolean(options.skip) || !fn;
  const key = `${fn}?${queryKey}#${tick}`;
  const loading = !skipped && doneKey !== key;

  const reload = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    if (skipped) return;

    const controller = new AbortController();
    let cancelled = false;

    consoleFetch<T>(fn, { query: options.query, signal: controller.signal })
      .then((value) => {
        if (cancelled) return;
        setData(value);
        setError(null);
        setDoneKey(key);
      })
      .catch((cause: unknown) => {
        if (cancelled || controller.signal.aborted) return;
        setError(toAdminError(cause));
        setDoneKey(key);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
    /* `queryKey` stands in for `options.query`, which is a fresh object on every
       render: comparing it by identity would refetch forever. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fn, queryKey, key, skipped, tick]);

  return { data, loading, error, reload };
}
