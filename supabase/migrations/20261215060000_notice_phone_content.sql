create or replace function public.dispatch_notice_phone_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  if not new.unread or not exists (
    select 1 from public.web_push_subscriptions s
    where s.user_id = new.user_id and s.organization_id = new.organization_id
  ) then
    return new;
  end if;

  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'web_push_function_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'web_push_cron_secret';
  if v_url is null or v_secret is null then return new; end if;

  perform net.http_post(
    url := replace(v_url, '/web-push-reminders', '/web-push-events'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    body := jsonb_build_object('noticeId', new.id, 'actorId', auth.uid()),
    timeout_milliseconds := 20000
  );
  return new;
exception when others then
  raise warning 'notice phone push dispatch failed';
  return new;
end;
$$;

revoke all on function public.dispatch_notice_phone_push() from public, anon, authenticated;
