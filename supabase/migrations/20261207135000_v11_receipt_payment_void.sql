-- Void one explicitly linked field receipt and customer payment in the same transaction.
-- All unrelated payment, advance, billing and refund workflows remain intact.
create schema if not exists private;
revoke all on schema private from public,anon,authenticated;
create table private.receipt_payment_void_context (
  transaction_id bigint not null,
  receipt_id uuid not null,
  payment_id uuid not null,
  actor_id uuid not null,
  primary key(transaction_id,receipt_id)
);
revoke all on private.receipt_payment_void_context from public,anon,authenticated;

create function private.receipt_payment_void_active(p_receipt uuid,p_payment uuid)
returns boolean language sql volatile security definer set search_path=public,private,pg_temp as $$
 select exists(select 1 from private.receipt_payment_void_context
   where transaction_id=txid_current() and receipt_id=p_receipt
     and payment_id=p_payment and actor_id=auth.uid())
$$;
revoke all on function private.receipt_payment_void_active(uuid,uuid) from public,anon,authenticated;

create or replace function public.guard_linked_receipt_payment()
returns trigger language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_link public.receipt_payment_links%rowtype;
begin
 if tg_table_name='cash_receipt_reports' then
  select * into v_link from public.receipt_payment_links where receipt_id=old.id;
  if not found then
   if tg_op='DELETE' then return old; end if;
   return new;
  end if;
  if tg_op='DELETE' then raise exception '已關聯收款不得刪除'; end if;
  if private.receipt_payment_void_active(old.id,v_link.payment_id)
     and old.status='confirmed' and new.status='cancelled'
     and (to_jsonb(new)-'status')=(to_jsonb(old)-'status') then return new; end if;
  if new.status is distinct from old.status or new.amount is distinct from old.amount
     or new.quotation_id is distinct from old.quotation_id or new.organization_id is distinct from old.organization_id
     or new.received_on is distinct from old.received_on or new.site_id is distinct from old.site_id
     or new.id is distinct from old.id then raise exception '已關聯收款須由整合流程更正或作廢'; end if;
 else
  select * into v_link from public.receipt_payment_links where payment_id=old.id;
  if not found then
   if tg_op='DELETE' then return old; end if;
   return new;
  end if;
  if tg_op='DELETE' then raise exception '已關聯款項不得刪除'; end if;
  if private.receipt_payment_void_active(v_link.receipt_id,old.id)
     and old.status='confirmed' and new.status='void'
     and (to_jsonb(new)-'status')=(to_jsonb(old)-'status') then return new; end if;
  if new.status is distinct from old.status or new.amount is distinct from old.amount
     or new.quotation_id is distinct from old.quotation_id or new.organization_id is distinct from old.organization_id
     or new.received_at is distinct from old.received_at or new.id is distinct from old.id
     then raise exception '已關聯款項須由整合流程更正或作廢'; end if;
 end if;
 return new;
end $$;

create function public.void_linked_receipt_payment(p_receipt uuid,p_reason text)
returns public.receipt_payment_links language plpgsql security definer set search_path=public,private,pg_temp as $$
declare r public.cash_receipt_reports%rowtype;
        p public.customer_payments%rowtype;
        l public.receipt_payment_links%rowtype;
        v_reason text;
begin
 if auth.uid() is null or not public.current_user_is_boss_like()
 then raise exception '僅管理員可作廢關聯收款'; end if;
 v_reason:=nullif(btrim(p_reason),'');
 if v_reason is null then raise exception '請填寫作廢原因'; end if;
 select * into r from public.cash_receipt_reports
   where id=p_receipt and organization_id=public.current_user_org_id() for update;
 if not found then raise exception '找不到收款回報'; end if;
 select * into l from public.receipt_payment_links
   where receipt_id=r.id and organization_id=r.organization_id;
 if not found then raise exception '收款尚未建立帳務關聯'; end if;
 select * into p from public.customer_payments
   where id=l.payment_id and organization_id=r.organization_id for update;
 if not found or p.quotation_id is distinct from r.quotation_id
    or p.amount is distinct from r.amount then raise exception '收款關聯資料不一致'; end if;
 if r.status='cancelled' and p.status='void' then return l; end if;
 if r.status<>'confirmed' or p.status<>'confirmed' then
   raise exception '收款狀態不一致，請先檢查'; end if;
 if exists(select 1 from public.payment_allocations where payment_id=p.id)
    or exists(select 1 from public.customer_refunds where payment_id=p.id)
 then raise exception '已有請款分配或退款，無法作廢關聯收款'; end if;
 insert into private.receipt_payment_void_context(transaction_id,receipt_id,payment_id,actor_id)
 values(txid_current(),r.id,p.id,auth.uid());
 update public.cash_receipt_reports set status='cancelled' where id=r.id and organization_id=r.organization_id;
 update public.customer_payments set status='void' where id=p.id and organization_id=p.organization_id;
 delete from private.receipt_payment_void_context
   where transaction_id=txid_current() and receipt_id=r.id;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,after_json,result)
 values(r.organization_id,'receipt_payment.void',auth.uid(),
   (select name from public.profiles where id=auth.uid()),'cash_receipt',r.id::text,
   jsonb_build_object('receipt_status',r.status,'payment_status',p.status)::text,
   jsonb_build_object('receipt_status','cancelled','payment_status','void','payment_id',p.id,'reason',v_reason)::text,'ok');
 return l;
end $$;
revoke all on function public.void_linked_receipt_payment(uuid,text) from public,anon;
grant execute on function public.void_linked_receipt_payment(uuid,text) to authenticated;
notify pgrst,'reload schema';
