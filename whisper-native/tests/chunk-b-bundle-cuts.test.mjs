import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

/* Chunk B — bundle cuts from source-map analysis of the Android export
 * (3,038 modules; top app modules conversation/ProfileScreen/PublicFeed,
 * top cuttable library pako at ~230KB source for one inflate call). */
test("blurhash PNG decode imports inflate only, not the whole pako bundle", () => {
  const png = read("../lib/blurhashPng.ts");
  assert.match(png, /from "pako\/lib\/inflate\.js"/);
  assert.doesNotMatch(png, /from "pako";/);
});

test("home hero does not evaluate QR/share/clipboard graphs on mount", () => {
  const hero = read("../components/home/AnonymousLinkHero.tsx");
  assert.doesNotMatch(hero, /^import .*from "\.\/QRCodeSheet";/m);
  assert.doesNotMatch(hero, /^import .*from "@\/components\/ShareMessageCard";/m);
  assert.doesNotMatch(hero, /^import .*from "expo-clipboard";/m);
  assert.match(hero, /require\("\.\/QRCodeSheet"\)/);
  assert.match(hero, /require\("@\/components\/ShareMessageCard"\)/);
});
