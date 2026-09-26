import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { captureRef } from "react-native-view-shot";

import type { StickerDef } from "@/lib/chatMedia";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { CHAT, COLORS, GLASS, GRADIENT_COLORS, useStyles } from "@/lib/theme";
import { CLOUDINARY_FOLDERS, UploadError, discardUpload, uploadImage } from "@/lib/uploads";

/**
 * The "Created" tab — a port of the web repo's `components/chat/MyStickersPanel.tsx`.
 *
 * Stickers the signed-in user has made, plus the maker. Rows live in
 * `user_stickers` (RLS: strictly own rows), bytes in Cloudinary under
 * `whisper/stickers/<user-id>/…` — the same owner-in-the-path convention as
 * every other upload, so the web's /api/cloudinary/destroy can authorise the
 * cleanup when a sticker is deleted. A sticker made here shows up in the web
 * app's Created tab and vice versa.
 *
 * The maker: the OS picker's square crop does the web's pan/zoom, an optional
 * WhatsApp-style caption is drawn on top, and the square is captured at 512px
 * (the web's STICKER_EDGE) as a PNG so transparency survives.
 */

export type UserSticker = {
  id: string;
  user_id: string;
  name: string;
  media_url: string;
  mime_type: string;
  is_animated: boolean;
  width: number | null;
  height: number | null;
  created_at: string;
};

const STICKER_EDGE = 512;
const MAX_STICKERS = 60;
const COLS = 4;

export default function MyStickersPanel({
  userId,
  onPick,
  sending,
  showToast,
}: {
  userId: string;
  onPick: (sticker: StickerDef) => void;
  sending: string | null;
  showToast: (message: string) => void;
}) {
  const styles = useStyles(makeStyles);
  const { session } = useSession();
  const [stickers, setStickers] = useState<UserSticker[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<UserSticker | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void supabase
      .from("user_stickers")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(MAX_STICKERS)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          setStickers([]);
          return;
        }
        setStickers((data as UserSticker[]) || []);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  async function handleDelete(sticker: UserSticker) {
    setDeleting(true);
    try {
      const { error } = await supabase
        .from("user_stickers")
        .delete()
        .eq("id", sticker.id)
        .eq("user_id", userId);
      if (error) {
        showToast("Couldn't delete that sticker.");
        return;
      }
      setStickers((prev) => (prev || []).filter((s) => s.id !== sticker.id));
      /* Best-effort: the row is the source of truth, the asset is cleanup. */
      if (session?.access_token) void discardUpload(sticker.media_url, session.access_token);
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>My stickers</Text>
        <Pressable
          onPress={() => setCreating(true)}
          accessibilityRole="button"
          accessibilityLabel="Create sticker"
        >
          <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.createPill}>
            <Ionicons name="add" size={14} color={COLORS.contrast} />
            <Text style={styles.createPillText}>Create sticker</Text>
          </LinearGradient>
        </Pressable>
      </View>

      {stickers === null ? (
        <View style={styles.center}>
          <ActivityIndicator color={CHAT.meta} />
        </View>
      ) : stickers.length === 0 ? (
        <View style={styles.center}>
          <View style={styles.medallion}>
            <Ionicons name="sparkles" size={24} color={COLORS.purple} />
          </View>
          <Text style={styles.emptyTitle}>Make it yours</Text>
          <Text style={styles.emptyText}>Turn any photo into a sticker you can send in every chat.</Text>
          <Pressable onPress={() => setCreating(true)} style={styles.emptyButton} accessibilityRole="button">
            <Ionicons name="add" size={14} color={CHAT.bubbleText} />
            <Text style={styles.emptyButtonText}>Create your first sticker</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={stickers}
          numColumns={COLS}
          keyExtractor={(item, index) => item?.id ?? `sticker-${index}`}
          contentContainerStyle={styles.grid}
          keyboardShouldPersistTaps="always"
          renderItem={({ item }) => {
            const isSending = sending === item.media_url;
            return (
              <View style={styles.cell}>
                <Pressable
                  onPress={() => onPick({ id: item.id, url: item.media_url, name: item.name })}
                  onLongPress={() => setDeleteTarget(item)}
                  disabled={Boolean(sending)}
                  accessibilityRole="button"
                  accessibilityLabel={`Send sticker: ${item.name}`}
                  accessibilityHint="Long press to delete"
                  style={styles.cellButton}
                >
                  <Image source={{ uri: item.media_url }} style={styles.sticker} contentFit="contain" />
                </Pressable>
                {isSending ? (
                  <View pointerEvents="none" style={styles.sendingVeil}>
                    <ActivityIndicator color="#fff" />
                  </View>
                ) : null}
                <Pressable
                  onPress={() => setDeleteTarget(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`Delete sticker: ${item.name}`}
                  hitSlop={6}
                  style={styles.deleteBadge}
                >
                  <Ionicons name="trash" size={11} color="#fff" />
                </Pressable>
              </View>
            );
          }}
        />
      )}

      {creating ? (
        <StickerMaker
          userId={userId}
          accessToken={session?.access_token ?? ""}
          existingCount={stickers?.length ?? 0}
          showToast={showToast}
          onClose={() => setCreating(false)}
          onCreated={(sticker) => {
            setStickers((prev) => [sticker, ...(prev || [])]);
            setCreating(false);
          }}
        />
      ) : null}

      {deleteTarget ? (
        <Pressable style={styles.confirmVeil} onPress={() => !deleting && setDeleteTarget(null)}>
          <Pressable style={styles.confirmCard} onPress={() => {}}>
            <Text style={styles.confirmTitle}>Delete this sticker?</Text>
            <Image source={{ uri: deleteTarget.media_url }} style={styles.confirmImage} contentFit="contain" />
            <View style={styles.confirmRow}>
              <Pressable
                onPress={() => setDeleteTarget(null)}
                disabled={deleting}
                style={[styles.confirmButton, styles.confirmCancel]}
              >
                <Text style={styles.confirmCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => void handleDelete(deleteTarget)}
                disabled={deleting}
                style={[styles.confirmButton, styles.confirmDelete, deleting && { opacity: 0.6 }]}
              >
                <Text style={styles.confirmDeleteText}>{deleting ? "Deleting…" : "Delete"}</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      ) : null}
    </View>
  );
}

/* ── The maker ─────────────────────────────────────────────────────────── */

function StickerMaker({
  userId,
  accessToken,
  existingCount,
  showToast,
  onClose,
  onCreated,
}: {
  userId: string;
  accessToken: string;
  existingCount: number;
  showToast: (message: string) => void;
  onClose: () => void;
  onCreated: (sticker: UserSticker) => void;
}) {
  const styles = useStyles(makeStyles);
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [saving, setSaving] = useState(false);
  const canvasRef = useRef<View>(null);

  async function choosePhoto() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      showToast("Photo access is off. Turn it on in your settings to make a sticker.");
      return;
    }
    /* The system crop is the web maker's pan + zoom inside a square. */
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.9,
      exif: false,
    });
    if (picked.canceled || !picked.assets[0]) return;
    setImageUri(picked.assets[0].uri);
  }

  async function save() {
    if (!imageUri || saving) return;
    if (existingCount >= MAX_STICKERS) {
      showToast(`You can keep up to ${MAX_STICKERS} stickers — delete one first.`);
      return;
    }
    if (!accessToken) {
      showToast("Your session expired. Sign in again.");
      return;
    }
    setSaving(true);
    let uploadedUrl: string | null = null;
    try {
      const uri = await captureRef(canvasRef, {
        format: "png",
        result: "tmpfile",
        width: STICKER_EDGE,
        height: STICKER_EDGE,
      });
      const uploaded = await uploadImage(
        { uri, mimeType: "image/png", fileName: `sticker-${Date.now()}.png` },
        `${CLOUDINARY_FOLDERS.stickers}/${userId}`,
        accessToken
      );
      uploadedUrl = uploaded.url;

      const name = (caption.trim() || "My sticker").slice(0, 64);
      const { data, error } = await supabase
        .from("user_stickers")
        .insert({
          user_id: userId,
          name,
          media_url: uploaded.url,
          mime_type: "image/png",
          is_animated: false,
          width: STICKER_EDGE,
          height: STICKER_EDGE,
        })
        .select()
        .single();

      if (error || !data) {
        /* Roll the orphaned asset back, same pattern as photo sends. */
        void discardUpload(uploaded.url, accessToken);
        showToast("Couldn't save the sticker. Please try again.");
        return;
      }
      showToast("Sticker created ✨");
      onCreated(data as UserSticker);
    } catch (error) {
      if (uploadedUrl) void discardUpload(uploadedUrl, accessToken);
      showToast(error instanceof UploadError ? error.message : "Couldn't create that sticker.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={styles.maker}>
      <View style={styles.makerHeader}>
        <Pressable
          onPress={onClose}
          disabled={saving}
          accessibilityRole="button"
          accessibilityLabel="Close sticker maker"
          style={styles.makerIcon}
        >
          <Ionicons name="close" size={20} color={CHAT.bubbleText} />
        </Pressable>
        <Text style={styles.makerTitle}>New sticker</Text>
        <Pressable
          onPress={() => void save()}
          disabled={!imageUri || saving}
          accessibilityRole="button"
          accessibilityLabel="Save sticker"
        >
          {imageUri ? (
            <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.makerIcon}>
              {saving ? <ActivityIndicator color={COLORS.contrast} size="small" /> : <Ionicons name="checkmark" size={19} color={COLORS.contrast} />}
            </LinearGradient>
          ) : (
            <View style={[styles.makerIcon, { backgroundColor: CHAT.field, opacity: 0.5 }]}>
              <Ionicons name="checkmark" size={19} color={CHAT.meta} />
            </View>
          )}
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.makerBody} keyboardShouldPersistTaps="handled">
        {!imageUri ? (
          <Pressable onPress={() => void choosePhoto()} style={styles.dropZone} accessibilityRole="button">
            <Ionicons name="add" size={24} color={CHAT.meta} />
            <Text style={styles.dropZoneText}>Choose a photo</Text>
          </Pressable>
        ) : (
          <>
            {/* The captured square: transparent background, image, caption. */}
            <View ref={canvasRef} collapsable={false} style={styles.canvas}>
              <Image source={{ uri: imageUri }} style={StyleSheet.absoluteFill} contentFit="cover" />
              {caption.trim() ? (
                <Text style={styles.canvasCaption} numberOfLines={2} allowFontScaling={false}>
                  {caption.trim()}
                </Text>
              ) : null}
            </View>

            <TextInput
              value={caption}
              onChangeText={(value) => setCaption(value.slice(0, 24))}
              placeholder="Add text (optional)"
              placeholderTextColor={CHAT.meta}
              keyboardAppearance={GLASS.tint === "light" ? "light" : "dark"}
              accessibilityLabel="Sticker text"
              style={styles.captionInput}
            />

            <Pressable onPress={() => void choosePhoto()} accessibilityRole="button">
              <Text style={styles.changePhoto}>Choose a different photo</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    wrap: { flex: 1, minHeight: 0 },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 6,
    },
    title: {
      color: CHAT.meta,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 0.9,
      textTransform: "uppercase",
    },
    createPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    createPillText: { color: COLORS.contrast, fontSize: 12, fontWeight: "900" },
    center: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 24 },
    medallion: {
      width: 56,
      height: 56,
      borderRadius: 28,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: CHAT.field,
      borderWidth: 1,
      borderColor: CHAT.chromeBorder,
      marginBottom: 10,
    },
    emptyTitle: { color: CHAT.bubbleText, fontSize: 14, fontWeight: "800" },
    emptyText: { color: CHAT.meta, fontSize: 12, marginTop: 4, textAlign: "center", maxWidth: 230 },
    emptyButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      marginTop: 12,
      borderRadius: 999,
      paddingHorizontal: 16,
      paddingVertical: 8,
      backgroundColor: CHAT.field,
      borderWidth: 1,
      borderColor: CHAT.chromeBorder,
    },
    emptyButtonText: { color: CHAT.bubbleText, fontSize: 12, fontWeight: "700" },
    grid: { paddingHorizontal: 12, paddingBottom: 12, paddingTop: 4 },
    cell: { flex: 1 / COLS, aspectRatio: 1, padding: 4 },
    cellButton: { flex: 1, borderRadius: 12, padding: 4 },
    sticker: { width: "100%", height: "100%" },
    sendingVeil: {
      position: "absolute",
      top: 4,
      left: 4,
      right: 4,
      bottom: 4,
      borderRadius: 12,
      backgroundColor: "rgba(0,0,0,0.4)",
      alignItems: "center",
      justifyContent: "center",
    },
    deleteBadge: {
      position: "absolute",
      top: 0,
      right: 0,
      width: 22,
      height: 22,
      borderRadius: 11,
      backgroundColor: "rgba(244,63,94,0.9)",
      alignItems: "center",
      justifyContent: "center",
    },
    confirmVeil: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 30,
      backgroundColor: "rgba(0,0,0,0.6)",
      alignItems: "center",
      justifyContent: "center",
      padding: 16,
    },
    confirmCard: {
      width: "100%",
      maxWidth: 260,
      borderRadius: 18,
      padding: 16,
      backgroundColor: CHAT.chrome,
      borderWidth: 1,
      borderColor: CHAT.chromeBorder,
      alignItems: "center",
    },
    confirmTitle: { color: CHAT.bubbleText, fontSize: 14, fontWeight: "900" },
    confirmImage: { width: 80, height: 80, marginVertical: 12 },
    confirmRow: { flexDirection: "row", gap: 8, alignSelf: "stretch" },
    confirmButton: { flex: 1, borderRadius: 12, paddingVertical: 9, alignItems: "center" },
    confirmCancel: { backgroundColor: CHAT.field, borderWidth: 1, borderColor: CHAT.chromeBorder },
    confirmCancelText: { color: CHAT.bubbleText, fontSize: 12, fontWeight: "700" },
    confirmDelete: { backgroundColor: "#f43f5e" },
    confirmDeleteText: { color: "#fff", fontSize: 12, fontWeight: "900" },

    maker: { ...StyleSheet.absoluteFillObject, zIndex: 30, backgroundColor: CHAT.chrome },
    makerHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: CHAT.chromeBorder,
    },
    makerIcon: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
    makerTitle: { color: CHAT.bubbleText, fontSize: 14, fontWeight: "900" },
    makerBody: { alignItems: "center", gap: 12, padding: 16 },
    dropZone: {
      width: 170,
      height: 170,
      borderRadius: 24,
      borderWidth: 2,
      borderStyle: "dashed",
      borderColor: CHAT.chromeBorder,
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      marginTop: 8,
    },
    dropZoneText: { color: CHAT.meta, fontSize: 13, fontWeight: "700" },
    canvas: {
      width: 176,
      height: 176,
      borderRadius: 24,
      overflow: "hidden",
      backgroundColor: "transparent",
      justifyContent: "flex-end",
      alignItems: "center",
    },
    /* WhatsApp-style caption: bold white, bottom-centred. The dark outline
       was a declared textShadow — useStyles scrubs glow keys at runtime, so
       it never rendered; the declaration is gone with it. */
    canvasCaption: {
      color: "#fff",
      fontSize: 20,
      fontWeight: "900",
      textAlign: "center",
      paddingHorizontal: 8,
      marginBottom: 10,
    },
    captionInput: {
      width: "100%",
      maxWidth: 280,
      borderRadius: 999,
      paddingHorizontal: 16,
      paddingVertical: 8,
      fontSize: 14,
      color: CHAT.bubbleText,
      backgroundColor: CHAT.field,
      borderWidth: 1,
      borderColor: CHAT.chromeBorder,
    },
    changePhoto: { color: CHAT.meta, fontSize: 12, fontWeight: "600" },
  });
