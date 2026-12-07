-- Explicit one-to-one identity; no historical amount matching or automatic backfill.
create table public.receipt_payment_links (
 receipt_id uuid primary key references public.cash_receipt_reports(id) on delete restrict,
 payment_id uuid not null unique references public.customer_payments(id) on delete restrict,
 organization_id uuid not null references public.organizations(id),
 linked_by uuid not null references public.profiles(id),
 linked_at timestamptz not null default now()
);
alter table public.receipt_payment_links enable row level security;
revoke all on public.receipt_payment_links from public,anon,authenticated;
grant select on public.receipt_payment_links to authenticated;
create policy receipt_payment_links_manager_read on public.receipt_payment_links for select to authenticated using (organization_id=public.current_user_org_id() and public.current_user_is_boss_like());

-- Explicitly link an existing payment or create its accounting representation.
-- The receipt remains the original cash event; the accounting payment is not a second event.
create function public.link_receipt_payment(p_receipt uuid,p_payment uuid default null,p_method text default 'other')
returns public.receipt_payment_links language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.cash_receipt_reports; p public.customer_payments; q public.quotations; result public.receipt_payment_links;
begin
 if auth.uid() is null or not public.current_user_is_boss_like() then raise exception '僅管理員可整合收款'; end if;
 select * into r from public.cash_receipt_reports where id=p_receipt and organization_id=public.current_user_org_id() for update;
 if not found then raise exception '找不到收款回報'; end if;
 select * into result from public.receipt_payment_links where receipt_id=r.id;
 if found then
  if p_payment is not null and p_payment<>result.payment_id then raise exception '收款已關聯其他款項'; end if;
  return result;
 end if;
 if r.status<>'confirmed' or r.quotation_id is null then raise exception '須先確認收款並關聯報價'; end if;
 select * into q from public.quotations where id=r.quotation_id and organization_id=r.organization_id for share;
 if not found or q.workflow_status<>'accepted' or q.deleted_at is not null then raise exception '須關聯有效且已接受報價'; end if;
 if r.site_id is not null and q.project_id is distinct from r.site_id then raise exception '報價不屬於此工地'; end if;
 if p_payment is null then
  if p_method is null or p_method not in ('cash','transfer','check','other') then raise exception '收款方式無效'; end if;
  insert into public.customer_payments(organization_id,quotation_id,payment_number,amount,method,status,received_at,notes,created_by)
  values(r.organization_id,q.id,'FIELD-'||r.id::text,r.amount,p_method,'confirmed',
   coalesce(r.received_on,(r.reported_at at time zone 'Asia/Taipei')::date)::timestamp at time zone 'Asia/Taipei',r.source_note,auth.uid()) returning * into p;
 else
  select * into p from public.customer_payments where id=p_payment and organization_id=r.organization_id for update;
  if not found then raise exception '找不到組織收款'; end if;
  if p.quotation_id<>q.id or p.status<>'confirmed' or p.amount<>r.amount then raise exception '收款關聯資料不一致'; end if;
  if exists(select 1 from public.receipt_payment_links where payment_id=p.id) then raise exception '款項已關聯其他回報'; end if;
 end if;
 insert into public.receipt_payment_links(receipt_id,payment_id,organization_id,linked_by)
 values(r.id,p.id,r.organization_id,auth.uid()) returning * into result;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,after_json,result)
 values(r.organization_id,'receipt.link_payment',auth.uid(),(select name from public.profiles where id=auth.uid()),'cash_receipt',r.id::text,jsonb_build_object('payment_id',p.id)::text,'ok');
 return result;
end $$;
revoke execute on function public.link_receipt_payment(uuid,uuid,text) from public,anon;
grant execute on function public.link_receipt_payment(uuid,uuid,text) to authenticated;

-- Until a coordinated void workflow is implemented, never allow one side to
-- diverge from the other, including direct API edits and cascading deletion.
create function public.guard_linked_receipt_payment()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if tg_table_name='cash_receipt_reports' then
  if not exists(select 1 from public.receipt_payment_links where receipt_id=old.id) then
   if tg_op='DELETE' then return old; end if; return new;
  end if;
  if tg_op='DELETE' then raise exception '已關聯收款不得刪除'; end if;
  if new.status is distinct from old.status or new.amount is distinct from old.amount or new.quotation_id is distinct from old.quotation_id or new.organization_id is distinct from old.organization_id or new.received_on is distinct from old.received_on or new.site_id is distinct from old.site_id or new.id is distinct from old.id then raise exception '已關聯收款須由整合流程更正或作廢'; end if;
 else
  if not exists(select 1 from public.receipt_payment_links where payment_id=old.id) then
   if tg_op='DELETE' then return old; end if; return new;
  end if;
  if tg_op='DELETE' then raise exception '已關聯款項不得刪除'; end if;
  if new.status is distinct from old.status or new.amount is distinct from old.amount or new.quotation_id is distinct from old.quotation_id or new.organization_id is distinct from old.organization_id or new.received_at is distinct from old.received_at or new.id is distinct from old.id then raise exception '已關聯款項須由整合流程更正或作廢'; end if;
 end if;
 return new;
end $$;
create trigger linked_receipt_guard before update or delete on public.cash_receipt_reports for each row execute function public.guard_linked_receipt_payment();
create trigger linked_payment_guard before update or delete on public.customer_payments for each row execute function public.guard_linked_receipt_payment();
notify pgrst,'reload schema';
