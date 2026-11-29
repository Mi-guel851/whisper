import type { OutboxEntry } from "../outbox";
import type { DirectMessage } from "../types";
export function pendingMessage(entry: OutboxEntry): DirectMessage {
  return {
    id: `pending-${entry.id}`,
    client_id: entry.id,
    send_state: entry.error ? "failed" : "sending",
    conversation_id: entry.conversationId,
    sender_id: entry.senderId,
    content: entry.content || null,
    created_at: new Date(entry.createdAt).toISOString(),
    is_view_once:
      entry.kind === "voice"
        ? entry.recording?.viewOnce !== false
        : entry.kind === "photo"
        ? true
        : null,
    image_path: null,
    image_viewed_at: null,
    audio_path: entry.kind === "voice" ? "local-optimistic" : null,
    audio_viewed_at: null,
    audio_duration_ms: entry.recording?.durationMs ?? null,
    audio_waveform: entry.recording?.waveform ?? null,
    audio_mime: entry.recording?.mimeType ?? null,
    media_url:
      entry.recording?.uri ?? entry.image?.uri ?? entry.mediaUrl ?? null,
    media_kind:
      entry.kind === "voice"
        ? "sending-voice"
        : entry.kind === "photo"
        ? "sending-view-once"
        : entry.kind === "sticker"
        ? "sticker"
        : null,
    media_width: entry.mediaWidth ?? null,
    media_height: entry.mediaHeight ?? null,
    delivered_at: null,
    read_at: null,
    reply_to_id: entry.replyToId,
  };
}
