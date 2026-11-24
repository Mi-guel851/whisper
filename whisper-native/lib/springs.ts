import { ReduceMotion } from "react-native-reanimated";
/** Physics only. Continuous loaders, recording meters and clocks remain timed. */
// Reanimated 4 uses normalized energy to finish a spring. The legacy rest
// fields remain for RN Animated compatibility. The energy threshold avoids
// waiting through an imperceptible tail before releasing a modal window.
const settle = { energyThreshold: 0.002, mass: 0.8, overshootClamping: false, restDisplacementThreshold: 0.01, restSpeedThreshold: 0.01, reduceMotion: ReduceMotion.System } as const;
const snappy = { ...settle, damping: 38, stiffness: 900 };
const sheet = { ...settle, damping: 38, stiffness: 900 };
const gentle = { ...settle, mass: 1, damping: 36, stiffness: 520 };
const morph = { ...settle, energyThreshold: 0.002, damping: 38, stiffness: 900, restDisplacementThreshold: 0.005, restSpeedThreshold: 0.005 };
export const SPRINGS = { snappy, sheet, gentle, morph, smooth: sheet, bouncy: snappy, gesture: snappy } as const;
export const MOTION_DISTANCE = { press: 0.94, tabPress: 0.88, tabPeak: 1.08, likePeak: 1.3, likeRotation: 8, modal: 0.96, focus: 1.01, rise: 16, stagger: 55 } as const;
