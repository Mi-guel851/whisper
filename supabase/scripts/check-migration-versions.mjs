#!/usr/bin/env node
/** Migration-version audit for the anonymity rollout.
 *
 * `supabase db push` tracks applied migrations BY VERSION, not by filename.
 * Two files sharing a version number means whichever was pushed first owns
 * the slot and the other is silently skipped on every later push. That is
 * exactly how a privacy migration can be recorded as applied while the
 * database never received it.
 *
 * This script checks the repository for duplicate version slots and reports
 * the dependency chain the anonymity gate needs. It is read-only and needs
 * no database connection.
 *
 *   node supabase/scripts/check-migration-versions.mjs
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, "..", "migrations");

/** The migrations the public-link identity gate needs, in dependency order. */
const ANONYMITY_CHAIN = [
  ["202608210001", "unique_identities", "profiles.anon_name (add column), anon_name_serial, whisper_assign_anon_name"],
  ["202608240001", "stable_anon_names", "replaces the client-side hash fallback with a stable handle"],
  ["202610210007", "global_anonymous_names", "normalized unique index, handle repair, anon_name_remediations"],
  ["202610210008", "chat_name_consent", "chat_identities_for, chat_name_overrides, my_display_name, the consent RPCs"],
  ["202610310005", "global_anonymity_and_public_link_gate", "the gate itself; RETIRES the consent RPCs created by 008"],
];

const files = readdirSync(migrationsDir)
  .filter((f) => f.endsWith(".sql"))
  .sort();

/** version -> [filenames] */
const byVersion = new Map();
for (const file of files) {
  const version = file.split("_")[0];
  if (!/^\d+$/.test(version)) continue;
  if (!byVersion.has(version)) byVersion.set(version, []);
  byVersion.get(version).push(file);
}

let problems = 0;

console.log(`Audited ${files.length} migration files in supabase/migrations/\n`);

console.log("=== Duplicate version slots (each one silently skips a migration) ===");
const duplicates = [...byVersion.entries()].filter(([, names]) => names.length > 1);
if (duplicates.length === 0) {
  console.log("  none — every version slot is unique.\n");
} else {
  problems += duplicates.length;
  for (const [version, names] of duplicates) {
    console.log(`  version ${version}:`);
    for (const name of names) console.log(`    - ${name}`);
  }
  console.log("");
}

console.log("=== Anonymity chain required by 202610310005 ===");
for (const [version, name, provides] of ANONYMITY_CHAIN) {
  const slot = byVersion.get(version) || [];
  const exact = slot.find((f) => f.startsWith(`${version}_${name}`));
  const status = exact ? "present" : slot.length ? "VERSION PRESENT, FILENAME MISMATCH" : "MISSING";
  if (!exact) problems += 1;
  console.log(`  [${status}] ${version}_${name}`);
  console.log(`      provides: ${provides}`);
  if (!exact && slot.length) {
    console.log(`      actual file(s) in this slot: ${slot.join(", ")}`);
  }
}
console.log("");

console.log("=== Applied-history cross-check ===");
console.log("  Run supabase/scripts/anonymity-migration-preflight.sql in the SQL");
console.log("  editor. Section 11 lists the versions the project actually ran;");
console.log("  compare it against the list above. Any applied version that is");
console.log("  absent here was applied under a filename this checkout no longer");
console.log("  has, and needs a manual check against the deployed schema.\n");

console.log(`=== ${problems} problem(s) found ===`);
process.exit(problems === 0 ? 0 : 1);
