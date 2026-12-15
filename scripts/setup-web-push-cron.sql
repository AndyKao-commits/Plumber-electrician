-- Run only after the migration, Edge Function, and secrets are deployed.
-- Vault must already contain web_push_function_url and web_push_cron_secret.
-- Function URL: https://<project-ref>.supabase.co/functions/v1/web-push-reminders
-- Never put the cron secret in this file, GitHub, or job SQL.
begin;
do $$ begin
  if coalesce(current_setting('cron.timezone', true), 'UTC') not in ('UTC', 'GMT', 'Etc/UTC') then
    raise exception 'Reminder schedule requires pg_cron timezone UTC';
  end if;
  if not exists(select 1 from pg_extension where extname = 'pg_cron')
    or not exists(select 1 from pg_extension where extname = 'pg_net') then
    raise exception 'Enable pg_cron and pg_net before installing reminder schedules';
  end if;
  if not exists(select 1 from vault.decrypted_secrets where name = 'web_push_function_url')
    or not exists(select 1 from vault.decrypted_secrets where name = 'web_push_cron_secret') then
    raise exception 'Configure reminder URL and dedicated cron secret in Vault first';
  end if;
end $$;
-- pg_cron uses UTC. Monday 07:30 Taipei is Sunday 23:30 UTC.
select cron.schedule('web-push-morning', '30 23 * * 0-4', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'web_push_function_url'),
    headers := jsonb_build_object('Content-Type','application/json','Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'web_push_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 120000);
$job$);
select cron.schedule('web-push-noon', '0 4 * * 1-5', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'web_push_function_url'),
    headers := jsonb_build_object('Content-Type','application/json','Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'web_push_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 120000);
$job$);
select cron.schedule('web-push-evening', '0 9 * * 1-5', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'web_push_function_url'),
    headers := jsonb_build_object('Content-Type','application/json','Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'web_push_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 120000);
$job$);
commit;
