import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
const read=name=>readFileSync(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8');
const OWNER='11111111-1111-4111-8111-111111111111';
const one=async(sql,args=[])=>(await db.query(sql,args)).rows[0];
try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
 create function auth.role() returns text language sql stable as $$select current_setting('test.role',true)$$;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.user',true),'')::uuid$$;
 create table auth.users(id uuid primary key);
 create table public.coins(user_id uuid primary key,balance integer not null default 0 check(balance>=0),updated_at timestamptz);
 create table public.coin_transactions(id uuid primary key default gen_random_uuid(),user_id uuid,transaction_type text,amount integer,description text,reference text,metadata jsonb,created_at timestamptz default now());
 create function public.ensure_coin_wallet(target_user uuid) returns void language sql security definer as $$insert into public.coins(user_id)values(target_user) on conflict do nothing$$;
 grant usage on schema public,auth to anon,authenticated,service_role;
 select set_config('test.role','service_role',false);`);
 await db.query('insert into auth.users values($1)',[OWNER]);
 await db.exec(read('202611200001_coin_purchase_records.sql'));
 await db.exec(read('202611230001_payment_provider_fees.sql'));
 assert.equal((await one('select payment_settlement_ready() ready')).ready,true);
 const begin=ref=>db.query("select begin_coin_purchase($1,$2,100,100000,'NGN','ngn',null)",[OWNER,ref]);
 const fulfill=(ref,gross,fees,currency='NGN')=>one('select * from fulfill_coin_purchase_with_fees($1,$2,$3,null,null,null,$4)',[ref,gross,currency,fees]);
 await begin('fee-inclusive');
 assert.equal((await fulfill('fee-inclusive',101523,1523)).purchased_coins,100);
 assert.equal((await fulfill('fee-inclusive',101523,1523)).already_credited,true);
 assert.equal((await one('select balance from coins')).balance,100);
 const receipt=await one("select provider_amount_minor_units,provider_fees_minor_units from coin_purchases where reference='fee-inclusive'");
 assert.equal(Number(receipt.provider_amount_minor_units),101523);assert.equal(Number(receipt.provider_fees_minor_units),1523);
 assert.equal((await one('select count(*)::int n from coin_transactions')).n,1);
 await begin('reject-bad');
 for(const [gross,fees]of[[99999,0],[101523,null],[101523,1522],[101523,-1],[101523,101523],[null,1523],[0,0]])await assert.rejects(fulfill('reject-bad',gross,fees));
 await assert.rejects(fulfill('reject-bad',101523,1523,'USD'),/Currency mismatch/);
 assert.equal((await one('select balance from coins')).balance,100);
 for(const role of ['anon','authenticated']){
  await db.exec(`set role ${role};select set_config('test.role','${role}',false);`);
  await assert.rejects(fulfill('reject-bad',101523,1523),/permission denied/);
  await assert.rejects(db.query('select payment_settlement_ready()'),/permission denied/);
  await db.exec("reset role;select set_config('test.role','service_role',false)");
 }
 await begin('rollback-test');
 await db.exec("create function reject_credit() returns trigger language plpgsql as $$begin raise exception 'ledger unavailable';end$$;create trigger reject_credit before insert on coin_transactions for each row execute function reject_credit();");
 await assert.rejects(fulfill('rollback-test',101523,1523),/ledger unavailable/);
 assert.equal((await one('select balance from coins')).balance,100);
 assert.equal((await one("select status from coin_purchases where reference='rollback-test'")).status,'pending');
 await db.exec('drop trigger reject_credit on coin_transactions');
 assert.equal((await fulfill('rollback-test',101523,1523)).wallet_balance,200);
 console.log('PASS real SQL: principal/fee split, exact quantity, replay, invalid payments, privileges and atomic rollback/retry.');
}finally{await db.close()}
