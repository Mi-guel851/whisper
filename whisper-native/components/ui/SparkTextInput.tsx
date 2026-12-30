import { PopupTextInput } from "@/components/PopupTextInput";
import { forwardRef, useRef } from "react";
import { TextInput, type TextInputProps } from "react-native";

import { emitInputFocus } from "@/lib/keyboardLift";
import { emitSparkAtCaret } from "@/lib/typingCaret";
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
  { onChangeText, onFocus, onSelectionChange, secureTextEntry, ...props },
  forwardedRef,
) {
  const inputRef = useRef<TextInput | null>(null);
  const previousLength = useRef((props.value ?? "").toString().length);
  const pendingSpark = useRef(false);

  const setRefs = (node: TextInput | null) => {
    inputRef.current = node;
    if (typeof forwardedRef === "function") {
      forwardedRef(node);
    } else if (forwardedRef) {
      (forwardedRef as React.MutableRefObject<TextInput | null>).current = node;
    }
  };

  return (
    <PopupTextInput
      {...props}
      ref={setRefs}
      style={[props.style, FLAT_TEXT]}
      secureTextEntry={secureTextEntry}
      selectionColor={"rgba(255,255,255,0.28)"}
      cursorColor={COLORS.text}
      onFocus={(event) => {
        previousLength.current = String(props.value ?? "").length;
        emitInputFocus();
        onFocus?.(event);
      }}
      onSelectionChange={(event) => {
        onSelectionChange?.(event);
        if (!pendingSpark.current || secureTextEntry || props.editable === false) return;
        pendingSpark.current = false;
        emitSparkAtCaret(inputRef.current, AUTH.cyan);
      }}
      onChangeText={(next) => {
        pendingSpark.current = !secureTextEntry && next.length > previousLength.current;
        previousLength.current = next.length;
        onChangeText?.(next);

        if (!pendingSpark.current || secureTextEntry || props.editable === false) return;
        emitSparkAtCaret(inputRef.current, AUTH.cyan);
      }}
    />
  );
});
