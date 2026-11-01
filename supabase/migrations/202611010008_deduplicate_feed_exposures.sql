begin;
-- Same nonce stays idempotent across a guest-cookie loss or account refresh.
-- Serialize per post (the counter update already takes a row lock per post),
-- then suppress overlapping surfaces and quick re-entry for thirty seconds.
create index if not exists feed_impression_nonce_lookup on public.public_feed_impression_events(post_id,event_id);
create or replace function public.record_feed_view_events_internal(p_events jsonb,p_viewer uuid,p_guest uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_event record; v_post record; v_actor text; v_inserted integer; v_recorded integer:=0;
  v_accepted uuid[]:='{}'; v_counted uuid[]:='{}'; v_counts jsonb; v_should_count boolean;
begin
  if p_viewer is null and p_guest is null then raise exception 'Viewer required' using errcode='42501'; end if;
  v_actor := case when p_viewer is not null then 'u:'||encode(sha256(convert_to(p_viewer::text,'UTF8')),'hex') else 'g:'||p_guest::text end;
  for v_event in
    select e."postId" as post_id,e."eventId" as event_id
    from jsonb_to_recordset(p_events) as e("postId" uuid,"eventId" uuid)
    where e."postId" is not null and e."eventId" is not null
    order by e."postId",e."eventId" limit 200
  loop
    v_accepted:=array_append(v_accepted,v_event.event_id);
    select p.id,p.author_id,p.parent_post_id into v_post from public.public_feed_posts p
      where p.id=v_event.post_id and not coalesce(p.hidden,false) and p.expires_at>now();
    if not found then continue; end if;
    if v_post.parent_post_id is not null and not exists(select 1 from public.public_feed_posts parent
      where parent.id=v_post.parent_post_id and not coalesce(parent.hidden,false) and parent.expires_at>now()) then continue; end if;
    if p_viewer is not null and (
      exists(select 1 from public.blocked_users b where (b.user_id=p_viewer and b.blocked_user_id=v_post.author_id)
        or (b.blocked_user_id=p_viewer and b.user_id=v_post.author_id))
      or exists(select 1 from public.public_feed_reports r where r.reporter_id=p_viewer and r.post_id=v_post.id)
    ) then continue; end if;
    perform pg_advisory_xact_lock(hashtextextended(v_post.id::text,110108));
    if not exists(select 1 from public.public_feed_impression_events old
      where old.post_id=v_post.id and old.event_id=v_event.event_id) then
      v_should_count := not exists(select 1 from public.public_feed_impression_events recent
        where recent.post_id=v_post.id and recent.actor_key=v_actor and recent.counted
          and recent.created_at>clock_timestamp()-interval '30 seconds');
      -- Persist suppressed nonces too: a lost cooldown receipt must not turn
      -- into another impression when the same request is retried later.
      insert into public.public_feed_impression_events(post_id,event_id,actor_key,is_guest,counted)
        values(v_post.id,v_event.event_id,v_actor,p_viewer is null,v_should_count) on conflict do nothing;
      get diagnostics v_inserted=row_count;
      if v_inserted>0 and v_should_count then
        update public.public_feed_posts target set view_count=coalesce(target.view_count,0)+1 where target.id=v_post.id;
        v_recorded:=v_recorded+1;
      end if;
    end if;
    v_counted:=array_append(v_counted,v_post.id);
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('post_id',p.id,'view_count',coalesce(p.view_count,0))),'[]'::jsonb)
    into v_counts from public.public_feed_posts p where p.id=any(v_counted);
  return jsonb_build_object('counts',v_counts,'accepted',to_jsonb(v_accepted),'recorded',v_recorded);
end;
$$;
revoke all on function public.record_feed_view_events_internal(jsonb,uuid,uuid) from public,anon,authenticated,service_role;

notify pgrst,'reload schema';
commit;
