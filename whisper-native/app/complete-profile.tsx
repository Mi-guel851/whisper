import { PasswordStrength } from "@/components/auth/PasswordStrength";
import { checkPassword } from "@/lib/passwordStrength";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Keyboard, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { CountryPickerSheet } from "@/components/ui/CountryPickerSheet";
import { Screen } from "@/components/Screen";
import { AUTH, AuthBackground, AuthBrand, AuthButton, AuthGlass, GlowInput, PickerField } from "@/components/ui";
import { COUNTRIES, countryNameFromCode, flagFromCode } from "@/lib/countries";
import { grantConsent, hasCurrentConsent } from "@/lib/consent";
import { apiBase } from "@/lib/feed";
import { rememberProfileComplete, validateUsername, USERNAME_MIN } from "@/lib/profile";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { COLORS, GLASS, RADIUS, useStyles } from "@/lib/theme";
import { rawErrorText, safeErrorMessage } from "@/lib/errors";

/**
 * Complete your profile — the native port of the web app's `/complete-profile`.
 *
 * WHY THIS SCREEN EXISTS
 *
 * Email signup stops at a confirmed address: no username, no country, no
 * recovery phrase, no consent row. The database's own trigger blocks messaging
 * until `profile_completed` flips true, and forgot-password can only verify a
 * person whose recovery phrase is set. Both of those happen here, in the same
 * order the web page does them:
 *
 *   Step 1  username (validated the same way, uniqueness checked against the
 *           same query), country + phone number, and the consent tick — which
 *           writes a `consents` row for the current document version through
 *           `record_consent`. The profiles trigger refuses to complete an
 *           account without one, and that is a policy the client must not be
 *           able to talk its way around.
 *   Step 2  the recovery phrase (8+ characters, typed twice on the web's form
 *           as a show-both-fields pair; here it is one field plus an explicit
 *           "I saved it" confirmation, which is the same human check), stored
 *           server-side through `/api/set-recovery-phrase` so the plaintext
 *           never has to survive in the client.
 *
 * The last write is `profiles.profile_completed = true` — the flag the fork on
 * `index` and the auth layout check, so this screen is the only door out.
 *
 * THE MATERIAL
 *
 * This is the first screen after the auth flow, so it keeps the auth flow's
 * material: the rim light travelling around a liquid-glass card, the fields that
 * answer a keystroke, the gradient CTA. It is *not* on the always-dark auth
 * shell — the user is signed in now and the app's own theme applies, which is
 * why the kit's theme-aware pieces (`GlowInput`, `AuthButton`) are used here.
 * `AuthBackground` still paints the edge-to-edge ground behind the form.
 */
export default function CompleteProfile() {
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { session, userId } = useSession();
  const { showToast } = useToast();

  const [step, setStep] = useState<1 | 2>(1);
  const [checking, setChecking] = useState(true);

  const [username, setUsername] = useState("");
  /* No silent default — the user must pick; pricing and payments depend on it. */
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [countryCode, setCountryCode] = useState("");
  const [phone, setPhone] = useState("");
  const [consented, setConsented] = useState(false);
  const [countrySheet, setCountrySheet] = useState(false);
  const [savingStep1, setSavingStep1] = useState(false);

  const [phrase, setPhrase] = useState("");
  const [phraseConfirm, setPhraseConfirm] = useState("");
  const [savedTick, setSavedTick] = useState(false);
  const [savingStep2, setSavingStep2] = useState(false);

  const country = COUNTRIES.find((c) => c.code === countryCode);

  /* Prefill what the account already has: the username picked at signup (the
     same suggestion the web form makes) and a consent row if the native Google
     path already wrote one. */
  useEffect(() => {
    let alive = true;
    (async () => {
      if (!userId) return;
      const { data } = await supabase
        .from("profiles")
        .select("username,country_code,profile_completed")
        .eq("id", userId)
        .maybeSingle();
      if (!alive) return;
      if (!data) {
        /* The read failed or the row is not visible yet. Do not claim anything
           about this account; the form is still the right screen for a signed-in
           session that has not been shown to be complete. */
        setChecking(false);
        return;
      }
      const row = data as {
        username: string | null;
        country_code: string | null;
        profile_completed?: boolean | null;
      };

      /* ALREADY FINISHED. This screen is also where `/index` sends an account
         whose completion it could not verify in time, so it has to be able to
         hand one back: a completed profile belongs in the app, not in a setup
         form. Two writers now keep the local answer in step — see
         `rememberProfileComplete`. */
      if (row.profile_completed === true) {
        void rememberProfileComplete(userId, true);
        router.replace("/(tabs)/feed");
        return;
      }

      /* Confirmed incomplete. Recorded, so the next launch — including an
         offline one, and including the launch after a force-close — cannot
         route this account to the app before the setup is finished. */
      void rememberProfileComplete(userId, false);
      const suggested =
        row.username ||
        "";
      if (suggested) setUsername(suggested);
      if (row.country_code) setCountryCode(row.country_code);
      setConsented(await hasCurrentConsent(userId));
      setChecking(false);
    })();
    return () => {
      alive = false;
    };
  }, [userId]);

  const usernameError = useMemo(() => {
    if (!username) return null;
    return validateUsername(username);
  }, [username]);

  const step1Valid = Boolean(
    username &&
    !usernameError && checkPassword(password).valid && password === confirmPassword &&
    country &&
    phone.trim().length >= 7 &&
    consented
  );

  const phraseValid = phrase.trim().length >= 8;
  const step2Valid = phraseValid && phrase === phraseConfirm && savedTick;

  const saveStep1 = useCallback(async () => {
    if (!userId || !step1Valid || savingStep1) return;
    setSavingStep1(true);
    try {
      /* Uniqueness, the web form's own query — the profiles trigger would also
         reject a duplicate, but a told person beats an errored person. */
      const { data: taken } = await supabase
        .from("profiles")
        .select("id")
        .eq("username", username.trim().toLowerCase())
        .neq("id", userId)
        .maybeSingle();

      if (taken) {
        showToast("That username is taken — try another.", { variant: "error" });
        return;
      }

      const { error: passwordError } = await supabase.auth.updateUser({ password });
      if (passwordError && passwordError.code !== "same_password") { showToast(safeErrorMessage(passwordError, "Couldn't set your password."), { variant: "error" }); return; }
      const { error } = await supabase
        .from("profiles")
        .update({
          username: username.trim().toLowerCase(),
          country: countryNameFromCode(countryCode),
          country_code: countryCode,
          dial_code: country?.dialCode ?? null,
          phone_number: phone.trim(),
        })
        .eq("id", userId);

      if (error) {
        /* `duplicate` is checked on the SERVER's text — that is a decision, not
           copy — and the person is told which of the two failures happened. */
        showToast(
          /duplicate/i.test(rawErrorText(error))
            ? "That username is taken — try another."
            : safeErrorMessage(error, "Couldn't save your details. Try again."),
          { variant: "error" }
        );
        return;
      }

      const ok = await grantConsent();
      if (!ok) {
        showToast("Couldn't record your consent. Try again.", { variant: "error" });
        return;
      }

      setStep(2);
    } catch (error) { showToast(safeErrorMessage(error, "Couldn't save your details. Try again."), { variant: "error" }); } finally {
      setSavingStep1(false);
    }
  }, [password, consented, country?.dialCode, countryCode, phone, savingStep1, showToast, step1Valid, userId, username]);

  const saveStep2 = useCallback(async () => {
    if (!session?.access_token || !userId || !step2Valid || savingStep2) return;
    setSavingStep2(true);
    try {
      const res = await fetch(`${apiBase()}/api/set-recovery-phrase`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ phrase: phrase.trim() }),
      });

      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        showToast(json.error || "Couldn't save your recovery phrase. Try again.", { variant: "error" });
        return;
      }

      const { error } = await supabase
        .from("profiles")
        .update({ profile_completed: true })
        .eq("id", userId);

      if (error) {
        showToast("Couldn't finish setup. Try again.", { variant: "error" });
        return;
      }

      /* The local answer is written BEFORE the navigation, so the redirect
         cannot race a cold relaunch into "unknown" and out to the feed. This is
         the write that was missing. */
      await rememberProfileComplete(userId, true);
      showToast("You're all set", { variant: "success" });
      router.replace("/(tabs)/feed");
    } catch (error) { showToast(safeErrorMessage(error, "Couldn't finish setup. Please try again."), { variant: "error" }); } finally {
      setSavingStep2(false);
    }
  }, [phrase, savingStep2, router, session?.access_token, showToast, step2Valid, userId]);

  if (!userId) {
    return (
      <Screen edges={["top", "left", "right"]} ambient={<AuthBackground />}>
        <View style={styles.signedOut}>
          <AuthBrand compact />
          <Text style={styles.signedOutText}>Sign in to finish setting up your profile.</Text>
          <AuthButton label="Sign in" onPress={() => router.replace("/(auth)/login")} style={styles.signedOutCta} />
        </View>
      </Screen>
    );
  }

  return (
    <AuthGlass>
      <Screen edges={["top", "left", "right"]} ambient={<AuthBackground />}>
        <KeyboardAvoidingView style={styles.flex} behavior="padding">
          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                <AuthBrand compact />
                <Text style={styles.title}>{step === 1 ? "One last step" : "Set a recovery phrase"}</Text>
                <Text style={styles.subtitle}>{step === 1 ? "Choose your username and password to finish your Whisper account." : "Save this phrase somewhere safe. You will need it to recover your account."}</Text>
            <View style={styles.stepsRow}>
              {[1, 2].map((n) => (
                <View key={n} style={[styles.stepDot, n === step && styles.stepDotOn, n < step && styles.stepDotDone]} />
              ))}
              <Text style={styles.stepLabel}>Step {step} of 2</Text>
            </View>


                {step === 1 ? (
                  <View style={styles.cardBody}>
                    <GlowInput
                      label="Username"
                      hideLabel
                      icon="at-outline"
                      value={username}
                      onChangeText={(value) => setUsername(value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
                      placeholder={`at least ${USERNAME_MIN} characters`}
                      autoCapitalize="none"
                      autoComplete="username"
                      maxLength={20}
                      editable={!checking}
                      error={usernameError}
                    />

                    <GlowInput label="Password" hideLabel icon="lock-closed-outline" value={password} onChangeText={setPassword} placeholder="8+ characters, letters and numbers" secureTextEntry autoComplete="new-password" editable={!savingStep1} />
                    <PasswordStrength password={password} />
                    <GlowInput label="Confirm password" hideLabel icon="shield-checkmark-outline" value={confirmPassword} onChangeText={setConfirmPassword} placeholder="Repeat your password" secureTextEntry autoComplete="new-password" editable={!savingStep1} />

                    <PickerField
                      label="Country"
                      leading={countryCode ? flagFromCode(countryCode) : "🌍"}
                      value={country ? country.name : "Select your country"}
                      onPress={() => {
                        /* The username field may still have the keyboard up.
                           Dropping it first means the picker is not competing
                           with a window resize on its first frame. */
                        Keyboard.dismiss();
                        setCountrySheet(true);
                      }}
                    />

                    <GlowInput
                      label="Phone number"
                      hideLabel
                      icon="call-outline"
                      value={phone}
                      onChangeText={(value) => setPhone(value.replace(/[^\d\s+()-]/g, ""))}
                      placeholder={country ? `${country.dialCode} ••• ••• ••••` : "Phone number"}
                      keyboardType="phone-pad"
                      autoComplete="tel"
                    />

                    <Pressable
                      style={styles.consentCard}
                      onPress={() => setConsented((value) => !value)}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: consented }}
                    >
                      <Ionicons name="shield-checkmark-outline" size={24} color={AUTH.link} />
                      <View style={styles.consentCopy}>
                        <Text style={styles.consentTitle}>Privacy & Terms</Text>
                        <Text style={styles.consentText}>
                          I agree to the{" "}
                          <Text
                            style={styles.consentLink}
                            onPress={() => router.push({ pathname: "/legal", params: { slug: "privacy" } })}
                          >
                            Privacy Policy
                          </Text>{" "}
                          and{" "}
                          <Text
                            style={styles.consentLink}
                            onPress={() => router.push({ pathname: "/legal", params: { slug: "terms" } })}
                          >
                            Terms of Service
                          </Text>
                          .
                        </Text>
                      </View>
                      <View style={[styles.consentCheck, consented && styles.consentCheckOn]}>
                        {consented ? <Ionicons name="checkmark" size={16} color="#FFFFFF" /> : null}
                      </View>
                    </Pressable>

                    <AuthButton
                      label="Continue"
                      icon="arrow-forward"
                      loading={savingStep1}
                      disabled={!step1Valid || checking || savingStep1}
                      onPress={() => void saveStep1()}
                      style={styles.cta}
                    />
                  </View>
                ) : (
                  <View style={styles.cardBody}>
                    <View style={styles.phraseNotice}>
                      <Ionicons name="key-outline" size={18} color={COLORS.warning} />
                      <Text style={styles.phraseNoticeText}>
                        Write it down and keep it offline. Anyone with this phrase can recover your
                        account — including you, when the password is gone.
                      </Text>
                    </View>

                    <GlowInput
                      label="Recovery phrase"
                      hideLabel
                      icon="shield-checkmark-outline"
                      value={phrase}
                      onChangeText={setPhrase}
                      placeholder="8+ characters you won't forget"
                      secureTextEntry
                      autoComplete="off"
                    />
                    <GlowInput
                      label="Repeat it"
                      hideLabel
                      icon="shield-checkmark-outline"
                      value={phraseConfirm}
                      onChangeText={setPhraseConfirm}
                      placeholder="Same phrase, again"
                      secureTextEntry
                      autoComplete="off"
                      error={phraseConfirm && phrase !== phraseConfirm ? "The phrases don't match." : null}
                    />

                    <Pressable
                      style={styles.consentCard}
                      onPress={() => setSavedTick((v) => !v)}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: savedTick }}
                    >
                      <Ionicons name="key-outline" size={22} color={AUTH.link} />
                      <Text style={[styles.consentText, styles.consentCopy]}>I&apos;ve saved my phrase somewhere safe.</Text>
                      <View style={[styles.consentCheck, savedTick && styles.consentCheckOn]}>
                        {savedTick ? <Ionicons name="checkmark" size={16} color="#FFFFFF" /> : null}
                      </View>
                    </Pressable>

                    <AuthButton
                      label="Save and finish"
                      icon="checkmark"
                      loading={savingStep2}
                      disabled={!step2Valid || savingStep2}
                      onPress={() => void saveStep2()}
                      style={styles.cta}
                    />
                  </View>
                )}
          </ScrollView>
        </KeyboardAvoidingView>

        {/* THE COUNTRY PICKER — its own component, not the shared Sheet.
            See `components/ui/CountryPickerSheet.tsx` for the four distinct
            reasons the old 198-row scroller could paint a blank screen; the
            short version is that it sized and animated a large list inside a
            transparent modal, and every failure mode rendered zero pixels
            instead of an error. This one has an explicit pixel height, a
            virtualised list, a native fade and a search box. */}
        <CountryPickerSheet
          visible={countrySheet}
          selectedCode={countryCode}
          title="Pick your country"
          onClose={() => setCountrySheet(false)}
          onSelect={(picked) => {
            /* Selection closes the picker immediately — the country is
               already applied to the form by the time the fade starts. */
            setCountryCode(picked.code);
            setCountrySheet(false);
          }}
        />
      </Screen>
    </AuthGlass>
  );
}

const makeStyles = () => {
  const isDark = GLASS.tint === "dark";

  return StyleSheet.create({
    flex: { flex: 1 },
    scroll: { flexGrow: 1, justifyContent: "center", padding: 20, paddingBottom: 48, width: "100%", maxWidth: 488, alignSelf: "center" },

    header: { alignItems: "center", gap: 6, marginTop: 14 },
    mark: {
      width: 54,
      height: 54,
      borderRadius: 27,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: isDark ? "rgba(255,255,255,0.05)" : "rgba(109,63,224,0.08)",
      borderWidth: 1,
      borderColor: isDark ? "rgba(255,255,255,0.09)" : "rgba(22,23,44,0.08)",
    },
    title: { color: COLORS.text, fontSize: 28, lineHeight: 34, fontWeight: "800", textAlign: "center", marginTop: 20, letterSpacing: -0.4 },
    subtitle: {
      color: COLORS.muted,
      fontSize: 13,
      lineHeight: 19,
      textAlign: "center",
      maxWidth: 320,
      marginTop: 4,
    },

    stepsRow: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "center", marginTop: 18 },
    stepDot: { width: 26, height: 4, borderRadius: 2, backgroundColor: isDark ? "rgba(255,255,255,0.12)" : "rgba(22,23,44,0.12)" },
    stepDotDone: { backgroundColor: COLORS.purple, opacity: 0.6 },
    stepDotOn: { backgroundColor: COLORS.cyan, opacity: 1 },
    stepLabel: { color: COLORS.subtle, fontSize: 11, fontWeight: "700", marginLeft: 4 },

    cardBody: { gap: 16, marginTop: 22 },

    consentCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginTop: 2,
      padding: 14,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: "rgba(167,139,250,0.28)",
      backgroundColor: "rgba(139,92,246,0.10)",
    },
    consentCopy: { flex: 1, gap: 2 },
    consentTitle: { color: COLORS.text, fontSize: 15, fontWeight: "700" },
    consentCheck: {
      width: 28,
      height: 28,
      borderRadius: 14,
      borderWidth: 2,
      borderColor: "rgba(167,139,250,0.65)",
      alignItems: "center",
      justifyContent: "center",
    },
    consentCheckOn: { backgroundColor: AUTH.purple, borderColor: "transparent" },
    consentText: { color: COLORS.muted, fontSize: 12.5, lineHeight: 18 },
    consentLink: { color: COLORS.cyan, fontWeight: "800" },

    phraseNotice: {
      flexDirection: "row",
      gap: 9,
      padding: 12,
      borderRadius: RADIUS.md,
      backgroundColor: "rgba(245,158,11,0.10)",
      borderWidth: 1,
      borderColor: "rgba(245,158,11,0.32)",
    },
    phraseNoticeText: { flex: 1, color: COLORS.warning, fontSize: 12, lineHeight: 17 },

    cta: { marginTop: 6 },

    countryRowPressed: { opacity: 0.72 },
    countryRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 11,
      paddingHorizontal: 6,
    },
    countryFlag: { fontSize: 18, width: 30 },
    countryName: { flex: 1, color: COLORS.text, fontSize: 14, fontWeight: "700" },
    countryDial: { color: COLORS.subtle, fontSize: 12.5, fontWeight: "700" },

    signedOut: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 28 },
    signedOutText: { color: COLORS.muted, fontSize: 14, textAlign: "center", lineHeight: 20, marginTop: 8 },
    signedOutCta: { marginTop: 8, maxWidth: 320 },
  });
};

