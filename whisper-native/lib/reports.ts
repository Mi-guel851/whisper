import { supabase } from "./supabase";

export const USER_REPORT_REASONS = [
  { key: "spam", label: "Spam or scam" },
  { key: "harassment", label: "Harassment or bullying" },
  { key: "sexual", label: "Sexual content" },
  { key: "violence", label: "Violence or threats" },
  { key: "self_harm", label: "Self-harm concern" },
  { key: "other", label: "Something else" },
] as const;

export type UserReportReason = (typeof USER_REPORT_REASONS)[number]["key"];

export type UserReportResult =
  | { ok: true; alreadyReported?: boolean }
  | { ok: false; error: string };

/** Files a report against a user account, not an arbitrary post from their feed. */
export async function submitUserReport(
  reporterId: string,
  reportedUserId: string,
  reason: UserReportReason,
  details?: string,
): Promise<UserReportResult> {
  if (!reporterId || !reportedUserId || reporterId === reportedUserId) {
    return { ok: false, error: "You can't report your own account." };
  }

  try {
    const { error } = await supabase.from("user_reports").insert({
      reporter_id: reporterId,
      reported_user_id: reportedUserId,
      reason,
      details: details?.trim().slice(0, 400) || null,
    });
    if (!error) return { ok: true };
    if (error.code === "23505") return { ok: true, alreadyReported: true };
    console.warn("[reports] user report failed:", error.message);
    return { ok: false, error: "Couldn't send that report. Please try again." };
  } catch (cause) {
    console.warn("[reports] user report request failed:", cause);
    return { ok: false, error: "Couldn't send that report. Please try again." };
  }
}
