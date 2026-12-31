import { memo, useMemo } from "react";
import { Alert, Linking, Text } from "react-native";
import { router } from "expo-router";
import { textLinks } from "../../shared/textLinks";
import { nativeRouteForWhisperUrl } from "../../shared/appLinkRouting";
import { SearchHighlight } from "./SearchHighlight";

/**
 * A whi-sper.me link tapped INSIDE the app stays inside the app
 * (shared/appLinkRouting.ts): /u/<name> opens the native profile,
 * /post/<id> the post, /chat/<id> the conversation, /call/<id> the call
 * surface. Handing it to the OS (the old behaviour) bounced the reader to
 * the browser — or, for claimed paths, straight back into this app with
 * the destination dropped. External links still open in the browser.
 */
export default memo(function LinkifiedText({ text, color, terms }: { text: string; color?: string; terms?: readonly string[] }) {
  const parts = useMemo(() => textLinks(text), [text]);
  return <>{parts.map((part,index) => part.href ? <Text key={index} accessibilityRole="link" accessibilityLabel={part.text} style={{ color: color ?? ('#93c5fd'), textDecorationLine: 'underline', fontWeight: '600' }} onPress={event => { event.stopPropagation(); const route = nativeRouteForWhisperUrl(part.href!); if (route) { router.push(route as never); return; } void Linking.openURL(part.href!).catch(() => Alert.alert('Unable to open link', 'Please try again.')); }}>{part.text}</Text> : terms?.length ? <SearchHighlight key={index} text={part.text} terms={terms}/> : part.text)}</>;
});
