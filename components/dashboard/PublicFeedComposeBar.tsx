"use client";

import { useCallback, useState } from "react";
import { ChevronDown, Pencil, Send } from "lucide-react";

import { useToast } from "@/components/ToastProvider";
import type { FeedPost } from "@/lib/feed";
import { safeErrorMessage } from "@/lib/safeErrorMessage";
import { supabase } from "@/lib/supabase/client";

/**
 * SECTION 3 — PUBLIC FEED HEADER + COMPOSE BAR (web twin of the native row).
 *
 *   head     "Public feed" (bold section title) · "Your feed ▾" on the right —
 *            a wired-nothing placeholder reserved for the feed-scope dropdown
 *   compose  one line: pencil glyph, "Share a thought anonymously...", and a
 *            circular brand-ramp send button. Submitting posts through the one
 *            route both clients share (`/api/coins/feed-post`), so the coin
 *            rule, the ban check and the moderation log stay server-side.
 */
const BODY_LIMIT = 280;

export default function PublicFeedComposeBar({
  onPosted,
}: {
  onPosted?: (post: FeedPost) => void;
}) {
  const { showToast } = useToast();
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);

  const submit = useCallback(async () => {
    const text = body.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        showToast("Login required", { variant: "error" });
        return;
      }
      const res = await fetch("/api/coins/feed-post", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${data.session.access_token}`,
        },
        body: JSON.stringify({
          message: text,
          topic: null,
          imagePath: null,
          imagePreview: null,
          imagePaths: [],
          imagePreviews: [],
          pollOptions: null,
          parentPostId: null,
          quotePostId: null,
          isAnonymous: true,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { post?: FeedPost; error?: string };
      if (!res.ok || !json.post) {
        /* The route's sentences are user-facing by design; the denylist
           helper keeps tooling text out of the toast, as everywhere else. */
        if (res.status === 403) {
          showToast("Your account can't post right now.", { variant: "error" });
        } else if (res.status === 429) {
          showToast("Slow down a moment — too many posts in a row.", { variant: "warning" });
        } else {
          showToast(safeErrorMessage(json.error), { variant: "error" });
        }
        return;
      }
      setBody("");
      onPosted?.(json.post);
      showToast("Whispered anonymously", { variant: "subtle" });
    } catch {
      showToast("Couldn't post that. Check your connection.", { variant: "error" });
    } finally {
      setSending(false);
    }
  }, [body, sending, onPosted, showToast]);

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <h2 className="min-w-0 flex-1 truncate text-[17px] font-extrabold tracking-[-0.01em] text-[var(--theme-text)]">
          Public feed
        </h2>
        {/* TODO(feed filters): this label becomes the feed-scope dropdown.
            Until then it is an intentional no-op — visibly inert, never
            removed, so the slot it reserves does not move. */}
        <button
          type="button"
          aria-label="Your feed — filtering coming soon"
          className="inline-flex min-h-11 items-center gap-1 px-1 text-[12.5px] font-bold text-[var(--theme-accent-purple)]"
        >
          Your feed <ChevronDown size={13} />
        </button>
      </div>

      <form
        className="mt-2.5 flex min-h-14 items-center gap-2 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-card)] px-2.5 py-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Pencil size={17} className="ml-1 shrink-0 text-[var(--theme-text-muted)]" aria-hidden />
        <input
          value={body}
          onChange={(event) => setBody(event.target.value)}
          maxLength={BODY_LIMIT}
          placeholder="Share a thought anonymously..."
          aria-label="Share a thought anonymously"
          className="min-h-11 min-w-0 flex-1 bg-transparent text-[13.5px] font-medium text-[var(--theme-text)] outline-none placeholder:text-[var(--theme-text-muted)]"
        />
        <button
          type="submit"
          disabled={sending || body.trim().length === 0}
          aria-label="Post anonymously"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[image:linear-gradient(135deg,var(--theme-accent-from),var(--theme-accent-to))] text-[var(--theme-accent-contrast)] transition hover:brightness-110 disabled:opacity-50"
        >
          <Send size={16} />
        </button>
      </form>
    </div>
  );
}
