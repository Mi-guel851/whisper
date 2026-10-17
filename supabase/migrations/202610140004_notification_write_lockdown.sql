-- `public.notifications` is a server-written table. Clients may read their own
-- rows, mark them read and delete them; they may not create or rewrite them.
--
-- WHY
--
-- Every notification row in this database is written by a `security definer`
-- trigger or function: the message trigger, the friend-request trigger, the
-- missed-call / call-lifecycle RPCs, the coin transfer, the feed fan-out. There
-- are 45 such inserts in the migrations and not one client-side insert anywhere
-- in the web or native app.
--
-- The original policy (202608050001) nonetheless granted
-- `insert ... with check (auth.uid() = user_id)`, and every insert on this table
-- fires `deliver_notification_push`, which pushes to the author's own devices.
-- So any signed-in account could write unlimited rows — with a title, a body and
-- a `metadata.type` of its choosing — and make the server deliver them as real
-- Whisper notifications on its own phone: a push-quota burn and a self-phishing
-- surface that nothing in the product needs. A row inserted this way also
-- carries whatever `metadata.type` the client picked, so it selects its own push
-- route, its own channel and its own button set.
--
-- The same policy allowed `update` of any column, including `title`, `body` and
-- `metadata`, on a row the user owns. The app only ever writes `is_read`, so the
-- grant is narrowed to that column: a client cannot rewrite an alert's copy or
-- turn a feed notice into something that looks like a friend request.
--
-- WHAT STILL WORKS
--
--   * reading own rows                      — unchanged
--   * marking own rows read (is_read only)  — unchanged
--   * deleting own rows                     — unchanged
--   * every server-side insert              — unchanged (definer rights)
--
-- Re-runnable.

-- ---------------------------------------------------------------------------
-- 1. No client inserts
-- ---------------------------------------------------------------------------

drop policy if exists "Users can insert notifications" on public.notifications;
drop policy if exists "Users can create own notifications" on public.notifications;

-- ---------------------------------------------------------------------------
-- 2. UPDATE limited to the read flag
-- ---------------------------------------------------------------------------

-- The row-level policy stays (an UPDATE still has to name the caller's own row);
-- the column grant is what keeps the rest of the row out of reach.
drop policy if exists "Users can mark own notifications read" on public.notifications;
create policy "Users can mark own notifications read"
  on public.notifications
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

/* Every privilege a client role does not need, including the ones nobody uses
   today (TRUNCATE would empty the table through its triggers, REFERENCES and
   TRIGGER are how a privilege is turned into a future back door). Re-running is
   a no-op. */
revoke insert, update, delete, truncate, references, trigger
  on public.notifications from anon;
revoke insert, update, truncate, references, trigger
  on public.notifications from authenticated;

/* What a session may still do, on its OWN rows only (the policies above):
   read, mark read, delete. Only the read flag is writable — and a column grant
   is not a policy, so `using (auth.uid() = user_id)` still has to pass. */
grant select, delete on public.notifications to authenticated;
grant update (is_read) on public.notifications to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Verify the end state
-- ---------------------------------------------------------------------------

/* Assert, do not hope. A table-level grant that survived the revoke means the
   lockdown did not take, and a silent warning in a migration log is how that
   goes unnoticed for months. `UPDATE` appears here only as a table-level grant;
   the column grant the clients use is in information_schema.column_privileges
   and is what we want to keep. DELETE stays for authenticated on purpose (the
   delete-own-rows policy), never for anon. */
do $$
declare
  v_bad text;
begin
  select string_agg(distinct grantee || ' ' || privilege_type, ', ')
    into v_bad
    from information_schema.role_table_grants
   where table_schema = 'public'
     and table_name = 'notifications'
     and (
       (grantee = 'anon'
        and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'))
       or (grantee = 'authenticated'
        and privilege_type in ('INSERT', 'UPDATE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'))
     );

  if v_bad is not null then
    raise exception 'notifications still grants % to client roles — the lockdown did not take', v_bad;
  end if;

  raise notice 'notifications: a session can read, mark read and delete its own rows, and nothing else';
end $$;
