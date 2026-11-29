import { withAccountDb } from "./database";
import { patchOutboxEntry } from "../outbox";
import { recordOutgoingReceipt } from "./outboxStore";
import {
  sendMessage,
  sendVoiceNote,
  sendPhotoMessage,
  sendMediaMessage,
} from "../dms";
import { supabase, authRequest } from "../supabase";
import type { OutboxEntry } from "../outbox";
import { localAccount, assertLocalAccount } from "./account";
import { releaseStaging } from "./media";
import { saveTranscript, readStoredMessages } from "../messageStore";
import { publishCommittedMessage } from "../inboxLive";
import type { DirectMessage } from "../types";
export async function sendQueuedEntry(
  entry: OutboxEntry
): Promise<
  | { ok: true; message: DirectMessage }
  | { ok: false; error: string; retryable?: boolean }
> {
  if (localAccount() !== entry.senderId)
    return { ok: false, error: "The account for this message is not active." };
  const session = await authRequest("outbox session", () =>
    supabase.auth.getSession()
  );
  assertLocalAccount(entry.senderId);
  if (!session.data.session || session.data.session.user.id !== entry.senderId)
    return { ok: false, error: "Sign in again to send your saved messages." };
  let result:
    | { ok: true; message: DirectMessage | null }
    | { ok: false; error: string };
  if (entry.kind === "voice" && entry.recording)
    result = await sendVoiceNote({
      conversationId: entry.conversationId,
      recording: entry.recording,
      beforeCommit:
        entry.recording.viewOnce !== false
          ? async () => {
              if (entry.voiceCommitAttempted)
                throw new Error(
                  "Delivery confirmation is pending. This recording will not be charged again."
                );
              if (
                !(await patchOutboxEntry(entry.id, {
                  voiceCommitAttempted: true,
                }))
              )
                throw new Error("This saved message is no longer queued.");
              entry.voiceCommitAttempted = true;
            }
          : undefined,
      onDefinitiveRefusal: async () => {
        if (entry.voiceCommitAttempted) {
          await patchOutboxEntry(entry.id, { voiceCommitAttempted: false });
          entry.voiceCommitAttempted = false;
        }
      },
      caption: entry.content,
      replyToId: entry.replyToId,
      senderId: entry.senderId,
      storagePath: `${entry.conversationId}/${entry.id.replace(
        /[^a-z0-9-]/gi,
        ""
      )}.${entry.recording.extension}`,
    });
  else if (entry.kind === "photo" && entry.image)
    result = await sendPhotoMessage({
      conversationId: entry.conversationId,
      senderId: entry.senderId,
      image: entry.image,
      accessToken: session.data.session.access_token,
      caption: entry.content,
      replyToId: entry.replyToId,
      quality: entry.quality,
      clientId: entry.id,
      uploadedAsset: entry.uploadedPhoto,
      onUploaded: async (asset) => {
        entry.uploadedPhoto = asset;
        await patchOutboxEntry(entry.id, { uploadedPhoto: asset });
      },
    });
  else if (entry.kind === "sticker" && entry.mediaUrl)
    result = await sendMediaMessage({
      conversationId: entry.conversationId,
      senderId: entry.senderId,
      kind: "sticker",
      url: entry.mediaUrl,
      width: entry.mediaWidth,
      height: entry.mediaHeight,
      replyToId: entry.replyToId,
      clientId: entry.id,
    });
  else if (entry.kind === "reaction") {
    const request = entry.emoji
      ? supabase.from("message_reactions").upsert(
          {
            message_id: entry.targetId,
            user_id: entry.senderId,
            emoji: entry.emoji,
          },
          { onConflict: "message_id,user_id" }
        )
      : supabase
          .from("message_reactions")
          .delete()
          .eq("message_id", entry.targetId!)
          .eq("user_id", entry.senderId);
    const { error } = await request;
    if (error) return { ok: false, error: error.message };
    await withAccountDb(entry.senderId, async (db) => {
      if (entry.emoji)
        await db.runAsync(
          "INSERT OR REPLACE INTO reactions(message_id,user_id,emoji,created_at) VALUES(?,?,?,?)",
          [
            entry.targetId!,
            entry.senderId,
            entry.emoji,
            new Date().toISOString(),
          ]
        );
      else
        await db.runAsync(
          "DELETE FROM reactions WHERE message_id=? AND user_id=?",
          [entry.targetId!, entry.senderId]
        );
    });
    return { ok: true, message: { id: entry.targetId! } as DirectMessage };
  } else if (entry.kind === "whisper-read") {
    const { error } = await supabase
      .from("messages")
      .update({ is_read: true })
      .eq("id", entry.targetId!)
      .eq("recipient_id", entry.senderId);
    if (error) return { ok: false, error: error.message };
    return { ok: true, message: { id: entry.targetId! } as DirectMessage };
  } else if (entry.kind === "read") {
    const { error } = await supabase
      .from("direct_messages")
      .update({
        read_at: new Date(entry.createdAt).toISOString(),
        delivered_at: new Date(entry.createdAt).toISOString(),
      })
      .eq("conversation_id", entry.conversationId)
      .neq("sender_id", entry.senderId)
      .is("read_at", null);
    if (error) return { ok: false, error: error.message };
    return { ok: true, message: { id: entry.id } as DirectMessage };
  } else
    result = await sendMessage({
      conversationId: entry.conversationId,
      senderId: entry.senderId,
      content: entry.content,
      replyToId: entry.replyToId,
      clientId: entry.id,
    });
  if (!result.ok)
    return entry.voiceCommitAttempted
      ? {
          ok: false,
          retryable: false,
          error:
            "Delivery confirmation is pending. This recording will not be charged again. Reopen the conversation when connected to check delivery.",
        }
      : result;
  if (!result.message)
    return {
      ok: false,
      error:
        "Message delivery was not confirmed. Retry with the same saved message.",
      retryable: !entry.voiceCommitAttempted,
    };
  assertLocalAccount(entry.senderId);
  result.message = {
    ...result.message,
    client_id: result.message.client_id ?? entry.id,
  };
  await saveTranscript(entry.senderId, entry.conversationId, [result.message]);
  result.message =
    (
      await readStoredMessages(entry.senderId, entry.conversationId, [
        result.message.id,
      ])
    )[0] ?? result.message;
  publishCommittedMessage(entry.senderId, result.message);
  await recordOutgoingReceipt(entry.senderId, entry.id, result.message.id);
  if (entry.stagingId) {
    await releaseStaging(
      entry.senderId,
      entry.stagingId,
      entry.kind === "voice" && entry.recording?.viewOnce === false
        ? {
            id: `voice:${result.message.id}`,
            messageId: result.message.id,
            conversationId: entry.conversationId,
            kind: "voice",
          }
        : undefined
    ).catch(() => {});
  }
  return { ok: true, message: result.message };
}
