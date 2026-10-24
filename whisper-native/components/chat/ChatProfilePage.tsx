import AsyncStorage from "@react-native-async-storage/async-storage";
import { LinearGradient } from "expo-linear-gradient";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { Screen } from "@/components/Screen";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { BUBBLE_STYLE_KEY } from "@/components/chat/MessageActionMenu";
import { BackButton } from "@/components/ui/BackButton";
import { applyBubbleStyle, bubbleStyleFailureMessage, BUBBLE_STYLES, fetchBubbleStyleState, type BubbleStyleKey, type BubbleStyleState } from "@/lib/bubbleStyle";
import { BUBBLE_STYLE_COST } from "@/lib/coins";
import { blockUser, unblockUser } from "@/lib/blocks";
import { peekChatProfilePreview, queueChatProfileIntent, type ChatProfileIntent } from "@/lib/chatProfileIntent";
import { useAnonName } from "@/lib/identity";
import { setChatNameVisibility, setGlobalNameReveal, useChatIdentities, type ChatNameVisibility } from "@/lib/chatNames";
import { safeErrorMessage } from "@/lib/errors";
import { presenceManager } from "@/lib/presence";
import { submitUserReport, USER_REPORT_REASONS, type UserReportReason } from "@/lib/reports";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { COLORS, GLASS, RADIUS, useStyles } from "@/lib/theme";
import { useToast } from "@/lib/toast";
import { useVerified } from "@/lib/verified";
import { subscriptionTopic } from "@/lib/realtime";

type Icon = ComponentProps<typeof Ionicons>["name"];

/** Full-screen chat settings, entered through the conversation header. The
 * identity comes only from the conversation row, not a peerId in the URL. */
export function ChatProfilePage() {
  const styles = useStyles(makeStyles);
  const params = useLocalSearchParams<{ conversationId?: string | string[] }>();
  const conversationId = typeof params.conversationId === "string" ? params.conversationId : "";
  const isFocused = useIsFocused();
  const { userId, loading: sessionLoading } = useSession();
  const { showToast } = useToast();
  // Preloaded routes must not replay another conversation/account's peer on
  // their first frame. Membership only comes from the caller-RLS row below.
  const [member, setMember] = useState<{ conversationId: string; userId: string; peerId: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<{ conversationId: string; userId: string; message: string } | null>(null);
  const [retry, setRetry] = useState(0);
  const [online, setOnline] = useState(false);
  const [friend, setFriend] = useState(false);
  const [blockedByMe, setBlockedByMe] = useState<boolean | null>(null);
  const [blockedEither, setBlockedEither] = useState<boolean | null>(null);
  const [pinCount, setPinCount] = useState(0);
  const [styleState, setStyleState] = useState<BubbleStyleState | null>(null);
  const [styleError, setStyleError] = useState(false);
  const [toBuy, setToBuy] = useState<BubbleStyleKey | null>(null);
  const [styleBusy, setStyleBusy] = useState(false);
  const styleLock = useRef(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reason, setReason] = useState<UserReportReason | null>(null);
  const [details, setDetails] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const reportLock = useRef(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const blockLock = useRef(false);

  const peerId = member?.conversationId === conversationId && member.userId === userId ? member.peerId : null;
  const loadError = failure?.conversationId === conversationId && failure.userId === userId ? failure.message : null;
  // The in-memory handoff contains only the public id from the chat already on
  // screen. It is never proof of membership, a private name or a permission to
  // run profile tools. Direct-linked profiles get their id from Supabase.
  const previewPeerId = isFocused && userId ? peekChatProfilePreview(conversationId, userId) : null;
  const displayPeerId = loadError ? null : peerId ?? previewPeerId;
  // A preloaded route can retain previous data for a render. Never expose its
  // tools until this conversation's member AND secondary reads have finished.
  const detailsPending = loading || sessionLoading || !peerId;
  const anonymousName = useAnonName(displayPeerId);
  const { rows: authorizedNames, refresh: refreshNames } = useChatIdentities([conversationId], isFocused && peerId ? userId : null);
  const identity = authorizedNames[conversationId];
  const name = identity?.peer_display_name ?? anonymousName;
  const [nameBusy, setNameBusy] = useState(false);
  const changeVisibility = async (visibility: ChatNameVisibility) => {
    if (!userId || nameBusy) return;
    setNameBusy(true);
    try {
      await setChatNameVisibility(conversationId, visibility);
      await refreshNames();
      showToast("Chat name preference saved", { variant: "success" });
    } catch (error) { showToast(safeErrorMessage(error), { variant: "error" }); }
    finally { setNameBusy(false); }
  };
  const changeGlobal = async () => {
    if (!userId || !identity || nameBusy) return;
    setNameBusy(true);
    try {
      await setGlobalNameReveal(!identity.my_global_reveal);
      await refreshNames();
      showToast("Default name preference saved", { variant: "success" });
    } catch (error) { showToast(safeErrorMessage(error), { variant: "error" }); }
    finally { setNameBusy(false); }
  };
  const verified = useVerified(peerId);

  useEffect(() => {
    // router.prefetch may mount this screen behind the conversation. It must
    // neither redirect nor fetch private state until the profile has focus.
    if (!isFocused || sessionLoading) return;
    if (!userId) { router.replace("/(auth)/login"); return; }
    let alive = true;
    const load = async () => {
      setLoading(true);
      setFailure(null);
      // Returning from the linked public profile shouldn't blank a confirmed
      // avatar; keep only this account/chat's public peer id during re-check.
      setMember((previous) => previous?.conversationId === conversationId && previous.userId === userId ? previous : null);
      setBlockedByMe(null);
      setBlockedEither(null);
      setFriend(false);
      setPinCount(0);
      setStyleState(null);
      try {
        if (!conversationId) { setFailure({ conversationId, userId, message: "This conversation isn't available." }); return; }
        const { data: row, error } = await supabase.from("conversations")
          .select("user_a,user_b").eq("id", conversationId).maybeSingle();
        if (!alive) return;
        if (error || !row || (row.user_a !== userId && row.user_b !== userId)) {
          setFailure({ conversationId, userId,
            message: error ? "Couldn't open this chat profile. Please retry." : "This conversation isn't available to you." });
          return;
        }
        const other = row.user_a === userId ? row.user_b : row.user_a;
        // Show the confirmed participant without waiting for the independent
        // friendship, block, pin or bubble-style reads to finish.
        setMember({ conversationId, userId, peerId: other });
        const [friends, blocks, pins] = await Promise.all([
          supabase.from("friends").select("id").or(`and(user_id.eq.${userId},friend_id.eq.${other}),and(user_id.eq.${other},friend_id.eq.${userId})`).limit(1),
          supabase.from("blocked_users").select("user_id,blocked_user_id").or(`and(user_id.eq.${userId},blocked_user_id.eq.${other}),and(user_id.eq.${other},blocked_user_id.eq.${userId})`),
          supabase.from("pinned_messages").select("message_id").eq("conversation_id", conversationId),
        ]);
        if (!alive) return;
        setFriend(!friends.error && Boolean(friends.data?.length));
        setPinCount(pins.error ? 0 : pins.data?.length ?? 0);
        setBlockedByMe(blocks.error ? null : Boolean(blocks.data?.some((entry) => entry.user_id === userId)));
        setBlockedEither(blocks.error ? null : Boolean(blocks.data?.length));
      } catch {
        if (alive) setFailure({ conversationId, userId, message: "Couldn't open this chat profile. Please retry." });
      } finally {
        if (alive) setLoading(false);
      }
    };
    void load();
    return () => { alive = false; };
  }, [conversationId, userId, sessionLoading, isFocused, retry]);

  const refreshStyles = useCallback(async () => {
    if (!userId) return;
    try { setStyleState(await fetchBubbleStyleState(userId)); setStyleError(false); }
    catch { setStyleError(true); throw new Error("Could not load chat styles."); }
  }, [userId]);

  // Style state is independent of the participant read: a slow wallet/read
  // cannot hold the whole profile on a blank loading screen.
  useEffect(() => {
    if (userId && peerId) void refreshStyles().catch(() => {});
  }, [userId, peerId, refreshStyles]);

  useEffect(() => {
    if (!userId || !peerId) return;
    const unsubscribe = presenceManager.subscribe((users) => setOnline(users.some((user) => user.id === peerId)));
    void presenceManager.connect(userId);
    return unsubscribe;
  }, [peerId, userId]);

  useEffect(() => {
    if (!userId || !peerId) return;
    const channel = supabase.channel(subscriptionTopic(`chat-profile-style-${userId}`))
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "user_preferences", filter: `user_id=eq.${userId}` }, () => { void refreshStyles().catch(() => {}); })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [peerId, refreshStyles, userId]);

  const returnToChat = (action?: ChatProfileIntent) => {
    if (action && userId) queueChatProfileIntent(conversationId, userId, action);
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: "/conversation", params: { conversationId } });
  };

  const chooseStyle = async (style: BubbleStyleKey) => {
    if (!userId || !styleState || styleError || styleLock.current || style === styleState.current) return false;
    styleLock.current = true;
    setStyleBusy(true);
    try {
      const result = await applyBubbleStyle(style);
      if (result.status !== "applied") { showToast(bubbleStyleFailureMessage(result), { variant: "error" }); return false; }
      // Only a confirmed RPC may update this account's ownership/selection.
      setStyleState((previous) => previous ? { current: style, owned: new Set([...previous.owned, style]) } : previous);
      void AsyncStorage.setItem(BUBBLE_STYLE_KEY, style).catch(() => {});
      try { await refreshStyles(); }
      catch { showToast("Style applied, but it couldn't refresh. Reopen this page to see it.", { variant: "warning" }); return true; }
      showToast(result.charged > 0 ? `${styleName(style)} added for ${result.charged} coins.` : "Chat style updated.", { variant: "success" });
      return true;
    } catch {
      showToast("Could not update your chat style. Please try again.", { variant: "error" });
      return false;
    } finally { styleLock.current = false; setStyleBusy(false); }
  };

  const selectStyle = (style: BubbleStyleKey) => {
    if (!styleState || styleError || styleLock.current || style === styleState.current) return;
    if (!styleState.owned.has(style)) { setToBuy(style); return; }
    setToBuy(null);
    void chooseStyle(style);
  };

  const confirmPurchase = async () => {
    if (!toBuy || styleLock.current) return;
    if (await chooseStyle(toBuy)) setToBuy(null);
  };

  const toggleBlock = async () => {
    if (!userId || !peerId || blockedByMe === null || blockLock.current) return;
    blockLock.current = true;
    setBlockBusy(true);
    try {
      const result = blockedByMe ? await unblockUser(peerId) : await blockUser(peerId);
      if (!result.ok) { showToast(safeErrorMessage(result.error), { variant: "error" }); return; }
      const next = !blockedByMe;
      setBlockedByMe(next);
      if (next) setBlockedEither(true);
      else {
        const { data, error } = await supabase.from("blocked_users").select("user_id")
          .or(`and(user_id.eq.${userId},blocked_user_id.eq.${peerId}),and(user_id.eq.${peerId},blocked_user_id.eq.${userId})`);
        setBlockedEither(error ? null : Boolean(data?.length));
      }
      showToast(next ? "Blocked. Messages and calls are paused; your friendship waits." : result.friendshipRestored ? "Unblocked — you're friends again." : "Unblocked.", { variant: "success" });
    } catch { showToast("Couldn't update the block. Please try again.", { variant: "error" }); }
    finally { blockLock.current = false; setBlockBusy(false); }
  };

  const confirmBlock = () => {
    if (blockedByMe === null || blockLock.current) return;
    Alert.alert(blockedByMe ? `Unblock ${name}?` : `Block ${name}?`, blockedByMe ? "Messages and calls can resume." : "Messages and calls will pause. Your friendship waits for the unblock.", [
      { text: "Cancel", style: "cancel" },
      { text: blockedByMe ? "Unblock" : "Block user", style: blockedByMe ? "default" : "destructive", onPress: () => { void toggleBlock(); } },
    ]);
  };

  const sendReport = async () => {
    if (!userId || !peerId || !reason || reportLock.current) return;
    reportLock.current = true;
    setReportBusy(true);
    try {
      const result = await submitUserReport(userId, peerId, reason, details);
      if (!result.ok) { showToast(safeErrorMessage(result.error, "Couldn't send that report. Please try again."), { variant: "error" }); return; }
      showToast(result.alreadyReported ? "You've already reported this account." : "Report submitted. A moderator will review it.", { variant: result.alreadyReported ? "subtle" : "success" });
      setReportOpen(false); setReason(null); setDetails("");
    } finally { reportLock.current = false; setReportBusy(false); }
  };

  return (
    <Screen padded={false} edges={["top", "bottom", "left", "right"]}>
      <View style={styles.header}>
        <BackButton onPress={() => returnToChat()} accessibilityLabel="Back to conversation" />
        <Text style={styles.headerTitle}>Chat profile</Text>
        <View style={styles.headerSpacer} />
      </View>
      {loadError || (!loading && !displayPeerId && !sessionLoading) ? (
        <View style={styles.state}><Text style={styles.stateText}>{loadError ?? "This conversation isn't available to you."}</Text><Pressable onPress={() => setRetry((v) => v + 1)} accessibilityRole="button" accessibilityLabel="Try again"><Text style={styles.retry}>Try again</Text></Pressable></View>
      ) : !displayPeerId ? <View style={styles.state}><Text style={styles.stateText}>Opening chat profile…</Text></View> : (
        <ScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets>
          <View style={styles.person}>
            <Avatar authorId={displayPeerId} size={94} />
            <View style={styles.nameLine}><Text style={styles.personName} numberOfLines={1} accessibilityLabel={`${name}${verified ? ", verified" : ""}`}>{name}</Text>{verified ? <VerifiedBadge size={17} /> : null}</View>
            <View style={styles.presence}><View style={[styles.presenceDot, !detailsPending && online && styles.presenceLive]} /><Text style={styles.presenceText}>{detailsPending ? "Loading chat details…" : online ? "Online now" : "Not showing online"}</Text></View>
            <View style={styles.quickActions} accessibilityLabel="Chat actions">
              <Pressable accessibilityRole="button" accessibilityLabel="Return to messages" onPress={() => returnToChat()} style={styles.quickAction}><View style={styles.quickIcon}><Ionicons name="chatbubble-outline" size={18} color={COLORS.violet} /></View><Text style={styles.quickLabel}>Message</Text></Pressable>
              {!detailsPending && friend && blockedEither === false ? <Pressable accessibilityRole="button" accessibilityLabel="Start a voice call" onPress={() => returnToChat("call")} style={styles.quickAction}><View style={styles.quickIcon}><Ionicons name="call-outline" size={18} color={COLORS.violet} /></View><Text style={styles.quickLabel}>Voice call</Text></Pressable> : null}
            </View>
          </View>
          {detailsPending ? <View style={styles.state}><Text style={styles.stateText}>Loading chat settings…</Text></View> : <>
          <View style={styles.section} accessibilityLabel="Conversation tools">
            <Text style={styles.eyebrow}>CONVERSATION</Text>
            <View style={styles.toolList}>
              <Tool icon="person-outline" label="View public profile" detail="Open their Whisper page" onPress={() => router.push({ pathname: "/u", params: { userId: peerId } })} />
              <Tool icon="search-outline" label="Search messages" detail="Find something in this chat" onPress={() => returnToChat("search")} />
              {pinCount > 0 ? <Tool icon="pin-outline" label={`Pinned messages (${pinCount})`} detail="Jump to a pinned message" onPress={() => returnToChat("pin")} /> : null}
              {friend && blockedEither === false ? <Tool icon="call-outline" label="Voice call" detail="Call within this conversation" onPress={() => returnToChat("call")} /> : null}
              <Tool icon="lock-closed-outline" label="Chat privacy" detail="Read how Whisper protects your data" onPress={() => router.push({ pathname: "/legal", params: { slug: "privacy" } })} />
            </View>
          </View>

          <View style={styles.section} accessibilityLabel="Reveal my name">
            <View style={styles.sectionTitle}><Ionicons name="person-outline" size={18} color={COLORS.violet} /><Text style={styles.title}>Reveal My Name</Text></View>
            <Text style={styles.intro}>Normal chats only. Anonymous Whispers never identify their sender. You start anonymous.</Text>
            <View style={styles.toolList}>
              <Tool icon="shield-checkmark-outline" label={`Default: ${identity?.my_global_reveal ? "Reveal" : "Anonymous"}`}
                detail="Used in chats without an override" disabled={!identity || nameBusy} onPress={() => void changeGlobal()} />
            </View>
            <View style={styles.styleList}>
              {(["inherit", "reveal", "hide"] as const).map((choice) => (
                <Pressable key={choice} onPress={() => void changeVisibility(choice)} disabled={!identity || nameBusy}
                  accessibilityRole="radio" accessibilityState={{ checked: identity?.my_visibility === choice, disabled: !identity || nameBusy }}
                  accessibilityLabel={choice === "inherit" ? "Use default" : choice === "reveal" ? "Reveal in this chat" : "Hide in this chat"}
                  style={[styles.styleRow, identity?.my_visibility === choice && styles.styleRowSelected]}>
                  <View style={styles.styleCopy}><Text style={styles.styleName}>{choice === "inherit" ? "Use default" : choice === "reveal" ? "Reveal in this chat" : "Hide in this chat"}</Text>
                    <Text style={styles.styleBlurb}>{choice === "hide" ? "Always anonymous here, even if your default reveals" : choice === "reveal" ? "Share your display name with this chat" : "Follow the global preference"}</Text></View>
                  {identity?.my_visibility === choice ? <Ionicons name="checkmark" size={17} color={COLORS.violet} /> : null}
                </Pressable>
              ))}
            </View>
            {!identity ? <Text style={styles.intro}>Name preferences unavailable — still anonymous.</Text> : null}
          </View>

          <View style={styles.section} accessibilityLabel="Chat bubble style">
            <View style={styles.sectionTitle}><Ionicons name="color-palette-outline" size={18} color={COLORS.violet} /><Text style={styles.title}>Chat bubble style</Text></View>
            <Text style={styles.intro}>Choose the look of messages you send. Purchased styles follow your account across devices.</Text>
            {styleError ? <Pressable onPress={() => void refreshStyles().catch(() => {})} accessibilityRole="button" accessibilityLabel="Retry loading chat styles" style={styles.styleWarning}><Text style={styles.warningText}>Could not load chat styles. Tap to retry.</Text></Pressable> : null}
            <View style={styles.styleList}>
              {BUBBLE_STYLES.map((style) => {
                const selected = styleState?.current === style.key;
                const owned = style.key === "aurora" || styleState?.owned.has(style.key);
                return (
                  <Pressable key={style.key} onPress={() => selectStyle(style.key)} disabled={!styleState || styleError || styleBusy || selected}
                    accessibilityRole="button" accessibilityState={{ selected, disabled: !styleState || styleError || styleBusy || selected }}
                    accessibilityLabel={`${style.label}. ${style.blurb} ${selected ? "Selected" : owned ? "Owned" : `${BUBBLE_STYLE_COST} coins`}`}
                    style={({ pressed }) => [styles.styleRow, selected && styles.styleRowSelected, pressed && styles.rowPressed]}>
                    <LinearGradient colors={style.colors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.miniBubble}>
                      <Text style={[styles.miniBubbleText, style.key === "glass" && GLASS.tint === "light" && { color: COLORS.text }]}>Aa</Text>
                    </LinearGradient>
                    <View style={styles.styleCopy}><Text style={styles.styleName}>{style.label}</Text><Text style={styles.styleBlurb}>{style.blurb}</Text></View>
                    <Text style={[styles.styleMeta, selected && styles.styleMetaSelected]}>{selected ? "✓ Selected" : owned ? "Owned" : `${BUBBLE_STYLE_COST} coins`}</Text>
                  </Pressable>
                );
              })}
            </View>
            {toBuy && !styleState?.owned.has(toBuy) ? <View style={styles.confirm} accessibilityLabel="Confirm chat bubble purchase">
              <Text style={styles.confirmText}>Buy {styleName(toBuy)} for {BUBBLE_STYLE_COST} coins? One purchase, yours across devices.</Text>
              <View style={styles.actions}><Action label="Cancel" onPress={() => setToBuy(null)} disabled={styleBusy} /><Action label={styleBusy ? "Applying…" : `Buy · ${BUBBLE_STYLE_COST} coins`} primary disabled={styleBusy} onPress={() => void confirmPurchase()} /></View>
            </View> : null}
          </View>

          <View style={[styles.section, styles.safety]} accessibilityLabel="Safety actions">
            <Text style={styles.eyebrow}>SAFETY</Text>
            <Tool icon="flag-outline" label="Report user" detail="Send a report to moderators" danger onPress={() => setReportOpen((was) => !was)} />
            {reportOpen ? <View style={styles.report}>
              <Text style={styles.reportHint}>Reports are anonymous. Choose why you&apos;re reporting this account.</Text>
              <View style={styles.reasons} accessibilityRole="radiogroup" accessibilityLabel="Report reason">
                {USER_REPORT_REASONS.map((entry) => <Pressable key={entry.key} onPress={() => setReason(entry.key)} accessibilityRole="radio" accessibilityState={{ checked: reason === entry.key }} accessibilityLabel={entry.label} style={[styles.reason, reason === entry.key && styles.reasonSelected]}><Text style={styles.reasonText}>{entry.label}</Text></Pressable>)}
              </View>
              <Text style={styles.detailsLabel}>{reason === "other" ? "What happened? (optional)" : "Anything else? (optional)"}</Text>
              <TextInput value={details} onChangeText={(text) => setDetails(text.slice(0, 400))} maxLength={400} multiline placeholder="Add context for moderators" placeholderTextColor={COLORS.subtle} accessibilityLabel="Additional report details" style={styles.details} />
              <View style={styles.actions}><Action label="Cancel" disabled={reportBusy} onPress={() => setReportOpen(false)} /><Action label={reportBusy ? "Sending…" : "Submit report"} primary disabled={!reason || reportBusy} onPress={() => void sendReport()} /></View>
            </View> : null}
            <Tool icon={blockedByMe ? "shield-checkmark-outline" : "ban-outline"} label={blockedByMe ? "Unblock user" : "Block user"} detail={blockedByMe ? "Resume messages and calls" : "Pause messages and calls"} danger={!blockedByMe} disabled={blockedByMe === null || blockBusy} onPress={confirmBlock} />
            {blockedByMe === null ? <Pressable onPress={() => setRetry((value) => value + 1)} accessibilityRole="button" accessibilityLabel="Retry loading block status" style={styles.styleWarning}><Text style={styles.warningText}>Block status unavailable. Tap to retry.</Text></Pressable> : null}
          </View>
          </>}
        </ScrollView>
      )}
    </Screen>
  );
}

function styleName(style: BubbleStyleKey) {
  return BUBBLE_STYLES.find((entry) => entry.key === style)?.label ?? style;
}

function Tool({ icon, label, detail, danger = false, disabled = false, onPress }: { icon: Icon; label: string; detail: string; danger?: boolean; disabled?: boolean; onPress: () => void }) {
  const styles = useStyles(makeStyles);
  return <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={`${label}. ${detail}`} accessibilityState={{ disabled }} style={({ pressed }) => [styles.tool, pressed && styles.rowPressed]}>
    <View style={[styles.toolIcon, danger && styles.dangerIcon]}><Ionicons name={icon} size={18} color={danger ? COLORS.danger : COLORS.violet} /></View>
    <View style={styles.toolCopy}><Text style={styles.toolName}>{label}</Text><Text style={styles.toolDetail}>{detail}</Text></View>
    <Ionicons name="chevron-forward" size={16} color={COLORS.subtle} />
  </Pressable>;
}

function Action({ label, onPress, primary = false, disabled = false }: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean }) {
  const styles = useStyles(makeStyles);
  return <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} style={[styles.action, primary && styles.primaryAction, disabled && styles.disabledAction]}><Text style={[styles.actionText, primary && styles.primaryText]}>{label}</Text></Pressable>;
}

const makeStyles = () => StyleSheet.create({
  header: { minHeight: 56, width: "100%", maxWidth: 560, alignSelf: "center", flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: COLORS.border },
  headerTitle: { color: COLORS.text, fontSize: 15, fontWeight: "800", letterSpacing: -0.25 },
  headerSpacer: { width: 27 },
  scroll: { flex: 1, width: "100%", maxWidth: 560, alignSelf: "center" },
  content: { flexGrow: 1, paddingHorizontal: 20, paddingBottom: 28 },
  state: { paddingVertical: 54, paddingHorizontal: 26, alignItems: "center", gap: 12 },
  stateText: { color: COLORS.muted, textAlign: "center", fontSize: 14 },
  retry: { color: COLORS.violet, fontSize: 14, fontWeight: "800" },
  person: { alignItems: "center", paddingTop: 20, paddingBottom: 20 },
  nameLine: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, maxWidth: "100%", marginTop: 11 },
  personName: { color: COLORS.text, fontSize: 22, fontWeight: "900", letterSpacing: -0.5, flexShrink: 1 },
  presence: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 5 },
  presenceDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: COLORS.subtle },
  presenceLive: { backgroundColor: COLORS.success },
  presenceText: { color: COLORS.muted, fontSize: 12 },
  quickActions: { flexDirection: "row", justifyContent: "center", gap: 36, marginTop: 14 },
  quickAction: { minWidth: 58, alignItems: "center", gap: 5 },
  quickIcon: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: COLORS.borderStrong, backgroundColor: COLORS.card, alignItems: "center", justifyContent: "center" },
  quickLabel: { color: COLORS.muted, fontSize: 11, fontWeight: "600" },
  section: { marginBottom: 20 },
  eyebrow: { color: COLORS.subtle, fontSize: 10.5, fontWeight: "800", letterSpacing: 1.5, marginBottom: 9, paddingLeft: 2 },
  toolList: { borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: COLORS.border },
  tool: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 58, paddingVertical: 8, paddingHorizontal: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: COLORS.border },
  toolIcon: { width: 35, height: 35, borderRadius: 11, backgroundColor: COLORS.purple + "1b", alignItems: "center", justifyContent: "center" },
  dangerIcon: { backgroundColor: COLORS.dangerSoft },
  toolCopy: { flex: 1, minWidth: 0, gap: 1 },
  toolName: { color: COLORS.text, fontSize: 13.5, fontWeight: "700" },
  toolDetail: { color: COLORS.subtle, fontSize: 11.5 },
  sectionTitle: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 5 },
  title: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
  intro: { color: COLORS.muted, fontSize: 12, lineHeight: 18, marginBottom: 12 },
  styleList: { gap: 7 },
  styleRow: { flexDirection: "row", alignItems: "center", minHeight: 59, gap: 12, paddingVertical: 8, paddingHorizontal: 11, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.md },
  styleRowSelected: { borderColor: COLORS.violet, backgroundColor: COLORS.card },
  rowPressed: { opacity: 0.77 },
  miniBubble: { width: 52, height: 27, borderTopLeftRadius: 11, borderTopRightRadius: 11, borderBottomLeftRadius: 11, borderBottomRightRadius: 4, alignItems: "center", justifyContent: "center" },
  miniBubbleText: { color: "#FFFFFF", fontSize: 10.5, fontWeight: "800" },
  styleCopy: { flex: 1, minWidth: 0, gap: 2 },
  styleName: { color: COLORS.text, fontSize: 13, fontWeight: "800" },
  styleBlurb: { color: COLORS.muted, fontSize: 11, lineHeight: 14 },
  styleMeta: { color: COLORS.muted, fontSize: 11, fontWeight: "700" },
  styleMetaSelected: { color: COLORS.violet },
  styleWarning: { paddingVertical: 9 },
  warningText: { color: COLORS.danger, fontSize: 12, lineHeight: 18 },
  safety: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: COLORS.border, paddingTop: 14, marginTop: "auto", marginBottom: 0 },
  confirm: { marginTop: 10, backgroundColor: COLORS.card, borderWidth: 1, borderColor: COLORS.borderStrong, borderRadius: RADIUS.md, padding: 12 },
  confirmText: { color: COLORS.text, fontSize: 12.5, lineHeight: 19 },
  actions: { flexDirection: "row", justifyContent: "flex-end", flexWrap: "wrap", gap: 8, marginTop: 10 },
  action: { minHeight: 44, justifyContent: "center", paddingHorizontal: 14, backgroundColor: COLORS.elevated, borderRadius: RADIUS.sm },
  primaryAction: { backgroundColor: COLORS.violet },
  disabledAction: { opacity: 0.55 },
  actionText: { color: COLORS.text, fontSize: 12.5, fontWeight: "800" },
  primaryText: { color: COLORS.brandInk },
  report: { padding: 12, borderWidth: 1, borderColor: COLORS.borderStrong, borderRadius: RADIUS.md, backgroundColor: COLORS.card, gap: 7 },
  reportHint: { color: COLORS.muted, fontSize: 12, lineHeight: 17 },
  reasons: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  reason: { minHeight: 44, minWidth: "47%", flexGrow: 1, justifyContent: "center", padding: 8, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.sm },
  reasonSelected: { borderColor: COLORS.violet, backgroundColor: COLORS.purple + "1b" },
  reasonText: { color: COLORS.text, fontSize: 12 },
  detailsLabel: { color: COLORS.muted, fontSize: 11.5, marginTop: 5 },
  details: { minHeight: 62, padding: 9, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.sm, backgroundColor: COLORS.surface, color: COLORS.text, fontSize: 13, textAlignVertical: "top" },
});
