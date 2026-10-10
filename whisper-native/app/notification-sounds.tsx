import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router } from "expo-router";
import * as Notifications from "expo-notifications";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { FrostPanel } from "@/components/glass/FrostPanel";
import { Screen } from "@/components/Screen";
import { BackButton } from "@/components/ui/BackButton";
import { vibrate } from "@/lib/haptics";
import {
  BUILT_IN_SOUNDS,
  NOTIFICATION_SOUND_KEYS,
  SOUND_CATEGORIES,
  type NotificationSoundKey,
  type SoundCategory,
} from "@/lib/notificationSoundsCore";
import {
  type CustomSound,
  type NotificationSoundState,
  importCustomSound,
  loadNotificationSounds,
  previewBuiltInSound,
  previewImportedSound,
  removeImportedSound,
  renameImportedSound,
  restoreDefaultSounds,
  scheduleTestNotification,
  setCategorySound,
  soundFor,
  stopSoundPreview,
  syncNotificationSoundsToServer,
} from "@/lib/notificationSounds";
import { useToast } from "@/lib/toast";
import { COLORS, GLASS, RADIUS, useStyles } from "@/lib/theme";

/** Copy for every rejection, so no reason is ever shown as a raw code. */
const REJECTION_COPY: Record<string, string> = {
  "unsupported-format": "That file type can't be used for a notification. Choose an MP3, M4A, WAV or OGG file.",
  "too-large": "That file is larger than 1 MB. Choose a shorter or smaller sound.",
  "too-long": "That sound is longer than 5 seconds. Notification sounds should be short.",
  empty: "That file is empty.",
  unreadable: "Whisper couldn't read that audio file. Try a different file.",
  "copy-failed": "The file couldn't be saved on this phone. Free some storage and try again.",
};

export default function NotificationSounds() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();
  const [state, setState] = useState<NotificationSoundState>({ prefs: {}, custom: [] });
  const [permission, setPermission] = useState<string>("unknown");
  const [busy, setBusy] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [previewingKey, setPreviewingKey] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void loadNotificationSounds().then((next) => alive && setState(next));
    void Notifications.getPermissionsAsync()
      .then((p) => alive && setPermission(p.status))
      .catch(() => alive && setPermission("unknown"));
    return () => {
      alive = false;
      stopSoundPreview();
    };
  }, []);

  const chooseSound = useCallback(
    async (category: SoundCategory, sound: NotificationSoundKey) => {
      vibrate("tap");
      // Applied at once: the row shows the new choice before anything is saved or synced.
      setState((prev) => ({ ...prev, prefs: { ...prev.prefs, [category]: sound } }));
      const next = await setCategorySound(category, sound);
      setState(next);
    },
    []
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

  const confirmRemove = useCallback(
    (sound: CustomSound) => {
      Alert.alert("Remove this sound?", `“${sound.name}” will be deleted from this phone. This can't be undone.`, [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () => {
            void removeImportedSound(sound.id).then((next) => {
              setState(next);
              showToast("Sound removed.", { variant: "subtle" });
            });
          },
        },
      ]);
    },
    [showToast]
  );

  const saveRename = useCallback(
    async (id: string) => {
      const name = draftName.trim();
      setEditingId(null);
      if (!name) return;
      setState(await renameImportedSound(id, name));
    },
    [draftName]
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
          void restoreDefaultSounds().then(setState);
          showToast("Default sounds restored.", { variant: "success" });
        },
      },
    ]);
  }, [showToast]);

  const checkSync = useCallback(async () => {
    setBusy("sync");
    const result = await syncNotificationSoundsToServer();
    setBusy(null);
    if (result === "synced") showToast("Sound choices saved to your account.", { variant: "success" });
    else if (result === "not-registered") showToast("This phone isn't registered for notifications yet.", { variant: "subtle" });
    else showToast("Couldn't reach Whisper. Your choices are saved on this phone and will sync later.", { variant: "error" });
  }, [showToast]);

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
              doesn't override them. {Platform.OS !== "android" ? "Custom per-category sounds are an Android feature; on iOS the system sound is used." : ""}
            </Text>
          </View>
        </FrostPanel>

        <Text style={styles.sectionTitle}>Sound for each notification</Text>
        {SOUND_CATEGORIES.map((category) => {
          const current = soundFor(state, category.key);
          return (
            <FrostPanel key={category.key} variant="regular" style={styles.card}>
              <View style={styles.row}>
                <View style={styles.flex}>
                  <Text style={styles.rowTitle}>{category.label}</Text>
                  <Text style={styles.rowSub}>{category.description}</Text>
                </View>
              </View>
              <View style={styles.chipRow}>
                {NOTIFICATION_SOUND_KEYS.map((key) => {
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
              </View>
              <Text style={styles.rowSub}>{BUILT_IN_SOUNDS[current].description}</Text>
            </FrostPanel>
          );
        })}

        <Text style={styles.sectionTitle}>Preview</Text>
        <FrostPanel variant="regular" style={styles.card}>
          {NOTIFICATION_SOUND_KEYS.map((key) => (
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
            Imported sounds are copied into Whisper's private storage on this phone. They play here as previews. Android
            can't use a file added at runtime as a notification sound, so they aren't offered for notifications.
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
            <Text style={styles.rowSub}>No imported sounds yet. MP3, M4A, WAV or OGG, up to 5 seconds and 1 MB.</Text>
          ) : null}

          {state.custom.map((sound) => (
            <View key={sound.id} style={styles.customRow}>
              {editingId === sound.id ? (
                <TextInput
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
          Your sound choices are saved on this phone. Background notifications use a choice only after it has been saved to your account, and the account-side update is not active yet. Until then, notifications use the default sound.
        </Text>
        <FrostPanel variant="regular" style={styles.card}>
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
