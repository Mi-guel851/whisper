import { PopupTextInput } from "@/components/PopupTextInput";
import { useTheme } from "@/lib/ThemeProvider";
import { settingsSectionMatch, SETTINGS_SEARCH_INDEX } from "../../shared/settingsSearch";
import { createContext, useContext } from "react";
import { LanguageRegionSettings } from "@/components/LanguageRegionSettings";
import { borderlessPopupStyle } from "@/lib/popupChrome";
import { cancelAnimation } from "react-native-reanimated";
import { safeErrorMessage } from "@/lib/errors";
import { siteUrl } from "@/lib/publicUrls";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { BlurView } from "@/lib/safeBlur";
import { BLUR_METHOD } from "@/lib/blur";
import * as Clipboard from "expo-clipboard";
import { router, useFocusEffect } from "expo-router";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Linking, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { Screen } from "@/components/Screen";
import { Sheet, SheetRow } from "@/components/Sheet";
import { prefetchRouteOnPressIn } from "@/lib/routePrefetch";
import { Toggle } from "@/components/Toggle";
import { useAccount } from "@/lib/account";
import { SkeletonBox, SkeletonRegion } from "@/components/skeleton/primitives";
import { hapticsEnabled, setHapticsEnabled, vibrate } from "@/lib/haptics";
import { animatedEmojisEnabled, loadAnimatedEmojiPreference, setAnimatedEmojisEnabled } from "@/lib/animatedEmojiPreference";
import { animatedEmojiController } from "../../shared/animatedEmoji";
import { appVersion, detachNotifications } from "@/lib/push";
import * as Updates from "expo-updates";
import { bundleLabel } from "@/lib/updateInfo";
import { openNotificationSettings } from "@/lib/backgroundPresence";
import { RINGING_CHANNEL_ID } from "@/lib/calls/incomingCallChannelCore";
import { scheduleIdleTask } from "@/lib/idleTask";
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
  fetchAccountMessagePrefs,
  fetchNotificationPrefs,
  saveAccountMessagePref,
  saveNotificationPref,
  whisperLink,
  type NotificationPrefs,
} from "@/lib/profile";
import { useSession } from "@/lib/session";
import { ROUTES } from "@/constants/routes";
import { useToast } from "@/lib/toast";
import { COLORS, GLASS, RADIUS, cardMaterial, useStyles } from "@/lib/theme";
import { CardSheen } from "@/components/ui/CardSheen";
import { useVerifiedState } from "@/lib/verified";
import { VERIFIED_ONLY_DMS_COPY, canEnableVerifiedOnlyDms } from "../../shared/verifiedDms";
import { CHAT_AUTO_DELETE_24H_COLUMN, CHAT_EXPIRY_COPY } from "../../shared/chatExpiry";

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
const SettingsQuery = createContext("");
export default function Settings() {
  const styles = useStyles(makeStyles);
  const { session, signOut, userId, refreshPush } = useSession();
  const { showToast } = useToast();
  const { themeId, resolvedTheme } = useTheme();
  const appearanceLabel = resolvedTheme === "mono" ? "Black & White" : "Dark";
  const [search, setSearch] = useState("");
  const [languageOpen, setLanguageOpen] = useState(false);

  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULT_PREFS);
  /* IDENTITY AND BALANCE COME FROM THE SHARED STORE, NOT A PRIVATE QUERY.
   *
   * This screen used to run its own `fetchProfile` + `fetchWallet` on every
   * mount and start from `balance = null`; worse, a failed wallet read was
   * written as `0`, so an offline user was shown an empty wallet they did not
   * have. Both values already live in `lib/account`, hydrated with the session
   * and reconciled in the background — reading them here paints instantly and
   * removes two redundant requests per settings open. */
  const account = useAccount(userId);
  const profile = account.profile;
  /* No invented identity: before ANY cached or server answer lands, the two
     identity rows skeleton instead of claiming "Not set" and a bogus link. */
  const identityKnown = profile !== null || account.syncedAt > 0;
  const [haptics, setHaptics] = useState(hapticsEnabled());
  /* Read from the same hydrated cache the chat rows use, so the switch and the
     bubbles can never disagree mid-session. The value is already known at
     module load for the common case; the idle task below only fills it in when
     the app cold-started straight into Settings. */
  const [animatedEmojis, setAnimatedEmojis] = useState(animatedEmojisEnabled());
  const [previewMode, setPreviewMode] = useState<PreviewMode>(DEFAULT_PREVIEW_MODE);
  const [bubbles, setBubbles] = useState(false);
  /* Same reason as the channel above: these two reads resolve on a later tick
     and set state, which re-renders the whole settings list. Landing that in
     the middle of the push animation is a second full paint the transition has
     to share the thread with. Deferred to idle, both settle once the screen is
     up. The `cancelled` guard is unchanged: a read that resolves after the
     screen is gone still writes nothing. */
  useEffect(() => {
    let cancelled = false;
    const task = scheduleIdleTask(() => {
      void getMessagePreviewMode().then((mode) => {
        if (!cancelled) setPreviewMode(mode);
      });
      void getBubblesEnabled().then((enabled) => {
        if (!cancelled) setBubbles(enabled);
      });
      void loadAnimatedEmojiPreference().then(() => {
        if (!cancelled) setAnimatedEmojis(animatedEmojisEnabled());
      });
    });
    return () => {
      cancelled = true;
      task.cancel();
    };
  }, []);
  const [savingKey, setSavingKey] = useState<keyof NotificationPrefs | null>(null);
  /* Verified-only messages. The badge comes from the shared store (one answer
     per id, cached). `null` — nobody has asked yet — is kept distinct from
     `false` so the row cannot flash "not verified" at a verified account. */
  const verifiedState = useVerifiedState(userId);
  const verified = verifiedState === true;
  const [verifiedOnlyDms, setVerifiedOnlyDms] = useState(false);
  const [savingVerifiedOnly, setSavingVerifiedOnly] = useState(false);
  /* 24-hour chat deletion is ON by default for every account; only an
     explicit opt-out (false) changes the switch from the database default. */
  const [chatAutoDelete24h, setChatAutoDelete24h] = useState(true);
  const [savingChatAutoDelete, setSavingChatAutoDelete] = useState(false);

  /* Only the settings-specific values are read here: the notification switches
     and the wallet address (the store carries the balance, not the address).
     Both are cheap and neither can blank identity. */
  const load = useCallback(async () => {
    if (!userId) return;

    /* Local-first: both reads answer from the encrypted account database
       when a value is stored there (including one queued offline), and the
       server reconciles behind the paint. Offline this shows the user's
       actual switches instead of invented defaults. */
    const [loadedPrefs, messagePrefs] = await Promise.all([
      fetchNotificationPrefs(userId),
      fetchAccountMessagePrefs(userId),
    ]);

    setPrefs(loadedPrefs);
    setVerifiedOnlyDms(messagePrefs.verified_only_dms);
    setChatAutoDelete24h(messagePrefs.chat_auto_delete_24h);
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
      const outcome = await saveNotificationPref(userId, key, value);
      if (outcome === "queued")
        showToast("Saved on this device. It will sync when you're back online.", { variant: "subtle" });
      if (key === "push_notifications" && value && outcome === "saved" && !(await refreshPush())) {
        showToast("Saved, but notifications couldn't be enabled.", {
          variant: "error",
          description: "Allow notifications for Whisper in Android settings, then try again.",
        });
      }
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

  /* VERIFIED-ONLY MESSAGES — one column on `profiles`, exactly like the
     notification switches above, and the database guard is what actually
     refuses an unverified sender (202611180003). */
  const flipVerifiedOnly = async (value: boolean) => {
    if (!userId || savingVerifiedOnly || !canEnableVerifiedOnlyDms(verified)) return;
    setSavingVerifiedOnly(true);
    const previous = verifiedOnlyDms;
    setVerifiedOnlyDms(value);
    try {
      /* Local value first, server second: offline the switch sticks on this
         device and the change queues for sync — it is not reverted, and it
         is not claimed as server-saved until the server confirms. */
      const outcome = await saveAccountMessagePref(userId, "verified_only_dms", value);
      setSavingVerifiedOnly(false);
      if (outcome === "queued") {
        showToast("Saved on this device. It will sync when you're back online.", { variant: "subtle" });
        return;
      }
    } catch (error) {
      setSavingVerifiedOnly(false);
      setVerifiedOnlyDms(previous);
      showToast(safeErrorMessage(error, "Couldn't save that setting."), { variant: "error" });
      return;
    }
    vibrate("success");
    showToast(
      value ? "Only verified accounts can message you now." : "Anyone can message you again.",
      { variant: "subtle" }
    );
  };

  /* 24-HOUR CHAT DELETION — default ON; the DB enforces it for both sides. */
  const flipChatAutoDelete = async (value: boolean) => {
    if (!userId || savingChatAutoDelete) return;
    setSavingChatAutoDelete(true);
    const previous = chatAutoDelete24h;
    setChatAutoDelete24h(value);
    try {
      const outcome = await saveAccountMessagePref(userId, CHAT_AUTO_DELETE_24H_COLUMN, value);
      setSavingChatAutoDelete(false);
      if (outcome === "queued") {
        showToast("Saved on this device. It will sync when you're back online.", { variant: "subtle" });
        return;
      }
    } catch (error) {
      setSavingChatAutoDelete(false);
      setChatAutoDelete24h(previous);
      showToast(safeErrorMessage(error, "Couldn't save that setting."), { variant: "error" });
      return;
    }
    vibrate("success");
    showToast(value ? CHAT_EXPIRY_COPY.onToast : CHAT_EXPIRY_COPY.offToast, { variant: "subtle" });
  };

  /* `gates: "row"` — feed activity: the switch decides whether the alert
     is recorded at all (202612310008), so it stays live with push off.
     `gates: "push"` — messages/whispers/verification always land in the
     inbox/Activity and the switch only silences the device alert, so it
     dims with the master switch, like friend requests/coins/calls always
     have. The detail copy says which is which. */
  const rows: {
    key: keyof NotificationPrefs;
    label: string;
    detail?: string;
    icon: keyof typeof Ionicons.glyphMap;
    gates?: "row" | "push";
  }[] = [
    {
      key: "push_notifications",
      label: "Push notifications",
      detail: "Master switch for device alerts",
      icon: "notifications-outline",
    },
    { key: "notify_feed_posts", label: "New feed posts", icon: "sparkles-outline", gates: "row" },
    { key: "notify_replies", label: "Replies", icon: "chatbubble-ellipses-outline", gates: "row" },
    { key: "notify_likes", label: "Likes", icon: "heart-outline", gates: "row" },
    { key: "notify_reposts", label: "Reposts", icon: "repeat-outline", gates: "row" },
    { key: "notify_quotes", label: "Quotes", icon: "create-outline", gates: "row" },
    { key: "notify_mentions", label: "Mentions", icon: "at-outline", gates: "row" },
    {
      key: "notify_messages",
      label: "Messages",
      detail: "Device alerts only — chats still land in your inbox",
      icon: "mail-outline",
      gates: "push",
    },
    {
      key: "notify_whispers",
      label: "Whispers",
      detail: "Device alerts only — whispers still land in your inbox",
      icon: "chatbubbles-outline",
      gates: "push",
    },
    {
      key: "notify_verification",
      label: "Verification",
      detail: "Device alerts only — outcomes still appear in Activity",
      icon: "shield-checkmark-outline",
      gates: "push",
    },
    { key: "notify_friend_requests", label: "Friend requests", icon: "person-add-outline", gates: "push" },
    { key: "notify_coin_transfers", label: "Coin transfers", icon: "logo-bitcoin", gates: "push" },
    { key: "notify_calls", label: "Calls", icon: "call-outline", gates: "push" },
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

      <View style={styles.searchBar}>
        <Ionicons name="search-outline" size={19} color={COLORS.muted} />
        <PopupTextInput value={search} onChangeText={setSearch} placeholder="Search settings" placeholderTextColor={COLORS.muted} accessibilityLabel="Search settings" autoCapitalize="none" autoCorrect={false} returnKeyType="search" style={styles.searchInput} />
        {search ? <Pressable onPress={() => setSearch("")} hitSlop={10} accessibilityLabel="Clear settings search"><Ionicons name="close-circle" size={19} color={COLORS.muted} /></Pressable> : null}
      </View>
      <SettingsQuery.Provider value={search}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
        {search.trim() && ![...Object.keys(SETTINGS_SEARCH_INDEX), "Storage and Data"].some(title => settingsSectionMatch(search, title, title === "Storage and Data" ? "offline messages downloads media restoration sync" : "")) ? <Text accessibilityRole="text" style={styles.searchEmpty}>No settings found. Try “privacy”, “theme” or “notifications”.</Text> : null}
        <Section title="Appearance"><SheetRow icon="color-palette-outline" label="Appearance" detail={appearanceLabel} onPressIn={() => prefetchRouteOnPressIn("/appearance")} onPress={() => router.push("/appearance")} /></Section>
        <Section title="Storage and Data"><SheetRow icon="server-outline" label="Storage and Data" detail="Offline messages, downloads, restoration and sync" onPressIn={() => prefetchRouteOnPressIn("/storage-data")} onPress={() => router.push("/storage-data")} /></Section>

        <Section title="Notifications">
          {rows.map((row) => (
            <SettingRow
              key={row.key}
              icon={row.icon}
              label={row.label}
              detail={row.detail}
              value={prefs[row.key]}
              /* The master switch itself is never disabled by being off,
                 and row-gating feed switches stay live with push off:
                 they control the Activity entry, not the device alert. */
              disabled={
                savingKey === row.key ||
                (row.key !== "push_notifications" && !prefs.push_notifications && row.gates !== "row")
              }
              onChange={(value) => void flip(row.key, value)}
            />
          ))}
          <Text style={styles.settingDetail}>
            Feed switches (posts, replies, likes, reposts, quotes, mentions) control the
            Activity entry itself — off means it is never recorded. Message, whisper and
            verification switches only silence device alerts.
          </Text>
        </Section>

        <Section title="Message previews">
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
          {/* The one fact the choices above cannot state for themselves:
              Android, not Whisper, decides what reaches the lock screen. Kept
              because it is a privacy consequence, not a description of the
              rows. */}
          <Text style={styles.settingDetail}>
            Android decides how notifications look on the lock screen; only Full preview shows message text there.
          </Text>
          <SheetRow
            icon="musical-notes-outline"
            label="Notification sounds"
            onPress={() => router.push("/notification-sounds")}
          />
          <SheetRow
            icon="options-outline"
            label="Open Android notification settings"
            onPress={() => {
              /* Carries the package extra, so this lands on Whisper's own
                 notification page rather than the list of every app. */
              void openNotificationSettings().then((opened) => {
                if (!opened) {
                  showToast("Couldn't open Android settings. Open Whisper's App info and review Notifications.", { variant: "error" });
                }
              });
            }}
          />
          <SheetRow
            icon="call-outline"
            label="Open the call channel settings"
            onPress={() => {
              /* The ringing channel is the one that has to be loud when a call
                 arrives, and it is the one users have to repair by hand when a
                 phone maker silences it — land them on its own page. */
              void openNotificationSettings(RINGING_CHANNEL_ID).then((opened) => {
                if (!opened) {
                  showToast("Couldn't open Android settings. Open Whisper's App info and review Notifications.", { variant: "error" });
                }
              });
            }}
          />
        </Section>

        {/* Conversation presentation is its own decision, not a preview one: it
            changes how a chat's notifications are GROUPED, never what they say. */}
        <Section title="Conversation notifications">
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
        </Section>



        <Section title="Language & region"><SheetRow icon="language-outline" label="Language & region" detail="Automatic by default · optional overrides" onPress={() => setLanguageOpen(true)} /></Section>

        <Section title="Discoverability">
          <SettingRow
            icon="scan-outline"
            label="Appear in Find a Match"
            detail="By country only — never your location"
            value={prefs.find_a_match_enabled}
            disabled={savingKey === "find_a_match_enabled"}
            onChange={(value) => void flip("find_a_match_enabled", value)}
          />
        </Section>

        <Section title="Public identity">
          <Text style={{ color: COLORS.muted, padding: 16, lineHeight: 20 }}>Your shared message link shows your registered username and picture. It does not show your profile, presence, posts, friends or activity.</Text>
        </Section>

        <Section title="Feel">
          <SettingRow
            icon="pulse-outline"
            label="Haptics"
            value={haptics}
            onChange={(value) => {
              setHaptics(value);
              setHapticsEnabled(value);
              if (value) vibrate("select");
            }}
          />
        </Section>

        {/* Chats get their own section because this switch is not about feel —
            it removes work. Off, a single-emoji message never initializes the
            animation controller, never observes the viewport and never mounts
            an SVG particle layer; it is the still glyph it has always been. */}
        <Section title="Chats">
          <SettingRow
            icon="time-outline"
            label={CHAT_EXPIRY_COPY.label}
            detail={`${CHAT_EXPIRY_COPY.detail} ${CHAT_EXPIRY_COPY.optOutDetail}`}
            value={chatAutoDelete24h}
            disabled={savingChatAutoDelete}
            onChange={(value) => void flipChatAutoDelete(value)}
          />
          <SettingRow
            icon="sparkles-outline"
            label="Animated Emojis"
            value={animatedEmojis}
            onChange={(value) => {
              /* State flips first and the write is detached: the switch must
                 feel instant, and a slow AsyncStorage commit has no business
                 sitting between a tap and its answer. */
              setAnimatedEmojis(value);
              setAnimatedEmojisEnabled(value);
              animatedEmojiController.setEnabled(value);
              if (value) vibrate("select");
            }}
          />
          {/* A badge feature, so it only appears once the account has one. The
              server ignores the flag while the badge is not live, which is why
              this row is not a promise the database won't keep. */}
          {/* ALWAYS FINDABLE (2026-11-18). This row used to render nothing at
              all for an unverified account, which is why a person who had read
              about the setting could not find it here. The privilege is
              unchanged — the switch still needs a live badge, and the database
              enforces the same rule — but the row is now the way to the
              privilege: a plain navigation row that says why it is locked and
              opens the verification centre. `null` (answer not in yet) renders
              nothing, so no account is told it is unverified before the badge
              store has actually spoken. */}
          {verified ? (
            <SettingRow
              icon="shield-checkmark-outline"
              label={VERIFIED_ONLY_DMS_COPY.label}
              detail={VERIFIED_ONLY_DMS_COPY.detail}
              value={verifiedOnlyDms}
              disabled={savingVerifiedOnly}
              onChange={(value) => void flipVerifiedOnly(value)}
            />
          ) : verifiedState === false ? (
            <LockedSettingRow
              icon="shield-checkmark-outline"
              label={VERIFIED_ONLY_DMS_COPY.label}
              detail={VERIFIED_ONLY_DMS_COPY.lockedDetail}
              cta={VERIFIED_ONLY_DMS_COPY.verifyCta}
              onPress={() => router.push("/verification")}
            />
          ) : null}
        </Section>

        <Section title="Account">
          <SheetRow icon="key-outline" label="Change password" detail="Update your password while signed in" onPressIn={() => prefetchRouteOnPressIn("/change-password")} onPress={() => router.push("/change-password")} />
          <SheetRow
            icon="shield-checkmark-outline"
            label="Activity log"
            onPressIn={() => prefetchRouteOnPressIn("/activity-log")} onPress={() => router.push("/activity-log")}
          />
          <SheetRow
            icon="ban-outline"
            label="Blocked accounts"
            onPressIn={() => prefetchRouteOnPressIn("/blocklist")} onPress={() => router.push("/blocklist")}
          />
          {identityKnown ? (
            <>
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
            </>
          ) : (
            <SkeletonRegion pad={0} gap={6}>
              <SkeletonBox height={46} radius={12} />
              <SkeletonBox height={46} radius={12} />
            </SkeletonRegion>
          )}
          {/* Sign out, in the app that had none. `signOut` owns the navigation
              (lib/session.tsx dismisses the whole stack to the start surface), so
              this row must not add a second push behind it — two navigations on
              one sign-out is how a logout ends up looking like it half worked. */}
          <SheetRow
            icon="log-out-outline"
            label="Sign out of this device"
            onPress={() => {
              void signOut().then(() => showToast("Signed out", { variant: "subtle" }));
            }}
          />
        </Section>

        <Section title="Help & legal">
          <SheetRow
            icon="shield-checkmark-outline"
            label="Privacy policy"
            onPress={() => {
              showToast("Whispers are anonymous. Only your email is on file.", { variant: "subtle" });
              router.push({ pathname: "/legal", params: { slug: "privacy" } });
            }}
          />
          <SheetRow
            icon="document-text-outline"
            label="Terms of service"
            onPress={() => router.push({ pathname: "/legal", params: { slug: "terms" } })}
          />
          <SheetRow
            icon="people-outline"
            label="Community guidelines"
            onPress={() => router.push({ pathname: "/legal", params: { slug: "guidelines" } })}
          />

          <SheetRow icon="bulb-outline" label="Feedback" onPressIn={() => prefetchRouteOnPressIn("/feedback")} onPress={() => router.push("/feedback")} />
          <SheetRow icon="help-buoy-outline" label="Contact support" onPressIn={() => prefetchRouteOnPressIn("/contact-support")} onPress={() => router.push("/contact-support")} />
        </Section>
        <Section title="About">
          <SheetRow icon="color-palette-outline" label="Artwork credits" onPress={() => router.push({ pathname: "/legal", params: { slug: "credits" } })} />
          <View style={styles.aboutRow}>
            <Text style={styles.aboutLabel}>Version</Text>
            <Text style={styles.aboutValue}>{appVersion()}</Text>
          </View>
          {/* WHICH BUNDLE IS RUNNING (2026-11-18). Updates apply on the next
              cold start, so "I published a fix and nothing changed" was
              unanswerable from inside the app. This line answers it: an
              over-the-air bundle names its id, the shipped one says
              `embedded`. `components/UpdateReadyPrompt.tsx` is the other half
              — it offers the restart instead of waiting for one. */}
          <View style={styles.aboutRow}>
            <Text style={styles.aboutLabel}>Bundle</Text>
            <Text style={styles.aboutValue} numberOfLines={1}>
              {bundleLabel({
                updateId: Updates.updateId,
                isEmbedded: Updates.isEmbeddedLaunch,
                enabled: Updates.isEnabled,
              })}
            </Text>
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
            onPress={() => router.push("/discover")}
          />
          <SheetRow
            icon="globe-outline"
            label="Open the website"
            onPress={() => {
              void Linking.openURL(siteUrl());
            }}
          />
        </Section>

        <Text style={styles.footer}>Anonymous whispers do not attach your account. Recipients never see who sent them.</Text>
      </ScrollView>
      </SettingsQuery.Provider>
      <Sheet visible={languageOpen} onClose={() => setLanguageOpen(false)} title="Language & region" subtitle="Whisper follows your device automatically. Change these only if you prefer something different." scroll><LanguageRegionSettings /></Sheet>

      {/* Username editor — the native twin of the website's EditProfileModal
          input, one field at a time. */}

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
  const query = useContext(SettingsQuery);
  if (!settingsSectionMatch(query, title, subtitle, title === "Storage and Data" ? "offline messages downloads media restoration sync" : "")) return null;
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle}>{title}</Text>
        {subtitle ? <Text style={styles.sectionSub}>{subtitle}</Text> : null}
      </View>

      <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} blurMethod={BLUR_METHOD} style={styles.sectionCard}>
        <CardSheen radius={RADIUS.xl} />
        <View style={styles.sectionInner}>{children}</View>
      </BlurView>
    </View>
  );
}

/**
 * A PREFERENCE YOU CANNOT USE YET, STILL ON THE PAGE.
 *
 * `SettingRow`'s switch asserts a state the account owns. This row asserts the
 * opposite — "you need a badge first" — so it is not a switch at all: it is a
 * door. Same icon, same label and the same place in the list as the real row
 * (a locked row that moved would be a second thing to find), with the reason
 * spelled out and one button that goes where the reason points.
 */
function LockedSettingRow({
  icon,
  label,
  detail,
  cta,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  detail: string;
  cta: string;
  onPress: () => void;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${detail} ${cta}`}
      onPress={onPress}
      android_ripple={{ color: GLASS.buttonSecondary.border }}
      style={({ pressed }) => [styles.settingRow, styles.lockedRow, pressed && styles.lockedRowPressed]}
    >
      <View style={styles.settingIcon}>
        <Ionicons name={icon} size={17} color={COLORS.muted} />
      </View>

      <View style={styles.settingText}>
        <Text style={styles.settingLabel}>{label}</Text>
        <Text style={styles.settingDetail}>{detail}</Text>
      </View>

      <View style={styles.lockedCta}>
        <Text style={styles.lockedCtaText}>{cta}</Text>
        <Ionicons name="chevron-forward" size={12} color={COLORS.purple} />
      </View>
    </Pressable>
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
  /** Only when it adds information the label does not already carry. */
  detail?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const dim = useSharedValue(disabled ? 0.45 : 1);

  useEffect(() => {
    dim.value = withTiming(disabled ? 0.45 : 1, { duration: 180, easing: Easing.out(Easing.cubic) });
  
return () => { cancelAnimation(dim); };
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
          {/* Only render a description when it says something the label does
              not. The row's accessible name is still the label; the detail, when
              present, is read after it. */}
          {detail ? <Text style={styles.settingDetail}>{detail}</Text> : null}
        </View>

        <Toggle value={value} onChange={onChange} disabled={disabled} />
      </View>
    </Animated.View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    searchBar: { flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 18, marginBottom: 8, paddingHorizontal: 14, minHeight: 48, borderRadius: 16, backgroundColor: COLORS.card },
    searchInput: { flex: 1, color: COLORS.text, fontSize: 15, paddingVertical: 10 },
    searchEmpty: { color: COLORS.muted, padding: 18, textAlign: "center", lineHeight: 22 },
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
      /* `.premium-card`'s material, so a settings group is the same lit sheet
         the website draws rather than a grey-stroked plate (`cardMaterial`). */
      borderColor: cardMaterial().border,
      backgroundColor: cardMaterial().plate,
      overflow: "hidden",
    },
    sectionInner: { paddingHorizontal: 14, paddingVertical: 4 },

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

    /* A locked row is not dimmed: dimming is how this app says "disabled", and
       the row is the opposite — it is the one thing on the page that still
       works. The tint and the CTA carry "not yet" instead. */
    lockedRow: { alignItems: "center" },
    lockedRowPressed: { opacity: 0.85 },
    lockedCta: { flexDirection: "row", alignItems: "center", gap: 2, flexShrink: 0 },
    lockedCtaText: { color: COLORS.purple, fontSize: 12, fontWeight: "800" },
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



