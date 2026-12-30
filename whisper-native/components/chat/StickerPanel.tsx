import { FlashList } from "@shopify/flash-list";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { Image } from "expo-image";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View, type ImageSourcePropType, type ImageStyle, type StyleProp } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { LoadingImage } from "@/components/LoadingImage";
import {
  STICKER_PACKS,
  readRecentStickers,
  stickerDefForUrl,
  stickerSource,
  type StickerDef,
} from "@/lib/chatMedia";
import { readStickerFavorites } from "@/lib/stickerFavorites";
import { CHAT, COLORS, useStyles } from "@/lib/theme";

/**
 * The sticker tab — a port of the web repo's `components/chat/StickerPanel.tsx`:
 * Whisper's own bundled Ghost packs plus a Recents pack, behind a compact
 * horizontally-swipeable pack strip. One pack is on screen at a time.
 */

const RECENT_PACK = "__recent__";
/* The WhatsApp-style starred tray: stickers the reader favourited from any
   thread, rendered first-class in the picker. */
const FAVORITES_PACK = "__favorites__";
const COLS = 4;

function StickerArtwork({ source, style }: { source: ImageSourcePropType; style: StyleProp<ImageStyle> }) {
  const uri = typeof source === "object" && !Array.isArray(source) ? source.uri : undefined;
  return uri ? <LoadingImage uri={uri} style={style} contentFit="contain" cachePolicy="memory-disk" /> : <Image source={source} style={style} contentFit="contain" cachePolicy="memory-disk" recyclingKey={typeof source === "number" ? String(source) : undefined} />;
}

function hexSoft(hex: string, alpha: number): string {
  const value = hex.replace("#", "");
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

export default function StickerPanel({
  onPick,
  sending,
}: {
  onPick: (sticker: StickerDef) => void;
  /** URLs currently sending; other sticker buttons stay live. */
  sending: ReadonlySet<string>;
}) {
  const styles = useStyles(makeStyles);
  const [recents, setRecents] = useState<string[]>([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [activePack, setActivePack] = useState<string>(STICKER_PACKS[0].id);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    let alive = true;
    void readRecentStickers().then((values) => {
      if (!alive) return;
      setRecents(values);
      /* Like the web's lazy initializer: open on Recents when there are any,
         unless the user already picked a pack in the meantime. */
      if (values.length > 0) setActivePack((current) => (touched ? current : RECENT_PACK));
    });
    void readStickerFavorites().then((values) => {
      if (alive) setFavorites(values);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pack = STICKER_PACKS.find((p) => p.id === activePack) ?? STICKER_PACKS[0];
  const showingRecents = activePack === RECENT_PACK && recents.length > 0;
  const showingFavorites = activePack === FAVORITES_PACK && favorites.length > 0;
  const stickers = useMemo<StickerDef[]>(
    () =>
      showingRecents
        ? recents.map(stickerDefForUrl)
        : showingFavorites
          ? favorites.map(stickerDefForUrl)
          : pack.stickers,
    [pack, recents, favorites, showingRecents, showingFavorites]
  );

  function choosePack(id: string) {
    setTouched(true);
    setActivePack(id);
  }

  function pick(sticker: StickerDef) {
    onPick(sticker);
    setRecents((prev) => [sticker.url, ...prev.filter((url) => url !== sticker.url)].slice(0, 24));
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.strip}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.stripContent}
          keyboardShouldPersistTaps="always"
        >
          {recents.length > 0 ? (
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: activePack === RECENT_PACK }}
              accessibilityLabel="Recent stickers"
              onPress={() => choosePack(RECENT_PACK)}
              style={[styles.packTab, activePack === RECENT_PACK ? styles.packTabActive : styles.packTabIdle]}
            >
              <Ionicons name="time-outline" size={19} color={CHAT.bubbleText} />
            </Pressable>
          ) : null}
          {favorites.length > 0 ? (
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: activePack === FAVORITES_PACK }}
              accessibilityLabel="Favourite stickers"
              onPress={() => choosePack(FAVORITES_PACK)}
              style={[styles.packTab, activePack === FAVORITES_PACK ? styles.packTabActive : styles.packTabIdle]}
            >
              <Ionicons name="heart" size={19} color={CHAT.bubbleText} />
            </Pressable>
          ) : null}
          {STICKER_PACKS.map((p) => {
            const source = stickerSource(p.icon);
            return (
              <Pressable
                key={p.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: activePack === p.id }}
                accessibilityLabel={`${p.name} sticker pack`}
                onPress={() => choosePack(p.id)}
                style={[styles.packTab, activePack === p.id ? styles.packTabActive : styles.packTabIdle]}
              >
                {source ? <StickerArtwork source={source} style={styles.packIcon} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <Text style={styles.title}>
        {showingRecents ? "Recent" : showingFavorites ? "Favourites" : pack.name}
      </Text>

      <FlashList

        drawDistance={340}
        key={activePack}
        data={stickers}
        numColumns={COLS}
        keyExtractor={(item, index) => `${item?.id ?? "sticker"}-${index}`}
        contentContainerStyle={styles.grid}
        keyboardShouldPersistTaps="always"
        renderItem={({ item }) => {
          const source = stickerSource(item.url);
          const isSending = sending.has(item.url);
          return (
            <Pressable
              onPress={() => pick(item)}
              disabled={isSending}
              accessibilityRole="button"
              accessibilityLabel={`Send sticker: ${item.name}`}
              android_ripple={{ color: "rgba(127,127,127,0.18)", borderless: false }}
              style={styles.cell}
            >
              {source ? <StickerArtwork source={source} style={styles.sticker} /> : null}
              {isSending ? (
                <View style={styles.sendingVeil}>
                  <ActivityIndicator color="#fff" />
                </View>
              ) : null}
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    wrap: { flex: 1, minHeight: 0 },
    strip: { flexShrink: 0, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 4 },
    stripContent: { flexDirection: "row", alignItems: "center", gap: 4 },
    packTab: {
      width: 40,
      height: 40,
      borderRadius: 12,
      padding: 4,
      alignItems: "center",
      justifyContent: "center",
    },
    packTabActive: {
      backgroundColor: hexSoft(COLORS.purple, 0.16),
      borderWidth: 1,
      borderColor: hexSoft(COLORS.purple, 0.3),
    },
    packTabIdle: { opacity: 0.55 },
    packIcon: { width: "100%", height: "100%" },
    title: {
      color: CHAT.meta,
      paddingHorizontal: 16,
      paddingBottom: 4,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 0.9,
      textTransform: "uppercase",
    },
    grid: { paddingHorizontal: 12, paddingBottom: 12 },
    cell: {
      flex: 1 / COLS,
      aspectRatio: 1,
      padding: 6,
      borderRadius: 12,
      overflow: "hidden",
    },
    sticker: { width: "100%", height: "100%" },
    sendingVeil: {
      ...StyleSheet.absoluteFill,
      borderRadius: 12,
      backgroundColor: "rgba(0,0,0,0.4)",
      alignItems: "center",
      justifyContent: "center",
    },
  });

