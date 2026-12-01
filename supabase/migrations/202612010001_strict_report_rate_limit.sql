-- ============================================================================
-- 202612010001_strict_report_rate_limit.sql
--
-- REPORT BOMBING
--
-- A report is cheap, anonymous to its target, and — once enough arrive — can be
-- used to bury somebody. Reporting the same post twice is already impossible
-- (primary key on post_id + reporter_id) and reporting your own post is already
-- refused by the insert policy, but neither stops one account from filing
-- hundreds of reports across the feed in a minute.
--
-- This adds the missing ceiling, in the database, where a client that never
-- touches the app's API cannot avoid it: at most 40 reports per reporter per
-- rolling hour. That is far above ordinary use — a person who finds forty posts
-- worth reporting in an hour is being diligent, not spamming — and far below
-- what it takes to bury a timeline.
--
-- Deliberately NOT added here: any automatic hide-after-N-reports rule. Counting
-- reports is not evidence, and a threshold that hides content on count alone
-- hands every coordinated group a censor button. Reports go to the admin queue;
-- a human decides. The limit exists to keep that queue readable.
--
-- Safe and idempotent to re-run.
-- ============================================================================

begin;

create or replace function public.enforce_report_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_recent integer;
begin
  -- The same reporter cannot file the same report twice; the primary key says
  -- so. This guard is about volume across different posts.
  select count(*) into v_recent
  from public.public_feed_reports r
  where r.reporter_id = new.reporter_id
    and r.created_at > now() - interval '1 hour';

  if v_recent >= 40 then
    raise exception 'Too many reports in the last hour. Try again later.'
      using errcode = '53400';
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_report_rate_limit_trigger on public.public_feed_reports;
create trigger enforce_report_rate_limit_trigger
  before insert on public.public_feed_reports
  for each row execute function public.enforce_report_rate_limit();

create index if not exists public_feed_reports_reporter_age
  on public.public_feed_reports (reporter_id, created_at desc);

revoke all on function public.enforce_report_rate_limit() from public, anon, authenticated;

comment on function public.enforce_report_rate_limit() is
  'Caps report-bombing at 40 reports per reporter per rolling hour. Reports still go to human review; nothing is auto-hidden on count.';

notify pgrst, 'reload schema';

commit;
