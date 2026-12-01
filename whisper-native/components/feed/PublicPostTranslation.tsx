import React, { useCallback, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { BrandIonicons as Icon } from "@/components/BrandIcon";
import { COLORS, useStyles } from "@/lib/theme";
import { useLocalePreferences } from "@/lib/localePreferences";
import { translatePublicPost } from "@/lib/feedTranslation";
import { subscribeFeedTranslation } from "@/lib/feedTranslationReveal";
import { shouldOfferTranslation } from "../../../shared/language";
import { languageName } from "../../../shared/localePreferences";

/**
 * The translation row under a public post.
 *
 * X-style gate, shared with the web feed (`shared/language.ts`): a translation
 * is offered only when the post is confidently in a language this reader does
 * not read, or written in a script their languages do not use. The previous
 * rule offered one whenever detection failed, so short English posts carried a
 * "Translate post" control that returned the same text.
 *
 * The overflow menu asks this row to translate (lib/feedTranslationReveal.ts)
 * rather than translating on its own, so both entry points share one
 * authenticated request and one cache.
 */
export function PublicPostTranslation({ postId, body, detectedLanguage }: { postId: string; body: string; detectedLanguage?: string | null }) {
  const { locale, owner, languages } = useLocalePreferences();
  const key = JSON.stringify([owner, postId, body, locale]);
  const latest = useRef(key);
  latest.current = key;
  const [state, setState] = useState({ key, text: "", pending: false, failed: false, shown: false });
  const current = state.key === key ? state : { key, text: "", pending: false, failed: false, shown: false };
  const styles = useStyles(() => ({
    label: { color: COLORS.muted, fontSize: 12, fontWeight: "600" as const },
    text: { color: COLORS.text, fontSize: 14, lineHeight: 21, writingDirection: "auto" as const, textAlign: "auto" as const },
  }));
  const offer = React.useMemo(
    () => shouldOfferTranslation(body, detectedLanguage, languages.length ? languages : [locale]),
    [body, detectedLanguage, languages, locale],
  );

  const translate = useCallback(async () => {
    if (current.pending) return;
    if (current.text) { setState({ ...current, shown: !current.shown }); return; }
    setState({ ...current, pending: true, failed: false });
    try {
      const text = await translatePublicPost(postId, body, locale);
      if (latest.current === key) setState({ key, text, pending: false, failed: false, shown: true });
    } catch {
      if (latest.current === key) setState({ ...current, pending: false, failed: true });
    }
  }, [body, current, key, locale, postId]);

  /* Menu-driven translation, and nothing else: a request for a post whose row
     is not mounted is simply ignored — the post is off screen anyway. */
  useEffect(() => {
    if (!offer) return;
    return subscribeFeedTranslation(postId, () => { void translate(); });
  }, [offer, postId, translate]);

  if (!offer) return null;
  const source = detectedLanguage && languageName(detectedLanguage) !== detectedLanguage ? languageName(detectedLanguage) : null;
  return (
    <View style={{ marginTop: 8, gap: 6 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Translate post" disabled={current.pending} onPress={() => { void translate(); }} style={{ flexDirection: "row", alignItems: "center", gap: 5, minHeight: 32 }}>
        <Icon name="language-outline" size={15} color={COLORS.muted} />
        <Text style={styles.label}>
          {current.pending ? "Translating…" : current.failed ? "Translation unavailable · Try again" : current.shown ? "Hide translation" : "Translate post"}
        </Text>
      </Pressable>
      {current.shown && (
        <View style={{ gap: 4 }}>
          {source && <Text style={styles.label}>Translated from {source}</Text>}
          <Text style={styles.text}>{current.text}</Text>
        </View>
      )}
    </View>
  );
}
