import { PasswordStrength } from "@/components/auth/PasswordStrength";
import { checkPassword } from "@/lib/passwordStrength";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Keyboard, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { Spinner } from "@/components/Spinner";
import { CountryPickerSheet } from "@/components/ui/CountryPickerSheet";
import { Screen } from "@/components/Screen";
import { AUTH, AuthBackground, AuthBrand, AuthButton, AuthGlass, AuthHeading, GlowInput } from "@/components/ui";
import { AuthIcon } from "@/components/ui/AuthIcons";
import { COUNTRIES, countryNameFromCode, flagFromCode } from "@/lib/countries";
import { grantConsent, hasCurrentConsent } from "@/lib/consent";
import { apiBase } from "@/lib/feed";
import { rememberProfileComplete, validateUsername } from "@/lib/profile";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { useStyles } from "@/lib/theme";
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
 *   Step 2  the recovery phrase (8+ characters, one field, plus the same
 *           "I saved it" confirmation the web form uses), stored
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

  const phraseValid = phrase.trim().length >= 8;
  const step2Valid = phraseValid && savedTick;

  const saveStep1 = useCallback(async () => {
    if (!userId || savingStep1) return;
    if (!consented) {
      showToast("Please accept the Privacy Policy and Terms to continue.", { variant: "warning" });
      return;
    }
    if (usernameError || !username) {
      showToast(usernameError || "Username must be 3-20 characters: letters, numbers, underscores only.", { variant: "warning" });
      return;
    }
    if (!checkPassword(password).valid) {
      showToast("Use at least 8 characters with both letters and numbers.", { variant: "warning" });
      return;
    }
    if (password !== confirmPassword) {
      showToast("Passwords don't match.", { variant: "warning" });
      return;
    }
    if (!country) {
      showToast("Please select your country.", { variant: "warning" });
      return;
    }
    if (phone.trim().length < 4) {
      showToast("Please enter a valid phone number.", { variant: "warning" });
      return;
    }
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
  }, [confirmPassword, password, consented, country, countryCode, phone, savingStep1, showToast, userId, username, usernameError]);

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
      <AuthGlass>
      <Screen edges={["top", "left", "right"]} padded={false} ambient={<AuthBackground />}>
        <View style={styles.signedOut}>
          <AuthBrand compact />
          <Text style={styles.signedOutText}>Sign in to finish setting up your profile.</Text>
          <AuthButton label="Sign in" onPress={() => router.replace("/(auth)/login")} style={styles.signedOutCta} />
        </View>
      </Screen>
      </AuthGlass>
    );
  }

  if (checking) {
    return (
      <AuthGlass>
        <Screen edges={["top", "left", "right"]} padded={false} ambient={<AuthBackground />}>
          <View style={styles.signedOut}>
            <Spinner size="small" color="rgba(255,255,255,0.7)" />
            <Text style={styles.signedOutText}>Loading...</Text>
          </View>
        </Screen>
      </AuthGlass>
    );
  }

  return (
    <AuthGlass>
      <Screen edges={["top", "left", "right"]} padded={false} ambient={<AuthBackground />}>
        <KeyboardAvoidingView style={styles.flex} behavior="padding">
          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                <AuthBrand compact />
                <AuthHeading
                  title={step === 1 ? "One last step" : "Set a recovery phrase"}
                  subtitle={step === 1
                    ? "Pick a username, set a password, and tell us where you're based so payments land in the right currency."
                    : "Whisper doesn't use email to reset passwords, so this phrase is the only way back into your account. Store it somewhere safe."}
                  size={AUTH.titleSizeLarge}
                  align="center"
                />

                {step === 1 ? (
                  <View style={styles.cardBody}>
                    <GlowInput
                      label="Username"
                      hideLabel
                      icon="at-outline"
                      value={username}
                      onChangeText={(value) => setUsername(value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
                      placeholder="yourname"
                      autoCapitalize="none"
                      autoComplete="username"
                      maxLength={20}
                      editable={!savingStep1}
                      error={usernameError}
                    />

                    <GlowInput label="Password" hideLabel icon="lock-closed-outline" value={password} onChangeText={setPassword} placeholder="8+ characters, letters and numbers" secureTextEntry autoComplete="new-password" editable={!savingStep1} />
                    <PasswordStrength password={password} />
                    <GlowInput label="Confirm password" hideLabel icon="lock-closed-outline" value={confirmPassword} onChangeText={setConfirmPassword} placeholder="Repeat your password" secureTextEntry autoComplete="new-password" editable={!savingStep1} />

                    <View style={styles.phoneCard}>
                      <Text style={styles.phoneLabel}>Country</Text>
                      <Pressable
                        style={styles.phonePill}
                        accessibilityRole="button"
                        accessibilityLabel={country ? `Country: ${country.name}` : "Select your country"}
                        onPress={() => {
                          Keyboard.dismiss();
                          setCountrySheet(true);
                        }}
                      >
                        {countryCode ? <Text style={styles.phoneFlag}>{flagFromCode(countryCode)}</Text> : null}
                        <Text style={[styles.phoneValue, !country && styles.phonePlaceholder]} numberOfLines={1}>
                          {country ? country.name : "Select your country"}
                        </Text>
                        <AuthIcon name="chevron-down" size={16} color="rgba(156,163,175,0.9)" />
                      </Pressable>
                      <Text style={[styles.phoneLabel, styles.phoneLabelGap]}>Phone number</Text>
                      <View style={styles.phonePill}>
                        <Text style={styles.dial}>{country ? country.dialCode : "+…"}</Text>
                        <View style={styles.dialRule} />
                        <TextInput
                          value={phone}
                          onChangeText={(value) => setPhone(value.replace(/[^\d]/g, ""))}
                          placeholder="801 234 5678"
                          placeholderTextColor="rgba(156,163,175,0.8)"
                          keyboardType="phone-pad"
                          autoComplete="tel"
                          style={styles.phoneInput}
                        />
                      </View>
                    </View>

                    <Pressable
                      style={styles.consentCard}
                      onPress={() => setConsented((value) => !value)}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: consented }}
                    >
                      <AuthIcon name="shield-check" size={26} color={AUTH.link} />
                      <View style={styles.consentCopy}>
                        <Text style={styles.consentTitle}>Privacy & Terms</Text>
                        <Text style={styles.consentText}>
                          I agree to Whisper&apos;s{" "}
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
                            Terms
                          </Text>
                          .
                        </Text>
                      </View>
                      <View style={[styles.consentCheck, consented && styles.consentCheckOn]}>
                        {consented ? <AuthIcon name="check" size={16} color="#FFFFFF" strokeWidth={3} /> : null}
                      </View>
                    </Pressable>

                    <AuthButton
                      label="Continue"
                      icon="arrow-forward"
                      loading={savingStep1}
                      disabled={savingStep1 || !consented || !countryCode || !checkPassword(password).valid}
                      onPress={() => void saveStep1()}
                      style={styles.cta}
                    />
                  </View>
                ) : (
                  <View style={styles.cardBody}>
                    <GlowInput
                      label="Recovery phrase"
                      hideLabel
                      value={phrase}
                      onChangeText={setPhrase}
                      placeholder="e.g. purple-ghost-echoes-42"
                      autoComplete="off"
                      editable={!savingStep2}
                    />

                    <Text style={styles.note}>
                      If you lose this phrase, no one — including us — can recover your account.
                    </Text>

                    <Pressable
                      style={styles.consentCard}
                      onPress={() => setSavedTick((value) => !value)}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: savedTick }}
                    >
                      <AuthIcon name="shield-check" size={26} color={AUTH.link} />
                      <Text style={[styles.consentText, styles.consentCopy]}>
                        I&apos;ve saved this recovery phrase somewhere secure. I understand it cannot be recovered if I lose it.
                      </Text>
                      <View style={[styles.consentCheck, savedTick && styles.consentCheckOn]}>
                        {savedTick ? <AuthIcon name="check" size={16} color="#FFFFFF" strokeWidth={3} /> : null}
                      </View>
                    </Pressable>

                    <AuthButton
                      label="Finish Setup"
                      icon="arrow-forward"
                      loading={savingStep2}
                      disabled={savingStep2}
                      onPress={() => {
                        if (phrase.trim().length < 8) {
                          showToast("Recovery phrase must be at least 8 characters.", { variant: "warning" });
                          return;
                        }
                        if (!savedTick) {
                          showToast("Please confirm you've saved your recovery phrase somewhere safe.", { variant: "warning" });
                          return;
                        }
                        void saveStep2();
                      }}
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
  return StyleSheet.create({
    flex: { flex: 1 },
    scroll: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 20, paddingVertical: 28, paddingBottom: 48, width: "100%", maxWidth: 448, alignSelf: "center" },

    header: { alignItems: "center", gap: 6, marginTop: 14 },
    mark: {
      width: 54,
      height: 54,
      borderRadius: 27,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255,255,255,0.05)",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.09)",
    },
    title: { color: AUTH.textOnAuth, fontSize: 28, lineHeight: 34, fontWeight: "800", textAlign: "center", marginTop: 20, letterSpacing: -0.4 },
    subtitle: {
      color: AUTH.subtitleOnAuth,
      fontSize: 13,
      lineHeight: 19,
      textAlign: "center",
      maxWidth: 320,
      marginTop: 4,
    },

    cardBody: { gap: 16, marginTop: 28 },
    phoneCard: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.10)",
      backgroundColor: "rgba(255,255,255,0.05)",
      padding: 16,
      gap: 6,
    },
    phoneLabel: { color: "#9ca3af", fontSize: 12, fontWeight: "500" },
    phoneLabelGap: { marginTop: 8 },
    phonePill: {
      minHeight: 44,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.10)",
      backgroundColor: "rgba(0,0,0,0.30)",
      paddingHorizontal: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    phoneFlag: { fontSize: 16 },
    phoneValue: { flex: 1, color: "#ffffff", fontSize: 14, fontWeight: "600" },
    phonePlaceholder: { color: "#6b7280", fontWeight: "500" },
    dial: { color: "rgba(209,213,219,0.9)", fontSize: 14, fontWeight: "600" },
    dialRule: { width: 1, height: 16, backgroundColor: "rgba(255,255,255,0.10)" },
    phoneInput: { flex: 1, color: "#ffffff", fontSize: 14, paddingVertical: 10 },
    note: {
      borderRadius: 20,
      borderWidth: 1,
      borderColor: "rgba(167,139,250,0.22)",
      backgroundColor: "rgba(139,92,246,0.08)",
      paddingVertical: 14,
      paddingHorizontal: 16,
      color: "rgba(214,208,235,0.85)",
      fontSize: 13,
      lineHeight: 20,
    },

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
    consentTitle: { color: AUTH.textOnAuth, fontSize: 15, fontWeight: "700" },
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
    consentText: { color: AUTH.consentText, fontSize: 12.5, lineHeight: 18 },
    consentLink: { color: AUTH.link, fontWeight: "800" },

    cta: { marginTop: 0 },

    countryRowPressed: { opacity: 0.72 },
    countryRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 11,
      paddingHorizontal: 6,
    },
    countryFlag: { fontSize: 18, width: 30 },
    countryName: { flex: 1, color: AUTH.textOnAuth, fontSize: 14, fontWeight: "700" },
    countryDial: { color: AUTH.footnoteOnAuth, fontSize: 12.5, fontWeight: "700" },

    signedOut: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 28 },
    signedOutText: { color: AUTH.subtitleOnAuth, fontSize: 14, textAlign: "center", lineHeight: 20, marginTop: 8 },
    signedOutCta: { marginTop: 8, maxWidth: 320 },
  });
};

