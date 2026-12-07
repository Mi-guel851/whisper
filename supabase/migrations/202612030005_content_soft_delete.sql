-- ===========================================================================
-- 202612030005 — soft delete for moderated public content.
--
-- WHY THIS IS A FIFTH MIGRATION
--
--   The brief lists four admin-schema migrations, and this is not one of them.
--   It exists because `admin-delete-content` is specified as a soft delete with
--   a 30-day grace period, and the schema had no way to express either: the
--   only removal mechanism in the product was `public_feed_posts.hidden`, a
--   boolean with no timestamp, no author and no reason. "Hidden" answers
--   "should this be shown"; it cannot answer "when was it removed, by whom,
--   why, and when does it stop being recoverable".
--
--   The file is additive and touches no RLS policy. Nothing else about the
--   four migrations changed.
--
-- WHAT IT ADDS
--
--   public_feed_posts.deleted_at     when a moderator removed the row
--   public_feed_posts.deleted_by     which admin_users row did it
--   public_feed_posts.delete_reason  the reason they gave (10–500 characters)
--
--   A soft delete also sets `hidden = true` through the existing
--   `admin_set_post_hidden` RPC, so the post vanishes from every reader at
--   once — the SELECT policy is `expires_at > now() and not hidden` and has
--   been since 202609160001. The columns above are the bookkeeping that makes
--   the removal reversible and accountable.
--
-- SCOPE, STATED SO IT IS NOT WIDENED BY ACCIDENT
--
--   Only public feed posts and replies. Private correspondence (`messages`,
--   `direct_messages`) is deliberately out of scope: no role in this product
--   is authorised to read it, and a delete-by-id capability would be a way to
--   probe for the existence of private messages. Moderation of private content
--   belongs behind a report, which does not exist for messages today.
--
-- THE GRACE PERIOD
--
--   `admin_purge_deleted_content()` hard-deletes rows whose `deleted_at` is
--   more than 30 days old. It is SECURITY DEFINER and service-role-only, and
--   `admin-delete-content` calls it opportunistically — the same "ride on
--   traffic that already exists" pattern `flag_stale_temp_passwords` uses,
--   because this deployment has no scheduler. Cascades (replies, likes,
--   reports, views) are handled by the foreign keys.
--
-- IDEMPOTENT: add-column-if-not-exists, do-blocked constraint,
-- index-if-not-exists, drop-overloads guard.
-- ===========================================================================

begin;

alter table public.public_feed_posts
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references public.admin_users(id) on delete set null,
  add column if not exists delete_reason text;

do $$
begin
  alter table public.public_feed_posts
    add constraint public_feed_posts_delete_reason_check
    check (
      deleted_at is null
      or (delete_reason is not null and char_length(delete_reason) between 10 and 500)
    );
exception when duplicate_object then null;
end $$;

comment on column public.public_feed_posts.deleted_at is
  'Set when a moderator removes the post through the admin console. Cleared by a restore. Rows older than the grace period are purged by admin_purge_deleted_content().';
comment on column public.public_feed_posts.deleted_by is
  'admin_users.id of the moderator who removed the post. Nulled if that admin row is deleted; the audit trail in admin_actions still names them.';
comment on column public.public_feed_posts.delete_reason is
  'Why the post was removed, as the moderator typed it. 10 to 500 characters.';

-- The purge scans for "deleted and older than the grace period". Partial,
-- because in steady state almost nothing is in the trash.
create index if not exists public_feed_posts_deleted_at_idx
  on public.public_feed_posts (deleted_at)
  where deleted_at is not null;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_purge_deleted_content'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.admin_purge_deleted_content(
  p_grace interval default interval '30 days'
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  removed integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role only' using errcode = '42501';
  end if;

  delete from public.public_feed_posts
   where deleted_at is not null
     and deleted_at < now() - coalesce(p_grace, interval '30 days');

  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function public.admin_purge_deleted_content(interval) from public, anon, authenticated;
grant execute on function public.admin_purge_deleted_content(interval) to service_role;

commit;

-- ===========================================================================
-- VERIFY, as `authenticated`, in the SQL editor
--
--   select deleted_at, deleted_by, delete_reason from public.public_feed_posts limit 1;
--     -- the columns are readable by the feed's own SELECT policy (hidden rows
--     --    are not), but the function below is not callable:
--   select public.admin_purge_deleted_content();   -- denied
--
-- ROLLBACK
--   drop function if exists public.admin_purge_deleted_content(interval);
--   drop index if exists public.public_feed_posts_deleted_at_idx;
--   alter table public.public_feed_posts
--     drop constraint if exists public_feed_posts_delete_reason_check,
--     drop column if exists delete_reason,
--     drop column if exists deleted_by,
--     drop column if exists deleted_at;
-- ===========================================================================
