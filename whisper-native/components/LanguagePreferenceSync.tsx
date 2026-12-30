import { useEffect } from "react";
import { AppState } from "react-native";
import { useUserId } from "@/lib/session";
import { localePreferences } from "@/lib/localePreferences";
export function LanguagePreferenceSync() {
 const userId = useUserId();
 useEffect(() => {
  void localePreferences.connect(userId);
  const listener = AppState.addEventListener("change", state => { if(state === "active") void localePreferences.connect(userId); });
  return () => listener.remove();
 }, [userId]);
 return null;
}
