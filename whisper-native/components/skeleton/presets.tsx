import React from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";

import ChatDoodleBackground from "@/components/ChatDoodleBackground";
import { chatListSkeletonShapes, feedSkeletonShapes } from "@/lib/skiaFinesse";
import { RADIUS } from "@/lib/theme";

import { SkiaSkeleton } from "./SkiaSkeleton";

import {
  SkeletonAvatar,
  SkeletonBox,
  SkeletonButton,
  SkeletonCard,
  SkeletonImage,
  SkeletonList,
  SkeletonPulseProvider,
  SkeletonRegion,
  SkeletonScreen,
  SkeletonText,
} from "./primitives";

/**
 * LAYOUT-MATCHED SKELETONS.
 *
 * Every preset mirrors the metrics of the real surface it stands in for -
 * avatar sizes, row heights, card padding, bubble widths, action-row geometry -
 * so the swap from placeholder to content never shifts the page. Each preset
 * owns ONE pulse provider: twelve cards on a screen share a single animation.
 */

/* ---------------------------------------------------------------- feed --- */

function FeedCardSkeleton({ media = false }: { media?: boolean }) {
  return (
    <SkeletonCard>
      <View style={row}>
        <SkeletonAvatar size={44} />
        <View style={grow}>
          <SkeletonBox width="52%" height={13} radius={6.5} strong />
          <SkeletonBox width="30%" height={10} radius={5} style={mt4} />
        </View>
      </View>
      <SkeletonText lines={media ? 2 : 3} lineHeight={12} gap={8} style={mt12} />
      {media ? <SkeletonImage height={168} style={mt12} /> : null}
      <View style={[row, mt12, { gap: 26 }]}>
        <SkeletonBox width={34} height={14} radius={7} />
        <SkeletonBox width={34} height={14} radius={7} />
        <SkeletonBox width={34} height={14} radius={7} />
        <SkeletonBox width={20} height={14} radius={7} style={growRight} />
      </View>
    </SkeletonCard>
  );
}

export function PublicFeedSkeleton({ count = 3 }: { count?: number }) {
  /* Phase C: one Skia canvas + travelling sheen for the whole feed loading
     state; the pulse cards below are the reduced-motion / no-Skia fallback
     with identical geometry. */
  return (
    <SkiaSkeleton
      pad={16}
      build={(width) => feedSkeletonShapes(count, width)}
      fallback={
        <SkeletonRegion gap={12}>
          <SkeletonList count={count} gap={12} renderRow={(i) => <FeedCardSkeleton key={i} media={i === 1} />} />
        </SkeletonRegion>
      }
    />
  );
}

/** Appended at the list footer while the next page is in flight. */
export function FeedPageSkeleton() {
  return (
    <SkeletonPulseProvider>
      <View style={{ gap: 12, paddingTop: 12 }}>
        <FeedCardSkeleton />
      </View>
    </SkeletonPulseProvider>
  );
}

/* -------------------------------------------------------------- drawer --- */

export function FeedDrawerSkeleton() {
  return (
    <SkeletonPulseProvider>
      <View style={{ gap: 18, padding: 18 }}>
        <View style={row}>
          <SkeletonAvatar size={56} />
          <View style={grow}>
            <SkeletonBox width="62%" height={14} radius={7} strong />
            <SkeletonBox width="44%" height={11} radius={5.5} style={mt4} />
          </View>
        </View>
        <SkeletonList
          count={6}
          gap={6}
          renderRow={(i) => (
            <View key={i} style={[row, { height: 44, gap: 12 }]}>
              <SkeletonBox width={22} height={22} radius={7} tint />
              <SkeletonBox width={i % 3 === 0 ? "58%" : "46%"} height={12} radius={6} />
            </View>
          )}
        />
        <SkeletonBox width="100%" height={1} radius={0.5} />
        <View style={[row, { gap: 12 }]}>
          <SkeletonBox width={22} height={22} radius={7} tint />
          <SkeletonBox width="40%" height={12} radius={6} />
          <SkeletonBox width={26} height={18} radius={9} strong style={growRight} />
        </View>
      </View>
    </SkeletonPulseProvider>
  );
}

/**
 * The drawer's identity head ONLY (task 34). The whole-panel
 * `FeedDrawerSkeleton` used to replace every row while the account fetched —
 * the shell, the question and the six destinations are local and must never
 * wait on the network. This placeholder covers just the genuinely-dynamic
 * head: avatar, name, handle.
 */
export function FeedDrawerHeadSkeleton() {
  return (
    <SkeletonPulseProvider>
      <View style={{ gap: 8, paddingBottom: 16 }}>
        <View style={row}>
          <SkeletonAvatar size={48} />
          <View style={grow}>
            <SkeletonBox width="58%" height={14} radius={7} strong />
            <SkeletonBox width="38%" height={11} radius={5.5} style={mt4} />
          </View>
        </View>
      </View>
    </SkeletonPulseProvider>
  );
}

/* --------------------------------------------------------------- inbox --- */

export function ChatListSkeleton({ count = 8 }: { count?: number }) {
  /* Phase C: one Skia canvas + travelling sheen for the whole inbox loading
     state; the pulse rows are the reduced-motion / no-Skia fallback. */
  return (
    <SkiaSkeleton
      pad={14}
      build={(width) => chatListSkeletonShapes(count, width)}
      fallback={
    <SkeletonRegion gap={4} pad={14}>
      <SkeletonList
        count={count}
        gap={6}
        renderRow={(i) => (
          <View key={i} style={[row, { paddingVertical: 10, gap: 12 }]}>
            <SkeletonAvatar size={52} />
            <View style={grow}>
              <View style={row}>
                <SkeletonBox width="46%" height={13} radius={6.5} strong />
                <SkeletonBox width={30} height={9} radius={4.5} style={growRight} />
              </View>
              <SkeletonBox width={i % 3 === 0 ? "78%" : "62%"} height={11} radius={5.5} style={mt4} />
            </View>
            {i % 4 === 1 ? <SkeletonBox width={20} height={20} radius={10} tint /> : null}
          </View>
        )}
      />
    </SkeletonRegion>
      }
    />
  );
}

/* -------------------------------------------------------- conversation --- */

const BUBBLES: { out: boolean; width: string; lines: number }[] = [
  { out: false, width: "72%", lines: 2 },
  { out: true, width: "58%", lines: 1 },
  { out: false, width: "64%", lines: 3 },
  { out: true, width: "46%", lines: 2 },
  { out: false, width: "54%", lines: 1 },
];

/**
 * Inline bubble rows for a list that is already on screen — the conversation
 * footer's initial and older-history placeholders. Same bubble widths and
 * rhythm as the full-screen `ConversationSkeleton`, without its canvas: the
 * rows stand in the message column where the real bubbles settle.
 */
export function ChatBubbleRowsSkeleton({ count = 3, label }: { count?: number; label?: string }) {
  return (
    <SkeletonPulseProvider>
      <View style={{ gap: 10, paddingVertical: 12, width: "100%" }} accessibilityLabel={label}>
        {BUBBLES.slice(0, count).map((b, i) => (
          <View key={i} style={{ alignSelf: b.out ? "flex-end" : "flex-start", width: b.width } as ViewStyle}>
            <SkeletonCard pad={12} radius={18}>
              <SkeletonText lines={b.lines} widths={["96%", "84%", "62%"]} lineHeight={11} gap={7} />
              <SkeletonBox width={30} height={8} radius={4} style={[mt4, { alignSelf: "flex-end" }]} />
            </SkeletonCard>
          </View>
        ))}
      </View>
    </SkeletonPulseProvider>
  );
}

export function ConversationSkeleton() {
  return (
    <View style={StyleSheet.absoluteFill}>
      <ChatDoodleBackground />
      <SkeletonPulseProvider>
        <View style={{ flex: 1, justifyContent: "flex-end", gap: 10, padding: 16 }}>
          {BUBBLES.map((b, i) => (
            <View key={i} style={{ alignSelf: b.out ? "flex-end" : "flex-start", width: b.width } as ViewStyle}>
              <SkeletonCard pad={12} radius={18}>
                <SkeletonText lines={b.lines} widths={["96%", "84%", "62%"]} lineHeight={11} gap={7} />
                <SkeletonBox width={30} height={8} radius={4} style={[mt4, { alignSelf: "flex-end" }]} />
              </SkeletonCard>
            </View>
          ))}
        </View>
      </SkeletonPulseProvider>
    </View>
  );
}

/* ------------------------------------------------------------- profiles --- */

export function ProfileSkeleton({ cover = true }: { cover?: boolean }) {
  return (
    <SkeletonPulseProvider>
      <View style={{ flex: 1 }}>
        {cover ? <SkeletonBox width="100%" height={104} radius={0} tint /> : null}
        <View style={{ padding: 16, gap: 14 }}>
          <View style={row}>
            <SkeletonAvatar size={84} style={cover ? { marginTop: -46 } : null} />
            <View style={[grow, ml12]}>
              <SkeletonBox width="58%" height={17} radius={8.5} strong />
              <SkeletonBox width="36%" height={11} radius={5.5} style={mt4} />
            </View>
          </View>
          <SkeletonText lines={2} widths={["88%", "64%"]} lineHeight={12} />
          <View style={[row, { gap: 10 }]}>
            <SkeletonButton width={104} height={38} radius={12} />
            <SkeletonButton width={104} height={38} radius={12} />
            <SkeletonBox width={38} height={38} radius={12} style={growRight} />
          </View>
          <View style={[row, { gap: 10 }]}>
            <SkeletonBox width="32%" height={52} radius={RADIUS.lg} />
            <SkeletonBox width="32%" height={52} radius={RADIUS.lg} />
            <SkeletonBox width="32%" height={52} radius={RADIUS.lg} />
          </View>
        </View>
        <View style={{ paddingHorizontal: 16, gap: 12 }}>
          <FeedCardSkeleton />
          <FeedCardSkeleton />
        </View>
      </View>
    </SkeletonPulseProvider>
  );
}

export function PublicProfileSkeleton() {
  return <ProfileSkeleton cover={false} />;
}

/* -------------------------------------------------------------- hubs etc --- */

export function FriendsSkeleton({ count = 5 }: { count?: number }) {
  return (
    <SkeletonRegion gap={10}>
      <SkeletonBox width="44%" height={15} radius={7.5} strong />
      <SkeletonList
        count={count}
        gap={10}
        renderRow={(i) => (
          <SkeletonCard key={i}>
            <View style={row}>
              <SkeletonAvatar size={48} />
              <View style={grow}>
                <SkeletonBox width="50%" height={13} radius={6.5} strong />
                <SkeletonBox width="70%" height={10} radius={5} style={mt4} />
              </View>
              <SkeletonButton width={76} height={32} radius={10} />
            </View>
          </SkeletonCard>
        )}
      />
    </SkeletonRegion>
  );
}

/** Horizontal match-rail placeholder: the rail's own person-card metrics. */
export function DiscoverRailSkeleton({ count = 4 }: { count?: number }) {
  return (
    <SkeletonPulseProvider>
      <View style={{ flexDirection: "row", gap: 10 }}>
        {Array.from({ length: count }, (_, i) => (
          <View key={i} style={{ width: 132, gap: 8, alignItems: "center", paddingVertical: 12 }}>
            <SkeletonAvatar size={64} />
            <SkeletonBox width="70%" height={12} radius={6} strong />
            <SkeletonBox width="46%" height={10} radius={5} />
          </View>
        ))}
      </View>
    </SkeletonPulseProvider>
  );
}

export function DiscoverSkeleton() {
  return (
    <SkeletonRegion gap={12}>
      <View style={[row, { gap: 8 }]}>
        <SkeletonBox width={72} height={30} radius={15} strong />
        <SkeletonBox width={84} height={30} radius={15} />
        <SkeletonBox width={64} height={30} radius={15} />
        <SkeletonBox width={70} height={30} radius={15} />
      </View>
      <FeedCardSkeleton />
      <FeedCardSkeleton media />
    </SkeletonRegion>
  );
}

export function NotificationsSkeleton({ count = 6 }: { count?: number }) {
  return (
    <SkeletonRegion gap={8}>
      <SkeletonList
        count={count}
        gap={8}
        renderRow={(i) => (
          <SkeletonCard key={i} pad={12}>
            <View style={row}>
              <SkeletonAvatar size={40} />
              <View style={grow}>
                <SkeletonBox width={i % 2 ? "66%" : "74%"} height={12} radius={6} />
                <SkeletonBox width="38%" height={10} radius={5} style={mt4} />
              </View>
            </View>
          </SkeletonCard>
        )}
      />
    </SkeletonRegion>
  );
}

export function CommentsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <SkeletonPulseProvider>
      <View style={{ gap: 14, padding: 16 }}>
        <SkeletonList
          count={count}
          gap={14}
          renderRow={(i) => (
            <View key={i} style={row}>
              <SkeletonAvatar size={34} />
              <View style={[grow, ml12]}>
                <SkeletonBox width="40%" height={11} radius={5.5} strong />
                <SkeletonBox width={i % 2 ? "86%" : "72%"} height={11} radius={5.5} style={mt4} />
              </View>
            </View>
          )}
        />
      </View>
    </SkeletonPulseProvider>
  );
}

export function CoinsStoreSkeleton() {
  return (
    <SkeletonRegion gap={14}>
      <SkeletonCard pad={16}>
        <SkeletonBox width="34%" height={12} radius={6} />
        <SkeletonBox width="46%" height={30} radius={10} strong style={mt12} />
        <View style={[row, mt12, { gap: 10 }]}>
          <SkeletonButton width={120} height={40} radius={12} />
          <SkeletonButton width={120} height={40} radius={12} />
        </View>
      </SkeletonCard>
      <SkeletonList
        count={4}
        gap={10}
        renderRow={(i) => (
          <SkeletonCard key={i}>
            <View style={row}>
              <View style={grow}>
                <SkeletonBox width="42%" height={12} radius={6} />
                <SkeletonBox width="30%" height={22} radius={8} strong style={mt4} />
                <SkeletonBox width="52%" height={10} radius={5} style={mt4} />
              </View>
              <SkeletonButton width={64} height={34} radius={10} />
            </View>
          </SkeletonCard>
        )}
      />
    </SkeletonRegion>
  );
}

export function CoinHistorySkeleton({ count = 6 }: { count?: number }) {
  return (
    <SkeletonRegion gap={8}>
      <SkeletonList
        count={count}
        gap={8}
        renderRow={(i) => (
          <SkeletonCard key={i} pad={12}>
            <View style={row}>
              <SkeletonBox width={36} height={36} radius={12} tint />
              <View style={grow}>
                <SkeletonBox width="48%" height={12} radius={6} strong />
                <SkeletonBox width="30%" height={10} radius={5} style={mt4} />
              </View>
              <SkeletonBox width={44} height={14} radius={7} />
            </View>
          </SkeletonCard>
        )}
      />
    </SkeletonRegion>
  );
}

export function AnalyticsSkeleton() {
  return (
    <SkeletonRegion gap={12}>
      <View style={[row, { gap: 10 }]}>
        <SkeletonBox width="48%" height={72} radius={RADIUS.lg} />
        <SkeletonBox width="48%" height={72} radius={RADIUS.lg} />
      </View>
      <SkeletonBox width="100%" height={220} radius={RADIUS.xl} />
      <SkeletonBox width="100%" height={150} radius={RADIUS.xl} />
    </SkeletonRegion>
  );
}

export function GamesSkeleton() {
  return (
    <SkeletonRegion gap={12}>
      <SkeletonCard pad={16}>
        <SkeletonBox width="56%" height={16} radius={8} strong />
        <SkeletonText lines={2} lineHeight={11} style={mt12} />
        <SkeletonButton width={132} height={40} radius={12} style={mt12} />
      </SkeletonCard>
      <SkeletonCard pad={16}>
        <SkeletonBox width="48%" height={16} radius={8} strong />
        <SkeletonBox width="80%" height={11} radius={5.5} style={mt12} />
      </SkeletonCard>
    </SkeletonRegion>
  );
}

export function SettingsSkeleton() {
  return (
    <SkeletonRegion gap={10}>
      <SkeletonCard pad={14}>
        <View style={row}>
          <SkeletonAvatar size={52} />
          <View style={grow}>
            <SkeletonBox width="46%" height={14} radius={7} strong />
            <SkeletonBox width="60%" height={11} radius={5.5} style={mt4} />
          </View>
        </View>
      </SkeletonCard>
      {[5, 4].map((rows, g) => (
        <SkeletonCard key={g} pad={6}>
          <SkeletonList
            count={rows}
            gap={0}
            renderRow={(i) => (
              <View key={i} style={[row, { height: 46, paddingHorizontal: 10 }]}>
                <SkeletonBox width={20} height={20} radius={6} tint />
                <SkeletonBox width={i % 2 ? "44%" : "56%"} height={12} radius={6} style={ml12} />
              </View>
            )}
          />
        </SkeletonCard>
      ))}
    </SkeletonRegion>
  );
}

export function SearchResultsSkeleton({ count = 5 }: { count?: number }) {
  return (
    <SkeletonRegion gap={6}>
      <SkeletonList
        count={count}
        gap={6}
        renderRow={(i) => (
          <View key={i} style={[row, { paddingVertical: 10, gap: 12 }]}>
            <SkeletonAvatar size={44} />
            <View style={grow}>
              <SkeletonBox width="44%" height={13} radius={6.5} strong />
              <SkeletonBox width="68%" height={10} radius={5} style={mt4} />
            </View>
          </View>
        )}
      />
    </SkeletonRegion>
  );
}

export function ActivityLogSkeleton({ count = 4 }: { count?: number }) {
  return (
    <SkeletonRegion gap={10}>
      <SkeletonList
        count={count}
        gap={10}
        renderRow={(i) => (
          <SkeletonCard key={i}>
            <View style={row}>
              <SkeletonBox width={38} height={38} radius={12} tint />
              <View style={grow}>
                <SkeletonBox width="52%" height={13} radius={6.5} strong />
                <SkeletonBox width="70%" height={10} radius={5} style={mt4} />
                <SkeletonBox width="40%" height={9} radius={4.5} style={mt4} />
              </View>
            </View>
          </SkeletonCard>
        )}
      />
    </SkeletonRegion>
  );
}

export function WhisperDetailSkeleton() {
  return (
    <SkeletonPulseProvider>
      <View style={{ padding: 16, gap: 12 }}>
        <FeedCardSkeleton media />
        <CommentsSkeletonInline />
      </View>
    </SkeletonPulseProvider>
  );
}

function CommentsSkeletonInline() {
  return (
    <View style={{ gap: 12 }}>
      <SkeletonBox width="30%" height={13} radius={6.5} strong />
      <CommentsSkeleton />
    </View>
  );
}

/** Sheet/modal body while its payload is in flight. */
export function ModalContentSkeleton() {
  return (
    <SkeletonPulseProvider>
      <View style={{ gap: 14, padding: 18 }}>
        <SkeletonBox width="52%" height={15} radius={7.5} strong />
        <SkeletonText lines={3} lineHeight={12} />
        <SkeletonButton width="100%" height={44} radius={14} />
      </View>
    </SkeletonPulseProvider>
  );
}

/* ------------------------------------------------------------ helpers --- */

const row: ViewStyle = { flexDirection: "row", alignItems: "center" };
const grow: ViewStyle = { flex: 1, minWidth: 0 };
const growRight: ViewStyle = { marginLeft: "auto" };
const ml12: ViewStyle = { marginLeft: 12 };
const mt4: ViewStyle = { marginTop: 4 };
const mt12: ViewStyle = { marginTop: 12 };
