-- FIN-004: payments, allocations, customer advances, advance applications
-- 收款 ≠ 請款 ≠ 預收抵充（抵充不新增現金）

create table if not exists public.customer_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  quotation_id uuid not null references public.quotations (id) on delete cascade,
  payment_number text not null,
  amount numeric(12,2) not null check (amount > 0),
  method text not null check (method in ('cash', 'transfer', 'check', 'other')),
  status text not null default 'confirmed'
    check (status in ('confirmed', 'void')),
  received_at timestamptz not null default now(),
  notes text,
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id),
  constraint customer_payments_number_org_uidx unique (organization_id, payment_number)
);

create index if not exists customer_payments_quote_idx
  on public.customer_payments (quotation_id, received_at desc);

create table if not exists public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  payment_id uuid not null references public.customer_payments (id) on delete cascade,
  billing_document_id uuid not null references public.billing_documents (id),
  amount numeric(12,2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id)
);

create index if not exists payment_allocations_payment_idx
  on public.payment_allocations (payment_id);
create index if not exists payment_allocations_billing_idx
  on public.payment_allocations (billing_document_id);

create table if not exists public.customer_advances (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  quotation_id uuid not null references public.quotations (id) on delete cascade,
  advance_number text not null,
  amount numeric(12,2) not null check (amount > 0),
  remaining_amount numeric(12,2) not null check (remaining_amount >= 0),
  status text not null default 'open'
    check (status in ('open', 'closed', 'void')),
  received_at timestamptz not null default now(),
  notes text,
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id),
  constraint customer_advances_number_org_uidx unique (organization_id, advance_number)
);

create index if not exists customer_advances_quote_idx
  on public.customer_advances (quotation_id, created_at desc);

create table if not exists public.advance_applications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  advance_id uuid not null references public.customer_advances (id),
  billing_document_id uuid not null references public.billing_documents (id),
  amount numeric(12,2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id)
);

create index if not exists advance_applications_advance_idx
  on public.advance_applications (advance_id);
create index if not exists advance_applications_billing_idx
  on public.advance_applications (billing_document_id);

alter table public.customer_payments enable row level security;
alter table public.payment_allocations enable row level security;
alter table public.customer_advances enable row level security;
alter table public.advance_applications enable row level security;

drop policy if exists "customer_payments_org_all" on public.customer_payments;
create policy "customer_payments_org_all"
  on public.customer_payments for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "payment_allocations_org_all" on public.payment_allocations;
create policy "payment_allocations_org_all"
  on public.payment_allocations for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "customer_advances_org_all" on public.customer_advances;
create policy "customer_advances_org_all"
  on public.customer_advances for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "advance_applications_org_all" on public.advance_applications;
create policy "advance_applications_org_all"
  on public.advance_applications for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop trigger if exists trg_set_org_customer_payments on public.customer_payments;
create trigger trg_set_org_customer_payments
  before insert on public.customer_payments
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_payment_allocations on public.payment_allocations;
create trigger trg_set_org_payment_allocations
  before insert on public.payment_allocations
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_customer_advances on public.customer_advances;
create trigger trg_set_org_customer_advances
  before insert on public.customer_advances
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_advance_applications on public.advance_applications;
create trigger trg_set_org_advance_applications
  before insert on public.advance_applications
  for each row execute function public.set_org_id_from_profile();

drop policy if exists "customer_payments_org_all" on public.customer_payments;
drop policy if exists "customer_payments_manager_all" on public.customer_payments;
create policy "customer_payments_manager_all" on public.customer_payments for all to authenticated using (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.quotations q where q.id=quotation_id and q.organization_id=public.current_user_org_id()))) with check (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.quotations q where q.id=quotation_id and q.organization_id=public.current_user_org_id())));
revoke all on public.customer_payments from anon;
grant select,insert,update,delete on public.customer_payments to authenticated;

drop policy if exists "customer_advances_org_all" on public.customer_advances;
drop policy if exists "customer_advances_manager_all" on public.customer_advances;
create policy "customer_advances_manager_all" on public.customer_advances for all to authenticated using (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.quotations q where q.id=quotation_id and q.organization_id=public.current_user_org_id()))) with check (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.quotations q where q.id=quotation_id and q.organization_id=public.current_user_org_id())));
revoke all on public.customer_advances from anon;
grant select,insert,update,delete on public.customer_advances to authenticated;

drop policy if exists "payment_allocations_org_all" on public.payment_allocations;
drop policy if exists "payment_allocations_manager_all" on public.payment_allocations;
create policy "payment_allocations_manager_all" on public.payment_allocations for all to authenticated using (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.customer_payments p join public.billing_documents d on d.quotation_id=p.quotation_id and d.organization_id=p.organization_id where p.id=payment_id and d.id=billing_document_id and p.organization_id=public.current_user_org_id()))) with check (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.customer_payments p join public.billing_documents d on d.quotation_id=p.quotation_id and d.organization_id=p.organization_id where p.id=payment_id and d.id=billing_document_id and p.organization_id=public.current_user_org_id())));
revoke all on public.payment_allocations from anon;
grant select,insert,update,delete on public.payment_allocations to authenticated;

drop policy if exists "advance_applications_org_all" on public.advance_applications;
drop policy if exists "advance_applications_manager_all" on public.advance_applications;
create policy "advance_applications_manager_all" on public.advance_applications for all to authenticated using (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.customer_advances a join public.billing_documents d on d.quotation_id=a.quotation_id and d.organization_id=a.organization_id where a.id=advance_id and d.id=billing_document_id and a.organization_id=public.current_user_org_id()))) with check (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.customer_advances a join public.billing_documents d on d.quotation_id=a.quotation_id and d.organization_id=a.organization_id where a.id=advance_id and d.id=billing_document_id and a.organization_id=public.current_user_org_id())));
revoke all on public.advance_applications from anon;
grant select,insert,update,delete on public.advance_applications to authenticated;

-- Keep cost permissions aligned with existing finance grants.
drop policy if exists case_operating_costs_manager_all on public.case_operating_costs;
create policy case_operating_costs_finance_all on public.case_operating_costs for all to authenticated
using (organization_id=public.current_user_org_id() and (public.current_user_is_boss_like() or exists(select 1 from public.profiles p where p.id=auth.uid() and p.finance_authorized)) and exists(select 1 from public.quotations q where q.id=quotation_id and q.organization_id=public.current_user_org_id()))
with check (organization_id=public.current_user_org_id() and (public.current_user_is_boss_like() or exists(select 1 from public.profiles p where p.id=auth.uid() and p.finance_authorized)) and exists(select 1 from public.quotations q where q.id=quotation_id and q.organization_id=public.current_user_org_id()));
-- Record document void metadata without changing the original snapshot.
alter table public.billing_documents add column if not exists voided_at timestamptz, add column if not exists voided_by uuid references public.profiles(id);
create or replace function public.manage_billing_record(p_quote uuid,p_id uuid,p_action text,p_title text default null,p_amount numeric default null)
returns void language plpgsql security invoker set search_path=public as $$
declare m public.billing_milestones%rowtype; d public.billing_documents%rowtype;
begin
 if coalesce(public.current_user_role(),'') not in ('boss','owner','admin') then raise exception '無權管理請款'; end if;
 perform 1 from public.quotations where id=p_quote and organization_id=public.current_user_org_id() for update;
 if not found then raise exception '找不到報價'; end if;
 if p_action in ('void_document','delete_draft') then
  select * into d from public.billing_documents where id=p_id and quotation_id=p_quote for update;
  if not found then raise exception '找不到請款文件'; end if;
  if exists(select 1 from public.payment_allocations where billing_document_id=d.id) or exists(select 1 from public.advance_applications where billing_document_id=d.id) then raise exception '已有收款或預收抵充關聯，不可直接處理'; end if;
  if p_action='void_document' and d.status='issued' then
   update public.billing_documents set status='void',voided_at=now(),voided_by=auth.uid(),updated_at=now() where id=d.id;
   update public.billing_milestones set status='planned',updated_at=now() where id=d.milestone_id and status='billed';
  elsif p_action='delete_draft' and d.status='draft' then
   delete from public.billing_document_items where billing_document_id=d.id;
   delete from public.billing_documents where id=d.id;
  else raise exception '請款文件狀態不允許此操作'; end if;
 else
  select * into m from public.billing_milestones where id=p_id and quotation_id=p_quote for update;
  if not found then raise exception '找不到請款節點'; end if;
  if m.status <> 'planned' then raise exception '僅待請款節點可操作'; end if;
  if exists(select 1 from public.billing_documents where milestone_id=m.id and status <> 'void') then raise exception '請先處理關聯請款文件'; end if;
  if p_action='edit_milestone' then
   if nullif(btrim(p_title),'') is null or p_amount is null or p_amount < 0 then raise exception '請輸入正確名稱及金額'; end if;
   update public.billing_milestones set title=btrim(p_title),planned_amount=p_amount,updated_at=now() where id=m.id;
  elsif p_action='cancel_milestone' then
   update public.billing_milestones set status='cancelled',updated_at=now() where id=m.id;
  elsif p_action='delete_milestone' then
   if exists(select 1 from public.billing_documents where milestone_id=m.id) then raise exception '有歷史文件，請改用取消'; end if;
   delete from public.billing_milestones where id=m.id;
  else raise exception '未知操作'; end if;
 end if;
end; $$;
revoke all on function public.manage_billing_record(uuid,uuid,text,text,numeric) from public,anon;
grant execute on function public.manage_billing_record(uuid,uuid,text,text,numeric) to authenticated;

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

-- Serialize new payment/advance allocations with document voids using the same row lock.
create or replace function public.guard_billing_allocation_target()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $allocation_guard$
declare d public.billing_documents%rowtype;
begin
 select * into d from public.billing_documents where id=new.billing_document_id for update;
 if not found or d.organization_id is distinct from new.organization_id or d.status is distinct from 'issued' then
  raise exception '僅正式且未作廢的請款文件可分配收款';
 end if;
 return new;
end $allocation_guard$;
revoke all on function public.guard_billing_allocation_target() from public,anon,authenticated;
create trigger trg_guard_billing_allocation_target before insert or update on public.payment_allocations
for each row execute function public.guard_billing_allocation_target();
create trigger trg_guard_billing_allocation_target before insert or update on public.advance_applications
for each row execute function public.guard_billing_allocation_target();

notify pgrst,'reload schema';
