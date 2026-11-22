import { StyleSheet, Text, View } from "react-native";
import { ViewOnceMark } from "./ViewOnceMark";
import { viewOncePresentation, type ViewOnceKind } from "../../shared/viewOncePresentation";

export function ViewOnceContent({ kind, color, opened, loading, sending }: {
  kind: ViewOnceKind; color: string; opened?: boolean; loading?: boolean; sending?: boolean;
}) {
  const state = viewOncePresentation(kind, { opened, loading, sending });
  return <View style={[styles.row, state.consumed && styles.consumed]}>
    <ViewOnceMark size={22} color={color} opened={state.consumed} />
    <Text style={[styles.label, { color }, state.consumed && styles.opened]}>{state.label}</Text>
  </View>;
}
const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8, minWidth: 128, minHeight: 28, flexShrink: 1 },
  label: { fontSize: 14, fontWeight: "400", flexShrink: 1 },
  consumed: { opacity: 0.65 },
  opened: { fontStyle: "italic" },
});
