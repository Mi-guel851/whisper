import { findNodeHandle, NativeModules, Platform, type TextInput } from "react-native";
import { emitTypingSpark } from "./typingSparks";

type Caret = { x: number; y: number; height: number };
type CaretBridge = { measureTypingCaret?: (tag: number) => Promise<Caret | null> };
const generations = new WeakMap<object, number>();
let latestInput: TextInput | null = null;

/** Measure after the controlled input has committed, using its actual text layout. */
export function emitSparkAtCaret(input: TextInput | null, color?: string): void {
  if (!input) return;
  latestInput = input;
  const generation = (generations.get(input) ?? 0) + 1;
  generations.set(input, generation);
  requestAnimationFrame(() => {
    if (generations.get(input) !== generation) return;
    const tag = findNodeHandle(input);
    const bridge = (Platform.OS === "android" ? NativeModules.WhisperCallService : NativeModules.WhisperTypingCaret) as CaretBridge | undefined;
    if (tag && bridge?.measureTypingCaret) {
      void bridge.measureTypingCaret(tag).then(caret => {
        if (!caret || latestInput !== input || generations.get(input) !== generation) return;
        emitTypingSpark({ x: caret.x, y: caret.y, color });
      }).catch(() => {});
    }
    // Older binaries omit a spark rather than paint it far away from the caret.
  });
}
