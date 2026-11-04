begin;

create or replace function public.approve_feed_content(
  p_author_id uuid,
  p_body text,
  p_image_paths text[] default '{}',
  p_poll_options jsonb default null,
  p_image_previews text[] default '{}'
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Server approval required' using errcode = '42501';
  end if;
  if cardinality(p_image_paths) > 10 then
    raise exception 'Too many images';
  end if;
  delete from public.feed_content_approvals
  where (author_id, fingerprint) in (
    select author_id, fingerprint
    from public.feed_content_approvals
    where expires_at < now()
    order by expires_at
    limit 200
  );
  insert into public.feed_content_approvals(
    author_id,
    fingerprint,
    image_paths,
    image_previews,
    expires_at
  )
  values (
    p_author_id,
    public.feed_content_fingerprint(p_author_id, p_body, p_image_paths[1], p_poll_options, p_image_previews[1]),
    coalesce(p_image_paths, '{}'),
    coalesce(p_image_previews, '{}'),
    now() + interval '10 minutes'
  )
  on conflict (author_id, fingerprint) do update
  set image_paths = excluded.image_paths,
      image_previews = excluded.image_previews,
      expires_at = excluded.expires_at;
end;
$$;

revoke all on function public.approve_feed_content(uuid, text, text[], jsonb, text[]) from public, anon, authenticated;
grant execute on function public.approve_feed_content(uuid, text, text[], jsonb, text[]) to service_role;

notify pgrst, 'reload schema';
commit;
