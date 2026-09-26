import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * Stores whether Start was tapped. A signed-out cold start always shows the
 * pictured welcome screen; this flag is informational and never bypasses it.
 * Storage failure must not prevent users from entering the auth flow.
 */
const KEY = "whisper:onboarded";

export async function markOnboarded(): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, "1");
  } catch {
    /* Storage denied — the flag is a convenience, never a gate. */
  }
}

export async function isOnboarded(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(KEY)) === "1";
  } catch {
    return false;
  }
}
