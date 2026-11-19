import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite(),OWNER='11111111-1111-1111-1111-111111111111',OTHER='22222222-2222-2222-2222-222222222222';
const one=async(sql,args=[])=>(await db.query(sql,args)).rows[0];
const credit=(owner,reference,coins=1503)=>one('select credit_verified_payment($1,$2,$3,$4,$5) as balance',[owner,reference,'NGN',coins*1000,coins]);
try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
 create function auth.role() returns text language sql stable as $$select current_setting('test.role',true)$$;
 create table public.coins(user_id uuid primary key,balance integer not null default 0 check(balance>=0),updated_at timestamptz);
 create table public.coin_transactions(id uuid primary key default gen_random_uuid(),user_id uuid,transaction_type text,amount integer,description text,reference text,metadata jsonb);
 create function public.ensure_coin_wallet(target_user uuid) returns void language sql security definer as $$insert into public.coins(user_id)values(target_user) on conflict do nothing$$;
 grant usage on schema public,auth to anon,authenticated,service_role;
 grant select,insert,update,delete on public.coins,public.coin_transactions to anon,authenticated;
 select set_config('test.role','service_role',false);`);
 await db.exec(readFileSync(new URL('../../supabase/migrations/202611010007_payment_credit_guards.sql',import.meta.url),'utf8'));
 assert.equal((await credit(OWNER,'verified-1503')).balance,1503);
 assert.equal((await credit(OWNER,'verified-1503')).balance,1503);
 assert.equal((await one('select count(*)::int as count from coin_transactions')).count,1);
 await assert.rejects(credit(OTHER,'verified-1503'),/another account/);
 for(const coins of [0,-1,1000001])await assert.rejects(credit(OWNER,'bad-'+String(coins),coins),/Invalid coin amount/);
 for(const role of ['anon','authenticated']){
  await db.exec(`set role ${role};select set_config('test.role','${role}',false);`);
  await assert.rejects(credit(OWNER,'client-'+role),/permission denied/);
  await assert.rejects(db.exec(`update coins set balance=999999`),/permission denied/);
  await assert.rejects(db.exec(`insert into coin_transactions(amount)values(999999)`),/permission denied/);
  await db.exec('reset role');
 }
 await db.exec(`select set_config('test.role','authenticated',false);`);
 await assert.rejects(credit(OWNER,'claims-bypass'),/Not authorized/);
 await db.exec(`select set_config('test.role','service_role',false);
 create function reject_ledger() returns trigger language plpgsql as $$begin raise exception 'test ledger unavailable';end$$;
 create trigger reject_ledger before insert on coin_transactions for each row execute function reject_ledger();`);
 await assert.rejects(credit(OWNER,'atomic-failure'),/test ledger unavailable/);
 assert.equal((await one('select balance from coins where user_id=$1',[OWNER])).balance,1503,'ledger failure rolls back the balance credit');
 assert.equal((await one("select count(*)::int as count from coin_transactions where reference='atomic-failure'")).count,0);
 await db.exec('drop trigger reject_ledger on coin_transactions');
 assert.equal((await credit(OWNER,'atomic-failure',237)).balance,1740,'retry credits the exact quantity once');
 console.log('PASS real SQL settlement: exact custom quantity, replay, cross-account replay, minting permissions, limits and atomic rollback/retry. PGlite is single-session; this does not measure concurrent production requests.');
}finally{await db.close()}
