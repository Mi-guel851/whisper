import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { router } from "expo-router";
import { Screen } from "@/components/Screen";
import { GradientButton } from "@/components/GradientButton";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { GlassSurface } from "@/components/glass/GlassSurface";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { COLORS, useStyles } from "@/lib/theme";
import {
  dataPreferences,
  saveDataPreferences,
  storageUsage,
  evictMedia,
  forgetMedia,
  DEFAULT_DATA_PREFERENCES,
  type DataPreferences,
  type MediaRecord,
} from "@/lib/localFirst/media";
import { withAccountDb, subscribeLocal } from "@/lib/localFirst/database";
import {
  getRestoreState,
  startRestoration,
  pauseRestoration,
  getSyncStatus,
  subscribeSync,
  syncPrivateData,
  EMPTY_RESTORE,
  type RestoreState,
} from "@/lib/localFirst/sync";
const bytes = (n: number) =>
  n < 1024 * 1024
    ? `${Math.round(n / 1024)} KB`
    : `${(n / 1024 / 1024).toFixed(1)} MB`;
type Usage = Awaited<ReturnType<typeof storageUsage>>;
export default function StorageAndData() {
  const styles = useStyles(makeStyles),
    { userId } = useSession(),
    { showToast } = useToast();
  const [prefs, setPrefs] = useState<DataPreferences>(DEFAULT_DATA_PREFERENCES),
    [usage, setUsage] = useState<Usage | null>(null),
    [restore, setRestore] = useState<RestoreState>(EMPTY_RESTORE),
    [sync, setSync] = useState(getSyncStatus),
    [media, setMedia] = useState<MediaRecord[]>([]),
    [error, setError] = useState<string | null>(null),
    [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    if (!userId) return;
    try {
      const [u, p, r, m] = await Promise.all([
        storageUsage(userId),
        dataPreferences(userId),
        getRestoreState(userId),
        withAccountDb(userId, (db) =>
          db.getAllAsync<MediaRecord>(
            "SELECT * FROM media WHERE protected=0 AND kind NOT IN ('staging','avatar') ORDER BY bytes DESC LIMIT 40"
          )
        ),
      ]);
      setUsage(u);
      setPrefs(p);
      setRestore(r);
      setMedia(m);
      setError(null);
    } catch {
      setError(
        "Encrypted local storage is unavailable. Install the new Whisper APK or retry after unlocking your phone."
      );
    }
  }, [userId]);
  useEffect(() => {
    let active = true;
    void refresh();
    const stop = subscribeSync(() => {
      if (active) setSync(getSyncStatus());
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const local = userId
      ? subscribeLocal(userId, () => {
          if (timer) return;
          timer = setTimeout(() => {
            timer = undefined;
            if (active) void refresh();
          }, 600);
        })
      : () => {};
    return () => {
      active = false;
      stop();
      local();
      if (timer) clearTimeout(timer);
    };
  }, [userId, refresh]);
  const update = async (patch: Partial<DataPreferences>) => {
    if (!userId) return;
    try {
      await saveDataPreferences(userId, patch);
      setPrefs((old) => ({ ...old, ...patch }));
    } catch {
      showToast("Could not save this preference.", { variant: "error" });
    }
  };
  const clear = () =>
    Alert.alert(
      "Clear downloaded media?",
      "This removes reusable downloads from this phone. Cloud messages and unsent recordings and attachments remain intact.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clear downloads",
          style: "destructive",
          onPress: () => {
            if (!userId) return;
            setBusy(true);
            void evictMedia(userId)
              .then(() => refresh())
              .catch(() =>
                showToast("Could not clear all downloads.", {
                  variant: "error",
                })
              )
              .finally(() => setBusy(false));
          },
        },
      ]
    );
  const toggle = (
    title: string,
    value: boolean,
    onChange: (value: boolean) => void,
    description?: string
  ) => (
    <View style={styles.row}>
      <View style={styles.grow}>
        <Text style={styles.label}>{title}</Text>
        {description ? <Text style={styles.note}>{description}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        accessibilityLabel={title}
        trackColor={{ true: "#21bed7" }}
      />
    </View>
  );
  return (
    <Screen padded={false}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={24} color={COLORS.text} />
        </Pressable>
        <Text style={styles.title}>Storage and Data</Text>
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        {error ? (
          <GlassSurface style={styles.card}>
            <Text style={styles.note}>{error}</Text>
            <GradientButton label="Retry" onPress={() => void refresh()} />
          </GlassSurface>
        ) : null}
        <GlassSurface style={styles.card}>
          <Text style={styles.heading}>On this phone</Text>
          <Text style={styles.total}>
            {usage ? bytes(usage.total) : "Measuring…"}
          </Text>
          {usage ? (
            <>
              {[
                ["Voice notes", usage.voice],
                ["Images", usage.images],
                ["Attachments", usage.attachments],
                ["Pending attachments", usage.pending],
                ["Message database", usage.database],
              ].map(([label, value]) => (
                <View key={label} style={styles.row}>
                  <Text style={styles.label}>{label}</Text>
                  <Text style={styles.note}>{bytes(Number(value))}</Text>
                </View>
              ))}
            </>
          ) : null}
          <Text style={styles.note}>
            Saved messages remain readable offline. View-once media is excluded
            from reusable downloads.
          </Text>
          <GradientButton
            label="Clear downloaded media"
            variant="glass"
            loading={busy}
            onPress={clear}
          />
        </GlassSurface>
        <GlassSurface style={styles.card}>
          <Text style={styles.heading}>Downloads</Text>
          {toggle(
            "Auto-download on Wi-Fi",
            prefs.autoWifi,
            (value) => void update({ autoWifi: value })
          )}
          {toggle(
            "Auto-download on mobile data",
            prefs.autoMobile,
            (value) => void update({ autoMobile: value })
          )}
          {toggle(
            "Save profile pictures on mobile data",
            prefs.cacheAvatars,
            (value) => void update({ cacheAvatars: value }),
            "Avatars stay on this phone so people you've seen keep their picture offline."
          )}
          {toggle(
            "Wi-Fi-only restoration",
            prefs.wifiOnly,
            (value) => void update({ wifiOnly: value })
          )}
          {toggle(
            "Include media when restoring",
            prefs.restoreMedia,
            (value) => void update({ restoreMedia: value })
          )}
          {toggle(
            "Resume restoration automatically",
            prefs.automaticRestore,
            (value) => void update({ automaticRestore: value }),
            "After you choose Restore, continue whenever a suitable connection returns."
          )}
          <Text style={styles.label}>Download limit</Text>
          <View style={styles.limits}>
            {[128, 256, 512, 1024, 2048].map((limit) => (
              <Pressable
                key={limit}
                onPress={() => void update({ limitMB: limit })}
                accessibilityRole="radio"
                accessibilityState={{ checked: prefs.limitMB === limit }}
                style={[
                  styles.chip,
                  prefs.limitMB === limit && styles.selected,
                ]}
              >
                <Text
                  style={[
                    styles.label,
                    prefs.limitMB === limit && { color: COLORS.contrast },
                  ]}
                >
                  {limit >= 1024 ? `${limit / 1024} GB` : `${limit} MB`}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.note}>
            The limit applies to reusable downloads. Unsent media is always
            protected.
          </Text>
        </GlassSurface>
        <GlassSurface style={styles.card}>
          <Text style={styles.heading}>Restore your Whispers</Text>
          <Text style={styles.note}>
            Conversations → recent messages → remaining history → eligible
            media. Continue using Whisper while restoration runs. Download size
            is available only after files are measured; cloud estimates are not
            currently supplied by the server.
          </Text>
          <Text accessibilityLiveRegion="polite" style={styles.label}>
            {restore.phase === "restoring"
              ? `${
                  restore.category
                } · ${restore.messages.toLocaleString()} messages restored`
              : restore.phase === "complete"
              ? "Restoration complete"
              : restore.error ?? "Restore available account history securely."}
          </Text>
          <GradientButton
            label={
              restore.phase === "restoring"
                ? "Pause restoration"
                : restore.phase === "complete"
                ? "Check for more history"
                : "Restore my data"
            }
            onPress={() => {
              if (!userId) return;
              if (restore.phase === "restoring") void pauseRestoration(userId);
              else
                void startRestoration(userId, {
                  wifiOnly: prefs.wifiOnly,
                  media: prefs.restoreMedia,
                });
            }}
          />
          <Text style={styles.note}>
            Deleted cloud content, consumed view-once media and unsynchronized
            data from a previous installation cannot be recovered.
          </Text>
        </GlassSurface>
        <GlassSurface style={styles.card}>
          <Text style={styles.heading}>Synchronization</Text>
          <Text style={styles.label}>
            {sync.state === "syncing"
              ? "Synchronizing messages…"
              : sync.state === "offline"
              ? "Waiting for connection…"
              : sync.error ?? "Your saved messages are available offline."}
          </Text>
          {sync.lastSyncedAt ? (
            <Text style={styles.note}>
              Last synchronized {new Date(sync.lastSyncedAt).toLocaleString()}
            </Text>
          ) : null}
          <GradientButton
            label="Sync now"
            variant="glass"
            onPress={() => {
              if (userId) void syncPrivateData(userId);
            }}
          />
        </GlassSurface>
        {usage && Object.keys(usage.conversations).length ? (
          <GlassSurface style={styles.card}>
            <Text style={styles.heading}>Storage by conversation</Text>
            {Object.entries(usage.conversations)
              .sort((a, b) => b[1] - a[1])
              .map(([id, size]) => (
                <Pressable
                  key={id}
                  style={styles.row}
                  onPress={() =>
                    router.push({
                      pathname: "/conversation",
                      params: { conversationId: id },
                    })
                  }
                >
                  <Text style={styles.label}>
                    Conversation · {id.slice(-6)}
                  </Text>
                  <Text style={styles.note}>{bytes(size)}</Text>
                </Pressable>
              ))}
          </GlassSurface>
        ) : null}
        {media.length ? (
          <GlassSurface style={styles.card}>
            <Text style={styles.heading}>Downloaded chat media</Text>
            {media.map((item) => (
              <Pressable
                key={item.id}
                style={styles.row}
                onPress={() =>
                  Alert.alert(
                    "Remove this download?",
                    "The cloud message stays intact. Download it again when connected.",
                    [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Remove",
                        style: "destructive",
                        onPress: () => {
                          if (userId)
                            void forgetMedia(userId, item.id).then(refresh);
                        },
                      },
                    ]
                  )
                }
              >
                <Text style={styles.label}>
                  {item.kind === "voice"
                    ? "Voice note"
                    : item.kind === "avatar"
                    ? "Profile picture"
                    : "Attachment"}
                </Text>
                <Text style={styles.note}>{bytes(item.bytes)} · Remove</Text>
              </Pressable>
            ))}
          </GlassSurface>
        ) : null}
      </ScrollView>
    </Screen>
  );
}
const makeStyles = () =>
  StyleSheet.create({
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 16,
      padding: 18,
    },
    title: { color: COLORS.text, fontSize: 21, fontWeight: "800" },
    content: { padding: 18, paddingBottom: 60, gap: 18 },
    card: { padding: 18, borderRadius: 24, gap: 14 },
    heading: { fontSize: 18, fontWeight: "800", color: COLORS.text },
    total: { fontSize: 34, fontWeight: "800", color: COLORS.text },
    row: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingVertical: 8,
    },
    grow: { flex: 1 },
    label: { fontSize: 14, fontWeight: "600", color: COLORS.text },
    note: { fontSize: 13, color: COLORS.muted, lineHeight: 20 },
    limits: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: {
      paddingVertical: 9,
      paddingHorizontal: 12,
      borderRadius: 14,
      backgroundColor: COLORS.surfaceSolid,
    },
    selected: { backgroundColor: COLORS.purple },
  });
