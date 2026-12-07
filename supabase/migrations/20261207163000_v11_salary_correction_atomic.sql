-- Salary settings, corrections and their audit records must commit together.
create or replace function public.upsert_employee_pay_setting_atomic(p_user_id uuid,p_pay_type text,p_base_amount numeric,p_effective_from date,p_note text default null)
returns public.employee_pay_settings language plpgsql security definer set search_path=public,pg_temp as $setting$
declare
 v_org uuid:=public.current_user_org_id(); v_actor uuid:=auth.uid();
 v_before public.employee_pay_settings%rowtype; v_after public.employee_pay_settings%rowtype;
 v_name text;
begin
 if v_actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可設定薪資' using errcode='42501'; end if;
 if p_pay_type is null or p_pay_type not in ('monthly','daily','hourly') or p_base_amount is null or p_base_amount<0 or p_base_amount<>trunc(p_base_amount) or p_effective_from is null then raise exception '薪資設定無效'; end if;
 perform 1 from public.profiles where id=p_user_id and organization_id=v_org for update;
 if not found then raise exception '找不到組織成員' using errcode='42501'; end if;
 select name into v_name from public.profiles where id=v_actor and organization_id=v_org;
 select * into v_before from public.employee_pay_settings where organization_id=v_org and user_id=p_user_id and effective_from=p_effective_from for update;
 insert into public.employee_pay_settings(organization_id,user_id,pay_type,base_amount,effective_from,note,updated_by,updated_at)
 values(v_org,p_user_id,p_pay_type,p_base_amount,p_effective_from,nullif(btrim(p_note),''),v_actor,now())
 on conflict(organization_id,user_id,effective_from) do update set pay_type=excluded.pay_type,base_amount=excluded.base_amount,note=excluded.note,updated_by=excluded.updated_by,updated_at=excluded.updated_at
 returning * into v_after;
 update public.profiles set pay_type=p_pay_type::public.pay_type where id=p_user_id and organization_id=v_org;
 if not found then raise exception '薪資類型同步失敗'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
 values(v_org,'salary.setting',v_actor,v_name,'employee_pay_settings',v_after.id::text,case when v_before.id is null then null else to_jsonb(v_before)::text end,to_jsonb(v_after)::text,'ok');
 return v_after;
end $setting$;
revoke all on function public.upsert_employee_pay_setting_atomic(uuid,text,numeric,date,text) from public,anon,authenticated,service_role;
grant execute on function public.upsert_employee_pay_setting_atomic(uuid,text,numeric,date,text) to authenticated;

create or replace function public.correct_salary_entry_atomic(p_id uuid,p_amount numeric,p_title text,p_note text,p_note_provided boolean,p_reason text,p_expected_updated_at timestamptz)
returns public.salary_entries language plpgsql security definer set search_path=public,pg_temp as $correction$
declare
 v_org uuid:=public.current_user_org_id(); v_actor uuid:=auth.uid();
 v_before public.salary_entries%rowtype; v_after public.salary_entries%rowtype;
 v_reason text:=btrim(coalesce(p_reason,'')); v_name text;
begin
 if v_actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可更正薪資' using errcode='42501'; end if;
 if length(v_reason)<2 or length(v_reason)>200 then raise exception '更正原因無效'; end if;
 select * into v_before from public.salary_entries where id=p_id and organization_id=v_org for update;
 if not found then raise exception '找不到薪資項目' using errcode='42501'; end if;
 if v_before.status not in ('confirmed','paid') then raise exception '僅已確認／已支付項目需走更正流程'; end if;
 if p_expected_updated_at is null or v_before.updated_at is distinct from p_expected_updated_at then raise exception '薪資項目已變更，請重新整理'; end if;
 if p_amount is null or p_amount=0 or p_amount<>trunc(p_amount) then raise exception '薪資金額無效'; end if;
 if v_before.category='deduction' then p_amount:=-abs(p_amount); elsif v_before.category<>'adjustment' and p_amount<0 then raise exception '此類別金額需為正數'; end if;
 update public.salary_entries set amount=p_amount,title=coalesce(nullif(btrim(p_title),''),v_before.title),
 note=case when p_note_provided then nullif(btrim(p_note),'') else v_before.note end,updated_at=clock_timestamp()
 where id=p_id and organization_id=v_org returning * into v_after;
 if not found then raise exception '薪資更正失敗'; end if;
 insert into public.salary_entry_corrections(organization_id,salary_entry_id,before_json,after_json,reason,corrected_by)
 values(v_org,p_id,to_jsonb(v_before)::text,to_jsonb(v_after)::text,v_reason,v_actor);
 select name into v_name from public.profiles where id=v_actor and organization_id=v_org;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result,message)
 values(v_org,'salary.entry.correct',v_actor,v_name,'salary_entry',p_id::text,to_jsonb(v_before)::text,to_jsonb(v_after)::text,'ok',v_reason);
 return v_after;
end $correction$;
revoke all on function public.correct_salary_entry_atomic(uuid,numeric,text,text,boolean,text,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.correct_salary_entry_atomic(uuid,numeric,text,text,boolean,text,timestamptz) to authenticated;

-- Protect direct browser mutations while keeping existing ordinary salary entry
-- insertion/status updates and period locking. Definer RPCs write their own audit.
create or replace function public.guard_direct_salary_correction()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $guard$
begin
 if current_user='authenticated' and old.status in ('confirmed','paid') and
 (new.amount is distinct from old.amount or new.title is distinct from old.title or new.note is distinct from old.note) then
 raise exception '已確認薪資必須使用正式更正交易' using errcode='42501'; end if;
 return new;
end $guard$;
revoke all on function public.guard_direct_salary_correction() from public,anon,authenticated,service_role;
create trigger trg_direct_salary_correction before update on public.salary_entries for each row execute function public.guard_direct_salary_correction();

-- Restrict new writes to the setting RPC. Preserve historical rows and reads.
create policy v11_pay_setting_no_direct_insert on public.employee_pay_settings as restrictive for insert to authenticated with check(false);
create policy v11_pay_setting_no_direct_update on public.employee_pay_settings as restrictive for update to authenticated using(false) with check(false);
create policy v11_pay_setting_no_direct_delete on public.employee_pay_settings as restrictive for delete to authenticated using(false);
create policy v11_salary_correction_no_direct_insert on public.salary_entry_corrections as restrictive for insert to authenticated with check(false);

create or replace function public.audit_authenticated_salary_write()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $audit$
declare v_before jsonb; v_after jsonb; v_row jsonb; v_org uuid; v_action text; v_target text; v_name text;
begin
 if current_user<>'authenticated' then if tg_op='DELETE' then return old; else return new; end if; end if;
 if tg_op<>'INSERT' then v_before:=to_jsonb(old); end if;
 if tg_op<>'DELETE' then v_after:=to_jsonb(new); end if;
 if tg_op='UPDATE' and v_before=v_after then return new; end if;
 v_row:=coalesce(v_after,v_before); v_org:=(v_row->>'organization_id')::uuid;
 if auth.uid() is null or v_org is distinct from public.current_user_org_id() or not coalesce(public.current_user_is_boss_like(),false) then raise exception '無權操作薪資' using errcode='42501'; end if;
 if tg_table_name='salary_entries' then
  v_target:='salary_entry';
  v_action:=case when tg_op='INSERT' then 'salary.entry.create' when tg_op='DELETE' then 'salary.entry.delete'
   when v_before->>'status' is distinct from v_after->>'status' then 'salary.entry.'||(v_after->>'status') else 'salary.entry.update' end;
 else
  v_target:='salary_payment'; v_action:='salary.payment.'||case tg_op when 'INSERT' then 'create' when 'DELETE' then 'delete' else 'update' end;
 end if;
 select name into v_name from public.profiles where id=auth.uid() and organization_id=v_org;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
 values(v_org,v_action,auth.uid(),v_name,v_target,v_row->>'id',v_before::text,v_after::text,'ok');
 if tg_op='DELETE' then return old; else return new; end if;
end $audit$;
revoke all on function public.audit_authenticated_salary_write() from public,anon,authenticated,service_role;
create trigger trg_audit_salary_entry after insert or update or delete on public.salary_entries for each row execute function public.audit_authenticated_salary_write();
create trigger trg_audit_salary_payment after insert or update or delete on public.salary_payments for each row execute function public.audit_authenticated_salary_write();
notify pgrst,'reload schema';
