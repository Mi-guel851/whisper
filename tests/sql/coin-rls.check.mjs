/**
 * PROVE THE COIN-MINTING HOLE EXISTS, THEN PROVE THE MIGRATION CLOSES IT.
 *
 * Same arrangement as the other files in this folder: PGlite only, outside the
 * app dependency tree. Install it locally with
 *
 *   npm i --no-save --no-package-lock @electric-sql/pglite
 *
 * then run `npm run test:sql`. A runner without PGlite reports a clear skip.
 *
 * WHY THIS FILE IS SHAPED LIKE AN ATTACK SCRIPT
 *
 * AUDIT 2026-10-06 §5 found that 202607080001's
 *
 *   create policy "Users can insert own coins row" on public.coins
 *     for insert with check (auth.uid() = user_id);
 *
 * authorises `insert into coins (user_id, balance) values (me, 999999)`. The
 * `with check` says whose row you may write, never what the row may hold, and
 * `balance` is a plain integer. Coins are bought with real money and spent on
 * chat unlocks, sender reveals, view-once photos and verification, so this is
 * a payment bypass rather than a curiosity.
 *
 * A review of the SQL would tell you the policy looks wrong. It cannot tell
 * you that Postgres accepts the statement, that a subsequent client read
 * returns the minted balance, or that 202610060003 closes it without breaking
 * the twenty-two SECURITY DEFINER RPCs that legitimately move balances. Only a
 * real Postgres answers those, so the file runs the attack twice: once against
 * the schema as 202607080001 left it, and once after the migration.
 *
 * The fixture is the smallest schema that makes the question meaningful — the
 * four money tables with the policies the migrations actually create, plus a
 * faithful `ensure_coin_wallet` and a stand-in definer debit, because the
 * migration's whole claim is that definer functions keep working after the
 * revoke.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log(
    "SKIP sql: coin wallet RLS check — install @electric-sql/pglite to run this"
  );
  process.exit(0);
}

const migration = readFileSync(
  new URL(
    "../../supabase/migrations/202610060003_coin_wallet_client_write_revocation.sql",
    import.meta.url
  ),
  "utf8"
);

const db = new PGlite();
const sql = async (query, params) => (await db.query(query, params)).rows;

/* PGlite keeps one session, so `reset role` does not clear the JWT GUCs set
   with set_config(..., false). Role and claims always move together here, the
   way PostgREST moves them in production. */
const asRole = async (role, claims) => {
  await db.exec("reset role;");
  await db.exec(`set role ${role};`);
  await db.exec(
    claims
      ? `select set_config('request.jwt.claims', '${JSON.stringify(claims).replace(/'/g, "''")}', false);`
      : "select set_config('request.jwt.claims', '', false);"
  );
};

const ALICE = "11111111-1111-1111-1111-111111111111";
const BOB = "22222222-2222-2222-2222-222222222222";
const asAlice = () => asRole("authenticated", { sub: ALICE, role: "authenticated" });
const asBob = () => asRole("authenticated", { sub: BOB, role: "authenticated" });
const asAnon = () => asRole("anon", { role: "anon" });
const asService = () => asRole("service_role", { role: "service_role" });
/* Migrations run as the superuser in production (`supabase db push` connects as
   postgres), and DDL such as REVOKE requires table ownership. PGlite's default
   role is that owner, so `reset role` with no claims is the faithful stand-in. */
const asOwner = () => asRole("postgres", null);

let checks = 0;
const pass = (label) => {
  checks += 1;
  console.log(`  ok   ${label}`);
};

/** Run `fn` and report whether Postgres refused it, plus the message it gave. */
const attempt = async (fn) => {
  try {
    await fn();
    return { denied: false, message: "" };
  } catch (err) {
    return { denied: true, message: String(err?.message ?? err).split("\n")[0] };
  }
};

/* ------------------------------------------------------------------------- */
/* Fixture                                                                    */
/* ------------------------------------------------------------------------- */

await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  /* BYPASSRLS is part of Supabase's real service_role definition. The
     server-route half of this check depends on it. */
  create role service_role nologin bypassrls;
  grant anon, authenticated, service_role to postgres;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;

  create schema if not exists auth;
  grant usage on schema auth to anon, authenticated, service_role;

  create table auth.users (id uuid primary key, email text);
  grant all on table auth.users to anon, authenticated, service_role;
  alter table auth.users enable row level security;
  create policy u on auth.users for all using (true) with check (true);

  create or replace function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid $$;
  grant execute on function auth.uid() to anon, authenticated, service_role;
`);

/* The four money tables exactly as 202607080001 created them, with the
   policies it created. `conversations` / `messages` exist only as FK targets. */
await db.exec(`
  create table public.conversations (id uuid primary key, user_a uuid, user_b uuid);
  create table public.messages (id uuid primary key, recipient_id uuid);

  create table if not exists public.coins (
    user_id uuid primary key references auth.users(id) on delete cascade,
    balance integer not null default 0 check (balance >= 0),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create table if not exists public.coin_transactions (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    transaction_type text not null check (transaction_type in ('purchase','spend','refund')),
    amount integer not null,
    description text not null,
    metadata jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
  );
  create table if not exists public.chat_unlocks (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    conversation_id uuid not null references public.conversations(id) on delete cascade,
    created_at timestamptz not null default now(),
    unique (user_id, conversation_id)
  );
  create table if not exists public.anonymous_sender_reveals (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    message_id uuid not null references public.messages(id) on delete cascade,
    created_at timestamptz not null default now(),
    unique (user_id, message_id)
  );

  alter table public.coins enable row level security;
  alter table public.coin_transactions enable row level security;
  alter table public.chat_unlocks enable row level security;
  alter table public.anonymous_sender_reveals enable row level security;

  create policy "Users can read own coins" on public.coins
    for select using (auth.uid() = user_id);
  create policy "Users can insert own coins row" on public.coins
    for insert with check (auth.uid() = user_id);
  create policy "Users can read own coin transactions" on public.coin_transactions
    for select using (auth.uid() = user_id);
  create policy "Users can read own chat unlocks" on public.chat_unlocks
    for select using (auth.uid() = user_id);
  create policy "Users can read own sender reveals" on public.anonymous_sender_reveals
    for select using (auth.uid() = user_id);

  /* 'ensure_coin_wallet' as 202608110001 defines it, minus the wallet-address
     assignment: same SECURITY DEFINER, same self-only guard, same
     insert-on-conflict. That is the provisioning path the migration says keeps
     working, and the parts that matter for it are all here. */
  create or replace function public.ensure_coin_wallet(target_user uuid)
  returns void language plpgsql security definer set search_path = public as $$
  begin
    if target_user is null then return; end if;
    if auth.uid() is not null and target_user is distinct from auth.uid() then return; end if;
    insert into public.coins (user_id, balance) values (target_user, 0)
      on conflict (user_id) do nothing;
  end;
  $$;
  revoke execute on function public.ensure_coin_wallet(uuid) from public;
  grant execute on function public.ensure_coin_wallet(uuid) to authenticated, service_role;

  /* Stands in for the spend RPCs (spend_coins_for_image,
     debit_whisper_coins, …): SECURITY DEFINER, conditional debit, ledger row
     in the same transaction. If the revoke broke the definer write path this
     is where it would show. */
  create or replace function public.check_spend(p_cost integer)
  returns integer language plpgsql security definer set search_path = public as $$
  declare new_balance integer;
  begin
    perform public.ensure_coin_wallet(auth.uid());
    update public.coins set balance = balance - p_cost, updated_at = now()
      where user_id = auth.uid() and balance >= p_cost
      returning balance into new_balance;
    if new_balance is null then
      raise exception 'insufficient balance';
    end if;
    insert into public.coin_transactions (user_id, transaction_type, amount, description)
      values (auth.uid(), 'spend', -p_cost, 'check');
    return new_balance;
  end;
  $$;
  revoke execute on function public.check_spend(integer) from public;
  grant execute on function public.check_spend(integer) to authenticated;
`);

await asService();
await db.exec(`insert into auth.users values ('${ALICE}','alice@x.com'), ('${BOB}','bob@x.com')`);

/* ------------------------------------------------------------------------- */
/* PART 1 — the schema as 202607080001 left it. The attack works.             */
/* ------------------------------------------------------------------------- */

console.log("\nbefore 202610060003 (documenting the hole)");

await asAlice();
const mint = await db.query(
  "insert into public.coins (user_id, balance) values ($1, 999999) returning balance",
  [ALICE]
);
assert.equal(mint.rows[0].balance, 999999);
pass("a signed-in user CAN insert their own coins row with an arbitrary balance");

const readBack = await sql("select balance from public.coins where user_id = $1", [ALICE]);
assert.equal(readBack[0].balance, 999999);
pass("and the client's own balance read returns the minted figure");

const spendable = await db.query("select public.check_spend(40) as balance");
assert.equal(spendable.rows[0].balance, 999959);
pass("and the minted coins are spendable through a real debit RPC");

/* Reset Alice to a clean, unprovisioned account so PART 2 tests the same
   starting state: no wallet row, exactly the window the attack needs. */
await asService();
await db.exec(`delete from public.coin_transactions where user_id = '${ALICE}'`);
await db.exec(`delete from public.coins where user_id = '${ALICE}'`);

/* ------------------------------------------------------------------------- */
/* PART 2 — apply the migration.                                              */
/* ------------------------------------------------------------------------- */

await asOwner();
await db.exec(migration);
console.log("\nafter 202610060003");

/* --- the attack itself --------------------------------------------------- */

await asAlice();
const blocked = await attempt(() =>
  db.query("insert into public.coins (user_id, balance) values ($1, 999999)", [ALICE])
);
assert.equal(blocked.denied, true, `coin minting still succeeds: ${blocked.message}`);
pass(`coin minting is refused (${blocked.message})`);

/* --- the legitimate paths still work ------------------------------------- */

const provisioned = await attempt(() => db.query("select public.ensure_coin_wallet($1)", [ALICE]));
assert.equal(provisioned.denied, false, `ensure_coin_wallet broke: ${provisioned.message}`);
const afterProvision = await sql("select balance from public.coins where user_id = $1", [ALICE]);
assert.equal(afterProvision.length, 1);
assert.equal(afterProvision[0].balance, 0);
pass("ensure_coin_wallet (SECURITY DEFINER) still provisions a wallet at balance 0");

const read = await sql("select balance from public.coins where user_id = $1", [ALICE]);
assert.equal(read[0].balance, 0);
pass("the client can still read its own balance");

/* --- direct writes are gone ---------------------------------------------- */

const directUpdate = await attempt(() =>
  db.query("update public.coins set balance = 5000 where user_id = $1", [ALICE])
);
assert.equal(directUpdate.denied, true, "a client can still UPDATE coins.balance");
pass("a client cannot UPDATE its own balance");

const ledgerWrite = await attempt(() =>
  db.query(
    `insert into public.coin_transactions (user_id, transaction_type, amount, description)
     values ($1, 'purchase', 5000, 'self-credited')`,
    [ALICE]
  )
);
assert.equal(ledgerWrite.denied, true, "a client can still append to the ledger");
pass("a client cannot append to its own coin_transactions ledger");

const unlockWrite = await attempt(() =>
  db.query(
    "insert into public.chat_unlocks (user_id, conversation_id) values ($1, gen_random_uuid())",
    [ALICE]
  )
);
assert.equal(unlockWrite.denied, true, "a client can still write chat_unlocks");
pass("a client cannot write chat_unlocks");

const revealWrite = await attempt(() =>
  db.query(
    "insert into public.anonymous_sender_reveals (user_id, message_id) values ($1, gen_random_uuid())",
    [ALICE]
  )
);
assert.equal(revealWrite.denied, true, "a client can still write anonymous_sender_reveals");
pass("a client cannot write anonymous_sender_reveals");

/* --- the definer spend path still works ---------------------------------- */

await asService();
await db.exec(`update public.coins set balance = 100 where user_id = '${ALICE}'`);
await asAlice();
const spent = await db.query("select public.check_spend(40) as balance");
assert.equal(spent.rows[0].balance, 60);
pass("a SECURITY DEFINER debit RPC still moves the balance after the revoke");
const ledgerRow = await sql(
  "select amount from public.coin_transactions where user_id = $1 order by created_at desc limit 1",
  [ALICE]
);
assert.equal(ledgerRow[0].amount, -40);
pass("and its ledger row lands in the same transaction");

/* --- cross-tenant reads stay closed -------------------------------------- */

await asBob();
const crossRead = await sql("select balance from public.coins where user_id = $1", [ALICE]);
assert.equal(crossRead.length, 0, "one user can read another user's balance");
pass("one user still cannot read another user's balance (RLS untouched)");

await asAnon();
const anonRead = await sql("select balance from public.coins");
assert.equal(anonRead.length, 0, "anon can read wallets");
pass("anon still cannot read any wallet");

const anonMint = await attempt(() =>
  db.query("insert into public.coins (user_id, balance) values ($1, 1)", [ALICE])
);
assert.equal(anonMint.denied, true, "anon can write wallets");
pass("anon cannot write wallets");

/* --- the server path stays open ------------------------------------------ */

await asService();
const serviceWrite = await attempt(() =>
  db.query("update public.coins set balance = 250 where user_id = $1 returning balance", [BOB])
);
assert.equal(serviceWrite.denied, false, `service_role lost write access: ${serviceWrite.message}`);
pass("service_role keeps full write access for the server routes");

/* --- the policy is really gone, not merely shadowed ----------------------- */

const policies = await sql(
  "select policyname, cmd from pg_policies where schemaname = 'public' and tablename = 'coins' order by policyname"
);
assert.deepEqual(
  policies.map((p) => `${p.cmd}:${p.policyname}`),
  ["SELECT:Users can read own coins"],
  "coins should carry exactly one SELECT policy after the migration"
);
pass("coins carries exactly the SELECT policy — no INSERT policy left to find");

/* has_table_privilege rather than information_schema.role_table_grants: that
   view filters on the CURRENT role's membership, so it silently returns nothing
   when read as service_role and the assertion passes for the wrong reason. */
await asOwner();
for (const role of ["authenticated", "anon"]) {
  const [grants] = await sql(
    `select has_table_privilege($1, 'public.coins', 'SELECT') as sel,
            has_table_privilege($1, 'public.coins', 'INSERT') as ins,
            has_table_privilege($1, 'public.coins', 'UPDATE') as upd,
            has_table_privilege($1, 'public.coins', 'DELETE') as del`,
    [role]
  );
  assert.deepEqual(
    grants,
    { sel: true, ins: false, upd: false, del: false },
    `${role} should hold SELECT only on coins, found: ${JSON.stringify(grants)}`
  );
  pass(`${role} holds SELECT only on coins at the grant level too`);
}

console.log(`\n${checks}/${checks} coin RLS checks passed`);
