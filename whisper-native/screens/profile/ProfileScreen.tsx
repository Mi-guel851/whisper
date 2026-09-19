import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import * as Clipboard from "expo-clipboard";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BlurView } from "expo-blur";
import Animated, { FadeInDown, FadeIn } from "react-native-reanimated";
import MaskedView from "@react-native-masked-view/masked-view";

import { AccountOptionsSheet, type VerificationSummary } from "@/screens/profile/AccountOptionsSheet";
import { VerifiedBadge } from "@/components/profile/CoverBanner";
import { StatRow, type ProfileStat } from "@/components/profile/StatRow";
import {
  MediaCell,
  PROFILE_TABS,
  ProfileGridCard,
  ProfileTabBar,
  type ProfileTabKey,
} from "@/components/profile/ProfileTabBar";
import { Avatar } from "@/components/Avatar";
import { Field } from "@/components/Input";
import { IconButton, GradientButton } from "@/components/GradientButton";
import { EmptyState, LoadingScreen, Screen } from "@/components/Screen";
import { Shimmer } from "@/components/ui/Shimmer";
import { Sheet } from "@/components/Sheet";
import { fetchWallet } from "@/lib/coins";
import { fetchMyPosts, fetchSavedPosts, type SavedPost } from "@/lib/feed";
import { formatCoins } from "@/lib/format";
import { fetchProfileByUsername, fetchRelatedUserIds } from "@/lib/friends";
import { vibrate } from "@/lib/haptics";
import { useAnonName } from "@/lib/identity";
import { BIO_LIMIT, fetchProfile, invalidateIdentity, saveProfile, whisperLinkLabel } from "@/lib/profile";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { COLORS, RADIUS, TAB_BAR_SPACE, useStyles, GRADIENT_COLORS, SPRINGS, GLASS } from "@/lib/theme";
import { useToast } from "@/lib/toast";
import { saveAvatarUrl, uploadAvatar } from "@/lib/uploads";
import type { Profile as ProfileType, FeedPost } from "@/lib/types";

/**
 * WHISPER NATIVE 3.0 — Profile Premium Rebuild
 */

const EMPTY_STATS: ProfileStats = { whispers: null, friends: null, reactions: null, views: null };

type ProfileStats = {
  whispers: number | null;
  friends: number | null;
  reactions: number | null;
  views: number | null;
};

type TabRow = {
  key: string;
  post: FeedPost;
  header?: string | null;
  uri?: string | null;
};

export type ProfileScreenProps = {
  userId?: string;
  username?: string;
};

export default function ProfileScreen({ userId: subjectIdProp, username: usernameParam }: ProfileScreenProps) {
  const styles = useStyles(makeStyles);
  const { userId: viewerId, session } = useSession();
  const { showToast } = useToast();
  const insets = useSafeAreaInsets();

  const mode: "own" | "user" = subjectIdProp || usernameParam ? "user" : "own";

  const [subjectId, setSubjectId] = useState("");
  const [profile, setProfile] = useState<ProfileType | null>(null);
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [balance, setBalance] = useState<number | null>(null);
  const [stats, setStats] = useState<ProfileStats>(EMPTY_STATS);
  const [verification, setVerification] = useState<VerificationSummary | null>(null);
  const [savedRows, setSavedRows] = useState<SavedPost[]>([]);
  const [activeTab, setActiveTab] = useState<ProfileTabKey>("whispers");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const [accountSheet, setAccountSheet] = useState(false);
  const [friendState, setFriendState] = useState<"none" | "pending" | "friends" | null>(null);

  const resolvedId = mode === "own" ? viewerId ?? "" : subjectId;
  const isSelfView = Boolean(viewerId) && viewerId === resolvedId;
  const fallbackName = useAnonName(resolvedId || undefined);

  const loadStats = useCallback(async (id: string, loadedPosts: FeedPost[]) => {
    const views = loadedPosts.reduce((sum, post) => sum + Number(post.view_count ?? 0), 0);
    const whispersQuery = await supabase.from("public_feed_posts").select("id", { count: "exact", head: true }).eq("author_id", id);
    const friendsQuery = await supabase.from("friends").select("user_id", { count: "exact", head: true }).eq("user_id", id);
    setStats({
      whispers: whispersQuery.count ?? loadedPosts.length,
      friends: friendsQuery.count ?? null,
      reactions: 0,
      views,
    });
  }, []);

  const load = useCallback(async () => {
    if (mode === "own" && viewerId) {
      const [row, mine, wallet] = await Promise.all([fetchProfile(viewerId), fetchMyPosts(viewerId, 40), fetchWallet(viewerId)]);
      setProfile(row);
      setDisplayName(row?.display_name ?? row?.username ?? "");
      setBio(row?.bio ?? "");
      setPosts(mine);
      setBalance(wallet?.balance ?? 0);
      void loadStats(viewerId, mine);
      setLoading(false);
      setRefreshing(false);
      return;
    }
    let id = subjectIdProp ?? "";
    if (!id && usernameParam) {
      const byName = await fetchProfileByUsername(usernameParam);
      id = byName?.id ?? "";
    }
    if (!id) { setLoading(false); return; }
    setSubjectId(id);
    const [row, mine] = await Promise.all([fetchProfile(id), fetchMyPosts(id, 40)]);
    setProfile(row);
    setPosts(mine);
    void loadStats(id, mine);
    setLoading(false);
    setRefreshing(false);
  }, [mode, viewerId, subjectIdProp, usernameParam, loadStats]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const tabList = useMemo(() => (mode === "user" ? PROFILE_TABS.filter((tab) => tab.key !== "saved") : PROFILE_TABS), [mode]);

  const tabRows: TabRow[] = useMemo(() => {
    if (activeTab === "media") return posts.filter(p => p.has_image).map(post => ({ key: post.id, post, uri: post.image_preview ?? null }));
    if (activeTab === "replies") return posts.filter(p => Boolean(p.parent_post_id)).map(post => ({ key: post.id, post, header: "↩ Reply" }));
    if (activeTab === "saved") return savedRows.map(post => ({ key: post.id, post }));
    return posts.filter(p => !p.parent_post_id).map(post => ({ key: post.id, post }));
  }, [activeTab, posts, savedRows]);

  const verifiedBadge = mode === "own" ? Boolean(verification?.verified) : false;
  const name = profile?.display_name || profile?.username || (mode === "own" ? "You" : fallbackName);

  const statsItems: ProfileStat[] = [
    { key: "whispers", label: "Whispers", value: stats.whispers },
    { key: "friends", label: "Friends", value: stats.friends, onPress: mode === "own" ? () => router.push("/friends") : undefined },
    { key: "reactions", label: "Reactions", value: stats.reactions },
    { key: "views", label: "Views", value: stats.views },
  ];

  const header = (
    <View style={styles.headerContainer}>
      <View style={styles.headerTopActions}>
        <LinearGradient colors={GRADIENT_COLORS} style={styles.coinPill}>
          <Text style={styles.coinPillText}>💎 {balance === null ? "—" : formatCoins(balance)}</Text>
        </LinearGradient>
        <Pressable onPress={() => setEditing(true)} style={styles.editButton}>
          <BlurView intensity={70} tint="dark" style={styles.editButtonBlur}>
             <Ionicons name="pencil" size={16} color="#FFFFFF" />
             <Text style={styles.editButtonText}>Edit profile</Text>
          </BlurView>
        </Pressable>
      </View>

      <View style={styles.avatarSection}>
         <View style={styles.avatarRingWrap}>
            <LinearGradient colors={GRADIENT_COLORS} style={styles.avatarRing}>
               <View style={styles.avatarInner}>
                 <Avatar authorId={resolvedId || undefined} size={90} imageUrl={profile?.avatar_url} ring={false} />
               </View>
            </LinearGradient>
            {mode === "own" && (
              <Pressable onPress={() => {}} style={styles.cameraBadge}>
                <LinearGradient colors={GRADIENT_COLORS} style={StyleSheet.absoluteFill} />
                <Ionicons name="camera" size={14} color="#FFFFFF" />
              </Pressable>
            )}
         </View>
      </View>

      <View style={styles.identity}>
        <View style={styles.nameRow}>
          <Text style={styles.displayName}>{name}</Text>
          {verifiedBadge && <VerifiedBadge />}
        </View>
        <MaskedView style={styles.handleMask} maskElement={<Text style={styles.handleText}>@{profile?.username ?? "set-username"}</Text>}>
          <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
        </MaskedView>
        {profile?.bio && <Text style={styles.bioText}>{profile.bio}</Text>}
      </View>

      <BlurView intensity={70} tint="dark" style={styles.statsCard}>
        <StatRow stats={statsItems} />
      </BlurView>

      <View style={styles.analyticsSection}>
         <Pressable style={styles.analyticsButton}>
           <LinearGradient colors={["rgba(255,255,255,0.05)", "rgba(255,255,255,0.1)"]} style={styles.analyticsFill}>
             <Ionicons name="bar-chart" size={16} color={COLORS.cyan} />
             <Text style={styles.analyticsText}>My Analytics</Text>
           </LinearGradient>
         </Pressable>
         <View style={styles.optionsRow}>
            <Pressable style={styles.iconAction}><BlurView intensity={70} tint="dark" style={styles.iconActionBlur}><Ionicons name="notifications-outline" size={20} color="#FFFFFF" /></BlurView></Pressable>
            <Pressable onPress={() => setAccountSheet(true)} style={styles.iconAction}><BlurView intensity={70} tint="dark" style={styles.iconActionBlur}><Ionicons name="ellipsis-horizontal" size={20} color="#FFFFFF" /></BlurView></Pressable>
         </View>
      </View>

      <BlurView intensity={70} tint="dark" style={styles.linkCard}>
        <Ionicons name="link" size={18} color={COLORS.cyan} />
        <Text style={styles.linkText} numberOfLines={1}>{whisperLinkLabel(profile?.username)}</Text>
        <Pressable onPress={() => {}} style={styles.copyButton}><Text style={styles.copyText}>Copy</Text></Pressable>
      </BlurView>

      <View style={styles.tabBarSection}>
        <ProfileTabBar active={activeTab} tabs={tabList} onChange={setActiveTab} />
      </View>
    </View>
  );

  return (
    <Screen padded={false} edges={["left", "right"]}>
      <Animated.View entering={FadeIn} style={styles.container}>
        <FlatList
          data={tabRows}
          numColumns={activeTab === "media" ? 3 : 2}
          keyExtractor={(item) => item.key}
          contentContainerStyle={styles.list}
          columnWrapperStyle={activeTab !== "media" ? styles.gridRow : undefined}
          ListHeaderComponent={header}
          refreshControl={<RefreshControl refreshing={refreshing} tintColor={COLORS.cyan} onRefresh={() => { setRefreshing(true); void load(); }} />}
          renderItem={({ item, index }) => (
            <Animated.View entering={FadeInDown.delay(index * 30).springify()} style={activeTab === "media" ? { flex: 1 / 3 } : { flex: 1 / 2 }}>
              {activeTab === "media" ? (
                <MediaCell uri={item.uri ?? null} onPress={() => {}} />
              ) : (
                <ProfileGridCard
                  body={item.post.body}
                  likeCount={item.post.like_count}
                  replyCount={item.post.reply_count}
                  onPress={() => router.push({ pathname: "/whisper-detail", params: { postId: item.post.id } })}
                />
              )}
            </Animated.View>
          )}
          ListEmptyComponent={
            loading ? (
              <View style={{ padding: 16, gap: 12, flexDirection: "row", flexWrap: "wrap" }}>
                <Shimmer width="47%" height={120} borderRadius={RADIUS.lg} />
                <Shimmer width="47%" height={120} borderRadius={RADIUS.lg} />
                <Shimmer width="47%" height={120} borderRadius={RADIUS.lg} />
                <Shimmer width="47%" height={120} borderRadius={RADIUS.lg} />
              </View>
            ) : (
              <View style={{ padding: 20 }}>
                <EmptyState icon="ghost-outline" title="No whispers yet" />
              </View>
            )
          }
        />

        {mode === "own" && (
          <Pressable onPress={() => router.push("/create-whisper")} style={styles.fab}>
             <BlurView intensity={70} tint="dark" style={styles.fabBlur}>
               <LinearGradient colors={GRADIENT_COLORS} style={styles.fabIcon}>
                 <Ionicons name="sparkles" size={28} color="#FFFFFF" />
               </LinearGradient>
             </BlurView>
          </Pressable>
        )}
      </Animated.View>

      <AccountOptionsSheet visible={accountSheet} onClose={() => setAccountSheet(false)} profile={profile} verification={verification} onAskAi={() => {}} />

      <Sheet visible={editing} onClose={() => setEditing(false)} title="Edit Profile">
        <BlurView intensity={85} tint="dark" style={styles.sheetContent}>
           <Field label="Display Name" value={displayName} onChangeText={setDisplayName} />
           <Field label="Bio" value={bio} onChangeText={setBio} multiline />
           <GradientButton label="Save Changes" onPress={() => setEditing(false)} fullWidth />
        </BlurView>
      </Sheet>
    </Screen>
  );
}

const makeStyles = () => StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  list: { paddingBottom: TAB_BAR_SPACE + 80 },
  headerContainer: { paddingHorizontal: 16, paddingTop: 12 },
  headerTopActions: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  coinPill: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999 },
  coinPillText: { color: COLORS.contrast, fontSize: 13, fontWeight: "900" },
  editButton: { borderRadius: 999, overflow: "hidden", borderWidth: 1, borderColor: GLASS.card.border },
  editButtonBlur: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: GLASS.card.bg },
  editButtonText: { color: COLORS.text, fontSize: 13, fontWeight: "700" },
  avatarSection: { alignItems: "center", marginTop: 20 },
  avatarRingWrap: { position: "relative" },
  avatarRing: { width: 104, height: 104, borderRadius: 52, padding: 3, alignItems: "center", justifyContent: "center" },
  avatarInner: { width: 98, height: 98, borderRadius: 49, backgroundColor: COLORS.background, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  cameraBadge: { position: "absolute", bottom: 2, right: 2, width: 28, height: 28, borderRadius: 14, borderWidth: 3, borderColor: COLORS.background, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  identity: { alignItems: "center", marginTop: 16, gap: 4 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  displayName: { color: COLORS.text, fontSize: 24, fontWeight: "900" },
  handleMask: { width: 200, height: 20 },
  handleText: { fontSize: 16, fontWeight: "800", textAlign: "center" },
  bioText: { color: COLORS.textSoft, fontSize: 14, textAlign: "center", marginTop: 8, lineHeight: 20 },
  statsCard: { marginTop: 24, borderRadius: 20, overflow: "hidden", borderWidth: 1, borderColor: GLASS.card.border, backgroundColor: GLASS.card.bg, padding: 4 },
  analyticsSection: { flexDirection: "row", gap: 10, marginTop: 16 },
  analyticsButton: { flex: 1, borderRadius: 16, overflow: "hidden", borderWidth: 1, borderColor: COLORS.cyanSoft },
  analyticsFill: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 12 },
  analyticsText: { color: COLORS.text, fontSize: 14, fontWeight: "800" },
  optionsRow: { flexDirection: "row", gap: 10 },
  iconAction: { width: 48, height: 48, borderRadius: 16, overflow: "hidden", borderWidth: 1, borderColor: GLASS.card.border },
  iconActionBlur: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: GLASS.card.bg },
  linkCard: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 16, borderRadius: 16, overflow: "hidden", borderWidth: 1, borderColor: GLASS.card.border, backgroundColor: GLASS.card.bg, padding: 12 },
  linkText: { flex: 1, color: COLORS.cyan, fontSize: 13, fontWeight: "700" },
  copyButton: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: GLASS.buttonSecondary.bg },
  copyText: { color: COLORS.muted, fontSize: 12, fontWeight: "700" },
  tabBarSection: { marginTop: 24 },
  gridRow: { gap: 12, paddingHorizontal: 16, marginBottom: 12 },
  fab: { position: "absolute", bottom: TAB_BAR_SPACE + 20, right: 16, width: 64, height: 64, borderRadius: 32, overflow: "hidden" },
  fabBlur: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: GLASS.card.bg },
  fabIcon: { width: "100%", height: "100%", alignItems: "center", justifyContent: "center", opacity: 0.9 },
  sheetContent: { padding: 20, gap: 16, borderTopLeftRadius: 32, borderTopRightRadius: 32 },
});
