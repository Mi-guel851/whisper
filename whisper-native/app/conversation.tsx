import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { BlurView } from "expo-blur";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, { FadeInDown, FadeInUp, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Avatar } from "@/components/Avatar";
import ChatDoodleBackground from "@/components/ChatDoodleBackground";
import { IconButton } from "@/components/GradientButton";
import { LoadingScreen } from "@/components/Screen";
import { ConfirmSheet, Sheet, SheetRow } from "@/components/Sheet";
import { VoiceNotePlayer } from "@/components/VoiceNotePlayer";
import { VoiceRecorderPanel } from "@/components/VoiceRecorderPanel";
import { refreshBadges } from "@/lib/badges";
import { SEND_IMAGE_COST, SEND_VOICE_COST, UNLOCK_CHAT_COST, fetchWallet } from "@/lib/coins";
import {
  areFriends,
  claimAudio,
  claimPhoto,
  fetchConversation,
  fetchMessages,
  isChatUnlocked,
  markDelivered,
  markRead,
  otherParticipant,
  sendMessage,
  sendPhotoMessage,
  sendVoiceNote,
  stampConversationRead,
  unlockChat,
} from "@/lib/dms";
import { clockTime, dayDivider } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { useAnonName } from "@/lib/identity";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { COLORS, RADIUS, useStyles, GRADIENT_COLORS, SPRINGS } from "@/lib/theme";
import { supabase } from "@/lib/supabase";
import { useVoiceRecorder } from "@/lib/useVoiceRecorder";
import type { ConversationRow, DirectMessage } from "@/lib/types";

/**
 * WHISPER NATIVE 3.0 — Conversation Premium Rebuild
 * Premium chat UI with glass bubbles, gradient sent messages, and doodle background.
 */

export default function Conversation() {
  const styles = useStyles(makeStyles);
  const params = useLocalSearchParams() as { conversationId?: string; otherId?: string };
  const conversationId = params.conversationId || "";
  const otherIdParam = params.otherId || "";

  const insets = useSafeAreaInsets();
  const { userId, session } = useSession();
  const { showToast } = useToast();

  const [conversation, setConversation] = useState<ConversationRow | null>(null);
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState("");
  const [locked, setLocked] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);
  const [otherTyping, setOtherTyping] = useState(false);
  const [claiming, setClaiming] = useState<Record<string, boolean>>({});

  const listRef = useRef<FlatList>(null);
  const recorder = useVoiceRecorder();

  const otherId = useMemo(() => (conversation && userId ? otherParticipant(conversation, userId) : otherIdParam), [conversation, otherIdParam, userId]);
  const name = useAnonName(otherId);

  const load = useCallback(async () => {
    if (!userId || !conversationId) return;
    const [row, transcript, friends, unlocked, wallet] = await Promise.all([
      fetchConversation(conversationId),
      fetchMessages(conversationId),
      areFriends(userId, otherId),
      isChatUnlocked(conversationId, userId),
      fetchWallet(userId),
    ]);
    setConversation(row); setMessages(transcript); setLocked(!unlocked && !friends); setBalance(wallet?.balance ?? 0); setLoading(false);
    const incomingIds = transcript.filter((m) => m.sender_id !== userId && !m.delivered_at).map((m) => m.id);
    if (incomingIds.length > 0) void markDelivered(incomingIds);
  }, [conversationId, otherId, userId]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!userId || !conversationId) return;
    const channel = supabase.channel(`chat-${conversationId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "direct_messages", filter: `conversation_id=eq.${conversationId}` }, (payload) => {
        if (payload.eventType === "INSERT") {
          const incoming = payload.new as DirectMessage;
          setMessages((cur) => cur.some((m) => m.id === incoming.id) ? cur : [...cur, incoming]);
          if (incoming.sender_id !== userId) { vibrate("tap"); void markDelivered([incoming.id]); void markRead([incoming.id]); }
        } else if (payload.eventType === "UPDATE") {
          const updated = payload.new as DirectMessage;
          setMessages((cur) => cur.map((m) => m.id === updated.id ? { ...m, ...updated } : m));
        }
      })
      .on("presence", { event: "sync" }, () => {
        const state = channel.presenceState() as any;
        const typing = Object.values(state).flat().some((e: any) => e.user_id === otherId && e.typing);
        setOtherTyping(typing);
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [conversationId, otherId, userId]);

  useEffect(() => {
    if (messages.length === 0) return;
    const t = setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 100);
    return () => clearTimeout(t);
  }, [messages.length]);

  const send = useCallback(async () => {
    const body = draft.trim(); if (!body || !userId || sending || locked) return;
    setSending(true); setDraft(""); vibrate("tap");
    const result = await sendMessage({ conversationId, senderId: userId, content: body });
    setSending(false);
    if (!result.ok) { setDraft(body); showToast(result.error, { variant: "error" }); }
  }, [conversationId, draft, locked, sending, showToast, userId]);

  if (loading) return <LoadingScreen label="Connecting..." />;

  return (
    <View style={styles.root}>
      <ChatDoodleBackground />
      <BlurView intensity={80} tint="dark" style={[styles.header, { paddingTop: insets.top + 6 }]}>
        <View style={styles.headerInner}>
          <IconButton icon="chevron-back" size={40} onPress={() => router.back()} />
          <View style={styles.headerWho}>
            <Avatar authorId={otherId} size={40} />
            <View>
              <Text style={styles.headerName}>{name}</Text>
              <Text style={styles.headerStatus}>{otherTyping ? "typing..." : "Anonymous"}</Text>
            </View>
          </View>
          <View style={styles.headerActions}>
             <IconButton icon="call-outline" size={40} onPress={() => {}} />
             <IconButton icon="person-outline" size={40} onPress={() => router.push({ pathname: "/u", params: { userId: otherId } })} />
          </View>
        </View>
      </BlurView>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[styles.list, { paddingBottom: 20 }]}
          renderItem={({ item, index }) => (
            <MessageBubble message={item} mine={item.sender_id === userId} />
          )}
        />

        <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, 12) }]}>
           <BlurView intensity={70} tint="dark" style={styles.composerInner}>
              <View style={styles.infoBar}>
                <Text style={styles.infoText}>Photo · Voice 5 coins — both play once</Text>
              </View>
              <View style={styles.composerRow}>
                <Pressable onPress={() => {}} style={styles.compIcon}><Ionicons name="image-outline" size={24} color="rgba(255,255,255,0.6)" /></Pressable>
                <TextInput value={draft} onChangeText={setDraft} placeholder="Message..." placeholderTextColor="rgba(255,255,255,0.4)" style={styles.input} multiline />
                {draft.length > 0 ? (
                  <Pressable onPress={send} style={styles.sendBtn}>
                    <LinearGradient colors={GRADIENT_COLORS} style={StyleSheet.absoluteFill} />
                    <Ionicons name="arrow-up" size={20} color="#FFFFFF" />
                  </Pressable>
                ) : (
                  <Pressable style={styles.micBtn}><Ionicons name="mic" size={22} color={COLORS.cyan} /></Pressable>
                )}
              </View>
           </BlurView>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

function MessageBubble({ message, mine }: { message: DirectMessage; mine: boolean }) {
  const styles = useStyles(makeStyles);
  return (
    <Animated.View entering={mine ? FadeInDown.springify() : FadeInDown.springify()} style={[styles.bubbleWrap, mine ? styles.bubbleMineWrap : styles.bubbleTheirsWrap]}>
      {mine ? (
        <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.bubbleMine}>
          <Text style={styles.bubbleTextMine}>{message.content}</Text>
        </LinearGradient>
      ) : (
        <BlurView intensity={70} tint="dark" style={styles.bubbleTheirs}>
           <Text style={styles.bubbleTextTheirs}>{message.content}</Text>
        </BlurView>
      )}
      <View style={styles.bubbleMeta}>
         <Text style={styles.metaText}>{clockTime(message.created_at)}</Text>
         {mine && <Ionicons name={message.read_at ? "checkmark-done" : "checkmark"} size={14} color={message.read_at ? COLORS.cyan : "rgba(255,255,255,0.4)"} />}
      </View>
    </Animated.View>
  );
}

const makeStyles = () => StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000000" },
  header: { borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.1)" },
  headerInner: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 12, paddingBottom: 12 },
  headerWho: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12 },
  headerName: { color: "#FFFFFF", fontSize: 16, fontWeight: "800" },
  headerStatus: { color: COLORS.cyan, fontSize: 12, fontWeight: "600" },
  headerActions: { flexDirection: "row", gap: 4 },
  list: { padding: 16, gap: 12 },
  bubbleWrap: { maxWidth: "80%", marginBottom: 4 },
  bubbleMineWrap: { alignSelf: "flex-end", alignItems: "flex-end" },
  bubbleTheirsWrap: { alignSelf: "flex-start", alignItems: "flex-start" },
  bubbleMine: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20, borderBottomRightRadius: 4 },
  bubbleTheirs: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20, borderBottomLeftRadius: 4, borderWidth: 1, borderColor: "rgba(255,255,255,0.13)", backgroundColor: "rgba(255,255,255,0.07)" },
  bubbleTextMine: { color: "#FFFFFF", fontSize: 15, lineHeight: 20, fontWeight: "500" },
  bubbleTextTheirs: { color: "#FFFFFF", fontSize: 15, lineHeight: 20, fontWeight: "500" },
  bubbleMeta: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4, paddingHorizontal: 4 },
  metaText: { color: "rgba(255,255,255,0.4)", fontSize: 10, fontWeight: "700" },
  composer: { paddingHorizontal: 12 },
  composerInner: { borderRadius: 24, overflow: "hidden", borderWidth: 1, borderColor: "rgba(255,255,255,0.13)", backgroundColor: "rgba(0,0,0,0.4)" },
  infoBar: { paddingVertical: 6, alignItems: "center", borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.05)" },
  infoText: { color: "rgba(255,255,255,0.4)", fontSize: 10, fontWeight: "800", textTransform: "uppercase" },
  composerRow: { flexDirection: "row", alignItems: "flex-end", padding: 8, gap: 8 },
  compIcon: { padding: 8 },
  input: { flex: 1, color: "#FFFFFF", fontSize: 15, maxHeight: 120, paddingVertical: 8 },
  sendBtn: { width: 40, height: 40, borderRadius: 20, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  micBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(255,255,255,0.05)", alignItems: "center", justifyContent: "center" },
});
