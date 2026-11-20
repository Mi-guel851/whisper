import type { StyleProp, ViewStyle } from "react-native";

import { AuthButton } from "@/components/ui/AuthButton";

/**
 * "Continue with Google" — kept as a name, no longer as a second implementation.
 *
 * The auth screens build their Google door from `AuthButton variant="google"` so
 * that one control carries the kit's treatment: the brand's own `G` (the web's
 * `components/auth/GoogleMark.tsx`, ported path for path into
 * `components/ui/GoogleMark.tsx`), a `vibrate("tap")` on press, the spinner
 * instead of the label while the request is in flight, and `disabled` set on the
 * pressable itself rather than a greyed-out tap that goes nowhere.
 *
 * This file is the old import path, pointing at that control. Nothing in `app/`
 * uses it today; it is here so an older call site keeps working and so there is
 * one `G` in the app instead of two that can drift apart.
 */

type GoogleButtonProps = {
  loading: boolean;
  disabled?: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  label?: string;
  /** Icon-only tile. The label stays the accessible name. */
  compact?: boolean;
};

export function GoogleButton({
  loading,
  disabled = false,
  onPress,
  style,
  label = "Continue with Google",
  compact = false,
}: GoogleButtonProps) {
  return (
    <AuthButton
      variant="google"
      label={label}
      compact={compact}
      loading={loading}
      disabled={disabled}
      onPress={onPress}
      style={style}
      accessibilityLabel={label}
      accessibilityHint="Opens the Google account picker"
    />
  );
}
