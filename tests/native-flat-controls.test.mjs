import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (file) => readFile(path.join(root, file), "utf8");

async function nativeSource(dir) {
  const files = [];
  for (const entry of await readdir(path.join(root, dir), { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await nativeSource(file));
    else if (/\.(ts|tsx)$/.test(entry.name)) files.push(file);
  }
  return files;
}

// A shadow on an iOS view can silhouette its *contents*. Buttons and labels
// cannot safely rely on useStyles' top-level scrub alone: inline JSX styles and
// StyleSheet.create outside that hook bypass it. Audit all native UI sources.
const uiFiles = (await Promise.all([
  nativeSource("whisper-native/app"),
  nativeSource("whisper-native/components"),
  nativeSource("whisper-native/lib"),
])).flat().filter((file) => file !== "whisper-native/lib/theme.ts");
const shadowDeclaration = /\b(?:shadowColor|shadowOpacity|shadowRadius|shadowOffset|textShadow\w*|elevation)\s*:/g;
for (const file of uiFiles) {
  const source = await read(file);
  assert.equal(source.match(shadowDeclaration)?.length ?? 0, 0, `${file} reintroduces a text/control shadow`);
}

const theme = await read("whisper-native/lib/theme.ts");
assert.match(theme, /export const FLAT_CONTROL: ViewStyle = \{[\s\S]*?shadowOpacity: 0,[\s\S]*?elevation: 0,/);
assert.match(theme, /export const FLAT_TEXT: TextStyle = \{[\s\S]*?textShadowColor: "transparent",[\s\S]*?textShadowRadius: 0,/);
assert.match(theme, /export function popupShadow\(\): ViewStyle \{[\s\S]*?shadowOpacity: GLASS\.tint === "dark" \? 0\.14 : 0\.09,[\s\S]*?shadowRadius: 6,[\s\S]*?elevation: 0,/);
assert.match(theme, /return useMemo\(\(\) => scrubGlow\(make\(\)\)/);

for (const file of [
  "whisper-native/components/GradientButton.tsx",
  "whisper-native/components/ui/AuthButton.tsx",
  "whisper-native/components/FabButton.tsx",
  "whisper-native/components/SocialIcon.tsx",
]) {
  assert.match(await read(file), /FLAT_CONTROL/, `${file} must protect caller-supplied styles`);
}
for (const file of [
  "whisper-native/components/GradientText.tsx",
  "whisper-native/components/ui/GlowInput.tsx",
  "whisper-native/components/ui/SparkTextInput.tsx",
]) {
  assert.match(await read(file), /FLAT_TEXT/, `${file} must protect caller-supplied text styles`);
}
for (const file of [
  "whisper-native/components/Sheet.tsx",
  "whisper-native/app/(tabs)/dms.tsx",
  "whisper-native/lib/toast.tsx",
]) {
  const source = await read(file);
  assert.match(source, /pointerEvents="none" style=\{\[styles\.\w+Depth, popupShadow\(\)\]\}/,
    `${file} must shadow only the separate opaque popup backing`);
}
assert.doesNotMatch(await read("whisper-native/app/(auth)/onboarding.tsx"), /MaskedView|SweepText/,
  "native headline must not paint a moving bright band through text");

// The caret feedback is intentionally OUT OF SCOPE. Check both native startup
// paths and both input variants so a future flat-text pass cannot silence it.
const layout = await read("whisper-native/app/_layout.tsx");
assert.equal(layout.match(/<TypingSparks\s*\/>/g)?.length, 2);
for (const file of ["whisper-native/components/ui/GlowInput.tsx", "whisper-native/components/ui/SparkTextInput.tsx"]) {
  assert.match(await read(file), /emitTypingSpark\(/, `${file} must keep its caret sparks`);
}

// Web and Capacitor styling is outside this change. The native-only theme
// tokens and views below carry the flat controls and static gradient instead.
// The requested new ink is a STATIC, shadow-free native gradient. Both Expo
// themes use a readable blue -> purple control fill, never the old pink stop.
assert.match(theme, /gradientPrimary: \["#38BDF8", "#8B5CF6"\]/);
assert.match(theme, /gradientPrimary: \["#0369A1", "#6D3FE0"\]/);
const luminance = (hex) => {
  const [r, g, b] = hex.slice(1).match(/../g).map((pair) => {
    const value = parseInt(pair, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [bright, dim] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (bright + 0.05) / (dim + 0.05);
};
for (const [key, ink] of [
  ["gradientPrimary", "#05050A"],
  ["gradientText", "#13131A"],
]) {
  const ramp = [...theme.matchAll(new RegExp(`${key}: \\["(#[0-9A-F]{6})", "(#[0-9A-F]{6})"\\]`, "g"))];
  assert.equal(ramp.length, 2, `${key} must have a two-stop dark and light ramp`);
  for (const stop of [ramp[0][1], ramp[0][2]]) {
    assert.ok(contrast(stop, ink) >= 4.5, `${key} ${stop} must be readable in dark mode`);
  }
  for (const stop of [ramp[1][1], ramp[1][2]]) {
    assert.ok(contrast(stop, "#FFFFFF") >= 4.5, `${key} ${stop} must be readable in light mode`);
  }
}
const gradientText = await read("whisper-native/components/GradientText.tsx");
assert.match(gradientText, /onLightSurface \? LIGHT\.gradientText : GRADIENT_TEXT/);
assert.match(gradientText, /Array\.from\(children\)/);
assert.match(gradientText, /style=\{\{ color: interpolateInk\(start, end,/);
assert.match(gradientText, /FLAT_TEXT/);
assert.doesNotMatch(gradientText, /<MaskedView|import MaskedView|<LinearGradient|withRepeat|withTiming|shadowOpacity:/,
  "interactive ink must use flat native text, never the old glowing mask");
for (const file of [
  "whisper-native/components/GradientButton.tsx",
  "whisper-native/app/(tabs)/_layout.tsx",
  "whisper-native/app/(auth)/onboarding.tsx",
  "whisper-native/app/create-whisper.tsx",
  "whisper-native/app/friends.tsx",
]) {
  assert.match(await read(file), /colors=\{GRADIENT_COLORS\}/, `${file} must use the native-only control ramp`);
}
assert.match(await read("whisper-native/components/ui/AuthButton.tsx"), /colors=\{inactive \? [^\n]+ : GRADIENT_COLORS\}/);

// Pin/read/block must occupy three *horizontal* rows like the web's 192px
// anchored menu. Fixed icon space + explicit label margin avoids Android's
// gap/shrink rendering an icon over the text. The modal remains dismissable
// and Block still goes through confirmation rather than executing on tap.
const webMenu = await read("components/inbox/InboxChatMenu.tsx");
const nativeMenu = await read("whisper-native/app/(tabs)/dms.tsx");
assert.match(webMenu, /w-48 overflow-hidden rounded-2xl border p-1/);
assert.match(webMenu, /flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2\.5/);
assert.match(nativeMenu, /const menuWidth = 192;/);
assert.match(nativeMenu, /onLongPress\(\{ x: event\.nativeEvent\.pageX, y: event\.nativeEvent\.pageY \}\)/);
assert.doesNotMatch(nativeMenu, /measureInWindow/, "opening a menu must not wait for unused row measurements");
assert.match(nativeMenu, /menuSurface: \{[\s\S]*?borderRadius: 16,[\s\S]*?borderWidth: 1,[\s\S]*?padding: 4,[\s\S]*?backgroundColor: COLORS\.surfaceSolid,/);
assert.match(nativeMenu, /menuOption: \{[\s\S]*?minHeight: 44,[\s\S]*?flexDirection: "row",[\s\S]*?paddingHorizontal: 12,/);
assert.match(nativeMenu, /menuIconSlot: \{ width: 16, height: 16, flexShrink: 0,/);
assert.match(nativeMenu, /menuOptionLabel: \{[\s\S]*?flex: 1,[\s\S]*?minWidth: 0,[\s\S]*?marginLeft: 12,/);
// Border + card padding + row padding, then the icon column and gap leave
// 130pt of uninterrupted label space within the web's 192pt card.
const labelSpace = 192 - 2 * (1 + 4 + 12) - 16 - 12;
assert.equal(labelSpace, 130);
assert.match(nativeMenu, /numberOfLines=\{1\}[\s\S]*?style=\{\[styles\.menuOptionLabel/);
assert.doesNotMatch(nativeMenu, /menuBlur|menuWash/);
assert.match(nativeMenu, /icon=\{blocked \? "shield-checkmark-outline" : "shield-outline"\}/);
assert.match(nativeMenu, /const chooseBlockAction[\s\S]*?closeMenu\(\);[\s\S]*?setBlockPrompt\(/);
assert.match(nativeMenu, /onPress=\{onClose\}/);

console.log("NATIVE FLAT SHADOWS, BLUE/PURPLE CONTROLS AND INBOX MENU GUARDS PASSED (caret sparks intact)");

// Theme-level secondary fills must be OPAQUE: an unblurred translucent button
// still shows the glass behind it, especially on Android. The surfaces below
// are controls; retain blur on separate, non-interactive cards and popups.
assert.match(theme, /buttonSecondary: \{ intensity: 0, bg: "#111114", border:/);
assert.match(theme, /buttonSecondary: \{ intensity: 0, bg: "#FFFFFF", border:/);
const [buttons, discover, feed, dms, toast, reactions, streak, cover, profileTabs, profileScreen] = await Promise.all([
  read("whisper-native/components/GradientButton.tsx"),
  read("whisper-native/app/(tabs)/discover.tsx"),
  read("whisper-native/app/(tabs)/feed.tsx"),
  read("whisper-native/app/(tabs)/dms.tsx"),
  read("whisper-native/lib/toast.tsx"),
  read("whisper-native/components/chat/MessageActionMenu.tsx"),
  read("whisper-native/components/home/StreakChip.tsx"),
  read("whisper-native/components/profile/CoverBanner.tsx"),
  read("whisper-native/components/profile/ProfileTabBar.tsx"),
  read("whisper-native/screens/profile/ProfileScreen.tsx"),
]);
assert.doesNotMatch(buttons, /<BlurView|import \{ BlurView \}/);
assert.match(buttons, /<View style=\{styles\.glass\}>/);
assert.doesNotMatch(discover, /<BlurView|<GlassCard|<SoftGlow/);
assert.match(discover, /<GradientText style=\{styles\.featureLabel\}/);
assert.match(discover, /<GradientText style=\{styles\.legalLabel\}/);
assert.match(feed, /<LinearGradient colors=\{GRADIENT_COLORS\} style=\{styles\.fabIcon\}>/);
assert.doesNotMatch(feed, /fabBlur/);
assert.match(dms, /<View style=\{styles\.card\}>/);
assert.doesNotMatch(dms, /<BlurView/);
assert.match(toast, /<View style=\{styles\.pill\}>/);
assert.doesNotMatch(toast, /<BlurView|pillSheen/);
assert.match(toast, /popupShadow\(\)/);
assert.match(reactions, /<View style=\{styles\.emojiPill\}>/);
assert.match(reactions, /<BlurView[^>]*style=\{styles\.card\}>/,
  "the menu shell remains glass, separate from the opaque reaction controls");
assert.doesNotMatch(streak + cover + profileTabs, /<BlurView/);
assert.match(streak, /<GradientText style=\{styles\.count\}>/);
assert.match(cover, /<GradientText style=\{styles\.editText\}/);
assert.match(profileTabs, /<GradientText style=\{\[styles\.tabText, isActive && styles\.tabTextActive\]\}/);
assert.match(profileScreen, /<BlurView[\s\S]*?style=\{StyleSheet\.absoluteFill\}[\s\S]*?No whispers yet/,
  "the profile's non-button empty-state card may keep its glass backing");
console.log("OPAQUE NATIVE CONTROL SURFACES AND STATIC INTERACTIVE INK GUARDS PASSED");

// Expo's drawer remains narrower than the web's; preserve a 110pt dismissal
// strip even on small phones. Opening starts on the tap, not Modal.onShow; only
// closing keeps the modal mounted to complete its short slide.
const drawer = await read("whisper-native/components/feed/FeedDrawer.tsx");
const constant = (name) => {
  const match = drawer.match(new RegExp(`const ${name} = (\\d+);`));
  assert.ok(match, `${name} is missing`);
  return Number(match[1]);
};
const maxWidth = constant("DRAWER_MAX_WIDTH");
const fabRight = constant("FAB_RIGHT");
const fabSize = constant("FAB_SIZE");
assert.equal(maxWidth, 232);
assert.match(drawer, /const DRAWER_EDGE_GAP = FAB_RIGHT \+ FAB_SIZE \+ 36;/);
assert.match(drawer, /const panelWidth = Math\.max\(0, Math\.min\(DRAWER_MAX_WIDTH, windowWidth - DRAWER_EDGE_GAP\)\);/);
const edgeGap = fabRight + fabSize + 36;
const widthFor = (screenWidth) => Math.max(0, Math.min(maxWidth, screenWidth - edgeGap));
assert.deepEqual([320, 360, 390].map(widthFor), [210, 232, 232]);
for (const width of [320, 360, 390, 430, 768]) {
  const panelWidth = widthFor(width);
  assert.ok(panelWidth <= maxWidth);
  assert.ok(width - panelWidth >= edgeGap, `${width}pt needs a tappable dismissal strip`);
}
assert.match(drawer, /const compact = panelWidth <= COMPACT_MAX_WIDTH;/);
assert.match(drawer, /<FeedDiscovery[\s\S]*?compact=\{compact\}/);
assert.match(drawer, /const \[mounted, setMounted\] = useState\(visible\);/);
assert.match(drawer, /if \(!mounted\) return null;/);
assert.match(drawer, /<Modal\s+transparent\s+visible\s+animationType="none"/);
assert.match(drawer, /const ENTER = \{ duration: 140,/);
assert.match(drawer, /translateX\.value = withTiming\(0, ENTER\);/);
assert.match(drawer, /if \(visible\) \{\s*if \(!mountedRef\.current\) \{[\s\S]*?setMounted\(true\);[\s\S]*?enter\(\);/);
assert.match(drawer, /const EXIT = \{ duration: 150,/);
assert.match(drawer, /if \(finished\) runOnJS\(finishClose\)\(\);/);
assert.match(drawer, /if \(!visible \|\| !userId\) return;/);
assert.doesNotMatch(drawer, /onShow=|windowWidth - 12|\b352\b|badgeGlow|CssBoxShadow/);
console.log("NATIVE FEED DRAWER WIDTH AND IMMEDIATE ENTRANCE GUARDS PASSED");

// Native-stack screens render above root siblings on device. The button must
// live *inside* each focused screen (including the Profile tab), while the
// panel is owned once at the root so its transcript survives navigation.
const [rootLayout, globalAi, launcher, panel, profile] = await Promise.all([
  read("whisper-native/app/_layout.tsx"),
  read("whisper-native/components/GlobalWhispersAi.tsx"),
  read("whisper-native/components/WhispersAiLauncher.tsx"),
  read("whisper-native/components/WhispersAi.tsx"),
  read("whisper-native/screens/profile/ProfileScreen.tsx"),
]);
assert.equal((rootLayout.match(/<GlobalWhispersAiProvider>/g) ?? []).length, 1);
assert.match(rootLayout, /<GlobalWhispersAiProvider>[\s\S]*?<RootShell \/>/);
assert.match(rootLayout, /screenLayout=\{screenWithAssistant\}/);
assert.match(rootLayout, /<GlobalWhispersAiScreen>\{children\}<\/GlobalWhispersAiScreen>/);
assert.doesNotMatch(rootLayout, /<GlobalWhispersAi \/>/, "the FAB must not be behind the stack");
assert.match(globalAi, /const focused = useIsFocused\(\);/);
assert.match(globalAi, /focused && userId && openAssistant && !assistantHiddenOn\(pathname\)/);
assert.match(globalAi, /<WhispersAiLauncher bottomOffset=\{bottomOffset\} onOpen=\{openAssistant\}/);
assert.match(globalAi, /<WhispersAi\s+key=\{userId\}\s+showLauncher=\{false\}\s+open=\{open && active\}/);
assert.match(globalAi, /if \(!active\) setOpen\(false\)/);
assert.match(globalAi, /"\/profile"/);
assert.match(globalAi, /const onFeed = [^;]+/);
assert.match(globalAi, /onTabs \? TAB_BAR_SPACE \+ 16/);
assert.doesNotMatch(globalAi, /if \(path === "\/profile"|if \(path === "\/\(tabs\)\/profile"/);
assert.match(launcher, /accessibilityRole="button"\s+accessibilityLabel="Ask Whispers AI"/);
assert.match(launcher, /colors=\{GRADIENT_COLORS\}/);
assert.match(launcher, /AsyncStorage\.setItem\(DRAG_KEY, JSON\.stringify\(next\)\)/);
assert.match(panel, /context: contextPage \? \{ page: contextPage \} : \{\}/);
assert.doesNotMatch(panel, /context: \{ page: "feed" \}/, "settings must not be described to the AI as the feed");
assert.doesNotMatch(profile, /aiOpen|<WhispersAi|accessibilityLabel="Open Whispers AI"|onAskAi=/,
  "Profile must not render a second launcher or panel");
// Exercise the actual route policy without importing React Native into Node.
const policySource = globalAi.slice(globalAi.indexOf("const HIDDEN_EXACT"), globalAi.indexOf("// Never send route"))
  .replaceAll("pathname: string | null", "pathname")
  .replaceAll("): string", ")")
  .replaceAll("): boolean", ")")
  .replace("export function assistantHiddenOn", "function assistantHiddenOn");
const hiddenOn = new Function(`${policySource}\nreturn assistantHiddenOn;`)();
for (const route of [null, "/", "/login", "/(auth)/onboarding", "/create-whisper", "/conversation", "/call"]) {
  assert.equal(hiddenOn(route), true, `${route} must have no assistant launcher`);
}
for (const route of ["/feed", "/discover", "/dms", "/profile", "/(tabs)/profile", "/coins", "/settings", "/u"]) {
  assert.equal(hiddenOn(route), false, `${route} must allow a signed-in launcher`);
}
console.log("SIGNED-IN GLOBAL NATIVE WHISPERS AI SCREEN LAYER AND PROFILE DEDUP GUARDS PASSED");
