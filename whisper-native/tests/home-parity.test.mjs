import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const home = readFileSync(new URL("../app/(tabs)/feed.tsx", import.meta.url), "utf8");

test("home uses one scroll owner with a fixed header and the web section order", () => {
  assert.match(home, /\{chrome\}[\s\S]*<FlatList/);
  assert.doesNotMatch(home, /stickyHeaderIndices/);
  assert.match(home, /ListHeaderComponent=\{homeSections\}/);
  assert.match(home, /ListFooterComponent=\{footer\}/);
  const sequence = ["<HomeHero", "<StreakChip", "At a glance", "<GlanceStats", "<WhisperLinkCard", "Public whispers", "styles.sortRow", "styles.activityToggle", "Need something to share?", "Whisper Premium"];
  let previous = -1;
  for (const marker of sequence) {
    const position = home.indexOf(marker, previous + 1);
    assert.ok(position > previous, `${marker} follows the previous section`);
    previous = position;
  }
});

test("preview post actions are interactive rather than read-only", () => {
  for (const callback of ["onToggleLike", "onToggleRepost", "onToggleSave", "onOpenThread", "onShare", "onOpenGallery"]) {
    assert.match(home, new RegExp(`${callback}=\\{`));
  }
  assert.doesNotMatch(home, /readOnlyActions/);
  assert.match(home, /onPress=\{\(\) => router\.push\(ROUTES\.COINS\)\}/);
});
