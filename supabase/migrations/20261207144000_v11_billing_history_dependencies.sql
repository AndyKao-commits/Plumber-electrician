-- Reconcile production baseline: FIN-005 absent although other finance tables were restored.
-- Canonical schema from historical 0a4bb2267c48339e1182a2e0e579d29a1da1daf4, not ERP.
-- FIN-005: customer credit notes (折讓) + refunds (退款). Preserve originals; no double deduct.

create table if not exists public.customer_credit_notes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  quotation_id uuid not null references public.quotations (id) on delete cascade,
  billing_document_id uuid references public.billing_documents (id),
  credit_number text not null,
  amount numeric(12,2) not null check (amount > 0),
  reason text not null,
  status text not null default 'issued' check (status in ('issued', 'void')),
  issued_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id),
  constraint customer_credit_notes_number_org_uidx unique (organization_id, credit_number)
);

create index if not exists customer_credit_notes_quote_idx
  on public.customer_credit_notes (quotation_id, issued_at desc);

create table if not exists public.customer_refunds (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  quotation_id uuid not null references public.quotations (id) on delete cascade,
  payment_id uuid not null references public.customer_payments (id),
  refund_number text not null,
  amount numeric(12,2) not null check (amount > 0),
  method text not null check (method in ('cash', 'transfer', 'check', 'other')),
  status text not null default 'confirmed' check (status in ('confirmed', 'void')),
  reason text not null,
  refunded_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id),
  constraint customer_refunds_number_org_uidx unique (organization_id, refund_number)
);

create index if not exists customer_refunds_payment_idx
  on public.customer_refunds (payment_id);
create index if not exists customer_refunds_quote_idx
  on public.customer_refunds (quotation_id, refunded_at desc);

alter table public.customer_credit_notes enable row level security;
alter table public.customer_refunds enable row level security;


-- Use same organization and parent-record boundaries as current formal finance tables.
-- Remove the old broad policy on CI baselines as well as fresh production tables.
drop policy if exists customer_credit_notes_org_all on public.customer_credit_notes;
drop policy if exists customer_credit_notes_manager_all on public.customer_credit_notes;
create policy customer_credit_notes_manager_all on public.customer_credit_notes for all to authenticated
using (organization_id=public.current_user_org_id() and public.current_user_is_boss_like() and exists(select 1 from public.profiles actor where actor.id=auth.uid() and coalesce(actor.account_status,'active')='active' and (actor.role::text in ('boss','owner') or actor.access_template='owner'))
 and exists(select 1 from public.quotations q where q.id=customer_credit_notes.quotation_id and q.organization_id=customer_credit_notes.organization_id)
 and (billing_document_id is null or exists(select 1 from public.billing_documents d where d.id=customer_credit_notes.billing_document_id and d.quotation_id=customer_credit_notes.quotation_id and d.organization_id=customer_credit_notes.organization_id)))
with check (organization_id=public.current_user_org_id() and public.current_user_is_boss_like() and exists(select 1 from public.profiles actor where actor.id=auth.uid() and coalesce(actor.account_status,'active')='active' and (actor.role::text in ('boss','owner') or actor.access_template='owner'))
 and exists(select 1 from public.quotations q where q.id=customer_credit_notes.quotation_id and q.organization_id=customer_credit_notes.organization_id)
 and (billing_document_id is null or exists(select 1 from public.billing_documents d where d.id=customer_credit_notes.billing_document_id and d.quotation_id=customer_credit_notes.quotation_id and d.organization_id=customer_credit_notes.organization_id)));
drop policy if exists customer_refunds_org_all on public.customer_refunds;
drop policy if exists customer_refunds_manager_all on public.customer_refunds;
create policy customer_refunds_manager_all on public.customer_refunds for all to authenticated
using (organization_id=public.current_user_org_id() and public.current_user_is_boss_like() and exists(select 1 from public.profiles actor where actor.id=auth.uid() and coalesce(actor.account_status,'active')='active' and (actor.role::text in ('boss','owner') or actor.access_template='owner'))
 and exists(select 1 from public.customer_payments p where p.id=customer_refunds.payment_id and p.quotation_id=customer_refunds.quotation_id and p.organization_id=customer_refunds.organization_id))
with check (organization_id=public.current_user_org_id() and public.current_user_is_boss_like() and exists(select 1 from public.profiles actor where actor.id=auth.uid() and coalesce(actor.account_status,'active')='active' and (actor.role::text in ('boss','owner') or actor.access_template='owner'))
 and exists(select 1 from public.customer_payments p where p.id=customer_refunds.payment_id and p.quotation_id=customer_refunds.quotation_id and p.organization_id=customer_refunds.organization_id));
revoke all on public.customer_credit_notes,public.customer_refunds from anon;
grant select,insert,update,delete on public.customer_credit_notes,public.customer_refunds to authenticated;
drop trigger if exists trg_set_org_customer_credit_notes on public.customer_credit_notes;
create trigger trg_set_org_customer_credit_notes
  before insert on public.customer_credit_notes
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_customer_refunds on public.customer_refunds;
create trigger trg_set_org_customer_refunds
  before insert on public.customer_refunds
  for each row execute function public.set_org_id_from_profile();


-- Record document void metadata without changing the original snapshot.
alter table public.billing_documents add column if not exists voided_at timestamptz, add column if not exists voided_by uuid references public.profiles(id);
-- Enforce document history at the table boundary, including direct API writes.
create or replace function public.protect_issued_billing_document()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $billing_guard$
begin
 if tg_op='DELETE' then
  if old.status in ('issued','void') then raise exception '正式或作廢請款文件不可刪除'; end if;
  return old;
 end if;
 if old.status='void' then
  if new is distinct from old then raise exception '作廢請款文件不可修改'; end if;
 elsif old.status='issued' then
  if (to_jsonb(new)-array['status','updated_at','voided_at','voided_by']) is distinct from
     (to_jsonb(old)-array['status','updated_at','voided_at','voided_by']) then
   raise exception '正式請款文件內容不可修改';
  end if;
  if new.status='void' then
   if exists(select 1 from public.payment_allocations where billing_document_id=old.id)
      or exists(select 1 from public.advance_applications where billing_document_id=old.id) then
    raise exception '已有收款或預收抵充關聯，不可直接處理';
   end if;
   new.voided_at:=now();
   new.voided_by:=auth.uid();
   update public.billing_milestones set status='planned',updated_at=now() where id=old.milestone_id and organization_id=old.organization_id and status='billed';
  elsif new.status is distinct from old.status or new.voided_at is distinct from old.voided_at or new.voided_by is distinct from old.voided_by then
   raise exception '正式請款文件狀態不可變更';
  end if;
 end if;
 return new;
end $billing_guard$;
revoke all on function public.protect_issued_billing_document() from public,anon,authenticated;


-- Lock the same payment row as void_linked_receipt_payment before accepting dependencies.
create or replace function public.v11_guard_payment_dependency()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $guard$
declare p public.customer_payments%rowtype; d public.billing_documents%rowtype;
begin
 if new.payment_id is null then return new; end if;
 select * into p from public.customer_payments where id=new.payment_id for update;
 if not found or p.organization_id is distinct from new.organization_id or p.status is distinct from 'confirmed' then
  raise exception '僅有效收款可新增分配或退款';
 end if;
 if tg_table_name='payment_allocations' then
  select * into d from public.billing_documents where id=new.billing_document_id for update;
  if not found or d.organization_id is distinct from p.organization_id or d.quotation_id is distinct from p.quotation_id or d.status is distinct from 'issued' then
   raise exception '僅同案件正式且未作廢的請款文件可分配收款';
  end if;
 elsif (to_jsonb(new)->>'quotation_id')::uuid is distinct from p.quotation_id then
  raise exception '退款必須屬於同一報價';
 end if;
 return new;
end $guard$;
revoke all on function public.v11_guard_payment_dependency() from public,anon,authenticated;
drop trigger if exists zz_v11_payment_dependency on public.payment_allocations;
create trigger zz_v11_payment_dependency before insert or update on public.payment_allocations for each row execute function public.v11_guard_payment_dependency();
drop trigger if exists zz_v11_payment_dependency on public.customer_refunds;
create trigger zz_v11_payment_dependency before insert or update on public.customer_refunds for each row execute function public.v11_guard_payment_dependency();

create or replace function public.v11_guard_advance_document()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $guard$
declare d public.billing_documents%rowtype; a public.customer_advances%rowtype;
begin
 select * into a from public.customer_advances where id=new.advance_id for update;
 if not found or a.organization_id is distinct from new.organization_id or a.status='void' then raise exception '預收款無效'; end if;
 select * into d from public.billing_documents where id=new.billing_document_id for update;
 if not found or d.organization_id is distinct from a.organization_id or d.quotation_id is distinct from a.quotation_id or d.status is distinct from 'issued' then raise exception '僅同案件正式且未作廢的請款文件可分配預收款'; end if;
 return new;
end $guard$;
revoke all on function public.v11_guard_advance_document() from public,anon,authenticated;
drop trigger if exists zz_v11_advance_document on public.advance_applications;
create trigger zz_v11_advance_document before insert or update on public.advance_applications for each row execute function public.v11_guard_advance_document();
drop trigger if exists trg_protect_issued_billing on public.billing_documents;
create trigger trg_protect_issued_billing before update or delete on public.billing_documents for each row execute function public.protect_issued_billing_document();
notify pgrst,'reload schema';
