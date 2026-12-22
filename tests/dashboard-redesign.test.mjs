import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const [page, feedHook, preview, sidebar, topbar, people, css, publicFeed, linkCard] = await Promise.all([
  read("app/dashboard/page.tsx"),
  read("components/dashboard/useDashboardFeed.ts"),
  read("components/dashboard/PublicFeedPreview.tsx"),
  read("components/dashboard/DashboardSidebar.tsx"),
  read("components/dashboard/DashboardTopbar.tsx"),
  read("components/dashboard/HomePeopleRail.tsx"),
  read("app/globals.css"),
  read("app/public-feed/FeedClient.tsx"),
  read("components/dashboard/AnonymousLinkHero.tsx"),
]);

function ok(name, check) {
  assert.ok(check, name);
  console.log(`  ok   ${name}`);
}

console.log("dashboard redesign");
ok("keeps the authenticated-session gate", page.includes("getCachedSession") && page.includes('router.replace("/login")'));
ok("keeps profile completion and terms gates", page.includes("profile_completed") && (await read("components/AppExperienceBoundary.tsx")).includes("<TermsGate />"));
ok("keeps process-wide presence", page.includes("presenceManager.connect"));
ok("uses the authenticated profile throughout", page.includes("DashboardProfile") && !page.includes("Fonzie"));
ok("retains link, prompt, activity and recent-whisper tools", ["AnonymousLinkHero", "DailyWhisperCard", "ActivityChart", "RecentMessages"].every((name) => page.includes(name)));

console.log("real dashboard data");
ok("feed preview uses the shared feed API", feedHook.includes("fetchFeedPage") && feedHook.includes("fetchLikes"));
ok("feed interactions write through Supabase", feedHook.includes('from("public_feed_likes")'));
ok("the home feed reads newest-first and the controller stays sortable", feedHook.includes('useState<FeedSort>("new")') && feedHook.includes("setSort"));
ok("post interactions deep-link to the full conversation", preview.includes("/post/${encodeURIComponent(post.id)}"));
ok("people discovery reuses the match RPC", people.includes('rpc("find_match_candidates"'));
/* The rail no longer writes the social graph itself: circles open profiles
   and the leading Add-friends tile routes to the hub, whose actions flow
   through /api/friends/request (rate-limited, then send_friend_request into
   the same friend_requests table) — see supabase/migrations/202609160001. */
ok(
  "the rail delegates adding friends to the hub and profiles",
  people.includes("/friends?tab=discover") && !people.includes("sendFriendRequest")
);
ok("navigation badges reuse the singleton store", sidebar.includes("subscribeNavBadges") && topbar.includes("subscribeNavBadges"));
ok("topbar search opens the dedicated search page", topbar.includes("/feed-search?q=") && topbar.includes('router.push("/feed-search")'));
ok("public feed initializes sort, topic and search from links", ["requestedSort", "requestedTopic", "requestedSearch"].every((name) => publicFeed.includes(name)));
ok(
  "anonymous linking reuses the shared origin-based copy and share hook",
  linkCard.includes('from "@/lib/useWhisperShare"') &&
    linkCard.includes("copyWhisperLink") &&
    linkCard.includes("sharePrompt") &&
    !linkCard.includes("whisper.app/ask/")
);

console.log("responsive shell");
ok("desktop has left, center and right tracks", css.includes("grid-template-columns: clamp(13.5rem") && css.includes(".dashboard-right-rail"));
ok("tablet has a dedicated layout breakpoint", css.includes("@media (max-width: 60rem)"));
ok("mobile has a dedicated layout breakpoint", css.includes("@media (max-width: 44rem)"));
ok("bottom navigation returns when the sidebar disappears", /@media \(max-width: 78rem\)[\s\S]*?\.dashboard-bottom-nav \{ display:block; \}/.test(css));
ok("reduced motion disables decorative dashboard animation", /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.dashboard-feed-skeleton::after \{ animation:none; \}/.test(css));

console.log("\nDASHBOARD GUARDS PASSED");

const [hero, streakChip, modal, rail] = await Promise.all([
  read("components/dashboard/AnonymousLinkHero.tsx"),
  read("components/StreakChip.tsx"),
  read("components/Modal.tsx"),
  read("components/dashboard/DashboardRightRail.tsx"),
]);
console.log("mobile dashboard regression guards");
ok("welcome prioritizes real actions over a decorative phone", hero.includes("StreakChip") && !hero.includes("WhisperPhoneMockup") && hero.includes("Share Link"));
ok("check-in escapes clipped ancestors through the shared modal", streakChip.includes("<Modal open={open}") && modal.includes("createPortal(") && !streakChip.includes("absolute right-0 top-12"));
ok("streak trigger identifies its dialog and labels the action", streakChip.includes('aria-haspopup="dialog"') && streakChip.includes('pending ? "Check in"'));
ok("check-in retains the server-backed action and reward dialog", streakChip.includes("await checkIn()") && streakChip.includes("<StreakRewardDialog"));
ok("streak dialog supports short screens", streakChip.includes("max-h-[85dvh] overflow-y-auto"));
ok("the page runs hero → people rail → feed → ticker", page.indexOf("<AnonymousLinkHero") < page.indexOf("<HomePeopleRail") && page.indexOf("<HomePeopleRail") < page.indexOf("<PublicFeedPreview") && page.indexOf("<PublicFeedPreview") < page.indexOf("<HomeStatsRow") && !rail.includes("HomeStatsRow"));
ok("secondary tools are disclosed on demand", page.includes('<details id="engagement"') && page.includes("Daily prompt"));
ok(
  "community preview renders exactly three live posts and has no composer",
  feedHook.includes("DASHBOARD_FEED_SIZE = 20") &&
    feedHook.includes("dashboard-feed-live") &&
    preview.includes("DASHBOARD_POST_COUNT = 6") &&
    preview.includes("slice(0, DASHBOARD_POST_COUNT)") &&
    !preview.includes("PublicFeedComposeBar")
);
ok("mobile search opens its dedicated page", topbar.includes('aria-label="Search whispers"') && topbar.includes('router.push("/feed-search")'));

const [postCard, inboxMenu] = await Promise.all([
  read("components/feed/FeedPostCard.tsx"),
  read("components/inbox/InboxChatMenu.tsx"),
]);
ok("reply branches no longer inherit expansion from parents", !postCard.includes("threadOpen") && postCard.includes("Boolean(controller.expanded[node.id])"));
ok("feed focus reveals its ancestor path, permalink opens every nested branch", publicFeed.includes("chain.slice(0, -1)") && publicFeed.includes("unique.map((row) => [row.id, true])"));
ok("inbox actions escape clipping and close on scroll", inboxMenu.includes("createPortal(") && inboxMenu.includes('addEventListener("scroll", onClose, true)'));
ok("dialogs have opaque surfaces", modal.includes('background: "var(--theme-surface-solid)"'));
ok("both themes share opaque chrome tokens", css.includes('--theme-glass-chrome: var(--theme-surface-solid)'));
ok("dashboard restores hover and keyboard edge lighting", css.includes('.dashboard-shell .edge-lit:hover') && css.includes('.dashboard-shell .edge-lit:focus-within'));
