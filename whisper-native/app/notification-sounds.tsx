import { PopupTextInput } from "@/components/PopupTextInput";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router, useFocusEffect } from "expo-router";
import * as Notifications from "expo-notifications";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, Linking, Platform, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { FrostPanel } from "@/components/glass/FrostPanel";
import { Screen } from "@/components/Screen";
import { BackButton } from "@/components/ui/BackButton";
import { scheduleIdleTask } from "@/lib/idleTask";
import { vibrate } from "@/lib/haptics";
import {
  BUILT_IN_SOUNDS,
  BUILT_IN_SOUND_KEYS,
  SOUND_CATEGORIES,
  isCustomSoundKey,
  type NotificationSoundKey,
  type SoundCategory,
} from "@/lib/notificationSoundsCore";
import {
  type CustomSound,
  type NotificationSoundState,
  type SoundSyncResult,
  activeCustomSound,
  importCustomSound,
  loadNotificationSounds,
  previewBuiltInSound,
  previewImportedSound,
  registerImportedSound,
  removeImportedSound,
  renameImportedSound,
  restoreDefaultSounds,
  scheduleTestNotification,
  setCategorySound,
  soundFor,
  stopSoundPreview,
  syncNotificationSoundsToServer,
} from "@/lib/notificationSounds";
import { CUSTOM_SOUND_UNLOCK_COST } from "@/lib/coins";
import { oemCallGuidance, openBatteryOptimizationSettings, openNotificationSettings } from "@/lib/backgroundPresence";
import { canUseFullScreenIntent, openFullScreenIntentSettings } from "@/lib/calls/callForeground";
import { RINGING_CHANNEL_ID } from "@/lib/calls/incomingCallChannelCore";
import { useToast } from "@/lib/toast";
import { COLORS, GLASS, RADIUS, useStyles } from "@/lib/theme";

/** Copy for every rejection, so no reason is ever shown as a raw code. */
const REJECTION_COPY: Record<string, string> = {
  "unsupported-format": "That file type can't be used for a notification. Choose an MP3, M4A, WAV or OGG file.",
  "too-large": "That file is larger than 1 MB. Choose a shorter or smaller sound.",
  "too-long": "That sound is longer than 10 seconds. Notification sounds should be short.",
  "too-short": "That sound is shorter than a third of a second.",
  empty: "That file is empty.",
  unreadable: "Whisper couldn't read that audio file. Try a different file.",
  "copy-failed": "The file couldn't be saved on this phone. Free some storage and try again.",
};

/** Copy for every way making a sound your notification sound can fail. */
function registerFailureCopy(outcome: Awaited<ReturnType<typeof registerImportedSound>>): string {
  switch (outcome.status) {
    case "not-unlocked":
      return outcome.message || `You need ${CUSTOM_SOUND_UNLOCK_COST} coins to unlock this.`;
    case "missing-file":
      return "This file is no longer on the phone. Import it again.";
    case "upload-failed":
      return "The sound couldn't be uploaded. Check your connection and try again.";
    case "rejected":
    case "error":
      return outcome.message || "The sound couldn't be set up.";
    default:
      return "The sound couldn't be set up.";
  }
}

export default function NotificationSounds() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();
  const [state, setState] = useState<NotificationSoundState>({ prefs: {}, custom: [], customVersion: 0 });
  const [permission, setPermission] = useState<string>("unknown");
  /** Android 14+: whether the OS will let a call take over the screen. `null`
   *  means the question does not apply (iOS, Expo Go) — shown as nothing. */
  const [fullScreenCalls, setFullScreenCalls] = useState<boolean | null>(null);
  /* Restrictive OEM skins (Transsion/XOS, Xiaomi, OPPO, vivo, Samsung) get
     manufacturer call-reliability guidance below; the device identity never
     changes during a session. Null on stock Android — no panel. */
  const [oemGuidance] = useState(() => oemCallGuidance());
  const [busy, setBusy] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [previewingKey, setPreviewingKey] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SoundSyncResult | "idle" | "syncing">("idle");
  const syncGeneration = useRef(0);

  const reportSync = useCallback(async () => {
    const generation = ++syncGeneration.current;
    setSyncStatus("syncing");
    const result = await syncNotificationSoundsToServer();
    if (generation === syncGeneration.current) setSyncStatus(result);
    return result;
  }, []);

  /**
   * Re-reads the two OS answers this screen reports: notification permission
   * and Android 14+ full-screen-call permission.
   *
   * Both are changed OUTSIDE the app, in system settings — the very screens
   * this page's buttons open. Reading them only on mount left the warning
   * standing after the user had just fixed it and come back, which reads as
   * "the setting didn't take". So they are rechecked whenever the screen
   * regains focus and whenever the app returns to the foreground.
   */
  const refreshCallPermissions = useCallback(async (isAlive: () => boolean = () => true) => {
    try {
      const p = await Notifications.getPermissionsAsync();
      if (isAlive()) setPermission(p.status);
    } catch {
      if (isAlive()) setPermission("unknown");
    }
    const allowed = await canUseFullScreenIntent();
    if (isAlive()) setFullScreenCalls(allowed);
  }, []);

  /* Deferred to the first idle slot: three native/MKV reads plus the state
     they set would otherwise land inside the push transition. `alive` and the
     sync-generation bump on cleanup are unchanged. */
  useEffect(() => {
    let alive = true;
    const task = scheduleIdleTask(() => {
      void loadNotificationSounds().then((next) => alive && setState(next));
      void refreshCallPermissions(() => alive);
    });
    return () => {
      task.cancel();
      alive = false;
      ++syncGeneration.current;
      stopSoundPreview();
    };
  }, [refreshCallPermissions]);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      void refreshCallPermissions(() => alive);
      const subscription = AppState.addEventListener("change", (next) => {
        if (next === "active") void refreshCallPermissions(() => alive);
      });
      return () => {
        alive = false;
        subscription.remove();
      };
    }, [refreshCallPermissions])
  );

  const chooseSound = useCallback(
    async (category: SoundCategory, sound: NotificationSoundKey) => {
      vibrate("tap");
      // Invalidate an older sync result as soon as another choice is tapped.
      const generation = ++syncGeneration.current;
      setSyncStatus("syncing");
      try {
        const next = await setCategorySound(category, sound);
        setState(next);
        if (generation === syncGeneration.current) void reportSync();
      } catch (error) {
        if (generation === syncGeneration.current) setSyncStatus("idle");
        const code = error instanceof Error ? error.message : "";
        const message = code === "no-registered-custom-sound"
          ? "Import and unlock a sound file first."
          : code === "custom-channel-unavailable"
            ? "This phone couldn't set up the imported sound. Try again."
            : "Your choice couldn't be saved on this phone. Try again.";
        showToast(message, { variant: "error" });
      }
    },
    [reportSync, showToast]
  );

  const previewBuiltIn = useCallback(async (sound: NotificationSoundKey) => {
    if (sound === "silent") {
      showToast("Silent plays no sound.", { variant: "subtle" });
      return;
    }
    setPreviewingKey(sound);
    const ok = await previewBuiltInSound(sound);
    setPreviewingKey((current) => (current === sound ? null : current));
    if (!ok) showToast("This sound couldn't be played on this phone.", { variant: "error" });
  }, [showToast]);

  const importSound = useCallback(async () => {
    if (busy) return;
    setBusy("import");
    try {
      const outcome = await importCustomSound();
      if (outcome.status === "imported") {
        setState(await loadNotificationSounds());
        showToast(`Imported “${outcome.sound.name}”.`, { variant: "success" });
      } else if (outcome.status === "rejected") {
        showToast(REJECTION_COPY[outcome.reason] ?? "That file couldn't be imported.", { variant: "error" });
      }
    } catch {
      showToast("That file couldn't be imported.", { variant: "error" });
    } finally {
      setBusy(null);
    }
  }, [busy, showToast]);

  /** Makes an imported file THE notification sound: unlock (first time only,
   *  20 coins), upload, register, new channels. Confirmed first because it
   *  spends coins. */
  const confirmRegister = useCallback(
    (sound: CustomSound) => {
      Alert.alert(
        sound.serverId ? "Set up this sound again?" : `Unlock for ${CUSTOM_SOUND_UNLOCK_COST} coins?`,
        sound.serverId
          ? `“${sound.name}” is already on your account. Setting it up creates new Android sound channels; review their phone settings afterwards.`
          : `Making your own sound ring costs ${CUSTOM_SOUND_UNLOCK_COST} Whisper Coins, once. “${sound.name}” will be saved to your account and set up on this phone.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: sound.serverId ? "Use it" : `Unlock · ${CUSTOM_SOUND_UNLOCK_COST} coins`,
            onPress: () => {
              setBusy(`register-${sound.id}`);
              void (async () => {
                try {
                  const outcome = await registerImportedSound(sound);
                  // A setup failure may still have saved the account record for
                  // retry; refresh even when no channel was made.
                  setState(await loadNotificationSounds());
                  if (outcome.status === "registered") {
                    showToast(`“${sound.name}” is set up. Choose it for each category you want.`, { variant: "success" });
                    void reportSync();
                  } else {
                    showToast(registerFailureCopy(outcome), { variant: "error" });
                  }
                } catch {
                  showToast("The sound couldn't be set up. Try again.", { variant: "error" });
                } finally {
                  setBusy(null);
                }
              })();
            },
          },
        ]
      );
    },
    [reportSync, showToast]
  );

  const confirmRemove = useCallback(
    (sound: CustomSound) => {
      Alert.alert("Remove this sound?", `“${sound.name}” will be deleted from this phone. If saved to your account, its account record will also be removed when possible. This can't be undone.`, [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () => {
            void removeImportedSound(sound.id).then((next) => {
              setState(next);
              showToast("Sound removed.", { variant: "subtle" });
              void reportSync();
            }).catch(() => showToast("The sound couldn't be removed. Try again.", { variant: "error" }));
          },
        },
      ]);
    },
    [reportSync, showToast]
  );

  const saveRename = useCallback(
    async (id: string) => {
      const name = draftName.trim();
      setEditingId(null);
      if (!name) return;
      try { setState(await renameImportedSound(id, name)); }
      catch { showToast("The sound name couldn't be saved. Try again.", { variant: "error" }); }
    },
    [draftName, showToast]
  );

  const runTest = useCallback(async () => {
    if (busy) return;
    setBusy("test");
    try {
      const outcome = await scheduleTestNotification();
      if (outcome.status === "scheduled") {
        showToast("Test notification in 2 seconds.", { variant: "success" });
      } else if (outcome.status === "permission-denied") {
        showToast("Notifications are off for Whisper. Turn them on in Android settings.", { variant: "error" });
      } else if (outcome.status === "channel-unavailable") {
        showToast("The selected message sound isn't ready. Pick another sound, or restore the defaults, and try again.", { variant: "error" });
      } else {
        showToast("The test notification couldn't be scheduled.", { variant: "error" });
      }
    } finally {
      setBusy(null);
    }
  }, [busy, showToast]);

  const restoreDefaults = useCallback(() => {
    Alert.alert("Restore default sounds?", "Every category goes back to the Whisper chime.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Restore",
        onPress: () => {
          void restoreDefaultSounds().then((next) => {
            setState(next);
            showToast("Default sounds restored on this phone.", { variant: "success" });
            void reportSync();
          }).catch(() => showToast("Default sounds couldn't be saved. Try again.", { variant: "error" }));
        },
      },
    ]);
  }, [reportSync, showToast]);

  const checkSync = useCallback(async () => {
    setBusy("sync");
    const result = await reportSync();
    setBusy(null);
    if (result === "synced") showToast("Sound choices saved to this phone's push record.", { variant: "success" });
    else if (result === "not-registered") showToast("This phone isn't registered for notifications yet.", { variant: "subtle" });
    else showToast("Sound choices couldn't be fully synced. Check your connection and sound setup, then try again.", { variant: "error" });
  }, [reportSync, showToast]);

  return (
    <Screen edges={["top", "left", "right"]}>
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: Math.max(insets.bottom, 16) + 24 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <BackButton onPress={() => router.back()} />
          <Text style={styles.headerTitle}>NOTIFICATION SOUNDS</Text>
        </View>

        {permission !== "granted" && permission !== "unknown" ? (
          <FrostPanel variant="regular" style={styles.card}>
            <View style={styles.row}>
              <Ionicons name="notifications-off-outline" size={20} color={COLORS.danger} />
              <View style={styles.flex}>
                <Text style={styles.rowTitle}>Notifications are off</Text>
                <Text style={styles.rowSub}>
                  Whisper can't play a sound until notifications are allowed. Your choices below are kept.
                </Text>
              </View>
            </View>
            <Pressable style={styles.secondaryButton} onPress={() => void Linking.openSettings()} accessibilityRole="button">
              <Text style={styles.secondaryText}>Open phone settings</Text>
            </Pressable>
          </FrostPanel>
        ) : null}

        <FrostPanel variant="subtle" style={styles.card}>
          <View style={styles.row}>
            <Ionicons name="information-circle-outline" size={20} color={COLORS.cyan} />
            <Text style={styles.noteText}>
              Android plays each notification with a sound fixed to its channel, so every category has one channel per
              sound. Your phone's volume, silent mode and Do Not Disturb still decide whether a sound is heard. Whisper
              doesn't override them. {Platform.OS !== "android" || Number(Platform.Version) < 26 ? "Imported notification sounds require Android 8 or later." : ""}
            </Text>
          </View>
        </FrostPanel>

        <FrostPanel variant="subtle" style={styles.card}>
          <View style={styles.row}>
            <Ionicons name="call-outline" size={20} color={COLORS.cyan} />
            <View style={styles.flex}>
              <Text style={styles.rowTitle}>Incoming call ringtone</Text>
              <Text style={styles.rowSub}>
                Whisper uses the ringtone you chose in Android settings, at your ringtone volume. Silent mode and Do
                Not Disturb still apply. The sounds below are for messages, missed calls and other alerts — they never
                replace it.
              </Text>
            </View>
          </View>
          {fullScreenCalls === false ? (
            <>
              <View style={styles.row}>
                <Ionicons name="warning-outline" size={20} color={COLORS.warning} />
                <View style={styles.flex}>
                  <Text style={styles.rowTitle}>Full-screen calls are off</Text>
                  <Text style={styles.rowSub}>
                    Android will show a compact call banner with Answer and Decline. Allow full-screen
                    calls to see the incoming-call screen over your lock screen.
                  </Text>
                </View>
              </View>
              <Pressable
                style={styles.secondaryButton}
                onPress={() => {
                  if (!openFullScreenIntentSettings()) void Linking.openSettings();
                }}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryText}>Open full-screen call settings</Text>
              </Pressable>
            </>
          ) : null}
        </FrostPanel>

        {oemGuidance ? (
          <>
            <Text style={styles.sectionTitle}>{oemGuidance.sectionTitle}</Text>
            <FrostPanel>
              <View style={styles.row}>
                <Ionicons name="warning-outline" size={20} color={COLORS.warning} />
                <View style={styles.flex}>
                  <Text style={styles.rowTitle}>{oemGuidance.title}</Text>
                  <Text style={styles.rowSub}>{oemGuidance.body}</Text>
                  <Text style={styles.rowSub}>{oemGuidance.note}</Text>
                </View>
              </View>
              <Pressable
                style={styles.secondaryButton}
                onPress={() => void openBatteryOptimizationSettings()}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryText}>Battery settings</Text>
              </Pressable>
              <Pressable
                style={styles.secondaryButton}
                onPress={() => void openNotificationSettings(RINGING_CHANNEL_ID)}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryText}>Incoming-call notifications</Text>
              </Pressable>
              <Pressable
                style={styles.secondaryButton}
                onPress={() => void Linking.openSettings()}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryText}>App settings (for auto-start)</Text>
              </Pressable>
            </FrostPanel>
          </>
        ) : null}

        <Text style={styles.sectionTitle}>Sound for each notification</Text>
        {SOUND_CATEGORIES.map((category) => {
          const current = soundFor(state, category.key);
          /* The imported file is offered only when this phone holds a
             registered one — a chip that rings nothing is worse than no chip. */
          const custom = activeCustomSound(state);
          const currentIsCustom = isCustomSoundKey(current);
          const currentLabel = currentIsCustom
            ? (custom?.name ?? "Imported sound")
            : BUILT_IN_SOUNDS[current].label;
          const currentDescription = currentIsCustom
            ? `Your imported sound${custom ? `: “${custom.name}”` : ""}. It plays on this phone's notification channels.`
            : BUILT_IN_SOUNDS[current].description;
          return (
            <FrostPanel key={category.key} variant="regular" style={styles.card}>
              <View style={styles.row}>
                <View style={styles.flex}>
                  <Text style={styles.rowTitle}>{category.label}</Text>
                  <Text style={styles.rowSub}>{category.description}</Text>
                </View>
              </View>
              <View style={styles.chipRow}>
                {BUILT_IN_SOUND_KEYS.map((key) => {
                  const active = current === key;
                  return (
                    <Pressable
                      key={key}
                      onPress={() => void chooseSound(category.key, key)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                      accessibilityLabel={`${category.label}: ${BUILT_IN_SOUNDS[key].label}`}
                      style={[styles.chip, active && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>{BUILT_IN_SOUNDS[key].label}</Text>
                    </Pressable>
                  );
                })}
                {custom ? (
                  <Pressable
                    onPress={() => void chooseSound(category.key, "custom")}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: currentIsCustom }}
                    accessibilityLabel={`${category.label}: your imported sound, ${custom.name}`}
                    style={[styles.chip, currentIsCustom && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, currentIsCustom && styles.chipTextActive]} numberOfLines={1}>
                      {custom.name}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              <Text style={styles.rowSub}>{currentDescription}</Text>
            </FrostPanel>
          );
        })}

        <Text style={styles.sectionTitle}>Preview</Text>
        <FrostPanel variant="regular" style={styles.card}>
          {BUILT_IN_SOUND_KEYS.map((key) => (
            <Pressable
              key={key}
              onPress={() => void previewBuiltIn(key)}
              accessibilityRole="button"
              accessibilityLabel={`Preview ${BUILT_IN_SOUNDS[key].label}`}
              style={({ pressed }) => [styles.previewRow, pressed && styles.pressed]}
            >
              <Ionicons
                name={previewingKey === key ? "volume-high" : key === "silent" ? "volume-mute-outline" : "play-circle-outline"}
                size={22}
                color={COLORS.violet}
              />
              <View style={styles.flex}>
                <Text style={styles.rowTitle}>{BUILT_IN_SOUNDS[key].label}</Text>
                <Text style={styles.rowSub}>{BUILT_IN_SOUNDS[key].description}</Text>
              </View>
            </Pressable>
          ))}
        </FrostPanel>

        <Text style={styles.sectionTitle}>Your imported sounds</Text>
        <FrostPanel variant="regular" style={styles.card}>
          <Text style={styles.rowSub}>
            Importing is free and stays on this phone. Making a sound ring for your notifications is a one-time{" "}
            {CUSTOM_SOUND_UNLOCK_COST}-coin unlock on your account: the sound is saved to your account and this phone
            gets its own notification channels for it. Other phones keep their own sounds until you set them too.
          </Text>
          <Pressable
            onPress={() => void importSound()}
            disabled={busy === "import"}
            accessibilityRole="button"
            accessibilityLabel="Import a sound from this phone"
            style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed, busy === "import" && styles.disabled]}
          >
            <Ionicons name="add-circle-outline" size={18} color={COLORS.contrast} />
            <Text style={styles.primaryText}>{busy === "import" ? "Importing…" : "Import a sound"}</Text>
          </Pressable>

          {state.custom.length === 0 ? (
            <Text style={styles.rowSub}>No imported sounds yet. MP3, M4A, WAV or OGG, 0.3 to 10 seconds, up to 1 MB.</Text>
          ) : null}

          {state.custom.map((sound) => (
            <View key={sound.id} style={styles.customRow}>
              {editingId === sound.id ? (
                <PopupTextInput
                  value={draftName}
                  onChangeText={setDraftName}
                  onSubmitEditing={() => void saveRename(sound.id)}
                  onBlur={() => void saveRename(sound.id)}
                  autoFocus
                  maxLength={40}
                  returnKeyType="done"
                  accessibilityLabel="Sound name"
                  style={styles.nameInput}
                />
              ) : (
                <Text style={styles.rowTitle} numberOfLines={1}>{sound.name}</Text>
              )}
              <View style={styles.customActions}>
                <Pressable
                  onPress={() => confirmRegister(sound)}
                  disabled={Boolean(busy)}
                  accessibilityRole="button"
                  accessibilityLabel={
                    activeCustomSound(state)?.id === sound.id
                      ? `Set up ${sound.name} again`
                      : sound.serverId ? `Use ${sound.name} for notifications` : `Use ${sound.name} for notifications — ${CUSTOM_SOUND_UNLOCK_COST} coins, once`
                  }
                  style={[styles.iconButton, Boolean(busy) && styles.disabled]}
                >
                  <Ionicons
                    name={activeCustomSound(state)?.id === sound.id ? "checkmark-circle" : "notifications-outline"}
                    size={20}
                    color={activeCustomSound(state)?.id === sound.id ? COLORS.success : COLORS.cyan}
                  />
                </Pressable>
                <Pressable
                  onPress={() => void previewImportedSound(sound).then((ok) => { if (!ok) showToast("This file is no longer on the phone.", { variant: "error" }); })}
                  accessibilityRole="button"
                  accessibilityLabel={`Preview ${sound.name}`}
                  style={styles.iconButton}
                >
                  <Ionicons name="play-circle-outline" size={20} color={COLORS.violet} />
                </Pressable>
                <Pressable
                  onPress={() => { setDraftName(sound.name); setEditingId(sound.id); }}
                  accessibilityRole="button"
                  accessibilityLabel={`Rename ${sound.name}`}
                  style={styles.iconButton}
                >
                  <Ionicons name="pencil-outline" size={18} color={COLORS.subtle} />
                </Pressable>
                <Pressable
                  onPress={() => confirmRemove(sound)}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${sound.name}`}
                  style={styles.iconButton}
                >
                  <Ionicons name="trash-outline" size={18} color={COLORS.danger} />
                </Pressable>
              </View>
            </View>
          ))}
        </FrostPanel>

        <Text style={styles.sectionTitle}>Test and sync</Text>
        <Text style={styles.note}>
          Choices are saved on this phone and synced to this phone's push record. A local test checks the phone's channel, not server delivery. Android channel settings, volume and Do Not Disturb still take precedence. If a sound is still wrong, review the relevant channel in phone settings.
        </Text>
        <FrostPanel variant="regular" style={styles.card}>
          <Text style={styles.rowSub} accessibilityLiveRegion="polite">
            {syncStatus === "syncing" ? "Saving sound choices…" :
              syncStatus === "synced" ? "Sound choices saved to this phone's push record." :
              /* `Resync in Settings` was a dead end: the Settings row it named
                 was removed (2026-11-18), so the sentence sent people looking
                 for a control that is not there. Registration is retried by
                 the button directly below this line. */
              syncStatus === "not-registered" ? "This phone is not registered for notifications yet. Save your choices below to register it." :
              syncStatus === "failed" ? "Sound choices are not fully synced. Check your connection and try again." :
              "Sound changes sync automatically. You can also retry below."}
          </Text>
          <Pressable
            onPress={() => void runTest()}
            disabled={busy === "test"}
            accessibilityRole="button"
            style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
          >
            <Text style={styles.secondaryText}>{busy === "test" ? "Scheduling…" : "Send a test notification"}</Text>
          </Pressable>
          <Pressable
            onPress={() => void checkSync()}
            disabled={busy === "sync"}
            accessibilityRole="button"
            style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
          >
            <Text style={styles.secondaryText}>{busy === "sync" ? "Saving…" : "Save choices to my account now"}</Text>
          </Pressable>
          {Platform.OS === "android" ? (
            <Pressable
              onPress={() => void openNotificationSettings().then((opened) => {
                if (!opened) showToast("Couldn't open phone notification settings.", { variant: "error" });
              })}
              accessibilityRole="button"
              style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
            >
              <Text style={styles.secondaryText}>Open Android notification settings</Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={restoreDefaults}
            accessibilityRole="button"
            style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
          >
            <Text style={styles.secondaryText}>Restore default sounds</Text>
          </Pressable>
        </FrostPanel>
      </ScrollView>
    </Screen>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    scroll: { paddingHorizontal: 16, paddingTop: 8, gap: 12 },
    header: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 4 },
    headerTitle: { color: COLORS.text, fontSize: 13, fontWeight: "800", letterSpacing: 1.2 },
    sectionTitle: { color: COLORS.subtle, fontSize: 12, fontWeight: "700", letterSpacing: 0.6, marginTop: 8 },
    card: { borderRadius: RADIUS.lg ?? 18, padding: 14, gap: 10, borderColor: GLASS.card.border },
    row: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
    flex: { flex: 1, minWidth: 0, gap: 3 },
    rowTitle: { color: COLORS.text, fontSize: 15, fontWeight: "700" },
    rowSub: { color: COLORS.subtle, fontSize: 12.5, lineHeight: 17 },
    noteText: { flex: 1, color: COLORS.subtle, fontSize: 12.5, lineHeight: 18 },
    chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: GLASS.card.border,
      backgroundColor: GLASS.input.bg,
    },
    chipActive: { borderColor: COLORS.violet, backgroundColor: COLORS.cyanSoft },
    chipText: { color: COLORS.textSoft, fontSize: 13, fontWeight: "600" },
    chipTextActive: { color: COLORS.text, fontWeight: "800" },
    previewRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 6 },
    customRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 },
    customActions: { flexDirection: "row", alignItems: "center", gap: 2 },
    iconButton: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
    nameInput: {
      flex: 1,
      color: COLORS.text,
      fontSize: 15,
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: COLORS.violet,
      backgroundColor: GLASS.input.bg,
    },
    primaryButton: {
      height: 46,
      borderRadius: 14,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: COLORS.violet,
    },
    primaryText: { color: COLORS.contrast, fontSize: 14, fontWeight: "800" },
    secondaryButton: {
      height: 46,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: GLASS.card.border,
      backgroundColor: GLASS.buttonSecondary.bg,
    },
    secondaryText: { color: COLORS.text, fontSize: 14, fontWeight: "700" },
    note: { color: COLORS.subtle, fontSize: 13, lineHeight: 19 },
    pressed: { opacity: 0.85 },
    disabled: { opacity: 0.5 },
  });
