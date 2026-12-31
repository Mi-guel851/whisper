import { useCallback, useEffect, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";

import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { SheetRow } from "@/components/Sheet";
import { Toggle } from "@/components/Toggle";
import {
  APP_LOCK_TIMEOUTS,
  biometricLabel,
  biometricUnavailableReason,
  canEnableAppLock,
  type BiometricCapability,
} from "@/lib/appLockCore";
import {
  disableAppLock,
  enableAppLock,
  promptBiometricUnlock,
  readBiometricCapability,
  setAppLockTimeout,
  useAppLock,
} from "@/lib/appLock";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { COLORS, useStyles } from "@/lib/theme";
import { useToast } from "@/lib/toast";

/**
 * Settings → Privacy & security: the biometric app lock.
 *
 * The toggle only turns ON after a successful biometric prompt, and only
 * turns OFF after one too — a borrowed unlocked phone must not be able to
 * quietly disarm the owner's lock. When the device cannot do biometrics
 * (no hardware, nothing enrolled, or a binary without the native module)
 * the row stays visible, disabled, and says exactly what to do about it.
 */
export function BiometricLockSettings() {
  const styles = useStyles(makeStyles);
  const { userId } = useSession();
  const { showToast } = useToast();
  const { setting } = useAppLock();
  const [capability, setCapability] = useState<BiometricCapability | null>(null);
  const [busy, setBusy] = useState(false);

  const refreshCapability = useCallback(() => {
    void readBiometricCapability().then(setCapability);
  }, []);

  useEffect(() => {
    refreshCapability();
  }, [refreshCapability]);

  const enabled = setting.enabled && setting.ownerId === userId;
  const label = capability ? biometricLabel(capability, Platform.OS) : "Biometric unlock";
  const unavailableReason = capability
    ? biometricUnavailableReason(capability, Platform.OS)
    : null;
  /* An already-enabled lock can always be managed (the prompt falls back
     to the device credential even if biometrics were removed); a disabled
     one can only be enabled when a prompt can actually succeed. */
  const toggleDisabled =
    busy || !userId || capability === null || (!enabled && !canEnableAppLock(capability));

  const flip = useCallback(
    async (next: boolean) => {
      if (!userId || busy) return;
      setBusy(true);
      try {
        const result = await promptBiometricUnlock(
          next ? "Turn on biometric unlock" : "Turn off biometric unlock",
        );
        if (!result.unlocked) {
          if (result.message) showToast(result.message, { variant: "error" });
          refreshCapability();
          return;
        }
        if (next) {
          enableAppLock(userId, setting.timeout);
          vibrate("success");
          showToast(`${label} lock is on. Whisper will ask when you come back.`, {
            variant: "subtle",
          });
        } else {
          disableAppLock();
          showToast("Biometric lock is off.", { variant: "subtle" });
        }
      } finally {
        setBusy(false);
      }
    },
    [busy, label, refreshCapability, setting.timeout, showToast, userId],
  );

  return (
    <View>
      <View style={styles.row}>
        <View style={styles.icon}>
          <Ionicons
            name={label === "Face ID" || label === "Face unlock" ? "scan-outline" : "finger-print-outline"}
            size={17}
            color={COLORS.cyan}
          />
        </View>
        <View style={styles.text}>
          <Text style={styles.label}>{label === "Biometric unlock" ? label : `${label} unlock`}</Text>
          <Text style={styles.detail}>
            {unavailableReason ??
              "Lock Whisper when you leave. Your device PIN, pattern or password always works as a backup."}
          </Text>
        </View>
        <Toggle value={enabled} disabled={toggleDisabled} onChange={(next) => void flip(next)} />
      </View>

      {enabled ? (
        <>
          <Text style={styles.groupLabel}>Require unlock</Text>
          {APP_LOCK_TIMEOUTS.map((option) => (
            <SheetRow
              key={option.id}
              icon={setting.timeout === option.id ? "checkmark-circle" : "ellipse-outline"}
              label={option.label}
              showChevron={false}
              onPress={() => {
                if (setting.timeout === option.id) return;
                setAppLockTimeout(option.id);
                vibrate("select");
              }}
            />
          ))}
          <Text style={styles.note}>
            While the lock is on, Whisper also hides its content in the recent-apps
            preview and blocks screenshots. Signing out turns the lock off for the
            next account on this phone.
          </Text>
        </>
      ) : null}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 10,
    },
    icon: {
      width: 32,
      height: 32,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: COLORS.cyanSoft,
    },
    text: { flex: 1, gap: 2 },
    label: { color: COLORS.text, fontSize: 15, fontWeight: "600" },
    detail: { color: COLORS.muted, fontSize: 12.5, lineHeight: 17 },
    groupLabel: {
      color: COLORS.subtle,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 0.6,
      textTransform: "uppercase",
      marginTop: 10,
      marginBottom: 2,
    },
    note: {
      color: COLORS.muted,
      fontSize: 12.5,
      lineHeight: 17,
      paddingVertical: 8,
    },
  });
