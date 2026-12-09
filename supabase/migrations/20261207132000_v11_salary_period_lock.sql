-- Writers take the same period lock as statement confirmation/release.
-- NOWAIT-style advisory acquisition prevents lock-order deadlocks on multi-row writes.
create or replace function public.guard_salary_period_write()
returns trigger language plpgsql set search_path=public,pg_temp as $$
declare keys bigint[]:=array[]::bigint[]; k bigint;
begin
 if tg_table_name='salary_entries' then
  if tg_op<>'INSERT' then keys:=array_append(keys,hashtextextended(old.organization_id::text||':'||old.user_id::text||':'||old.period_year::text||':'||old.period_month::text,0)); end if;
  if tg_op<>'DELETE' then keys:=array_append(keys,hashtextextended(new.organization_id::text||':'||new.user_id::text||':'||new.period_year::text||':'||new.period_month::text,0)); end if;
 else
  if tg_op<>'INSERT' then keys:=array_append(keys,hashtextextended(old.organization_id::text||':'||old.employee_id::text||':'||old.settlement_year::text||':'||old.settlement_month::text,0)); end if;
  if tg_op<>'DELETE' then keys:=array_append(keys,hashtextextended(new.organization_id::text||':'||new.employee_id::text||':'||new.settlement_year::text||':'||new.settlement_month::text,0)); end if;
 end if;
 for k in select distinct unnest(keys) order by 1 loop
  if not pg_try_advisory_xact_lock(k) then raise exception '此成員薪資結算處理中，請稍後再操作' using errcode='55P03'; end if;
 end loop;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
-- AFTER observes the final organization set by existing BEFORE triggers.
create trigger salary_entries_period_write_guard after insert or update or delete on public.salary_entries for each row execute function public.guard_salary_period_write();
create trigger salary_payments_period_write_guard after insert or update or delete on public.salary_payments for each row execute function public.guard_salary_period_write();
create or replace function public.confirm_salary_statement(p_employee uuid,p_year int,p_month int)
returns public.salary_statements language plpgsql security definer set search_path=public,pg_temp as $$
declare org uuid; employee_name text; v int; result public.salary_statements; snapshot jsonb; payment_snapshot jsonb;
begin
 if auth.uid() is null or not public.current_user_is_boss_like() then raise exception '僅管理員可確認薪資單'; end if;
 org:=public.current_user_org_id();
 if p_year is null or p_year not between 2000 and 2100 or p_month is null or p_month not between 1 and 12 then raise exception '薪資月份無效'; end if;
 select name into employee_name from public.profiles where id=p_employee and organization_id=org;
 if not found then raise exception '找不到組織成員'; end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text||':'||p_employee::text||':'||p_year::text||':'||p_month::text,0));
 -- One statement snapshot: unresolved items cannot be silently omitted.
 select jsonb_agg(jsonb_build_object('id',e.id,'entryDate',e.entry_date,'category',e.category,'title',e.title,'amount',e.amount,'status',e.status,'note',e.note,'source',e.source,'attendanceDate',e.attendance_date,'dayFraction',e.day_fraction) order by e.entry_date,e.id)
 into snapshot from public.salary_entries e where e.organization_id=org and e.user_id=p_employee and e.period_year=p_year and e.period_month=p_month and e.status<>'cancelled';
 if snapshot is null then raise exception '尚無薪資明細'; end if;
 if exists(select 1 from jsonb_array_elements(snapshot) x where x->>'status' not in ('confirmed','paid')) then raise exception '仍有待確認薪資'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'paidOn',p.paid_on,'settlementYear',p.settlement_year,'settlementMonth',p.settlement_month,'amount',p.amount,'note',p.note) order by p.paid_on,p.id),'[]'::jsonb) into payment_snapshot from public.salary_payments p where p.organization_id=org and p.employee_id=p_employee and p.settlement_year=p_year and p.settlement_month=p_month;
 select * into result from public.salary_statements where organization_id=org and employee_id=p_employee and period_year=p_year and period_month=p_month order by version desc limit 1;
 if found and result.entries=snapshot and result.payments=payment_snapshot and result.employee_name=employee_name then return result; end if;
 v:=coalesce(result.version,0)+1;
 insert into public.salary_statements(organization_id,employee_id,period_year,period_month,version,employee_name,entries,payments,confirmed_by)
 values(org,p_employee,p_year,p_month,v,employee_name,snapshot,payment_snapshot,auth.uid()) returning * into result;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,after_json,result)
 values(org,'salary_statement.confirm',auth.uid(),(select name from public.profiles where id=auth.uid()),'salary_statement',result.id::text,jsonb_build_object('version',result.version)::text,'ok');
 return result;
end $$;
create or replace function public.release_salary_statement(p_id uuid)
returns public.salary_statements language plpgsql security definer set search_path=public,pg_temp as $$
declare result public.salary_statements; latest public.salary_statements;
begin
 if auth.uid() is null or not public.current_user_is_boss_like() then raise exception '僅管理員可發放薪資單'; end if;
 select * into result from public.salary_statements where id=p_id and organization_id=public.current_user_org_id();
 if not found then raise exception '找不到薪資單'; end if;
 perform pg_advisory_xact_lock(hashtextextended(result.organization_id::text||':'||result.employee_id::text||':'||result.period_year::text||':'||result.period_month::text,0));
 select * into result from public.salary_statements where id=p_id and organization_id=public.current_user_org_id() for update;
 if result.status='released' then return result; end if;
 latest:=public.confirm_salary_statement(result.employee_id,result.period_year,result.period_month);
 if latest.id<>result.id then raise exception '薪資資料已變更，請重新確認'; end if;
 if exists(select 1 from public.salary_entries e where e.organization_id=result.organization_id and e.user_id=result.employee_id and e.period_year=result.period_year and e.period_month=result.period_month and e.status in ('draft','pending')) then raise exception '仍有待確認薪資'; end if;
 if exists(select 1 from public.salary_statements s where s.organization_id=result.organization_id and s.employee_id=result.employee_id and s.period_year=result.period_year and s.period_month=result.period_month and s.version>result.version) then raise exception '請發放最新版本'; end if;
 update public.salary_statements set status='released',released_by=auth.uid(),released_at=now() where id=p_id returning * into result;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,after_json,result) values(result.organization_id,'salary_statement.release',auth.uid(),(select name from public.profiles where id=auth.uid()),'salary_statement',result.id::text,jsonb_build_object('version',result.version)::text,'ok');
 return result;
end $$;
revoke execute on function public.confirm_salary_statement(uuid,int,int),public.release_salary_statement(uuid) from public,anon;
grant execute on function public.confirm_salary_statement(uuid,int,int),public.release_salary_statement(uuid) to authenticated;
notify pgrst,'reload schema';
