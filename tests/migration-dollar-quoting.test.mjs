/**
 * Every migration must be parseable dollar-quoting-wise BEFORE it reaches
 * `supabase db push`.
 *
 * 202610270001 shipped with an opened `$fn$` that was never closed: Postgres
 * swallowed the rest of the file as one unterminated dollar-quoted string
 * (SQLSTATE 42601) and the apply died on statement 1 — in the field, at the
 * worst possible moment (the migration that repairs whisper sending). A
 * tokenizer sweep of every migration file is cheap, runs in the root suite,
 * and makes the failure unshippable.
 *
 * The tokenizer understands: line comments (--), single-quoted strings with
 * '' escapes, and dollar-quoted strings with arbitrary tags ($$, $fn$,
 * $body$, $tag_1$). Nested tags must differ — the tokenizer enforces that by
 * construction (a string runs to the next occurrence of ITS OWN tag).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const MIGRATIONS = new URL("../supabase/migrations/", import.meta.url);

/** Returns null when balanced, or a description of the first unterminated
 *  dollar-quoted string (tag + line) when not. */
function unbalancedDollarQuote(sql) {
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === "-" && sql.startsWith("--", i)) {
      const nl = sql.indexOf("\n", i);
      i = nl < 0 ? sql.length : nl + 1;
      continue;
    }
    if (c === "'") {
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") { i += 2; continue; }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (c === "$") {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      if (m) {
        const tag = m[0];
        const close = sql.indexOf(tag, i + tag.length);
        if (close < 0) {
          const line = sql.slice(0, i).split("\n").length;
          return `${tag} opened at line ${line} is never closed`;
        }
        i = close + tag.length;
        continue;
      }
      i += 1;
      continue;
    }
    i += 1;
  }
  return null;
}

test("every migration's dollar-quoted strings terminate", () => {
  const files = readdirSync(MIGRATIONS).filter((name) => name.endsWith(".sql"));
  assert.ok(files.length > 100, `expected the full migration history, saw ${files.length}`);
  for (const file of files) {
    const sql = readFileSync(new URL(file, MIGRATIONS), "utf8");
    const problem = unbalancedDollarQuote(sql);
    assert.equal(problem, null, `${file}: ${problem}`);
  }
});

test("the sender-context migration that repairs sending is structurally sound", () => {
  const sql = readFileSync(
    new URL("202610270001_sender_context_nullable.sql", MIGRATIONS),
    "utf8",
  );
  /* The generated trigger function: $fn$ wraps a format() template whose
     body is $body$-quoted, and BOTH close before the do-block's $$ does. */
  const fnOpen = sql.indexOf("$fn$");
  assert.ok(fnOpen > -1, "the format template opens with $fn$");
  const fnClose = sql.indexOf("$fn$", fnOpen + 4);
  assert.ok(fnClose > fnOpen, "the $fn$ template closes");
  const comma = sql.indexOf(", coalesce(assigns, '')", fnClose);
  assert.ok(comma > fnClose, "the format() argument list resumes AFTER the closing tag");
  /* Order inside the template: open $body$, close $body$, all before $fn$ ends. */
  const bodyOpen = sql.indexOf("$body$", fnOpen);
  const bodyClose = sql.indexOf("$body$", bodyOpen + 6);
  assert.ok(fnOpen < bodyOpen && bodyOpen < bodyClose && bodyClose < fnClose);
});
