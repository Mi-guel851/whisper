# Discovery: why Whisper was invisible, and what actually moves the needle

2026-12-29 · audit + fix. This is the honest version: the code half is done and
verifiable; the "show up first" half is a competition you cannot win from a
repository alone, and the last section says exactly what is still missing.

---

## 1. What was actually broken (all three provable)

### 1a. Every public page told crawlers its real version was the homepage

`app/layout.tsx` declared `alternates: { canonical: "/" }` and nothing
overrode it. In the App Router, metadata inherits down the segment tree, so
`/help-center`, `/privacy`, `/terms`, `/community-guidelines` and
`/contact-support` each emitted:

```html
<link rel="canonical" href="https://whi-sper.me"/>
```

A page that names a different URL as canonical asks to be **dropped in favour of
that URL**. Whisper was publishing six public documents that all said "index the
homepage instead of me". That is the literal mechanism behind "not fully
indexed" — it was not a crawl-budget problem.

*Fix:* `lib/seo.ts` → `pageMetadata()`, which always sets the canonical to the
page's own path. Each public route now declares it (the five existing pages got a
tiny `layout.tsx`; the new pages declare it themselves). Verified in a running
server: `/help-center` emits `href="https://whi-sper.me/help-center"`.

### 1b. The front page was a spinner in the HTML

`app/page.tsx` returned `<BrandedLoader />` while it asked Supabase for a
session. That check runs in an effect, so during server rendering it never
resolves — and the document sent for `/` contained no hero, no features, no
footer. Googlebot executes JavaScript and still saw the landing. The crawlers
behind AI answers mostly do not execute JavaScript: **GPTBot, OAI-SearchBot,
ClaudeBot, PerplexityBot, CCBot** would have received a blank page.

*Fix:* the session gate is now an **overlay** rendered on top of the landing
rather than an early return. Human behaviour is byte-for-byte the same (opaque
cover, fades in late, signed-in visitors still go to `/dashboard`); the document
now contains the hero, the features, the steps and the footer for everyone.
Verified against a running dev server: `curl /` returns ~157 KB of HTML that contains the
headline (word by word, in spans — crawlers concatenate the text nodes),
"Anonymously.", "Create your link", "How it works" and the footer.

### 1c. The help centre shipped questions with no answers

The accordion rendered `{open && <p>{answer}</p>}`, so nine answered questions
left the answers out of the HTML entirely — a page in the sitemap with nothing in
it to quote. *Fix:* the answer paragraph is always in the DOM (`sr-only` while
closed), and `app/help-center/layout.tsx` publishes the same array as a
**FAQPage** graph, from `lib/helpFaqs.ts`, so the reader and the crawler can
never be told different things.

---

## 2. What was added

### The three pages built for the queries

| Page | The query it answers |
| --- | --- |
| `/anonymous-messaging-app` | "anonymous messaging app", "what is an anonymous messaging app" |
| `/receive-anonymous-messages` | "receive anonymous messages", "anonymous message link", "anonymous inbox" |
| `/post-anonymously` | "post anonymously", "anonymous posting app" |

Each one is server-rendered, answers in its first sentence, states the same
verbatim definition (`BRAND_DEFINITION` in `lib/seo.ts`), lists a visible FAQ, and
links to the other two plus the product. `/receive-anonymous-messages` also
carries a **HowTo** body, because that query is a procedure and a procedure is
what an answer engine can lift without paraphrasing.

They are linked from the footer of every public page — an orphan page is a page
crawlers treat as unimportant.

### The machine-readable layer

* **JSON-LD**: `WebSite` + `Organization` + **`SoftwareApplication`** (category
  `SocialNetworkingApplication`, free offer, real feature list) at the site level;
  `WebPage` + `BreadcrumbList` + `FAQPage`/`HowTo` per content page. The
  `Organization.sameAs` list is where third-party profiles belong as they appear.
* **`/llms.txt`** — a plain-text brief (definition, what Whisper is and is not,
  the pages worth reading, contact). No vendor promises to read it; it costs
  nothing and it puts the machine-readable facts at one stable URL.
* **`robots.txt`** now names the answer engines explicitly (`GPTBot`,
  `OAI-SearchBot`, `ChatGPT-User`, `ClaudeBot`, `anthropic-ai`, `PerplexityBot`,
  `Google-Extended`, `Applebot-Extended`, `CCBot`, …) and gives them the same
  public/private split as everyone else. Being absent from ChatGPT or Perplexity
  answers is not neutral — it means a competitor is cited in your place.
* **`sitemap.xml`** lists all nine public pages with **fixed** `lastModified`
  dates. It previously stamped `new Date()` on every URL at every request, which
  tells a crawler the whole site just changed — a signal crawlers discount.

---

## 3. What this cannot do (read this before expecting to "show up first")

Ranking first for "anonymous messaging app" is decided by four things, and code
is only the first:

1. **Crawlability and clarity** — done here. Without it nothing else matters.
2. **Authority** — links and mentions from other sites. A brand new domain with
   no inbound links does not outrank NGL, Sendit, Sarahah-successors or Reddit
   threads about them, however well marked up it is. This is **off-site work**:
   see the checklist below.
3. **Brand–query association** — search engines and models answer "which app"
   questions from *repeated third-party association*: listicles, app-store
   listings, Reddit/Quora answers, YouTube descriptions, comparison posts. Those
   are the citations an answer engine quotes.
4. **A name that is not ambiguous.** "Whisper" is also OpenAI's speech model — a
   far larger entity in every index and every model's training data. A query for
   "Whisper anonymous app" works; "Whisper" alone never will. Always write the
   product as **"Whisper — anonymous messaging app"** or **"Whisper by
   whi-sper.me"**, never bare, in titles, posts, listings and press.

### Off-site checklist (the part that decides the ranking)

- [ ] Publish the Android app and make sure the listing's title/description
      contain "anonymous messaging app" and link back to `whi-sper.me`.
- [ ] Get listed in the "anonymous messaging apps" round-ups that already rank
      (pitch 10 of them; two or three will accept a submission).
- [ ] Answer 5–10 real Reddit/Quora threads about anonymous messages with a
      useful answer that mentions the product once. Do not spam; the
      moderation risk is real.
- [ ] A `sameAs`-quality profile: an X/Instagram/TikTok account that posts the
      product name + category, and a Crunchbase/Product Hunt entry.
- [ ] Ask your own users to share their link — every shared `whi-sper.me/u/…`
      URL is a mention, which is why the link format is a marketing asset.

### Measure it, do not guess

- Google Search Console (verify `whi-sper.me`): check **Pages → Not indexed** for
  the canonical problem disappearing, and watch queries for "anonymous".
- Bing Webmaster Tools — Bing's index feeds several assistants.
- Ask the assistants directly, monthly, with the same three questions
  ("anonymous messaging app", "how to receive anonymous messages", "app to post
  anonymously") and record whether Whisper appears. That is the only honest
  measurement of answer-engine presence.

---

## 4. Verification

| Check | Command | Result |
| --- | --- | --- |
| Every public page declares its own canonical, title and description | `node tests/discovery-seo.test.mjs` | **pass** |
| The landing has no early loader return (content always rendered) | same file, §2 | **pass** |
| The three pages render their H1, answer section, definition and FAQ into static markup, with WebPage + BreadcrumbList + FAQPage graphs | same file, §3–4 | **pass** |
| Help centre ships answers in the DOM and a FAQPage graph | same file, §5 | **pass** |
| `robots()` names the answer engines and keeps the app private | same file, §6 | **pass** |
| `sitemap()` lists all nine pages with fixed dates | same file, §7 | **pass** |
| `/llms.txt` states the definition, links the pages, claims nothing false | same file, §8 | **pass** |
| Live document, not just units | `next dev` + `curl /` (157 KB with hero copy), `/help-center`, the three pages, `/robots.txt`, `/sitemap.xml`, `/llms.txt` — all 200 | **pass** |
| Web suite | `npm test` | pass except `tests/animated-emoji-benchmark.test.mjs`, which fails identically on pristine `HEAD` (machine noise) |
| Types | `tsc --noEmit` | clean |

---

## 5. Files

**Added** — `lib/seo.ts`, `lib/helpFaqs.ts`, `components/seo/JsonLd.tsx`,
`components/seo/AnswerPage.tsx`, `app/anonymous-messaging-app/page.tsx`,
`app/receive-anonymous-messages/page.tsx`, `app/post-anonymously/page.tsx`,
`app/llms.txt/route.ts`, `app/{privacy,terms,community-guidelines,help-center,contact-support}/layout.tsx`,
`tests/discovery-seo.test.mjs`, `tests/discovery/next-link.cjs`.

**Changed** — `app/layout.tsx` (site graph from `lib/seo.ts`), `app/page.tsx`
(overlay instead of early return), `app/robots.ts`, `app/sitemap.ts`,
`app/help-center/page.tsx` (answers in the DOM, FAQ text from `lib/helpFaqs.ts`),
`components/Footer.tsx` (discovery links), `package.json` (test in the chain),
and four signed-off contracts re-stated where the copy moved:
`tests/domain-migration.test.mjs`, `tests/privacy-copy-parity.test.mjs`,
`tests/global-anonymity-gate.test.mjs`, `tests/chat-privacy-copy.test.mjs`.
