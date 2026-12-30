import React, { useEffect, useState } from "react";

import { scheduleIdleTask } from "@/lib/idleTask";
import type MediaPickerType from "@/components/chat/MediaPicker";
import type { PhotoSendPreview as PhotoSendPreviewType } from "@/components/chat/PhotoSendPreview";
import type { MessageActionMenu as MessageActionMenuType } from "@/components/chat/MessageActionMenu";
import type ConnectionCeremonyType from "@/components/ConnectionCeremony";
import type { PhotoViewer as PhotoViewerType } from "@/components/chat/PhotoViewer";
import type { VoiceRecorderPanel as VoiceRecorderPanelType } from "@/components/VoiceRecorderPanel";
import type PaperPlaneFlightType from "@/components/PaperPlaneFlight";

/**
 * Conversation subtrees that are not the transcript (chunk B).
 *
 * Opening a chat used to evaluate every overlay graph the screen can
 * eventually show — the media picker (emoji/sticker/created panels), the
 * photo editor, the long-press menu, the ceremony, the photo viewer, the
 * voice panel and the send plane — because `app/conversation.tsx`
 * statically imported them all, and Metro evaluates a module's static
 * imports with the module. None of them paint the first frame.
 *
 * The contract mirrors LazyRootOverlays: a subtree loads synchronously
 * the first time it is actually needed (so a tap that beats the idle
 * slot still works in the same commit), and `preloadConversationSubtrees`
 * warms the realistic ones at idle after the transcript is interactive,
 * so the tap itself never pays module evaluation.
 */
type Component = React.ComponentType<any>;

let mediaPicker: Component | null = null;
let photoSendPreview: Component | null = null;
let messageActionMenu: Component | null = null;
let connectionCeremony: Component | null = null;
let photoViewer: Component | null = null;
let voiceRecorderPanel: Component | null = null;
let paperPlaneFlight: Component | null = null;

function loadMediaPicker(): Component {
  mediaPicker ??= require("@/components/chat/MediaPicker").default;
  return mediaPicker!;
}
function loadPhotoSendPreview(): Component {
  photoSendPreview ??= require("@/components/chat/PhotoSendPreview").PhotoSendPreview;
  return photoSendPreview!;
}
function loadMessageActionMenu(): Component {
  messageActionMenu ??= require("@/components/chat/MessageActionMenu").MessageActionMenu;
  return messageActionMenu!;
}
function loadConnectionCeremony(): Component {
  connectionCeremony ??= require("@/components/ConnectionCeremony").default;
  return connectionCeremony!;
}
function loadPhotoViewer(): Component {
  photoViewer ??= require("@/components/chat/PhotoViewer").PhotoViewer;
  return photoViewer!;
}
function loadVoiceRecorderPanel(): Component {
  voiceRecorderPanel ??= require("@/components/VoiceRecorderPanel").VoiceRecorderPanel;
  return voiceRecorderPanel!;
}
function loadPaperPlaneFlight(): Component {
  paperPlaneFlight ??= require("@/components/PaperPlaneFlight").default;
  return paperPlaneFlight!;
}

/** Reaction-strip artwork prefetch, without evaluating the menu graph. */
export function prefetchReactionEmojisLazy(): void {
  require("@/components/chat/MessageActionMenu").prefetchReactionEmojis();
}

/**
 * Idle warm-up: the subtrees a chat realistically opens (picker, menu,
 * photo editor, viewer, voice panel, send plane). The ceremony is rare
 * and loads on its own trigger. Returns a cancel for the idle slot.
 */
export function preloadConversationSubtrees(): { cancel: () => void } {
  return scheduleIdleTask(() => {
    loadMediaPicker();
    loadMessageActionMenu();
    loadPhotoSendPreview();
    loadPhotoViewer();
    loadVoiceRecorderPanel();
    loadPaperPlaneFlight();
  });
}

/** Mounted only once the picker is prewarmed/opened by the screen. */
export function LazyMediaPicker(props: React.ComponentProps<typeof MediaPickerType>) {
  const Picker = loadMediaPicker();
  return <Picker {...props} />;
}

/** Mounted only with a pending photo. */
export function LazyPhotoSendPreview(props: React.ComponentProps<typeof PhotoSendPreviewType>) {
  const Preview = loadPhotoSendPreview();
  return <Preview {...props} />;
}

/**
 * Always mounted by the screen with `visible` driving it, so this wrapper
 * idle-loads and then mounts the real menu hidden — preserving its
 * internal readiness — or loads synchronously if a long-press beats idle.
 */
export function LazyMessageActionMenu(props: React.ComponentProps<typeof MessageActionMenuType>) {
  const [loaded, setLoaded] = useState(() => messageActionMenu !== null);
  useEffect(() => {
    if (loaded) return;
    const idle = scheduleIdleTask(() => {
      loadMessageActionMenu();
      setLoaded(true);
    });
    return () => idle.cancel();
  }, [loaded]);
  if (!loaded && !props.visible) return null;
  const Menu = loadMessageActionMenu();
  return <Menu {...props} />;
}

/** Renders only on the live unlock flip; load on that trigger. */
export function LazyConnectionCeremony(props: React.ComponentProps<typeof ConnectionCeremonyType>) {
  if (!props.show && !connectionCeremony) return null;
  const Ceremony = loadConnectionCeremony();
  return <Ceremony {...props} />;
}

/** Mounted with a null uri until a photo is opened. */
export function LazyPhotoViewer(props: React.ComponentProps<typeof PhotoViewerType>) {
  const [loaded, setLoaded] = useState(() => photoViewer !== null);
  useEffect(() => {
    if (loaded) return;
    const idle = scheduleIdleTask(() => {
      loadPhotoViewer();
      setLoaded(true);
    });
    return () => idle.cancel();
  }, [loaded]);
  if (!loaded && !props.uri) return null;
  const Viewer = loadPhotoViewer();
  return <Viewer {...props} />;
}

/** Mounted only while recording / previewing a voice note. */
export function LazyVoiceRecorderPanel(props: React.ComponentProps<typeof VoiceRecorderPanelType>) {
  const Panel = loadVoiceRecorderPanel();
  return <Panel {...props} />;
}

/** Mounted always, fires on flightId; load at idle or on first send. */
export function LazyPaperPlaneFlight(props: React.ComponentProps<typeof PaperPlaneFlightType>) {
  const [loaded, setLoaded] = useState(() => paperPlaneFlight !== null);
  useEffect(() => {
    if (loaded) return;
    const idle = scheduleIdleTask(() => {
      loadPaperPlaneFlight();
      setLoaded(true);
    });
    return () => idle.cancel();
  }, [loaded]);
  if (!loaded && !props.flightId) return null;
  const Flight = loadPaperPlaneFlight();
  return <Flight {...props} />;
}
