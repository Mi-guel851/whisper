import { ReduceMotion } from "react-native-reanimated";
/** Physics only. Continuous loaders, recording meters and clocks remain timed. */
// Reanimated 4 uses normalized energy to finish a spring. The legacy rest
// fields remain for RN Animated compatibility; these energy bounds match the
// requested .01/.005 displacement so an invisible modal cannot hold touches.
const settle = { energyThreshold: 0.0001, mass: 1, overshootClamping: false, restDisplacementThreshold: 0.01, restSpeedThreshold: 0.01, reduceMotion: ReduceMotion.System } as const;
const snappy = { ...settle, damping: 18, stiffness: 220 };
const sheet = { ...settle, damping: 24, stiffness: 260 };
const gentle = { ...settle, damping: 28, stiffness: 180 };
const morph = { ...settle, energyThreshold: 0.000025, damping: 20, stiffness: 240, restDisplacementThreshold: 0.005, restSpeedThreshold: 0.005 };
export const SPRINGS = { snappy, sheet, gentle, morph, smooth: sheet, bouncy: snappy, gesture: snappy } as const;
export const MOTION_DISTANCE = { press: 0.94, tabPress: 0.88, tabPeak: 1.08, likePeak: 1.3, likeRotation: 8, modal: 0.85, focus: 1.01, rise: 16, stagger: 55 } as const;
