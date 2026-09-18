"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  EyeOff,
  Loader2,
  MessageSquare,
} from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";
import { messagePreviewText } from "@/lib/messagePreview";
import VerifiedBadge from "@/components/verification/VerifiedBadge";

/* --------------------------------------------------------------------------
 * The inbox's desktop right pane: a live, read-only glance at the selected
 * conversation.
 *
 * WhatsApp Web's composition, adapted to Whisper's routes. The full chat page
 * (/chat/[id]) stays the place where a conversation is *worked* — sending,
 * calls, view-once reveals, reactions — and this pane is the place where one
 * is *chosen*: the last few exchanges rendered from the same
 * `direct_messages` table the chat reads (same RLS, no new endpoint), a live
 * INSERT subscription so a reply lands without a refresh, and one obvious
 * "Open conversation" action into the full page.
 *
 * View-once media is deliberately NOT revealed here. A one-time photo or
 * voice note renders as a sealed chip; opening it stays a deliberate act on
 * the chat page, exactly as the inbox list's preview text refuses to quote a
 * caption the recipient hasn't unlocked (see lib/messagePreview.ts).
 * ------------------------------------------------------------------------ */

type PreviewMessage = {
  id: string;
  sender_id: string;
  content: string | null;
  is_view_once: boolean;
  image_path: string | null;
  image_viewed_at: string | null;
  audio_path: string | null;
  audio_viewed_at: string | null;
  media_url: string | null;
  media_kind: string | null;
  created_at: string;
};

type InboxPreviewPaneProps = {
  conversationId: string;
  otherUserId: string;
  label: string;
  myId: string | null;
  online: boolean;
  verified: boolean;
};

const FETCH_LIMIT = 40;

/* Same collision-avoider the inbox page uses for its own channels: a realtime
   channel name that repeats across mounts makes Supabase dedupe events in
   ways that are impossible to reason about, so every subscription is unique. */
function uniqueChannelName(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function timeOf(iso: string) {
  const date = new Date(iso);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

export default function InboxPreviewPane({
  conversationId,
  otherUserId,
  label,
  myId,
  online,
  verified,
}: InboxPreviewPaneProps) {
  const [messages, setMessages] = useState<PreviewMessage[] | null>(null);
  const [error, setError] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);

  /* One fetch per selected conversation, then a realtime tail. The chat page
     owns the full lifecycle (read receipts per message, view-once reveals,
     media signing); this pane only reads what RLS already grants a
     participant, newest-last, capped. */
  useEffect(() => {
    let cancelled = false;

    async function load() {
      const { data, error: fetchError } = await supabase
        .from("direct_messages")
        .select(
          "id, sender_id, content, is_view_once, image_path, image_viewed_at, audio_path, audio_viewed_at, media_url, media_kind, created_at"
        )
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .limit(FETCH_LIMIT);

      if (cancelled) return;
      if (fetchError) {
        console.warn("Inbox preview fetch failed:", fetchError.message);
        setError(true);
        setMessages([]);
        return;
      }
      setMessages(((data ?? []) as PreviewMessage[]).slice().reverse());
    }

    void load();

    const channel = supabase
      .channel(uniqueChannelName(`inbox-preview-${conversationId}`))
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "direct_messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          if (cancelled) return;
          const row = payload.new as Partial<PreviewMessage>;
          if (!row?.id) return;
          setMessages((current) => {
            const base = current ?? [];
            if (base.some((m) => m.id === row.id)) return base;
            return [...base, row as PreviewMessage].slice(-FETCH_LIMIT);
          });
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [conversationId]);

  /* Keep the newest exchange in view as the pane loads or a reply lands. */
  useEffect(() => {
    const thread = threadRef.current;
    if (thread) thread.scrollTop = thread.scrollHeight;
  }, [messages]);

  return (
    <aside
      aria-label={`Preview of conversation with ${label}`}
      className="inbox-pane inbox-preview"
    >
      {/* ── Header ─────────────────────────────────────────────────── */}
      <div
        className="flex items-center gap-3 border-b px-5 py-4"
        style={{ borderColor: "var(--hairline)" }}
      >
        <div className="relative shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={generatedAvatarUrl(otherUserId)}
            alt=""
            className="h-11 w-11 rounded-full object-cover"
            style={{ border: "2px solid var(--theme-card)" }}
          />
          {online && (
            <span
              className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full bg-emerald-400"
              style={{ border: "2px solid var(--theme-card)" }}
              aria-label="Online"
            />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p
              className="truncate text-[15px] font-bold"
              style={{ color: "var(--theme-text)" }}
            >
              {label}
            </p>
            {verified && <VerifiedBadge size="compact" />}
          </div>
          <p
            className="truncate text-xs font-medium"
            style={{ color: online ? "var(--theme-success)" : "var(--theme-text-muted)" }}
          >
            {online ? "Online" : "Anonymous conversation"}
          </p>
        </div>
        <Link
          href={`/chat/${conversationId}`}
          className="inline-flex h-10 flex-none items-center gap-1.5 rounded-full px-4 text-[13px] font-bold"
          style={{
            color: "var(--theme-accent-contrast)",
            background:
              "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-purple))",
            boxShadow:
              "0 4px 18px color-mix(in srgb, var(--theme-accent-purple) 35%, transparent)",
          }}
        >
          Open
          <ArrowRight size={15} strokeWidth={2.4} aria-hidden />
        </Link>
      </div>

      {/* ── Thread ─────────────────────────────────────────────────── */}
      <div ref={threadRef} className="inbox-preview-thread px-5 py-4">
        {messages === null ? (
          <div className="flex h-full items-center justify-center gap-2" role="status">
            <Loader2 size={18} className="animate-spin" style={{ color: "var(--theme-text-muted)" }} />
            <span className="text-sm font-medium" style={{ color: "var(--theme-text-muted)" }}>
              Loading conversation...
            </span>
          </div>
        ) : error ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <MessageSquare size={22} style={{ color: "var(--theme-text-muted)" }} />
            <p className="text-sm font-semibold" style={{ color: "var(--theme-text-secondary)" }}>
              This preview couldn&apos;t load
            </p>
            <Link
              href={`/chat/${conversationId}`}
              className="text-sm font-bold"
              style={{ color: "var(--theme-accent-purple)" }}
            >
              Open the conversation instead
            </Link>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <MessageSquare size={22} style={{ color: "var(--theme-text-muted)" }} />
            <p className="text-sm font-semibold" style={{ color: "var(--theme-text-secondary)" }}>
              No messages yet
            </p>
            <p className="max-w-[36ch] text-xs" style={{ color: "var(--theme-text-muted)" }}>
              Say something anonymous — open the conversation to write the first whisper.
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {messages.map((message) => {
              const mine = Boolean(myId) && message.sender_id === myId;
              const sealed =
                message.is_view_once &&
                (Boolean(message.image_path) || Boolean(message.audio_path));
              return (
                <li
                  key={message.id}
                  className={`flex ${mine ? "justify-end" : "justify-start"}`}
                >
                  <div className={`inbox-bubble ${mine ? "inbox-bubble-out" : "inbox-bubble-in"}`}>
                    {sealed ? (
                      /* A view-once photo or voice note stays sealed in the
                         preview: revealing it is the chat page's job, on a
                         deliberate tap, with the view-receipt machinery that
                         lives there. */
                      <span
                        className="inline-flex items-center gap-1.5 font-semibold"
                        style={{ color: "var(--theme-text-secondary)" }}
                      >
                        <EyeOff size={13} aria-hidden />
                        {messagePreviewText(message, { mediaOnly: true, fallback: "One-time message" })}
                        {" — open to view"}
                      </span>
                    ) : message.content ? (
                      <span className="whitespace-pre-wrap break-words">{message.content}</span>
                    ) : (
                      <span
                        className="inline-flex items-center gap-1.5 font-semibold"
                        style={{ color: "var(--theme-text-secondary)" }}
                      >
                        {/* Media the viewer has already spent, or a sticker/GIF:
                            the shared preview labeler names it exactly the way
                            the list row does. */}
                        {messagePreviewText(message, { fallback: "Message" })}
                      </span>
                    )}
                    <span
                      className={`inbox-bubble-meta mt-1 block ${mine ? "text-right" : "text-left"}`}
                    >
                      {timeOf(message.created_at)}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* ── Footer ─────────────────────────────────────────────────── */}
      <div
        className="border-t px-5 py-3.5"
        style={{ borderColor: "var(--hairline)" }}
      >
        <Link
          href={`/chat/${conversationId}`}
          className="glass-button flex w-full items-center justify-center gap-2 rounded-2xl py-3 text-sm font-bold"
          style={{ color: "var(--theme-text)" }}
        >
          Open full conversation
          <ArrowRight size={15} strokeWidth={2.4} aria-hidden />
        </Link>
      </div>
    </aside>
  );
}
