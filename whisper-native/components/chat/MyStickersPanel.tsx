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
import { CLOUDINARY_FOLDERS, UploadError, discardUpload, uploadImage, waitForBackgroundRemoval } from "@/lib/uploads";
import type { UserSticker } from "@/lib/userStickers";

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
  const [editTarget, setEditTarget] = useState<UserSticker | null>(null);
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [favoriteBusy, setFavoriteBusy] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserSticker | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void supabase
      .from("user_stickers")
      .select("*")
      .eq("user_id", userId)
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

  async function toggleFavorite(sticker: UserSticker) {
    if (favoriteBusy) return;
    setFavoriteBusy(sticker.id);
    const next = !sticker.is_favorite;
    try {
      const { error } = await supabase
        .from("user_stickers")
        .update({ is_favorite: next })
        .eq("id", sticker.id)
        .eq("user_id", userId);
      if (error) {
        showToast("Couldn't update that favorite.");
        return;
      }
      setStickers((prev) => (prev || []).map((row) => row.id === sticker.id ? { ...row, is_favorite: next } : row));
    } catch {
      showToast("Couldn't update that favorite.");
    } finally {
      setFavoriteBusy(null);
    }
  }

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
    } catch {
      showToast("Couldn't delete that sticker.");
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  }

  const visibleStickers = (stickers ?? []).filter((sticker) => !favoriteOnly || sticker.is_favorite);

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

      <View style={styles.filterRow}>
        <Pressable
          onPress={() => setFavoriteOnly(false)}
          accessibilityRole="button"
          accessibilityState={{ selected: !favoriteOnly }}
          style={[styles.filterButton, !favoriteOnly && styles.filterButtonActive]}
        >
          <Text style={[styles.filterText, !favoriteOnly && styles.filterTextActive]}>All {stickers?.length ?? 0}</Text>
        </Pressable>
        <Pressable
          onPress={() => setFavoriteOnly(true)}
          accessibilityRole="button"
          accessibilityState={{ selected: favoriteOnly }}
          style={[styles.filterButton, favoriteOnly && styles.filterButtonActive]}
        >
          <Ionicons name="heart" size={12} color={favoriteOnly ? COLORS.purple : CHAT.meta} />
          <Text style={[styles.filterText, favoriteOnly && styles.filterTextActive]}>Favorites</Text>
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
      ) : visibleStickers.length === 0 ? (
        <View style={styles.center}>
          <Ionicons name="heart-outline" size={28} color={COLORS.purple} />
          <Text style={styles.emptyTitle}>No favorites yet</Text>
          <Text style={styles.emptyText}>Tap the heart on a sticker to keep it close.</Text>
        </View>
      ) : (
        <FlatList
          data={visibleStickers}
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
                  onPress={() => void toggleFavorite(item)}
                  disabled={favoriteBusy === item.id}
                  accessibilityRole="button"
                  accessibilityLabel={item.is_favorite ? `Remove from favorites: ${item.name}` : `Add to favorites: ${item.name}`}
                  hitSlop={6}
                  style={styles.favoriteBadge}
                >
                  <Ionicons name={item.is_favorite ? "heart" : "heart-outline"} size={12} color={item.is_favorite ? "#fb7185" : "#fff"} />
                </Pressable>
                <Pressable
                  onPress={() => setEditTarget(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`Edit sticker: ${item.name}`}
                  hitSlop={6}
                  style={styles.editBadge}
                >
                  <Ionicons name="create-outline" size={12} color="#fff" />
                </Pressable>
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

      {creating || editTarget ? (
        <StickerMaker
          key={editTarget?.id ?? "new-sticker"}
          userId={userId}
          accessToken={session?.access_token ?? ""}
          existingCount={stickers?.length ?? 0}
          editing={editTarget}
          showToast={showToast}
          onClose={() => {
            setCreating(false);
            setEditTarget(null);
          }}
          onSaved={(sticker) => {
            setStickers((prev) => {
              const rows = prev || [];
              return rows.some((row) => row.id === sticker.id)
                ? rows.map((row) => row.id === sticker.id ? sticker : row)
                : [sticker, ...rows];
            });
            setCreating(false);
            setEditTarget(null);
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
  editing,
  showToast,
  onClose,
  onSaved,
}: {
  userId: string;
  accessToken: string;
  existingCount: number;
  editing: UserSticker | null;
  showToast: (message: string) => void;
  onClose: () => void;
  onSaved: (sticker: UserSticker) => void;
}) {
  const styles = useStyles(makeStyles);
  const [imageUri, setImageUri] = useState<string | null>(editing?.media_url ?? null);
  const [imageReady, setImageReady] = useState(!editing);
  const [stickerName, setStickerName] = useState(editing?.name ?? "");
  const [caption, setCaption] = useState("");
  const [removeBackground, setRemoveBackground] = useState(false);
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
    setImageReady(false);
    setImageUri(picked.assets[0].uri);
  }

  async function save() {
    if (!imageUri || !imageReady || saving) return;
    if (!editing && existingCount >= MAX_STICKERS) {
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
        accessToken,
        { backgroundRemoval: removeBackground, preserveTransparency: true }
      );
      uploadedUrl = uploaded.url;
      let finalUrl = uploaded.url;
      if (removeBackground) {
        const processed = await waitForBackgroundRemoval(uploaded.publicId, accessToken);
        finalUrl = processed.url;
        uploadedUrl = finalUrl;
      }

      const name = (stickerName.trim() || caption.trim() || "My sticker").slice(0, 64);
      const mutation = editing
        ? await supabase
            .from("user_stickers")
            .update({ name, media_url: finalUrl, mime_type: "image/png", is_animated: false, width: STICKER_EDGE, height: STICKER_EDGE })
            .eq("id", editing.id)
            .eq("user_id", userId)
            .select("*")
            .single()
        : await supabase
            .from("user_stickers")
            .insert({
              user_id: userId,
              name,
              media_url: finalUrl,
              mime_type: "image/png",
              is_animated: false,
              is_favorite: false,
              source_message_id: null,
              width: STICKER_EDGE,
              height: STICKER_EDGE,
            })
            .select("*")
            .single();

      if (mutation.error || !mutation.data) {
        void discardUpload(uploaded.url, accessToken);
        uploadedUrl = null;
        showToast("Couldn't save the sticker. Please try again.");
        return;
      }

      uploadedUrl = null;
      if (editing) void discardUpload(editing.media_url, accessToken);
      showToast(editing ? "Sticker updated ✨" : "Sticker created ✨");
      onSaved(mutation.data as UserSticker);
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
        <Text style={styles.makerTitle}>{editing ? "Edit sticker" : "New sticker"}</Text>
        <Pressable
          onPress={() => void save()}
          disabled={!imageUri || !imageReady || saving}
          accessibilityRole="button"
          accessibilityLabel={editing ? "Save sticker changes" : "Save sticker"}
        >
          {imageUri && imageReady ? (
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
              <Image
                source={{ uri: imageUri }}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                onLoad={() => setImageReady(true)}
                onError={() => setImageReady(false)}
              />
              {caption.trim() ? (
                <Text style={styles.canvasCaption} numberOfLines={2} allowFontScaling={false}>
                  {caption.trim()}
                </Text>
              ) : null}
            </View>

            <TextInput
              value={stickerName}
              onChangeText={(value) => setStickerName(value.slice(0, 64))}
              placeholder="Sticker name (optional)"
              placeholderTextColor={CHAT.meta}
              keyboardAppearance={GLASS.tint === "light" ? "light" : "dark"}
              accessibilityLabel="Sticker name"
              style={styles.captionInput}
              maxLength={64}
            />

            <TextInput
              value={caption}
              onChangeText={(value) => setCaption(value.slice(0, 24))}
              placeholder="Add text to image (optional)"
              placeholderTextColor={CHAT.meta}
              keyboardAppearance={GLASS.tint === "light" ? "light" : "dark"}
              accessibilityLabel="Text on sticker image"
              style={styles.captionInput}
              maxLength={24}
            />

            <Pressable onPress={() => void choosePhoto()} accessibilityRole="button">
              <Text style={styles.changePhoto}>Choose a different photo</Text>
            </Pressable>

            <Pressable
              onPress={() => setRemoveBackground((current) => !current)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: removeBackground }}
              style={[styles.backgroundRemoval, removeBackground && styles.backgroundRemovalOn]}
            >
              <Ionicons
                name={removeBackground ? "checkmark-circle" : "sparkles-outline"}
                size={18}
                color={removeBackground ? COLORS.success : COLORS.purple}
              />
              <View style={styles.backgroundRemovalCopy}>
                <Text style={styles.backgroundRemovalTitle}>Remove photo background</Text>
                <Text style={styles.backgroundRemovalDetail}>
                  Cloudinary AI cutout. This needs background-removal access on the image account.
                </Text>
              </View>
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
    filterRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingBottom: 6 },
    filterButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      borderRadius: 999,
      paddingHorizontal: 11,
      paddingVertical: 6,
      backgroundColor: CHAT.field,
      borderWidth: 1,
      borderColor: CHAT.chromeBorder,
    },
    filterButtonActive: { backgroundColor: "rgba(139,92,246,0.14)", borderColor: "rgba(139,92,246,0.42)" },
    filterText: { color: CHAT.meta, fontSize: 11, fontWeight: "700" },
    filterTextActive: { color: COLORS.purple },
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
    favoriteBadge: {
      position: "absolute",
      top: 4,
      left: 4,
      width: 24,
      height: 24,
      borderRadius: 12,
      backgroundColor: "rgba(0,0,0,0.58)",
      alignItems: "center",
      justifyContent: "center",
      zIndex: 2,
    },
    editBadge: {
      position: "absolute",
      right: 4,
      bottom: 4,
      width: 24,
      height: 24,
      borderRadius: 12,
      backgroundColor: "rgba(0,0,0,0.58)",
      alignItems: "center",
      justifyContent: "center",
      zIndex: 2,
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
    backgroundRemoval: {
      width: "100%",
      maxWidth: 300,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      borderRadius: 14,
      padding: 12,
      borderWidth: 1,
      borderColor: CHAT.chromeBorder,
      backgroundColor: CHAT.field,
    },
    backgroundRemovalOn: { borderColor: "rgba(34,197,94,0.5)", backgroundColor: "rgba(34,197,94,0.08)" },
    backgroundRemovalCopy: { flex: 1, gap: 2 },
    backgroundRemovalTitle: { color: CHAT.bubbleText, fontSize: 12, fontWeight: "800" },
    backgroundRemovalDetail: { color: CHAT.meta, fontSize: 10.5, lineHeight: 14 },
  });
