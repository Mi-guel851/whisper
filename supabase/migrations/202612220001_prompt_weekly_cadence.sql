-- Four randomized follow reminders per account, shared across web/native.
-- Calendar weeks are Monday 00:00 UTC. Inactive users catch up only while active;
-- overdue slots never create a burst (six-hour floor, including week rollover).
begin;

create table if not exists public.social_prompt_cadence (
  user_id uuid primary key references auth.users(id) on delete cascade,
  week_start timestamptz not null,
  due_at timestamptz[] not null check (cardinality(due_at) = 4),
  shown_count integer not null default 0 check (shown_count between 0 and 4),
  last_shown_at timestamptz
);
alter table public.social_prompt_cadence enable row level security;
-- Clients can neither reset their counter nor read another account's schedule.
revoke all on table public.social_prompt_cadence from public, anon, authenticated;

create or replace function public.claim_social_follow_prompt()
returns table (show boolean, next_due_at timestamptz, shown_count integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := statement_timestamp();
  v_week timestamptz := date_trunc('week', v_now at time zone 'UTC') at time zone 'UTC';
  v_slots timestamptz[];
  v_row public.social_prompt_cadence%rowtype;
  v_due timestamptz;
  v_show boolean := false;
  v_reset boolean := false;
begin
  if v_user is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  -- Each quarter of a week has a randomized opportunity. Persist the draw once;
  -- refreshing, signing in again or switching platforms cannot reroll it.
  select array_agg(v_week + (slot * interval '42 hours') + (random() * interval '42 hours') order by slot)
    into v_slots from generate_series(0, 3) as slots(slot);
  insert into public.social_prompt_cadence(user_id, week_start, due_at)
    values (v_user, v_week, v_slots)
    on conflict (user_id) do nothing;

  select c.* into v_row from public.social_prompt_cadence c
    where c.user_id = v_user for update;
  if v_row.week_start <> v_week then
    v_reset := true;
    v_row.week_start := v_week;
    v_row.due_at := v_slots;
    v_row.shown_count := 0;
    -- Deliberately retain last_shown_at across the week boundary.
  end if;

  if v_row.shown_count < 4 then
    v_due := greatest(v_row.due_at[v_row.shown_count + 1],
      coalesce(v_row.last_shown_at + interval '6 hours', '-infinity'::timestamptz));
    if v_now >= v_due then
      v_show := true;
      v_row.shown_count := v_row.shown_count + 1;
      v_row.last_shown_at := v_now;
    end if;
  end if;

  -- An early/no-op check must not generate another row version every hour.
  if v_reset or v_show then
    update public.social_prompt_cadence c set
      week_start = v_row.week_start, due_at = v_row.due_at,
      shown_count = v_row.shown_count, last_shown_at = v_row.last_shown_at
      where c.user_id = v_user;
  end if;

  if v_row.shown_count = 4 then
    v_due := v_week + interval '7 days';
  else
    v_due := greatest(v_row.due_at[v_row.shown_count + 1],
      coalesce(v_row.last_shown_at + interval '6 hours', '-infinity'::timestamptz));
  end if;
  return query select v_show, v_due, v_row.shown_count;
end;
$$;
revoke all on function public.claim_social_follow_prompt() from public, anon;
grant execute on function public.claim_social_follow_prompt() to authenticated;

commit;
