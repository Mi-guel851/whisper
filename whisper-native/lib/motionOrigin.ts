import { makeMutable } from "react-native-reanimated";
export type MotionRect = { x: number; y: number; width: number; height: number; at: number };
/** Presentation coordinates only; never identity, navigation, or payment state. */
export const pressedOrigin = makeMutable<MotionRect | null>(null);
