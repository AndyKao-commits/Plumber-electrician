-- Swap two existing categories in one authorized transaction.
-- Expected orders protect against stale screens; no renumbering of other rows.
create or replace function public.swap_expense_category_order_atomic(p_first uuid,p_second uuid,p_first_order integer,p_second_order integer)
returns integer language plpgsql security invoker set search_path=public,pg_temp as $swap$
declare
 v_org uuid:=public.current_user_org_id();
 v_actor uuid:=auth.uid();
 v_name text;
 a public.expense_categories%rowtype;
 b public.expense_categories%rowtype;
 v_count integer;
begin
 if v_actor is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '僅管理員可調整支出分類' using errcode='42501'; end if;
 if p_first is null or p_second is null or p_first=p_second or p_first_order is null or p_second_order is null then raise exception '分類排序識別無效'; end if;
 perform 1 from public.expense_categories where organization_id=v_org and id in(p_first,p_second) order by id for update;
 get diagnostics v_count=row_count;
 if v_count<>2 then raise exception '找不到組織支出分類' using errcode='42501'; end if;
 select * into a from public.expense_categories where id=p_first and organization_id=v_org;
 select * into b from public.expense_categories where id=p_second and organization_id=v_org;
 if a.sort_order is distinct from p_first_order or b.sort_order is distinct from p_second_order then raise exception '分類排序已變更，請重新整理'; end if;
 if a.sort_order=b.sort_order then raise exception '兩筆分類排序相同，請聯絡管理員確認'; end if;
 update public.expense_categories set sort_order=case when id=p_first then b.sort_order else a.sort_order end,updated_at=clock_timestamp()
 where organization_id=v_org and id in(p_first,p_second);
 get diagnostics v_count=row_count;
 if v_count<>2 then raise exception '分類排序未完成'; end if;
 select name into v_name from public.profiles where id=v_actor and organization_id=v_org;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
 values(v_org,'expense_category.reorder',v_actor,v_name,'expense_category',p_first::text,
 jsonb_build_object('firstId',p_first,'firstOrder',a.sort_order,'secondId',p_second,'secondOrder',b.sort_order)::text,
 jsonb_build_object('firstId',p_first,'firstOrder',b.sort_order,'secondId',p_second,'secondOrder',a.sort_order)::text,'ok');
 return v_count;
end $swap$;
revoke all on function public.swap_expense_category_order_atomic(uuid,uuid,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.swap_expense_category_order_atomic(uuid,uuid,integer,integer) to authenticated;
notify pgrst,'reload schema';
