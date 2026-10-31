import React, { useMemo } from "react";
import { Text } from "react-native";
import { searchHighlightParts } from "@/lib/premiumSearchCore";
import { COLORS } from "@/lib/theme";
export function SearchHighlight({ text, terms }: { text: string; terms: readonly string[] }) {
  const parts = useMemo(() => searchHighlightParts(text, terms), [text, terms]);
  return <>{parts.map((part, index) => <Text key={index} style={part.match ? { fontWeight: "800", color: COLORS.cyan } : undefined}>{part.text}</Text>)}</>;
}
