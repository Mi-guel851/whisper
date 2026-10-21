import { supabase } from "@/lib/supabase/client";
import { safeErrorMessage } from "@/lib/safeErrorMessage";

/** Same account-report vocabulary used by the public profile and chat profile. */
export const USER_REPORT_REASONS = [
  { key: "spam", label: "Spam or scam", hint: "Repeated posts, promotion, or a link farm." },
  { key: "harassment", label: "Harassment or hate", hint: "Targeting a person or a group." },
  { key: "sexual", label: "Sexual content", hint: "Explicit or unwanted sexual material." },
  { key: "violence", label: "Violence or threats", hint: "Threatening harm to anyone." },
  { key: "self_harm", label: "Self-harm or suicide", hint: "We review these first. If someone is in danger, please also contact local emergency services." },
  { key: "other", label: "Something else", hint: "Tell us below." },
] as const;

export type UserReportReason = (typeof USER_REPORT_REASONS)[number]["key"];

/** Existing user_reports insert, subject to the table's reporter RLS and
 * duplicate constraint. A failed insert is never represented as submitted. */
export async function submitUserReport(
  reporterId: string,
  reportedUserId: string,
  reason: UserReportReason,
  details?: string,
): Promise<{ ok: true; alreadyReported?: boolean } | { ok: false; error: string }> {
  if (!reporterId) return { ok: false, error: "Please sign in to send a report." };
  if (!reportedUserId) return { ok: false, error: "This account isn't available to report." };
  if (reporterId === reportedUserId) return { ok: false, error: "You can't report your own account." };
  try {
    const { error } = await supabase.from("user_reports").insert({
      reporter_id: reporterId,
      reported_user_id: reportedUserId,
      reason,
      details: details?.trim().slice(0, 400) || null,
    });
    if (!error) return { ok: true };
    if (error.code === "23505") return { ok: true, alreadyReported: true };
    return { ok: false, error: safeErrorMessage(error, "Couldn't send that report. Please try again.") };
  } catch {
    return { ok: false, error: "Couldn't send that report. Please try again." };
  }
}
