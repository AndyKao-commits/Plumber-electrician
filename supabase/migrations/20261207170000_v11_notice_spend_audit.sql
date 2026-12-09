-- Keep existing spend-setting permissions; audit the actual transaction.
create or replace function public.audit_spend_setting_write()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $audit$
declare v_name text;
begin
 if current_user<>'authenticated' then return new; end if;
 if auth.uid() is null or new.organization_id is distinct from public.current_user_org_id() or not coalesce(public.current_user_is_boss_like(),false) then raise exception '無權修改額度' using errcode='42501'; end if;
 select name into v_name from public.profiles where id=auth.uid() and organization_id=new.organization_id;
 if not found or new.updated_by is distinct from auth.uid() then raise exception '額度操作人員不符' using errcode='42501'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
 values(new.organization_id,'permission.update',auth.uid(),v_name,'org_spend_settings',new.organization_id::text,case when tg_op='UPDATE' then to_jsonb(old)::text else null end,to_jsonb(new)::text,'ok');
 return new;
end $audit$;
revoke all on function public.audit_spend_setting_write() from public,anon,authenticated,service_role;
create trigger trg_audit_spend_setting_write after insert or update on public.org_spend_settings for each row execute function public.audit_spend_setting_write();

-- Browser todo completion stays within existing own-notice RLS.
create or replace function public.audit_own_todo_completion()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $todo$
declare v_name text;
begin
 if current_user<>'authenticated' or old.kind<>'todo' or old.status='done' or new.status<>'done' then return new; end if;
 if auth.uid() is null or old.user_id is distinct from auth.uid() or old.organization_id is distinct from public.current_user_org_id() then raise exception '無權完成待辦' using errcode='42501'; end if;
 select name into v_name from public.profiles where id=auth.uid() and organization_id=old.organization_id;
 if not found then raise exception '無權完成待辦' using errcode='42501'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
 values(old.organization_id,'todo.complete',auth.uid(),v_name,'todo',old.id::text,jsonb_build_object('status',old.status)::text,jsonb_build_object('status','done')::text,'ok');
 return new;
end $todo$;
revoke all on function public.audit_own_todo_completion() from public,anon,authenticated,service_role;
create trigger trg_audit_own_todo_completion after update of status on public.notices for each row execute function public.audit_own_todo_completion();

-- LINE has service role, so authorize the bound active account explicitly.
create or replace function public.complete_line_todo_atomic(p_id uuid,p_org uuid,p_profile uuid,p_line_user_id text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $line$
declare v_name text; v_row public.notices%rowtype;
begin
 select name into v_name from public.profiles where id=p_profile and organization_id=p_org and line_user_id=p_line_user_id and nullif(p_line_user_id,'') is not null and coalesce(account_status,'active')='active';
 if not found then raise exception 'LINE 身分驗證失敗' using errcode='42501'; end if;
 select * into v_row from public.notices where id=p_id and organization_id=p_org and user_id=p_profile and kind='todo' for update;
 if not found then raise exception '找不到待辦或無權操作' using errcode='42501'; end if;
 if v_row.status<>'done' then
  update public.notices set status='done',unread=false where id=p_id;
  insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
  values(p_org,'todo.complete',p_profile,v_name,'todo',p_id::text,jsonb_build_object('status',v_row.status)::text,jsonb_build_object('status','done','source','line')::text,'ok');
 end if;
 return jsonb_build_object('id',v_row.id,'title',v_row.title);
end $line$;
revoke all on function public.complete_line_todo_atomic(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.complete_line_todo_atomic(uuid,uuid,uuid,text) to service_role;
notify pgrst,'reload schema';
