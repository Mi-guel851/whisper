import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useEffect } from "react";
import Animated, { useAnimatedStyle, useSharedValue, withSpring, cancelAnimation } from "react-native-reanimated";

import { NotificationGhost } from "@/components/NotificationGhost";
import { COLORS, SPRINGS } from "@/lib/theme";

/**
 * The icon for one bottom-tab destination.
 *
 * Pulled out of the tab bar so the same mark can be used by the drawer, the
 * profile's shortcuts and the onboarding copy without four copies of the rule
 * "the alerts tab shows the ghost when it is not selected".
 */
export function TabIcon({
  name,
  focused,
}: {
  name: "Feed" | "DMs" | "Notifications" | "Profile";
  focused: boolean;
}) {

  const glyph: Record<typeof name, { on: keyof typeof Ionicons.glyphMap; off: keyof typeof Ionicons.glyphMap }> = {
    Feed: { on: "home", off: "home-outline" },
    DMs: { on: "chatbubbles", off: "chatbubbles-outline" },
    Notifications: { on: "notifications", off: "notifications-outline" },
    Profile: { on: "person", off: "person-outline" },
  };

  const { on, off } = glyph[name];

  /* The web tab's active state is `scale-105` on a 300ms ease; the native
     read of that is a spring to 1.05. BrandIonicons paints this active colored
     glyph with the shared Start-button ramp while neutral inactive icons stay flat. */
  const scale = useSharedValue(focused ? 1.05 : 1);
  useEffect(() => {
    scale.value = withSpring(1, SPRINGS.snappy);
    return () => cancelAnimation(scale);
  }, [focused, scale]);

  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Animated.View style={style}>
      {name === "Notifications" && !focused ? <NotificationGhost size={22} color={COLORS.muted}/> : <Ionicons
        name={focused ? on : off}
        size={22}
        color={focused ? COLORS.purple : COLORS.muted}
      />}
    </Animated.View>
  );
}
