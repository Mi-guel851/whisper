import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { fixtureSql, nameFunction, A, B, C, D, E, F, CHAT, OTHER_CHAT, MSG, OLD, EMPTY } from "./anonymous-identity.fixture.mjs";

let PGlite;
try { ({ PGlite } = await import("@electric-sql/pglite")); }
catch { console.log("SKIP sql: anonymous identity — install @electric-sql/pglite"); process.exit(0); }

const migrations = ["202610210007_global_anonymous_names.sql", "202610210008_chat_name_consent.sql", "202610210009_trusted_whisper_hints.sql", "202610310005_global_anonymity_and_public_link_gate.sql"]
  .map((name) => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8"));
const db = new PGlite();
const sql = async (query, args) => (await db.query(query, args)).rows;
const as = async (role, id) => {
  await db.exec("reset role;");
  await db.exec(`set role ${role};`);
  await sql("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(id ? { role, sub: id } : { role })]);
};
const owner = () => as("postgres", null);
const alice = () => as("authenticated", A);
const bob = () => as("authenticated", B);
const stranger = () => as("authenticated", F);
const guest = () => as("anon", null);
const service = () => as("service_role", null);
const denied = async (fn, label) => {
  let thrown = false;
  try { await fn(); } catch { thrown = true; }
  assert.ok(thrown, label);
  console.log(`  ok  ${label}`);
};
const ok = (value, label) => { assert.ok(value, label); console.log(`  ok  ${label}`); };

await db.exec(fixtureSql);
await db.exec(nameFunction);
for (let i = 0; i < migrations.length; i++) {
  const started = performance.now();
  try { await db.exec(migrations[i]); }
  catch (error) { console.error(`migration ${i+7} failed: ${String(error?.message ?? error).split("\n")[0]}`); process.exit(1); }
  console.log(`  applied migration ${i+7} in ${(performance.now()-started).toFixed(1)} ms (PGlite fixture)`);
}

const profiles = await sql("select id,anon_name from public.profiles order by id");
ok(profiles.length === 5 && profiles.every((p) => p.anon_name && !p.anon_name.includes(' ')), "null/invalid/duplicate handles repaired");
ok(new Set(profiles.map((p) => p.anon_name.trim().toLowerCase())).size === profiles.length, "normalized handles unique");
ok(profiles.find((p) => p.id === A).anon_name === "DarkWolf.4821", "earliest established name retained");
ok((await sql("select count(*)::int as n from public.anon_name_remediations"))[0].n === 4, "changed names audited");

const published = await sql("select tablename,attnames from pg_publication_tables where pubname='supabase_realtime'");
const fields = Object.fromEntries(published.map((row) => [row.tablename, row.attnames]));
ok(fields.profiles && !fields.profiles.includes('display_name') && fields.profiles.includes('id'), "profile realtime contains no private name");
ok(fields.public_feed_posts && !fields.public_feed_posts.includes('author_display_name') && !fields.public_feed_posts.includes('image_path'), "feed realtime excludes cached name and protected media path");
ok(fields.messages && !fields.messages.includes('sender_user_id') && !fields.messages.includes('sender_country'), "whisper realtime excludes forgeable sender columns");
ok(fields.chat_name_versions?.join(',') === 'user_id,version', "realtime invalidation publishes no name or consent");

await guest();
ok((await sql("select id,username,anon_name,avatar_url,bio,created_at from public.profiles where id=$1",[A])).length === 1,
  "guest public profile projection remains readable");
await denied(() => sql("select display_name from public.profiles where id=$1",[A]),
  "legacy guest display_name column grant removed");
await denied(() => sql("select profile_completed from public.profiles"), "guest cannot read private onboarding state");
await denied(() => sql("select * from public.my_profile_contact()"), "guest cannot call owner-only contact RPC");
await denied(() => sql("select author_display_name from public.public_feed_posts"), "public feed snapshot name unreadable");
await denied(() => sql("select image_path from public.public_feed_posts"), "private feed media path remains unreadable");
ok((await sql("select id,body from public.public_feed_posts")).length === 1, "public feed retains safe reads");
await service();
await sql("update public.public_feed_posts set author_display_name='Forged' where id='baaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'");
await owner();
ok((await sql("select author_display_name from public.public_feed_posts"))[0].author_display_name === null, "feed trigger scrubs new name writes");

await as("authenticated", E);
await sql("insert into public.profiles(id,username) values($1,'fresh')",[E]);
ok((await sql("select anon_name from public.profiles where id=$1",[E]))[0].anon_name?.length > 4, "authenticated profile insert mints a stored name");
await denied(() => sql("update public.profiles set anon_name='Custom.999' where id=$1",[E]), "later owner write cannot change anonymous name");
await owner();
const privileged = '77777777-7777-4777-8777-777777777777';
const duplicate = '88888888-8888-4888-8888-888888888888';
await sql("insert into auth.users(id) values($1),($2)",[privileged,duplicate]);
await service();
await sql("insert into public.profiles(id,username,anon_name) values($1,'custom','Custom.4821')",[privileged]);
await denied(() => sql("insert into public.profiles(id,username,anon_name) values($1,'copy','cUSTOM.4821')",[duplicate]), "normalized unique index rejects privileged case-variant inserts");

await guest();
await denied(() => sql("select sender_user_id from public.messages"), "guest cannot read historical sender identity");
const guestMessage = 'f4444444-4444-4444-8444-444444444444';
await sql("insert into public.messages(id,recipient_id,message) values($1,$2,'Guest whisper')",[guestMessage,A]);
await denied(() => sql("update public.messages set is_read=true where id=$1",[guestMessage]), "guest cannot mark another account's whisper read");
await alice();
ok((await sql("select id,message from public.messages where id=$1",[guestMessage]))[0].message === 'Guest whisper', "guest route insert id + body survives recipient RLS");
await denied(() => sql("select sender_email_name from public.messages where id=$1",[guestMessage]), "recipient cannot read private sender identity columns");
await denied(() => sql("update public.messages set sender_country='Forged' where id=$1",[guestMessage]),
  "legacy sender-context UPDATE column grant removed");
await sql("update public.messages set is_read=true where id=$1",[guestMessage]);
ok((await sql("select is_read from public.messages where id=$1",[guestMessage]))[0].is_read, "recipient can still mark whisper read");

await alice();
await denied(() => sql("select display_name from public.profiles where id=$1", [A]), "even owner cannot raw-select private display_name");
await denied(() => sql("select phone_number from public.profiles where id=$1", [A]), "phone numbers cannot be read from public profiles");
await denied(() => sql("select fcm_token from public.profiles where id=$1", [A]), "push tokens cannot be read from public profiles");
await denied(() => sql("select email from public.profiles where id=$1", [A]), "profile email cannot be read from public profiles");
await denied(() => sql("update public.profiles set email='forged@example.test' where id=$1", [A]),
  "owner cannot write an unreviewed private profile field");
const privileges = (await sql(`select
  has_column_privilege('authenticated','public.profiles','display_name','INSERT') as name_insert,
  has_column_privilege('authenticated','public.profiles','display_name','UPDATE') as name_update,
  has_column_privilege('authenticated','public.profiles','recovery_phrase_hash','INSERT') as recovery_insert,
  has_column_privilege('authenticated','public.messages','sender_country','UPDATE') as context_update`))[0];
ok(Object.values(privileges).every((value) => value === false),
  "legacy name, recovery and sender column INSERT/UPDATE grants removed");
await sql("update public.profiles set bio='Visible public bio' where id=$1",[A]);
ok((await sql("select bio from public.profiles where id=$1",[A]))[0].bio === 'Visible public bio',
  "existing editable public profile fields remain writable");
const contact = (await sql("select * from public.my_profile_contact()"))[0];
ok(contact.phone_number === '+2345550000001' && contact.dial_code === '+234' && contact.country_code === 'NG',
  "onboarding owner alone can restore their contact fields");
await denied(() => sql("update public.profiles set anon_name='AliceIsBest' where id=$1", [A]), "owner cannot rename anonymous handle");
await denied(() => sql("select * from public.anon_name_remediations"), "remediation audit unavailable to clients");
ok((await sql("select public.my_display_name() as name"))[0].name === "Alice L", "own display name from authenticated RPC");
await denied(() => sql("select * from public.anonymous_hint_metadata"), "paid metadata has no direct read grant");

await bob();
ok((await sql("select * from public.my_profile_contact()"))[0].phone_number === null,
  "peer cannot use contact RPC to see another owner's phone");
let result = await sql("select * from public.chat_identities_for(array[$1]::uuid[])",[CHAT]);
ok(result.length === 1 && result[0].peer_display_name === null && result[0].my_visibility === "inherit", "default is anonymous");
await stranger();
ok((await sql("select * from public.chat_identities_for(array[$1]::uuid[])",[CHAT])).length === 0, "nonparticipants cannot read chat identities");
await denied(() => sql("select public.set_chat_name_visibility($1, $2)",[CHAT,'reveal']), "nonparticipant cannot reveal name in another chat");
await guest();
await denied(() => sql("select public.chat_identities_for(array[$1]::uuid[])",[CHAT]), "guest cannot call chat identity RPC");

await alice();
/* Chat anonymity is global. The reveal writer is retired: a client cannot
   turn chat reveal back on, and the reader never returns a peer's name. */
await denied(() => sql("select public.set_global_name_reveal(true)"), "chat global reveal is retired");
await denied(() => sql("select public.set_chat_name_visibility($1,'reveal')",[CHAT]), "per-chat reveal is retired");
await bob();
result = await sql("select * from public.chat_identities_for(array[$1]::uuid[])",[CHAT]);
ok(result[0].peer_display_name === null, "chat identities never expose a peer display name");
await denied(() => sql("insert into public.chat_name_overrides values($1,$2,'reveal')",[B,CHAT]), "clients cannot write another owner's consent");

/* The public-link gate. A signed-in visitor is answered with the anonymous
   handle; an outside guest gets the real name ONLY when the owner opted in. */
await guest();
let link = (await sql("select * from public.public_link_identity_for($1)",["alice"]))[0];
ok(link && link.display_name === null && link.avatar_url === null,
  "guest without opt-in sees no display name on the public link");
await alice();
await sql("select public.set_my_public_link_identity_reveal(true)");
await guest();
link = (await sql("select * from public.public_link_identity_for($1)",["alice"]))[0];
ok(link && link.display_name === "Alice L" && link.public_identity_revealed === true,
  "guest sees the real name once the owner opts in");
await bob();
link = (await sql("select * from public.public_link_identity_for($1)",["alice"]))[0];
ok(link && link.display_name === null && link.public_identity_revealed === false,
  "a signed-in visitor keeps the anonymous handle even when the owner opted in");
await stranger();
link = (await sql("select * from public.public_link_identity_for($1)",["alice"]))[0];
ok(link && link.display_name === null,
  "any signed-in visitor keeps the anonymous handle on the public link");
await alice();
await sql("select public.set_my_public_link_identity_reveal(false)");
await guest();
link = (await sql("select * from public.public_link_identity_for($1)",["alice"]))[0];
ok(link && link.display_name === null, "turning the opt-in off revokes the public name immediately");

/* The gate is server-side: no client role may read profiles.display_name
   directly, so the anonymous handle can never be traced to the username. */
await guest();
await denied(() => sql("select display_name from public.profiles where id=$1",[A]), "guest cannot read profiles.display_name directly");
await bob();
await denied(() => sql("select display_name from public.profiles where id=$1",[A]), "signed-in peer cannot read profiles.display_name directly");
await alice();
/* The preference is owner-scoped by construction: the writer takes no user
   argument, so a client can only ever write its OWN row. */
await denied(() => sql("insert into public.public_link_identity_visibility(user_id, reveal_public_identity) values($1, true)",[B]),
  "a client cannot insert another owner's public-link preference");
await denied(() => sql("update public.public_link_identity_visibility set reveal_public_identity=true where user_id=$1",[B]),
  "a client cannot update another owner's public-link preference");
await denied(() => sql("select * from public.public_link_identity_visibility where user_id<>$1",[A]),
  "a client cannot read another owner's public-link preference");

await owner();
/* The chat-name realtime table is name-free by construction, and the retired
   reveal writers no longer add rows to it. Either way it must never carry a
   real name. */
const version = await sql("select * from public.chat_name_versions where user_id=$1",[A]);
ok(!JSON.stringify(version).includes("Alice L"), "realtime version row has no actual name");

await alice();
await sql("insert into public.messages(id,recipient_id,message,sender_country,sender_device,sender_user_id) values ($1,$2,'Hi','Forged', 'Forged device', $3)", [MSG,A,B]);
await owner();
ok((await sql("select sender_country,sender_device,sender_user_id from public.messages where id=$1",[MSG]))[0].sender_country === null, "client-supplied hint and identity discarded on INSERT");
await service();
await sql("insert into public.anonymous_hint_metadata(message_id,country,region,device,browser,location_source,device_source) values($1,'Nigeria','NG-RI','Android device','Whisper app','vercel-edge','client-reported')",[MSG]);
await owner();
await sql(`insert into public.messages(id,recipient_id,message,sender_country) values('${OLD}','${A}','Past','Forged old country'),('${EMPTY}','${A}','Empty',null)`);
await alice();
ok((await sql("select * from public.whisper_hint_availability(array[$1,$2]::uuid[])",[MSG,EMPTY]))[0].can_unlock, "trusted metadata enables paid unlock");
await bob();
ok((await sql("select * from public.whisper_hint_availability(array[$1]::uuid[])",[MSG])).length === 0, "hint availability only for recipient");
await denied(() => sql("select public.unlock_hint_with_coins($1)",[MSG]), "other account cannot buy hint");
await alice();
await denied(() => sql("select public.unlock_hint_with_coins($1)",[EMPTY]), "no charge for unavailable hint");
ok((await sql("select public.unlock_hint_with_coins($1) as balance",[MSG]))[0].balance === 60, "first unlock debits 40 coins");
ok((await sql("select public.unlock_hint_with_coins($1) as balance",[MSG]))[0].balance === 60, "repeat unlock is idempotent");
ok((await sql("select public.reveal_sender_with_coins($1) as balance",[MSG]))[0].balance === 60, "legacy alias also idempotent");
const hint = (await sql("select * from public.whisper_hints_for(array[$1]::uuid[])",[MSG]))[0];
ok(hint.sender_country === 'Nigeria' && hint.sender_state === 'NG-RI' && hint.sender_city === null && hint.location_source === 'vercel-edge' && hint.device_source === 'client-reported', "paid hint is provenance-labelled and coarse");
await bob();
ok((await sql("select * from public.whisper_hints_for(array[$1]::uuid[])",[MSG])).length === 0, "receipt cannot override message ownership");
await owner();
const receiptCount = await sql("select count(*)::int as n from public.anonymous_sender_reveals where message_id=$1",[MSG]);
const ledger = await sql("select sum(amount)::int as total from public.coin_transactions where description='Unlock Hint'");
ok(receiptCount[0].n === 1 && ledger[0].total === -40, "one receipt and one ledger entry for repeated purchase");

// PGlite serializes SQL in-process: this measures the real index/trigger plan,
// not parallel server traffic or production latency. Override with the env var
// for a larger disposable fixture; no benchmark rows are written to Git.
await owner();
const stressSize = Math.min(50_000, Math.max(0, Number(process.env.ANON_IDENTITY_STRESS_COUNT ?? 2000) || 0));
if (stressSize) {
  const started = performance.now();
  await sql(`insert into auth.users(id)
    select md5('anon-stress-' || s::text)::uuid from generate_series(1,$1::int) s`,[stressSize]);
  await sql(`insert into public.profiles(id,username)
    select md5('anon-stress-' || s::text)::uuid, 'stress-' || s::text
    from generate_series(1,$1::int) s`,[stressSize]);
  const ms = performance.now()-started;
  const total = (await sql('select count(*)::int as n from public.profiles'))[0].n;
  const unique = (await sql('select count(distinct public.whisper_anon_key(anon_name))::int as n from public.profiles'))[0].n;
  ok(total === unique && total === stressSize + 7, `${stressSize} trigger assignments globally unique (${ms.toFixed(0)} ms, local PGlite)`);
  await sql('analyze public.profiles');
  const plan = await sql("explain (analyze, format json) select id from public.profiles where public.whisper_anon_key(anon_name)=public.whisper_anon_key($1)",['DarkWolf.4821']);
  const planText = JSON.stringify(plan);
  ok(planText.includes('profiles_anon_name_normalized_unique'), 'normalized indexed lookup used for name probe');
  console.log(`  perf ${stressSize} assignments: ${ms.toFixed(0)} ms on this PGlite process; not a production benchmark`);
}

/* The migration must be safe to re-run: an operator who applied it and then
   re-runs the release must not fail on a duplicate object, and the gate must
   still behave the same on the second pass. */
await owner();
await db.exec(migrations[migrations.length - 1]);
ok(true, "the anonymity migration re-applies cleanly (idempotent)");
await alice();
await sql("select public.set_my_public_link_identity_reveal(true)");
await guest();
const rerun = (await sql("select * from public.public_link_identity_for($1)", ["alice"]))[0];
ok(rerun && rerun.display_name === "Alice L",
  "the public-link gate still opens for a guest after a re-run");
await bob();
const rerunPeer = (await sql("select * from public.public_link_identity_for($1)", ["alice"]))[0];
ok(rerunPeer && rerunPeer.display_name === null,
  "a signed-in visitor still keeps the anonymous handle after a re-run");

await db.close();
console.log("Anonymous identity, consent, and hints SQL checks passed.");
