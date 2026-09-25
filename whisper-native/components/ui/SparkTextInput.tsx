import { forwardRef, useRef } from "react";
import { TextInput, type TextInputProps } from "react-native";

import { emitInputFocus } from "@/lib/keyboardLift";
import { emitTypingSpark } from "@/lib/typingSparks";
import { AUTH } from "./tokens";
import { COLORS, FLAT_TEXT, GLASS } from "@/lib/theme";

/**
 * Drop-in TextInput for the few native composers that intentionally do not use
 * GlowInput's glass frame. It keeps their existing geometry while forwarding
 * additions to the same root typing-spark layer. Secrets stay quiet. Refs
 * forward to the underlying TextInput, so callers can focus it — the whisper
 * pop-up's dice jumps the caret into the box after inserting a suggestion.
 */
export const SparkTextInput = forwardRef<TextInput, TextInputProps>(function SparkTextInput(
  { onChangeText, onFocus, secureTextEntry, ...props },
  forwardedRef,
) {
  const inputRef = useRef<TextInput | null>(null);
  const previousLength = useRef((props.value ?? "").toString().length);
  const isDark = GLASS.tint === "dark";

  const setRefs = (node: TextInput | null) => {
    inputRef.current = node;
    if (typeof forwardedRef === "function") {
      forwardedRef(node);
    } else if (forwardedRef) {
      (forwardedRef as React.MutableRefObject<TextInput | null>).current = node;
    }
  };

  return (
    <TextInput
      {...props}
      ref={setRefs}
      style={[props.style, FLAT_TEXT]}
      secureTextEntry={secureTextEntry}
      selectionColor={isDark ? "rgba(255,255,255,0.28)" : "rgba(22,23,44,0.2)"}
      cursorColor={COLORS.text}
      onFocus={(event) => {
        previousLength.current = String(props.value ?? "").length;
        emitInputFocus();
        onFocus?.(event);
      }}
      onChangeText={(next) => {
        const previous = previousLength.current;
        previousLength.current = next.length;
        onChangeText?.(next);

        if (secureTextEntry || props.editable === false || next.length <= previous) return;
        inputRef.current?.measureInWindow((x, y, width, height) => {
          const contentStart = 14;
          const caret = contentStart + Math.min(next.length * 8.1, Math.max(0, width - 34));
          emitTypingSpark({
            x: x + caret,
            y: y + height * 0.46,
            color: isDark ? AUTH.cyan : "#6D3FE0",
          });
        });
      }}
    />
  );
});
