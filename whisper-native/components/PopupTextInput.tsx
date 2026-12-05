import React, { forwardRef, useEffect, useRef } from "react";
import { TextInput, type TextInputProps } from "react-native";
import { useSheetPresented } from "@/lib/sheetPresentation";

/**
 * A popup input that focuses itself only once its surface is *really* up.
 *
 * THE HISTORY MATTERS, BECAUSE IT EXPLAINS THE PROP THAT IS STILL `true`
 *
 * This used to render `BottomSheetTextInput` whenever a `@gorhom/bottom-sheet`
 * ancestor existed, because that input registered itself with the sheet's
 * internal keyboard bookkeeping. There is no JS sheet any more, so it is a
 * plain `TextInput` everywhere — but the deferred autofocus is still the right
 * behaviour and is still asserted: a field that calls `.focus()` in the frame
 * its panel mounts opens the keyboard *while the panel is still sliding*, so
 * Android and iOS both scroll a half-seated view and the sheet ends up under
 * the keyboard. Waiting for the presenter to report a seated frame is the
 * difference between "the keyboard arrives with the box" and "the box jumps".
 *
 * `presented` is supplied by the surface (native present event, or the panel's
 * own animation completion). It is `true` by default, so an input used outside
 * any sheet — a search field on a page, an auth form — behaves like a normal
 * `autoFocus`.
 */
export const PopupTextInput = forwardRef<TextInput, TextInputProps>(function PopupTextInput({ autoFocus, ...props }, ref) {
  const presented = useSheetPresented();
  const input = useRef<TextInput | null>(null);
  useEffect(() => {
    if (!autoFocus || !presented) return;
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [autoFocus, presented]);
  return (
    <TextInput
      {...props}
      autoFocus={false}
      /* The drag gesture lives on the panel's header, so an input is never
         inside a competing recogniser and needs no sheet registration. The
         ref is still forwarded verbatim: callers measure and blur through it. */
      ref={(node) => {
        const host = node ?? null;
        input.current = host;
        if (typeof ref === "function") ref(host);
        else if (ref) ref.current = host;
      }}
    />
  );
});
