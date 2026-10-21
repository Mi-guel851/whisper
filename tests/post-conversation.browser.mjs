/* Optional real-browser smoke test. Use the local-only fixture:
 *   npm i --no-save --ignore-scripts playwright-core @sparticuz/chromium
 *   node tests/fixtures/post-preview-supabase.mjs
 *   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:41451 \
 *     NEXT_PUBLIC_SUPABASE_ANON_KEY=anon-fixture \
 *     SUPABASE_SERVICE_ROLE_KEY=service-fixture npm run build
 *   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:41451 \
 *     NEXT_PUBLIC_SUPABASE_ANON_KEY=anon-fixture \
 *     SUPABASE_SERVICE_ROLE_KEY=service-fixture npm run start -- --port 3201
 *   node tests/post-conversation.browser.mjs
 *
 * Do not serve this fixture as a public product preview: its Supabase URL is
 * localhost in the browser. A production build avoids dev-only HMR blocking.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { brotliDecompressSync } from "node:zlib";

const { default: chromium } = await import("@sparticuz/chromium");
const { chromium: playwright } = await import("playwright-core");
const executablePath = await chromium.executablePath();
const libdir = join(tmpdir(), "whisper-chromium-libs");
if (!existsSync(join(libdir, "lib/libnss3.so"))) {
  mkdirSync(libdir, { recursive: true });
  const archive = join(libdir, "al2023.tar");
  writeFileSync(archive, brotliDecompressSync(readFileSync(new URL("../node_modules/@sparticuz/chromium/bin/al2023.tar.br", import.meta.url))));
  execFileSync("tar", ["-xf", archive, "-C", libdir]);
}
const browser = await playwright.launch({
  executablePath,
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
  env: { ...process.env, LD_LIBRARY_PATH: `${join(libdir, "lib")}:${process.env.LD_LIBRARY_PATH ?? ""}` },
});
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const base = process.env.POST_CONVERSATION_BASE ?? "http://127.0.0.1:3201";
const root = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const reply = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const nested = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const wait = () => page.locator('section[aria-busy="false"]').waitFor({ timeout: 15000 });
const ids = () => page.locator("section [data-post-id]").evaluateAll((elements) => elements.map((element) => element.getAttribute("data-post-id")));
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));

try {
  let response = await page.goto(`${base}/post/${root}`, { waitUntil: "domcontentloaded" });
  assert.equal(response?.status(), 200);
  await wait();
  assert.deepEqual(await ids(), [root, "ffffffff-ffff-4fff-8fff-ffffffffffff", reply, nested]);
  assert.equal(await page.locator('section [aria-label*="erified"]').count(), 4, "guest sees live verification badges");

  response = await page.goto(`${base}/post/${reply}`, { waitUntil: "domcontentloaded" });
  assert.equal(response?.status(), 200);
  await wait();
  assert((await ids()).includes(root) && (await ids()).includes(nested), "a shared reply opens its full root conversation");

  await page.goto(`${base}/public-feed`, { waitUntil: "domcontentloaded" });
  await wait();
  await page.getByText("Conversation root: a post from the feed", { exact: true }).first().click();
  await page.waitForURL(`**/post/${root}`);
  await wait();
  assert((await ids()).includes(nested), "tapping a feed post opens the nested permalink conversation");

  await page.goto(`${base}/public-feed`, { waitUntil: "domcontentloaded" });
  await wait();
  await page.evaluate(() => scrollTo(0, 0));
  const card = await page.locator("section [data-post-id]").first().boundingBox();
  assert(card, "the public feed has a card to drag");
  const x = card.x + card.width * 0.76;
  const y = Math.min(card.y + 55, 410);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 175, { steps: 10 });
  assert.match(await page.locator(".feed-pull-indicator").innerText(), /Release to refresh/);
  await page.mouse.up();
  assert.equal(new URL(page.url()).pathname, "/public-feed", "refresh does not accidentally open a card");

  await page.getByRole("button", { name: "Search whispers" }).click();
  await page.waitForURL("**/feed-search");
  assert(await page.getByRole("searchbox", { name: "Search whispers" }).evaluate((input) => document.activeElement === input));

  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(`${base}/public-feed`, { waitUntil: "domcontentloaded" });
  await wait();
  await page.locator(".feed-topbar-signup").click();
  await page.locator(".signup-gate").waitFor();
  const geometry = await page.locator(".signup-gate").evaluate((gate) => ({
    box: gate.getBoundingClientRect().toJSON(),
    buttons: [...gate.querySelectorAll("button")].map((button) => button.getBoundingClientRect().toJSON()),
  }));
  for (const box of [geometry.box, ...geometry.buttons]) {
    assert(box.left >= 0 && box.right <= 320 && box.width > 0, "guest prompt stays inside a narrow viewport");
  }
  assert(geometry.buttons[0].bottom <= geometry.buttons[1].top, "signup actions do not overlap");

  await page.goto(`${base}/forgot-password`, { waitUntil: "domcontentloaded" });
  assert.equal(await page.getByRole("link", { name: /Contact Support/i }).getAttribute("href"), "/contact-support");
  assert.deepEqual(errors, [], "no client-side exceptions");
  console.log("browser conversation smoke: guest root/reply hydration, nested replies, live badges, post navigation, drag refresh, search, signup layout, support: ok");
} finally {
  await browser.close();
}
