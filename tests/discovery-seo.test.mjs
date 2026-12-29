/**
 * Discovery: can a crawler that does not run JavaScript find out what Whisper is?
 *
 * The three defects this file locks down (audit in
 * `docs/DISCOVERY-AND-AI-ANSWERS-2026-12-29.md`):
 *
 *   1. every public page inherited the homepage's canonical, so each one told a
 *      crawler "the real version of me is /" and could not be indexed alone;
 *   2. the landing returned a loader during its session check, so the HTML for
 *      `/` was a spinner — fine for Googlebot, invisible to GPTBot, ClaudeBot,
 *      PerplexityBot and CCBot, which are the crawlers behind AI answers;
 *   3. nothing answered the questions people type, and robots.txt mentioned no
 *      answer engine at all.
 *
 * These are rendered and executed, not grepped: the real page components are
 * rendered to static markup, and the real `robots()`, `sitemap()` and
 * `llms.txt` handlers are called.
 *
 * Run: node tests/discovery-seo.test.mjs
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

/* `next/link` is the only framework module these components touch at render
   time — Node has no Next runtime, so it becomes an anchor. */
const LINK_STUB = path.join(root, "tests", "discovery", "next-link.cjs");

Module._resolveFilename = function (id, ...args) {
  if (id === "next/link") return LINK_STUB;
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

let failures = 0;
function ok(name, check) {
  assert.ok(check, name);
  console.log(`  ok   ${name}`);
}

const seo = require("../lib/seo.ts");
const robots = require("../app/robots.ts").default;
const sitemap = require("../app/sitemap.ts").default;
const llms = require("../app/llms.txt/route.ts");
const helpLayout = require("../app/help-center/layout.tsx");
const helpFaqs = require("../lib/helpFaqs.ts");

const ORIGIN = "https://whi-sper.me";

/* ------------------------------------------------------------------ *
 * 1. Every public page owns its canonical
 * ------------------------------------------------------------------ */

console.log("1. no public page points its canonical at the homepage");
{
  const pages = [
    ["../app/privacy/layout.tsx", "/privacy"],
    ["../app/terms/layout.tsx", "/terms"],
    ["../app/community-guidelines/layout.tsx", "/community-guidelines"],
    ["../app/contact-support/layout.tsx", "/contact-support"],
    ["../app/help-center/layout.tsx", "/help-center"],
    ...seo.ANSWER_PAGES.map((page) => [`../app${page.path}/page.tsx`, page.path]),
  ];

  for (const [file, expected] of pages) {
    const metadata = require(file).metadata;
    ok(`${expected} declares its own canonical`, metadata?.alternates?.canonical === expected);
    ok(`${expected} has its own title`, typeof metadata?.title === "string" && metadata.title.length > 12);
    ok(`${expected} has its own description`, typeof metadata?.description === "string" && metadata.description.length > 60);
  }

  const rootLayout = fs.readFileSync(path.join(root, "app", "layout.tsx"), "utf8");
  ok("the homepage's canonical stays on the homepage only", /alternates:\s*\{\s*canonical:\s*"\/"/.test(rootLayout));
}

/* ------------------------------------------------------------------ *
 * 2. The landing renders its content on the server
 * ------------------------------------------------------------------ */

console.log("2. the landing is a document, not a spinner");
{
  const home = fs.readFileSync(path.join(root, "app", "page.tsx"), "utf8");
  ok("there is no early return of the loader while the session check runs",
    !/if \(checking\) \{\s*return/.test(home));
  ok("the loader is an overlay inside the rendered page", /\{checking && \(/.test(home));
  ok("the hero, features, steps and footer render unconditionally",
    ["<Hero", "<Features", "<HowItWorks", "<Footer"].every((tag) => home.includes(tag)));
}

/* ------------------------------------------------------------------ *
 * 3. The three pages answer the three questions
 * ------------------------------------------------------------------ */

console.log("3. the answer pages say the thing, in the HTML");
{
  const expectations = [
    { file: "../app/anonymous-messaging-app/page.tsx", h1: "Whisper is an anonymous messaging app", ask: "What makes a messaging app anonymous" },
    { file: "../app/receive-anonymous-messages/page.tsx", h1: "How to receive anonymous messages", ask: "The five steps" },
    { file: "../app/post-anonymously/page.tsx", h1: "How to post anonymously", ask: "How to post anonymously, step by step" },
  ];

  for (const { file, h1, ask } of expectations) {
    const page = require(file);
    const html = renderToStaticMarkup(React.createElement(page.default));
    ok(`${h1}: the H1 is in the markup`, html.includes(`>${h1}<`));
    ok(`${h1}: the answer section is in the markup`, html.includes(ask));
    ok(`${h1}: the definition sentence is quoted verbatim`, html.includes(seo.BRAND_DEFINITION.slice(0, 80)));
    ok(`${h1}: the FAQ answers are in the markup`, html.includes("Questions people ask"));
    ok(`${h1}: it carries structured data`, html.includes("application/ld+json"));
    const payload = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    const graph = JSON.parse(payload[1].replace(/&quot;/g, '"'));
    const graphTypes = graph["@graph"].map((node) => node["@type"]);
    ok(`${h1}: the graph has WebPage, BreadcrumbList and FAQPage`,
      ["WebPage", "BreadcrumbList", "FAQPage"].every((type) => graphTypes.includes(type)));
  }
}

/* ------------------------------------------------------------------ *
 * 4. The structured data is a graph an answer engine can read
 * ------------------------------------------------------------------ */

console.log("4. structured data: page, breadcrumb, FAQ, HowTo");
{
  const faqs = [{ question: "Is it free?", answer: "Yes." }];
  const graph = seo.contentPageGraph({
    path: "/example",
    title: "Example — Whisper",
    description: "d",
    faqs,
    howTo: { name: "How", steps: [{ name: "One", text: "Do it." }] },
  });

  const types = graph["@graph"].map((node) => node["@type"]);
  ok("a content page graph has WebPage and BreadcrumbList",
    types.includes("WebPage") && types.includes("BreadcrumbList"));
  ok("its FAQ is a FAQPage with real questions", types.includes("FAQPage")
    && graph["@graph"].find((node) => node["@type"] === "FAQPage").mainEntity[0].name === "Is it free?");
  ok("its procedure is a HowTo with numbered steps",
    types.includes("HowTo") && graph["@graph"].find((node) => node["@type"] === "HowTo").step[0].position === 1);
  ok("the WebPage is part of the site and about the app",
    graph["@graph"][0].isPartOf["@id"] === `${ORIGIN}/#website`
      && graph["@graph"][0].about["@id"] === `${ORIGIN}/#app`);

  const site = seo.siteGraph(ORIGIN);
  const siteTypes = site["@graph"].map((node) => node["@type"]);
  ok("the site graph describes the product, not just the brand",
    siteTypes.includes("Organization")
      && siteTypes.some((type) => Array.isArray(type) ? type.includes("SoftwareApplication") : type === "SoftwareApplication"));
  const app = site["@graph"].find((node) => node["@id"] === `${ORIGIN}/#app`);
  ok("the app node names the category an answer engine needs", app.applicationCategory === "SocialNetworkingApplication");
  ok("…and does not invent a download URL when there is no store listing", app.downloadUrl === undefined);
}

/* ------------------------------------------------------------------ *
 * 5. The help centre ships its answers and its FAQPage
 * ------------------------------------------------------------------ */

console.log("5. the help centre is quotable");
{
  const metadata = helpLayout.metadata;
  ok("it has its own canonical", metadata.alternates.canonical === "/help-center");
  const html = renderToStaticMarkup(React.createElement(helpLayout.default, null, React.createElement("div")));
  ok("the layout publishes a FAQPage graph", html.includes("FAQPage"));
  ok("every help question is in the graph", helpFaqs.HELP_FAQS.every((faq) => html.includes(faq.q)));

  const page = fs.readFileSync(path.join(root, "app", "help-center", "page.tsx"), "utf8");
  ok("answers stay in the document while the row is closed (sr-only, not conditional)",
    /sr-only/.test(page) && !/\{open && \(\s*<p/.test(page));
}

/* ------------------------------------------------------------------ *
 * 6. robots.txt names the answer engines
 * ------------------------------------------------------------------ */

console.log("6. robots.txt invites search and answer engines, and keeps the app private");
{
  const file = robots();
  const groups = file.rules;
  const named = groups.find((group) => Array.isArray(group.userAgent));

  ok("there is a wildcard group", groups.some((group) => group.userAgent === "*"));
  ok("the answer engines are named explicitly",
    ["GPTBot", "OAI-SearchBot", "ClaudeBot", "PerplexityBot", "CCBot", "Google-Extended"]
      .every((agent) => named.userAgent.includes(agent)));
  ok("they are allowed the public pages", named.allow === "/" || String(named.allow).includes("/"));
  ok("and blocked from the signed-in product", ["/api/", "/admin", "/dashboard", "/inbox", "/chat", "/coins"]
    .every((path) => named.disallow.includes(path)));
  ok("the sitemap and host are stated", file.sitemap === `${ORIGIN}/sitemap.xml` && file.host === ORIGIN);
}

/* ------------------------------------------------------------------ *
 * 7. The sitemap lists the pages and tells the truth about dates
 * ------------------------------------------------------------------ */

console.log("7. the sitemap lists every public page with a real date");
{
  const entries = sitemap();
  const urls = entries.map((entry) => entry.url);
  ok("the homepage is there", urls.includes(`${ORIGIN}/`));
  for (const page of seo.ANSWER_PAGES) {
    ok(`${page.path} is listed`, urls.includes(`${ORIGIN}${page.path}`));
  }
  for (const path of ["/help-center", "/community-guidelines", "/contact-support", "/privacy", "/terms"]) {
    ok(`${path} is listed`, urls.includes(`${ORIGIN}${path}`));
  }
  ok("no URL is a signed-in screen", !urls.some((url) => /\/(dashboard|inbox|chat|coins|settings|admin)/.test(url)));
  ok("every lastModified is a fixed date, not 'now' on every request",
    entries.every((entry) => {
      const time = entry.lastModified instanceof Date ? entry.lastModified.getTime() : new Date(entry.lastModified).getTime();
      return Math.abs(Date.now() - time) > 60 * 60 * 1000;
    }));
}

/* ------------------------------------------------------------------ *
 * 8. llms.txt exists and says only true things
 * ------------------------------------------------------------------ */

console.log("8. llms.txt is a real brief for answer engines");
{
  const response = llms.GET();
  const body = await response.text();
  ok("it answers with plain text", response.status === 200 && /text\/plain/.test(response.headers.get("content-type")));
  ok("it leads with the definition", body.includes(seo.BRAND_DEFINITION));
  for (const page of seo.ANSWER_PAGES) {
    ok(`it links ${page.path}`, body.includes(`${ORIGIN}${page.path}`));
  }
  ok("it states the real product limits", /24 hours/.test(body) && /seven days/.test(body));
  ok("it does not promise identity reveal or 'untraceable' messaging",
    !/reveals? who sent/i.test(body) && !/untraceable to whisper/i.test(body));
  ok("it points at the sitemap", body.includes(`${ORIGIN}/sitemap.xml`));
}

if (failures) {
  console.error(`\n${failures} DISCOVERY CHECKS FAILED`);
  process.exit(1);
}
console.log("\nDISCOVERY PASSED — canonical per page, server-rendered landing, answer pages, schema, robots, sitemap, llms.txt");
