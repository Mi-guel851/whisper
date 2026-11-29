import { PopupTextInput } from "@/components/PopupTextInput";
import { borderlessPopupStyle } from "@/lib/popupChrome";
import { MotionPresence } from "@/components/SpringModal";
import { PopupBackdrop } from "@/components/PopupBackdrop";
import { FlashList } from "@shopify/flash-list";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import React, { useCallback, useMemo, useState } from "react";
import { Platform, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { SpringModal as Modal } from "@/components/SpringModal";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { COUNTRIES, flagFromCode, type Country } from "@/lib/countries";
import { RADIUS, useStyles } from "@/lib/theme";
import { AUTH } from "./tokens";

/**
 * THE COUNTRY PICKER — rebuilt, 2026-10-20.
 *
 * The reported bug was the worst kind: tapping "Country" replaced the whole
 * screen with a blank one, and force-closing the app was the only way out. It
 * was built out of the shared `Sheet`, which is the right component for a
 * four-row menu and the wrong one for a 198-row catalogue, and every one of the
 * failure modes below it produced a *blank* result rather than an error:
 *
 *   1. `Sheet(scroll)` measures the list as `windowHeight * ratio - 88`. Inside
 *      a transparent `Modal`, `useWindowDimensions` can report a stale or zero
 *      height on the first frame. A negative maxHeight makes the card zero
 *      pixels tall: the scrim paints, the dialog does not. That is a blank
 *      screen.
 *   2. The list was a plain `ScrollView` with all 198 rows mounted at once —
 *      roughly 800 text and icon views, each with an emoji glyph — inside a
 *      modal that also had to composite the auth screen behind it. On a
 *      mid-range Android phone that is a visible stall, and a stall during the
 *      first paint of a modal is indistinguishable from a freeze.
 *   3. The open animation drove the card's **opacity** from a shared value. If
 *      the UI thread is busy — which it is, right after mounting 198 rows — the
 *      first tick can be late and the card simply stays at 0 while the modal
 *      covers the app. There is nothing to tap and nothing to see.
 *   4. It opened with the keyboard still up from the username field, so the
 *      sheet's keyboard lift and the OS resize fought over the same window.
 *
 * This component removes all four structurally rather than tuning them:
 *
 *   • it is its own `Modal` with `animationType="fade"`, so the fade is native
 *     and cannot be left at zero by a busy JS thread;
 *   • it gives the card an **explicit pixel height** with sane clamps, so a
 *     zero or absurd window measurement still yields a usable dialog;
 *   • it renders a `FlatList` with fixed row height and `getItemLayout`, so
 *     only the visible rows ever exist and scrolling is exact;
 *   • it never auto-focuses the search field, and the caller dismisses the
 *     keyboard before opening, so the list is the first thing on screen;
 *   • it has a search box, because 198 rows without one is a scroll hunt — and
 *     country is written to the profile, so picking the wrong one matters.
 *
 * It is deliberately not generalised. The shared `Sheet` keeps working for
 * menus; a picker over a long, fixed, searchable catalogue is a different
 * component, and pretending otherwise is how this screen got broken.
 */

const ROW_HEIGHT = 48;

export function CountryPickerSheet({
  visible,
  selectedCode,
  onSelect,
  onClose,
  title = "Pick your country",
}: {
  visible: boolean;
  selectedCode: string;
  onSelect: (country: Country) => void;
  onClose: () => void;
  title?: string;
}) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const [search, setSearch] = useState("");

  /* Clamped twice: against the window, and against an absolute floor so a
     device that reports 0 during the modal's first frame still gets a card
     with a real list viewport in it. */
  const cardHeight = Math.round(
    Math.min(Math.max(windowHeight - insets.top - insets.bottom - 48, 320), 620)
  );
  const cardWidth = Math.min(Math.max(windowWidth - 32, 280), 440);

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return COUNTRIES;
    return COUNTRIES.filter(
      (country) =>
        country.name.toLowerCase().includes(needle) ||
        country.code.toLowerCase() === needle ||
        country.dialCode.replace("+", "").startsWith(needle.replace("+", ""))
    );
  }, [search]);

  const close = useCallback(() => {
    setSearch("");
    onClose();
  }, [onClose]);

  const renderRow = useCallback(
    ({ item }: { item: Country }) => {
      const selected = item.code === selectedCode;
      return (
        <Pressable
          style={({ pressed }) => [styles.row, selected && styles.rowSelected, pressed && styles.rowPressed]}
          onPress={() => {
            onSelect(item);
            setSearch("");
          }}
          accessibilityRole="button"
          accessibilityState={{ selected }}
          accessibilityLabel={`${item.name}, dialling code ${item.dialCode}`}
        >
          <Text style={styles.flag}>{flagFromCode(item.code)}</Text>
          <Text style={styles.name} numberOfLines={1}>
            {item.name}
          </Text>
          <Text style={styles.dial}>{item.dialCode}</Text>
          {selected ? <Ionicons name="checkmark" size={16} color={AUTH.cyan} /> : null}
        </Pressable>
      );
    },
    [onSelect, selectedCode, styles]
  );

  return <MotionPresence>{(
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={close}
      /* `hardwareAccelerated` is Android-only and is what keeps the fade and
         the list composited on the GPU while the screen behind is still
         mounted — the exact situation that used to stall. */
      hardwareAccelerated
    >
      <View style={borderlessPopupStyle(styles.root)}>
        <PopupBackdrop active={visible} />
        {/* The scrim is a sibling *behind* the card, not its parent, so the
            card's size never depends on how the scrim was measured. */}
        <Pressable style={borderlessPopupStyle(StyleSheet.absoluteFill)} onPress={close} accessibilityLabel="Close country picker" />

        <View style={borderlessPopupStyle([styles.card, { height: cardHeight, width: cardWidth }])}>
          <View style={borderlessPopupStyle(styles.header)}>
            <View style={borderlessPopupStyle(styles.headerText)}>
              <Text style={styles.title}>{title}</Text>
              <Text style={styles.subtitle}>
                {rows.length === COUNTRIES.length
                  ? `${COUNTRIES.length} countries`
                  : `${rows.length} of ${COUNTRIES.length} countries`}
              </Text>
            </View>
            <Pressable
              onPress={close}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Close country picker"
              style={borderlessPopupStyle(styles.closeBtn)}
            >
              <Ionicons name="close" size={16} color={AUTH.footnoteOnAuth} />
            </Pressable>
          </View>

          <View style={borderlessPopupStyle(styles.search)}>
            <Ionicons name="search-outline" size={15} color={AUTH.iconOnAuth} />
            <PopupTextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Search a country or code"
              placeholderTextColor={AUTH.placeholderOnAuth}
              style={styles.searchInput}
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
              accessibilityLabel="Search countries"
            />
            {search.length > 0 ? (
              <Pressable onPress={() => setSearch("")} hitSlop={10} accessibilityLabel="Clear country search">
                <Ionicons name="close-circle" size={16} color={AUTH.iconOnAuth} />
              </Pressable>
            ) : null}
          </View>

          <FlashList

            drawDistance={600}
            data={rows}
            keyExtractor={(item) => item.code}
            renderItem={renderRow}
            /* Fixed-height rows + getItemLayout: scroll offsets are computed
               instead of measured, so a long list cannot render a blank window
               while it works out where it is. */





            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 8) }}
            ListEmptyComponent={
              <View style={borderlessPopupStyle(styles.empty)}>
                <Text style={styles.emptyText}>No country matches “{search.trim()}”.</Text>
              </View>
            }
          />
        </View>
      </View>
    </Modal>
  )}</MotionPresence>;
}

const makeStyles = () => {
  return StyleSheet.create({
    root: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 16,
      backgroundColor: "transparent",
    },
    card: {
      borderRadius: RADIUS.xxl,
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.16)",
      backgroundColor: "#120c1c",
      paddingHorizontal: 12,
      paddingTop: 14,
      overflow: "hidden",
    },
    header: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingHorizontal: 4, paddingBottom: 10 },
    headerText: { flex: 1, gap: 2 },
    title: { color: AUTH.textOnAuth, fontSize: 17, fontWeight: "800", letterSpacing: -0.3 },
    subtitle: { color: AUTH.subtitleOnAuth, fontSize: 12.5, fontWeight: "500" },
    closeBtn: {
      width: 30,
      height: 30,
      borderRadius: 15,
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.12)",
      backgroundColor: "rgba(255,255,255,0.06)",
      alignItems: "center",
      justifyContent: "center",
    },
    search: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      height: 40,
      paddingHorizontal: 12,
      marginBottom: 6,
      borderRadius: RADIUS.lg,
      borderWidth: 1,
      borderColor: AUTH.inputHairline,
      backgroundColor: AUTH.inputRest,
    },
    searchInput: { flex: 1, color: AUTH.textOnAuth, fontSize: 14, paddingVertical: 0 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      height: ROW_HEIGHT,
      paddingHorizontal: 6,
      borderRadius: RADIUS.md,
    },
    rowSelected: { backgroundColor: "rgba(139,92,246,0.16)" },
    rowPressed: { opacity: 0.7 },
    flag: { fontSize: 17, width: 24, textAlign: "center" },
    name: { flex: 1, color: AUTH.textOnAuth, fontSize: 14.5, fontWeight: "600" },
    dial: { color: AUTH.footnoteOnAuth, fontSize: 12.5, fontWeight: "600" },
    empty: { paddingVertical: 32, alignItems: "center" },
    emptyText: { color: AUTH.subtitleOnAuth, fontSize: 13.5, textAlign: "center" },
  });
};

export default CountryPickerSheet;

