import { borderlessPopupStyle } from "@/lib/popupChrome";
import { MotionPresence } from "@/components/SpringModal";
import { FittedEmoji } from "@/components/ui/FittedEmoji";
import { useEditorThumbnail } from "@/lib/useEditorThumbnail";
import { safeErrorMessage } from "@/lib/errors";
import { SparkTextInput } from "@/components/ui/SparkTextInput";
import TypingSparks from "@/components/TypingSparks";
import { canUseHD } from "../../../shared/imageQuality";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { Image as ExpoImage } from "expo-image";
import { FlipType, SaveFormat, manipulateAsync } from "expo-image-manipulator";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Image as RNImage, Keyboard, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { SpringModal as Modal } from "@/components/SpringModal";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, FeColorMatrix, Filter, Image as SvgImage, Line, Path } from "react-native-svg";
import { captureRef } from "react-native-view-shot";

import { ImagePlaceholder } from "@/components/LoadingImage";
import { SkeletonBox } from "@/components/skeleton/primitives";
import { ViewOnceMark } from "@/components/ViewOnceMark";
import { STICKER_PACKS, stickerSource, type StickerDef } from "@/lib/chatMedia";
import {
  ASPECT_PRESETS,
  QUALITY_PROFILES,
  clampCropRect,
  clampFreeCropPan,
  computeCropRect,
  computeFreeCropRect,
  pointsToPath,
  type PhotoQuality,
} from "@/lib/photoEdit";
import { PHOTO_FILTERS, filterMatrixString } from "@/lib/photoFilters";
import { prepareEditorImage } from "@/lib/prepareEditorImage";
import { Asset, requestPermissionsAsync } from "@/lib/safeMediaLibrary";
import { COLORS, GLASS, RADIUS, useStyles } from "@/lib/theme";

export type PendingPhotoPreview = {
  uri: string;
  mimeType: string;
  fileName: string;
  /** Source pixel size when the picker reported it (editor geometry). */
  width?: number;
  height?: number;
};

/** What the editor hands the chat: the composed file + the quality tier. */
export type EditedPhoto = PendingPhotoPreview & { quality: PhotoQuality };

type EditorMode = "idle" | "crop" | "stickers" | "text" | "draw" | "filters";

/** The editor's working pixel budget: the longest side a photo may have when
 *  any manipulation runs on it. Above this, a camera pick decodes into more
 *  native heap than a mid-range phone has, and the crop aborts the process
 *  instead of rejecting. Intake downscales anything larger (see the reset
 *  effect); the upload tiers top out at 2048px, so this costs no quality.
 *
 *  2048, not the old 4096 (2026-10-27): a 4096px bitmap is 64MB decoded at
 *  ARGB_8888, and the crop DOUBLES it — 128MB of native heap against an
 *  Android app budget that also carries the chat transcript, the blur
 *  captures and the ambient canvas. That is the force-close to the home
 *  screen on a hand crop; no JS boundary can catch a native OOM abort. At
 *  2048 the same edit costs 32MB peak, and since the upload tiers top out
 *  at 2048px anyway, not one sent pixel is lost. */
export const EDITOR_MAX_SIDE = 2048;

type TextOverlay = { id: string; value: string; color: string };
type StickerOverlay = { id: string; url: string };
type Stroke = { id: string; color: string; points: { x: number; y: number }[] };

const OVERLAY_COLORS = ["#FFFFFF", "#191919", "#8B7CFF", "#FFD166", "#FF6B81", "#53D8FB", "#7BF1A8"];
const MAX_OVERLAYS = 12;

/**
 * Plain emoji, the WhatsApp way: they ride in as TEXT overlays (every phone
 * renders them in its own system face, crisply, at any pinch size) beside the
 * bundled Whisper sticker packs. The old panel only offered the packs by
 * their stored web path (`/stickers/…`), which is nothing an <Image> can
 * load natively — that was the "emojis are blank" report; every artwork now
 * resolves through `stickerSource`, which maps the path to the bundled asset.
 */
const EMOJI_CHOICES = ["😀", "😂", "🥹", "😍", "🔥", "❤️", "👍", "🎉", "👀", "💯", "🙏", "✨"];

let overlaySeq = 0;
const nextId = (kind: string) => `${kind}-${Date.now()}-${(overlaySeq += 1)}`;

/** One draggable, pinch-resizable, rotatable sticker/text — the WhatsApp
    gesture set. Position, scale and rotation live in Reanimated values, so a
    drag never re-renders React; the rendered tree is what view-shot bakes, so
    the transform that ships is exactly the one on screen. */
function DraggableOverlay({
  children,
  selected,
  interactive,
  onSelect,
  onDelete,
}: {
  children: React.ReactNode;
  selected: boolean;
  interactive: boolean;
  onSelect: () => void;
  onDelete: () => void;
}) {
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const scale = useSharedValue(1);
  const baseScale = useSharedValue(1);
  const rotation = useSharedValue(0);
  const baseRotation = useSharedValue(0);

  const pan = Gesture.Pan()
    .enabled(interactive)
    .onStart(() => {
      startX.value = tx.value;
      startY.value = ty.value;
      runOnJS(onSelect)();
    })
    .onUpdate((event) => {
      tx.value = startX.value + event.translationX;
      ty.value = startY.value + event.translationY;
    });
  const pinch = Gesture.Pinch()
    .enabled(interactive)
    .onStart(() => {
      baseScale.value = scale.value;
    })
    .onUpdate((event) => {
      scale.value = Math.min(5, Math.max(0.35, baseScale.value * event.scale));
    });
  const rotate = Gesture.Rotation()
    .enabled(interactive)
    .onStart(() => {
      baseRotation.value = rotation.value;
    })
    .onUpdate((event) => {
      rotation.value = baseRotation.value + event.rotation;
    });
  const tap = Gesture.Tap()
    .enabled(interactive)
    .onEnd(() => {
      runOnJS(onSelect)();
    });
  /* Pan (or a tap to select) with one finger; pinch + rotate together with
     two — the whole WhatsApp set, simultaneous so a two-finger adjust never
     fights the drag. */
  const composed = Gesture.Simultaneous(Gesture.Exclusive(pan, tap), pinch, rotate);

  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: scale.value },
      { rotate: `${rotation.value}rad` },
    ],
  }));

  return (
    <View style={styles.overlayAnchor} pointerEvents="box-none">
      <GestureDetector gesture={composed}>
        <Animated.View style={[styles.overlayItem, selected && styles.overlaySelected, style]}>
          {children}
          {selected ? (
            <Pressable
              onPress={onDelete}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Remove this overlay"
              style={styles.overlayDelete}
            >
              <Ionicons name="trash-outline" size={13} color="#FFFFFF" />
            </Pressable>
          ) : null}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

export function PhotoSendPreview({
  photo,
  caption,
  recipientLabel,
  sending = false,
  onChangeCaption,
  onClose,
  onSend,
  onNotify,
}: {
  photo: PendingPhotoPreview | null;
  caption: string;
  /** Who receives this photo (the open conversation's display name). */
  recipientLabel?: string | null;
  sending?: boolean;
  onChangeCaption: (value: string) => void;
  onClose: () => void;
  onSend: (edited: EditedPhoto) => void;
  onNotify?: (message: string) => void;
}) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();

  const [baseUri, setBaseUri] = useState<string | null>(null);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [filterId, setFilterId] = useState("none");
  const [quality, setQuality] = useState<PhotoQuality>("standard");
  const [mode, setMode] = useState<EditorMode>("idle");
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [texts, setTexts] = useState<TextOverlay[]>([]);
  const [stickers, setStickers] = useState<StickerOverlay[]>([]);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [currentStroke, setCurrentStroke] = useState<Stroke | null>(null);
  const [draftText, setDraftText] = useState("");
  const [textColor, setTextColor] = useState(OVERLAY_COLORS[0]);
  const [drawColor, setDrawColor] = useState(OVERLAY_COLORS[3]);
  const [selectedOverlay, setSelectedOverlay] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preparing, setPreparing] = useState(true);
  const [editorReady, setEditorReady] = useState(false);
  const [prepareError, setPrepareError] = useState<string | null>(null);
  // The capture canvas must not be sent while it is hidden by a placeholder.
  // Tag both completions so a late callback for an old edit cannot unlock it.
  const [canvasDisplayed, setCanvasDisplayed] = useState(-1);
  const [canvasPulsed, setCanvasPulsed] = useState(-1);
  const requestedPhotoKey = photo?.uri ?? null;
  const canvasSource = useRef({ uri: baseUri, photo: requestedPhotoKey });
  const canvasGeneration = useRef(0);
  if (canvasSource.current.uri !== baseUri || canvasSource.current.photo !== requestedPhotoKey) {
    canvasSource.current = { uri: baseUri, photo: requestedPhotoKey };
    canvasGeneration.current += 1;
  }
  const canvasToken = canvasGeneration.current;
  const canvasReady = Boolean(baseUri) && canvasDisplayed === canvasToken && canvasPulsed === canvasToken;
  const canvasMounted = useRef(true);
  useEffect(() => {
    canvasMounted.current = true;
    return () => { canvasMounted.current = false; };
  }, []);
  const markCanvasPulse = useCallback((token: number) => {
    if (canvasMounted.current && canvasGeneration.current === token) setCanvasPulsed(token);
  }, []);
  const markCanvasDisplayed = () => {
    if (canvasMounted.current && canvasGeneration.current === canvasToken) setCanvasDisplayed(canvasToken);
  };
  const markCanvasError = () => {
    if (canvasMounted.current && canvasGeneration.current === canvasToken) setPrepareError("Couldn't display this photo. Choose another image.");
  };
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  /** The canvas window in points — the free crop maps it to source pixels. */
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number } | null>(null);

  const canvasRef = useRef<View | null>(null);
  const sendLockRef = useRef(false);
  /* The unedited baseline for `hasEdits`: the picked uri, or the downscaled
     working copy when intake capped a huge photo — never the raw pick alone,
     or capping would read as "you edited this". */
  const baselineUriRef = useRef<string | null>(null);
  const baselineDimsRef = useRef<{ w: number; h: number } | null>(null);
  const editGenerationRef = useRef(0);
  const manipulationLockRef = useRef(false);
  const photoKey = requestedPhotoKey;

  /* Free-crop travel: pinch about the canvas centre + pan, both on the UI
     thread. The values are identity outside crop mode (reset on every exit),
     so the view-shot bake never captures a half-applied transform. */
  const cropScale = useSharedValue(1);
  const cropBaseScale = useSharedValue(1);
  const cropTx = useSharedValue(0);
  const cropTy = useSharedValue(0);
  const cropStartTx = useSharedValue(0);
  const cropStartTy = useSharedValue(0);

  const filterThumbnail = useEditorThumbnail(baseUri, dims?.w, dims?.h, mode === "filters");

  /* A new photo (fresh pick, or the restored copy after a failed send)
     resets the whole edit stack — and gets its pixels budgeted.

     THE FORCE-CLOSE THIS PREVENTS: a modern camera pick can be 50MP+. The
     manipulator decodes it at ARGB_8888 — 200MB+ of native heap for the
     bitmap alone, doubled by a crop's copy — and on a mid-range phone that
     is a native OOM abort: "Unfortunately Whisper has stopped" the moment
     the crop is applied, with nothing for JS to catch. So anything beyond
     EDITOR_MAX_SIDE on its long edge is downscaled ONCE at intake, before
     any edit runs; every later manipulation then works on a bitmap that
     fits the device. The upload tiers (1280/2048px) are far below this
     budget, so the cap never costs a sent photo any quality. */
  useEffect(() => {
    if (!photo) return;
    const generation = ++editGenerationRef.current;
    let cancelled = false;
    const active = () => !cancelled && generation === editGenerationRef.current;
    baselineUriRef.current = null;
    baselineDimsRef.current = null;
    manipulationLockRef.current = false;
    setBusy(false);
    setPreparing(true);
    setEditorReady(false);
    setPrepareError(null);
    setBaseUri(null);
    setDims(null);
    setFilterId("none");
    setQuality("standard");
    setMode("idle");
    setTexts([]); setEditingTextId(null);
    setStickers([]);
    setStrokes([]);
    setCurrentStroke(null);
    setDraftText("");
    setSelectedOverlay(null);
    sendLockRef.current = false;

    const prepare = async (w: number, h: number) => {
      try {
        // Android samples while decoding, rather than decoding a 50MP bitmap
        // only to shrink it afterwards. Editing remains disabled until ready.
        const result = await prepareEditorImage(photo.uri, w, h, EDITOR_MAX_SIDE);
        if (!active()) return;
        baselineUriRef.current = result.uri;
        baselineDimsRef.current = { w: result.width, h: result.height };
        setBaseUri(result.uri);
        setDims({ w: result.width, h: result.height });
        setEditorReady(true);
      } catch (error) {
        if (!active()) return;
        setPrepareError(safeErrorMessage(error, "Couldn't prepare this photo. Choose another image."));
      } finally {
        if (active()) setPreparing(false);
      }
    };
    if (photo.width && photo.height) {
      void prepare(photo.width, photo.height);
    } else {
      RNImage.getSize(photo.uri, (w, h) => void prepare(w, h), () => {
        if (!active()) return;
        setPrepareError("Couldn't read this photo. Choose another image.");
        setPreparing(false);
      });
    }
    return () => { cancelled = true; ++editGenerationRef.current; };
  }, [photoKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /* The keyboard lifts the bottom bar on BOTH platforms. It used to lift on
     iOS only — on Android this Modal is a separate window that adjustResize
     does not reach (statusBarTranslucent), so the caption the reader was
     typing scrolled under the keyboard. "Keyboard blocks my text" — fixed. */
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (event) => setKeyboardHeight(event.endCoordinates.height));
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const stickerChoices = useMemo(() => STICKER_PACKS.flatMap((pack) => pack.stickers), []);
  const overlayCount = texts.length + stickers.length;
  const hasEdits =
    filterId !== "none" || texts.length > 0 || stickers.length > 0 || strokes.length > 0 || baseUri !== baselineUriRef.current;

  const resetCropTransform = useCallback(() => {
    cropScale.value = 1;
    cropBaseScale.value = 1;
    cropTx.value = 0;
    cropTy.value = 0;
  }, [cropBaseScale, cropScale, cropTx, cropTy]);

  /* Leaving crop mode without applying throws the travel away — the canvas
     only ever bakes an identity transform. */
  useEffect(() => {
    if (mode !== "crop") resetCropTransform();
  }, [mode, resetCropTransform]);

  const clearOverlays = useCallback(() => {
    setTexts([]); setEditingTextId(null);
    setStickers([]);
    setStrokes([]);
    setCurrentStroke(null);
    setSelectedOverlay(null);
  }, []);

  /** Real file-level edits (crop / rotate / flip) via the manipulator.
      Overlay coordinates are canvas-relative, so a geometry change clears
      them — the crop panel says so before the tap, never after.
      Every crop rect is clamped to the bitmap one last time before the
      native call: a rounding disagreement between origin and span is a
      native abort, not a rejection, on some manipulator builds. */
  const applyManipulation = useCallback(
    async (actions: Parameters<typeof manipulateAsync>[1]) => {
      if (!baseUri || !editorReady || !canvasReady || preparing || busy || manipulationLockRef.current) return;
      const safeActions = (actions ?? []).flatMap<NonNullable<Parameters<typeof manipulateAsync>[1]>[number]>((action) => {
        if (!("crop" in action)) return [action];
        if (!dims) return [];
        const clamped = clampCropRect(action.crop, dims.w, dims.h);
        return clamped ? [{ ...action, crop: clamped }] : [];
      });
      if (safeActions.length === 0) {
        onNotify?.("That edit couldn't be applied to this photo.");
        return;
      }
      manipulationLockRef.current = true;
      const generation = editGenerationRef.current;
      setBusy(true);
      try {
        const result = await manipulateAsync(baseUri, safeActions, { compress: 0.92, format: SaveFormat.JPEG });
        if (generation !== editGenerationRef.current) return;
        setBaseUri(result.uri);
        setDims({ w: result.width, h: result.height });
        clearOverlays();
      } catch {
        if (generation === editGenerationRef.current) onNotify?.("That edit couldn't be applied to this photo.");
      } finally {
        if (generation === editGenerationRef.current) {
          manipulationLockRef.current = false;
          setBusy(false);
        }
      }
    },
    [baseUri, busy, canvasReady, clearOverlays, dims, editorReady, onNotify, preparing]
  );

  const applyAspect = useCallback(
    (ratio: number | null) => {
      if (!dims) return;
      const rect = computeCropRect(dims.w, dims.h, ratio);
      if (!rect) {
        onNotify?.("This photo is already at that shape.");
        return;
      }
      void applyManipulation([{ crop: rect }]);
    },
    [applyManipulation, dims, onNotify]
  );

  /** Apply the free crop: bake exactly the pixels the canvas window shows. */
  const applyFreeCrop = useCallback(() => {
    if (!canvasSize || !dims) {
      setMode("idle");
      return;
    }
    const rect = computeFreeCropRect({
      canvasW: canvasSize.w,
      canvasH: canvasSize.h,
      imageW: dims.w,
      imageH: dims.h,
      scale: cropScale.value,
      tx: cropTx.value,
      ty: cropTy.value,
    });
    resetCropTransform();
    if (!rect) {
      setMode("idle");
      return; // the window already shows the whole photo — nothing to bake
    }
    setMode("idle");
    void applyManipulation([{ crop: rect }]);
  }, [applyManipulation, canvasSize, cropScale, cropTx, cropTy, dims, resetCropTransform]);

  const cancelFreeCrop = useCallback(() => {
    resetCropTransform();
    setMode("idle");
  }, [resetCropTransform]);

  const resetEdits = useCallback(() => {
    if (!photo || !baselineUriRef.current || !baselineDimsRef.current) return;
    // Reset to the safe, orientation-normalized working copy, not the huge original.
    setBaseUri(baselineUriRef.current);
    setDims(baselineDimsRef.current);
    setFilterId("none");
    resetCropTransform();
    clearOverlays();
  }, [clearOverlays, dims, photo, resetCropTransform]);

  /* ------------------------------------------------------------------ */
  /* Free crop — pinch to zoom, drag to reposition, Apply bakes           */
  /* ------------------------------------------------------------------ */
  const cropSpans = useMemo(() => {
    if (!canvasSize || !dims) return null;
    const s0 = Math.min(canvasSize.w / dims.w, canvasSize.h / dims.h);
    return { dw: dims.w * s0, dh: dims.h * s0 };
  }, [canvasSize, dims]);
  const cropSpanW = cropSpans?.dw ?? 0;
  const cropSpanH = cropSpans?.dh ?? 0;
  const cropCanvasW = canvasSize?.w ?? 0;
  const cropCanvasH = canvasSize?.h ?? 0;

  const cropPinch = Gesture.Pinch()
    .enabled(mode === "crop" && !busy)
    .onStart(() => {
      cropBaseScale.value = cropScale.value;
    })
    .onUpdate((event) => {
      cropScale.value = Math.min(6, Math.max(0.4, cropBaseScale.value * event.scale));
    });
  const cropPan = Gesture.Pan()
    .enabled(mode === "crop" && !busy)
    .onStart(() => {
      cropStartTx.value = cropTx.value;
      cropStartTy.value = cropTy.value;
    })
    .onUpdate((event) => {
      /* Clamped so Apply always has pixels: at least a thumb-width of the
         photo stays inside the window on both axes. */
      cropTx.value = clampFreeCropPan(cropStartTx.value + event.translationX, cropSpanW * cropScale.value, cropCanvasW);
      cropTy.value = clampFreeCropPan(cropStartTy.value + event.translationY, cropSpanH * cropScale.value, cropCanvasH);
    });
  const cropGesture = Gesture.Simultaneous(cropPinch, cropPan);
  const cropStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: cropTx.value }, { translateY: cropTy.value }, { scale: cropScale.value }],
  }));

  /* ------------------------------------------------------------------ */
  /* Drawing                                                             */
  /* ------------------------------------------------------------------ */
  const beginStroke = useCallback(
    (x: number, y: number) => setCurrentStroke({ id: nextId("stroke"), color: drawColor, points: [{ x, y }] }),
    [drawColor]
  );
  const extendStroke = useCallback((x: number, y: number) => {
    setCurrentStroke((current) => {
      if (!current || current.points.length >= 2400) return current;
      const last = current.points[current.points.length - 1];
      if (last && Math.hypot(x - last.x, y - last.y) < 3) return current;
      return { ...current, points: [...current.points, { x, y }] };
    });
  }, []);
  const endStroke = useCallback(() => {
    setCurrentStroke((current) => {
      if (current && current.points.length > 1) setStrokes((all) => [...all, current].slice(-40));
      return null;
    });
  }, []);
  const drawGesture = Gesture.Pan()
    .minDistance(0)
    .enabled(mode === "draw" && !busy)
    .onBegin((event) => runOnJS(beginStroke)(event.x, event.y))
    .onUpdate((event) => runOnJS(extendStroke)(event.x, event.y))
    .onEnd(() => runOnJS(endStroke)());

  /* ------------------------------------------------------------------ */
  /* Compose + send / save                                               */
  /* ------------------------------------------------------------------ */
  const composeFinal = useCallback(async (): Promise<PendingPhotoPreview> => {
    if (!photo || !baseUri) throw new Error("no photo");
    const needsBake = filterId !== "none" || texts.length > 0 || stickers.length > 0 || strokes.length > 0;
    if (!needsBake) {
      return {
        uri: baseUri,
        mimeType: baseUri === photo.uri ? photo.mimeType : "image/jpeg",
        fileName: baseUri === photo.uri ? photo.fileName : `edited-${Date.now()}.jpg`,
        width: dims?.w,
        height: dims?.h,
      };
    }
    /* One frame so freshly added overlay images are laid out before the
       snapshot; what renders is exactly what uploads. */
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const uri = await captureRef(canvasRef as React.RefObject<View>, {
      format: "jpg",
      quality: 0.92,
      result: "tmpfile",
      width: dims ? Math.min(dims.w, QUALITY_PROFILES[quality].maxWidth) : undefined,
      height: dims ? Math.round(dims.h * Math.min(1, QUALITY_PROFILES[quality].maxWidth / dims.w)) : undefined,
    });
    return { uri, mimeType: "image/jpeg", fileName: `edited-${Date.now()}.jpg` };
  }, [baseUri, dims, filterId, photo, quality, stickers.length, strokes.length, texts.length]);

  const handleSend = useCallback(async () => {
    if (!photo || sending || busy || preparing || !editorReady || !canvasReady || sendLockRef.current) return;
    sendLockRef.current = true;
    const generation = editGenerationRef.current;
    setBusy(true);
    try {
      const composed = await composeFinal();
      if (generation === editGenerationRef.current) onSend({ ...composed, quality: canUseHD(dims?.w, dims?.h) ? quality : "standard" });
    } catch {
      if (generation === editGenerationRef.current) {
        sendLockRef.current = false;
        onNotify?.("Couldn't prepare that photo — try again.");
      }
    } finally {
      if (generation === editGenerationRef.current) setBusy(false);
    }
  }, [busy, canvasReady, composeFinal, editorReady, onNotify, onSend, photo, preparing, quality, sending]);

  const saveToGallery = useCallback(async () => {
    if (!photo || busy || preparing || !editorReady || !canvasReady) return;
    const generation = editGenerationRef.current;
    setBusy(true);
    try {
      const composed = await composeFinal();
      if (generation !== editGenerationRef.current) return;
      const permission = await requestPermissionsAsync(true);
      if (generation !== editGenerationRef.current) return;
      if (!permission.granted) {
        onNotify?.("Photo access is off. Turn it on in Settings to save this image.");
        return;
      }
      await Asset.create(composed.uri);
      if (generation === editGenerationRef.current) onNotify?.("Saved to your photos.");
    } catch {
      if (generation === editGenerationRef.current) onNotify?.("Couldn't save that photo.");
    } finally {
      if (generation === editGenerationRef.current) setBusy(false);
    }
  }, [busy, canvasReady, composeFinal, editorReady, onNotify, photo, preparing]);

  const addTextOverlay = useCallback(
    (value?: string) => {
      const text = (value ?? draftText).trim();
      if (!text) return;
      if (!editingTextId && overlayCount >= MAX_OVERLAYS) {
        onNotify?.("That's plenty on one photo — remove one to add more.");
        return;
      }
      if (editingTextId && value === undefined) {
        setTexts(all => all.map(entry => entry.id === editingTextId ? { ...entry, value: text, color: textColor } : entry));
        setEditingTextId(null); setDraftText(""); setMode("idle"); return;
      }
      const overlay = { id: nextId("text"), value: text, color: textColor };
      setTexts((all) => [...all, overlay]);
      setSelectedOverlay(overlay.id);
      setDraftText("");
      setMode("idle");
    },
    [draftText, editingTextId, onNotify, overlayCount, textColor]
  );

  const addStickerOverlay = useCallback(
    (sticker: StickerDef) => {
      if (overlayCount >= MAX_OVERLAYS) {
        onNotify?.("That's plenty on one photo — remove one to add more.");
        return;
      }
      /* Warm the bytes before the panel closes: bundled packs resolve to a
         require(), anything else to its https source (see `stickerSource`). */
      const source = stickerSource(sticker.url);
      if (source && typeof source === "object" && "uri" in source && source.uri) {
        void ExpoImage.prefetch(source.uri).catch(() => {});
      }
      const overlay = { id: nextId("sticker"), url: sticker.url };
      setStickers((all) => [...all, overlay]);
      setSelectedOverlay(overlay.id);
      setMode("idle");
    },
    [onNotify, overlayCount]
  );

  useEffect(() => {
    if (quality === "hd" && !canUseHD(dims?.w, dims?.h)) setQuality("standard");
  }, [dims?.w, dims?.h, quality]);

  if (!photo) return <MotionPresence>{null}</MotionPresence>;

  const toggleMode = (next: EditorMode) => {
    Keyboard.dismiss();
    setSelectedOverlay(null); setEditingTextId(null);
    setMode((current) => (current === next ? "idle" : next));
  };

  const toolbarButton = (
    label: string,
    icon: keyof typeof Ionicons.glyphMap | null,
    onPress: () => void,
    active = false,
    badge?: string
  ) => (
    <Pressable
      onPress={onPress}
      disabled={busy || preparing || !editorReady || !canvasReady}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active, disabled: busy || preparing || !editorReady || !canvasReady }}
      style={[styles.toolButton, active && styles.toolButtonActive]}
    >
      {icon ? (
        <Ionicons name={icon} size={19} color={active ? COLORS.brandInk : COLORS.text} />
      ) : (
        <Text style={[styles.toolBadge, active && styles.toolBadgeActive]}>{badge}</Text>
      )}
    </Pressable>
  );

  const closeEditor = () => { ++editGenerationRef.current; onClose(); };

  return <MotionPresence>{(
    <Modal visible animationType="fade" onRequestClose={closeEditor} statusBarTranslucent presentationStyle="overFullScreen">
      {/* RNGH gestures are dead inside a bare Modal — the pan, pinch and tap
          of every overlay and of the drawing layer need a root view of their
          own inside the window. This is why strokes and drags never moved:
          no root, no gesture, ever. (owner report 2026-10-24) */}
      <GestureHandlerRootView style={styles.root}>
        {/* Top bar — close on the left, the editing toolbar on the right
            (the reference layout), every control themed and functional. */}
        <View style={borderlessPopupStyle([styles.topBar, { paddingTop: insets.top + 10 }])}>
          <Pressable
            onPress={closeEditor}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Close photo editor"
            style={borderlessPopupStyle(styles.toolButton)}
          >
            <Ionicons name="close" size={21} color={COLORS.text} />
          </Pressable>
          <View style={borderlessPopupStyle(styles.toolbar)}>
            {toolbarButton("Save photo to gallery", "download-outline", () => void saveToGallery())}
            {toolbarButton(
              quality === "hd" ? "HD quality on — tap for standard" : "Standard quality — tap for HD",
              null,
              () => {
                if (quality === "hd") { setQuality("standard"); return; }
                if (!canUseHD(dims?.w, dims?.h)) { onNotify?.("This image already fits standard quality. HD cannot add detail."); return; }
                setQuality("hd");
              },
              quality === "hd",
              "HD"
            )}
            {toolbarButton("Crop and rotate", "crop-outline", () => toggleMode("crop"), mode === "crop")}
            {toolbarButton("Add a sticker", "happy-outline", () => toggleMode("stickers"), mode === "stickers")}
            {toolbarButton("Add text", "text-outline", () => toggleMode("text"), mode === "text")}
            {toolbarButton("Draw on photo", "brush-outline", () => toggleMode("draw"), mode === "draw")}
          </View>
        </View>

        {/* The canvas — the edited composition, and the view-shot target. */}
        <View style={borderlessPopupStyle(styles.canvas)}>
          <View
            ref={canvasRef}
            collapsable={false}
            onLayout={(event) =>
              setCanvasSize({ w: event.nativeEvent.layout.width, h: event.nativeEvent.layout.height })
            }
            style={borderlessPopupStyle(styles.canvasInner)}
          >
            {/* In crop mode the photo itself travels (pinch + pan); the crop
                window is the canvas, and Apply bakes exactly what it shows. */}
            <GestureDetector gesture={cropGesture}>
              <Animated.View style={borderlessPopupStyle([StyleSheet.absoluteFill, cropStyle])}>
                {baseUri && filterId !== "none" && dims ? (
                  <Svg width="100%" height="100%" viewBox={`0 0 ${dims.w} ${dims.h}`} preserveAspectRatio="xMidYMid meet">
                    <Defs>
                      <Filter id="photoFilter" x="0%" y="0%" width="100%" height="100%">
                        <FeColorMatrix type="matrix" values={filterMatrixString(filterId)} />
                      </Filter>
                    </Defs>
                    <SvgImage
                      href={baseUri ?? photo.uri}
                      width={dims.w}
                      height={dims.h}
                      preserveAspectRatio="xMidYMid meet"
                      filter="url(#photoFilter)"
                    />
                  </Svg>
                ) : baseUri ? (
                  <ExpoImage
                    key={`canvas-${canvasToken}`}
                    source={{ uri: baseUri }}
                    style={[StyleSheet.absoluteFill, { opacity: canvasReady ? 1 : 0 }]}
                    contentFit="contain"
                    cachePolicy="memory-disk"
                    onDisplay={markCanvasDisplayed}
                    onError={markCanvasError}
                  />
                ) : null}
              </Animated.View>
            </GestureDetector>

            {/* The crop window's thirds grid, while cropping. */}
            {mode === "crop" && canvasSize ? (
              <Svg
                width={canvasSize.w}
                height={canvasSize.h}
                style={StyleSheet.absoluteFill}
                pointerEvents="none"
              >
                {[1 / 3, 2 / 3].map((fraction) => (
                  <React.Fragment key={fraction}>
                    <Line
                      x1={canvasSize.w * fraction}
                      y1={0}
                      x2={canvasSize.w * fraction}
                      y2={canvasSize.h}
                      stroke="rgba(255,255,255,0.35)"
                      strokeWidth={1}
                    />
                    <Line
                      x1={0}
                      y1={canvasSize.h * fraction}
                      x2={canvasSize.w}
                      y2={canvasSize.h * fraction}
                      stroke="rgba(255,255,255,0.35)"
                      strokeWidth={1}
                    />
                  </React.Fragment>
                ))}
              </Svg>
            ) : null}

            {/* Finished + in-progress drawing, above the photo. */}
            <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
              {strokes.map((stroke) => (
                <Path key={stroke.id} d={pointsToPath(stroke.points)} stroke={stroke.color} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
              ))}
              {currentStroke ? (
                <Path d={pointsToPath(currentStroke.points)} stroke={currentStroke.color} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
              ) : null}
            </Svg>

            {stickers.map((sticker) => {
              const source = stickerSource(sticker.url);
              return (
                <DraggableOverlay
                  key={sticker.id}
                  selected={selectedOverlay === sticker.id}
                  interactive={mode === "idle" || mode === "stickers" || mode === "text"}
                  onSelect={() => setSelectedOverlay(sticker.id)}
                  onDelete={() => {
                    setStickers((all) => all.filter((entry) => entry.id !== sticker.id));
                    setSelectedOverlay(null);
                  }}
                >
                  {source ? (
                    <ExpoImage source={source} style={styles.stickerImage} contentFit="contain" cachePolicy="memory-disk" />
                  ) : null}
                </DraggableOverlay>
              );
            })}
            {texts.map((text) => (
              <DraggableOverlay
                key={text.id}
                selected={selectedOverlay === text.id}
                interactive={mode === "idle" || mode === "stickers" || mode === "text"}
                onSelect={() => { setSelectedOverlay(text.id); setEditingTextId(text.id); setDraftText(text.value); setTextColor(text.color); setMode("text"); }}
                onDelete={() => {
                  setTexts((all) => all.filter((entry) => entry.id !== text.id));
                  setSelectedOverlay(null);
                }}
              >
                <Text style={[styles.overlayText, { color: text.color }]}>{text.value}</Text>
              </DraggableOverlay>
            ))}

            {/* Stroke catcher sits on top only while drawing. */}
            {mode === "draw" ? (
              <GestureDetector gesture={drawGesture}>
                <View style={borderlessPopupStyle(StyleSheet.absoluteFill)} />
              </GestureDetector>
            ) : null}

            {prepareError ? (
              <View style={borderlessPopupStyle(styles.canvasError)} accessibilityRole="alert">
                <Text style={{ color: COLORS.text, textAlign: "center", padding: 14 }}>{prepareError} Close the editor to choose another photo.</Text>
              </View>
            ) : null}
            {busy || preparing ? (
              <View style={borderlessPopupStyle(styles.busyBadge)}>
                <ActivityIndicator size="small" color={COLORS.text} />
              </View>
            ) : null}
          </View>
          {/* This opaque loading layer is a SIBLING of the capture target, so
              it can never be included in the user's exported photo. */}
          {!canvasReady && !prepareError ? (
            <View style={borderlessPopupStyle(styles.canvasLoading)} accessibilityRole="progressbar" accessibilityLabel="Loading photo">
              {baseUri ? (
                <ImagePlaceholder key={canvasToken} generation={canvasToken} duration={180} onComplete={markCanvasPulse} />
              ) : (
                <SkeletonBox height={1} radius={0} style={styles.canvasSkeleton} />
              )}
              {/* react-native-svg may omit onLoad for an Android cache hit.
                  For a newly cropped/rotated file with a filter active, a tiny
                  native image confirms the source is displayable without
                  decoding another full-size bitmap into the capture canvas. */}
              {baseUri && filterId !== "none" && dims ? (
                <ExpoImage
                  key={`probe-${canvasToken}`}
                  source={{ uri: baseUri }}
                  style={styles.canvasProbe}
                  contentFit="contain"
                  cachePolicy="none"
                  enforceEarlyResizing
                  onDisplay={markCanvasDisplayed}
                  onError={markCanvasError}
                  accessible={false}
                />
              ) : null}
            </View>
          ) : null}
        </View>

        {/* Mode panels -------------------------------------------------- */}
        {mode === "crop" ? (
          <View style={borderlessPopupStyle(styles.panel)}>
            <View style={borderlessPopupStyle(styles.textRow)}>
              <Pressable
                onPress={applyFreeCrop}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel="Apply this crop"
                style={borderlessPopupStyle(styles.addButton)}
              >
                <Ionicons name="checkmark" size={17} color={COLORS.brandInk} />
              </Pressable>
              <Pressable
                onPress={cancelFreeCrop}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel="Cancel cropping"
                style={borderlessPopupStyle([styles.chip, busy && styles.chipDisabled])}
              >
                <Ionicons name="close-outline" size={15} color={COLORS.text} />
                <Text style={styles.chipText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={() => void applyManipulation([{ rotate: 90 }])} disabled={busy} accessibilityRole="button" accessibilityLabel="Rotate photo 90 degrees" style={borderlessPopupStyle(styles.chip)}>
                <Ionicons name="refresh-outline" size={15} color={COLORS.text} />
                <Text style={styles.chipText}>Rotate</Text>
              </Pressable>
              <Pressable onPress={() => void applyManipulation([{ flip: FlipType.Horizontal }])} disabled={busy} accessibilityRole="button" accessibilityLabel="Flip photo horizontally" style={borderlessPopupStyle(styles.chip)}>
                <Ionicons name="swap-horizontal-outline" size={15} color={COLORS.text} />
                <Text style={styles.chipText}>Flip</Text>
              </Pressable>
              <Pressable onPress={resetEdits} disabled={busy || !hasEdits} accessibilityRole="button" accessibilityLabel="Reset all edits" style={borderlessPopupStyle([styles.chip, (busy || !hasEdits) && styles.chipDisabled])}>
                <Ionicons name="arrow-undo-outline" size={15} color={COLORS.text} />
                <Text style={styles.chipText}>Reset</Text>
              </Pressable>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.panelRow}>
              {ASPECT_PRESETS.map((preset) => (
                <Pressable
                  key={preset.id}
                  onPress={() => applyAspect(preset.ratio)}
                  disabled={busy || !dims || preset.ratio === null}
                  accessibilityRole="button"
                  accessibilityLabel={`Crop to ${preset.label}`}
                  accessibilityState={{ disabled: busy || !dims || preset.ratio === null }}
                  style={borderlessPopupStyle([styles.chip, (busy || !dims || preset.ratio === null) && styles.chipDisabled])}
                >
                  <Text style={styles.chipText}>{preset.label}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <Text style={styles.panelHint}>
              Pinch to zoom and drag to reposition, then tap ✓ to crop exactly what the frame shows — or use a
              preset for a centred shape. Cropping, rotating or flipping resets drawings and overlays; the filter stays.
            </Text>
          </View>
        ) : null}

        {mode === "stickers" ? (
          <View style={borderlessPopupStyle(styles.panel)}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.panelRow}>
              {EMOJI_CHOICES.map((emoji) => (
                <Pressable
                  key={emoji}
                  onPress={() => addTextOverlay(emoji)}
                  accessibilityRole="button"
                  accessibilityLabel={`Add ${emoji} emoji`}
                  style={borderlessPopupStyle(styles.stickerChoice)}
                >
                  <FittedEmoji emoji={emoji} size={32} maxBox={56} />
                </Pressable>
              ))}
              {stickerChoices.map((sticker) => {
                const source = stickerSource(sticker.url);
                return (
                  <Pressable
                    key={sticker.id}
                    onPress={() => addStickerOverlay(sticker)}
                    accessibilityRole="button"
                    accessibilityLabel={`Add sticker ${sticker.name}`}
                    style={borderlessPopupStyle(styles.stickerChoice)}
                  >
                    {source ? (
                      <ExpoImage source={source} style={styles.stickerThumb} contentFit="contain" cachePolicy="memory-disk" />
                    ) : (
                      <Text style={styles.chipText}>?</Text>
                    )}
                  </Pressable>
                );
              })}
            </ScrollView>
            <Text style={styles.panelHint}>
              Tap to place. Drag to move, pinch to resize, twist to rotate, tap the bin to remove — stickers and emoji
              alike.
            </Text>
          </View>
        ) : null}

        {mode === "text" ? (
          <View style={borderlessPopupStyle(styles.panel)}>
            <View style={borderlessPopupStyle(styles.textRow)}>
              <SparkTextInput
                value={draftText}
                onChangeText={setDraftText}
                placeholder="Text for the photo…"
                placeholderTextColor={COLORS.subtle}
                maxLength={60}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={() => addTextOverlay()}
                accessibilityLabel="Text to place on the photo"
                style={styles.textInput}
              />
              <Pressable onPress={() => addTextOverlay()} disabled={!draftText.trim()} accessibilityRole="button" accessibilityLabel="Place this text on the photo" style={borderlessPopupStyle([styles.addButton, !draftText.trim() && styles.chipDisabled])}>
                <Ionicons name="checkmark" size={17} color={COLORS.brandInk} />
              </Pressable>
            </View>
            <View style={borderlessPopupStyle(styles.colorRow)}>
              {OVERLAY_COLORS.map((color) => (
                <Pressable
                  key={color}
                  onPress={() => setTextColor(color)}
                  accessibilityRole="button"
                  accessibilityLabel={`Text colour ${color}`}
                  accessibilityState={{ selected: textColor === color }}
                  style={borderlessPopupStyle([styles.colorDot, { backgroundColor: color }, textColor === color && styles.colorDotActive])}
                />
              ))}
            </View>
            <Text style={styles.panelHint}>Placed text drags, pinches and twists like a sticker.</Text>
          </View>
        ) : null}

        {mode === "draw" ? (
          <View style={borderlessPopupStyle(styles.panel)}>
            <View style={borderlessPopupStyle(styles.textRow)}>
              <View style={borderlessPopupStyle(styles.colorRow)}>
                {OVERLAY_COLORS.map((color) => (
                  <Pressable
                    key={color}
                    onPress={() => setDrawColor(color)}
                    accessibilityRole="button"
                    accessibilityLabel={`Pen colour ${color}`}
                    accessibilityState={{ selected: drawColor === color }}
                    style={borderlessPopupStyle([styles.colorDot, { backgroundColor: color }, drawColor === color && styles.colorDotActive])}
                  />
                ))}
              </View>
              <Pressable
                onPress={() => setStrokes((all) => all.slice(0, -1))}
                disabled={strokes.length === 0}
                accessibilityRole="button"
                accessibilityLabel="Undo last stroke"
                style={borderlessPopupStyle([styles.chip, strokes.length === 0 && styles.chipDisabled])}
              >
                <Ionicons name="arrow-undo-outline" size={15} color={COLORS.text} />
                <Text style={styles.chipText}>Undo</Text>
              </Pressable>
              <Pressable
                onPress={() => setStrokes([])}
                disabled={strokes.length === 0}
                accessibilityRole="button"
                accessibilityLabel="Clear all drawing"
                style={borderlessPopupStyle([styles.chip, strokes.length === 0 && styles.chipDisabled])}
              >
                <Ionicons name="trash-outline" size={15} color={COLORS.text} />
                <Text style={styles.chipText}>Clear</Text>
              </Pressable>
            </View>
            <Text style={styles.panelHint}>Draw on the photo — the pencil shows every stroke as you drag. Switch tools any time; strokes stay until you clear them.</Text>
          </View>
        ) : null}

        {mode === "filters" ? (
          <View style={borderlessPopupStyle(styles.panel)}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.panelRow}>
              {PHOTO_FILTERS.map((filter) => {
                const active = filterId === filter.id;
                return (
                  <Pressable
                    key={filter.id}
                    onPress={() => setFilterId(filter.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`Filter ${filter.name}`}
                    accessibilityState={{ selected: active }}
                    style={borderlessPopupStyle(styles.filterChoice)}
                  >
                    <View style={borderlessPopupStyle([styles.filterThumbWrap, active && styles.filterThumbActive])}>
                      {filterThumbnail ? (
                        <Svg width={54} height={54} viewBox={`0 0 ${filterThumbnail.width} ${filterThumbnail.height}`} preserveAspectRatio="xMidYMid slice">
                          {filter.id !== "none" ? (
                            <Defs>
                              <Filter id={`thumb-${filter.id}`} x="0%" y="0%" width="100%" height="100%">
                                <FeColorMatrix type="matrix" values={filterMatrixString(filter.id)} />
                              </Filter>
                            </Defs>
                          ) : null}
                          <SvgImage
                            href={filterThumbnail.uri}
                            width={filterThumbnail.width}
                            height={filterThumbnail.height}
                            preserveAspectRatio="xMidYMid slice"
                            filter={filter.id !== "none" ? `url(#thumb-${filter.id})` : undefined}
                          />
                        </Svg>
                      ) : (
                        <View style={borderlessPopupStyle(styles.filterThumbFallback)} />
                      )}
                    </View>
                    <Text style={[styles.filterName, active && styles.filterNameActive]}>{filter.name}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}

        {/* Filters expander (the reference's "^ Filters" affordance). */}
        <Pressable
          onPress={() => toggleMode("filters")}
          disabled={busy || preparing || !editorReady || !canvasReady}
          accessibilityRole="button"
          accessibilityLabel={mode === "filters" ? "Hide filters" : "Show filters"}
          accessibilityState={{ expanded: mode === "filters", disabled: busy || preparing || !editorReady || !canvasReady }}
          style={borderlessPopupStyle(styles.filtersRow)}
        >
          <Ionicons name={mode === "filters" ? "chevron-down" : "chevron-up"} size={17} color={COLORS.subtle} />
          <Text style={styles.filtersLabel}>
            Filters{filterId !== "none" ? ` · ${PHOTO_FILTERS.find((f) => f.id === filterId)?.name}` : ""}
          </Text>
        </Pressable>

        {/* Bottom — caption composer, recipient, send. The bar rides the
            keyboard on every platform, so the caption being typed is always
            the thing on screen. */}
        <View
          style={borderlessPopupStyle([
            styles.bottom,
            { paddingBottom: keyboardHeight > 0 ? keyboardHeight : Math.max(insets.bottom, 12) },
          ])}
        >
          {/* Every chat photo is view-once: the mark rides the caption field
              exactly where the recipient's app shows it, so the sender sees
              the same promise before the Send tap. */}
          <View style={borderlessPopupStyle(styles.onceChip)}>
            <ViewOnceMark size={14} color={COLORS.text} />
            <Text style={styles.onceChipText}>View once</Text>
          </View>
          <View style={borderlessPopupStyle(styles.captionBar)}>
            <Ionicons name="images-outline" size={19} color={COLORS.subtle} />
            <SparkTextInput
              value={caption}
              onChangeText={onChangeCaption}
              placeholder="Add a caption…"
              placeholderTextColor={COLORS.subtle}
              multiline
              maxLength={1000}
              accessibilityLabel="Photo caption"
              keyboardAppearance={GLASS.tint === "light" ? "light" : "dark"}
              style={styles.captionInput}
            />
            <Text style={styles.qualityHint}>{QUALITY_PROFILES[quality].label}</Text>
          </View>
          <View style={borderlessPopupStyle(styles.sendRow)}>
            {recipientLabel ? (
              <View style={borderlessPopupStyle(styles.recipientChip)}>
                <Ionicons name="person-outline" size={13} color={COLORS.subtle} />
                <Text style={styles.recipientText} numberOfLines={1}>
                  {recipientLabel}
                </Text>
              </View>
            ) : (
              <View />
            )}
            {/* The coin charge stays OUT of the preview (owner decision
                2026-10-24): the balance is checked before the editor opens,
                and the send button is just a send button. */}
            <Pressable
              onPress={() => void handleSend()}
              disabled={sending || busy || preparing || !editorReady || !canvasReady}
              accessibilityRole="button"
              accessibilityLabel="Send photo"
              accessibilityState={{ disabled: sending || busy || preparing || !editorReady || !canvasReady }}
              style={borderlessPopupStyle([styles.sendButton, (sending || busy || preparing || !editorReady || !canvasReady) && styles.sendDisabled])}
            >
              <Ionicons name={sending || busy ? "hourglass-outline" : "send"} size={21} color={COLORS.brandInk} />
            </Pressable>
          </View>
        </View>
        <TypingSparks />
      </GestureHandlerRootView>
    </Modal>
  )}</MotionPresence>;
}

const styles = StyleSheet.create({
  overlayAnchor: {
    position: "absolute", top: 0, left: 0, right: 0, bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  overlayItem: { alignItems: "center", justifyContent: "center" },
  overlaySelected: {
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: "rgba(255,255,255,0.85)",
    borderRadius: 10,
    padding: 6,
  },
  overlayDelete: {
    position: "absolute",
    top: -11,
    right: -11,
    width: 23,
    height: 23,
    borderRadius: 12,
    backgroundColor: "#D6455B",
    alignItems: "center",
    justifyContent: "center",
  },
});

const makeStyles = () => {
  const toolBg = COLORS.card;
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: COLORS.surfaceSolid },
    topBar: {
      paddingHorizontal: 12,
      paddingBottom: 8,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    toolbar: { flexDirection: "row", gap: 8 },
    toolButton: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: toolBg,
      borderWidth: 1,
      borderColor: COLORS.border,
      alignItems: "center",
      justifyContent: "center",
    },
    toolButtonActive: { backgroundColor: COLORS.purple, borderColor: COLORS.purple },
    toolBadge: { color: COLORS.text, fontSize: 12, fontWeight: "900", letterSpacing: 0.4 },
    toolBadgeActive: { color: COLORS.brandInk },
    canvas: { flex: 1, paddingHorizontal: 10, paddingVertical: 6 },
    canvasInner: { flex: 1, overflow: "hidden", borderRadius: 6 },
    canvasLoading: { position: "absolute", left: 10, right: 10, top: 6, bottom: 6, borderRadius: 6, overflow: "hidden", backgroundColor: COLORS.background },
    canvasError: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.background },
    canvasSkeleton: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, width: "100%", height: "100%" },
    canvasProbe: { position: "absolute", width: 1, height: 1, opacity: 0 },
    busyBadge: {
      position: "absolute",
      top: 10,
      right: 10,
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: toolBg,
      borderWidth: 1,
      borderColor: COLORS.border,
      alignItems: "center",
      justifyContent: "center",
    },
    panel: {
      borderTopWidth: 1,
      borderTopColor: COLORS.border,
      backgroundColor: COLORS.surfaceSolid,
      paddingHorizontal: 14,
      paddingTop: 10,
      paddingBottom: 6,
      gap: 8,
    },
    panelRow: { flexDirection: "row", gap: 10, alignItems: "center", paddingRight: 6 },
    panelHint: { color: COLORS.subtle, fontSize: 11.5, lineHeight: 15 },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 13,
      paddingVertical: 9,
      borderRadius: RADIUS.pill,
      backgroundColor: toolBg,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    chipDisabled: { opacity: 0.45 },
    chipText: { color: COLORS.text, fontSize: 12.5, fontWeight: "800" },
    stickerChoice: {
      minWidth: 48,
      minHeight: 48,
      borderRadius: 14,
      backgroundColor: toolBg,
      borderWidth: 1,
      borderColor: COLORS.border,
      alignItems: "center",
      justifyContent: "center",
    },
    stickerThumb: { width: 44, height: 44 },
    stickerImage: { width: 92, height: 92 },
    /* Legibility without a painted shadow (the app is flat by rule): the
       text rides its own translucent scrim chip over the photo. */
    overlayText: {
      fontSize: 23,
      fontWeight: "900",
      textAlign: "center",
      backgroundColor: "rgba(0,0,0,0.38)",
      borderRadius: 10,
      overflow: "hidden",
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    textRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    textInput: {
      flex: 1,
      minHeight: 42,
      borderRadius: RADIUS.md,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.card,
      color: COLORS.text,
      paddingHorizontal: 12,
      fontSize: 14.5,
    },
    addButton: {
      width: 42,
      height: 42,
      borderRadius: 21,
      backgroundColor: COLORS.purple,
      alignItems: "center",
      justifyContent: "center",
    },
    colorRow: { flexDirection: "row", gap: 9, alignItems: "center", flexWrap: "wrap" },
    colorDot: { width: 25, height: 25, borderRadius: 13, borderWidth: 1.5, borderColor: COLORS.border },
    colorDotActive: { borderColor: COLORS.purple, borderWidth: 3 },
    filtersRow: { alignItems: "center", paddingTop: 8, paddingBottom: 2, gap: 1 },
    filtersLabel: { color: COLORS.subtle, fontSize: 12.5, fontWeight: "700" },
    filterChoice: { alignItems: "center", gap: 5, width: 62 },
    filterThumbWrap: { width: 56, height: 56, borderRadius: 12, overflow: "hidden", borderWidth: 1, borderColor: COLORS.border },
    filterThumbActive: { borderColor: COLORS.purple, borderWidth: 2.5 },
    filterThumbFallback: { width: 54, height: 54 },
    filterName: { color: COLORS.subtle, fontSize: 10.5, fontWeight: "700" },
    filterNameActive: { color: COLORS.text },
    bottom: { paddingHorizontal: 14, paddingTop: 10, gap: 9 },
    onceChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      alignSelf: "flex-start",
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: RADIUS.pill,
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    onceChipText: { color: COLORS.text, fontSize: 12, fontWeight: "800" },
    captionBar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      borderRadius: RADIUS.pill,
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 14,
      paddingVertical: 6,
    },
    captionInput: {
      flex: 1,
      color: COLORS.text,
      fontSize: 14.5,
      lineHeight: 19,
      maxHeight: 84,
      paddingVertical: 6,
    },
    qualityHint: { color: COLORS.subtle, fontSize: 10.5, fontWeight: "800", letterSpacing: 0.4 },
    sendRow: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: 12 },
    recipientChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      maxWidth: "62%",
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: RADIUS.pill,
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
      marginBottom: 8,
    },
    recipientText: { color: COLORS.text, fontSize: 12.5, fontWeight: "700" },
    sendButton: {
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: COLORS.purple,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 8,
    },
    sendDisabled: { opacity: 0.6 },
  });
};

export default PhotoSendPreview;
