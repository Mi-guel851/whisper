const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
test('cold-start cache read is bounded and a missing session user id does not block routing', () => {
  const source = read('app/index.tsx');
  assert.match(source, /userId \?\? session\?\.user\?\.id/);
  assert.match(source, /setProfileCheck\(session \? "unknown"/);
  assert.match(source, /Promise\.race\(\[\s*cachedProfileComplete\(profileUserId\)\.catch/);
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
