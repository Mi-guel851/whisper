import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const loadTsx = require("./helpers/load-tsx.cjs");
const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const read = (relative) => readFileSync(path(relative), "utf8");

/**
 * Phase A finesse guards: one Material 3 Expressive motion scheme, typed
 * haptics, platform-split press feedback, typography roles, and an animated
 * theme switch that can never hide text.
 *
 * Remaining (documented, not migrated in Phase A): periodic/ambient timed
 * loops (spinner, typing dots, waveform, ceremonies), one-off celebration
 * choreography (coin burst/flight, like burst, screen effects), and legacy
 * `SPRINGS.*` call sites outside the core surfaces — those already resolve
 * onto scheme springs through the `lib/springs.ts` shim.
 */

const motion = loadTsx(path("../lib/motion.ts"), {
  "react-native-reanimated": { ReduceMotion: { System: "system" } },
  "./reducedMotion": { useReducedMotion: () => false },
});

test("motion scheme is M3 Expressive: damping = 2·ζ·√stiffness at mass 1", () => {
  for (const kind of ["spatial", "effects"]) {
    for (const speed of ["fast", "default", "slow"]) {
      const spring = motion.MOTION[kind][speed];
      const meta = motion.MOTION_SCHEME_META[kind][speed];
      assert.equal(spring.stiffness, meta.stiffness, `${kind}.${speed} stiffness`);
      assert.ok(
        Math.abs(spring.damping - 2 * meta.dampingRatio * Math.sqrt(meta.stiffness)) < 0.01,
        `${kind}.${speed} damping ${spring.damping} mirrors ζ${meta.dampingRatio}`
      );
      assert.equal(spring.mass, 1);
      assert.equal(spring.reduceMotion, "system", "OS reduce-motion always honoured");
    }
  }
  // Expressive spatial overshoots; effects never does.
  for (const speed of ["fast", "default", "slow"]) {
    assert.ok(motion.MOTION_SCHEME_META.spatial[speed].dampingRatio < 1);
    assert.equal(motion.MOTION_SCHEME_META.effects[speed].dampingRatio, 1);
  }
  assert.deepEqual(
    Object.fromEntries(Object.entries(motion.MOTION_TIMING).map(([k, v]) => [k, v.duration])),
    { instant: 0, reduced: 70, fast: 120, default: 200, slow: 320 }
  );
});

test("reduced motion collapses spatial travel to a fade, keeps effects", () => {
  assert.deepEqual(motion.resolveMotion("spatial", "default", true), {
    kind: "timing",
    config: motion.MOTION_TIMING.reduced,
  });
  assert.deepEqual(motion.resolveMotion("spatial", "default", false), {
    kind: "spring",
    config: motion.MOTION.spatial.default,
  });
  assert.deepEqual(motion.resolveMotion("effects", "fast", true), {
    kind: "spring",
    config: motion.MOTION.effects.fast,
  });
});

const CORE_SURFACES = [
  "../components/NativeSheet.tsx",
  "../components/MorphSheet.tsx",
  "../components/SpringModal.tsx",
  "../lib/popupAnim.ts",
  "../components/PopupBackdropHost.tsx",
  "../components/TabSwipeNavigator.tsx",
  "../components/SwipeBackScreen.tsx",
  "../components/SwipeDownDismiss.tsx",
  "../components/SpringScreen.tsx",
  "../lib/feedDrawerMotion.ts",
  "../lib/toast.tsx",
  "../components/ShareMessageCard.tsx",
  "../components/Toggle.tsx",
  "../components/GradientButton.tsx",
  "../components/chat/MessageMotion.tsx",
  "../components/feed/drawerPrimitives.tsx",
  "../components/SpringPressable.tsx",
];

test("core surfaces use scheme springs; withTiming is effects/reduced only", () => {
  for (const file of CORE_SURFACES) {
    const source = read(file);
    assert.doesNotMatch(source, /SPRINGS\./, `${file} names scheme tokens directly`);
    assert.doesNotMatch(source, /duration:\s*\d/, `${file} has no ad-hoc timing duration`);
    for (const line of source.split("\n")) {
      if (!line.includes("withTiming(")) continue;
      assert.match(
        line,
        /MOTION_TIMING\./,
        `${file}: spatial timing must be a spring, effects timing a token — ${line.trim()}`
      );
    }
  }
  // The scheme is actually reached, not merely imported.
  const joined = CORE_SURFACES.map(read).join("\n");
  for (const token of [
    "MOTION.spatial.fast",
    "MOTION.spatial.default",
    "MOTION.spatial.slow",
    "MOTION.effects.fast",
    "MOTION.effects.default",
  ]) {
    assert.ok(joined.includes(token), `${token} used on a core surface`);
  }
});

function loadHaptics(os) {
  const calls = [];
  const record = (name) => async (arg) => calls.push([name, arg]);
  const haptics = loadTsx(path("../lib/haptics.ts"), {
    "expo-haptics": {
      notificationAsync: record("notification"),
      impactAsync: record("impact"),
      selectionAsync: record("selection"),
      performAndroidHapticsAsync: record("android"),
      NotificationFeedbackType: { Success: "success", Warning: "warning", Error: "error" },
      ImpactFeedbackStyle: { Light: "light", Medium: "medium", Heavy: "heavy" },
      AndroidHaptics: {
        Clock_Tick: "clock-tick",
        Segment_Tick: "segment-tick",
        Context_Click: "context-click",
        Long_Press: "long-press",
        Reject: "reject",
        Toggle_On: "toggle-on",
        Toggle_Off: "toggle-off",
      },
    },
    "@react-native-async-storage/async-storage": {
      __esModule: true,
      default: { getItem: async () => null, setItem: async () => {} },
    },
    "react-native": { Platform: { OS: os } },
  });
  return { haptics, calls };
}

test("typed haptics map covers every intent on both platforms", async () => {
  const intents = [
    "selection", "success", "warning", "error", "threshold",
    "longPress", "light", "medium", "heavy", "toggle",
  ];
  for (const os of ["android", "ios"]) {
    const { haptics, calls } = loadHaptics(os);
    for (const intent of intents) {
      assert.ok(haptics.HAPTIC_MAP[intent], `${intent} is in the map`);
      haptics.haptic(intent);
    }
    haptics.hapticToggle(false);
    assert.equal(calls.length, intents.length + 1, `${os}: one effect per intent`);
  }
  const android = loadHaptics("android");
  android.haptics.haptic("selection");
  android.haptics.haptic("threshold");
  android.haptics.hapticToggle(true);
  android.haptics.hapticToggle(false);
  android.haptics.haptic("error");
  assert.deepEqual(android.calls, [
    ["android", "segment-tick"],
    ["android", "segment-tick"],
    ["android", "toggle-on"],
    ["android", "toggle-off"],
    ["android", "reject"],
  ]);
  const ios = loadHaptics("ios");
  ios.haptics.haptic("selection");
  ios.haptics.haptic("heavy");
  ios.haptics.haptic("error");
  assert.deepEqual(ios.calls, [
    ["selection", undefined],
    ["impact", "heavy"],
    ["notification", "error"],
  ]);
  // Legacy intents keep their exact previous effects.
  const legacy = loadHaptics("android");
  for (const intent of ["tap", "select", "success", "warning"]) legacy.haptics.vibrate(intent);
  assert.deepEqual(legacy.calls, [
    ["android", "clock-tick"],
    ["impact", "medium"],
    ["notification", "success"],
    ["notification", "warning"],
  ]);
  // The persisted off-switch silences every intent.
  legacy.haptics.setHapticsEnabled(false);
  legacy.haptics.haptic("selection");
  assert.equal(legacy.calls.length, 4);
});

test("core call sites fire typed intents, not legacy taps", () => {
  assert.match(read("../app/(tabs)/_layout.tsx"), /haptic\("selection"\)/);
  assert.match(read("../components/TabSwipeNavigator.tsx"), /haptic\("threshold"\)/);
  assert.match(read("../components/TabSwipeNavigator.tsx"), /haptic\("selection"\)/);
  assert.match(read("../components/NativeSheet.tsx"), /haptic\)\("threshold"\)/);
  assert.match(read("../components/Toggle.tsx"), /hapticToggle\(!value\)/);
  assert.match(read("../components/chat/MessageActionMenu.tsx"), /haptic\("selection"\)/);
  assert.match(read("../lib/useFeedEngagement.ts"), /haptic\("selection"\)/);
  assert.match(read("../app/conversation.tsx"), /vibrate\("longPress"\)/);
});

test("press feedback is platform-split: Android ripple, iOS state layer", () => {
  const pressable = read("../components/SpringPressable.tsx");
  assert.match(pressable, /android_ripple=\{disabled \? undefined :/);
  assert.match(pressable, /color: "rgba\(255,255,255,0\.14\)", foreground: true, borderless: false/);
  assert.match(pressable, /Platform\?\.OS !== "android"/, "state layer is iOS-only");
  assert.match(pressable, /interpolateColor\(pressedLayer\.value/);
  assert.match(pressable, /clipRipple/, "filled rounded controls clip the ripple");
  assert.doesNotMatch(pressable, /34,211,238/, "no cyan ripple: mono stays black-and-white");
  const lean = read("../components/LeanPressable.tsx");
  assert.match(lean, /rgba\(255,255,255,0\.14\)/);
  assert.match(lean, /disabled \? undefined :/);
});

test("theme switch crossfades a capped wash, never the text itself", () => {
  const provider = read("../lib/ThemeProvider.tsx");
  assert.match(provider, /ThemeTransitionOverlay/);
  assert.match(provider, /interpolateColor\(progress\.value, \[0, 1\], \[wash\.from, wash\.to\]\)/);
  assert.match(provider, /MOTION_TIMING\.slow/);
  assert.match(provider, /THEME_WASH_ALPHA = 0\.14/);
  assert.match(provider, /if \(from === themeId \|\| reduced\) \{/);
  assert.match(provider, /pointerEvents="none"/);
  // Both themes keep a black canvas, so the wash is the visible transition
  // and mono ink stays AA underneath it.
  const theme = read("../lib/theme.ts");
  assert.match(theme, /background: "#000000"/);
});

test("typography roles are complete and applied to core surfaces", () => {
  const { TYPE } = loadTsx(path("../lib/typography.ts"), {});
  const roles = [
    "displayLarge", "displayMedium", "displaySmall",
    "headlineLarge", "headlineMedium", "headlineSmall",
    "titleLarge", "titleMedium", "titleSmall",
    "bodyLarge", "bodyMedium", "bodySmall",
    "labelLarge", "labelMedium", "labelSmall",
  ];
  for (const role of roles) {
    assert.ok(TYPE[role].fontSize > 0, role);
    assert.ok(TYPE[role].lineHeight > TYPE[role].fontSize, `${role} leading`);
    assert.ok(TYPE[role].fontWeight, `${role} weight`);
  }
  for (const file of [
    "../components/feed/FeedCard.tsx",
    "../app/conversation.tsx",
    "../screens/profile/ProfileScreen.tsx",
    "../components/Screen.tsx",
    "../components/GradientButton.tsx",
  ]) {
    assert.match(read(file), /TYPE\./, `${file} uses type roles`);
  }
});
