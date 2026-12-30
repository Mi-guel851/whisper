import { borderlessPopupStyle } from "@/lib/popupChrome";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import React, { useEffect, useRef } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { Sheet } from "@/components/Sheet";
import { preloadVerificationSheet } from "@/components/lazySheets";
import { prefetchRouteOnPressIn } from "@/lib/routePrefetch";
import { resetBadges } from "@/lib/badges";
import { vibrate } from "@/lib/haptics";
import { detachNotifications } from "@/lib/push";
import { useSessionIdentity } from "@/lib/session";
import { COLORS, FILLS, GLASS, useStyles, withAlpha } from "@/lib/theme";
import type { Profile } from "@/lib/types";

/* The verification state this sheet is told about is the lib's own type —
   re-exported because the profile screen imports it from here. */
import { formatVerifiedUntil, type VerificationStatus } from "@/lib/verification";
export type { VerificationStatus };

/**
 * The account options sheet — the profile tab's "⋯" menu.
 *
 * Pixel port of the web `components/profile/ProfileOptionsSheet.tsx` own-mode,
 * so the hierarchy reads exactly the same on both apps:
 *
 *   - the seven account links (Appearance → Terms of Service), each a flush
 *     row with a 1px hairline *below the full row* (never an inset divider,
 *     never a right chevron — the web rows have neither),
 *   - a 36×36 rounded-10 purple-tinted icon well with a 17px purple glyph,
 *     then a 14/600 label over a 12 muted detail line,
 *   - a hairline gap, then the compact centred Logout pill — red-tinted rim,
 *     frosted fill, 12.5px semibold label with a 13px log-out glyph.
 *
 * No Coin Store banner, no AI/analytics/share shortcuts — those live elsewhere.
 */

type AccountRow = {
  /** The ionicon chosen to read as the web row's lucide glyph. */
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle: string;
  route: Parameters<typeof router.push>[0];
};

/** Web `ACCOUNT_LINKS` — same order, same copy, matching icons. */
const ACCOUNT_ROWS: AccountRow[] = [
  { icon: "settings-outline", title: "Settings", subtitle: "Appearance, privacy and preferences", route: "/settings" },
  { icon: "help-buoy-outline", title: "Contact Support", subtitle: "Get help with your account", route: "/contact-support" },
];

/** The sheet's rows wear the profile's accent — the brand ramp's cyan, mixed
 *  to a well — now that the accent purple is gone from the profile. */
function accentWell(): string {
  return withAlpha(COLORS.cyan, 0.14);
}

/** `var(--hairline)` — the line under every row and above the logout pill. */
function hairline(): string {
  return GLASS.tint === "light" ? "rgba(22,23,44,0.1)" : "rgba(255,255,255,0.1)";
}

/** `color-mix(in srgb, var(--theme-error) 28%, var(--theme-border))`. */
function logoutRim(): string {
  return GLASS.tint === "light" ? "rgba(217,45,32,0.28)" : "rgba(239,68,68,0.28)";
}

/** The pill's frosted fill — a text-tinted falloff over the sheet surface. */
function logoutFill(): [string, string] {
  return GLASS.tint === "light"
    ? ["rgba(22,23,44,0.07)", "rgba(22,23,44,0.02)"]
    : ["rgba(255,255,255,0.08)", "rgba(255,255,255,0.02)"];
}

export function AccountOptionsSheet({
  visible,
  onClose,
  verification = null,
  onOpenVerification,
}: {
  visible: boolean;
  onClose: () => void;
  /** Accepted so ProfileScreen's call site stays unchanged; unused here. */
  profile?: Profile | null;
  /** Drives the verification row's copy: verified / pending / apply. */
  verification?: VerificationStatus | null;
  onAskAi?: () => void;
  /** Opens the verification centre — applying lives there, not in a web view. */
  onOpenVerification?: () => void;
}) {
  const styles = useStyles(makeStyles);
  const { signOut } = useSessionIdentity();
  /* The verification row's three faces. "Verified" is the server's answer
     recomputed against the clock, never a flag taken on trust. */
  const verified = Boolean(verification?.verified);
  const pending = !verified && verification?.latest?.status === "pending";

  /* PARALLEL EXIT + PUSH for routes: the push starts in the same turn as
     the close, so the sheet slides down over the incoming screen instead
     of the tap waiting out the full exit spring before anything moves.
     One navigation per open — the guard resets when the sheet reopens,
     and the rows stop receiving touches once `visible` flips.
     The verification row is the one exception: it opens another sheet,
     and two modal windows must not stack mid-exit, so it still waits for
     onDismiss. Its chunk preloads on press-in instead. */
  const pendingSheet = useRef<(() => void) | null>(null);
  const navigated = useRef(false);
  useEffect(() => {
    if (visible) {
      pendingSheet.current = null;
      navigated.current = false;
    }
  }, [visible]);
  const finishSheet = () => { const action = pendingSheet.current; pendingSheet.current = null; action?.(); };

  const go = (route: Parameters<typeof router.push>[0]) => {
    if (navigated.current) return;
    navigated.current = true;
    vibrate("tap");
    onClose();
    router.push(route);
  };

  const doSignOut = async () => {
    onClose();
    try {
      detachNotifications();
      resetBadges();
    } catch {
      /* Sign-out does not depend on detach. */
    }
    await signOut();
  };

  const confirmSignOut = () => {
    vibrate("warning");
    Alert.alert("Log out of Whisper?", "You can sign back in anytime.", [
      { text: "Cancel", style: "cancel" },
      { text: "Log Out", style: "destructive", onPress: () => void doSignOut() },
    ]);
  };

  return (
    <Sheet
      variant="center"
      visible={visible}
      onClose={onClose}
      onDismiss={finishSheet}
      title="Account options"
      showClose
      scroll
    >
      {/* VERIFICATION — the only row that opens a flow instead of a route.
          Applying for a badge used to be a website-only affordance; on the
          phone it lives in the verification centre, so this row's three faces
          say exactly where the user stands: live badge, under review, or a
          one-tap application. */}
      {onOpenVerification ? (
        <Pressable
          onPressIn={preloadVerificationSheet}
          onPress={() => {
            if (navigated.current) return;
            navigated.current = true;
            vibrate("tap");
            pendingSheet.current = onOpenVerification;
            onClose();
          }}
          style={borderlessPopupStyle(styles.row)}
          android_ripple={{ color: FILLS[1] }}
          accessibilityRole="button"
          accessibilityLabel={
            verified
              ? "Whisper Verified — manage your badge"
              : pending
                ? "Verification pending"
                : "Apply for Whisper verification"
          }
        >
          <View style={borderlessPopupStyle([styles.rowIcon, verified ? styles.rowIconVerified : null])}>
            <Ionicons
              name={verified ? "sparkles" : pending ? "time-outline" : "shield-checkmark-outline"}
              size={17}
              color={verified ? COLORS.success : pending ? COLORS.warning : COLORS.cyan}
            />
          </View>
          <View style={borderlessPopupStyle(styles.rowText)}>
            <Text style={styles.rowTitle} numberOfLines={1}>
              {verified ? "Whisper Verified" : pending ? "Verification pending" : "Get verified"}
            </Text>
            <Text style={styles.rowSubtitle} numberOfLines={1}>
              {verified
                ? `Verified until ${formatVerifiedUntil(verification?.expiresAt)}`
                : pending
                  ? "Whisper Officials are reviewing your application"
                  : "Apply for a badge — reviewed by Whisper Officials"}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={15} color={COLORS.subtle} />
        </Pressable>
      ) : null}

      {/* Every row is flush (p-3 in the web sheet body), with the hairline
          under the full width of the row — the last row included. */}
      <View style={borderlessPopupStyle(styles.list)}>
        {ACCOUNT_ROWS.map((row) => {
          const subtitle = row.subtitle;
          return (
            <Pressable
              key={row.title}
              onPressIn={() => prefetchRouteOnPressIn(row.route as string)}
              onPress={() => go(row.route)}
              style={borderlessPopupStyle(styles.row)}
              android_ripple={{ color: FILLS[1] }}
              accessibilityRole="button"
              accessibilityLabel={row.title}
            >
              <View style={borderlessPopupStyle(styles.rowIcon)}>
                <Ionicons name={row.icon} size={17} color={COLORS.cyan} />
              </View>
              <View style={borderlessPopupStyle(styles.rowText)}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {row.title}
                </Text>
                {subtitle ? (
                  <Text style={styles.rowSubtitle} numberOfLines={1}>
                    {subtitle}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </View>

      {/* mt-4 divider, then the quiet logout — a compact pill contained in a
          frosted chip with a red-tinted rim, never a full-width red slab. */}
      <View style={borderlessPopupStyle(styles.divider)} />

      <View style={borderlessPopupStyle(styles.logoutBlock)}>
        <Pressable
          onPress={confirmSignOut}
          style={borderlessPopupStyle(styles.logoutButton)}
          android_ripple={{ color: logoutRim() }}
          accessibilityRole="button"
          accessibilityLabel="Logout"
        >
          <LinearGradient colors={logoutFill()} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={borderlessPopupStyle(StyleSheet.absoluteFill)} />
          <Ionicons name="log-out-outline" size={13} color={COLORS.danger} />
          <Text style={styles.logoutText}>Logout</Text>
        </Pressable>
      </View>
    </Sheet>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    list: { paddingTop: 4 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14, // web: gap-3.5
      padding: 12, // web: p-3
      borderBottomWidth: 1, // web: border-bottom: 1px solid var(--hairline)
      borderBottomColor: hairline(),
    },
    /* hover:bg-[var(--fill-2)] — the web row's only press response. */
    rowPressed: { backgroundColor: FILLS[1] },
    rowIcon: {
      width: 36, // web: h-9 w-9
      height: 36,
      borderRadius: 10, // web: rounded-[10px]
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
      backgroundColor: accentWell(),
    },
    rowText: { flex: 1, minWidth: 0, gap: 2 },
    rowTitle: { color: COLORS.text, fontSize: 14, fontWeight: "600" },
    rowSubtitle: { color: COLORS.muted, fontSize: 12, fontWeight: "400" },
    /* A live badge tints its well green; the unverified well stays the
       account rows' purple so the list keeps one voice. */
    rowIconVerified: { backgroundColor: "rgba(34,197,94,0.15)" },
    divider: { height: 1, backgroundColor: hairline(), marginTop: 16 }, // web: mt-4 + borderTop
    logoutBlock: {
      alignItems: "center",
      paddingHorizontal: 24, // web: px-6
      paddingTop: 16 + 24, // web wrapper mt-4 + the button's own pt-6
      paddingBottom: 8, // web: pb-2
    },
    logoutButton: {
      overflow: "hidden",
      flexDirection: "row",
      alignItems: "center",
      gap: 8, // web: gap-2
      paddingVertical: 9, // web: 9px 20px
      paddingHorizontal: 20,
      borderRadius: 12, // a small-radius rounded rectangle
      borderWidth: 1,
      borderColor: logoutRim(),
    },
    logoutPressed: { transform: [{ scale: 0.97 }] }, // web: active:scale-[0.97]
    logoutText: {
      color: COLORS.danger, // ≈ color-mix(error 82%, text)
      fontSize: 12.5,
      fontWeight: "600",
      letterSpacing: 0.25, // web: 0.02em
    },
  });
