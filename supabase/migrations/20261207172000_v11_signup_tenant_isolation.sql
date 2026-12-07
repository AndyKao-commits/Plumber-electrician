-- No implicit membership of an existing company through public signup.
create or replace function public.complete_signup(p_name text,p_org_name text default null,p_login_id text default null)
returns public.profiles language plpgsql security definer set search_path=public,pg_temp as $signup$
declare v_uid uuid:=auth.uid(); v_email text; v_org uuid;
 v_name text:=nullif(btrim(coalesce(p_name,'')),'');
 v_org_name text:=nullif(btrim(coalesce(p_org_name,'')),'');
 v_login text:=nullif(lower(btrim(coalesce(p_login_id,''))),'');
 v_row public.profiles%rowtype;
begin
 if v_uid is null then raise exception '尚未登入' using errcode='42501'; end if;
 select email into v_email from auth.users where id=v_uid for update;
 if not found then raise exception '帳號不存在' using errcode='42501'; end if;
 select * into v_row from public.profiles where id=v_uid;
 if found then
  if coalesce(v_row.account_status,'active')<>'active' then raise exception '帳號未啟用' using errcode='42501'; end if;
  return v_row;
 end if;
 if v_org_name is null then raise exception '加入既有公司須由管理員開通帳號' using errcode='42501'; end if;
 if v_name is null then raise exception '請填寫姓名'; end if;
 if v_login is not null and (v_login !~ '^[a-z][a-z0-9._-]{2,31}$' or lower(coalesce(v_email,''))<>v_login||'@login.eg.local') then raise exception '帳號識別不符'; end if;
 insert into public.organizations(name) values(v_org_name) returning id into v_org;
 insert into public.profiles(id,organization_id,name,role,email,login_id,finance_authorized,access_template,account_status)
 values(v_uid,v_org,v_name,'boss',v_email,v_login,true,'owner','active') returning * into v_row;
 return v_row;
end $signup$;
revoke all on function public.complete_signup(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.complete_signup(text,text,text) to authenticated;
comment on function public.complete_signup(text,text,text) is 'Explicit independent tenant creation only; administrator provisioning for existing tenants.';
do $legacy$ begin
 if to_regprocedure('public.complete_signup(text,text)') is not null then
 execute 'revoke all on function public.complete_signup(text,text) from public,anon,authenticated,service_role';
 end if;
end $legacy$;
notify pgrst,'reload schema';
