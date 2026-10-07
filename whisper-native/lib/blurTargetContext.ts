import { createContext } from "react";
import type { RefObject } from "react";
import type { View } from "react-native";

/** A native Expo BlurTargetView handle shared by the app's glass surfaces. */
export type BlurTargetRef = RefObject<View | null>;

/**
 * The ambient backdrop is kept separate from screen content so a BlurView
 * never samples itself. Screens may pass a more specific target explicitly
 * when the BlurView is rendered outside that target (for example, the tab dock
 * sampling the active tab scene).
 */
export const BlurTargetContext = createContext<BlurTargetRef | null>(null);
