const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
test('cold-start routing is immediate on a known session; the profile check is background only', () => {
  const source = read('app/index.tsx');
  assert.match(source, /userId \?\? session\?\.user\?\.id/);
  /* Instant open: no launch floor, no profile-check gate in front of the
     redirect — a missing profile answer cannot block or reroute launch. */
  assert.doesNotMatch(source, /MIN_SPLASH_MS|profileCheck|Promise\.race/);
  assert.match(source, /void isProfileComplete\(profileUserId\)\.catch/);
  assert.match(source, /if \(loading\) return null;/);
  assert.match(source, /Redirect href="\/\(tabs\)\/feed"/);
  assert.match(source, /Redirect href="\/\(auth\)\/onboarding"/);
});
test('follow prompt card is opaque and the backdrop remains separate', () => {
  const source = read('components/SocialFollowPrompt.tsx');
  assert.doesNotMatch(source, /<GlassView/);
  assert.match(source, /<PopupBackdrop/);
  assert.match(source, /card:\s*\{[\s\S]*?backgroundColor: COLORS\.surfaceSolid/);
});
test('bare media receipt precedes reactions and preview retains measured width', () => {
  const source = read('app/conversation.tsx');
  const section = source.slice(source.indexOf('const bubbleRow = ('), source.indexOf('const bubbleRow = (') + 6000);
  assert.ok(section.indexOf('metaPlacement === "chip" ? metaInside') < section.indexOf('{reactionSummary.total > 0 ?'));
  assert.match(section, /presentational && previewWidth != null && \{ width: previewWidth \}/);
  assert.match(source, /metaChip: \{[\s\S]*?backgroundColor: "#686B73"/);
  assert.match(source, /reactionOnSticker: \{ marginTop: -3 \}/);
});
