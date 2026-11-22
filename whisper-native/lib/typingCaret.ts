import { findNodeHandle, NativeModules, Platform, type TextInput } from "react-native";
import { emitTypingSpark } from "./typingSparks";

type Caret = { x: number; y: number; height: number; localX?: number; localY?: number };
type CaretBridge = { measureTypingCaret?: (tag: number) => Promise<Caret | null> };
const generations = new WeakMap<object, number>();
let latestInput: TextInput | null = null;

/** Both the input and overlay now use RN window coordinates. Native local
 * caret coordinates retain padding, scroll, selection, font scale and RTL. */
export function emitSparkAtCaret(input: TextInput | null, color?: string): void {
  if (!input || !input.isFocused()) return;
  latestInput = input;
  const generation = (generations.get(input) ?? 0) + 1;
  generations.set(input, generation);
  const current = () => latestInput === input && generations.get(input) === generation && input.isFocused();
  requestAnimationFrame(() => {
    if (!current()) return;
    let tag: number | null = null;
    try { tag = findNodeHandle(input); } catch { return; }
    const bridge = (Platform.OS === "android" ? NativeModules.WhisperCallService : NativeModules.WhisperTypingCaret) as CaretBridge | undefined;
    if (!tag || !bridge?.measureTypingCaret) return;
    void bridge.measureTypingCaret(tag).then(caret => {
      // Older APKs omit the spark instead of painting an uncalibrated location.
      if (!caret || !current() || !Number.isFinite(caret.localX) || !Number.isFinite(caret.localY)) return;
      input.measureInWindow((x, y, width, height) => {
        if (!current() || width <= 0 || height <= 0) return;
        const localX = caret.localX!, localY = caret.localY!;
        if (localX < 0 || localX > width || localY < 0 || localY > height) return;
        emitTypingSpark({ x: x + localX, y: y + localY, color });
      });
    }).catch(() => {});
  });
}
