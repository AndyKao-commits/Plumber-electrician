-- Confirmed closed-account policy: no self-service profile or tenant creation.
-- Keep the signature for old clients but deny even if a grant is reintroduced.
create or replace function public.complete_signup(p_name text,p_org_name text default null,p_login_id text default null)
returns public.profiles language plpgsql security invoker set search_path=public,pg_temp as $closed$
begin
 raise exception '本系統不開放自行註冊，請由管理員開通帳號' using errcode='42501';
end $closed$;
revoke all on function public.complete_signup(text,text,text) from public,anon,authenticated,service_role;
comment on function public.complete_signup(text,text,text) is 'Retired; all accounts are provisioned by the authorized administrator.';
do $legacy$ begin
 if to_regprocedure('public.complete_signup(text,text)') is not null then
  execute 'revoke all on function public.complete_signup(text,text) from public,anon,authenticated,service_role';
 end if;
end $legacy$;
-- No client may insert an organization or profile directly. Service-role
-- administrator provisioning is unaffected. Existing rows are not altered.
create policy v11_no_client_org_create on public.organizations as restrictive for insert to anon,authenticated with check(false);
create policy v11_no_client_profile_create on public.profiles as restrictive for insert to anon,authenticated with check(false);
notify pgrst,'reload schema';
