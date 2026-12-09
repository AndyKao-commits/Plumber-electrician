-- Serialize confirmation and sequence allocation in a single database transaction.
create or replace function public.review_cash_receipt_atomic(p_id uuid,p_decision text,p_note text default null)
returns public.cash_receipt_reports language plpgsql security definer set search_path=public, pg_temp as $$
declare
 old_row public.cash_receipt_reports%rowtype;
 new_row public.cash_receipt_reports%rowtype;
 next_seq integer;
 actor_name text;
begin
 if auth.uid() is null or not public.current_user_is_boss_like() then raise exception '僅管理員可確認收款'; end if;
 if p_decision is null or p_decision not in ('confirm','return','cancel') then raise exception '無效審核操作'; end if;
 select * into old_row from public.cash_receipt_reports where id=p_id and organization_id=public.current_user_org_id() for update;
 if not found then raise exception '找不到收款回報'; end if;
 if old_row.status not in ('pending_confirm','returned') and not (p_decision='cancel' and old_row.status='confirmed') then raise exception '收款已處理'; end if;
 next_seq:=old_row.site_sequence_no;
 if p_decision='confirm' and old_row.site_id is not null then
   perform pg_advisory_xact_lock(hashtextextended(old_row.organization_id::text||':'||old_row.site_id::text,0));
   select coalesce(max(site_sequence_no),0)+1 into next_seq from public.cash_receipt_reports
   where organization_id=old_row.organization_id and site_id=old_row.site_id;
 end if;
 update public.cash_receipt_reports set status=case p_decision when 'confirm' then 'confirmed' when 'return' then 'returned' else 'cancelled' end,
 site_sequence_no=next_seq,confirmed_by=auth.uid(),confirmed_at=now(),confirm_note=nullif(trim(p_note),'')
 where id=old_row.id and organization_id=old_row.organization_id returning * into new_row;
 if not found then raise exception '無法更新收款'; end if;
 select name into actor_name from public.profiles where id=auth.uid();
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
 values(old_row.organization_id,'receipt.'||p_decision,auth.uid(),actor_name,'cash_receipt',old_row.id::text,row_to_json(old_row)::text,row_to_json(new_row)::text,'ok');
 return new_row;
end $$;
revoke execute on function public.review_cash_receipt_atomic(uuid,text,text) from public,anon;
grant execute on function public.review_cash_receipt_atomic(uuid,text,text) to authenticated;
notify pgrst,'reload schema';

-- Remove table-wide UPDATE grants. Preserve the existing quotation-link and site-unlink operations.
revoke update on public.cash_receipt_reports from public, anon, authenticated;
grant update (quotation_id,site_id,site_name) on public.cash_receipt_reports to authenticated;
drop policy if exists cash_receipt_reports_insert_own on public.cash_receipt_reports;
create policy cash_receipt_reports_insert_own on public.cash_receipt_reports for insert to authenticated
with check (organization_id=public.current_user_org_id() and reported_by=auth.uid()
 and status='pending_confirm' and confirmed_by is null and confirmed_at is null and site_sequence_no is null);
