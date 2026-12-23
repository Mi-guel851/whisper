"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  EyeOff,
  Loader2,
  MessageSquare,
  Send,
} from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";
import { messagePreviewText } from "@/lib/messagePreview";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import ChatSkeleton from "@/components/chat/ChatSkeleton";

/* --------------------------------------------------------------------------
 * The inbox's desktop right pane: the live conversation itself.
 *
 * WhatsApp Web's composition, adapted to Whisper's routes. Selecting a row
 * puts the thread here — real rows from `direct_messages` (same RLS, no new
 * endpoint), a realtime INSERT tail so replies land without a refresh, and a
 * composer to answer from the other side. The full chat page (/chat/[id])
 * stays the place where a conversation is *worked* — calls, stickers, GIFs,
 * view-once reveals, reactions, replies-with-quote — and the header's Open
 * button is the one click away for all of that. The composer here covers the
 * 90% case: read the thread, type the reply, send.
 *
 * View-once media is deliberately NOT revealed here. A one-time photo or
 * voice note renders as a sealed chip that links into the chat page, where
 * opening it is a deliberate act with the view-receipt machinery behind it —
 * exactly as the inbox list's preview text refuses to quote a caption the
 * recipient hasn't unlocked (see lib/messagePreview.ts).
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
  /** Client-only: an echo of our own optimistic bubble. */
  pending?: boolean;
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
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  /* One fetch per selected conversation, then a realtime tail. The chat page
     owns the full lifecycle (read receipts per message, view-once reveals,
     media signing); this pane reads what RLS already grants a participant,
     newest-last, capped — and lets the participant write text back. */
  useEffect(() => {
    let cancelled = false;

    async function load() {
      /* A fresh conversation starts with an empty, unfired draft — reset here
         rather than in the effect body so the draft never races the fetch. */
      setDraft("");
      setSendError(null);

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
            /* The composer appends its own optimistic bubble; the server echo
               of that same text replaces it instead of doubling it. */
            if (row.sender_id === myId && row.content) {
              const idx = base.findIndex(
                (m) => m.pending && m.sender_id === myId && m.content === row.content
              );
              if (idx !== -1) {
                const next = base.slice();
                next[idx] = row as PreviewMessage;
                return next.slice(-FETCH_LIMIT);
              }
            }
            return [...base, row as PreviewMessage].slice(-FETCH_LIMIT);
          });
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [conversationId, myId]);

  /* Keep the newest exchange in view as the pane loads or a reply lands. */
  useEffect(() => {
    const thread = threadRef.current;
    if (thread) thread.scrollTop = thread.scrollHeight;
  }, [messages]);

  /* Selecting a chat on desktop is the moment the keyboard should be ready —
     same as WhatsApp Web focusing the composer. */
  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, [conversationId]);

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || sending || !myId) return;
    setSending(true);
    setSendError(null);

    /* Optimistic bubble first: the echo of the server row replaces it (see
       the realtime handler), so the thread never waits on the round trip. */
    const tempId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setMessages((current) => [
      ...(current ?? []),
      {
        id: tempId,
        sender_id: myId,
        content: text,
        is_view_once: false,
        image_path: null,
        image_viewed_at: null,
        audio_path: null,
        audio_viewed_at: null,
        media_url: null,
        media_kind: null,
        created_at: new Date().toISOString(),
        pending: true,
      },
    ]);
    setDraft("");

    const { data, error: insertError } = await supabase
      .from("direct_messages")
      .insert({
        conversation_id: conversationId,
        sender_id: myId,
        content: text,
      })
      .select(
        "id, sender_id, content, is_view_once, image_path, image_viewed_at, audio_path, audio_viewed_at, media_url, media_kind, created_at"
      )
      .single();

    setSending(false);

    if (insertError) {
      /* Roll the optimistic bubble back so a failed send never lingers as a
         lie in the thread; the draft returns so the text isn't lost. */
      setMessages((current) => (current ?? []).filter((m) => m.id !== tempId));
      setDraft(text);
      /* The insert policy (202609190005) refuses beyond the free-message cap
         when the chat is not unlocked, and refuses entirely while a friend
         request is unaccepted — both arrive as RLS violations. Name them and
         send the user to the page that can actually resolve it, rather than
         quoting a policy id at them. */
      const policyText = (insertError.message ?? "").toLowerCase();
      if (policyText.includes("row-level security") || policyText.includes("violates")) {
        setSendError("This chat needs the full conversation to continue — free messages may be used up, or a friend request is waiting.");
      } else {
        setSendError(insertError.message || "Couldn't send that message.");
      }
      return;
    }

    if (data) {
      setMessages((current) => {
        const base = (current ?? []).filter((m) => m.id !== tempId);
        if (base.some((m) => m.id === (data as PreviewMessage).id)) return base;
        return [...base, data as PreviewMessage].slice(-FETCH_LIMIT);
      });
    }
  };

  const autoGrow = () => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  };

  return (
    <aside
      aria-label={`Conversation with ${label}`}
      className="inbox-pane inbox-preview"
    >
      {/* ── Header ─────────────────────────────────────────────────── */}
      <div
        className="flex items-center gap-3 border-b px-5 py-3.5"
        style={{ borderColor: "var(--hairline)" }}
      >
        <span className="inbox-preview-avatar" aria-hidden="true">
          <span className="inbox-preview-avatar-face">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={generatedAvatarUrl(otherUserId)} alt="" />
          </span>
          {online && <span className="inbox-preview-avatar-presence" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p
              className="truncate text-[15px] font-bold"
              style={{ color: "var(--theme-text)" }}
            >
              {label}
            </p>
            {verified && <VerifiedBadge size="compact" userId={otherUserId} />}
          </div>
          <p
            className="truncate text-xs font-medium"
            style={{ color: online ? "var(--theme-success)" : "var(--theme-text-muted)" }}
          >
            {online ? "Online" : "Anonymous conversation"}
          </p>
        </div>
        {/* The full page still owns calls, media, reactions and view-once
            reveals — this button is how the pane hands off to it. */}
        <Link
          href={`/chat/${conversationId}`}
          className="inline-flex h-10 flex-none items-center gap-1.5 rounded-full px-4 text-[13px] font-bold"
          style={{
            color: "var(--profile-brand-ink)",
            background:
              "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-purple))",
            boxShadow: "var(--elev-1)",
          }}
        >
          Full chat
          <ArrowRight size={15} strokeWidth={2.4} aria-hidden />
        </Link>
      </div>

      {/* ── Thread ─────────────────────────────────────────────────── */}
      <div ref={threadRef} className="inbox-preview-thread chat-canvas px-5 py-4">
        {messages === null ? (
          /* The thread's own skeleton (the same bubbles the full chat page
             shows), in the thread's place — the pane's header and composer
             stay put while the rows settle into it. `role="status"` keeps
             the wait announced; the bubbles themselves are aria-hidden. */
          <div role="status" aria-label="Loading conversation">
            <ChatSkeleton />
          </div>
        ) : error ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <MessageSquare size={22} style={{ color: "var(--theme-text-muted)" }} />
            <p className="text-sm font-semibold" style={{ color: "var(--theme-text-secondary)" }}>
              This conversation couldn&apos;t load
            </p>
            <Link
              href={`/chat/${conversationId}`}
              className="text-sm font-bold"
              style={{ color: "var(--theme-accent-purple)" }}
            >
              Open the full chat instead
            </Link>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <MessageSquare size={22} style={{ color: "var(--theme-text-muted)" }} />
            <p className="text-sm font-semibold" style={{ color: "var(--theme-text-secondary)" }}>
              No messages yet
            </p>
            <p className="max-w-[36ch] text-xs" style={{ color: "var(--theme-text-muted)" }}>
              Say something anonymous — the first whisper can go out from right here.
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
                  <div
                    className={`inbox-bubble ${mine ? "inbox-bubble-out" : "inbox-bubble-in"} ${
                      message.pending ? "opacity-70" : ""
                    }`}
                  >
                    {sealed ? (
                      /* A view-once photo or voice note stays sealed in the
                         pane: revealing it is the chat page's job, on a
                         deliberate tap, with the view-receipt machinery that
                         lives there. The chip is that tap. */
                      <Link
                        href={`/chat/${conversationId}`}
                        className="inline-flex items-center gap-1.5 font-semibold underline-offset-2 hover:underline"
                        style={{ color: "var(--theme-text-secondary)" }}
                      >
                        <EyeOff size={13} aria-hidden />
                        {messagePreviewText(message, { mediaOnly: true, fallback: "One-time message" })}
                        {" — open to view"}
                      </Link>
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

      {/* ── Composer ───────────────────────────────────────────────── */}
      {/* The pane used to end in an "Open full conversation" link, which made
          desktop reading one-way: you could see the reply but not answer it.
          This is the answer half — Enter sends, Shift+Enter breaks a line,
          exactly the chat page's contract for plain text. Richer tools stay
          one click away in the header. */}
      <div className="inbox-composer">
        {sendError && (
          <p
            role="alert"
            className="flex w-full flex-wrap items-center justify-center gap-x-2 text-center text-[12px] font-semibold"
            style={{ color: "var(--theme-error)" }}
          >
            {sendError}
            <Link
              href={`/chat/${conversationId}`}
              className="underline underline-offset-2"
              style={{ color: "var(--theme-accent-purple)" }}
            >
              Open full chat
            </Link>
          </p>
        )}
        <textarea
          ref={inputRef}
          rows={1}
          value={draft}
          disabled={!myId}
          onChange={(event) => {
            setDraft(event.target.value);
            autoGrow();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void handleSend();
            }
          }}
          placeholder={`Message ${label} anonymously...`}
          aria-label="Type a message"
          className="inbox-composer-input"
        />
        <button
          type="button"
          onClick={() => void handleSend()}
          disabled={!draft.trim() || sending || !myId}
          aria-label="Send message"
          className="inbox-composer-send"
        >
          {sending ? (
            <Loader2 size={17} className="animate-spin" aria-hidden />
          ) : (
            <Send size={17} strokeWidth={2.2} aria-hidden />
          )}
        </button>
      </div>
    </aside>
  );
}
