import React from "react";

import { getObserveSdk } from "@/lib/observeBridge";

// Stable for the lifetime of the JS process. With the privacy lock on this is
// just a fragment, preserving the existing provider and error-boundary tree.
const ObserveRoot = getObserveSdk()?.ObserveRoot;

export function StagedObserveRoot({ children }: { children: React.ReactNode }) {
  if (!ObserveRoot) return <>{children}</>;
  // No Observe errorBoundaryFallback: Whisper's existing boundaries retain the
  // recovery UI and never hand raw render errors to the SDK.
  return <ObserveRoot>{children}</ObserveRoot>;
}
