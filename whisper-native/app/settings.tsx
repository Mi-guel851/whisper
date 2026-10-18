import { safeErrorMessage } from "@/lib/errors";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { CoinBadge } from "@/components/CoinBadge";
import { Screen } from "@/components/Screen";
import { Sheet, SheetRow } from "@/components/Sheet";
import { Toggle } from "@/components/Toggle";
import { maskAddress, fetchWallet } from "@/lib/coins";
import { hapticsEnabled, setHapticsEnabled, vibrate } from "@/lib/haptics";
import { appVersion, detachNotifications } from "@/lib/push";
import { supabase } from "@/lib/supabase";
import {
  getBubblesEnabled,
  getMessagePreviewMode,
  setBubblesEnabled,
  setMessagePreviewMode,
} from "@/lib/notificationPolicy";
import { syncDeviceMessagePreview } from "@/lib/push";
import {
  BUBBLES_COPY,
  DEFAULT_PREVIEW_MODE,
  PREVIEW_COPY,
  PREVIEW_MODES,
  type PreviewMode,
} from "@/lib/notificationPolicyCore";
import {
  DEFAULT_PREFS,
  fetchNotificationPrefs,
  fetchProfile,
  primeProfileCache,
  saveNotificationPref,
  whisperLink,
  type NotificationPrefs,
} from "@/lib/profile";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { COLORS, GLASS, RADIUS, useStyles } from "@/lib/theme";
import type { Profile } from "@/lib/types";

/**
 * Settings — Appearance removed (now only in AccountOptionsSheet).
 *
 * Dark is the fresh-launch default and a chosen theme belongs to the DEVICE:
 * it survives a restart and it survives signing out (lib/ThemeProvider.tsx).
 * The old note here claimed light was the default after login until changed —
 * that stopped being true when the app went dark-first, and the mismatch is the
 * paper trail of the bug where an explicit pick was overwritten on the next
 * cold start by `profiles.theme_preference`'s column default.
 */
export default function Settings() {
  const styles = useStyles(makeStyles);
  const { session, signOut, userId, refreshPush } = useSession();
  const { showToast } = useToast();

  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULT_PREFS);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [haptics, setHaptics] = useState(hapticsEnabled());
  const [previewMode, setPreviewMode] = useState<PreviewMode>(DEFAULT_PREVIEW_MODE);
  const [bubbles, setBubbles] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getMessagePreviewMode().then((mode) => {
      if (!cancelled) setPreviewMode(mode);
    });
    void getBubblesEnabled().then((enabled) => {
      if (!cancelled) setBubbles(enabled);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const [savingKey, setSavingKey] = useState<keyof NotificationPrefs | null>(null);

  const load = useCallback(async () => {
    if (!userId) return;

    const [loadedPrefs, row, wallet] = await Promise.all([
      fetchNotificationPrefs(userId),
      fetchProfile(userId),
      fetchWallet(userId),
    ]);

    setPrefs(loadedPrefs);
    setProfile(row);
    setBalance(wallet?.balance ?? 0);
    setAddress(wallet?.wallet_address ?? null);
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const routedToCompletion = React.useRef(false);
  useEffect(() => {
    if (!profile || routedToCompletion.current) return;
    if (profile.profile_completed === false) {
      routedToCompletion.current = true;
      router.replace("/complete-profile");
    }
  }, [profile]);

  const flip = async (key: keyof NotificationPrefs, value: boolean) => {
    if (!userId || savingKey) return;

    setSavingKey(key);
    const previous = prefs[key];
    setPrefs((current) => ({ ...current, [key]: value }));

    try {
      await saveNotificationPref(userId, key, value);
      if (key === "push_notifications" && value) await refreshPush();
      if (key === "push_notifications" && !value) await detachNotifications();
    } catch (error) {
      setPrefs((current) => ({ ...current, [key]: previous }));
      showToast(safeErrorMessage(error, "Couldn't save that setting."), {
        variant: "error",
      });
    } finally {
      setSavingKey(null);
    }
  };

  /* USERNAME — the same edit the website's profile sheet performs
     (components/EditProfileModal.tsx): 3–24 characters of [a-z0-9_.], saved
     straight to `profiles.username` under the signed-in user's id. The
     database's unique index is the referee; 23505 is the one failure with a
     message a person can act on. Until now this row only toasted "changed on
     the website" — the link, the share card and every @mention read this
     field, so native needed the edit too. */
  const [usernameOpen, setUsernameOpen] = useState(false);
  const [usernameDraft, setUsernameDraft] = useState("");
  const [usernameSaving, setUsernameSaving] = useState(false);

  const openUsernameEditor = useCallback(() => {
    setUsernameDraft(profile?.username ?? "");
    setUsernameOpen(true);
  }, [profile?.username]);

  const usernameError = useMemo(() => {
    if (!usernameDraft) return "Username is required";
    if (usernameDraft.length < 3) return "At least 3 characters";
    return null;
  }, [usernameDraft]);

  const usernameDirty = usernameDraft !== (profile?.username ?? "");
  const canSaveUsername = usernameOpen && usernameDirty && !usernameError && !usernameSaving;

  const saveUsername = useCallback(async () => {
    if (!userId || !canSaveUsername) return;
    setUsernameSaving(true);
    const clean = usernameDraft.trim();
    const { error } = await supabase
      .from("profiles")
      .update({ username: clean })
      .eq("id", userId);
    setUsernameSaving(false);

    if (error) {
      // 23505 is Postgres' unique_violation — the username is taken.
      const duplicate = error.code === "23505" || /duplicate|unique/i.test(error.message);
      showToast(
        duplicate ? "That username is already taken." : safeErrorMessage(error, "Couldn't save that username."),
        { variant: "error" }
      );
      return;
    }

    setProfile((current) => (current ? { ...current, username: clean } : current));
    /* The profile row is cached app-wide (`fetchProfile`), and the share card
       resolves this account's whisper link through that cache — without this
       prime, a card shared right after the edit would still carry the old
       username until the cache aged out. This is the helper's documented
       purpose: optimistic edit support. Skipped when the row never loaded,
       so a half-empty Profile is never written into the cache. */
    if (profile) {
      await primeProfileCache(userId, { ...profile, username: clean });
    }
    vibrate("success");
    showToast("Username updated", { variant: "success" });
    setUsernameOpen(false);
  }, [canSaveUsername, profile, showToast, userId, usernameDraft]);

  const rows: { key: keyof NotificationPrefs; label: string; detail: string; icon: keyof typeof Ionicons.glyphMap }[] = [
    {
      key: "push_notifications",
      label: "Push notifications",
      detail: "The master switch — off means nothing is delivered",
      icon: "notifications-outline",
    },
    {
      key: "notify_feed_posts",
      label: "New feed posts",
      detail: "When somebody posts to the public feed",
      icon: "sparkles-outline",
    },
    {
      key: "notify_replies",
      label: "Replies",
      detail: "When somebody answers one of your whispers",
      icon: "chatbubble-ellipses-outline",
    },
    {
      key: "notify_friend_requests",
      label: "Friend requests",
      detail: "When somebody asks to be friends",
      icon: "person-add-outline",
    },
    {
      key: "notify_coin_transfers",
      label: "Coin transfers",
      detail: "When coins arrive in your wallet",
      icon: "logo-bitcoin",
    },
    {
      key: "notify_calls",
      label: "Calls",
      detail: "Incoming and missed calls",
      icon: "call-outline",
    },
  ];

  return (
    <Screen padded={false}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={10} accessibilityLabel="Go back">
          <Ionicons name="chevron-back" size={24} color={COLORS.text} />
        </Pressable>
        <Text style={styles.headerTitle}>Settings</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        <Section title="Wallet">
          <View style={styles.walletRow}>
            {/* A balance in a settings list is a dead end unless it opens the
                wallet. Same pill the headers wear, same destination. */}
            <CoinBadge balance={balance} variant="prominent" onPress={() => router.push("/coins")} />
          </View>

          {address && (
            <Pressable
              onPress={() => {
                void Clipboard.setStringAsync(address)
                  .then(() => showToast("Address copied", { variant: "subtle" }))
                  .catch(() => showToast("Couldn't copy the address.", { variant: "error" }));
              }}
              style={styles.addressRow}
              accessibilityLabel="Copy your wallet address"
            >
              <Ionicons name="wallet-outline" size={15} color={COLORS.cyan} />
              <View style={styles.addressText}>
                <Text style={styles.addressLabel}>Your Whispers address</Text>
                <Text style={styles.addressValue}>{maskAddress(address)}</Text>
              </View>
              <Ionicons name="copy-outline" size={15} color={COLORS.subtle} />
            </Pressable>
          )}
        </Section>

        <Section title="Notifications" subtitle="What reaches your phone">
          {rows.map((row) => (
            <SettingRow
              key={row.key}
              icon={row.icon}
              label={row.label}
              detail={row.detail}
              value={prefs[row.key]}
              disabled={savingKey === row.key || !prefs.push_notifications}
              onChange={(value) => void flip(row.key, value)}
            />
          ))}
        </Section>

        <Section title="Message previews" subtitle="What a message notification shows on your lock screen">
          {PREVIEW_MODES.map((mode) => (
            <SheetRow
              key={mode}
              icon={previewMode === mode ? "checkmark-circle" : "ellipse-outline"}
              label={PREVIEW_COPY[mode].label}
              detail={PREVIEW_COPY[mode].detail}
              showChevron={false}
              onPress={() => {
                if (mode === previewMode) return;
                setPreviewMode(mode);
                void setMessagePreviewMode(mode)
                  .then(async () => {
                    // The server decides what a background push may say, so the
                    // choice has to reach it. Until it does, the server keeps the
                    // safe default ("sender"), which never shows message text.
                    const synced = await syncDeviceMessagePreview(mode);
                    showToast(
                      synced
                        ? `Message previews: ${PREVIEW_COPY[mode].label}`
                        : "Saved on this phone. It will reach the server the next time the app connects.",
                      { variant: "subtle" }
                    );
                  })
                  .catch(() => showToast("Couldn't save that setting. Try again.", { variant: "error" }));
              }}
            />
          ))}
          <Text style={styles.settingDetail}>
            Android decides how notifications look and whether they show on the lock screen, and a channel's own settings can override this choice. Full preview is the only setting that shows message words on the lock screen.
          </Text>
          <SheetRow
            icon="musical-notes-outline"
            label="Notification sounds"
            detail="Choose a sound for messages, calls, friend requests and public activity"
            onPress={() => router.push("/notification-sounds")}
          />
          <SheetRow
            icon="options-outline"
            label="Open Android notification settings"
            detail="Sound, importance and lock-screen behavior for each kind of alert"
            onPress={() => {
              void Linking.openSettings().catch(() =>
                showToast("Couldn't open Android settings. Open Whisper's App info and review Notifications.", { variant: "error" })
              );
            }}
          />
        </Section>

        {/* Conversation presentation is its own decision, not a preview one: it
            changes how a chat's notifications are GROUPED, never what they say. */}
        <Section title="Conversation notifications" subtitle="Conversations space and chat bubbles">
          <SettingRow
            icon="chatbubbles-outline"
            label={BUBBLES_COPY.label}
            detail={BUBBLES_COPY.detail}
            value={bubbles}
            onChange={(value) => {
              setBubbles(value);
              void setBubblesEnabled(value).catch(() =>
                showToast("Couldn't save that setting. Try again.", { variant: "error" })
              );
            }}
          />
          <Text style={styles.settingDetail}>
            On Android 11 and newer each chat is grouped under Conversations in the shade. A bubble can also float over other apps, but only if bubbles are allowed for Whisper in your phone's notification settings — Android decides, and this switch only asks.
          </Text>
        </Section>

        {Platform.OS === "android" ? (
          <Section title="Background & call alerts" subtitle="Android controls full-screen and battery access">
            <SheetRow
              icon="call-outline"
              label="Review call alert permissions"
              detail="Allow notifications and full-screen alerts if Android offers the setting."
              onPress={() => {
                void Linking.openSettings().catch(() =>
                  showToast("Couldn't open Android settings. Open Whisper's App info and review Notifications.", { variant: "error" })
                );
              }}
            />
            <SheetRow
              icon="battery-charging-outline"
              label="Review app battery settings"
              detail="For fewer delayed call alerts, choose Unrestricted if your Android version offers it."
              onPress={() => {
                void Linking.openSettings().catch(() =>
                  showToast("Couldn't open Android settings. Open Whisper's App info and review Battery and Notifications.", { variant: "error" })
                );
              }}
            />
            <Text style={styles.settingDetail}>
              Android and some phone makers can pause background delivery. Whisper cannot disable battery optimization or keep running forever without your choice in system settings.
            </Text>
          </Section>
        ) : null}

        <Section title="Discoverability">
          <SettingRow
            icon="scan-outline"
            label="Appear in Find a Match"
            detail="Let the radar find you — by your country only, never a location"
            value={prefs.find_a_match_enabled}
            disabled={savingKey === "find_a_match_enabled"}
            onChange={(value) => void flip("find_a_match_enabled", value)}
          />
        </Section>

        <Section title="Feel">
          <SettingRow
            icon="pulse-outline"
            label="Haptics"
            detail="A small tap when something happens"
            value={haptics}
            onChange={(value) => {
              setHaptics(value);
              setHapticsEnabled(value);
              if (value) vibrate("select");
            }}
          />
        </Section>

        <Section title="Account">
          <SheetRow
            icon="bar-chart-outline"
            label="Analytics"
            detail="Activity and engagement overview"
            onPress={() => router.push("/analytics")}
          />
          <SheetRow
            icon="shield-checkmark-outline"
            label="Activity log"
            detail="Recent sign-ins on this device"
            onPress={() => router.push("/activity-log")}
          />
          <SheetRow
            icon="ban-outline"
            label="Blocked accounts"
            detail="A block pauses messages and calls — unblock whenever you like"
            onPress={() => router.push("/blocklist")}
          />
          <SheetRow
            icon="at-outline"
            label="Username"
            detail={profile?.username ? `@${profile.username}` : "Not set"}
            onPress={openUsernameEditor}
          />
          <SheetRow
            icon="link-outline"
            label="Your whisper link"
            detail={whisperLink(profile?.username)}
            onPress={() => {
              void Clipboard.setStringAsync(whisperLink(profile?.username))
                .then(() => showToast("Link copied", { variant: "subtle" }))
                .catch(() => showToast("Couldn't copy that link.", { variant: "error" }));
            }}
          />
          <SheetRow
            icon="refresh-outline"
            label="Resync notifications"
            detail="Re-register this device for push"
            onPress={() => {
              void refreshPush().then(() => showToast("Notifications resynced", { variant: "success" }));
            }}
          />
          <SheetRow
            icon="newspaper-outline"
            label="Public Feed"
            detail="Whispers from across Whisper"
            onPress={() => router.push("/(tabs)/feed")}
          />
          <SheetRow
            icon="shield-checkmark-outline"
            label="Privacy policy"
            detail="Anonymous by design — we never ask for your real name"
            onPress={() => {
              showToast("Whispers are anonymous. Only your email is on file.", { variant: "subtle" });
              router.push({ pathname: "/legal", params: { slug: "privacy" } });
            }}
          />
          <SheetRow
            icon="document-text-outline"
            label="Terms of service"
            detail="The rules of the road"
            onPress={() => router.push({ pathname: "/legal", params: { slug: "terms" } })}
          />
          <SheetRow
            icon="people-outline"
            label="Community guidelines"
            detail="What keeps Whisper kind"
            onPress={() => router.push({ pathname: "/legal", params: { slug: "guidelines" } })}
          />
          {/* Sign out, in the app that had none. `signOut` owns the navigation
              (lib/session.tsx dismisses the whole stack to the start surface), so
              this row must not add a second push behind it — two navigations on
              one sign-out is how a logout ends up looking like it half worked. */}
          <SheetRow
            icon="log-out-outline"
            label="Sign out of this device"
            detail="Your theme and settings stay on the phone"
            onPress={() => {
              void signOut().then(() => showToast("Signed out", { variant: "subtle" }));
            }}
          />
        </Section>

        <Section title="About">
          <View style={styles.aboutRow}>
            <Text style={styles.aboutLabel}>Version</Text>
            <Text style={styles.aboutValue}>{appVersion()}</Text>
          </View>
          <View style={styles.aboutRow}>
            <Text style={styles.aboutLabel}>Signed in as</Text>
            <Text style={styles.aboutValue} numberOfLines={1}>
              {session?.user?.email ?? "—"}
            </Text>
          </View>
          <SheetRow
            icon="compass-outline"
            label="Discover Whisper"
            detail="Games, friends and more"
            onPress={() => router.push("/discover")}
          />
          <SheetRow
            icon="globe-outline"
            label="Open the website"
            onPress={() => {
              void Linking.openURL(process.env.EXPO_PUBLIC_SITE_URL || "https://whisper-anonymous.vercel.app");
            }}
          />
        </Section>

        <Text style={styles.footer}>
          Whisper keeps no history of who sent what. Deleting the app deletes the device token with it.
        </Text>
      </ScrollView>

      {/* Username editor — the native twin of the website's EditProfileModal
          username field, one field at a time. */}
      <Sheet
        visible={usernameOpen}
        onClose={() => {
          if (!usernameSaving) setUsernameOpen(false);
        }}
        title="Username"
        subtitle="Letters, numbers, dots and underscores — 3 to 24 characters"
      >
        <View style={styles.usernameField}>
          <Text style={styles.usernamePrefix}>@</Text>
          <TextInput
            value={usernameDraft}
            onChangeText={(text) =>
              setUsernameDraft(text.replace(/[^a-zA-Z0-9_.]/g, "").toLowerCase())
            }
            maxLength={24}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            placeholder="username"
            placeholderTextColor={COLORS.subtle}
            style={styles.usernameInput}
            editable={!usernameSaving}
          />
        </View>
        <Text style={styles.usernamePreview} numberOfLines={1}>
          {whisperLink(usernameDraft || "username")}
        </Text>
        {usernameError ? <Text style={styles.usernameError}>{usernameError}</Text> : null}
        <Pressable
          onPress={() => void saveUsername()}
          disabled={!canSaveUsername}
          style={({ pressed }) => [
            styles.usernameSave,
            !canSaveUsername && styles.usernameSaveDisabled,
            pressed && canSaveUsername && styles.usernameSavePressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Save username"
          accessibilityState={{ disabled: !canSaveUsername, busy: usernameSaving }}
        >
          <Text style={styles.usernameSaveText}>
            {usernameSaving ? "Saving…" : "Save username"}
          </Text>
        </Pressable>
      </Sheet>
    </Screen>
  );
}

function Section({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle}>{title}</Text>
        {subtitle ? <Text style={styles.sectionSub}>{subtitle}</Text> : null}
      </View>

      <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} blurMethod={BLUR_METHOD} style={styles.sectionCard}>
        <View style={styles.sectionInner}>{children}</View>
      </BlurView>
    </View>
  );
}

function SettingRow({
  icon,
  label,
  detail,
  value,
  onChange,
  disabled = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  detail: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const dim = useSharedValue(disabled ? 0.45 : 1);

  useEffect(() => {
    dim.value = withTiming(disabled ? 0.45 : 1, { duration: 180, easing: Easing.out(Easing.cubic) });
  }, [dim, disabled]);

  const style = useAnimatedStyle(() => ({ opacity: dim.value }));

  return (
    <Animated.View style={style}>
      <View style={styles.settingRow}>
        <View style={styles.settingIcon}>
          <Ionicons name={icon} size={17} color={COLORS.cyan} />
        </View>

        <View style={styles.settingText}>
          <Text style={styles.settingLabel}>{label}</Text>
          <Text style={styles.settingDetail}>{detail}</Text>
        </View>

        <Toggle value={value} onChange={onChange} disabled={disabled} />
      </View>
    </Animated.View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingTop: 14,
      paddingBottom: 10,
    },
    headerTitle: { color: COLORS.text, fontSize: 18, fontWeight: "900" },
    headerSpacer: { width: 24 },

    scroll: { paddingHorizontal: 16, paddingBottom: 40, gap: 18 },

    section: { gap: 8 },
    sectionHead: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" },
    sectionTitle: {
      color: COLORS.muted,
      fontSize: 11.5,
      fontWeight: "800",
      letterSpacing: 0.7,
      textTransform: "uppercase",
    },
    sectionSub: { color: COLORS.subtle, fontSize: 11 },
    sectionCard: {
      borderRadius: RADIUS.xl,
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: GLASS.card.bg,
      overflow: "hidden",
    },
    sectionInner: { paddingHorizontal: 14, paddingVertical: 4 },

    usernameField: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
      borderWidth: 1,
      borderColor: GLASS.input.border,
      borderRadius: GLASS.input.radius,
      backgroundColor: GLASS.input.bg,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    usernamePrefix: { color: COLORS.muted, fontSize: 16, fontWeight: "800" },
    usernameInput: { flex: 1, color: COLORS.text, fontSize: 16, fontWeight: "700", paddingVertical: 0 },
    usernamePreview: { color: COLORS.subtle, fontSize: 12, marginTop: 8 },
    usernameError: { color: COLORS.danger, fontSize: 12, marginTop: 8, fontWeight: "700" },
    usernameSave: {
      minHeight: 50,
      borderRadius: RADIUS.lg,
      backgroundColor: COLORS.cyan,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 16,
    },
    usernameSaveDisabled: { opacity: 0.45 },
    usernameSavePressed: { opacity: 0.85 },
    usernameSaveText: { color: "#ffffff", fontSize: 14.5, fontWeight: "900" },

    walletRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12 },
    addressRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: GLASS.border,
    },
    addressText: { flex: 1 },
    addressLabel: { color: COLORS.muted, fontSize: 11, fontWeight: "700" },
    addressValue: { color: COLORS.text, fontSize: 13.5, fontWeight: "700", marginTop: 2, letterSpacing: 0.4 },

    settingRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12 },
    settingIcon: {
      width: 34,
      height: 34,
      borderRadius: 12,
      backgroundColor: COLORS.cyanSoft,
      alignItems: "center",
      justifyContent: "center",
    },
    settingText: { flex: 1 },
    settingLabel: { color: COLORS.text, fontSize: 14.5, fontWeight: "700" },
    settingDetail: { color: COLORS.muted, fontSize: 11.5, marginTop: 2, lineHeight: 16 },

    aboutRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingVertical: 12,
    },
    aboutLabel: { color: COLORS.muted, fontSize: 13, fontWeight: "600" },
    aboutValue: { color: COLORS.text, fontSize: 13, fontWeight: "700", flexShrink: 1 },

    footer: { color: COLORS.subtle, fontSize: 11, textAlign: "center", lineHeight: 16, paddingHorizontal: 12, marginTop: 8 },
  });
