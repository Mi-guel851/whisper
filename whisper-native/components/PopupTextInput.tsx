import React, { forwardRef, useEffect, useRef } from "react";
import { TextInput, type TextInputProps } from "react-native";
import { BottomSheetTextInput, useBottomSheetInternal } from "@gorhom/bottom-sheet";
import { useSheetPresented } from "@/lib/sheetPresentation";
/** Registers focus with a surrounding bottom sheet; remains a normal input elsewhere. */
export const PopupTextInput = forwardRef<TextInput, TextInputProps>(function PopupTextInput({ autoFocus, ...props }, ref) {
  const sheet = useBottomSheetInternal(true);
  const presented = useSheetPresented();
  const input = useRef<TextInput | null>(null);
  useEffect(() => {
    if (!autoFocus || !presented) return;
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [autoFocus, presented]);
  const Input = sheet ? BottomSheetTextInput : TextInput;
  return <Input {...props} autoFocus={false} ref={node => {
    const host = node ?? null;
    input.current = host;
    if (typeof ref === "function") ref(host); else if (ref) ref.current = host;
  }} />;
});
