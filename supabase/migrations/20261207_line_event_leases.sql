-- Service-role-only persistent lease across Edge Function instances.
-- No existing business rows are altered.
create table if not exists public.line_event_leases (
  line_user_id text primary key,
  token uuid not null,
  expires_at timestamptz not null
);
alter table public.line_event_leases enable row level security;
revoke all on public.line_event_leases from public, anon, authenticated;
grant select, insert, update, delete on public.line_event_leases to service_role;
create or replace function public.claim_line_event_lease(p_user_id text, p_token uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare acquired boolean;
begin
  insert into public.line_event_leases as l (line_user_id, token, expires_at)
    values (p_user_id, p_token, clock_timestamp() + interval '10 minutes')
    on conflict (line_user_id) do update set token = excluded.token, expires_at = excluded.expires_at
    where l.expires_at < clock_timestamp()
    returning true into acquired;
  return coalesce(acquired, false);
end;
$$;
create or replace function public.release_line_event_lease(p_user_id text, p_token uuid)
returns void language sql security invoker set search_path = '' as $$
  delete from public.line_event_leases where line_user_id = p_user_id and token = p_token;
$$;
revoke all on function public.claim_line_event_lease(text, uuid) from public, anon, authenticated;
revoke all on function public.release_line_event_lease(text, uuid) from public, anon, authenticated;
grant execute on function public.claim_line_event_lease(text, uuid) to service_role;
grant execute on function public.release_line_event_lease(text, uuid) to service_role;
