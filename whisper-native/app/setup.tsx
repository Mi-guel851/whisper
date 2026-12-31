import { Redirect, router } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { AuthBanner, AuthBrand, AuthButton, AuthHeading, AuthShell, AUTH, GlowInput } from "@/components/ui";
import { Spinner } from "@/components/Spinner";
import { destinationAfterAuth } from "@/lib/googleAuth";
import { validateUsername } from "@/lib/profile";
import { useSessionIdentity } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { UsernameAvailability } from "@/components/UsernameAvailability";
import { useUsernameAvailability, usernameBlocksSubmit } from "@/lib/usernameAvailability";

/** The web /setup form, preserving native completion checks after saving. */
export default function SetupRoute() {
  const { userId, loading } = useSessionIdentity();
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const availability = useUsernameAvailability(username);
  useEffect(() => {
    let active = true;
    if (userId) void (async () => {
      try {
        const { data } = await supabase.from("profiles").select("username").eq("id", userId).maybeSingle();
        if (active && data?.username) {
          const destination = await destinationAfterAuth(userId);
          if (active) router.replace(destination);
        }
      } catch { if (active) setError("Couldn't load your profile. Please try again."); }
    })();
    return () => { active = false; };
  }, [userId]);
  async function save() {
    if (!userId || busy) return;
    const value = username.trim().toLowerCase();
    const invalid = validateUsername(value);
    if (invalid) { setError(invalid); return; }
    setBusy(true);
    setError(null);
    try {
      const { error: saveError } = await supabase.from("profiles").upsert({ id: userId, username: value });
      if (saveError) { setError("Couldn't save that username. Please try another."); return; }
      router.replace(await destinationAfterAuth(userId));
    } catch { setError("Couldn't save your profile. Please try again."); }
    finally { setBusy(false); }
  }
  if (!loading && !userId) return <Redirect href="/(auth)/login" />;
  return (
    <AuthShell>
      {loading ? <Spinner size="small" color={AUTH.textOnAuth} /> : <>
        <AuthBrand compact />
        <AuthHeading title="Choose Username" subtitle="This becomes your Whisper profile link." size={AUTH.titleSizeLarge} />
        <View style={styles.form}>
          <GlowInput label="Username" hideLabel icon="at-outline" value={username} onChangeText={(value) => setUsername(value.toLowerCase().replace(/[^a-z0-9_.]/g, "").slice(0, 24))}
            placeholder="yourname" autoComplete="username" autoCapitalize="none" editable={!busy}
            returnKeyType="done" onSubmitEditing={() => void save()} />
          <UsernameAvailability availability={availability} onPick={setUsername} />
          {error ? <AuthBanner>{error}</AuthBanner> : null}
          <AuthButton label="Continue" loadingLabel="Saving..." loading={busy} disabled={busy || usernameBlocksSubmit(availability)} onPress={() => void save()} />
        </View>
      </>}
    </AuthShell>
  );
}
const styles = StyleSheet.create({ form: { marginTop: 28, gap: 16 } });
