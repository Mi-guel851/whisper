import { PopupTextInput } from "@/components/PopupTextInput";
import { borderlessPopupStyle } from "@/lib/popupChrome";
import { MotionPresence } from "@/components/SpringModal";
import { Sheet } from "@/components/Sheet";
import { FlashList } from "@shopify/flash-list";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LoadingImage } from "@/components/LoadingImage";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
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
import type { UserSticker } from "@/lib/userStickers";
import { SkeletonPulseProvider, SkeletonBox } from "@/components/skeleton/primitives";
import { safeErrorMessage } from "@/lib/errors";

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
  sending: ReadonlySet<string>;
  showToast: (message: string) => void;
  /** Cutout fallback: hand the untouched photo to the normal photo-send flow. */
  onSendOriginal: (photo: PendingPhotoPreview) => void;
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
    /* Optimistic: the heart flips on the tap; a refusal restores the row. */
    const previousStickers = stickers;
    setStickers((prev) => (prev || []).map((row) => row.id === sticker.id ? { ...row, is_favorite: next } : row));
    try {
      const { error } = await supabase
        .from("user_stickers")
        .update({ is_favorite: next })
        .eq("id", sticker.id)
        .eq("user_id", userId);
      if (error) {
        setStickers(previousStickers);
        showToast("Couldn't update that favorite.");
        return;
      }
    } catch {
      setStickers(previousStickers);
      showToast("Couldn't update that favorite.");
    } finally {
      setFavoriteBusy(null);
    }
  }

  async function handleDelete(sticker: UserSticker) {
    setDeleting(true);
    /* Optimistic: the sticker leaves the grid on the tap; a refusal puts
       the captured grid back. */
    const previousStickers = stickers;
    setStickers((prev) => (prev || []).filter((s) => s.id !== sticker.id));
    try {
      const { error } = await supabase
        .from("user_stickers")
        .delete()
        .eq("id", sticker.id)
        .eq("user_id", userId);
      if (error) {
        setStickers(previousStickers);
        showToast("Couldn't delete that sticker.");
        return;
      }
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
        /* The sticker grid itself, emptied: four columns of square cells in
           the grid's own padding, so the stickers land in the cells that
           are already standing instead of replacing a centred spinner. */
        <SkeletonPulseProvider>
          <View style={styles.grid} accessibilityLabel="Loading your stickers">
            {[0, 1, 2].map((row) => (
              <View key={row} style={{ flexDirection: "row" }}>
                {Array.from({ length: COLS }, (_, col) => (
                  <View key={col} style={styles.cell}>
                    {/* The style override fills the cell's aspect-ratio box;
                        the numeric height is the prop's required base. */}
                    <SkeletonBox height={72} radius={12} style={{ height: "100%" }} />
                  </View>
                ))}
              </View>
            ))}
          </View>
        </SkeletonPulseProvider>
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
        <FlashList

          drawDistance={600}
          data={visibleStickers}
          numColumns={COLS}
          keyExtractor={(item, index) => item?.id ?? `sticker-${index}`}
          contentContainerStyle={styles.grid}
          keyboardShouldPersistTaps="always"
          renderItem={({ item }) => {
            const isSending = sending.has(item.media_url);
            return (
              <View style={styles.cell}>
                <Pressable
                  onPress={() => onPick({ id: item.id, url: item.media_url, name: item.name })}
                  onLongPress={() => setDeleteTarget(item)}
                  disabled={isSending}
                  accessibilityRole="button"
                  accessibilityLabel={`Send sticker: ${item.name}`}
                  accessibilityHint="Long press to delete"
                  style={styles.cellButton}
                >
                  <LoadingImage uri={item.media_url} style={styles.sticker} contentFit="contain" />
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
          onSendOriginal={onSendOriginal}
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
            if (!editTarget) {
              /* Creating a sticker also sends it immediately, matching the
                 normal created-sticker selection flow. */
              onPick({ id: sticker.id, url: sticker.media_url, name: sticker.name });
            }
          }}
        />
      ) : null}

      <MotionPresence>{deleteTarget ? (
        <Sheet visible title="Delete this sticker?" showClose={false} dismissable={!deleting} onClose={() => { if (!deleting) setDeleteTarget(null); }}>
          <View style={borderlessPopupStyle(styles.confirmContent)}>
            <LoadingImage uri={deleteTarget.media_url} style={styles.confirmImage} contentFit="contain" />
            <View style={borderlessPopupStyle(styles.confirmRow)}>
              <Pressable
                onPress={() => setDeleteTarget(null)}
                disabled={deleting}
                style={borderlessPopupStyle([styles.confirmButton, styles.confirmCancel])}
              >
                <Text style={styles.confirmCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => void handleDelete(deleteTarget)}
                disabled={deleting}
                style={borderlessPopupStyle([styles.confirmButton, styles.confirmDelete, deleting && { opacity: 0.6 }])}
              >
                <Text style={styles.confirmDeleteText}>{deleting ? "Deleting…" : "Delete"}</Text>
              </Pressable>
            </View>
          </View>
        </Sheet>
      ) : null}</MotionPresence>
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
  editing,
  showToast,
  onSendOriginal,
  onClose,
  onSaved,
}: {
  userId: string;
  accessToken: string;
  existingCount: number;
  editing: UserSticker | null;
  showToast: (message: string) => void;
  onSendOriginal: (photo: PendingPhotoPreview) => void;
  onClose: () => void;
  onSaved: (sticker: UserSticker) => void;
}) {
  const styles = useStyles(makeStyles);
  /* The untouched photo is kept so Retry can re-run the cutout and the failure
     path can still send it as a normal image. */
  const [source, setSource] = useState<PickedPhoto | null>(null);
  const [cutoutUri, setCutoutUri] = useState<string | null>(editing?.media_url ?? null);
  const [status, setStatus] = useState<MakerStatus>(editing ? "ready" : "idle");
  const [failure, setFailure] = useState<CutoutFailure | null>(null);
  const [stickerName, setStickerName] = useState(editing?.name ?? "");
  const [caption, setCaption] = useState("");
  const [imageReady, setImageReady] = useState(!editing);
  const [saving, setSaving] = useState(false);
  const canvasRef = useRef<View>(null);

  async function pickPhoto(fromCamera: boolean) {
    /* Camera capture is the only branch that needs a runtime grant. The
       gallery branch is Android's system Photo Picker, which needs none — see
       the note in lib/uploads.ts#pickImagesFromLibrary. */
    if (fromCamera) {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        showToast("Camera access is off. Turn it on in your settings to take a sticker photo.");
        return;
      }
    }
    /* The cutout keeps the whole subject, so no square crop here — the capture
       step fits the result inside the 512 square. exif:false (and a fresh
       camera capture) means stickers carry no location or device metadata. */
    const picked = await (fromCamera
      ? ImagePicker.launchCameraAsync({
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
          preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
          quality: 0.9,
          exif: false,
        })
      : ImagePicker.launchImageLibraryAsync({
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
          preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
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
    setImageReady(false);
    setFailure(null);
    await runCutout(next);
  }

  /* The cutout itself is native async work (Vision / ML Kit) — the spinner is
     free to paint and the JS thread never stalls, even on a big photo. */
  async function runCutout(target: PickedPhoto) {
    setStatus("processing");
    setCutoutUri(null);
    setImageReady(false);
    setFailure(null);
    const result = await removeStickerBackground(target.uri, {
      width: target.width ?? 0,
      height: target.height ?? 0,
    });
    if (result.ok) {
      setCutoutUri(result.uri);
      setImageReady(false);
      setStatus("ready");
      return;
    }
    setFailure(result);
    setStatus("error");
  }

  function cancelToIdle() {
    setSource(null);
    setFailure(null);
    setCaption("");
    if (editing) {
      setCutoutUri(editing.media_url);
      setImageReady(false);
      setStatus("ready");
      return;
    }
    setCutoutUri(null);
    setImageReady(false);
    setStatus("idle");
  }

  function sendOriginal() {
    if (!source) return;
    onSendOriginal({ uri: source.uri, mimeType: source.mimeType, fileName: source.fileName });
    cancelToIdle();
  }

  async function save() {
    if (!cutoutUri || !imageReady || status !== "ready" || saving) return;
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
        accessToken,
        { preserveTransparency: true }
      );
      uploadedUrl = uploaded.url;

      const name = (stickerName.trim() || caption.trim() || "My sticker").slice(0, 64);
      const mutation = editing
        ? await supabase
            .from("user_stickers")
            .update({ name, media_url: uploaded.url, mime_type: "image/png", is_animated: false, width: STICKER_EDGE, height: STICKER_EDGE })
            .eq("id", editing.id)
            .eq("user_id", userId)
            .select("*")
            .single()
        : await supabase
            .from("user_stickers")
            .insert({
              user_id: userId,
              name,
              media_url: uploaded.url,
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
        if (uploadedUrl) void discardUpload(uploadedUrl, accessToken);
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
      showToast(safeErrorMessage(error, "Couldn't create that sticker."));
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
          disabled={status !== "ready" || !cutoutUri || !imageReady || saving}
          accessibilityRole="button"
          accessibilityLabel={editing ? "Save sticker changes" : "Save sticker"}
        >
          {status === "ready" && cutoutUri && imageReady ? (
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
            <Text style={styles.emptyText}>{safeErrorMessage(failure, "Couldn't load your stickers.")}</Text>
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
                  <LoadingImage
                    uri={cutoutUri}
                    style={StyleSheet.absoluteFill}
                    contentFit="contain"
                    cachePolicy="memory"
                    // Save/capture stays disabled until the placeholder has
                    // disappeared, so it can never be baked into a sticker.
                    onReady={() => setImageReady(true)}
                    onError={() => setImageReady(false)}
                  />
                ) : null}
                {caption.trim() ? (
                  <Text style={styles.canvasCaption} numberOfLines={2} allowFontScaling={false}>
                    {caption.trim()}
                  </Text>
                ) : null}
              </View>
            </View>

            <View style={styles.previewActions}>
              {source ? (
                <Pressable
                  onPress={() => void runCutout(source)}
                  style={styles.previewButton}
                  accessibilityRole="button"
                  accessibilityLabel="Retry background removal"
                >
                  <Ionicons name="refresh" size={13} color={CHAT.bubbleText} />
                  <Text style={styles.previewButtonText}>Retry</Text>
                </Pressable>
              ) : null}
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

            <PopupTextInput
              value={stickerName}
              onChangeText={(value) => setStickerName(value.slice(0, 64))}
              placeholder="Sticker name (optional)"
              placeholderTextColor={CHAT.meta}
              keyboardAppearance={GLASS.tint === "light" ? "light" : "dark"}
              accessibilityLabel="Sticker name"
              style={styles.captionInput}
              maxLength={64}
            />

            <PopupTextInput
              value={caption}
              onChangeText={(value) => setCaption(value.slice(0, 24))}
              placeholder="Add text (optional)"
              placeholderTextColor={CHAT.meta}
              keyboardAppearance={GLASS.tint === "light" ? "light" : "dark"}
              accessibilityLabel="Sticker text"
              style={styles.captionInput}
              maxLength={24}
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
    confirmContent: { alignItems: "center" },
    confirmImage: { width: 80, height: 80, marginVertical: 12 },
    confirmRow: { flexDirection: "row", gap: 8, alignSelf: "stretch" },
    confirmButton: { flex: 1, borderRadius: 12, paddingVertical: 9, alignItems: "center" },
    confirmCancel: { backgroundColor: CHAT.field, borderWidth: 1, borderColor: CHAT.chromeBorder },
    confirmCancelText: { color: CHAT.bubbleText, fontSize: 12, fontWeight: "700" },
    confirmDelete: { backgroundColor: "#f43f5e" },
    confirmDeleteText: { color: "#fff", fontSize: 12, fontWeight: "900" },

    maker: { ...StyleSheet.absoluteFill, zIndex: 30, backgroundColor: CHAT.chrome },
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
      ...StyleSheet.absoluteFill,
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

