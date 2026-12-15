begin;
create extension if not exists pg_net with schema extensions;
create table public.notice_phone_attempts (
 notice_id uuid not null references public.notices(id) on delete cascade,
 subscription_id uuid not null references public.web_push_subscriptions(id) on delete cascade,
 created_at timestamptz not null default now(), primary key(notice_id,subscription_id)
);
create table public.web_push_test_limits(user_id uuid references public.profiles(id) on delete cascade, minute bigint not null, primary key(user_id,minute));
alter table public.notice_phone_attempts enable row level security;
alter table public.web_push_test_limits enable row level security;
revoke all on public.notice_phone_attempts,public.web_push_test_limits from public,anon,authenticated;
grant all on public.notice_phone_attempts,public.web_push_test_limits to service_role;
create function public.claim_notice_phone_push(p_notice_id uuid)
returns table(id uuid,endpoint text,p256dh text,auth text)
language sql security invoker set search_path='' as $$
 with claimed as (
 insert into public.notice_phone_attempts(notice_id,subscription_id)
 select n.id,s.id from public.notices n join public.web_push_subscriptions s on s.user_id=n.user_id and s.organization_id=n.organization_id
 join public.profiles p on p.id=s.user_id and p.organization_id=s.organization_id
 where n.id=p_notice_id and n.unread and n.created_at > now()-interval '5 minutes' and p.account_status='active'
 on conflict do nothing returning subscription_id)
 select s.id,s.endpoint,s.p256dh,s.auth from claimed c join public.web_push_subscriptions s on s.id=c.subscription_id;
$$;
revoke all on function public.claim_notice_phone_push(uuid) from public,anon,authenticated;
grant execute on function public.claim_notice_phone_push(uuid) to service_role;
create function public.dispatch_notice_phone_push() returns trigger language plpgsql security definer set search_path='' as $$
declare v_url text; v_secret text;
begin
 if not new.unread then return new; end if;
 if not exists(select 1 from public.web_push_subscriptions where user_id=new.user_id and organization_id=new.organization_id) then return new; end if;
 select decrypted_secret into v_url from vault.decrypted_secrets where name='web_push_function_url';
 select decrypted_secret into v_secret from vault.decrypted_secrets where name='web_push_cron_secret';
 if v_url is null or v_secret is null then return new; end if;
 perform net.http_post(url:=replace(v_url,'/web-push-reminders','/web-push-events'),headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_secret),body:=jsonb_build_object('noticeId',new.id),timeout_milliseconds:=20000);
 return new;
exception when others then
 raise warning 'Phone push dispatch unavailable; in-app notice retained'; return new;
end $$;
revoke all on function public.dispatch_notice_phone_push() from public,anon,authenticated;
create trigger notice_phone_push after insert on public.notices for each row execute function public.dispatch_notice_phone_push();
-- Bound rate-limit metadata; no retry of notification delivery.
select cron.schedule('phone-push-metadata-cleanup','15 19 * * *',$job$delete from public.web_push_test_limits where minute < extract(epoch from now())::bigint/60-1440;$job$);
commit;
