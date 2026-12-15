begin;
create table public.web_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  organization_id uuid not null default public.current_user_org_id() references public.organizations(id),
  endpoint text not null unique check (length(endpoint) <= 2048 and endpoint ~ '^https://(fcm\.googleapis\.com/fcm/send/|([a-z0-9-]+\.)?push\.services\.mozilla\.com/wpush/|web\.push\.apple\.com/Q)[A-Za-z0-9_/?=&%+.-]+$'),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}=?$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}={0,2}$'),
  last_indices jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index web_push_subscriptions_user_idx on public.web_push_subscriptions(user_id);
alter table public.web_push_subscriptions enable row level security;
revoke all on public.web_push_subscriptions from public, anon, authenticated;
grant select, delete on public.web_push_subscriptions to authenticated;
grant insert(endpoint, p256dh, auth) on public.web_push_subscriptions to authenticated;
grant all on public.web_push_subscriptions to service_role;
create policy web_push_own on public.web_push_subscriptions for all to authenticated
using (user_id = auth.uid() and organization_id = public.current_user_org_id())
with check (user_id = auth.uid() and organization_id = public.current_user_org_id());

-- Attempt ledger: reserve BEFORE sending. An uncertain result is never automatically resent.
create table public.web_push_deliveries (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.web_push_subscriptions(id) on delete cascade,
  local_date date not null,
  slot text not null check (slot in ('morning','noon','evening')),
  message_index integer not null check (message_index between 0 and 11),
  status text not null default 'attempted' check (status in ('attempted','accepted','failed','expired')),
  created_at timestamptz not null default now(),
  unique(subscription_id, local_date, slot)
);
alter table public.web_push_deliveries enable row level security;
revoke all on public.web_push_deliveries from public, anon, authenticated;
grant all on public.web_push_deliveries to service_role;

-- Caller supplies no date, recipient or message. Only the service role can claim the current slot.
create function public.claim_web_push_reminders()
returns table(delivery_id uuid, subscription_id uuid, endpoint text, p256dh text, auth text,
              slot text, local_date date, message_index integer)
language plpgsql security invoker set search_path = '' as $$
declare
  v_time timestamp := clock_timestamp() at time zone 'Asia/Taipei';
  v_slot text;
  v_row public.web_push_subscriptions%rowtype;
  v_previous integer;
  v_index integer;
  v_id uuid;
begin
  if extract(isodow from v_time) > 5 then return; end if;
  v_slot := case
    when v_time::time >= time '07:30' and v_time::time < time '07:35' then 'morning'
    when v_time::time >= time '12:00' and v_time::time < time '12:05' then 'noon'
    when v_time::time >= time '17:00' and v_time::time < time '17:05' then 'evening'
  end;
  if v_slot is null then return; end if;
  delete from public.web_push_deliveries d where d.local_date < v_time::date - 30;
  for v_row in
    select s.* from public.web_push_subscriptions s
    join public.profiles p on p.id = s.user_id and p.organization_id = s.organization_id
    where p.account_status = 'active'
      and not exists (select 1 from public.web_push_deliveries d
        where d.subscription_id = s.id and d.local_date = v_time::date and d.slot = v_slot)
    order by s.id limit 100 for update of s skip locked
  loop
    v_previous := (v_row.last_indices ->> v_slot)::integer;
    v_index := floor(random() * case when v_previous is null then 12 else 11 end)::integer;
    if v_previous is not null and v_index >= v_previous then v_index := v_index + 1; end if;
    v_id := null;
    insert into public.web_push_deliveries(subscription_id, local_date, slot, message_index)
      values(v_row.id, v_time::date, v_slot, v_index)
      on conflict do nothing returning id into v_id;
    if v_id is null then continue; end if;
    update public.web_push_subscriptions s set last_indices = jsonb_set(s.last_indices, array[v_slot], to_jsonb(v_index))
      where s.id = v_row.id;
    return query select v_id, v_row.id, v_row.endpoint, v_row.p256dh, v_row.auth, v_slot, v_time::date, v_index;
  end loop;
end $$;
revoke all on function public.claim_web_push_reminders() from public, anon, authenticated;
grant execute on function public.claim_web_push_reminders() to service_role;
commit;
