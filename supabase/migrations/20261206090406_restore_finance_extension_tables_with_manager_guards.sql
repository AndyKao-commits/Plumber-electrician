-- FIN-006: confirmed operating costs for project/repair finance summary.
-- Separate from AR/cash; not accounting revenue. Free warranty still keeps cost.

create table if not exists public.case_operating_costs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  quotation_id uuid not null references public.quotations (id) on delete cascade,
  kind text not null check (kind in ('material', 'labor_ops', 'other')),
  description text not null,
  amount numeric(12,2) not null check (amount > 0),
  status text not null default 'confirmed' check (status in ('confirmed', 'void')),
  warranty_free boolean not null default false,
  confirmed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id)
);

create index if not exists case_operating_costs_quote_idx
  on public.case_operating_costs (quotation_id, confirmed_at desc);

alter table public.case_operating_costs enable row level security;

drop policy if exists "case_operating_costs_org_all" on public.case_operating_costs;
create policy "case_operating_costs_org_all"
  on public.case_operating_costs for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop trigger if exists trg_set_org_case_operating_costs on public.case_operating_costs;
create trigger trg_set_org_case_operating_costs
  before insert on public.case_operating_costs
  for each row execute function public.set_org_id_from_profile();

-- FIN-002: change orders (追加／追減). Only accepted ones affect effective contract.

create table if not exists public.change_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  quotation_id uuid not null references public.quotations (id) on delete cascade,
  change_number text not null,
  kind text not null check (kind in ('addition', 'reduction')),
  title text not null,
  status text not null default 'draft'
    check (
      status in (
        'draft',
        'sent_to_customer',
        'accepted',
        'rejected',
        'cancelled'
      )
    ),
  tax_mode text not null check (tax_mode in ('exclusive', 'inclusive', 'zero')),
  tax_rate numeric(8,4) not null default 0.05,
  amount_before_tax numeric(12,2) not null default 0,
  discount numeric(12,2) not null default 0,
  tax_amount numeric(12,2) not null default 0,
  amount_after_tax numeric(12,2) not null default 0,
  notes text,
  accepted_at timestamptz,
  accepted_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id),
  constraint change_orders_number_org_uidx unique (organization_id, change_number)
);

create index if not exists change_orders_quote_idx
  on public.change_orders (quotation_id, updated_at desc);

create index if not exists change_orders_org_status_idx
  on public.change_orders (organization_id, status, updated_at desc);

create table if not exists public.change_order_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  change_order_id uuid not null references public.change_orders (id) on delete cascade,
  line_no integer not null,
  kind text not null check (kind in ('material', 'labor', 'other')),
  description text not null,
  qty numeric(12,3) not null default 1,
  unit text not null default '式',
  unit_price numeric(12,2) not null default 0,
  amount numeric(12,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint change_order_items_line_uidx unique (change_order_id, line_no)
);

create index if not exists change_order_items_co_idx
  on public.change_order_items (change_order_id, line_no);

alter table public.change_orders enable row level security;
alter table public.change_order_items enable row level security;

drop policy if exists "change_orders_org_all" on public.change_orders;
create policy "change_orders_org_all"
  on public.change_orders for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "change_order_items_org_all" on public.change_order_items;
create policy "change_order_items_org_all"
  on public.change_order_items for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop trigger if exists trg_set_org_change_orders on public.change_orders;
create trigger trg_set_org_change_orders
  before insert on public.change_orders
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_change_order_items on public.change_order_items;
create trigger trg_set_org_change_order_items
  before insert on public.change_order_items
  for each row execute function public.set_org_id_from_profile();

create or replace function public.protect_accepted_change_order_items()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  st text;
begin
  select status into st
  from public.change_orders
  where id = coalesce(new.change_order_id, old.change_order_id);

  if st in ('accepted', 'cancelled') then
    raise exception 'accepted or cancelled change order items are immutable';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_protect_change_order_items on public.change_order_items;
create trigger trg_protect_change_order_items
  before insert or update or delete on public.change_order_items
  for each row execute function public.protect_accepted_change_order_items();

create or replace function public.recalc_change_order_amounts(p_co_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c record;
  items_sum numeric(12,2);
  discount_amt numeric(12,2);
  taxable numeric(12,2);
  tax_amt numeric(12,2);
  after_amt numeric(12,2);
  rate numeric(8,4);
begin
  select * into c from public.change_orders where id = p_co_id for update;
  if not found then
    return;
  end if;
  if c.status in ('accepted', 'cancelled') then
    return;
  end if;

  select coalesce(sum(amount), 0) into items_sum
  from public.change_order_items
  where change_order_id = p_co_id;

  discount_amt := coalesce(c.discount, 0);
  if discount_amt < 0 then discount_amt := 0; end if;
  taxable := greatest(items_sum - discount_amt, 0);

  rate := coalesce(c.tax_rate, 0.05);
  if c.tax_mode = 'zero' then
    tax_amt := 0;
    after_amt := round(taxable::numeric, 2);
    rate := 0;
  elsif c.tax_mode = 'exclusive' then
    tax_amt := round((taxable * rate)::numeric, 2);
    after_amt := round((taxable + tax_amt)::numeric, 2);
  else
    after_amt := round(taxable::numeric, 2);
    tax_amt := round((after_amt - after_amt / (1 + rate))::numeric, 2);
  end if;

  update public.change_orders
  set
    amount_before_tax = items_sum,
    tax_amount = tax_amt,
    amount_after_tax = after_amt,
    tax_rate = rate,
    updated_at = now()
  where id = p_co_id;
end;
$$;

create or replace function public.trg_recalc_change_order_amounts()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.recalc_change_order_amounts(
    coalesce(new.change_order_id, old.change_order_id)
  );
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_recalc_co_on_items on public.change_order_items;
create trigger trg_recalc_co_on_items
  after insert or update or delete on public.change_order_items
  for each row execute function public.trg_recalc_change_order_amounts();

-- Parent quote must be accepted before creating change orders (app enforces;
-- DB soft-check via trigger for inserts)
create or replace function public.assert_change_order_parent_accepted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  ws text;
begin
  if tg_op = 'INSERT' then
    select workflow_status into ws
    from public.quotations
    where id = new.quotation_id;
    if ws is distinct from 'accepted' then
      raise exception 'change orders require an accepted quotation';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_assert_co_parent_accepted on public.change_orders;
create trigger trg_assert_co_parent_accepted
  before insert on public.change_orders
  for each row execute function public.assert_change_order_parent_accepted();

-- FIN-003: billing milestones + formal billing documents (請款 ≠ 發票 ≠ 收款)

create table if not exists public.billing_milestones (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  quotation_id uuid not null references public.quotations (id) on delete cascade,
  code text not null,
  title text not null,
  sequence integer not null default 1,
  planned_amount numeric(12,2) not null default 0,
  status text not null default 'planned'
    check (status in ('planned', 'billed', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id),
  constraint billing_milestones_code_uidx unique (quotation_id, code)
);

create index if not exists billing_milestones_quote_idx
  on public.billing_milestones (quotation_id, sequence);

create table if not exists public.billing_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  quotation_id uuid not null references public.quotations (id) on delete cascade,
  milestone_id uuid not null references public.billing_milestones (id),
  document_number text not null,
  title text not null,
  status text not null default 'draft'
    check (status in ('draft', 'issued', 'void')),
  tax_mode text not null check (tax_mode in ('exclusive', 'inclusive', 'zero')),
  tax_rate numeric(8,4) not null default 0.05,
  amount_before_tax numeric(12,2) not null default 0,
  tax_amount numeric(12,2) not null default 0,
  amount_after_tax numeric(12,2) not null default 0,
  notes text,
  snapshot jsonb,
  issued_at timestamptz,
  issued_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id),
  constraint billing_documents_number_org_uidx unique (organization_id, document_number)
);

-- Only one issued formal document per milestone (FIN-05)
create unique index if not exists billing_documents_issued_milestone_uidx
  on public.billing_documents (milestone_id)
  where status = 'issued';

create index if not exists billing_documents_quote_idx
  on public.billing_documents (quotation_id, updated_at desc);

create table if not exists public.billing_document_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  billing_document_id uuid not null references public.billing_documents (id) on delete cascade,
  line_no integer not null,
  description text not null,
  qty numeric(12,3) not null default 1,
  unit text not null default '式',
  unit_price numeric(12,2) not null default 0,
  amount numeric(12,2) not null default 0,
  created_at timestamptz not null default now(),
  constraint billing_document_items_line_uidx unique (billing_document_id, line_no)
);

alter table public.billing_milestones enable row level security;
alter table public.billing_documents enable row level security;
alter table public.billing_document_items enable row level security;

drop policy if exists "billing_milestones_org_all" on public.billing_milestones;
create policy "billing_milestones_org_all"
  on public.billing_milestones for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "billing_documents_org_all" on public.billing_documents;
create policy "billing_documents_org_all"
  on public.billing_documents for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "billing_document_items_org_all" on public.billing_document_items;
create policy "billing_document_items_org_all"
  on public.billing_document_items for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop trigger if exists trg_set_org_billing_milestones on public.billing_milestones;
create trigger trg_set_org_billing_milestones
  before insert on public.billing_milestones
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_billing_documents on public.billing_documents;
create trigger trg_set_org_billing_documents
  before insert on public.billing_documents
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_billing_document_items on public.billing_document_items;
create trigger trg_set_org_billing_document_items
  before insert on public.billing_document_items
  for each row execute function public.set_org_id_from_profile();

create or replace function public.assert_billing_parent_accepted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  ws text;
begin
  select workflow_status into ws from public.quotations where id = new.quotation_id;
  if ws is distinct from 'accepted' then
    raise exception 'billing requires an accepted quotation';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_assert_billing_milestone_parent on public.billing_milestones;
create trigger trg_assert_billing_milestone_parent
  before insert on public.billing_milestones
  for each row execute function public.assert_billing_parent_accepted();

create or replace function public.protect_issued_billing_document()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and old.status = 'issued' then
    if new.status = 'void' then
      -- allow voiding issued docs
      return new;
    end if;
    if new.document_number is distinct from old.document_number
      or new.milestone_id is distinct from old.milestone_id
      or new.quotation_id is distinct from old.quotation_id
      or new.amount_after_tax is distinct from old.amount_after_tax
      or new.amount_before_tax is distinct from old.amount_before_tax
      or new.tax_amount is distinct from old.tax_amount
      or new.tax_mode is distinct from old.tax_mode
      or new.snapshot is distinct from old.snapshot
      or new.title is distinct from old.title
    then
      raise exception 'issued billing documents are immutable';
    end if;
  end if;
  if tg_op = 'DELETE' and old.status = 'issued' then
    raise exception 'issued billing documents cannot be deleted';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_protect_issued_billing on public.billing_documents;
create trigger trg_protect_issued_billing
  before update or delete on public.billing_documents
  for each row execute function public.protect_issued_billing_document();

create or replace function public.protect_issued_billing_items()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  st text;
begin
  select status into st
  from public.billing_documents
  where id = coalesce(new.billing_document_id, old.billing_document_id);
  if st in ('issued', 'void') then
    raise exception 'issued billing document items are immutable';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_protect_billing_items on public.billing_document_items;
create trigger trg_protect_billing_items
  before insert or update or delete on public.billing_document_items
  for each row execute function public.protect_issued_billing_items();


-- Restrict financial operations to effective managers and validate parent organization.
drop policy if exists "case_operating_costs_org_all" on public.case_operating_costs;
create policy "case_operating_costs_manager_all" on public.case_operating_costs for all to authenticated using (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.quotations q where q.id=quotation_id and q.organization_id=public.current_user_org_id()))) with check (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.quotations q where q.id=quotation_id and q.organization_id=public.current_user_org_id())));
revoke all on public.case_operating_costs from anon;
grant select,insert,update,delete on public.case_operating_costs to authenticated;
drop policy if exists "change_orders_org_all" on public.change_orders;
create policy "change_orders_manager_all" on public.change_orders for all to authenticated using (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.quotations q where q.id=quotation_id and q.organization_id=public.current_user_org_id()))) with check (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.quotations q where q.id=quotation_id and q.organization_id=public.current_user_org_id())));
revoke all on public.change_orders from anon;
grant select,insert,update,delete on public.change_orders to authenticated;
drop policy if exists "change_order_items_org_all" on public.change_order_items;
create policy "change_order_items_manager_all" on public.change_order_items for all to authenticated using (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.change_orders q where q.id=change_order_id and q.organization_id=public.current_user_org_id()))) with check (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.change_orders q where q.id=change_order_id and q.organization_id=public.current_user_org_id())));
revoke all on public.change_order_items from anon;
grant select,insert,update,delete on public.change_order_items to authenticated;
drop policy if exists "billing_milestones_org_all" on public.billing_milestones;
create policy "billing_milestones_manager_all" on public.billing_milestones for all to authenticated using (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.quotations q where q.id=quotation_id and q.organization_id=public.current_user_org_id()))) with check (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.quotations q where q.id=quotation_id and q.organization_id=public.current_user_org_id())));
revoke all on public.billing_milestones from anon;
grant select,insert,update,delete on public.billing_milestones to authenticated;
drop policy if exists "billing_documents_org_all" on public.billing_documents;
create policy "billing_documents_manager_all" on public.billing_documents for all to authenticated using (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.billing_milestones m where m.id=milestone_id and m.quotation_id=billing_documents.quotation_id and m.organization_id=public.current_user_org_id()))) with check (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.billing_milestones m where m.id=milestone_id and m.quotation_id=billing_documents.quotation_id and m.organization_id=public.current_user_org_id())));
revoke all on public.billing_documents from anon;
grant select,insert,update,delete on public.billing_documents to authenticated;
drop policy if exists "billing_document_items_org_all" on public.billing_document_items;
create policy "billing_document_items_manager_all" on public.billing_document_items for all to authenticated using (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.billing_documents d where d.id=billing_document_id and d.organization_id=public.current_user_org_id()))) with check (organization_id=public.current_user_org_id() and public.current_user_role() in ('boss','owner','admin') and (exists (select 1 from public.billing_documents d where d.id=billing_document_id and d.organization_id=public.current_user_org_id())));
revoke all on public.billing_document_items from anon;
grant select,insert,update,delete on public.billing_document_items to authenticated;
revoke execute on function public.protect_accepted_change_order_items() from public, anon, authenticated;
revoke execute on function public.recalc_change_order_amounts(uuid) from public, anon, authenticated;
revoke execute on function public.trg_recalc_change_order_amounts() from public, anon, authenticated;
revoke execute on function public.assert_change_order_parent_accepted() from public, anon, authenticated;
revoke execute on function public.assert_billing_parent_accepted() from public, anon, authenticated;
revoke execute on function public.protect_issued_billing_document() from public, anon, authenticated;
revoke execute on function public.protect_issued_billing_items() from public, anon, authenticated;
notify pgrst, 'reload schema';
