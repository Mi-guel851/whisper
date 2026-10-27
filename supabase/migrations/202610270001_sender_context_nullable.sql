-- ===========================================================================
-- Sender-context columns must accept NULL: the trusted-hints trigger
-- (202610210009) deliberately blanks every client-supplied sender_* value on
-- insert, because those columns are no longer a trusted source (the server
-- observes context into anonymous_hint_metadata instead).
--
-- The live `messages` table predates this repo's migration history: it was
-- created by hand, and 202608220002 reconciled the sender_* columns with
-- `add column if not exists` - a NO-OP against production, which therefore
-- kept whatever nullability the hand schema chose. If any of those columns
-- is NOT NULL (with a default, which is why sends worked while clients
-- simply omitted them), the discard trigger's assignment of NULL violates it
-- on EVERY insert: SQLSTATE 23502, which is exactly the unmapped code that
-- started failing both the web and native whisper send the moment
-- 202610210009 applied, while reads kept working.
--
-- Dropping NOT NULL is the product-correct state anyway: a whisper sent
-- after the hardening has no client-trusted sender context at all, and the
-- paid Hint reads the server-observed metadata table for new messages
-- (whisper_hint_availability reports can_unlock=false when none exists).
-- Nothing is dropped, no values change, fully idempotent and rerun-proof.
-- ===========================================================================

do $$
declare
  col record;
begin
  for col in
    select column_name
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'messages'
      and column_name in (
        'sender_country', 'sender_state', 'sender_city', 'sender_device',
        'sender_username', 'sender_email_name', 'sender_user_id'
      )
      and is_nullable = 'NO'
  loop
    execute format('alter table public.messages alter column %I drop not null', col.column_name);
    raise notice 'messages.% now nullable: the discard trigger blanks it on insert', col.column_name;
  end loop;
end $$;

-- Defence in depth: if a future schema re-adds NOT NULL to a sender column,
-- the discard trigger must never be the thing that violates it. Recreate the
-- trigger function so it blanks only columns that are actually nullable,
-- generated from the live catalog at apply time.
do $$
declare
  assigns text;
begin
  select string_agg(format('  new.%I := null;', column_name), E'\n' order by ordinal_position)
    into assigns
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'messages'
    and column_name in (
      'sender_country', 'sender_state', 'sender_city', 'sender_device',
      'sender_username', 'sender_email_name', 'sender_user_id'
    );
  execute format(
    $fn$
    create or replace function public.whisper_discard_client_sender_context()
    returns trigger language plpgsql security definer set search_path = '' as $body$
    begin
    %s
      return new;
    end;
    $body$;
    $fn$
    , coalesce(assigns, '')
  );
end $$;
