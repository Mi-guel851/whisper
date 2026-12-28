/**
 * Regenerates the static dashboard design preview.
 *
 *   node design/gen-dashboard-preview.mjs
 *
 * The preview is a dead, hand-mirrored copy of the dashboard's real markup
 * (same class contract, same component output) wired to the app's *compiled*
 * stylesheet from `.next/static/chunks/*.css` — run `npm run build` first so
 * the preview reviews exactly what ships. It exists for visual review only:
 * no data, no behaviour, no routes. The real 3D dock glyphs and the real
 * lucide icons are rendered from the real components so the preview cannot
 * drift from the product's icon language.
 *
 * Serve it with `python3 design/serve-dashboard-preview.py` and open the
 * live preview; the outer page switches phone / tablet / desktop widths and
 * light / dark themes by reloading the shell iframe.
 */
import fs from "fs";
import path from "path";
import Module from "module";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import React from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

/* .ts/.tsx loader — same trick the render-guard tests use. */
const resolve = Module._resolveFilename;
Module._resolveFilename = function (id, ...args) {
  return resolve.call(this, id.startsWith("@/") ? path.join(root, id.slice(2)) : id, ...args);
};
for (const ext of [".ts", ".tsx"]) {
  Module._extensions[ext] = (module, filename) => {
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerFiles: undefined,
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

const lucide = require("lucide-react");
const BottomNavIcon = require(path.join(root, "components/navigation/BottomNavIcon.tsx")).default;

const icon = (name, size = 18, extra = {}) =>
  render(React.createElement(lucide[name], { size, ...extra }));

const glyph = (name) => render(React.createElement(BottomNavIcon, { name }));

/* Tiny self-contained stand-ins for profile photos: gradient discs as data
   URIs, so the preview never phones home for avatars. */
const avatar = (a, b, initials, w = 64, h = 64) =>
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><text x="50%" y="57%" font-family="sans-serif" font-size="26" font-weight="700" fill="#fff" text-anchor="middle">${initials}</text></svg>`
  );

const cssChunks = fs
  .readdirSync(path.join(root, ".next/static/chunks"))
  .filter((f) => f.endsWith(".css"))
  .map((f) => `  <link rel="stylesheet" href="/.next/static/chunks/${f}">`)
  .join("\n");

if (!cssChunks) {
  console.error("no compiled css found — run `npm run build` first");
  process.exit(1);
}

/* ---------------------------------------------------------------- icons -- */
const I = {
  search: icon("Search", 17),
  search18: icon("Search", 18),
  moon: icon("Moon", 18),
  bell: icon("Bell", 18),
  message: icon("MessageCircle", 18),
  share: icon("Share2", 16),
  inbox: icon("Inbox", 16),
  arrow: icon("ArrowRight", 15),
  arrow14: icon("ArrowRight", 14),
  link: icon("Link2", 14),
  link16: icon("Link2", 16),
  copy: icon("Copy", 16),
  refresh: icon("RefreshCw", 16),
  heart: icon("Heart", 16),
  reply: icon("MessageCircle", 16),
  bars: icon("BarChart3", 16),
  bars13: icon("BarChart3", 13),
  eye13: icon("Eye", 13),
  msg13: icon("MessageSquare", 13),
  sparkles: icon("Sparkles", 19),
  flame: icon("Flame", 17, { fill: "currentColor", className: "text-orange-300" }),
  crown: icon("Crown", 22),
  plus: icon("UserPlus", 15),
  ghostMark:
    '<svg viewBox="0 0 32 32" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M16 4.1c-5.5 0-9.2 4.2-9.2 9.6v12.2c0 .9 1 1.4 1.8.9l2.6-1.9a1.3 1.3 0 0 1 1.5.1l2.4 1.7a1.5 1.5 0 0 0 1.8 0l2.4-1.7a1.3 1.3 0 0 1 1.5.1l2.6 1.9c.8.5 1.8 0 1.8-.9V13.7c0-5.4-3.7-9.6-9.2-9.6Z"/></svg>',
};

const AV = {
  /* Deliberately non-square: proves the header frame covers/clips any source
   aspect ratio instead of stretching or overflowing. */
  me: avatar("#8b5cf6", "#ec4899", "A", 96, 64),
  p1: avatar("#38bdf8", "#6366f1", "K"),
  p2: avatar("#f472b6", "#a855f7", "M"),
  p3: avatar("#22d3ee", "#8b5cf6", "T"),
};

/* --------------------------------------------------------------- snippets -- */
const logo = (tagline) => `
        <span class="logo-mark-group">
          <span class="logo-mark" style="width:2rem;height:2rem;border-radius:.7rem">${I.ghostMark}</span>
          <span style="display:grid;gap:.1rem">
            <span class="logo-mark-wordmark">Whisper</span>
            ${tagline ? '<span style="color:var(--theme-text-muted);font-size:.56rem;letter-spacing:.14em;text-transform:uppercase">anonymous messages</span>' : ""}
          </span>
        </span>`;

const topbar = `
      <header class="dashboard-topbar">
        <a href="#top" class="dashboard-brand" aria-label="Whisper home">${logo(false)}</a>
        <form id="dashboard-search" class="dashboard-global-search " role="search" onsubmit="return false">
          ${I.search}
          <input type="search" placeholder="Search whispers, topics…" aria-label="Search public whispers">
          <kbd>Enter</kbd>
        </form>
        <div class="dashboard-top-actions">
          <button type="button" class="dashboard-top-action dashboard-search-toggle" aria-label="Toggle search">${I.search18}</button>
          <button type="button" class="dashboard-top-action dashboard-theme-toggle" aria-label="Use dark theme">${I.moon}</button>
          <a href="#inbox" class="dashboard-top-action" aria-label="Open messages">${I.message}<span>2</span></a>
          <button type="button" class="dashboard-top-action" aria-label="Notifications">${I.bell}<span>1</span></button>
          <a href="#profile" class="dashboard-top-profile" aria-label="Open your profile">
            <span class="dashboard-top-avatar"><img src="${AV.me}" alt=""></span>
          </a>
        </div>
      </header>`;

const sidebar = `
      <aside class="dashboard-sidebar" aria-label="Dashboard navigation">
        <a href="#top" class="dashboard-sidebar-brand" aria-label="Whisper home">${logo(true)}</a>
        <nav class="dashboard-side-nav" aria-label="Discover Whisper">
          <a href="#top" class="dashboard-side-link is-active">${icon("Home", 18)}<span>Home</span></a>
          <a href="#feed" class="dashboard-side-link">${icon("Sparkles", 18)}<span>For You</span></a>
          <a href="#feed" class="dashboard-side-link">${icon("Flame", 18)}<span>Trending</span></a>
          <a href="#feed" class="dashboard-side-link">${icon("Rocket", 18)}<span>New</span></a>
          <a href="#feed" class="dashboard-side-link">${icon("MessageSquareText", 18)}<span>Discussed</span></a>
        </nav>
        <div class="dashboard-side-divider"></div>
        <nav class="dashboard-side-nav" aria-label="Your Whisper account">
          <a href="#inbox" class="dashboard-side-link">${icon("MessageCircle", 18)}<span>Messages</span><span class="dashboard-side-badge" aria-label="2 unread">2</span></a>
          <a href="#notifications" class="dashboard-side-link">${icon("Bell", 18)}<span>Notifications</span><span class="dashboard-side-badge" aria-label="1 unread">1</span></a>
          <a href="#discover" class="dashboard-side-link">${icon("Compass", 18)}<span>Explore</span></a>
          <a href="#profile" class="dashboard-side-link">${icon("User", 18)}<span>Profile</span></a>
          <a href="#settings" class="dashboard-side-link">${icon("Settings", 18)}<span>Settings</span></a>
        </nav>
        <div class="dashboard-side-spacer"></div>
        <a href="#premium" class="dashboard-premium-mini">
          <span class="dashboard-premium-mini-icon">${icon("Gem", 18)}</span>
          <span><strong>Whisper Premium</strong><small>More coins, images, expression</small></span>
          ${icon("ArrowRight", 14)}
        </a>
        <div class="dashboard-side-profile">
          <img class="dashboard-side-avatar" src="${AV.me}" alt="">
          <span style="min-width:0"><strong>Aniekeme</strong><span>@aniekeme</span></span>
          <button type="button" class="dashboard-side-logout" aria-label="Log out">${icon("LogOut", 17)}</button>
        </div>
      </aside>`;

const wordWall = `
        <div class="dashboard-word-wall" aria-hidden="true">
          <span class="dashboard-word-wall-word" style="position:absolute;right:20%;top:30%;transform:rotate(-9deg)">honestly</span>
          <span class="dashboard-word-wall-word" style="position:absolute;right:8%;top:58%;transform:rotate(7deg)">no judgment</span>
          <span class="dashboard-word-wall-word" style="position:absolute;right:30%;bottom:2%;transform:rotate(-4deg)">just between us</span>
        </div>`;

const hero = `
        <section class="dashboard-hero dashboard-welcome-card" aria-labelledby="dashboard-welcome">${wordWall}
          <div class="dashboard-welcome-top">
            <span class="dashboard-welcome-eyebrow">YOUR LITTLE CORNER OF WHISPER</span>
            <div class="dashboard-welcome-streak">
              <div class="relative">
                <button type="button" aria-haspopup="dialog" aria-expanded="false" aria-label="Day 7 of 7. Show progress"
                  class="relative inline-flex min-h-11 items-center gap-1.5 rounded-2xl border border-white/10 bg-white/5 px-2.5 text-white transition hover:bg-white/10">
                  <span class="flex items-center">${I.flame}</span>
                  <span class="text-sm font-black tabular-nums leading-none">7</span>
                  <span class="text-xs font-semibold">Day streak</span>
                </button>
              </div>
            </div>
          </div>
          <div class="dashboard-welcome-copy">
            <h1 id="dashboard-welcome">Hey, Aniekeme <span aria-hidden="true">✦</span></h1>
            <p>Your inbox is open. Let the honest thoughts in.</p>
          </div>
          <div class="dashboard-hero-actions">
            <span class="premium-button premium-button-primary px-3.5 py-2 text-[0.8125rem] gap-1.5">${I.inbox}<span>Open whispers</span>${I.arrow}</span>
            <a href="#whisper-link" class="dashboard-hero-share-link">${I.share} Share my link</a>
          </div>
        </section>`;

const statTile = (tone, chipIcon, label, value, delta) => `
          <div>
            <div class="edge-lit h-full" style="--edge-opacity:0.4;--edge-speed:14s;border-radius:var(--radius-2xl)">
              <div class="edge-lit-inner h-full p-3.5" style="border-radius:calc(var(--radius-2xl) - 1px)">
                <div class="flex items-center gap-1.5 eyebrow">
                  <span class="stat-icon-chip" data-tone="${tone}">${chipIcon}</span>
                  ${label}
                </div>
                <div class="stat-value mt-2 text-white">${value}</div>
                <div class="mt-1.5 text-xs font-semibold" style="color:var(--theme-accent-purple)">${delta}</div>
              </div>
            </div>
          </div>`;

const overview = `
        <section class="dashboard-overview" aria-labelledby="overview-title">
          <div class="dashboard-section-heading">
            <h2 id="overview-title">At a glance</h2>
            <a href="#engagement" class="dashboard-view-all">Your activity ↗</a>
          </div>
          <div class="stats-row-grid stats-row-grid-compact">${statTile("violet", I.msg13, "Whispers", "25", "+3 this week")}${statTile("blue", I.eye13, "Link Views", "28", "+0 today")}${statTile("pink", I.bars13, "Post Views", "0", "+0 posts live now")}
          </div>
        </section>`;

const linkCard = `
        <section id="whisper-link" class="dashboard-personal-grid" aria-label="Your sharing tools">
          <div class="edge-lit" style="--edge-opacity:0.45;--edge-speed:15s;border-radius:var(--radius-3xl)">
            <div class="edge-lit-inner p-6" style="border-radius:calc(var(--radius-3xl) - 1px)">
              <span class="linkcard-orb" aria-hidden="true">${I.sparkles}</span>
              <div>
                <div class="eyebrow flex items-center gap-2 text-cyan-400">${I.link}<span>Your Whisper Link</span></div>
                <h2 class="section-title mt-2 text-white">A little curiosity starts here.</h2>
                <div class="linkcard-url mt-5 flex items-center gap-2 rounded-2xl px-4 py-3">
                  ${I.link16}
                  <span class="truncate text-sm text-gray-200">whisper.app/u/aniekeme</span>
                </div>
                <div class="mt-4 flex gap-3">
                  <span class="premium-button premium-button-secondary flex-1 px-3.5 py-2 text-[0.8125rem] gap-1.5">${I.copy}<span>Copy</span></span>
                  <span class="premium-button premium-button-primary flex-1 px-3.5 py-2 text-[0.8125rem] gap-1.5">${I.share}<span>Share</span></span>
                </div>
              </div>
            </div>
          </div>
        </section>`;

const feedCard = (av, name, meta, topic, body, likes, replies, views) => `
              <article class="dashboard-feed-card">
                <header class="dashboard-feed-author">
                  <img src="${av}" alt="" style="width:38px;height:38px;border-radius:50%;object-fit:cover">
                  <div class="min-w-0">
                    <div class="dashboard-feed-name"><strong>${name}</strong></div>
                    <span>${meta}</span>
                  </div>
                  <a href="#feed" class="dashboard-topic-pill">${topic}</a>
                </header>
                <a href="#feed" class="dashboard-feed-body"><p>${body}</p></a>
                <footer class="dashboard-feed-actions">
                  <button type="button" aria-label="Like this whisper" aria-pressed="false">${I.heart}<span>${likes}</span></button>
                  <a href="#feed" aria-label="${replies} replies; open thread">${I.reply}<span>${replies}</span></a>
                  <span class="dashboard-feed-metric" aria-label="${views} views">${I.bars}<span>${views}</span></span>
                  <button type="button" aria-label="Share this whisper" class="dashboard-feed-share">${I.share}<span>Share</span></button>
                </footer>
              </article>`;

const feed = `
        <section class="dashboard-feed-section" aria-labelledby="community-title">
          <div class="dashboard-section-heading">
            <div><h2 id="community-title">Public Whispers</h2></div>
            <div class="dashboard-heading-actions">
              <button type="button" class="dashboard-refresh-button" aria-label="Refresh public whispers">${I.refresh}</button>
              <a href="#feed" class="dashboard-view-all">View all ${I.arrow14}</a>
            </div>
          </div>
          <div class="dashboard-feed-tabs" role="tablist" aria-label="Sort public whispers">
            <button type="button" role="tab" aria-selected="true" class="is-active">For You</button>
            <button type="button" role="tab" aria-selected="false">Trending</button>
            <button type="button" role="tab" aria-selected="false">New</button>
            <button type="button" role="tab" aria-selected="false">Discuss</button>
          </div>
          <div class="dashboard-feed-list">${feedCard(
            AV.p1,
            "Quiet observer",
            "Anonymous · 2h",
            "💭 Confessions",
            "I rehearse conversations in the shower and still freeze when they actually happen. Anyone else? Asking for a friend.",
            42,
            7,
            316
          )}${feedCard(
            AV.p2,
            "Midnight thinker",
            "Anonymous · 5h",
            "🌙 Late night",
            "Someone in this app told me to keep going last week. I did not expect a stranger to be the reason my Tuesday turned around.",
            128,
            24,
            903
          )}
          </div>
        </section>`;

const details = `
        <details id="engagement" class="dashboard-details">
          <summary>Activity &amp; recent whispers <span>View details</span></summary>
          <div class="dashboard-insights-grid">
            <div class="edge-lit" style="--edge-opacity:0.4;--edge-speed:14s;border-radius:var(--radius-2xl)">
              <div class="edge-lit-inner p-5" style="border-radius:calc(var(--radius-2xl) - 1px)">
                <div class="flex items-center gap-1.5 eyebrow">Activity, last 7 days</div>
                <p style="margin-top:.6rem;color:var(--theme-text-muted);font-size:.72rem;line-height:1.5">
                  The real chart (whispers received per day) renders here in the live app.
                </p>
              </div>
            </div>
            <div class="edge-lit" style="--edge-opacity:0.4;--edge-speed:14s;border-radius:var(--radius-2xl)">
              <div class="edge-lit-inner p-5" style="border-radius:calc(var(--radius-2xl) - 1px)">
                <div class="flex items-center gap-1.5 eyebrow">Recent whispers</div>
                <p style="margin-top:.6rem;color:var(--theme-text-muted);font-size:.72rem;line-height:1.5">
                  The real inbox preview list renders here in the live app.
                </p>
              </div>
            </div>
          </div>
        </details>`;

const rightRail = `
      <aside class="dashboard-right-rail" aria-label="More from Whisper">
        <section class="dashboard-ghost-glow-card" aria-hidden="true">
          <div class="dashboard-ghost-glow">
            <img src="/public/brand-mark.png" alt="" width="72" height="72" class="dashboard-ghost-glow-mark">
          </div>
          <p class="dashboard-ghost-glow-caption">Whisper is listening</p>
        </section>
        <section class="dashboard-upgrade-card" aria-labelledby="dashboard-upgrade-title">
          <span class="dashboard-upgrade-crown">${I.crown}</span>
          <div>
            <h2 id="dashboard-upgrade-title">Whisper Premium</h2>
            <p>Get more coins, images, and expressive ways to connect.</p>
          </div>
          <a href="#premium">Explore Premium ${I.arrow14}</a>
        </section>
        <section aria-labelledby="people-title">
          <div class="edge-lit" style="--edge-opacity:0.4;--edge-speed:14s;border-radius:var(--radius-2xl)">
            <div class="edge-lit-inner p-4" style="border-radius:calc(var(--radius-2xl) - 1px)">
              <div class="dashboard-section-heading" style="margin-bottom:.4rem">
                <h2 id="people-title" style="font-size:.8rem">People to whisper to</h2>
              </div>
              <div class="dashboard-people-list">
                <div class="dashboard-person-row">
                  <span class="dashboard-person-avatar"><img src="${AV.p3}" alt=""><i></i></span>
                  <span style="min-width:0"><strong>Somewhere soft</strong><small>2 mutual topics</small></span>
                  <button type="button" aria-label="Send friend request">${I.plus}</button>
                </div>
                <div class="dashboard-person-row">
                  <span class="dashboard-person-avatar"><img src="${AV.p2}" alt=""></span>
                  <span style="min-width:0"><strong>Paper planes</strong><small>Online now</small></span>
                  <button type="button" aria-label="Send friend request">${I.plus}</button>
                </div>
              </div>
              <div class="dashboard-people-footer">Discover more people ${I.arrow14}</div>
            </div>
          </div>
        </section>
      </aside>`;

const navItem = (name, label, active, extra = "") => `
              <a href="#${name}"${active ? ' aria-current="page"' : ""}
                class="app-tabbar-item group relative flex min-w-0 flex-col items-center justify-center gap-1 px-1 pb-1.5 pt-2 text-[9px] font-semibold${active ? " is-active" : ""}">
                <span class="app-tabbar-icon relative flex h-7 w-7 items-center justify-center" data-nav-icon="${name}">
                  ${glyph(name)}${extra}
                </span>
                <span class="app-tabbar-label truncate">${label}</span>
                <span class="app-tabbar-pill"></span>
              </a>`;

const bottomNav = `
        <div class="dashboard-bottom-nav">
          <div class="app-tabbar-wrap pointer-events-none fixed inset-x-0 bottom-0 z-50">
            <nav aria-label="Primary navigation" class="app-tabbar pointer-events-auto">
              <div class="app-tabbar-row mx-auto grid w-full max-w-3xl grid-cols-6 items-stretch">${navItem("home", "Home", true)}${navItem(
  "discover",
  "Discover",
  false
)}${navItem("inbox", "Inbox", false, '<span class="app-tabbar-count" aria-hidden="true">1</span>')}${navItem(
  "whispers",
  "Whispers",
  false,
  '<span class="app-tabbar-dot" aria-hidden="true"></span>'
)}${navItem("profile", "Profile", false)}${navItem("coins", "Coins", false)}
              </div>
            </nav>
          </div>
        </div>`;

/* ------------------------------------------------------------------ shell -- */
const shell = `<!doctype html>
<html lang="en" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Whisper dashboard — premium preview shell</title>
${cssChunks}
  <style>
    /* The preview is a static mirror: kill what needs a live app. */
    html { background: var(--theme-bg); }
    body { margin: 0; }
  </style>
  <script>
    (function () {
      var theme = new URLSearchParams(location.search).get("theme");
      if (theme === "dark" || theme === "light") document.documentElement.dataset.theme = theme;
    })();
  </script>
</head>
<body>
  <main class="dashboard-shell theme-bg-gradient" id="top">
    <div class="dashboard-ambient" aria-hidden="true"></div>
    <div class="surface-grain" aria-hidden="true"></div>
${sidebar}
${topbar}
    <div class="dashboard-center-column">
${hero}
${overview}
${linkCard}
${feed}
${details}
    </div>
${rightRail}
${bottomNav}
  </main>
</body>
</html>
`;

/* ------------------------------------------------------------------ outer -- */
const outer = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Whisper dashboard — premium visual review</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100dvh;
      display: grid;
      grid-template-rows: auto 1fr;
      background: linear-gradient(180deg, #14102a, #0b0918);
      color: #ede9fe;
      font: 14px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
    }
    header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: .6rem 1.2rem;
      padding: .8rem 1.1rem;
      border-bottom: 1px solid rgba(255, 255, 255, .08);
    }
    header h1 { margin: 0 auto 0 0; font-size: .95rem; letter-spacing: -.01em; }
    header h1 small { display: block; color: #9d93c4; font-size: .68rem; font-weight: 500; }
    .group { display: flex; gap: .3rem; padding: .25rem; border: 1px solid rgba(255,255,255,.1); border-radius: 999px; background: rgba(255,255,255,.05); }
    .group button {
      min-height: 2rem; padding: 0 .8rem; border: 0; border-radius: 999px;
      background: transparent; color: #c9c1e8; font: inherit; font-weight: 650; cursor: pointer;
    }
    .group button[aria-pressed="true"] {
      background: linear-gradient(100deg, #2f7cf6, #7c3aed 55%, #c026d3);
      color: #fff; box-shadow: 0 6px 16px -8px rgba(124, 58, 237, .8);
    }
    main { display: grid; place-items: start center; padding: 1.1rem; overflow: auto; }
    iframe {
      border: 1px solid rgba(255, 255, 255, .14);
      border-radius: 1.4rem;
      background: #fff;
      box-shadow: 0 30px 80px -30px rgba(0, 0, 0, .8);
      height: min(calc(100dvh - 7.5rem), 900px);
      transition: width .25s cubic-bezier(.22, 1, .36, 1);
    }
    p.note { max-width: 62rem; margin: .2rem auto 1.2rem; color: #9d93c4; font-size: .72rem; text-align: center; }
  </style>
</head>
<body>
  <header>
    <h1>Whisper dashboard — premium visual review
      <small>static mirror of the real markup, wired to the app's compiled stylesheet</small>
    </h1>
    <div class="group" role="group" aria-label="Viewport width">
      <button type="button" data-w="430" aria-pressed="true">Phone</button>
      <button type="button" data-w="820" aria-pressed="false">Tablet</button>
      <button type="button" data-w="1280" aria-pressed="false">Desktop</button>
    </div>
    <div class="group" role="group" aria-label="Theme">
      <button type="button" data-theme="light" aria-pressed="true">Light</button>
      <button type="button" data-theme="dark" aria-pressed="false">Dark</button>
    </div>
  </header>
  <main>
    <iframe id="frame" title="Whisper dashboard preview" src="/design/dashboard-preview-shell.html?theme=light" style="width:430px"></iframe>
  </main>
  <p class="note">Design review only — the live dashboard keeps its real data, sessions and behaviour at /dashboard.</p>
  <script>
    var frame = document.getElementById("frame");
    var width = 430, theme = "light";
    function apply() { frame.style.width = width + "px"; frame.src = "/design/dashboard-preview-shell.html?theme=" + theme; }
    document.querySelectorAll("[data-w]").forEach(function (b) {
      b.addEventListener("click", function () {
        width = Number(b.dataset.w);
        b.parentElement.querySelectorAll("button").forEach(function (o) { o.setAttribute("aria-pressed", String(o === b)); });
        apply();
      });
    });
    document.querySelectorAll("[data-theme]").forEach(function (b) {
      b.addEventListener("click", function () {
        theme = b.dataset.theme;
        b.parentElement.querySelectorAll("button").forEach(function (o) { o.setAttribute("aria-pressed", String(o === b)); });
        apply();
      });
    });
  </script>
</body>
</html>
`;

fs.writeFileSync(path.join(root, "design/dashboard-preview-shell.html"), shell);
fs.writeFileSync(path.join(root, "design/dashboard-premium-preview.html"), outer);
console.log("wrote design/dashboard-preview-shell.html + design/dashboard-premium-preview.html");
