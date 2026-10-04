# Visual Reference — Whisper Mobile Home Screen

> Reference image supplied by the user on 2026-10-04 (attached in chat as
> `file_00000000df1882108d28a4e65c21849a.png`). This note captures the design
> language so future work matches it exactly. Treat this as the source of
> truth for look & feel unless the user overrides it.

## Screen captured
Mobile (Android-style status bar) home/dashboard screen of the **Whisper**
anonymous-message app, ~430px wide portrait layout.

## Overall style
- **Aesthetic:** soft "glassmorphism + candy 3D" — dreamy pastel aurora
  background with frosted translucent cards and glossy inflated 3D icons.
- **Background:** pale lavender/periwinkle gradient (#EFEAFB → #E4E1F7 →
  hints of pink #F6E7F6), large soft blurred blobs (pink top-left, violet
  right edge), tiny white sparkle/star accents scattered.
- **Cards:** translucent white (~60–75% opacity), border-radius ~24–28px,
  very soft diffuse shadow, faint colored corner tints (pink / sky blue),
  hairline light border.
- **Type:** rounded geometric sans. Headings extra-bold in deep indigo
  (#1E1B4B / #241E4E). Body/subtext muted indigo-slate (#6B6A8A).
  Eyebrow labels: uppercase, letter-spaced, small, violet (#7C6BE0).
- **Primary gradient:** blue → violet → magenta (#2F7CF6 → #7A3BF0 →
  #B44BF2), used on CTAs, active tab pill, avatar ring, orbs.

## Component inventory (top → bottom)
1. **Status bar:** time 12:17, WhatsApp + dots icons left; KB/s, mute bell,
   signal bars, 4G, battery 88 right.
2. **Header:** 3D ghost/blob mascot logo (cyan-violet gradient, cute face) +
   wordmark "Whisper" (bold indigo). Right: three circular frosted icon
   buttons — search, dark-mode moon, notification bell with pink dot badge —
   then avatar photo in gradient ring.
3. **Hero card:** eyebrow "YOUR LITTLE CORNER OF WHISPER"; floating white
   pill top-right "🔥 7 Day streak" with yellow dot; H1 "Hey, Aniekeme ✦";
   sub "Your inbox is open. Let the honest thoughts in."; primary gradient
   pill button "Open whispers →" with inbox icon; ghost action "Share my
   link" with share icon.
4. **"At a glance" section:** heading left, "Your activity ›" link right.
   Three stat cards: glossy 3D icon (violet chat bubble / blue eye / pink
   bar chart), uppercase label (WHISPERS / LINK VIEWS / POST VIEWS), big
   number (25 / 28 / 0), violet delta line ("+3 this week", "+0 today",
   "+0 posts live now").
5. **Whisper-link card:** eyebrow with link icon "YOUR WHISPER LINK";
   heading "A little curiosity starts here."; inset URL pill
   "whisper.app/u/ani0077" with link icon; two buttons — soft "Copy"
   (frosted, indigo text) and gradient "Share"; glossy violet sparkle orb
   floating at card's top-right corner.
6. **Public Whispers:** heading + circular frosted refresh button +
   "View all →"; segmented tab bar in frosted pill: **For You** (active,
   gradient pill, white text), Trending, New, Discuss (inactive, muted).
7. **Bottom nav:** floating frosted rounded bar, 6 tabs with glossy 3D
   icons: Home (active — gradient house icon on tinted rounded square +
   violet underline), Discover (compass), Inbox (chat bubble, red badge 1),
   Whispers (ghost, red dot), Profile (person), Coins (gold coin). Labels
   small; active label indigo-bold, others muted.
8. **Home indicator:** dark rounded bar centered at bottom.

## Rules to follow when building to this reference
- Radius scale: cards 24–28px, buttons/pills fully round or 16–18px.
- Never flat solid buttons: primary = blue→magenta gradient + soft glow
  shadow; secondary = frosted white with indigo text.
- Icons are glossy/inflated 3D renders with highlights, not line icons
  (exception: small inline UI glyphs like share/copy/link, which are
  simple indigo strokes).
- Badges: pink/red dots or count pills on bells & tabs.
- Keep generous whitespace; sections separated by ~24–32px.
- Dark mode exists (moon toggle) — mirror palette with deep indigo glass.
