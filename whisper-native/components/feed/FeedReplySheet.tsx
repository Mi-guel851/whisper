import React from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { Sheet } from "@/components/Sheet";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useStyles } from "@/lib/theme";
import { COLORS } from "@/lib/theme";
import { ensureAnonNames, useAnonName } from "@/lib/identity";
import type { FeedPost } from "@/lib/types";

/**
 * THE REPLY CARD, NATIVE — the web's twin (2026-12-29).
 *
 * Tapping the reply icon used to push `/whisper-detail`: a whole screen for one
 * answer, and the timeline behind it lost. This is Facebook's gesture instead —
 * the whisper, its replies and a composer in a sheet over the feed — built on
 * the app's own `Sheet` so the handle, the keyboard lift, the spring and the
 * backdrop are the ones every other sheet already uses.
 *
 * Replies inside the sheet are compact rows, not cards: a card carries an action
 * bar, an analytics surface and its own engagement state, and nesting dozens of
 * them in a sheet is how a comment view becomes heavier than the feed it covers.
 * Tapping a row opens its conversation; the composer at the bottom keeps the
 * identity toggle, so replying here and replying inline are the same act.
 */

type FeedReplySheetProps = {
  post: FeedPost | null;
  /** Replies, already flattened by the screen (top level first). */
  replies: FeedPost[];
  loading: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
  draft: string;
  sending: boolean;
  isAnonymous: boolean;
  onDraftChange: (text: string) => void;
  onToggleIdentity: () => void;
  onSend: () => void;
  onOpenThread: () => void;
  onClose: () => void;
};

/** The anonymous handle a row is drawn under — the same one the timeline shows. */
function useRowName(post: FeedPost): string {
  const handle = useAnonName(post.author_id);
  if (post.is_anonymous === false) {
    return post.author_display_name?.trim() || post.author_username || handle;
  }
  return handle;
}

function ReplyRow({ reply, styles }: { reply: FeedPost; styles: ReturnType<typeof makeStyles> }) {
  const name = useRowName(reply);
  return (
    <View style={styles.reply}>
      <View style={styles.rowHeader}>
        <Text style={styles.author} numberOfLines={1}>{name}</Text>
        <Text style={styles.meta}>{when(reply.created_at)}</Text>
      </View>
      <Text style={styles.body}>{reply.body}</Text>
    </View>
  );
}

function when(iso?: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function FeedReplySheet({
  post,
  replies,
  loading,
  hasMore,
  onLoadMore,
  draft,
  sending,
  isAnonymous,
  onDraftChange,
  onToggleIdentity,
  onSend,
  onOpenThread,
  onClose,
}: FeedReplySheetProps) {
  const styles = useStyles(makeStyles);
  const rootName = useRowName(post ?? ({ author_id: "", body: "" } as FeedPost));

  /* One batched name read for every author in the sheet, the same cache the
     timeline fills — an anonymous handle must not change between the card and
     the conversation it opens. */
  React.useEffect(() => {
    if (!post) return;
    void ensureAnonNames([post.author_id, ...replies.map((reply) => reply.author_id)]);
  }, [post, replies]);
  const canSend = draft.trim().length > 0 && !sending;

  return (
    <Sheet
      visible={Boolean(post)}
      onClose={onClose}
      title="Replies"
      subtitle={post ? `Reply to ${rootName}` : undefined}
      showHandle
      scroll
      variant="sheet"
      footer={
        post ? (
          <View style={styles.composer}>
            <Pressable
              accessibilityRole="switch"
              accessibilityLabel="Show my public @username on this reply"
              accessibilityState={{ checked: !isAnonymous }}
              onPress={onToggleIdentity}
              style={styles.identity}
            >
              <Ionicons
                name={isAnonymous ? "eye-off-outline" : "person-circle-outline"}
                size={13}
                color={isAnonymous ? COLORS.cyan : COLORS.purple}
              />
              <Text style={styles.identityText}>{isAnonymous ? "Anonymous" : "@Username"}</Text>
            </Pressable>
            <View style={styles.composerRow}>
              <TextInput
                value={draft}
                onChangeText={onDraftChange}
                placeholder="Write a reply…"
                placeholderTextColor={COLORS.muted}
                multiline
                maxLength={280}
                style={styles.input}
                accessibilityLabel="Write a reply"
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Send reply"
                accessibilityState={{ disabled: !canSend }}
                disabled={!canSend}
                onPress={onSend}
                style={[styles.send, !canSend && styles.sendDisabled]}
              >
                <Ionicons name="send" size={15} color={canSend ? COLORS.text : COLORS.muted} />
              </Pressable>
            </View>
          </View>
        ) : null
      }
    >
      {post ? (
        <View>
          {/* The whisper being answered: quoted, not re-rendered. */}
          <View style={styles.quoted}>
            <View style={styles.rowHeader}>
              <Text style={styles.author} numberOfLines={1}>{rootName}</Text>
              <Text style={styles.meta}>{when(post.created_at)}</Text>
            </View>
            <Text style={styles.body}>{post.body}</Text>
            <Pressable accessibilityRole="button" onPress={onOpenThread} style={styles.link}>
              <Text style={styles.linkText}>Open full conversation</Text>
            </Pressable>
          </View>

          <View style={styles.list}>
            {loading && !replies.length ? (
              <Text style={styles.empty} accessibilityLabel="Loading replies">Loading replies…</Text>
            ) : null}

            {!loading && !replies.length ? (
              <Text style={styles.empty}>
                No replies yet. Yours would be the first — nothing about you travels with it.
              </Text>
            ) : null}

            {replies.map((reply) => <ReplyRow key={reply.id} reply={reply} styles={styles} />)}

            {hasMore ? (
              <Pressable accessibilityRole="button" onPress={onLoadMore} style={styles.more} disabled={loading}>
                <Text style={styles.moreText}>{loading ? "Loading…" : "Show more replies"}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
    </Sheet>
  );
}

/* A factory so the sheet repaints with the palette
   (tests/theme-live-updates.test.mjs); no control shadow
   (tests/native-flat-controls.test.mjs). */
const makeStyles = () =>
  StyleSheet.create({
    quoted: {
      padding: 12,
      borderRadius: 16,
      backgroundColor: "rgba(255,255,255,0.04)",
      borderLeftWidth: 2,
      borderLeftColor: COLORS.purple,
    },
    rowHeader: { flexDirection: "row", alignItems: "baseline", gap: 6, marginBottom: 3 },
    author: { color: COLORS.text, fontSize: 13, fontWeight: "700", flexShrink: 1 },
    meta: { color: COLORS.muted, fontSize: 11, fontWeight: "600" },
    body: { color: COLORS.text, fontSize: 14, lineHeight: 20 },
    link: { marginTop: 6, alignSelf: "flex-start" },
    linkText: { color: COLORS.cyan, fontSize: 11.5, fontWeight: "700" },
    list: { marginTop: 12, gap: 12 },
    reply: { paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: COLORS.border },
    empty: { color: COLORS.muted, fontSize: 13, lineHeight: 19, textAlign: "center", paddingVertical: 18 },
    more: { alignSelf: "center", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, borderColor: COLORS.border },
    moreText: { color: COLORS.text, fontSize: 12, fontWeight: "700" },
    composer: { gap: 8 },
    identity: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start" },
    identityText: { color: COLORS.muted, fontSize: 11, fontWeight: "700" },
    composerRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
    input: {
      flex: 1,
      minHeight: 38,
      maxHeight: 110,
      paddingHorizontal: 12,
      paddingTop: 9,
      paddingBottom: 9,
      borderRadius: 16,
      backgroundColor: "rgba(255,255,255,0.06)",
      color: COLORS.text,
      fontSize: 14,
    },
    send: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.cyanSoft },
    sendDisabled: { backgroundColor: "rgba(255,255,255,0.06)" },
  });
