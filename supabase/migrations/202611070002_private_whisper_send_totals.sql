-- Aggregate successful signed-in sends without storing message/recipient links.
begin;
create table if not exists public.whisper_send_daily (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  send_count bigint not null default 0 check (send_count >= 0),
  primary key (user_id, day)
);
alter table public.whisper_send_daily enable row level security;
revoke all on public.whisper_send_daily from public, anon, authenticated;
grant select on public.whisper_send_daily to authenticated;
drop policy if exists whisper_send_daily_owner on public.whisper_send_daily;
create policy whisper_send_daily_owner on public.whisper_send_daily
  for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.count_private_whisper_send()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_sender uuid := auth.uid();
begin
  if auth.role() = 'authenticated' and v_sender is not null and v_sender <> new.recipient_id then
    insert into public.whisper_send_daily(user_id, day, send_count)
      values (v_sender, (now() at time zone 'UTC')::date, 1)
      on conflict(user_id, day) do update
        set send_count = public.whisper_send_daily.send_count + 1;
  end if;
  return new;
end;
$$;
revoke all on function public.count_private_whisper_send() from public, anon, authenticated;
drop trigger if exists count_private_whisper_send on public.messages;
create trigger count_private_whisper_send after insert on public.messages
  for each row execute function public.count_private_whisper_send();

create or replace function public.my_whisper_send_totals()
returns jsonb language sql stable security invoker set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'total', coalesce((select sum(send_count) from public.whisper_send_daily where user_id = auth.uid()), 0),
    'week', (select jsonb_agg(coalesce(d.send_count, 0) order by g.day)
      from generate_series(0, 6) as g(day)
      left join public.whisper_send_daily d on d.user_id = auth.uid()
        and d.day = (now() at time zone 'UTC')::date - 6 + g.day)
  );
$$;
revoke all on function public.my_whisper_send_totals() from public, anon, authenticated;
grant execute on function public.my_whisper_send_totals() to authenticated;
do $$ begin
  if exists(select 1 from pg_publication where pubname = 'supabase_realtime') and
     not exists(select 1 from pg_publication_tables where pubname = 'supabase_realtime'
       and schemaname = 'public' and tablename = 'whisper_send_daily') then
    alter publication supabase_realtime add table public.whisper_send_daily;
  end if;
end $$;
notify pgrst, 'reload schema';
commit;
