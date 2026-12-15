import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const search = read("../app/feed-search.tsx");
const filters = read("../lib/feedSearchFilters.ts");

test("the native search page carries the web's date presets and advanced filter panel", () => {
  assert.match(search, /const DAY_FILTERS = \[/);
  for (const label of ["Today", "This week", "This month"]) assert.ok(search.includes(`label: "${label}"`));
  assert.match(search, /since:\$\{calendarDate\(day\.days\)\}/);
  assert.match(search, /accessibilityLabel="More search filters"/);
  assert.match(search, /accessibilityLabel="Filter by author username"/);
  assert.match(search, /accessibilityLabel="Minimum likes"/);
  assert.match(search, /accessibilityLabel="Apply advanced filters"/);
});

test("advanced fields write the same token grammar the field parses", () => {
  assert.match(filters, /export function setFilterField\(/);
  assert.match(search, /setFilterField\(input, "author", handle \? `from:\$\{handle\}` : null\)/);
  assert.match(search, /setFilterField\(next, "minLikes", likes \? `min_likes:\$\{likes\}` : null\)/);
  assert.match(search, /setFilterField\(next, "since", since \? `since:\$\{since\}` : null\)/);
  assert.match(search, /setFilterField\(next, "until", until \? `until:\$\{until\}` : null\)/);
});

test("search opens focused and narrows the topic list to the typed term, as on the web", () => {
  assert.match(search, /\n\s+autoFocus\n/);
  assert.match(search, /returnKeyType="search"/);
  assert.match(search, /const query = submitted === normalizedInput \? submitted : debouncedQuery/);
  assert.match(search, /const visibleTopics = useMemo\(/);
  assert.match(search, /visibleTopics\.map\(/);
});
