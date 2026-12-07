-- Protect the original sequence scope while retaining legitimate quote linking.
create or replace function public.guard_receipt_history_links()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if tg_op='UPDATE' then
  if old.site_sequence_no is not null and new.site_id is distinct from old.site_id then
   raise exception '歷史收款工地不得變更';
  end if;
 end if;
 if new.site_id is not null and not exists(select 1 from public.sites s where s.id=new.site_id and s.organization_id=new.organization_id) then
  raise exception '工地不屬於此組織';
 end if;
 if new.quotation_id is not null and not exists(select 1 from public.quotations q where q.id=new.quotation_id and q.organization_id=new.organization_id and (new.site_id is null or q.project_id=new.site_id)) then
  raise exception '報價不屬於此組織或工地';
 end if;
 return new;
end $$;
drop trigger if exists guard_receipt_history_links on public.cash_receipt_reports;
create trigger guard_receipt_history_links before insert or update of site_id,quotation_id on public.cash_receipt_reports for each row execute function public.guard_receipt_history_links();
