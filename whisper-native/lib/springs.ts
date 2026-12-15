import { ReduceMotion } from "react-native-reanimated";
/** Physics only. Continuous loaders, recording meters and clocks remain timed. */
// Reanimated 4 uses normalized energy to finish a spring. The legacy rest
// fields remain for RN Animated compatibility. The energy threshold avoids
// waiting through an imperceptible tail before releasing a modal window.
const settle = { energyThreshold: 0.006, mass: 0.6, overshootClamping: false, restDisplacementThreshold: 0.01, restSpeedThreshold: 0.01, reduceMotion: ReduceMotion.System } as const;
const snappy = { ...settle, damping: 60, stiffness: 2400 };
const sheet = { ...settle, damping: 60, stiffness: 2400 };
const gentle = { ...settle, mass: 0.8, damping: 52, stiffness: 1400 };
const morph = { ...settle, energyThreshold: 0.006, damping: 60, stiffness: 2400, restDisplacementThreshold: 0.005, restSpeedThreshold: 0.005 };
/* The dialog spring: iOS' own presentation physics rather than the press
   spring. Response ~0.31 s with a few percent of overshoot, so a card arrives
   and settles instead of snapping to its final size. */
const popup = { ...settle, energyThreshold: 0.002, mass: 1, damping: 28, stiffness: 320, restDisplacementThreshold: 0.001, restSpeedThreshold: 0.001 };
export const SPRINGS = { snappy, sheet, gentle, morph, popup, smooth: sheet, bouncy: snappy, gesture: snappy } as const;
export const MOTION_DISTANCE = { press: 0.94, tabPress: 0.88, tabPeak: 1.08, likePeak: 1.3, likeRotation: 8, modal: 0.86, focus: 1.01, rise: 16, stagger: 55 } as const;

export const MOTION_OPACITY_MS = 70;
