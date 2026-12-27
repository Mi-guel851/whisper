/**
 * THE DASHBOARD'S PREVIEW CARDS OPEN THEIR POST — FROM ANYWHERE ON THE CARD.
 *
 * Reported 2026-12-27: "the post cards on the dashboard … when I click on them
 * they don't open the post". The body paragraph was the only clickable part;
 * the header gap, the media padding and the footer row of icons were dead, so
 * half of every card did nothing.
 *
 * The card now mirrors components/feed/FeedPostCard.tsx — the full feed's own
 * pattern — with the same guards: a click that lands on a button, a link, a
 * form field or a dialog does not navigate, a click inside a nested post does
 * not navigate, and a live text selection does not navigate either.
 *
 * This file also pins the section-head removal and where "View all" went: the
 * muted line UNDER the cards, above the stat ticker.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const preview = read("components/dashboard/PublicFeedPreview.tsx");
const css = read("app/globals.css");

test("the article is the press target, guarded like the full feed's card", () => {
  const article = preview.slice(preview.indexOf("<article"), preview.indexOf("</article>"));
  assert.match(article, /onClick=\{\(event\) => openThreadFromCard\(event, post\.id\)\}/);
  assert.match(article, /data-spring-press/);
  assert.match(article, /dashboard-feed-card-tappable/);

  const helper = preview.slice(preview.indexOf("const openThreadFromCard"), preview.indexOf("[router]"));
  for (const guard of [
    'target.closest("button, a, input, textarea, select, [role=\'dialog\']")',
    'target.closest("[data-post-id]") !== event.currentTarget',
    "window.getSelection()?.toString()",
  ]) {
    assert.ok(helper.includes(guard), `the card click keeps the “${guard}” guard`);
  }
  assert.match(helper, /router\.push\(`\/post\/\$\{encodeURIComponent\(postId\)\}`\)/);

  /* The body paragraph is no longer its own click surface (it would double
     navigate); it keeps the keyboard path only. */
  const body = preview.slice(preview.indexOf('className="dashboard-feed-body"'), preview.indexOf("<footer"));
  assert.doesNotMatch(body, /onClick=/);
  assert.match(body, /role="link" tabIndex=\{0\} onKeyDown=/);
});

test("no section head over the cards; the exit trails them, above the ticker", () => {
  assert.doesNotMatch(preview, /dashboard-section-heading/, "the heading row is gone");
  assert.doesNotMatch(preview, />Public feed</, "and so is its title");
  assert.match(preview, /<section aria-label="Public feed"/, "the section keeps its accessible name");

  const list = preview.indexOf('className="dashboard-feed-list"');
  const more = preview.indexOf('className="dashboard-feed-more"');
  assert.ok(list > 0 && more > list, "the View all line renders after the list");
  assert.ok(
    preview.indexOf("View all whispers") < preview.indexOf("<FeedPhotoViewer"),
    "and inside the same section, before the viewer portal"
  );
  /* It stays out of the way while the preview is loading or empty — the empty
     state already offers "Open Public Feed". */
  assert.match(preview, /\{!feed\.loading && visible\.length > 0 \? \(/);

  /* Muted, borderless, no gradient: the page's own background, one line. */
  const rule = css.slice(css.indexOf(".dashboard-feed-more-link {"), css.indexOf(".dashboard-feed-more-link {") + 700);
  assert.match(rule, /background: transparent;/);
  assert.match(rule, /border: 0;/);
  assert.match(rule, /color: var\(--theme-text-muted\);/);
  assert.match(rule, /min-height: 44px;/);
  assert.doesNotMatch(rule, /gradient|linear-gradient/);
  assert.match(css, /\.dashboard-feed-card-tappable \{ cursor: pointer; \}/);
});
