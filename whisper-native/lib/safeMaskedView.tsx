import React from "react";
import { View, type ViewProps } from "react-native";

/**
 * Guarded MaskedView: the package calls requireNativeComponent at module
 * evaluation; a static import on root/feed/auth paths kills launch on a
 * binary without it. Lazy-require; fallback renders the mask element
 * (plain glyph/text) so the screen still works.
 */
type MaskedViewProps = ViewProps & {
  maskElement: React.ReactElement;
  androidRenderingMode?: "hardware" | "software";
  children?: React.ReactNode;
};

let NativeMaskedView: React.ComponentType<MaskedViewProps> | null | undefined;
function load() {
  if (NativeMaskedView !== undefined) return NativeMaskedView;
  try {
    NativeMaskedView = require("@react-native-masked-view/masked-view").default;
  } catch {
    NativeMaskedView = null;
  }
  return NativeMaskedView;
}

export default function SafeMaskedView(props: MaskedViewProps) {
  const Native = load();
  if (Native) return <Native {...props} />;
  const { maskElement, children: _children, androidRenderingMode: _mode, ...rest } = props;
  return <View {...rest}>{maskElement}</View>;
}
