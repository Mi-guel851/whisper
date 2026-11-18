import { memo, useMemo } from "react";
import { Alert, Linking, Text } from "react-native";
import { textLinks } from "../../shared/textLinks";
import { SearchHighlight } from "./SearchHighlight";
import { GLASS } from "@/lib/theme";
export default memo(function LinkifiedText({ text, color, terms }: { text: string; color?: string; terms?: readonly string[] }) {
  const parts = useMemo(() => textLinks(text), [text]);
  return <>{parts.map((part,index) => part.href ? <Text key={index} accessibilityRole="link" accessibilityLabel={part.text} style={{ color: color ?? (GLASS.tint === 'light' ? '#2563eb' : '#93c5fd'), textDecorationLine: 'underline', fontWeight: '600' }} onPress={event => { event.stopPropagation(); void Linking.openURL(part.href!).catch(() => Alert.alert('Unable to open link', 'Please try again.')); }}>{part.text}</Text> : terms?.length ? <SearchHighlight key={index} text={part.text} terms={terms}/> : part.text)}</>;
});
