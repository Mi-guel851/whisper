import { PopupTextInput } from "@/components/PopupTextInput";
import { cancelAnimation } from "react-native-reanimated";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions, type ViewToken } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import {
  loadEmojiCategories,
  peekEmojiCategories,
  readRecentEmojis,
  searchEmojis,
  type EmojiCategory,
  type EmojiEntry,
} from "@/lib/emoji/index";
import { FittedEmoji } from "@/components/ui/FittedEmoji";
import { emojiFrame, emojiSafeLineHeight } from "@/lib/emojiFit";
import { flattenSections, sectionRowType, type SectionRow } from "@/lib/sectionRows";
import { CHAT, COLORS, GLASS, useStyles } from "@/lib/theme";

/**
 * The emoji tab of the chat composer — a one-for-one port of the web repo's
 * `components/chat/EmojiPanel.tsx`: full Unicode set in CLDR categories,
 * search, recently-used first, and a category strip along the bottom, drawn
 * from the device's own emoji font.
 *
 * The web version renders ~1,900 buttons and leans on `content-visibility`
 * to stay cheap; the equivalent here is a recycling list over pre-chunked
 * rows, sticky section headers included. Category tracking is the list's
 * first viewable row, the equivalent of the web's IntersectionObserver with a
 * huge bottom margin.
 *
 * WHY FLASHLIST AND A FLATTENED ROW MODEL
 *
 * `SectionList` is a `FlatList` with a wrapper component that re-slices its
 * data on every section change. FlashList 2 has no `sections` prop, so the
 * headings become rows of their own (`lib/sectionRows.ts`) and each recycled
 * cell is either a heading or a grid row. That is the whole migration: the
 * recycle pool stays uniform, and the sticky heading is drawn by the row
 * renderer with `stickyHeaderIndices` instead of by `renderSectionHeader`.
 */

const RECENT_ID = "recent";
/** Design size of one picker glyph at font scale 1. The live cell grows with
 *  the system font and is what the column count is divided by, so a larger
 *  face means fewer columns — never a clipped one. */
const GLYPH = 28;
const TILE_CAP = 64;
const RECENT_CAP = 40;
/** Horizontal padding of the grid (styles.gridPad). */
const GRID_PAD_X = 12;

type Section = {
  key: string;
  title: string;
  icon: string;
  /** Rows of the grid, each `cols` wide. */
  data: EmojiEntry[][];
};

type GridRow = SectionRow<EmojiEntry[], Section>;

function chunk(entries: EmojiEntry[], size: number): EmojiEntry[][] {
  const rows: EmojiEntry[][] = [];
  for (let index = 0; index < entries.length; index += size) {
    rows.push(entries.slice(index, index + size));
  }
  return rows;
}

function hexSoft(hex: string, alpha: number): string {
  const value = hex.replace("#", "");
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

export default function EmojiPanel({ onPick }: { onPick: (emoji: string) => void }) {
  const styles = useStyles(makeStyles);
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const [categories, setCategories] = useState<EmojiCategory[] | null>(peekEmojiCategories);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [query, setQuery] = useState("");
  const [recents, setRecents] = useState<string[]>([]);
  const [activeCategory, setActiveCategory] = useState<string>(RECENT_ID);
  const [layout, setLayout] = useState({ width: 0, height: 0 });
  const listRef = useRef<FlashListRef<GridRow> | null>(null);
  const pendingJumpRef = useRef<number | null>(null);

  /* The web reads recents from localStorage in a lazy initializer; storage
     here is asynchronous, so the first paint still mounts "Recently used"
     the moment the values land, before the user can scroll past them. */
  useEffect(() => {
    let cancelled = false;
    setLoadFailed(false);
    loadEmojiCategories()
      .then((data) => {
        if (!cancelled) setCategories(data);
      })
      .catch(() => {
        /* A refused dataset used to leave the panel on its bouncing dots
           forever — indistinguishable from "still loading", which reads as
           "the emoji section is empty". Fail loud, with a retry. */
        if (!cancelled) setLoadFailed(true);
      });
    void readRecentEmojis().then((values) => {
      if (!cancelled) setRecents(values);
    });
    return () => {
      cancelled = true;
    };
  }, [reloadNonce]);

  /* How many cells fit — the web's `auto-fill, minmax(40px, 1fr)`, with the
     cell grown to the font scale so a larger face still lands whole. */
  /* The grid's own width is the panel minus `gridPad`'s horizontal padding —
     measuring the outer frame and dividing that is what used to leave the
     rows short of (or past) the right edge. */
  /* `layout.width || windowWidth`: if the outer frame has not reported yet
     (first paint on some Android layouts), the window width keeps the grid
     columned instead of rendering an empty panel. */
  const gridWidth = Math.max(0, (layout.width || windowWidth) - GRID_PAD_X * 2);
  const tile = emojiFrame(GLYPH, fontScale, TILE_CAP).box;
  const cols = gridWidth > 0 ? Math.max(1, Math.floor(gridWidth / tile)) : 0;

  const hits = useMemo(
    () => (categories && query.trim() ? searchEmojis(categories, query) : null),
    [categories, query]
  );
  const hitRows = useMemo(() => (hits && cols > 0 ? chunk(hits, cols) : []), [hits, cols]);

  const sections = useMemo<Section[]>(() => {
    if (!categories || cols === 0) return [];
    const output: Section[] = [];
    if (recents.length > 0) {
      output.push({
        key: RECENT_ID,
        title: "Recently used",
        icon: "🕘",
        data: chunk(recents.map((glyph) => [glyph, glyph] as EmojiEntry), cols),
      });
    }
    for (const category of categories) {
      output.push({
        key: category.id,
        title: category.label,
        icon: category.icon,
        data: chunk(category.emojis, cols),
      });
    }
    return output;
  }, [categories, cols, recents]);

  /* The flattened model FlashList renders: a heading row per category (its
     key doubles as the strip's target) and a grid row per chunk. */
  const rows = useMemo(
    () => flattenSections<EmojiEntry[], Section>(sections, (row) => row.map((entry) => entry[0]).join(""), (section) => `head:${section.key}`),
    [sections],
  );
  /* A sticky heading is a row index, not a prop: the first row of every
     section sticks, which is what `stickySectionHeadersEnabled` used to do. */
  const stickyIndices = useMemo(
    () => rows.reduce<number[]>((all, row, index) => (row.kind === "header" ? [...all, index] : all), []),
    [rows],
  );

  const pick = useCallback((emoji: string) => {
    onPick(emoji);
    /* Local echo so the Recents row updates without a re-read — the web's
       own `setRecents` line. The caller pushes it through AsyncStorage. */
    setRecents((prev) => [emoji, ...prev.filter((entry) => entry !== emoji)].slice(0, RECENT_CAP));
  }, [onPick]);

  /* The strip jumps to a category's HEADING row. With the sections flattened
     there is no `scrollToLocation`, so the target is the row index the heading
     already has — one lookup, no estimated jump and no settle timer. */
  function jumpTo(key: string) {
    setActiveCategory(key);
    const index = rows.findIndex((row) => row.kind === "header" && row.section.key === key);
    if (index < 0) return;
    pendingJumpRef.current = index;
    listRef.current?.scrollToIndex({ index, animated: false });
  }

  /* First fully-visible row owns the strip's active indicator. */
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 1 }).current;
  /* The first visible row names the active category. A heading row carries its
     section directly; a grid row carries none, so the last heading seen above
     it wins — tracked here because a recycled list reports only what is on
     screen, while `activeCategory` already holds the previous answer. */
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken<GridRow>[] }) => {
    const first = viewableItems.find((token) => token.isViewable && token.item?.kind === "header");
    const key = first?.item?.kind === "header" ? first.item.section.key : undefined;
    if (key) setActiveCategory(key);
  }).current;

  if (!categories) {
    if (loadFailed) {
      return (
        <View style={styles.failed} accessibilityLabel="Emoji failed to load">
          <Text style={styles.empty}>Emojis couldn't be loaded.</Text>
          <Pressable
            onPress={() => setReloadNonce((current) => current + 1)}
            accessibilityRole="button"
            accessibilityLabel="Retry loading emojis"
            style={styles.retry}
          >
            <Text style={styles.retryLabel}>Try again</Text>
          </Pressable>
        </View>
      );
    }
    return (
      <View style={styles.loading} accessibilityLabel="Loading emojis">
        {[0, 1, 2].map((index) => (
          <LoadingDot key={index} delay={index * 100} />
        ))}
      </View>
    );
  }

  return (
    <View
      style={styles.wrap}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setLayout((current) => (current.width === width && current.height === height ? current : { width, height }));
      }}
    >
      {/* Search — web: a `.chat-field` pill above the grid. */}
      <View style={styles.searchWrap}>
        <View style={styles.searchField}>
          <Ionicons name="search" size={15} color={CHAT.meta} />
          <PopupTextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search emoji"
            placeholderTextColor={CHAT.meta}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardAppearance={GLASS.tint === "light" ? "light" : "dark"}
            accessibilityLabel="Search emoji"
            style={styles.searchInput}
          />
          {query ? (
            <Pressable
              onPress={() => setQuery("")}
              accessibilityRole="button"
              accessibilityLabel="Clear emoji search"
              style={styles.searchClear}
              hitSlop={6}
            >
              <Ionicons name="close" size={13} color={CHAT.meta} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {hits ? (
        <FlashList
          drawDistance={250}
          data={hitRows}
          keyExtractor={(row, index) => `${index}-${row.map((entry) => entry[0]).join("")}`}
          contentContainerStyle={styles.gridPad}
          keyboardShouldPersistTaps="always"
          renderItem={({ item }) => <EmojiRow entries={item} cols={cols} tile={tile} fontScale={fontScale} onPick={pick} />}
          ListEmptyComponent={
            <Text style={styles.empty}>No emoji found for “{query.trim()}”</Text>
          }
        />
      ) : (
        <View style={styles.main}>
          <FlashList
            ref={listRef}
            data={rows}
            getItemType={sectionRowType}
            stickyHeaderIndices={stickyIndices}
            keyExtractor={(row) => row.key}
            onViewableItemsChanged={onViewableItemsChanged}
            viewabilityConfig={viewabilityConfig}
            /* Rows are pre-chunked to `cols` cells, so a recycled cell is one
               grid row whatever the window size — no measurement pass. */
            drawDistance={250}
            contentContainerStyle={styles.gridPad}
            keyboardShouldPersistTaps="always"
            renderItem={({ item: row }) =>
              row.kind === "header"
                ? <Text style={styles.sectionTitle}>{row.section.title}</Text>
                : <EmojiRow entries={row.item} cols={cols} tile={tile} fontScale={fontScale} onPick={pick} />}
          />

          {/* Category strip — web: the border-t row under the grid. */}
          <View style={styles.strip}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.stripContent}
              bounces={false}
            >
              {sections.map((section) => (
                <CategoryTab
                  key={section.key}
                  icon={section.icon}
                  label={section.title}
                  active={activeCategory === section.key}
                  onPress={() => jumpTo(section.key)}
                />
              ))}
            </ScrollView>
          </View>
        </View>
      )}
    </View>
  );
}

function CategoryTab({
  icon,
  label,
  active,
  onPress,
}: {
  icon: string;
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  const tabStyles = useStyles(makeTabStyles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={[tabStyles.tab, active && tabStyles.tabActive, !active && tabStyles.tabIdle]}
    >
      <FittedEmoji emoji={icon} size={18} maxBox={32} />
    </Pressable>
  );
}

/** One grid row — memoised so scrolling past ~1,900 tiles does not re-render
    them, the same economy the web buys with content-visibility. */
const EmojiRow = memo(function EmojiRow({
  entries,
  cols,
  tile,
  fontScale,
  onPick,
}: {
  entries: EmojiEntry[];
  cols: number;
  tile: number;
  fontScale: number;
  onPick: (emoji: string) => void;
}) {
  if (!Array.isArray(entries)) return null;
  /* Every tile is `flex: 1` of a full-width row, so the grid always spans the
     panel edge to edge. A short last row is padded with empty cells so its
     tiles keep the same width as the rows above instead of stretching. The
     glyph Text is the whole cell: a shrink-wrapped emoji is clipped to its
     advance width, which is the cut face on a large font or a dense screen. */
  const fillers = Math.max(0, cols - entries.length);
  const frame = emojiFrame(GLYPH, fontScale, tile);
  return (
    <View style={stylesRow.row}>
      {entries.map(([emoji, name], index) => (
        <Pressable
          key={`${emoji}-${index}`}
          springEnabled={false}
          onPress={() => onPick(emoji)}
          accessibilityRole="button"
          accessibilityLabel={name}
          android_ripple={{ color: "rgba(127,127,127,0.18)", borderless: true, radius: tile / 2 }}
          style={[stylesRow.tile, { height: tile }]}
        >
          <Text
            style={[stylesRow.glyph, { width: frame.box, height: frame.box, fontSize: frame.fontSize, lineHeight: frame.lineHeight }]}
            allowFontScaling={false}
          >
            {emoji}
          </Text>
        </Pressable>
      ))}
      {Array.from({ length: fillers }).map((_, index) => (
        <View key={`fill-${index}`} style={stylesRow.tile} />
      ))}
    </View>
  );
});

/** The web's three `animate-bounce` dots, staggered 100ms apart. */
function LoadingDot({ delay }: { delay: number }) {
  const translateY = useSharedValue(0);
  useEffect(() => {
    translateY.value = withDelay(
      delay,
      withRepeat(
        withTiming(-6, { duration: 300, easing: Easing.out(Easing.quad) }),
        -1,
        true
      )
    );
  
return () => { cancelAnimation(translateY); };
}, [delay, translateY]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: translateY.value }] }));
  return <Animated.View style={[stylesDot.dot, style]} />;
}

const stylesRow = StyleSheet.create({
  row: { flexDirection: "row", width: "100%" },
  tile: {
    flex: 1,
    minWidth: 0,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
  },
  glyph: {
    textAlign: "center",
    textAlignVertical: "center",
    fontFamily: Platform.OS === "android" ? "sans-serif" : undefined,
    includeFontPadding: false,
  },
});

/* A factory: `COLORS.purple` is rebound per palette, so a sheet built at import
   froze the accent of the first theme. */
const makeTabStyles = () => StyleSheet.create({
  tab: {
    minHeight: 36,
    minWidth: 36,
    borderRadius: 18,
    paddingHorizontal: 8,
    paddingVertical: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  /* Web `.media-tab-active`: 16% purple fill inside a 30% purple ring. */
  tabActive: {
    backgroundColor: hexSoft(COLORS.purple, 0.16),
    borderWidth: 1,
    borderColor: hexSoft(COLORS.purple, 0.3),
  },
  tabIdle: { opacity: 0.55 },
});

const stylesDot = StyleSheet.create({
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: CHAT.meta,
  },
});

const makeStyles = () =>
  StyleSheet.create({
    wrap: { flex: 1, minHeight: 0 },
    main: { flex: 1, minHeight: 0 },
    loading: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
    failed: { flex: 1, alignItems: "center", justifyContent: "center" },
    retry: {
      marginTop: 10,
      paddingHorizontal: 16,
      paddingVertical: 7,
      borderRadius: 999,
      backgroundColor: hexSoft(COLORS.purple, 0.16),
      borderWidth: 1,
      borderColor: hexSoft(COLORS.purple, 0.3),
    },
    retryLabel: { color: COLORS.purple, fontSize: 12, fontWeight: "700" },

    searchWrap: { paddingHorizontal: 12, paddingTop: 8 },
    searchField: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 6,
      backgroundColor: CHAT.field,
      borderWidth: 1,
      borderColor: CHAT.chromeBorder,
    },
    searchInput: { flex: 1, minWidth: 0, color: CHAT.bubbleText, fontSize: 14, lineHeight: emojiSafeLineHeight(14), paddingVertical: 2, includeFontPadding: false },
    searchClear: {
      width: 24,
      height: 24,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
    },

    gridPad: { paddingHorizontal: GRID_PAD_X, paddingBottom: 12, paddingTop: 8 },
    sectionTitle: {
      /* Web: `chat-meta ... sticky top-0 bg-[var(--chat-chrome)] py-1.5
         text-[11px] font-bold uppercase tracking-wider`. The opaque chrome
         background is what lets the sticky header cover the rows beneath. */
      color: CHAT.meta,
      backgroundColor: CHAT.chrome,
      paddingVertical: 6,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 0.9,
      textTransform: "uppercase",
    },
    empty: {
      color: CHAT.meta,
      marginTop: 32,
      textAlign: "center",
      fontSize: 14,
    },

    strip: {
      flexShrink: 0,
      borderTopWidth: 1,
      borderTopColor: CHAT.chromeBorder,
      paddingHorizontal: 8,
      paddingVertical: 4,
    },
    stripContent: { flexDirection: "row", alignItems: "center", gap: 2 },
  });

