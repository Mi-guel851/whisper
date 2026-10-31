import { useCallback, useRef } from "react";
import { useFocusEffect } from "expo-router";
import { AppState } from "react-native";
export function useScreenActive() {
  const focused = useRef(false);
  useFocusEffect(useCallback(() => { focused.current = true; return () => { focused.current = false; }; }, []));
  return useCallback(() => focused.current && AppState.currentState === "active", []);
}
