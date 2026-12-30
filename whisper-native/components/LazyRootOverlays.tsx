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

function loadSignedInGraphs(): SignedInGraphs {
  // CallKeep registration rides this lane: the OS phone account must
  // exist before the first ring, and only a signed-in account can ring.
  const { setupCallKeep } = require("@/lib/calls/callKeep");
  setupCallKeep();
  return {
    CallSessionProvider: require("@/components/calls/CallSessionProvider").default,
    TermsGate: require("@/components/TermsGate").default,
    BanGate: require("@/components/BanGate").BanGate,
  };
}

function loadPromptGraphs(): PromptGraphs {
  return {
    TypingSparks: require("@/components/TypingSparks").default,
    SocialFollowPrompt: require("@/components/SocialFollowPrompt").default,
    AnnouncementPrompt: require("@/components/AnnouncementPrompt").default,
    PremiumExpirationReminder: require("@/components/membership/PremiumExpirationReminder").default,
    BackgroundPresencePrompt: require("@/components/BackgroundPresencePrompt").default,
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
    setGraphs((current) => current ?? loadSignedInGraphs());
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
      setPrompt(
        () => require("@/components/UpdateReadyPrompt").default
      );
    });
    return () => idle.cancel();
  }, []);
  return Prompt ? <Prompt /> : null;
}
