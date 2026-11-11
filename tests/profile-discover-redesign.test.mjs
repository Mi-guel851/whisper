import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
for (const path of ['app/profile/page.tsx', 'app/u/[username]/ClientPage.tsx', 'app/people/[profileId]/ClientPage.tsx', 'components/EditProfileModal.tsx', 'components/profile/ProfileOptionsSheet.tsx', 'components/profile/SendWhisperSheet.tsx']) {
  assert.ok(!read(path).includes('className="public-profile-theme"'), `${path} must inherit appearance`);
  assert.ok(!read(path).includes('.from("follows")'), `${path} must not use follows`);
}
const discover = read('app/discover/page.tsx');
assert.ok(!discover.includes('EdgeLitCard'));
assert.ok(discover.includes('await sendFriendRequest(personId)'));
assert.ok(discover.includes('const name = nameOf(person.id)'));
assert.ok(!discover.includes('.from("profiles")'), 'Discovery must preserve anonymous identities');
const mutuals = read('supabase/migrations/202609190002_mutual_friend_counts.sql');
assert.ok(mutuals.includes('count(distinct f_them.friend_id)'));
assert.ok(mutuals.includes('public.find_match_candidates(0)'));
assert.ok(read('components/AvatarUpload.tsx').includes('await discardCloudinaryUpload(oldUrl, session.access_token)'));
assert.ok(read('app/blocklist/page.tsx').includes('await unblockUser(id)'));
console.log('Profile / Discover source regression guards passed');

