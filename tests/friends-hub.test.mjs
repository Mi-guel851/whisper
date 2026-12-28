/**
 * Guards for the Friends hub.
 *
 * The screen was rebuilt rather than restyled, so these check the properties
 * that made the rebuild worth doing — the ones that would quietly rot back:
 *
 *   1. the hero's counters are navigation, not decoration;
 *   2. one search field narrows every list, and says so out loud;
 *   3. the online rail leads with faces and hands the remainder to Active;
 *   4. the request summary states who is waiting, in the reader's terms;
 *   5. a row's tap target and its controls are siblings — never nested, which
 *      is what makes a missed button press fire the row action instead;
 *   6. rosters are ONE glass panel with hairline separators, not a stack of
 *      individually shadowed cards (cheaper to scroll, calmer to read);
 *   7. every class the new components use actually exists in globals.css;
 *   8. removal goes through an RPC that can delete both directions, and the
 *      legacy fallback verifies its own result instead of trusting a silent
 *      zero-row delete.
 *
 * The components render for real, through the same TS loader the other UI
 * guards use, so this is markup being read rather than source being grepped.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const require = createRequire(import.meta.url);
const Module = require("node:module");
const root = fileURLToPath(new URL("../", import.meta.url));
const resolve = Module._resolveFilename;
Module._resolveFilename = function (id, ...args) {
  return resolve.call(this, id.startsWith("@/") ? path.join(root, id.slice(2)) : id, ...args);
};
for (const ext of [".ts", ".tsx"]) {
  Module._extensions[ext] = (module, filename) => {
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    });
    module._compile(outputText, filename);
  };
}

/* Modal portals and bails without a `document`; a stub passes the guard and the
   portal becomes the identity so a sheet renders inline. Nothing in these
   renders runs an effect. */
if (typeof globalThis.document === "undefined") {
  globalThis.document = {
    addEventListener: () => {},
    removeEventListener: () => {},
    documentElement: { style: {} },
    body: { style: {} },
  };
}
require("react-dom").createPortal = (node) => node;

const FriendsHero = require("../components/friends/FriendsHero.tsx").default;
const FriendSearchField = require("../components/friends/FriendSearchField.tsx").default;
const OnlineNowRail = require("../components/friends/OnlineNowRail.tsx").default;
const FriendRequestsCard = require("../components/friends/FriendRequestsCard.tsx").default;
const FriendRowModule = require("../components/friends/FriendRow.tsx");
const FriendRow = FriendRowModule.default;
const FriendList = FriendRowModule.FriendList;
const FriendsSkeleton = require("../components/friends/FriendsSkeleton.tsx").default;
const FriendActionSheet = require("../components/friends/FriendActionSheet.tsx").default;

const globals = fs.readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const page = fs.readFileSync(new URL("../app/friends/page.tsx", import.meta.url), "utf8");
const removalSql = fs.readFileSync(
  new URL("../supabase/migrations/202609180001_friend_removal.sql", import.meta.url),
  "utf8"
);

const noop = () => {};
const html = (element) => renderToStaticMarkup(element);

function ok(name, check) {
  assert.ok(check, name);
  console.log(`  ok   ${name}`);
}

console.log("the hero counts are navigation, not decoration");

const hero = html(
  React.createElement(FriendsHero, {
    tab: "active",
    counts: { friends: 6, online: 7, requests: 2 },
    onSelectTab: noop,
    onInvite: noop,
    inviteReady: true,
  })
);
ok("all three counters render", (hero.match(/class="friends-stat"/g) || []).length === 3);
ok("only the open section's counter is lit", (hero.match(/data-active="true"/g) || []).length === 1);
ok("each counter names the section it opens", /open friends/.test(hero) && /open active/.test(hero) && /open requests/.test(hero));
ok("the aurora is presentational only", /class="friends-aurora" aria-hidden="true"/.test(hero));

const heroWaiting = html(
  React.createElement(FriendsHero, {
    tab: "discover",
    counts: { friends: 0, online: 0, requests: 0 },
    onSelectTab: noop,
    onInvite: noop,
    inviteReady: false,
  })
);
ok("invite waits for a shareable link instead of failing on tap", /class="friends-invite" disabled/.test(heroWaiting));

console.log("one search field narrows every list");

const searchIdle = html(React.createElement(FriendSearchField, { value: "", onChange: noop }));
ok("the field is labelled for assistive tech", /aria-label="Search friends"/.test(searchIdle));
ok("an empty field offers no clear button", !/Clear search/.test(searchIdle));

const searchActive = html(
  React.createElement(FriendSearchField, { value: "echo", onChange: noop, resultCount: 3 })
);
ok("the count is announced politely as the query narrows", /aria-live="polite"[^>]*>3</.test(searchActive));
ok("a filled field can be cleared", /aria-label="Clear search"/.test(searchActive));

console.log("the online rail leads with faces and hands off the rest");

const rail = html(
  React.createElement(OnlineNowRail, {
    people: [
      { id: "a", name: "EchoHalo", avatarUrl: "/a.svg", online: true, verified: false },
      { id: "b", name: "EmberGhost", avatarUrl: "/b.svg", online: true, verified: false },
    ],
    moreCount: 4,
    onOpen: noop,
    onSeeAll: noop,
  })
);
ok("one tile per online friend", (rail.match(/class="rail-tile"/g) || []).length === 2);
ok("presence rides on the face", (rail.match(/presence-dot/g) || []).length === 2);
ok("the remainder becomes a single +N tile", /rail-tile-more/.test(rail) && /\+4/.test(rail));
ok("friends in the rail plus everyone else online is the count", /friend-section-count[^>]*>6 people</.test(rail));

ok(
  "an empty rail renders nothing at all",
  html(
    React.createElement(OnlineNowRail, { people: [], moreCount: 0, onOpen: noop, onSeeAll: noop })
  ) === ""
);

console.log("the request summary speaks in the reader's terms");

const one = html(
  React.createElement(FriendRequestsCard, { count: 1, names: ["VoidWisp"], avatarUrls: ["/v.svg"], onOpen: noop })
);
ok("a single request is singular", /1 friend request/.test(one) && /VoidWisp wants to connect/.test(one));

const two = html(
  React.createElement(FriendRequestsCard, {
    count: 2,
    names: ["VoidWisp", "NeonDrift"],
    avatarUrls: ["/v.svg", "/n.svg"],
    onOpen: noop,
  })
);
ok("several requests are counted, then named", /2 friend requests/.test(two) && /VoidWisp and 1 other want to connect/.test(two));
ok("the card is one press target, so no button is nested in it", (two.match(/<button/g) || []).length <= 2);

console.log("a row's controls live outside its tap target");

const row = html(
  React.createElement(
    FriendList,
    { isEmpty: false },
    React.createElement(FriendRow, {
      avatarUrl: "/a.svg",
      name: "EchoHalo",
      subtitle: "Active now",
      online: true,
      verified: true,
      onPress: noop,
      actions: React.createElement("button", { type: "button", className: "friend-ico" }),
    })
  )
);
ok("the roster is one continuous panel", /<ul class="person-list friend-list"/.test(row));
ok("the row is a list item inside it", /<li class="friend-row"/.test(row));
ok(
  "the tap target closes before the controls begin",
  row.indexOf("friend-row-main") < row.indexOf("friend-row-actions") &&
    row.indexOf("friend-row-actions") > row.indexOf("</button>")
);

const requestRow = html(
  React.createElement(
    FriendList,
    { isEmpty: false },
    React.createElement(FriendRow, {
      avatarUrl: "/v.svg",
      name: "VoidWisp",
      subtitle: "Wants to be friends",
      tone: "request",
      actions: React.createElement("button", { type: "button", className: "friend-ico" }),
    })
  )
);
ok("an incoming ask is marked for the accent rail", /data-tone="request"/.test(requestRow));
ok("an inert row is not a fake button", !/friend-row-main"[^>]*role="button"/.test(requestRow));

console.log("loading mirrors the shape it replaces");
const skeleton = html(React.createElement(FriendsSkeleton, { rows: 3, showRail: true }));
ok("the rail's placeholders are drawn", (skeleton.match(/friends-skeleton-tile/g) || []).length === 5);
ok("three row placeholders, as asked", (skeleton.match(/friends-skeleton-copy/g) || []).length === 3);
ok("it is hidden from assistive tech", /class="friends-skeleton" aria-hidden="true"/.test(skeleton));

console.log("the per-person sheet confirms nothing by itself");
const sheet = html(
  React.createElement(FriendActionSheet, {
    open: true,
    onClose: noop,
    name: "EchoHalo",
    subtitle: "Active now · Friend",
    avatarUrl: "/a.svg",
    online: true,
    verified: false,
    actions: [
      { key: "message", label: "Message", icon: require("lucide-react").MessageCircle, onSelect: noop },
      { key: "remove", label: "Remove friend", icon: require("lucide-react").UserMinus, onSelect: noop, tone: "danger" },
    ],
  })
);
ok("every action renders as its own row", (sheet.match(/class="friend-sheet-action"/g) || []).length === 2);
ok("destructive rows are flagged for the error treatment", /data-danger="true"/.test(sheet));
ok("the footer is where a block gets undone", /href="\/blocklist"/.test(sheet));

console.log("no component references a class nobody wrote");

const classSources = [
  page,
  ...fs
    .readdirSync(new URL("../components/friends", import.meta.url))
    .filter((name) => name.endsWith(".tsx"))
    .map((name) => fs.readFileSync(new URL(`../components/friends/${name}`, import.meta.url), "utf8")),
];
const defined = new Set((globals.match(/\.[a-zA-Z][\w-]*/g) || []).map((match) => match.slice(1)));
const hubPrefixes = ["friends-", "friend-", "rail-", "avatar-", "presence-", "requests-", "match-", "seg-"];
const referenced = new Set();
for (const source of classSources) {
  for (const match of source.matchAll(/className="([^"]+)"/g)) {
    for (const token of match[1].split(/\s+/)) {
      if (hubPrefixes.some((prefix) => token.startsWith(prefix))) referenced.add(token);
    }
  }
}
const undefinedClasses = [...referenced].filter((token) => !defined.has(token));
ok(
  `${referenced.size} hub classes are all defined in globals.css`,
  undefinedClasses.length === 0
);
if (undefinedClasses.length) console.log("     missing:", undefinedClasses.join(", "));

console.log("the hub's material rules hold");
ok(
  "rosters are separated by hairlines, not by shadows",
  /\.person-list > \* \+ \* \{\s*border-top: 1px solid var\(--theme-glass-border\)/.test(globals)
);
ok("the control deck is the sticky chrome", /\.friends-deck \{[^}]*position: sticky/.test(globals) && /\.friends-deck \{[^}]*--theme-glass-chrome/.test(globals));
ok(
  "rows highlight on press instead of shrinking",
  /\.friend-row-main:active[\s\S]{0,80}scale: 1/.test(globals)
);
ok("the live dot is the only loop, and honour the reduced-motion rule", /prefers-reduced-motion: no-preference[\s\S]{0,120}friendLivePulse/.test(globals));
/* 2026-12-28 reversal, at the product owner's direction: no gradient ring around
   a profile picture anywhere — "let it be plain ... so that in case whisper has a
   story feature in future, that could be used". The online state is now stated by
   the live dot above (which keeps its pulse), and `.avatar-ring[data-online]`
   must NOT reintroduce a ring. */
ok(
  "the online state is the dot, not a ring around the face",
  !/\.avatar-ring\[data-online\][\s\S]{0,200}conic-gradient/.test(globals) &&
    /\.avatar-ring\[data-online\] \{[\s\S]{0,80}background: var\(--hairline\)/.test(globals)
);

console.log("search reaches every list on the screen");
ok("the predicate is shared by all four sections", (page.match(/matchesQuery\(/g) || []).length >= 6);
ok("an empty result explains itself and offers a way out", /NoMatches/.test(page) && /Clear search/.test(page));

console.log("removal has a real server path");
ok("the page calls the removal RPC", /rpc\("remove_friend"/.test(page));
ok(
  "the legacy fallback verifies its own delete instead of trusting a silent no-op",
  /stillThere/.test(page) && /Nothing was changed/.test(page)
);
ok("blocking is the server's, via the shared helper", /blockUser\(/.test(page) && !/from\("blocked_users"\)\.insert/.test(page));
ok("the RPC is definer + self-only", /security definer/i.test(removalSql) && /auth\.uid\(\)/.test(removalSql));
ok("it removes both directions in one statement", /friend_id = friend_id/.test(removalSql.replace(/\s+/g, " ")) || /or \(f\.user_id = friend_id and f\.friend_id = v_self\)/.test(removalSql));
ok("and clears only a live request between the pair", /fr\.status = 'pending'/.test(removalSql));
ok("it is not callable by anon", /revoke all on function public\.remove_friend\(uuid\) from public, anon/.test(removalSql));

console.log("FRIENDS HUB GUARDS PASSED");
