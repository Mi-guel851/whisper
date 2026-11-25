import { borderlessPopupStyle } from "@/lib/popupChrome";
import { Platform, StyleSheet, Text, View } from "react-native";
import QRCode from "react-native-qrcode-svg";

import { Sheet } from "@/components/Sheet";
import { COLORS, GLASS, useStyles } from "@/lib/theme";

/**
 * THE QR HALF OF THE HERO'S ACTION ROW.
 *
 * A bottom sheet with one job: show the scannable form of the user's own
 * Whisper link. The code is generated locally from the real share URL
 * (`react-native-qrcode-svg`, pure JS over `react-native-svg` — no network,
 * no third-party QR service), while the caption repeats the vanity path so a
 * human reading the screen gets the same string the camera will decode.
 */
export function QRCodeSheet({
  visible,
  onClose,
  link,
  displayPath,
}: {
  visible: boolean;
  onClose: () => void;
  link: string | null;
  displayPath: string | null;
}) {
  const styles = useStyles(makeStyles);
  const dark = GLASS.tint === "dark";

  return (
    <Sheet visible={visible} onClose={onClose} title="Your QR code" subtitle="Point a camera here to open your Whisper link.">
      <View style={borderlessPopupStyle(styles.body)}>
        <View style={borderlessPopupStyle([styles.plate, dark && styles.plateDark])}>
          {link ? (
            <QRCode
              value={link}
              size={180}
              backgroundColor="#ffffff"
              color="#120722"
            />
          ) : (
            <View style={borderlessPopupStyle(styles.placeholder)} />
          )}
        </View>
        {displayPath ? <Text style={styles.path}>{displayPath}</Text> : null}
      </View>
    </Sheet>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    body: { alignItems: "center", paddingTop: 4, paddingBottom: 8, gap: 12 },
    plate: { padding: 14, borderRadius: 18, backgroundColor: "#ffffff" },
    plateDark: { borderWidth: 1, borderColor: COLORS.border },
    placeholder: { width: 180, height: 180 },
    path: {
      color: COLORS.muted,
      fontSize: 12,
      fontWeight: "600",
      fontFamily: Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" }),
    },
  });
