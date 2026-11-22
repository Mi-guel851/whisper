import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const migration = read('supabase/migrations/202611220001_membership_chat_styles.sql');

test('Premium and Gold styles are free, expire correctly, and preserve prior purchases', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
      create table public.membership_policy(singleton boolean primary key,policy jsonb);
      insert into public.membership_policy values(true,'{"plans":{"free":{"price":0},"premium":{"price":987},"gold":{"price":2345}}}');
      create table public.membership_accounts(user_id uuid primary key,current_subscription_id uuid,next_subscription_id uuid);
      create table public.membership_subscriptions(id uuid primary key,user_id uuid,tier text,starts_at timestamptz,expires_at timestamptz);
      create table public.user_bubble_styles(user_id uuid,style text,primary key(user_id,style));
      create table public.user_preferences(user_id uuid primary key,bubble_style text,updated_at timestamptz default now());
      create table public.coins(user_id uuid primary key,balance int);
      create table public.coin_transactions(amount int);
      create function public.valid_bubble_styles() returns text[] language sql immutable as $$ select array['aurora','midnight','violet','ember','mint','glass'] $$;
    `);
    // Use the production active-subscription and tier functions, not mocked tier answers.
    const membership = read('supabase/migrations/202611020001_membership_entitlements.sql');
    await db.exec(membership.slice(membership.indexOf('create or replace function public.membership_active_subscription'), membership.indexOf('create or replace function public.membership_cycle')));
    await db.exec(migration);
    await db.exec(migration); // Safe to reapply without changing prices or ownership.
    const user = '11111111-1111-4111-8111-111111111111';
    const sub = '22222222-2222-4222-8222-222222222222';
    await db.query(`select set_config('test.uid',$1,false)`, [user]);
    await db.query('insert into coins values($1,100)',[user]);
    await db.query("insert into user_bubble_styles values($1,'mint')",[user]);
    const rpc = async sql => (await db.query(sql)).rows[0].result;
    let state = await rpc('select my_bubble_style_state() as result');
    assert.deepEqual(state.available_styles, ['aurora','mint']);
    assert.equal(state.included, false);
    await assert.rejects(db.query("select apply_bubble_style('glass',5)"), error => error.code === 'WH203');
    assert.equal((await rpc("select apply_bubble_style('mint',5) as result")).charged,0);
    await db.query(`insert into membership_subscriptions values($1,$2,'premium',now()-interval '1 day',now()+interval '1 day')`,[sub,user]);
    await db.query('insert into membership_accounts values($1,$2,null)',[user,sub]);
    for (const tier of ['premium','gold']) {
      await db.query('update membership_subscriptions set tier=$1',[tier]);
      state = await rpc('select my_bubble_style_state() as result');
      assert.equal(state.available_styles.length,6);
      assert.equal(state.included,true);
      for (const style of state.available_styles) {
        const result = await rpc(`select apply_bubble_style('${style}',5) as result`);
        assert.equal(result.charged,0); assert.equal(result.price,0);
      }
    }
    assert.equal((await db.query('select balance from coins')).rows[0].balance,100);
    assert.equal((await db.query('select count(*)::int n from coin_transactions')).rows[0].n,0);
    assert.equal((await db.query('select count(*)::int n from user_bubble_styles')).rows[0].n,1,'membership styles must not become permanent purchases');
    await db.exec("update membership_subscriptions set expires_at=now()-interval '1 hour'");
    state = await rpc('select my_bubble_style_state() as result');
    assert.equal(state.style,'aurora'); assert.equal(state.included,false);
    assert.deepEqual(state.available_styles,['aurora','mint']);
    await assert.rejects(db.query("select apply_bubble_style('glass',0)"),error => error.code==='WH203');
    assert.equal((await rpc("select apply_bubble_style('mint',0) as result")).style,'mint');
    await db.exec("update membership_subscriptions set starts_at=now()+interval '1 day',expires_at=now()+interval '2 days'");
    assert.equal((await rpc('select my_bubble_style_state() as result')).included,false,'scheduled plans cannot authorize styles early');
    await assert.rejects(db.query("select apply_bubble_style('unknown',0)"),error=>error.code==='22023');
    const policy = (await db.query('select policy from membership_policy')).rows[0].policy;
    assert.equal(policy.plans.premium.price,987); assert.equal(policy.plans.gold.price,2345);
    assert.equal(policy.plans.free.bubble_styles,false); assert.equal(policy.plans.gold.bubble_styles,true);
    await db.exec("select set_config('test.uid','',false)");
    await assert.rejects(db.query('select my_bubble_style_state()'),error=>error.code==='28000');
    await assert.rejects(db.query("select apply_bubble_style('aurora',0)"),error=>error.code==='28000');
    assert.equal((await db.query("select has_function_privilege('anon','public.apply_bubble_style(text,integer)','EXECUTE') allowed")).rows[0].allowed,false);
  } finally { await db.close(); }
});
