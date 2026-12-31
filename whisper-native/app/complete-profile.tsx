import { authApiRequest } from "@/lib/authApiRequest";
import { PopupTextInput } from "@/components/PopupTextInput";
import { LinearGradient } from "expo-linear-gradient";
import { PasswordStrength } from "@/components/auth/PasswordStrength";
import { checkPassword } from "@/lib/passwordStrength";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Keyboard, StyleSheet, Text, TextInput, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { SkeletonBox, SkeletonPulseProvider } from "@/components/skeleton/primitives";
import { CountryPickerSheet } from "@/components/ui/CountryPickerSheet";
import { AUTH, AuthShell, AuthBrand, AuthButton, AuthHeading, AuthLinkPreview, GlowInput } from "@/components/ui";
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
import { UsernameAvailability } from "@/components/UsernameAvailability";
import { useUsernameAvailability, usernameBlocksSubmit } from "@/lib/usernameAvailability";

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
 * The same always-dark, frameless AuthShell as the web, including both setup
 * steps and loading/signed-out states. Country selection remains a native sheet
 * so its searchable list stays usable with the keyboard and large text.
 */
export default function CompleteProfile() {
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { session, userId } = useSession();
  const { showToast } = useToast();

  const [step, setStep] = useState<1 | 2>(1);
  const [detailsPage, setDetailsPage] = useState<"credentials" | "contact">("credentials");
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

  const availability = useUsernameAvailability(username);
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
      setDetailsPage("credentials");
      showToast(usernameError || "Username must be 3-24 characters: letters, numbers, underscores and dots only.", { variant: "warning" });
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
        setDetailsPage("credentials");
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
      const res = await authApiRequest("save recovery phrase", `${apiBase()}/api/set-recovery-phrase`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ phrase: phrase.trim() }),
      });

      if (!res.ok) {
        showToast(res.error || "Couldn't save your recovery phrase. Try again.", { variant: "error" });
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
      <AuthShell>
        <View style={styles.signedOut}>
          <AuthBrand compact />
          <Text style={styles.signedOutText}>Sign in to finish setting up your profile.</Text>
          <AuthButton label="Sign in" onPress={() => router.replace("/(auth)/login")} style={styles.signedOutCta} />
        </View>
      </AuthShell>
    );
  }

  if (checking) {
    /* The form's own frame while the session check runs: brand, heading
       lines, then the card body's fields and button in their settled slots
       — the inputs land where the shimmer already stands. */
    return (
      <AuthShell>
        <SkeletonPulseProvider>
          <View accessibilityLabel="Loading your profile setup">
            <AuthBrand compact />
            <View style={{ alignItems: "flex-start", marginTop: 18 }} accessibilityElementsHidden>
              <SkeletonBox width="52%" height={22} radius={11} />
              <SkeletonBox width="78%" height={13} radius={6.5} style={{ marginTop: 10 }} />
            </View>
            <View style={styles.cardBody}>
              {[0, 1, 2].map((field) => (
                <SkeletonBox key={field} height={52} radius={16} />
              ))}
              <SkeletonBox height={52} radius={16} strong />
            </View>
          </View>
        </SkeletonPulseProvider>
      </AuthShell>
    );
  }

  return (
    <AuthShell accessory={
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
    }>
<AuthBrand compact />
                <AuthHeading
                  title={step === 1 ? (detailsPage === "credentials" ? "Finish your profile" : "Your account details") : "Set a recovery phrase"}
                  subtitle={step === 1
                    ? (detailsPage === "credentials" ? "Choose a username and a secure password." : "Set your country and phone number, then review your privacy choices.")
                    : "Whisper doesn't use email to reset passwords, so this phrase is the only way back into your account. Store it somewhere safe."}
                  size={AUTH.titleSizeLarge}
                />

                {step === 1 ? (
                  <View style={styles.cardBody}>
                    <Text style={styles.stepLabel}>Step {detailsPage === "credentials" ? "1" : "2"} of 2</Text>
                    {detailsPage === "credentials" ? <>
                    <GlowInput
                      label="Username"
                      hideLabel
                      icon="at-outline"
                      value={username}
                      onChangeText={(value) => setUsername(value.toLowerCase().replace(/[^a-z0-9_.]/g, "").slice(0, 24))}
                      placeholder="yourname"
                      autoCapitalize="none"
                      autoComplete="username"
                      maxLength={24}
                      editable={!savingStep1}
                      error={usernameError}
                    />

                    <AuthLinkPreview username={username} style={styles.linkPreview} />
                    <UsernameAvailability availability={availability} onPick={setUsername} />
                    <GlowInput label="Password" hideLabel icon="lock-closed-outline" value={password} onChangeText={setPassword} placeholder="8+ characters, letters and numbers" secureTextEntry autoComplete="new-password" editable={!savingStep1} />
                    <PasswordStrength password={password} />
                    <GlowInput label="Confirm password" hideLabel icon="lock-closed-outline" value={confirmPassword} onChangeText={setConfirmPassword} placeholder="Repeat your password" secureTextEntry autoComplete="new-password" editable={!savingStep1} />

                    <AuthButton label="Continue" icon="arrow-forward" onPress={() => {
                      const invalid = validateUsername(username);
                      if (invalid) { showToast(invalid, { variant: "warning" }); return; }
                      if (!checkPassword(password).valid || password !== confirmPassword) { showToast("Use a strong password and make sure both passwords match.", { variant: "warning" }); return; }
                      Keyboard.dismiss(); setDetailsPage("contact");
                    }} disabled={savingStep1 || usernameBlocksSubmit(availability)} />
                    </> : <>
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
                        <PopupTextInput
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
                      {AUTH.solid ? null : <LinearGradient pointerEvents="none" colors={["rgba(139,92,246,0.12)", "rgba(255,255,255,0.03)"]} style={StyleSheet.absoluteFill} />}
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
                        {consented ? <AuthIcon name="check" size={16} color={AUTH.ctaText} strokeWidth={3} /> : null}
                      </View>
                    </Pressable>

                    <AuthButton
                      label="Continue"
                  loadingLabel="Saving..."
                      icon="arrow-forward"
                      loading={savingStep1}
                      disabled={savingStep1 || !consented || !countryCode || !checkPassword(password).valid}
                      onPress={() => void saveStep1()}
                      style={styles.cta}
                    />
                    <Pressable onPress={() => { Keyboard.dismiss(); setDetailsPage("credentials"); }} disabled={savingStep1} accessibilityRole="button" accessibilityLabel="Back to username and password" style={styles.stepBack}><Text style={styles.stepBackText}>Back to account details</Text></Pressable>
                    </>}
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
                      {AUTH.solid ? null : <LinearGradient pointerEvents="none" colors={["rgba(139,92,246,0.12)", "rgba(255,255,255,0.03)"]} style={StyleSheet.absoluteFill} />}
                      <AuthIcon name="shield-check" size={26} color={AUTH.link} />
                      <Text style={[styles.consentText, styles.consentCopy]}>
                        I&apos;ve saved this recovery phrase somewhere secure. I understand it cannot be recovered if I lose it.
                      </Text>
                      <View style={[styles.consentCheck, savedTick && styles.consentCheckOn]}>
                        {savedTick ? <AuthIcon name="check" size={16} color={AUTH.ctaText} strokeWidth={3} /> : null}
                      </View>
                    </Pressable>

                    <AuthButton
                      label="Finish Setup"
                  loadingLabel="Saving..."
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
              </AuthShell>
  );
}

const makeStyles = () => {
  return StyleSheet.create({

    cardBody: { gap: 12, marginTop: 18 },
    stepLabel: { color: AUTH.subtitleOnAuth, fontSize: 12, fontWeight: "600" },
    linkPreview: { marginTop: -4 },
    stepBack: { alignItems: "center", paddingVertical: 10 },
    stepBackText: { color: AUTH.link, fontSize: 13, fontWeight: "600" },
    phoneCard: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: AUTH.insetBorder,
      backgroundColor: AUTH.inset,
      padding: 16,
      gap: 6,
    },
    phoneLabel: { color: AUTH.insetLabel, fontSize: 12, fontWeight: "500" },
    phoneLabelGap: { marginTop: 8 },
    phonePill: {
      minHeight: 44,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: AUTH.insetBorder,
      backgroundColor: AUTH.well,
      paddingHorizontal: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    phoneFlag: { fontSize: 16 },
    phoneValue: { flex: 1, color: AUTH.insetText, fontSize: 14, fontWeight: "600" },
    phonePlaceholder: { color: AUTH.insetPlaceholder, fontWeight: "500" },
    dial: { color: "rgba(209,213,219,0.9)", fontSize: 14, fontWeight: "600" },
    dialRule: { width: 1, height: 16, backgroundColor: AUTH.insetBorder },
    phoneInput: { flex: 1, color: AUTH.insetText, fontSize: 14, paddingVertical: 10 },
    note: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: "rgba(167,139,250,0.3)",
      backgroundColor: "rgba(139,92,246,0.1)",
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
      padding: 16,
      borderRadius: 16,
      backgroundColor: AUTH.inset,
      borderWidth: 1,
      borderColor: AUTH.insetBorder,
      overflow: "hidden",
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
    consentText: { color: AUTH.consentText, fontSize: 13, lineHeight: 19.5 },
    consentLink: { color: AUTH.link, fontWeight: "800" },

    cta: { marginTop: 0 },

    signedOut: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 28 },
    signedOutText: { color: AUTH.subtitleOnAuth, fontSize: 14, textAlign: "center", lineHeight: 20, marginTop: 8 },
    signedOutCta: { marginTop: 8, maxWidth: 320 },
  });
};


