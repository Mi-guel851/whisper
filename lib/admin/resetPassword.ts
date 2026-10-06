"use client";

import { supabase } from "@/lib/supabase/client";
import { AdminRequestError, clearStoredPin, getStoredPin } from "@/lib/admin/client";

/**
 * The browser half of the admin password reset.
 *
 * WHY THIS ONE CALL DOES NOT GO THROUGH adminFetch
 *
 * Every other admin request in this app goes to `/api/admin/*` through
 * `lib/admin/client.ts`, which attaches the access token and the PIN and lets
 * `lib/admin/auth.ts` decide. This one goes straight to the Edge Function at
 * `supabase/functions/admin-reset-password`, because that is where the reset
 * lives: the function holds the service role key, writes the password into
 * GoTrue and returns the temporary value. Routing it through a Next.js handler
 * would mean a second server-side implementation of the same privileged write,
 * with its own copy of the password passing through it.
 *
 * So the authorization has to be established in the function itself, and it is:
 * the JWT is validated by `auth.getUser()`, the email GoTrue returns for it is
 * checked against the same allowlist `lib/admin/emails.ts` publishes, and the
 * admin PIN is required whenever `ADMIN_GRANT_PIN` is set as a function secret.
 * Read the header of that file for the full argument.
 *
 * WHAT THIS MODULE ADDS
 *
 * Three things `supabase.functions.invoke` does not do:
 *   1. Sends the PIN. The panel keeps it in sessionStorage; the function needs
 *      it in a header, because a credential in a request body ends up in
 *      proxies' request logs (the same reasoning as `x-admin-pin` in
 *      lib/admin/auth.ts).
 *   2. Turns the three supabase-js error classes into the one
 *      `AdminRequestError` every admin caller already handles.
 *   3. Maps the function's own status codes onto messages an operator can act
 *      on, and clears the stored PIN on a 401 for the same reason adminFetch
 *      does — the only 401 this returns for a valid session is a wrong PIN.
 *      A contentless response (bare 404, 500/501, or a 200 whose body is not
 *      the function's JSON) now names the deploy commands instead of reporting
 *      a bare `The reset failed (200).` — which in the field was an
 *      undeployed Edge Function on the live Supabase project, a config gap the
 *      app could see but never stated.
 *
 * THE TEMP PASSWORD
 *
 * It arrives in the resolved value and nowhere else. It is not cached, not
 * written to storage, and not logged. The caller shows it in
 * `components/admin/TempPasswordDialog.tsx` once, and after that dialog closes
 * the value exists only wherever the admin pasted it.
 */

export type ResetPasswordResult = {
  success: boolean;
  temp_password: string;
  target_user_id: string;
  /** False when the profile flag could not be written — the password was still
   *  changed, but the user will not be forced to replace it. */
  profile_flagged: boolean;
  /** False when this deployment cannot revoke sessions by SQL. */
  sessions_revoked: boolean;
};

export async function resetUserPassword(targetUserId: string): Promise<ResetPasswordResult> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session) {
    throw new AdminRequestError("You need to sign in to use the admin panel.", 401);
  }

  let response: unknown;
  let status = 0;
  let invokeError: string | null = null;

  try {
    const result = await supabase.functions.invoke<ResetPasswordResult>("admin-reset-password", {
      body: { target_user_id: targetUserId },
      headers: {
        /* Sent even when the function has no ADMIN_GRANT_PIN configured: the
           panel cannot know whether the secret is set, and a header the
           function ignores costs nothing. */
        "x-admin-pin": getStoredPin() ?? "",
      },
    });
    response = result.data;
    /* `invoke` resolves with `data: null` for an empty 2xx body rather than
       throwing, so the status has to be read back out of the error branch only
       when there is one. A 2xx with no body is a broken deploy, handled below.
       The resolved `error` — a deserialize failure on a non-JSON 2xx body,
       which the platform gateway can return when the function itself is
       missing — is captured here so the branch below can name it. */
    status = 200;
    invokeError = (result.error as { message?: string } | null)?.message ?? null;
  } catch (cause) {
    /* supabase-js v2 wraps a non-2xx in FunctionsHttpError with the Response on
       `.context`, and a transport failure in FunctionsFetchError/RelayError
       with the original on `.originalError`. Both are handled rather than
       surfaced raw: the second arrives as the browser's "Failed to fetch",
       which tells an operator nothing. */
    const context = (cause as { context?: Response })?.context;

    if (context && typeof context.status === "number") {
      status = context.status;
      try {
        response = await context.json();
      } catch {
        response = null;
      }
    } else {
      const original = (cause as { originalError?: unknown })?.originalError ?? cause;
      const message = original instanceof Error ? original.message : String(original);
      throw new AdminRequestError(
        /failed to fetch|network request failed|load failed/i.test(message)
          ? "Couldn't reach the password reset function. Check your connection and try again."
          : message || "Couldn't reach the password reset function.",
        0
      );
    }
  }

  if (status !== 200 || !response || typeof response !== "object") {
    /* A 401 from this function, for a caller who is signed in and on the
       allowlist, is a wrong or stale PIN — the same reading adminFetch makes of
       a 401 from /api/admin/*. Retrying with the same one cannot help, so it is
       dropped and the shell's next request sends the panel back to the unlock
       screen instead of failing here again. */
    if (status === 401) clearStoredPin();
    const body = (response ?? {}) as { error?: string };
    /* The shapes of this branch, and what each one operationally means:
       • 501/500 — the gateway has no healthy deploy for this slug.
       • A bare 404 with no JSON `error` — the function itself always answers
         a missing target with `{ error: "No such user." }`, so a contentless
         404 is the Edge Runtime gateway saying "no function by that name".
       • A 200 that resolves with no object — empty body, a string body, or a
         deserialize error — is that same gateway answering with a placeholder
         on projects where the missing-deploy status is swallowed. In the
         field this showed up as `The reset failed (200).`, which read like a
         server bug and is really a deploy checklist.
       All three are the same fix, so they say the same sentence. */
    const gatewayMiss =
      status === 404 ||
      (status === 200 &&
        (invokeError !== null ||
          response === null ||
          typeof response === "string"));
    throw new AdminRequestError(
      body.error ??
        (gatewayMiss || status === 404 || status === 501 || status === 500
          ? "The reset endpoint answered without a payload — the `admin-reset-password` Edge Function is not (fully) deployed on this Supabase project. Run `supabase functions deploy admin-reset-password`, push migrations 202610060001–0002 with `supabase db push`, and set the PIN secret: `supabase secrets set ADMIN_GRANT_PIN=…`."
          : `The reset failed (${status || "no response"}).${invokeError ? ` ${invokeError}` : ""}`),
      status
    );
  }

  const payload = response as Partial<ResetPasswordResult>;

  /* A 200 without a password would leave the admin staring at an empty modal
     and the user holding a password nobody knows. Fail loudly instead. */
  if (!payload.temp_password) {
    throw new AdminRequestError(
      "The function returned no temporary password. Nothing was shown to you; ask the user to try signing in and reset again if it fails.",
      status
    );
  }

  return {
    success: payload.success === true,
    temp_password: payload.temp_password,
    target_user_id: payload.target_user_id ?? targetUserId,
    profile_flagged: payload.profile_flagged !== false,
    sessions_revoked: payload.sessions_revoked === true,
  };
}
