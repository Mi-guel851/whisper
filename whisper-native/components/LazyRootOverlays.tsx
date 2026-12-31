import React, { useEffect, useState } from "react";

import { scheduleIdleTask } from "@/lib/idleTask";
import { useUserId } from "@/lib/session";

/**
 * Root overlays, lazy-required behind eligibility (phase 4).
 *
 * The root layout used to statically import the whole call graph
 * (CallSessionProvider → callSession → webrtcStub, which evaluates
 * react-native-webrtc), every prompt/gate, and the OTA prompt — so a
 * logged-out cold start paid module evaluation for telephony it cannot
 * use. Now:
 *
 *   • signed-in, immediately: CallSessionProvider + CallKeep setup +
 *     Terms/Ban gates. Ring latency matters, so this lane is not idle;
 *     a ring that beats the mount is stashed by pendingRing and
 *     replayed by the provider.
 *   • signed-in, idle: the prompt family and typing sparks.
 *   • anyone, idle: the OTA update prompt.
 *
 * Logged-out, none of these graphs evaluate — WebRTC included.
 */
type Component = React.ComponentType;

type SignedInGraphs = {
  CallSessionProvider: Component;
  TermsGate: Component;
  BanGate: Component;
};

type PromptGraphs = {
  TypingSparks: Component;
  SocialFollowPrompt: Component;
  AnnouncementPrompt: Component;
  PremiumExpirationReminder: Component;
  BackgroundPresencePrompt: Component;
};

const NullOverlay: Component = () => null;
function loadOne(loader: () => Component): Component {
  try { return loader(); } catch { return NullOverlay; }
}
function loadSignedInGraphs(): SignedInGraphs {
  // Each graph isolated: a CallKeep/WebRTC throw must never take the
  // Terms/Ban gates down with it (that read as "Agree exits the app").
  try {
    const { setupCallKeep } = require("@/lib/calls/callKeep");
    setupCallKeep();
  } catch {}
  return {
    CallSessionProvider: loadOne(() => require("@/components/calls/CallSessionProvider").default),
    TermsGate: loadOne(() => require("@/components/TermsGate").default),
    BanGate: loadOne(() => require("@/components/BanGate").BanGate),
  };
}

function loadPromptGraphs(): PromptGraphs {
  return {
    TypingSparks: loadOne(() => require("@/components/TypingSparks").default),
    SocialFollowPrompt: loadOne(() => require("@/components/SocialFollowPrompt").default),
    AnnouncementPrompt: loadOne(() => require("@/components/AnnouncementPrompt").default),
    PremiumExpirationReminder: loadOne(() => require("@/components/membership/PremiumExpirationReminder").default),
    BackgroundPresencePrompt: loadOne(() => require("@/components/BackgroundPresencePrompt").default),
  };
}

export function LazySignedInOverlays() {
  const userId = useUserId();
  const [graphs, setGraphs] = useState<SignedInGraphs | null>(null);
  const [prompts, setPrompts] = useState<PromptGraphs | null>(null);

  useEffect(() => {
    if (!userId) {
      setGraphs(null);
      setPrompts(null);
      return;
    }
    setGraphs((current) => current ?? loadSignedInGraphs()); /* loaders are isolated, never throw */
    const idle = scheduleIdleTask(() => {
      setPrompts((current) => current ?? loadPromptGraphs());
    });
    return () => idle.cancel();
  }, [userId]);

  if (!userId || !graphs) return null;
  const { CallSessionProvider, TermsGate, BanGate } = graphs;
  return (
    <>
      {prompts ? <prompts.TypingSparks /> : null}
      <TermsGate />
      {prompts ? <prompts.SocialFollowPrompt /> : null}
      <BanGate />
      {prompts ? <prompts.AnnouncementPrompt /> : null}
      {prompts ? <prompts.PremiumExpirationReminder /> : null}
      <CallSessionProvider />
      {prompts ? <prompts.BackgroundPresencePrompt /> : null}
    </>
  );
}

export function LazyUpdateReadyPrompt() {
  const [Prompt, setPrompt] = useState<Component | null>(null);
  useEffect(() => {
    const idle = scheduleIdleTask(() => {
      try { setPrompt(() => require("@/components/UpdateReadyPrompt").default); } catch {}
    });
    return () => idle.cancel();
  }, []);
  return Prompt ? <Prompt /> : null;
}
