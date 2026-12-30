import { messagePreviewText, type PreviewableMessage } from "./messagePreview";

export type InboxReaction = {
  conversation_id: string;
  message_id: string;
  user_id: string;
  emoji: string;
  created_at: string;
  message: PreviewableMessage & { sender_id: string };
};
export type InboxPreview = PreviewableMessage & {
  created_at?: string | null;
  sender_id?: string | null;
  inbox_reaction?: InboxReaction;
};
const stamp = (value: string | null | undefined) => {
  const n = Date.parse(value ?? ""); return Number.isFinite(n) ? n : 0;
};
export function latestInboxReaction(message: InboxPreview | null | undefined) {
  const r = message?.inbox_reaction;
  return r && r.emoji.trim() && stamp(r.created_at) > stamp(message?.created_at) ? r : null;
}
export function inboxActivityAt(message: InboxPreview | null | undefined, fallback: string | null = null) {
  return latestInboxReaction(message)?.created_at ?? message?.created_at ?? fallback;
}
const compact = (text: string) => text.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
function summary(message: PreviewableMessage) {
  const protectedMedia = Boolean(message.is_view_once);
  const text = compact(messagePreviewText(message, { mediaOnly: protectedMedia, fallback: "Message" }));
  if (protectedMedia || !message.content?.trim()) return text;
  if (message.media_kind === "sticker") return "💟 Sticker";
  if (message.media_kind === "gif") return `🎞️ ${text}`;
  if (message.audio_path || message.audio_viewed_at) return `🎙️ ${text}`;
  if (message.image_path || message.image_viewed_at) return `📷 ${text}`;
  return text;
}

/** Same labels on both clients. View-once captions are never quoted here. */
export function inboxPreviewText(message: InboxPreview | null | undefined, viewerId: string, peerName: string) {
  if (!message) return "No messages yet";
  const reaction = latestInboxReaction(message);
  if (reaction) {
    const actor = reaction.user_id === viewerId ? "You" : peerName;
    const target = reaction.message.sender_id === viewerId ? "your message" :
      reaction.user_id === viewerId ? `${peerName}'s message` : "their message";
    const quote = summary(reaction.message);
    return `${actor} reacted ${reaction.emoji} to ${target}: “${quote}”`;
  }
  const text = summary(message);
  return message.sender_id === viewerId ? `You: ${text}` : text;
}

type RpcResult = { data: unknown; error: unknown };
type RpcRequest = PromiseLike<RpcResult> & { abortSignal?: (signal: AbortSignal) => PromiseLike<RpcResult> };
type RpcClient = { rpc: (name: "inbox_reaction_previews", args: { p_conversation_ids: string[] }) => RpcRequest };
/** One exact bounded query, not a request per chat/message. Old servers keep
 * displaying ordinary message previews until the migration is deployed. */
export async function fetchInboxReactions(client: RpcClient, ids: string[]): Promise<Record<string, InboxReaction>> {
  if (!ids.length) return {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const allowed = new Set(ids.slice(0, 300));
    const abort = new AbortController();
    const request = client.rpc("inbox_reaction_previews", { p_conversation_ids: [...allowed] });
    const { data, error } = await Promise.race([
      request.abortSignal?.(abort.signal) ?? request,
      new Promise<RpcResult>(resolve => { timer = setTimeout(() => { abort.abort(); resolve({ data: null, error: true }); }, 1500); }),
    ]);
    if (error || !Array.isArray(data)) return {};
    const result: Record<string, InboxReaction> = {};
    for (const value of data) {
      const r = value as InboxReaction;
      if (!r || !allowed.has(r.conversation_id) || typeof r.user_id !== "string" ||
          typeof r.message_id !== "string" || typeof r.emoji !== "string" || !r.emoji.trim() || r.emoji.length > 64 ||
          !stamp(r.created_at) || typeof r.message?.sender_id !== "string") continue;
      if (!result[r.conversation_id] || stamp(r.created_at) > stamp(result[r.conversation_id].created_at)) result[r.conversation_id] = r;
    }
    return result;
  } catch { return {}; }
  finally { if (timer) clearTimeout(timer); }
}
/** Preserve real message identity and receipts. A reaction is never a fake DM
 * or an unread message; removal restores the ordinary preview automatically. */
export function attachInboxReactions<T extends InboxPreview>(previews: Record<string, T>, reactions: Record<string, InboxReaction>): Record<string, T> {
  let changed = false;
  const entries = Object.entries(previews).map(([id, message]) => {
    const previous = (message as InboxPreview).inbox_reaction;
    const next = reactions[id];
    /* Preserve object identity when the reaction is unchanged: minting a new
       preview object for EVERY conversation on each reaction refresh defeats
       row memoisation and re-renders the whole mounted inbox for one emoji. */
    const same = (!previous && !next) || (previous && next &&
      previous.conversation_id === next.conversation_id &&
      previous.message_id === next.message_id &&
      previous.user_id === next.user_id &&
      previous.emoji === next.emoji &&
      previous.created_at === next.created_at);
    if (same) return [id, message] as const;
    changed = true;
    const { inbox_reaction: _previous, ...rest } = message;
    return [id, next ? { ...rest, inbox_reaction: next } : rest] as const;
  });
  return (changed ? Object.fromEntries(entries) : previews) as Record<string, T>;
}

/** Bursts share one read; an event during that read invalidates its answer and
 * schedules one follow-up. Disposal prevents late account/route writes. */
export function createInboxReactionRefresh(read: () => Promise<Record<string, InboxReaction>>, apply: (rows: Record<string, InboxReaction>) => void) {
  let disposed = false, running = false, revision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refresh = () => {
    if (disposed) return;
    revision++;
    schedule();
  };
  const schedule = () => {
    if (disposed || running || timer) return;
    timer = setTimeout(() => {
      timer = undefined; running = true;
      const started = revision;
      void Promise.resolve().then(read).then(rows => {
        if (!disposed && revision === started) apply(rows);
      }).catch(() => {}).finally(() => {
        running = false;
        if (!disposed && revision !== started) schedule();
      });
    }, 80);
  };
  return { refresh, dispose: () => { disposed = true; if (timer) clearTimeout(timer); } };
}
