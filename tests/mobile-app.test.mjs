/**
 * Guards for the unified Whisper mobile app (public/mobile/index.html):
 * a single self-contained page with the five-tab shell — Home, Discover,
 * Inbox, Whispers, Coins — all brand copy and every required interaction
 * wired inline. The page is static HTML, so these read the file and check
 * the markup and the script the way the landing-layout guards do.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const html = await readFile(new URL("../public/mobile/index.html", import.meta.url), "utf8");

function ok(name, check) {
  assert.ok(check, name);
  console.log(`  ok   ${name}`);
}

console.log("five-tab shell");
for (const tab of ["home", "discover", "inbox", "whispers", "coins"]) {
  ok(`renders the ${tab} screen`, html.includes(`id="screen-${tab}"`));
  ok(`bottom nav carries the ${tab} tab`, new RegExp(`data-tab="${tab}"`).test(html));
}
ok("home is the default active screen", /class="screen active" id="screen-home"/.test(html));
ok("the whispers tab wears the always-on red badge", /data-tab="whispers"[\s\S]*?tab-dot/.test(html));
ok("the active tab gets a 2px underline bar", html.includes(".tab-item.active .tab-bar"));
ok("screens animate with opacity + translateY at 150ms", /opacity 150ms ease, transform 150ms ease/.test(html));
ok("scrollbars stay hidden", html.includes("::-webkit-scrollbar") && html.includes("scrollbar-width: none"));
ok("the phone frame is 390px wide and 844px tall", html.includes("width: 390px") && html.includes("height: 844px"));

console.log("brand system");
for (const hex of ["#7c3aed", "#db2777", "#0a0a0f", "#0f0f1a", "#13131f", "#1e1e28", "#2a2a3a", "#888888", "#555555", "#a78bfa", "#22c55e", "#ef4444", "#eab308", "#f97316", "#1a1a25", "#3d1a6e", "#12091f", "#1f0a3a"]) {
  ok(`hardcodes brand color ${hex}`, html.includes(hex));
}
ok("uses the brand gradient", html.includes("linear-gradient(135deg, #7c3aed, #db2777)"));
ok("icons are stroke-based inline SVG", html.includes('stroke="currentColor"') && !/<link[^>]+stylesheet/.test(html));
ok("no external scripts or stylesheets", !/<script[^>]+src=/.test(html) && !/src="https?:/.test(html) && !/href="https?:/.test(html));

console.log("home tab");
for (const copy of [
  "Hey, Fonzie ✦",
  "Your inbox is open — let the honest thoughts in.",
  "YOUR SPACE",
  "Open whispers →",
  "Share link",
  "+5 this week",
  "+0 today",
  "+6 live",
  "EmberShade.5553",
  "FadedRaven.4510",
  "Anonymous · 18m",
  "Anonymous · 17h",
  "ADVICE",
  "Public feed",
  "View all →",
  "YOUR COINS",
  "1,279,935",
  "whispers from across the app",
]) {
  ok(`home copy: “${copy}”`, html.includes(copy));
}
for (const tabName of ["For you", "Trending", "New", "Discussed"]) {
  ok(`feed sort tab: ${tabName}`, html.includes(`>${tabName}</button>`));
}
ok("the explore strip offers Friends and Games", html.includes(">Friends</span>") || html.includes('explore-name">Friends'));

console.log("discover tab");
for (const copy of [
  "Discover",
  "EXPLORE",
  "Your world, expanded.",
  "Search people, topics, games…",
  "Connect, chat and discover new people.",
  "Whisper Games",
  "Play, have fun and win rewards.",
  "SUPPORT",
  "Feedback",
  "Contact support",
  "Help center",
  "Community guidelines",
  "LEGAL",
  "Privacy policy",
  "Terms of service",
]) {
  ok(`discover copy: “${copy}”`, html.includes(copy));
}

console.log("inbox tab");
for (const copy of [
  "Your anonymous messages",
  "Someone sent you a whisper",
  "Tap to reveal",
  "YOUR WHISPER LINK",
  "A little curiosity starts here.",
  "whisper.app/u/fonzie",
]) {
  ok(`inbox copy: “${copy}”`, html.includes(copy));
}

console.log("whispers tab");
for (const copy of ["Received", "Sent", "Public", "Anonymous whisper", "Unlock hint", "Reply", "ACTIVITY THIS WEEK", "public posts"]) {
  ok(`whispers copy: “${copy}”`, html.includes(copy));
}
ok("hint unlock shows the coin cost", html.includes("cost-pill") && html.includes("−5"));
ok("hidden panels stay hidden despite flex display", html.includes(".w-panel[hidden] { display: none; }"));

console.log("coins tab");
for (const copy of [
  "Whisper Coins",
  "PREMIUM WALLET",
  "Current balance",
  "hints, image sends, inbox access",
  "7YSK – EA2V – DVB1 – QCEP",
  "Copy address",
  "Transfer",
  "BUY COINS",
  "₦1,000",
  "₦3,000",
  "₦5,000",
  "₦10,000",
  "POPULAR",
  "Buy now",
  "Charged via Paystack",
  "WALLET HISTORY",
  "4 of 20+",
  "Unlock hint",
  "Coin purchase",
  "Sep 16, 2026",
  "+300",
]) {
  ok(`coins copy: “${copy}”`, html.includes(copy));
}

console.log("interactions are wired in the inline script");
const script = html.split("<script>")[1].split("</script>")[0];
new vm.Script(script); // throws on syntax errors
ok("script compiles", true);
for (const behavior of [
  ["switchTab", "tab switching runs on JS state"],
  ["feed-tab", "feed sort tabs toggle on click"],
  ["whisper-seg", "received/sent/public toggle exists"],
  ["like-btn", "hearts toggle liked state"],
  ["Copied!", "copy address flips to Copied!"],
  ["Added!", "buy buttons confirm with Added!"],
  ["reveal-btn", "inbox whispers reveal on tap"],
  ["navigator.clipboard", "copying uses the clipboard API"],
]) {
  ok(behavior[1], script.includes(behavior[0]));
}
ok("the likes count increments", /n \+ \(liked \? 1 : -1\)/.test(script));
ok("the copied label resets after 1.5s", /flashLabel\(copyAddress, "Copied!", 1500\)/.test(script));

console.log("\nMOBILE APP GUARDS PASSED");
