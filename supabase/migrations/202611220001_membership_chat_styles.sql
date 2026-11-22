-- Chat appearance is a membership benefit, never a separate coin purchase.
-- Keep existing purchases usable after membership expiry.
update public.membership_policy set policy = jsonb_set(jsonb_set(jsonb_set(policy,
  '{plans,free,bubble_styles}', 'false'::jsonb),
  '{plans,premium,bubble_styles}', 'true'::jsonb),
  '{plans,gold,bubble_styles}', 'true'::jsonb)
where singleton;

create or replace function public.my_bubble_style_state()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_included boolean;
  v_available text[];
  v_style text;
  v_expires timestamptz;
begin
  if v_me is null then raise exception 'Not authenticated' using errcode='28000'; end if;
  v_included := public.membership_tier(v_me) in ('premium','gold');
  select array_agg(style) into v_available from unnest(public.valid_bubble_styles()) as styles(style)
    where v_included or style='aurora' or exists (
      select 1 from public.user_bubble_styles b where b.user_id=v_me and b.style=styles.style);
  select bubble_style into v_style from public.user_preferences where user_id=v_me;
  if v_style is null or not (v_style=any(v_available)) then v_style:='aurora'; end if;
  select expires_at into v_expires from public.membership_subscriptions
    where id=public.membership_active_subscription(v_me);
  return jsonb_build_object('style',v_style,'available_styles',v_available,
    'included',v_included,'expires_at',v_expires);
end $$;
revoke all on function public.my_bubble_style_state() from public,anon;
grant execute on function public.my_bubble_style_state() to authenticated;

-- Preserve the signature for older installed clients. The legacy price is
-- ignored: even clients sending 5 can never be charged by this function.
create or replace function public.apply_bubble_style(p_style text,p_expected_price int default 5)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_style text := btrim(coalesce(p_style,''));
  v_balance int;
begin
  if v_me is null then raise exception 'Not authenticated' using errcode='28000'; end if;
  if not (v_style=any(public.valid_bubble_styles())) then
    raise exception 'Unknown bubble style.' using errcode='22023';
  end if;
  if v_style<>'aurora' and public.membership_tier(v_me) not in ('premium','gold') and not exists (
    select 1 from public.user_bubble_styles where user_id=v_me and style=v_style
  ) then
    raise exception 'Chat bubble customization is included with Premium and Gold.' using errcode='WH203';
  end if;
  insert into public.user_preferences(user_id,bubble_style) values(v_me,v_style)
    on conflict(user_id) do update set bubble_style=excluded.bubble_style,updated_at=now();
  select balance into v_balance from public.coins where user_id=v_me;
  return jsonb_build_object('style',v_style,'charged',0,'price',0,'balance',v_balance);
end $$;
revoke all on function public.apply_bubble_style(text,int) from public,anon;
grant execute on function public.apply_bubble_style(text,int) to authenticated;

create or replace function public.personalization_prices()
returns jsonb language sql stable set search_path = '' as $$
 select jsonb_build_object('custom_sound_unlock',20,'bubble_style',0,'bubble_style_membership',true)
$$;
revoke all on function public.personalization_prices() from public,anon;
grant execute on function public.personalization_prices() to authenticated,service_role;
