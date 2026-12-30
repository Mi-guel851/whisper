import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useSignInGate } from "@/components/SignInPrompt";
import { GradientButton } from "@/components/GradientButton";
import { router } from "expo-router";
import { StyleSheet, Text, View } from "react-native";

import { ROUTES } from "@/constants/routes";
import { vibrate } from "@/lib/haptics";
import { COLORS, useStyles } from "@/lib/theme";

/**
 * THE RIGHT RAIL — the card the dashboard stacks beside its centre column,
 * ported for a phone (where it simply joins the one column, in the web's own
 * order):
 *
 *   `DashboardRightRail`  the Premium card — and, since the redesign, nothing
 *   else: the web rail dropped its people card, and the "People you may know"
 *   rail up the page owns suggestions now.
 *
 * The card keeps the web's fixed dark-ink shell: the upgrade pitch reads the
 * same in both themes, exactly as the site's does.
 */

/* ---------------------------------------------------------------------------
 * WHISPER PREMIUM
 * ------------------------------------------------------------------------ */

/** The upgrade card: crown tile, pitch, one gradient button through to /premium. */
export function AppHomePremium() {
  const styles = useStyles(makeStyles);
  const { gate, prompt } = useSignInGate();

  return (
    <View style={styles.premium}>
      <View style={styles.premiumHead}>
        <View style={styles.crown}>
          <Ionicons name="diamond-outline" size={20} color="#f0abfc" />
        </View>
        <View style={styles.premiumCopy}>
          <Text style={styles.premiumTitle}>Whisper Premium</Text>
          <Text style={styles.premiumBody}>Get more coins, images, and expressive ways to connect.</Text>
        </View>
      </View>
      <GradientButton
        label="Explore Premium"
        iconRight="arrow-forward"
        size="md"
        onPress={() => gate("To see Whisper Premium", () => {
          vibrate("tap");
          router.push(ROUTES.PREMIUM);
        })}
        style={styles.premiumCta}
      />
      {prompt}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    premium: {
      borderRadius: 22,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.card,
      padding: 16,
    },
    premiumHead: { flexDirection: "row", alignItems: "center", gap: 12 },
    crown: {
      width: 44,
      height: 44,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255, 255, 255, 0.08)",
    },
    premiumCopy: { flex: 1, minWidth: 0 },
    premiumTitle: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
    premiumBody: { marginTop: 4, color: COLORS.muted, fontSize: 12, lineHeight: 17 },
    premiumCta: { marginTop: 14 },
  });
