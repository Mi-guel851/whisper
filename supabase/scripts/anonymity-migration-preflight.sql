-- Pre-flight for supabase/migrations/202610310005_global_anonymity_and_public_link_gate.sql
--
-- WHY THIS EXISTS
-- ---------------
-- Applying 202610310005 straight into the SQL editor failed with:
--
--     ERROR: 42703: column p.anon_name does not exist
--     LINE 136: p.anon_name,
--
-- Line 136 is inside public.public_link_identity_for(). The function is
-- SECURITY DEFINER and PostgreSQL validates the body when it is created, so
-- the failure is raised at CREATE time, not at call time. It means the live
-- public.profiles table has no anon_name column.
--
-- profiles.anon_name is created by:
--     202608210001_unique_identities.sql   (add column if not exists anon_name text)
--
-- and is used by:
--     202610210007_global_anonymous_names.sql
--     202610210008_chat_name_consent.sql
--     202610310005_global_anonymity_and_public_link_gate.sql
--
-- So the live project has NOT applied the anonymous-identity migration chain.
-- 202610310005 depends on objects it does not create, and cannot be applied on
-- its own. This script reports exactly which prerequisites are present so the
-- project's history can be reconciled deliberately, rather than patching the
-- symptom with a hand-made anon_name column.
--
-- HOW TO RUN
-- ----------
-- 1. Read-only. Run it in the SQL editor as the project owner.
-- 2. Every section prints PASS / MISSING / PRESENT.
-- 3. Run it against BOTH the staging clone and production.
--
-- The remediation is NOT "add the column by hand". It is to apply the missing
-- migrations in version order (supabase db push after confirming the linked
-- project and the migration list), because 007 and 008 also repair handles,
-- build the normalized unique index, and create the consent RPCs that
-- 202610310005 redefines. A hand-made column would leave the anonymous
-- handles unassigned and the index unbuilt.

\echo '=== 0. Environment ==='
select current_database() as db,
       current_user as run_as,
       current_setting('server_version') as pg_version,
       to_regclass('public.profiles') as profiles_table;

\echo ''
\echo '=== 1. profiles columns required by the anonymity chain ==='
-- anon_name is the one that broke the apply. display_name is revoked from
-- client roles later, but the function still reads it, so it must exist too.
select c.column_name,
       c.data_type,
       c.is_nullable,
       case
         when c.column_name = 'anon_name'    then 'REQUIRED by 202608210001 / 007 / 008 / 202610310005'
         when c.column_name = 'display_name' then 'REQUIRED by 202609080003 / 202610310005'
         when c.column_name = 'username'     then 'REQUIRED by the public-link lookup'
         when c.column_name = 'avatar_url'   then 'REQUIRED by the public-link reveal'
         when c.column_name = 'bio'          then 'REQUIRED by the public-link lookup'
         else 'not checked here'
       end as required_by
  from information_schema.columns c
 where c.table_schema = 'public'
   and c.table_name = 'profiles'
   and c.column_name in ('id','username','anon_name','display_name','avatar_url','bio','created_at')
 order by c.column_name;

\echo ''
\echo '=== 2. Missing columns on public.profiles (expected: none) ==='
select required.column_name
  from (values
          ('id'), ('username'), ('anon_name'), ('display_name'),
          ('avatar_url'), ('bio'), ('created_at')
       ) as required(column_name)
 where not exists (
   select 1
     from information_schema.columns c
    where c.table_schema = 'public'
      and c.table_name = 'profiles'
      and c.column_name = required.column_name
 );

\echo ''
\echo '=== 3. Objects that 202610310005 depends on ==='
-- chat_identities_for / chat_name_overrides / my_display_name /
-- profile_global_name_visibility / set_chat_name_visibility /
-- set_global_name_reveal / set_my_display_name come from 202610210008.
select p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as args,
       n.nspname as schema
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in (
     'chat_identities_for', 'chat_name_overrides', 'my_display_name',
     'profile_global_name_visibility', 'set_chat_name_visibility',
     'set_global_name_reveal', 'set_my_display_name'
   )
 order by p.proname;

\echo ''
\echo '=== 4. Missing functions above (expected: none) ==='
select required.proname as missing_function
  from (values
          ('chat_identities_for'), ('chat_name_overrides'), ('my_display_name'),
          ('profile_global_name_visibility'), ('set_chat_name_visibility'),
          ('set_global_name_reveal'), ('set_my_display_name')
       ) as required(proname)
 where not exists (
   select 1
     from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = required.proname
 );

\echo ''
\echo '=== 5. Supporting tables and sequence ==='
select 'public.public_link_identity_visibility' as object, to_regclass('public.public_link_identity_visibility')::text as present
union all select 'public.chat_name_overrides', to_regclass('public.chat_name_overrides')::text
union all select 'public.profile_global_name_visibility', to_regclass('public.profile_global_name_visibility')::text
union all select 'public.anon_name_remediations', to_regclass('public.anon_name_remediations')::text
union all select 'public.anon_name_serial', to_regclass('public.anon_name_serial')::text
union all select 'public.conversations', to_regclass('public.conversations')::text;

\echo ''
\echo '=== 6. Anonymous handle health ==='
-- If anon_name exists but these are non-zero, migration 007 has a repair step
-- that must run before 202310005. Do not hand-assign names.
select count(*) as profiles,
       count(*) filter (where anon_name is null) as unnamed,
       count(*) filter (where anon_name is not null and
         anon_name !~ '^[A-Za-z][A-Za-z0-9._-]{2,63}$') as invalid
  from public.profiles;

\echo ''
\echo '=== 7. Normalized duplicate handles (must be empty) ==='
select lower(btrim(anon_name) collate "C") as normalized_name, count(*)
  from public.profiles
 where anon_name is not null
 group by 1
having count(*) > 1
 order by count(*) desc
 limit 50;

\echo ''
\echo '=== 8. Normalized unique index (created by 202610210007) ==='
select indexname, indexdef
  from pg_indexes
 where schemaname = 'public'
   and tablename = 'profiles'
   and indexdef ilike '%anon_name%';

\echo ''
\echo '=== 9. The anon_name trigger (created by 202610210007) ==='
select tgname, pg_get_triggerdef(t.oid) as definition
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relname = 'profiles'
   and not t.tgisinternal;

\echo ''
\echo '=== 10. Client-role read access to profiles.display_name ==='
-- MUST be false. The migration revokes it, but a column-level grant survives
-- a table-level revoke, so check both the table and the column.
select
  has_table_privilege('anon', 'public.profiles', 'SELECT') as anon_table_select,
  has_column_privilege('anon', 'public.profiles', 'display_name', 'SELECT') as anon_display_name_select,
  has_column_privilege('authenticated', 'public.profiles', 'display_name', 'SELECT') as authenticated_display_name_select,
  has_column_privilege('anon', 'public.profiles', 'anon_name', 'SELECT') as anon_anon_name_select,
  has_column_privilege('authenticated', 'public.profiles', 'anon_name', 'SELECT') as authenticated_anon_name_select;

\echo ''
\echo '=== 11. Applied migration history (what the project actually ran) ==='
-- supabase db push tracks applied migrations BY VERSION, so a duplicate
-- version number means one of the two files was silently skipped. Compare
-- this list against supabase/migrations/ before pushing.
select version, name, statements
  from supabase_migrations.schema_migrations
 order by version;

\echo ''
\echo '=== 12. Duplicate versions in the applied history (must be empty) ==='
-- A duplicate version in the REPOSITORY is how a migration gets silently
-- skipped; check that from the repo, not from SQL:
--
--   ls supabase/migrations/ | cut -d_ -f1 | sort | uniq -d
--
-- Here, check the applied history for the same problem: the same version
-- recorded twice means the project recorded a version it ran under a
-- different filename.
select version, count(*) as applied_rows,
       array_agg(name order by name) as names
  from supabase_migrations.schema_migrations
 group by version
having count(*) > 1
 order by version;

\echo ''
\echo '=== 12b. Applied history, newest last ==='
-- Cross-check this against the repository with the companion script:
--   node supabase/scripts/check-migration-versions.mjs
-- It lists duplicate version slots in supabase/migrations/ and the applied
-- versions above that no longer exist in the checkout.
select m.version, m.name
  from supabase_migrations.schema_migrations m
 order by m.version;

\echo ''
\echo '=== 13. Realtime publication columns for public.profiles ==='
-- The anonymous handle is public; the real display name is not. If
-- display_name appears in the publication, it is published to every
-- subscriber and that is a leak independent of the chat gate.
select pubname, schemaname, tablename, attnames
  from pg_publication_tables
 where pubname = 'supabase_realtime'
   and schemaname = 'public'
   and tablename = 'profiles';

\echo ''
\echo '=== END ==='
-- Next step if sections 2, 4 or 5 report anything missing:
--   Apply the missing migrations in version order with the normal reviewed
--   workflow. Do NOT paste a hand-made "alter table profiles add column
--   anon_name text" into production: the trigger that assigns handles, the
--   normalized unique index, and the consent RPCs would still be absent, and
--   the anonymity gate would then run against unassigned handles.
