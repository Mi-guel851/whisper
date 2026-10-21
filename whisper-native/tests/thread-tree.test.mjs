import assert from "node:assert/strict";
import { flattenThread } from "../lib/threadTree.ts";
const row = (id, parent_post_id, minute) => ({ id, parent_post_id, created_at: `2026-10-21T10:${String(minute).padStart(2, "0")}:00Z` });
const replies = [row("sibling", "root", 2), row("deep", "nested", 4), row("nested", "first", 3), row("first", "root", 1), row("orphan", "missing", 0), row("loop", "loop", 5)];
assert.deepEqual(flattenThread("root", replies).map(({ post, depth }) => [post.id, depth]), [
  ["first", 1], ["nested", 2], ["deep", 3], ["sibling", 1],
]);
console.log("native nested thread traversal: ok");
