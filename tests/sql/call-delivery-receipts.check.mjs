import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const scalar = async (sql, args = []) => (await db.query(sql,args)).rows[0].value;
try {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    grant usage on schema auth,public to anon,authenticated;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
    create table public.call_logs(call_id uuid primary key,callee_id uuid,caller_id uuid,status text,started_at timestamptz default now(),ended_at timestamptz);
    create table public.device_tokens(id uuid primary key,user_id uuid,platform text,client_kind text);
    create table public.push_installations(id uuid primary key,user_id uuid,token_id uuid,secret_hash bytea);
    revoke all on public.call_logs,public.device_tokens,public.push_installations from anon,authenticated;
    insert into public.call_logs(call_id,callee_id,caller_id,status) values('${id(10)}','${id(2)}','${id(1)}','ringing');
    insert into public.device_tokens values('${id(20)}','${id(2)}','android','expo');
    insert into public.push_installations values('${id(30)}','${id(2)}','${id(20)}',sha256(convert_to(repeat('a',64),'UTF8')));`);
  await db.exec(readFileSync(new URL('../../supabase/migrations/202611010009_call_delivery_receipts.sql',import.meta.url),'utf8'));
  await db.exec(`set role authenticated; select set_config('test.uid','${id(1)}',false);`);
  assert.equal(await scalar('select acknowledge_call_ringing($1) as value',[id(10)]),false,'caller cannot confirm its own delivery');
  await db.exec(`select set_config('test.uid','${id(2)}',false);`);
  assert.equal(await scalar('select acknowledge_call_ringing($1) as value',[id(10)]),true);
  await db.exec('reset role');
  const first = await scalar(`select ringing_received_at as value from call_logs where call_id='${id(10)}'`);
  await db.exec(`set role anon;`);
  const acknowledge = (secret='a'.repeat(64),call=id(10)) => scalar('select acknowledge_installation_call_ringing($1,$2,$3) as value',[id(30),secret,call]);
  assert.equal(await acknowledge('wrong'),false);
  assert.equal(await acknowledge('b'.repeat(64)),false);
  assert.equal(await acknowledge(),true);
  await db.exec('reset role');
  assert.equal(Number(await scalar(`select ringing_received_at as value from call_logs where call_id='${id(10)}'`)),Number(first),'duplicate receipts preserve the first timestamp');
  assert.equal(await scalar(`select status as value from call_logs where call_id='${id(10)}'`),'ringing','receipt cannot answer a call');
  for (const status of ['answered','canceled','declined','missed','completed']) {
    await db.query('update call_logs set status=$1',[status]);
    await db.exec('set role anon'); assert.equal(await acknowledge(),false,status); await db.exec('reset role');
  }
  await db.exec(`update call_logs set status='ringing',started_at=now()-interval '31 seconds'; set role anon;`);
  assert.equal(await acknowledge(),false,'expired call cannot gain a receipt');
  await db.exec(`reset role; update call_logs set started_at=now(),callee_id='${id(3)}'; set role anon;`);
  assert.equal(await acknowledge(),false,'lease cannot confirm another callee');
  await db.exec(`reset role; update call_logs set callee_id='${id(2)}'; delete from device_tokens; set role anon;`);
  assert.equal(await acknowledge(),false,'revoked token cannot confirm delivery');
  await assert.rejects(db.query('select * from call_logs'),/permission denied/);
  console.log('Call receipt migration passed: callee authority, scoped lease, revocation, timeout, idempotence and terminal-state guards.');
} finally { await db.close(); }
