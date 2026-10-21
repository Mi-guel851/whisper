import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { Avatar } from "@/components/Avatar";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { Sheet } from "@/components/Sheet";
import { BUBBLE_STYLES, type BubbleStyleKey } from "@/lib/bubbleStyle";
import { BUBBLE_STYLE_COST } from "@/lib/coins";
import { COLORS, RADIUS, useStyles } from "@/lib/theme";

/** The chat header opens conversation tools, not an unrelated public profile.
 * Purchases still go through the existing server-backed confirmation in the
 * conversation screen; this panel only offers the choices and labels owned vs
 * priced styles. */
export function ChatProfileSheet({
  visible, onClose, peerId, name, verified, online, currentStyle, ownedStyles,
  onProfile, onPinned, pinCount, onStyle, onCall,
}: {
  visible: boolean;
  onClose: () => void;
  peerId: string;
  name: string;
  verified: boolean;
  online: boolean;
  currentStyle: BubbleStyleKey;
  ownedStyles: Set<BubbleStyleKey> | null;
  onProfile: () => void;
  onPinned: () => void;
  pinCount: number;
  onStyle: (style: BubbleStyleKey) => void;
  onCall?: () => void;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Sheet visible={visible} onClose={onClose} title="Chat profile" scroll maxHeightRatio={0.88}>
      <View style={styles.person}>
        <Avatar authorId={peerId} size={52} />
        <View style={styles.personText}>
          <View style={styles.nameRow}>
            <Text style={styles.name} numberOfLines={1}>{name}</Text>
            {verified ? <VerifiedBadge size={16} /> : null}
          </View>
          <Text style={styles.status}>{online ? "Online now" : "Offline"}</Text>
        </View>
      </View>
      <View style={styles.tools}>
        <Tool icon="person-outline" label="View public profile" onPress={onProfile} />
        {pinCount > 0 ? <Tool icon="pin-outline" label={`Pinned messages (${pinCount})`} onPress={onPinned} /> : null}
        {onCall ? <Tool icon="call-outline" label="Voice call" onPress={onCall} /> : null}
      </View>
      <View style={styles.heading}><Ionicons name="color-palette-outline" size={18} color={COLORS.violet} /><Text style={styles.headingText}>Chat bubble style</Text></View>
      <Text style={styles.detail}>Personalize the messages you send. Purchased styles follow your account across devices.</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.swatches}>
        {BUBBLE_STYLES.map((entry) => {
          const selected = entry.key === currentStyle;
          const owned = entry.free || ownedStyles?.has(entry.key);
          return (
            <Pressable key={entry.key} onPress={() => onStyle(entry.key)}
              disabled={selected || (ownedStyles === null && !entry.free)}
              accessibilityRole="button"
              accessibilityLabel={`${entry.label}, ${selected ? "current style" : owned ? "owned" : `${BUBBLE_STYLE_COST} coins`}`}
              style={[styles.styleOption, selected && styles.selected]}>
              <View style={[styles.swatch, { backgroundColor: entry.colors[0] }]} />
              <Text style={styles.styleName} numberOfLines={1}>{entry.label}</Text>
              <Text style={styles.price}>{selected ? "Selected" : owned ? "Owned" : `${BUBBLE_STYLE_COST} coins`}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <Text style={styles.detail}>Tip: long-press any message for reactions, replies, pins, and more.</Text>
    </Sheet>
  );
}

function Tool({ icon, label, onPress }: { icon: React.ComponentProps<typeof Ionicons>["name"]; label: string; onPress: () => void }) {
  const styles = useStyles(makeStyles);
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.tool}>
    <Ionicons name={icon} size={18} color={COLORS.textSoft} />
    <Text style={styles.toolText}>{label}</Text>
    <Ionicons name="chevron-forward" size={16} color={COLORS.subtle} />
  </Pressable>;
}

const makeStyles = () => StyleSheet.create({
  person: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12 },
  personText: { flex: 1 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  name: { fontSize: 18, fontWeight: "800", color: COLORS.text, flexShrink: 1 },
  status: { color: COLORS.subtle, fontSize: 12, marginTop: 4 },
  tools: { borderTopWidth: 1, borderBottomWidth: 1, borderColor: COLORS.border, paddingVertical: 4, marginBottom: 15 },
  tool: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12 },
  toolText: { flex: 1, fontSize: 14, fontWeight: "600", color: COLORS.text },
  heading: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 },
  headingText: { color: COLORS.text, fontWeight: "800", fontSize: 15 },
  detail: { fontSize: 12, lineHeight: 18, color: COLORS.subtle, marginBottom: 12 },
  swatches: { gap: 8, paddingVertical: 4, paddingBottom: 15 },
  styleOption: { width: 95, alignItems: "center", gap: 6, paddingVertical: 10, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border },
  selected: { borderColor: COLORS.violet, backgroundColor: COLORS.card },
  swatch: { width: 34, height: 34, borderRadius: 17 },
  styleName: { fontSize: 12, fontWeight: "700", color: COLORS.text },
  price: { fontSize: 10, color: COLORS.subtle },
});
