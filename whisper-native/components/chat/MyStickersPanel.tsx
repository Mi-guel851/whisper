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

import type { PendingPhotoPreview } from "@/components/chat/PhotoSendPreview";
import type { StickerDef } from "@/lib/chatMedia";
import { useSession } from "@/lib/session";
import {
  removeStickerBackground,
  type CutoutFailure,
} from "@/lib/stickerCutout";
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
 * The maker: pick or take a photo, cut the subject out ON DEVICE
 * (`lib/stickerCutout.ts` — ML Kit on Android, Apple Vision on iOS; no hosted
 * background-removal API, no cost), preview the cutout on a transparency
 * checkerboard with Retry/Cancel, then the square is captured at 512px (the
 * web's STICKER_EDGE) as a PNG so transparency survives — never JPEG. An
 * optional WhatsApp-style caption is drawn on top before the capture. When the
 * cutout fails, no subject is found, or the device can't segment (iOS < 15 or
 * the simulator), the maker offers to send the untouched photo as a normal
 * image instead of losing it.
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
  onSendOriginal,
}: {
  userId: string;
  onPick: (sticker: StickerDef) => void;
  sending: string | null;
  showToast: (message: string) => void;
  /** Cutout fallback: hand the untouched photo to the normal photo-send flow. */
  onSendOriginal: (photo: PendingPhotoPreview) => void;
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
          onSendOriginal={onSendOriginal}
          onClose={() => setCreating(false)}
          onCreated={(sticker) => {
            setStickers((prev) => [sticker, ...(prev || [])]);
            setCreating(false);
            /* The flow's last step: the fresh cutout goes straight to the chat
               as a sticker message — the same row shape (and realtime path) as
               tapping a sticker in the grid. */
            onPick({ id: sticker.id, url: sticker.media_url, name: sticker.name });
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

type PickedPhoto = {
  uri: string;
  mimeType: string;
  fileName: string;
  width?: number;
  height?: number;
};

type MakerStatus = "idle" | "processing" | "ready" | "error";

function StickerMaker({
  userId,
  accessToken,
  existingCount,
  showToast,
  onSendOriginal,
  onClose,
  onCreated,
}: {
  userId: string;
  accessToken: string;
  existingCount: number;
  showToast: (message: string) => void;
  onSendOriginal: (photo: PendingPhotoPreview) => void;
  onClose: () => void;
  onCreated: (sticker: UserSticker) => void;
}) {
  const styles = useStyles(makeStyles);
  /* The untouched photo is kept so Retry can re-run the cutout and the failure
     path can still send it as a normal image. */
  const [source, setSource] = useState<PickedPhoto | null>(null);
  const [cutoutUri, setCutoutUri] = useState<string | null>(null);
  const [status, setStatus] = useState<MakerStatus>("idle");
  const [failure, setFailure] = useState<CutoutFailure | null>(null);
  const [caption, setCaption] = useState("");
  const [saving, setSaving] = useState(false);
  const canvasRef = useRef<View>(null);

  async function pickPhoto(fromCamera: boolean) {
    const permission = await (fromCamera
      ? ImagePicker.requestCameraPermissionsAsync()
      : ImagePicker.requestMediaLibraryPermissionsAsync());
    if (!permission.granted) {
      showToast(
        fromCamera
          ? "Camera access is off. Turn it on in your settings to take a sticker photo."
          : "Photo access is off. Turn it on in your settings to make a sticker."
      );
      return;
    }
    /* The cutout keeps the whole subject, so no square crop here — the capture
       step fits the result inside the 512 square. exif:false (and a fresh
       camera capture) means stickers carry no location or device metadata. */
    const picked = await (fromCamera
      ? ImagePicker.launchCameraAsync({
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
          quality: 0.9,
          exif: false,
        })
      : ImagePicker.launchImageLibraryAsync({
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
          quality: 0.9,
          exif: false,
        }));
    if (picked.canceled || !picked.assets[0]) return;
    const asset = picked.assets[0];
    const next: PickedPhoto = {
      uri: asset.uri,
      mimeType: asset.mimeType ?? "image/jpeg",
      fileName: asset.fileName ?? `${fromCamera ? "camera" : "photo"}-${Date.now()}.jpg`,
      width: asset.width,
      height: asset.height,
    };
    setSource(next);
    setCutoutUri(null);
    setFailure(null);
    await runCutout(next);
  }

  /* The cutout itself is native async work (Vision / ML Kit) — the spinner is
     free to paint and the JS thread never stalls, even on a big photo. */
  async function runCutout(target: PickedPhoto) {
    setStatus("processing");
    setFailure(null);
    const result = await removeStickerBackground(target.uri, {
      width: target.width ?? 0,
      height: target.height ?? 0,
    });
    if (result.ok) {
      setCutoutUri(result.uri);
      setStatus("ready");
      return;
    }
    setFailure(result);
    setStatus("error");
  }

  function cancelToIdle() {
    setSource(null);
    setCutoutUri(null);
    setFailure(null);
    setStatus("idle");
    setCaption("");
  }

  function sendOriginal() {
    if (!source) return;
    onSendOriginal({ uri: source.uri, mimeType: source.mimeType, fileName: source.fileName });
    cancelToIdle();
  }

  async function save() {
    if (!cutoutUri || saving) return;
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
      /* 512×512 PNG: the cutout's transparency must survive — never JPEG. */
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
          disabled={status !== "ready" || !cutoutUri || saving}
          accessibilityRole="button"
          accessibilityLabel="Save sticker"
        >
          {status === "ready" && cutoutUri ? (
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
        {status === "idle" ? (
          <>
            <Pressable onPress={() => void pickPhoto(false)} style={styles.dropZone} accessibilityRole="button">
              <Ionicons name="add" size={24} color={CHAT.meta} />
              <Text style={styles.dropZoneText}>Choose a photo</Text>
            </Pressable>
            <Pressable onPress={() => void pickPhoto(true)} style={styles.cameraPill} accessibilityRole="button">
              <Ionicons name="camera-outline" size={14} color={CHAT.bubbleText} />
              <Text style={styles.cameraPillText}>Take a photo</Text>
            </Pressable>
            <Text style={styles.makerHint}>
              The background is cut out on your device — the photo never leaves it until you send the sticker.
            </Text>
          </>
        ) : status === "processing" ? (
          <View style={styles.processingWrap} accessibilityRole="progressbar">
            <ActivityIndicator color={COLORS.purple} size="large" />
            <Text style={styles.processingText}>Cutting out the background…</Text>
            <Text style={styles.makerHint}>This can take a few seconds.</Text>
          </View>
        ) : status === "error" ? (
          <View style={styles.errorWrap}>
            <View style={styles.medallion}>
              <Ionicons name="alert-circle-outline" size={24} color={COLORS.purple} />
            </View>
            <Text style={styles.emptyTitle}>Couldn't make the sticker</Text>
            <Text style={styles.emptyText}>{failure?.message ?? "Something went wrong."}</Text>
            {failure?.code !== "unsupported" ? (
              <Pressable
                onPress={() => source && void runCutout(source)}
                style={styles.emptyButton}
                accessibilityRole="button"
              >
                <Ionicons name="refresh" size={14} color={CHAT.bubbleText} />
                <Text style={styles.emptyButtonText}>Try again</Text>
              </Pressable>
            ) : null}
            <Pressable onPress={sendOriginal} style={styles.emptyButton} accessibilityRole="button">
              <Ionicons name="image-outline" size={14} color={CHAT.bubbleText} />
              <Text style={styles.emptyButtonText}>Send the original photo instead</Text>
            </Pressable>
            <Pressable onPress={cancelToIdle} accessibilityRole="button">
              <Text style={styles.changePhoto}>Cancel</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {/* The preview: the capture canvas (transparent — cutout + caption
                only) sits ON TOP of the checkerboard sibling, so the pattern
                shows what stays transparent but never lands in the PNG. */}
            <View style={styles.previewWrap}>
              <TransparencyChecker />
              <View ref={canvasRef} collapsable={false} style={styles.canvas}>
                {cutoutUri ? (
                  <Image source={{ uri: cutoutUri }} style={StyleSheet.absoluteFill} contentFit="contain" />
                ) : null}
                {caption.trim() ? (
                  <Text style={styles.canvasCaption} numberOfLines={2} allowFontScaling={false}>
                    {caption.trim()}
                  </Text>
                ) : null}
              </View>
            </View>

            <View style={styles.previewActions}>
              <Pressable
                onPress={() => source && void runCutout(source)}
                style={styles.previewButton}
                accessibilityRole="button"
                accessibilityLabel="Retry background removal"
              >
                <Ionicons name="refresh" size={13} color={CHAT.bubbleText} />
                <Text style={styles.previewButtonText}>Retry</Text>
              </Pressable>
              <Pressable
                onPress={cancelToIdle}
                style={styles.previewButton}
                accessibilityRole="button"
                accessibilityLabel="Cancel sticker"
              >
                <Ionicons name="close" size={13} color={CHAT.bubbleText} />
                <Text style={styles.previewButtonText}>Cancel</Text>
              </Pressable>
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

            <Pressable onPress={() => void pickPhoto(false)} accessibilityRole="button">
              <Text style={styles.changePhoto}>Choose a different photo</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </View>
  );
}

/* ── Transparency checkerboard ──────────────────────────────────────────── */

const CHECKER_CELLS = 8;

/** Classic graphics-app checkerboard: a neutral "this area is transparent"
 *  read for the cutout preview. Purely decorative — a sibling behind the
 *  capture canvas, never part of the exported sticker. */
function TransparencyChecker() {
  const cells = [];
  for (let row = 0; row < CHECKER_CELLS; row += 1) {
    for (let col = 0; col < CHECKER_CELLS; col += 1) {
      cells.push(
        <View
          key={`${row}-${col}`}
          style={{
            width: `${100 / CHECKER_CELLS}%`,
            aspectRatio: 1,
            backgroundColor: (row + col) % 2 === 0 ? "#E8E6F2" : "#D5D0E6",
          }}
        />
      );
    }
  }
  return (
    <View
      style={[StyleSheet.absoluteFill, { flexDirection: "row", flexWrap: "wrap" }]}
      pointerEvents="none"
    >
      {cells}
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
    previewWrap: {
      width: 176,
      height: 176,
      borderRadius: 24,
      overflow: "hidden",
    },
    canvas: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "transparent",
      justifyContent: "flex-end",
      alignItems: "center",
    },
    previewActions: { flexDirection: "row", gap: 8, alignSelf: "stretch", justifyContent: "center" },
    previewButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      minWidth: 96,
      justifyContent: "center",
      borderRadius: 999,
      paddingHorizontal: 16,
      paddingVertical: 8,
      backgroundColor: CHAT.field,
      borderWidth: 1,
      borderColor: CHAT.chromeBorder,
    },
    previewButtonText: { color: CHAT.bubbleText, fontSize: 12, fontWeight: "700" },
    cameraPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      paddingHorizontal: 16,
      paddingVertical: 8,
      backgroundColor: CHAT.field,
      borderWidth: 1,
      borderColor: CHAT.chromeBorder,
    },
    cameraPillText: { color: CHAT.bubbleText, fontSize: 12, fontWeight: "700" },
    makerHint: { color: CHAT.meta, fontSize: 11, textAlign: "center", maxWidth: 250, lineHeight: 16 },
    processingWrap: { alignItems: "center", justifyContent: "center", gap: 10, paddingVertical: 44, paddingHorizontal: 24 },
    processingText: { color: CHAT.bubbleText, fontSize: 13, fontWeight: "800" },
    errorWrap: { alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 24, paddingHorizontal: 24 },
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
