import { COLORS, GLASS } from "../theme";
export const CALL_COLORS = {
  get island() { return COLORS.background; },
  get islandRaised() { return COLORS.surface; },
  get accept() { return COLORS.purple; },
  get decline() { return COLORS.danger; },
  get onAccept() { return COLORS.contrast; },
  glow: "transparent", glowCyan: "transparent",
  get ring() { return GLASS.tint === "light" ? "rgba(139,92,246,.30)" : "rgba(34,211,238,.45)"; },
  get avatarRing() { return COLORS.purple; },
  get avatarRingFaint() { return COLORS.border; },
};
