-- Historical installer only. V1.1 retirement is irreversible by legacy setup.
-- Fail before any DDL or seed write when the retirement marker exists.
do $v11_installer_guard$
begin
 if to_regclass('private.v11_retired_erp_marker') is not null then
  raise exception 'V1.1 已移除 ERP，禁止重跑舊版安裝或示範資料腳本';
 end if;
end $v11_installer_guard$;

-- 工程管家：一次套用 schema + seed
-- 在 Supabase SQL Editor 貼上本檔全文執行即可。

-- 工程管家 core schema (Supabase)
-- Reflects confirmed decisions: org isolation, equal project access,
-- overnight shifts, purchase limits, moving-average inventory later.

do $$ begin
  create type public.user_role as enum ('boss', 'employee');
exception when duplicate_object then null;
end $$;
do $$ begin
  create type public.pay_type as enum ('monthly', 'daily', 'hourly');
exception when duplicate_object then null;
end $$;
do $$ begin
  create type public.project_kind as enum ('formal', 'repair');
exception when duplicate_object then null;
end $$;
do $$ begin
  create type public.project_status as enum ('active', 'pending_close', 'closed', 'warranty');
exception when duplicate_object then null;
end $$;
do $$ begin
  create type public.attendance_status as enum ('clocked_in', 'clocked_out');
exception when duplicate_object then null;
end $$;
do $$ begin
  create type public.job_type as enum ('project', 'repair', 'purchase', 'office', 'other');
exception when duplicate_object then null;
end $$;
do $$ begin
  create type public.purchase_mode as enum ('normal', 'emergency');
exception when duplicate_object then null;
end $$;
do $$ begin
  create type public.purchase_status as enum (
    'draft', 'pending_approval', 'approved', 'purchased', 'rejected', 'cancelled'
  );
exception when duplicate_object then null;
end $$;

create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  timezone text not null default 'Asia/Taipei',
  created_at timestamptz not null default now()
);

create table if not exists public.profiles (
  -- Same UUID as auth.users while login exists; may outlive Auth after soft-delete.
  id uuid primary key,
  organization_id uuid not null references public.organizations (id),
  name text not null,
  role public.user_role not null default 'employee',
  email text,
  login_id text,
  phone text,
  pay_type public.pay_type,
  line_user_id text unique,
  finance_authorized boolean not null default false,
  created_at timestamptz not null default now(),
  constraint profiles_login_id_format check (
    login_id is null
    or login_id ~ '^[a-z][a-z0-9._-]{2,31}$'
  )
);

create unique index if not exists profiles_login_id_unique
  on public.profiles (login_id)
  where login_id is not null;

create table if not exists public.sites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  name text not null,
  kind public.project_kind not null default 'formal',
  status public.project_status not null default 'active',
  address text,
  customer_name text,
  notes text,
  warranty_until date,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  updated_by uuid references public.profiles (id)
);

-- Shift-centric attendance (limited to one Asia/Taipei calendar day)
create table if not exists public.attendance (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  user_id uuid not null references public.profiles (id) on delete cascade,
  status public.attendance_status not null default 'clocked_in',
  clock_in_at timestamptz not null default now(),
  clock_out_at timestamptz,
  site_id uuid references public.sites (id) on delete set null,
  job_type public.job_type,
  latitude double precision,
  longitude double precision,
  note text,
  created_at timestamptz not null default now()
);

create table if not exists public.purchases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  user_id uuid not null references public.profiles (id),
  site_id uuid references public.sites (id) on delete set null,
  mode public.purchase_mode not null default 'normal',
  status public.purchase_status not null default 'draft',
  title text not null,
  goods_amount numeric(12,2) not null default 0,
  discount numeric(12,2) not null default 0,
  tax numeric(12,2) not null default 0,
  shipping numeric(12,2) not null default 0,
  other_buyer_fees numeric(12,2) not null default 0,
  final_payable numeric(12,2) not null default 0,
  business_date date not null,
  created_at timestamptz not null default now()
);

create table if not exists public.notices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('notice', 'todo')),
  title text not null,
  detail text not null default '',
  status text not null default 'open',
  unread boolean not null default true,
  href text,
  created_at timestamptz not null default now()
);

create index if not exists attendance_user_status_idx
  on public.attendance (user_id, status);
create index if not exists sites_org_updated_idx
  on public.sites (organization_id, updated_at desc);
create index if not exists purchases_user_business_date_idx
  on public.purchases (user_id, business_date, mode);

alter table public.profiles enable row level security;
alter table public.sites enable row level security;
alter table public.attendance enable row level security;
alter table public.purchases enable row level security;
alter table public.notices enable row level security;

-- Equal project access within organization; sensitive payroll still restricted.
drop policy if exists "profiles_read_same_org" on public.profiles;
create policy "profiles_read_same_org"
  on public.profiles for select to authenticated
  using (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  );

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

drop policy if exists "sites_org_all" on public.sites;
create policy "sites_org_all"
  on public.sites for all to authenticated
  using (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  )
  with check (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  );

drop policy if exists "attendance_read_presence_or_own" on public.attendance;
create policy "attendance_read_presence_or_own"
  on public.attendance for select to authenticated
  using (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  );

drop policy if exists "attendance_write_own" on public.attendance;
create policy "attendance_write_own"
  on public.attendance for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "attendance_update_own" on public.attendance;
create policy "attendance_update_own"
  on public.attendance for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "purchases_org_read" on public.purchases;
create policy "purchases_org_read"
  on public.purchases for select to authenticated
  using (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  );

drop policy if exists "purchases_insert_own" on public.purchases;
create policy "purchases_insert_own"
  on public.purchases for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "notices_own" on public.notices;
create policy "notices_own"
  on public.notices for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- DOC-09 P0.12 additions (same-batch RLS required for every new tenant table)

do $$ begin
  create type public.tax_mode as enum ('inclusive', 'exclusive', 'zero');
exception when duplicate_object then null;
end $$;
do $$ begin
  create type public.quote_status as enum ('draft', 'published', 'void');
exception when duplicate_object then null;
end $$;
do $$ begin
  create type public.emergency_limit_event_type as enum ('RESERVE', 'RELEASE', 'ADJUST');
exception when duplicate_object then null;
end $$;

create table if not exists public.repair_cases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  site_id uuid references public.sites (id) on delete set null,
  customer_name text not null,
  title text not null,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id)
);

alter table public.repair_cases enable row level security;
drop policy if exists "repair_cases_org_all" on public.repair_cases;
create policy "repair_cases_org_all"
  on public.repair_cases for all to authenticated
  using (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  )
  with check (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  );

create table if not exists public.quotations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  project_id uuid references public.sites (id) on delete restrict,
  repair_case_id uuid references public.repair_cases (id) on delete restrict,
  title text not null,
  status public.quote_status not null default 'draft',
  tax_mode public.tax_mode not null,
  tax_rate numeric(8,4) not null default 0.05,
  amount_before_tax numeric(12,2) not null default 0,
  tax_amount numeric(12,2) not null default 0,
  amount_after_tax numeric(12,2) not null default 0,
  frozen boolean not null default false,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  created_by uuid references public.profiles (id),
  constraint quotations_project_xor_repair check (
    (project_id is not null and repair_case_id is null)
    or (project_id is null and repair_case_id is not null)
  )
);

alter table public.quotations enable row level security;
drop policy if exists "quotations_org_all" on public.quotations;
create policy "quotations_org_all"
  on public.quotations for all to authenticated
  using (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  )
  with check (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  );

-- REV-04 immutable emergency limit events
create table if not exists public.emergency_limit_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  employee_id uuid not null references public.profiles (id),
  business_date date not null,
  event_type public.emergency_limit_event_type not null,
  amount_delta numeric(12,2) not null,
  purchase_id uuid references public.purchases (id) on delete set null,
  reason text,
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id)
);

create index if not exists emergency_limit_events_day_idx
  on public.emergency_limit_events (organization_id, employee_id, business_date);

alter table public.emergency_limit_events enable row level security;
drop policy if exists "emergency_limit_events_org_read" on public.emergency_limit_events;
create policy "emergency_limit_events_org_read"
  on public.emergency_limit_events for select to authenticated
  using (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  );
drop policy if exists "emergency_limit_events_insert_own_or_boss" on public.emergency_limit_events;
create policy "emergency_limit_events_insert_own_or_boss"
  on public.emergency_limit_events for insert to authenticated
  with check (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
    and created_by = auth.uid()
  );

-- REV-05 petty cash skeleton (approve ≠ disbursement)
create table if not exists public.petty_cash_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  name text not null,
  balance numeric(12,2) not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.petty_cash_top_up_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  account_id uuid not null references public.petty_cash_accounts (id),
  amount numeric(12,2) not null,
  status text not null default 'pending',
  requested_by uuid not null references public.profiles (id),
  approved_by uuid references public.profiles (id),
  approved_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.petty_cash_disbursements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  account_id uuid not null references public.petty_cash_accounts (id),
  top_up_request_id uuid references public.petty_cash_top_up_requests (id),
  amount numeric(12,2) not null,
  disbursed_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now()
);

create table if not exists public.petty_cash_ledger_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  account_id uuid not null references public.petty_cash_accounts (id),
  entry_type text not null,
  amount numeric(12,2) not null,
  balance_after numeric(12,2) not null,
  note text,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id)
);

alter table public.petty_cash_accounts enable row level security;
alter table public.petty_cash_top_up_requests enable row level security;
alter table public.petty_cash_disbursements enable row level security;
alter table public.petty_cash_ledger_entries enable row level security;

drop policy if exists "petty_cash_accounts_org" on public.petty_cash_accounts;
create policy "petty_cash_accounts_org"
  on public.petty_cash_accounts for all to authenticated
  using (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  )
  with check (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  );

drop policy if exists "petty_cash_top_ups_org" on public.petty_cash_top_up_requests;
create policy "petty_cash_top_ups_org"
  on public.petty_cash_top_up_requests for all to authenticated
  using (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  )
  with check (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  );

drop policy if exists "petty_cash_disbursements_org" on public.petty_cash_disbursements;
create policy "petty_cash_disbursements_org"
  on public.petty_cash_disbursements for all to authenticated
  using (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  )
  with check (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  );

drop policy if exists "petty_cash_ledger_org" on public.petty_cash_ledger_entries;
create policy "petty_cash_ledger_org"
  on public.petty_cash_ledger_entries for all to authenticated
  using (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  )
  with check (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  );

create table if not exists public.materials (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  name text not null,
  unit text not null,
  qty numeric(14,4) not null default 0,
  unit_cost numeric(14,4) not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.materials enable row level security;
drop policy if exists "materials_org_all" on public.materials;
create policy "materials_org_all"
  on public.materials for all to authenticated
  using (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  )
  with check (
    organization_id in (
      select p.organization_id from public.profiles p where p.id = auth.uid()
    )
  );

-- ========== seed ==========

-- Optional demo seed AFTER schema.sql (or use apply.sql once).
-- If you see "organizations does not exist", run schema.sql / apply.sql first.

do $$
begin
  if to_regclass('public.organizations') is null then
    raise exception '請先執行 supabase/schema.sql（或一次跑完 supabase/apply.sql）。organizations 資料表尚不存在。';
  end if;
end $$;

insert into public.organizations (id, name)
values ('11111111-1111-1111-1111-111111111111', '示範水電行')
on conflict (id) do nothing;

-- 2) After creating Auth users (boss@example.com / ming@example.com),
-- insert matching profiles with the same auth.users.id values:
--
-- insert into public.profiles (
--   id, organization_id, name, role, email, pay_type, finance_authorized
-- ) values
--   ('<boss-auth-uuid>', '11111111-1111-1111-1111-111111111111', '老闆', 'boss', 'boss@example.com', 'monthly', true),
--   ('<ming-auth-uuid>', '11111111-1111-1111-1111-111111111111', '師傅阿明', 'employee', 'ming@example.com', 'daily', false);

insert into public.sites (
  id, organization_id, name, kind, status, address, customer_name
) values
  (
    '22222222-2222-2222-2222-222222222221',
    '11111111-1111-1111-1111-111111111111',
    '忠孝東路住家整修',
    'formal',
    'active',
    '台北市大安區忠孝東路四段',
    '林先生'
  ),
  (
    '22222222-2222-2222-2222-222222222222',
    '11111111-1111-1111-1111-111111111111',
    '臨時漏水維修',
    'repair',
    'active',
    '新北市板橋區文化路',
    '陳小姐'
  )
on conflict (id) do nothing;

insert into public.repair_cases (
  id, organization_id, site_id, customer_name, title
) values (
  '33333333-3333-3333-3333-333333333331',
  '11111111-1111-1111-1111-111111111111',
  '22222222-2222-2222-2222-222222222222',
  '陳小姐',
  '廚房水管漏水'
)
on conflict (id) do nothing;

insert into public.materials (
  id, organization_id, name, unit, qty, unit_cost
) values
  (
    '44444444-4444-4444-4444-444444444441',
    '11111111-1111-1111-1111-111111111111',
    'PVC 管 4 分',
    '支',
    20,
    45
  ),
  (
    '44444444-4444-4444-4444-444444444442',
    '11111111-1111-1111-1111-111111111111',
    '電線 2.0mm',
    '米',
    100,
    12.5
  )
on conflict (id) do nothing;


-- ========== formal security patch ==========

-- Formal persistence + security hardening (idempotent where possible)
-- Apply on existing Supabase project after review. Does not delete data.

create or replace function public.current_user_org_id()
returns uuid language sql stable security definer set search_path = public as $$
  select organization_id from public.profiles where id = auth.uid()
$$;
revoke all on function public.current_user_org_id() from public;
grant execute on function public.current_user_org_id() to authenticated;

create or replace function public.current_user_role()
returns text language sql stable security definer set search_path = public as $$
  select role::text from public.profiles where id = auth.uid()
$$;
revoke all on function public.current_user_role() from public;
grant execute on function public.current_user_role() to authenticated;

create or replace function public.set_org_id_from_profile()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.organization_id := public.current_user_org_id();
  if new.organization_id is null then
    raise exception '無法決定組織，請確認 profiles 已建立';
  end if;
  return new;
end;
$$;

create or replace function public.protect_profile_privileged_columns()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Local (transaction-scoped) bypass set by boss_set_member_access only.
  if current_setting('app.allow_privileged_profile_update', true) = 'on' then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.organization_id is distinct from old.organization_id
     or new.role is distinct from old.role
     or new.finance_authorized is distinct from old.finance_authorized then
    raise exception 'privileged profile fields cannot be changed by clients';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_protect_profile_privileged_columns on public.profiles;
create trigger trg_protect_profile_privileged_columns
  before update on public.profiles for each row
  execute function public.protect_profile_privileged_columns();

alter table public.purchases add column if not exists approved_by uuid references public.profiles(id);
alter table public.purchases add column if not exists approved_at timestamptz;
alter table public.purchases add column if not exists rejected_reason text;

alter table public.organizations enable row level security;
drop policy if exists "organizations_member_read" on public.organizations;
create policy "organizations_member_read" on public.organizations for select to authenticated
  using (id = public.current_user_org_id());

revoke update on table public.profiles from authenticated, anon;
grant update (name, email, phone) on table public.profiles to authenticated;

do $$
declare t text;
begin
  foreach t in array array[
    'sites','attendance','purchases','notices','repair_cases','quotations',
    'quotation_items','emergency_limit_events','materials'
  ]
  loop
    execute format('drop trigger if exists trg_set_org_%s on public.%I', t, t);
    execute format(
      'create trigger trg_set_org_%s before insert on public.%I for each row execute function public.set_org_id_from_profile()',
      t, t
    );
  end loop;
end $$;

drop policy if exists "profiles_read_same_org" on public.profiles;
create policy "profiles_read_same_org" on public.profiles for select to authenticated
  using (organization_id = public.current_user_org_id());

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles for update to authenticated
  using (id = auth.uid() and organization_id = public.current_user_org_id())
  with check (id = auth.uid() and organization_id = public.current_user_org_id());

drop policy if exists "sites_org_all" on public.sites;
create policy "sites_org_all" on public.sites for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "attendance_read_presence_or_own" on public.attendance;
create policy "attendance_read_presence_or_own" on public.attendance for select to authenticated
  using (organization_id = public.current_user_org_id());

drop policy if exists "attendance_write_own" on public.attendance;
create policy "attendance_write_own" on public.attendance for insert to authenticated
  with check (user_id = auth.uid() and organization_id = public.current_user_org_id());

drop policy if exists "attendance_update_own" on public.attendance;
create policy "attendance_update_own" on public.attendance for update to authenticated
  using (user_id = auth.uid() and organization_id = public.current_user_org_id())
  with check (user_id = auth.uid() and organization_id = public.current_user_org_id());

drop policy if exists "purchases_org_read" on public.purchases;
create policy "purchases_org_read" on public.purchases for select to authenticated
  using (organization_id = public.current_user_org_id());

drop policy if exists "purchases_insert_own" on public.purchases;
create policy "purchases_insert_own" on public.purchases for insert to authenticated
  with check (user_id = auth.uid() and organization_id = public.current_user_org_id());

drop policy if exists "purchases_update_approver" on public.purchases;
create policy "purchases_update_approver" on public.purchases for update to authenticated
  using (
    organization_id = public.current_user_org_id()
    and (
      user_id = auth.uid()
      or public.current_user_role() in ('boss', 'owner', 'admin')
    )
  )
  with check (organization_id = public.current_user_org_id());

drop policy if exists "notices_own" on public.notices;
create policy "notices_own" on public.notices for all to authenticated
  using (user_id = auth.uid() and organization_id = public.current_user_org_id())
  with check (user_id = auth.uid() and organization_id = public.current_user_org_id());

drop policy if exists "repair_cases_org_all" on public.repair_cases;
create policy "repair_cases_org_all" on public.repair_cases for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "quotations_org_all" on public.quotations;
create policy "quotations_org_all" on public.quotations for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

create or replace function public.protect_frozen_quotation()
returns trigger language plpgsql as $$
begin
  if old.frozen is true then
    if new.tax_mode is distinct from old.tax_mode
       or new.tax_rate is distinct from old.tax_rate
       or new.tax_amount is distinct from old.tax_amount
       or new.amount_before_tax is distinct from old.amount_before_tax
       or new.amount_after_tax is distinct from old.amount_after_tax then
      raise exception 'published quotation tax snapshot is immutable';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_protect_frozen_quotation on public.quotations;
create trigger trg_protect_frozen_quotation
  before update on public.quotations for each row
  execute function public.protect_frozen_quotation();

drop policy if exists "emergency_limit_events_org_read" on public.emergency_limit_events;
create policy "emergency_limit_events_org_read" on public.emergency_limit_events for select to authenticated
  using (organization_id = public.current_user_org_id());

drop policy if exists "emergency_limit_events_insert_own_or_boss" on public.emergency_limit_events;
create policy "emergency_limit_events_insert_own_or_boss" on public.emergency_limit_events for insert to authenticated
  with check (
    organization_id = public.current_user_org_id()
    and created_by = auth.uid()
    and (
      employee_id = auth.uid()
      or public.current_user_role() in ('boss', 'owner', 'admin')
    )
  );

drop policy if exists "materials_org_all" on public.materials;
create policy "materials_org_all" on public.materials for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

alter table public.materials drop constraint if exists materials_qty_nonnegative;
alter table public.materials add constraint materials_qty_nonnegative check (qty >= 0);

-- ===== Phase 3/4 LINE notify (from migrations/20261110_phase3_line_notify.sql) =====
-- Phase 3/4: org notices RPC, LINE bind grant, notification outbox
-- Idempotent. Apply after 20261110_formal_persistence_security.sql.

-- Allow self-update of LINE binding (not a privileged column)
grant update (name, email, phone, line_user_id) on table public.profiles to authenticated;

-- Outbox for LINE push jobs (processed by Edge Function; insert never blocks UX)
create table if not exists public.notification_outbox (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  event_type text not null,
  recipient_profile_id uuid references public.profiles (id) on delete set null,
  line_user_id text,
  title text not null,
  body text not null default '',
  href text,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'failed', 'skipped')),
  error text,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);

create index if not exists notification_outbox_pending_idx
  on public.notification_outbox (status, created_at)
  where status = 'pending';

drop trigger if exists trg_set_org_notification_outbox on public.notification_outbox;
create trigger trg_set_org_notification_outbox
  before insert on public.notification_outbox
  for each row execute function public.set_org_id_from_profile();

alter table public.notification_outbox enable row level security;

drop policy if exists "notification_outbox_org_read" on public.notification_outbox;
create policy "notification_outbox_org_read" on public.notification_outbox
  for select to authenticated
  using (organization_id = public.current_user_org_id());

drop policy if exists "notification_outbox_org_insert" on public.notification_outbox;
create policy "notification_outbox_org_insert" on public.notification_outbox
  for insert to authenticated
  with check (organization_id = public.current_user_org_id());

-- Service role / edge function updates status; authenticated cannot mutate rows after insert
revoke update, delete on table public.notification_outbox from authenticated, anon;

-- Create in-app notices for same-org recipients (bypasses notices_own insert limit)
create or replace function public.create_org_notices(
  p_recipient_ids uuid[],
  p_kind text,
  p_title text,
  p_detail text default '',
  p_href text default null,
  p_as_todo boolean default true
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid := public.current_user_org_id();
  v_uid uuid;
  v_count integer := 0;
  v_kind text := case when p_as_todo then 'todo' else coalesce(nullif(p_kind, ''), 'notice') end;
begin
  if v_org is null then
    raise exception '無法決定組織';
  end if;
  if p_recipient_ids is null or array_length(p_recipient_ids, 1) is null then
    return 0;
  end if;
  if v_kind not in ('notice', 'todo') then
    v_kind := 'notice';
  end if;

  foreach v_uid in array p_recipient_ids loop
    if exists (
      select 1 from public.profiles p
      where p.id = v_uid and p.organization_id = v_org
    ) then
      insert into public.notices (
        organization_id, user_id, kind, title, detail, status, unread, href
      ) values (
        v_org, v_uid, v_kind, p_title, coalesce(p_detail, ''), 'open', true, p_href
      );
      v_count := v_count + 1;
    end if;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.create_org_notices(uuid[], text, text, text, text, boolean) from public;
grant execute on function public.create_org_notices(uuid[], text, text, text, text, boolean) to authenticated;

-- Notify all profiles whose role is in the given list (boss/owner/admin/employee)
create or replace function public.create_notices_for_roles(
  p_roles text[],
  p_kind text,
  p_title text,
  p_detail text default '',
  p_href text default null,
  p_as_todo boolean default true,
  p_exclude_self boolean default true
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid := public.current_user_org_id();
  v_ids uuid[];
begin
  if v_org is null then
    raise exception '無法決定組織';
  end if;

  select coalesce(array_agg(p.id), array[]::uuid[])
    into v_ids
  from public.profiles p
  where p.organization_id = v_org
    and p.role::text = any (p_roles)
    and (not p_exclude_self or p.id is distinct from auth.uid());

  return public.create_org_notices(v_ids, p_kind, p_title, p_detail, p_href, p_as_todo);
end;
$$;

revoke all on function public.create_notices_for_roles(text[], text, text, text, text, boolean, boolean) from public;
grant execute on function public.create_notices_for_roles(text[], text, text, text, text, boolean, boolean) to authenticated;

-- Enqueue LINE outbox rows for recipients that have line_user_id
create or replace function public.enqueue_line_notifications(
  p_recipient_ids uuid[],
  p_event_type text,
  p_title text,
  p_body text default '',
  p_href text default null,
  p_payload jsonb default '{}'::jsonb
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid := public.current_user_org_id();
  v_uid uuid;
  v_line text;
  v_count integer := 0;
begin
  if v_org is null then
    raise exception '無法決定組織';
  end if;
  if p_recipient_ids is null then
    return 0;
  end if;

  foreach v_uid in array p_recipient_ids loop
    select p.line_user_id into v_line
    from public.profiles p
    where p.id = v_uid and p.organization_id = v_org;

    if v_line is not null and length(trim(v_line)) > 0 then
      insert into public.notification_outbox (
        organization_id, event_type, recipient_profile_id, line_user_id,
        title, body, href, payload, status
      ) values (
        v_org, p_event_type, v_uid, trim(v_line),
        p_title, coalesce(p_body, ''), p_href, coalesce(p_payload, '{}'::jsonb), 'pending'
      );
      v_count := v_count + 1;
    end if;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.enqueue_line_notifications(uuid[], text, text, text, text, jsonb) from public;
grant execute on function public.enqueue_line_notifications(uuid[], text, text, text, text, jsonb) to authenticated;

create or replace function public.list_approver_ids(p_exclude_self boolean default true)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(p.id), array[]::uuid[])
  from public.profiles p
  where p.organization_id = public.current_user_org_id()
    and p.role::text in ('boss', 'owner', 'admin')
    and (not p_exclude_self or p.id is distinct from auth.uid());
$$;

revoke all on function public.list_approver_ids(boolean) from public;
grant execute on function public.list_approver_ids(boolean) to authenticated;

-- ===== LINE outbox retry (from migrations/20261110_line_outbox_retry.sql) =====
-- LINE outbox retry metadata (idempotent)
-- Keeps failed rows retryable until max attempts; never stores secrets.

alter table public.notification_outbox
  add column if not exists attempts integer not null default 0;

alter table public.notification_outbox
  add column if not exists next_retry_at timestamptz;

alter table public.notification_outbox
  add column if not exists last_attempt_at timestamptz;

create index if not exists notification_outbox_retry_idx
  on public.notification_outbox (status, next_retry_at, created_at)
  where status in ('pending', 'failed');

-- Allow service role to flip failed → pending on retry; clients still cannot update.
comment on column public.notification_outbox.attempts is
  'LINE push attempt count; Edge Function increments; max handled in function';
comment on column public.notification_outbox.next_retry_at is
  'When failed rows become eligible again; null means immediately eligible if status=pending';
comment on column public.notification_outbox.error is
  'Last failure reason (sanitized; never includes channel token)';

-- ===== Open signup (from migrations/20261110_open_signup.sql) =====
-- Open self-serve signup: auth user completes profile via security definer RPC.
-- First member of an org becomes boss (Owner); later joiners become employee (Member).

drop function if exists public.complete_signup(text, text);
drop function if exists public.complete_signup(text, text, text);

create or replace function public.complete_signup(
  p_name text,
  p_org_name text default null,
  p_login_id text default null
)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_org uuid;
  v_name text := nullif(trim(coalesce(p_name, '')), '');
  v_org_name text := nullif(trim(coalesce(p_org_name, '')), '');
  v_login text := nullif(lower(trim(coalesce(p_login_id, ''))), '');
  v_count integer;
  v_role public.user_role;
  v_finance boolean;
  v_row public.profiles;
begin
  if v_uid is null then
    raise exception '尚未登入，無法完成註冊';
  end if;
  if v_name is null then
    raise exception '請填寫姓名';
  end if;
  if v_login is not null and v_login !~ '^[a-z][a-z0-9._-]{2,31}$' then
    raise exception '帳號格式無效';
  end if;

  select email into v_email from auth.users where id = v_uid;

  -- Idempotent: already has profile
  select * into v_row from public.profiles where id = v_uid;
  if found then
    if v_login is not null and v_row.login_id is null then
      update public.profiles
      set login_id = v_login
      where id = v_uid
      returning * into v_row;
    end if;
    return v_row;
  end if;

  if v_org_name is not null then
    insert into public.organizations (name)
    values (v_org_name)
    returning id into v_org;
  else
    select id into v_org
    from public.organizations
    order by created_at asc
    limit 1;

    if v_org is null then
      insert into public.organizations (name)
      values ('水電工程行')
      returning id into v_org;
    end if;
  end if;

  select count(*) into v_count from public.profiles where organization_id = v_org;
  if v_count = 0 then
    v_role := 'boss';
    v_finance := true;
  else
    v_role := 'employee';
    v_finance := false;
  end if;

  insert into public.profiles (
    id, organization_id, name, role, email, login_id, finance_authorized
  ) values (
    v_uid, v_org, v_name, v_role, v_email, v_login, v_finance
  )
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.complete_signup(text, text, text) from public;
grant execute on function public.complete_signup(text, text, text) to authenticated;

comment on function public.complete_signup(text, text, text) is
  'After auth.signUp/signIn, create profile. Optional login_id for custom accounts.';

-- ===== LINE bind code =====
-- Personal LINE ↔ profile binding via short-lived code (reply-only flow).
-- App: create_line_bind_code() → user messages OA「綁定 XXXXXX」
-- Webhook (service role): consume_line_bind_code(code, line_user_id)

create table if not exists public.line_bind_codes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  code text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint line_bind_codes_code_format check (code ~ '^[A-Z0-9]{6}$')
);

create unique index if not exists line_bind_codes_code_active_uidx
  on public.line_bind_codes (code)
  where consumed_at is null;

create index if not exists line_bind_codes_profile_idx
  on public.line_bind_codes (profile_id, created_at desc);

alter table public.line_bind_codes enable row level security;

drop policy if exists "line_bind_codes_select_own" on public.line_bind_codes;
create policy "line_bind_codes_select_own"
  on public.line_bind_codes for select to authenticated
  using (profile_id = auth.uid());

revoke all on table public.line_bind_codes from public, anon, authenticated;
grant select on table public.line_bind_codes to authenticated;

create or replace function public.create_line_bind_code()
returns table (code text, expires_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid := public.current_user_org_id();
  v_code text;
  v_expires timestamptz := now() + interval '10 minutes';
  v_attempt int := 0;
begin
  if v_uid is null or v_org is null then
    raise exception '尚未登入或無法決定組織';
  end if;

  -- Invalidate unused prior codes for this profile
  update public.line_bind_codes
  set consumed_at = now()
  where profile_id = v_uid
    and consumed_at is null;

  loop
    v_attempt := v_attempt + 1;
    -- 6 chars, easy to type; exclude 0/O/1/I
    v_code := upper(substr(md5(random()::text || clock_timestamp()::text || v_uid::text || v_attempt::text), 1, 6));
    begin
      insert into public.line_bind_codes (organization_id, profile_id, code, expires_at)
      values (v_org, v_uid, v_code, v_expires);
      exit;
    exception when unique_violation then
      if v_attempt >= 8 then
        raise;
      end if;
    end;
  end loop;

  return query select v_code, v_expires;
end;
$$;

revoke all on function public.create_line_bind_code() from public;
grant execute on function public.create_line_bind_code() to authenticated;

create or replace function public.consume_line_bind_code(
  p_code text,
  p_line_user_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text := upper(trim(coalesce(p_code, '')));
  v_line text := trim(coalesce(p_line_user_id, ''));
  v_row public.line_bind_codes%rowtype;
  v_name text;
begin
  if v_code !~ '^[A-Z0-9]{6}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_code');
  end if;
  if v_line = '' or length(v_line) < 10 then
    return jsonb_build_object('ok', false, 'error', 'invalid_line_user_id');
  end if;

  select * into v_row
  from public.line_bind_codes c
  where c.code = v_code
    and c.consumed_at is null
    and c.expires_at > now()
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'code_not_found_or_expired');
  end if;

  -- Free unique line_user_id if held by another profile
  update public.profiles
  set line_user_id = null
  where line_user_id = v_line
    and id is distinct from v_row.profile_id;

  update public.profiles
  set line_user_id = v_line
  where id = v_row.profile_id
  returning name into v_name;

  update public.line_bind_codes
  set consumed_at = now()
  where id = v_row.id;

  return jsonb_build_object(
    'ok', true,
    'profile_id', v_row.profile_id,
    'name', coalesce(v_name, ''),
    'line_user_id', v_line
  );
end;
$$;

-- Only service role (Edge Function) should consume codes
revoke all on function public.consume_line_bind_code(text, text) from public, anon, authenticated;
grant execute on function public.consume_line_bind_code(text, text) to service_role;

comment on function public.create_line_bind_code() is
  'Create a 10-minute LINE bind code for the current user';
comment on function public.consume_line_bind_code(text, text) is
  'Webhook-only: bind LINE user id to the profile that owns the code';

-- ===== LINE photo uploads =====
-- LINE / app construction photo uploads (private storage + metadata)

create table if not exists public.photo_uploads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  uploaded_by uuid not null references public.profiles (id) on delete cascade,
  site_id uuid references public.sites (id) on delete set null,
  storage_path text not null,
  content_type text,
  byte_size integer,
  line_message_id text,
  source text not null default 'line',
  status text not null default 'pending'
    check (status in ('pending', 'linked', 'discarded')),
  note text,
  created_at timestamptz not null default now()
);

create index if not exists photo_uploads_org_created_idx
  on public.photo_uploads (organization_id, created_at desc);

create index if not exists photo_uploads_uploader_idx
  on public.photo_uploads (uploaded_by, created_at desc);

alter table public.photo_uploads enable row level security;

drop policy if exists "photo_uploads_select_org" on public.photo_uploads;
create policy "photo_uploads_select_org"
  on public.photo_uploads for select to authenticated
  using (organization_id = public.current_user_org_id());

drop policy if exists "photo_uploads_update_org" on public.photo_uploads;
create policy "photo_uploads_update_org"
  on public.photo_uploads for update to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

-- Inserts come from Edge Function (service role). Authenticated may also insert own rows.
drop policy if exists "photo_uploads_insert_own" on public.photo_uploads;
create policy "photo_uploads_insert_own"
  on public.photo_uploads for insert to authenticated
  with check (
    organization_id = public.current_user_org_id()
    and uploaded_by = auth.uid()
  );

revoke all on table public.photo_uploads from public, anon;
grant select, insert, update on table public.photo_uploads to authenticated;

-- Private storage bucket for construction photos
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'site-photos',
  'site-photos',
  false,
  15728640,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']::text[]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Storage policies: org members can read paths under their org id prefix
drop policy if exists "site_photos_select_org" on storage.objects;
create policy "site_photos_select_org"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'site-photos'
    and (storage.foldername(name))[1] = public.current_user_org_id()::text
  );

drop policy if exists "site_photos_insert_own" on storage.objects;
create policy "site_photos_insert_own"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'site-photos'
    and (storage.foldername(name))[1] = public.current_user_org_id()::text
    and (storage.foldername(name))[2] = auth.uid()::text
  );

comment on table public.photo_uploads is
  'Construction photos; LINE webhook writes pending rows for bound users';

-- ===== construction reports =====
-- Construction field reports: text and/or linked photo (at least one required in app layer)

create table if not exists public.construction_reports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  author_id uuid not null references public.profiles (id) on delete cascade,
  body text not null default '',
  photo_upload_id uuid references public.photo_uploads (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint construction_reports_has_content check (
    length(trim(body)) > 0 or photo_upload_id is not null
  )
);

create index if not exists construction_reports_site_created_idx
  on public.construction_reports (site_id, created_at desc);

create index if not exists construction_reports_org_created_idx
  on public.construction_reports (organization_id, created_at desc);

alter table public.construction_reports enable row level security;

drop policy if exists "construction_reports_select_org" on public.construction_reports;
create policy "construction_reports_select_org"
  on public.construction_reports for select to authenticated
  using (organization_id = public.current_user_org_id());

drop policy if exists "construction_reports_insert_own" on public.construction_reports;
create policy "construction_reports_insert_own"
  on public.construction_reports for insert to authenticated
  with check (
    organization_id = public.current_user_org_id()
    and author_id = auth.uid()
  );

revoke all on table public.construction_reports from public, anon;
grant select, insert on table public.construction_reports to authenticated;

comment on table public.construction_reports is
  'Field construction reports; text and/or photo_upload_id required';

-- ===== defects + purchase inbound =====
-- Site defects (open → fixed → reinspected → closed) + purchase inbound linkage

create table if not exists public.site_defects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  reported_by uuid not null references public.profiles (id) on delete cascade,
  title text not null,
  detail text not null default '',
  severity text not null default 'normal'
    check (severity in ('normal', 'safety')),
  status text not null default 'open'
    check (status in ('open', 'fixed', 'reinspected', 'closed')),
  fixed_at timestamptz,
  fixed_by uuid references public.profiles (id),
  fixed_note text,
  reinspected_at timestamptz,
  reinspected_by uuid references public.profiles (id),
  reinspect_note text,
  closed_at timestamptz,
  closed_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create index if not exists site_defects_site_status_idx
  on public.site_defects (site_id, status, created_at desc);

alter table public.site_defects enable row level security;

drop policy if exists "site_defects_select_org" on public.site_defects;
create policy "site_defects_select_org"
  on public.site_defects for select to authenticated
  using (organization_id = public.current_user_org_id());

drop policy if exists "site_defects_insert_own" on public.site_defects;
create policy "site_defects_insert_own"
  on public.site_defects for insert to authenticated
  with check (
    organization_id = public.current_user_org_id()
    and reported_by = auth.uid()
  );

drop policy if exists "site_defects_update_org" on public.site_defects;
create policy "site_defects_update_org"
  on public.site_defects for update to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

revoke all on table public.site_defects from public, anon;
grant select, insert, update on table public.site_defects to authenticated;

-- Track inventory inbound against a purchase (idempotent)
alter table public.purchases
  add column if not exists inbound_material_id uuid references public.materials (id),
  add column if not exists inbound_qty numeric(14,4),
  add column if not exists inbound_at timestamptz;

comment on table public.site_defects is
  'Site defects workflow: open → fixed → reinspected → closed; safety severity blocks casual close in app';

-- OPS: sync_operations (offline idempotency)
create table if not exists public.sync_operations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  client_operation_id text not null,
  operation_type text not null,
  request_hash text not null,
  status text not null default 'accepted'
    check (status in ('accepted', 'conflict', 'failed')),
  server_resource_id text,
  error_message text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sync_operations_client_op_unique
    unique (organization_id, user_id, client_operation_id)
);

create index if not exists sync_operations_user_created_idx
  on public.sync_operations (user_id, created_at desc);

create index if not exists sync_operations_org_status_idx
  on public.sync_operations (organization_id, status, created_at desc);

alter table public.sync_operations enable row level security;

drop policy if exists "sync_operations_select_own" on public.sync_operations;
create policy "sync_operations_select_own"
  on public.sync_operations for select to authenticated
  using (
    organization_id = public.current_user_org_id()
    and user_id = auth.uid()
  );

drop policy if exists "sync_operations_insert_own" on public.sync_operations;
create policy "sync_operations_insert_own"
  on public.sync_operations for insert to authenticated
  with check (
    organization_id = public.current_user_org_id()
    and user_id = auth.uid()
  );

drop policy if exists "sync_operations_update_own" on public.sync_operations;
create policy "sync_operations_update_own"
  on public.sync_operations for update to authenticated
  using (
    organization_id = public.current_user_org_id()
    and user_id = auth.uid()
  )
  with check (
    organization_id = public.current_user_org_id()
    and user_id = auth.uid()
  );

revoke all on table public.sync_operations from public, anon;
grant select, insert, update on table public.sync_operations to authenticated;

drop trigger if exists trg_set_org_sync_operations on public.sync_operations;
create trigger trg_set_org_sync_operations
  before insert on public.sync_operations
  for each row execute function public.set_org_id_from_profile();

comment on table public.sync_operations is
  '離線同步冪等：organization+user+client_operation_id 唯一；同鍵不同 hash → conflict';

-- LINE flow drafts + photo batch metadata
create table if not exists public.line_flow_drafts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  line_user_id text not null,
  flow_type text not null
    check (flow_type in ('photo_upload', 'todos')),
  flow_status text not null default 'collecting'
    check (flow_status in (
      'idle', 'collecting', 'awaiting_confirmation', 'processing',
      'completed', 'cancelled', 'paused', 'expired'
    )),
  current_step text,
  draft_payload jsonb not null default '{}'::jsonb,
  last_activity_at timestamptz not null default now(),
  paused_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists line_flow_drafts_one_active_uidx
  on public.line_flow_drafts (line_user_id)
  where flow_status in ('collecting', 'awaiting_confirmation', 'processing', 'paused');

create index if not exists line_flow_drafts_profile_idx
  on public.line_flow_drafts (profile_id, updated_at desc);

create index if not exists line_flow_drafts_org_idx
  on public.line_flow_drafts (organization_id, flow_status);

alter table public.line_flow_drafts enable row level security;

drop policy if exists "line_flow_drafts_select_own" on public.line_flow_drafts;
create policy "line_flow_drafts_select_own"
  on public.line_flow_drafts for select to authenticated
  using (
    organization_id = public.current_user_org_id()
    and profile_id = auth.uid()
  );

revoke all on table public.line_flow_drafts from public, anon;
grant select on table public.line_flow_drafts to authenticated;

alter table public.photo_uploads
  add column if not exists batch_id uuid,
  add column if not exists photo_type text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'photo_uploads_photo_type_check'
  ) then
    alter table public.photo_uploads
      add constraint photo_uploads_photo_type_check
      check (
        photo_type is null
        or photo_type in ('before', 'during', 'after', 'acceptance', 'unclassified')
      );
  end if;
end $$;

create index if not exists photo_uploads_batch_idx
  on public.photo_uploads (batch_id, created_at);

-- LINE phase 2 flow types + service-role org stamp fix
create or replace function public.set_org_id_from_profile()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.organization_id is null then
    new.organization_id := public.current_user_org_id();
  end if;
  if new.organization_id is null then
    raise exception '無法決定組織，請確認 profiles 已建立';
  end if;
  return new;
end;
$$;

alter table public.line_flow_drafts
  drop constraint if exists line_flow_drafts_flow_type_check;

alter table public.line_flow_drafts
  add constraint line_flow_drafts_flow_type_check
  check (flow_type in ('photo_upload', 'todos', 'attendance', 'purchase'));
-- FIN-02: quotation line items (material / labor / other)
-- Header amounts are derived from sum(items); frozen quotes reject item mutations.

do $$
begin
  if not exists (
    select 1 from pg_type t
    join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public' and t.typname = 'quotation_item_kind'
  ) then
    create type public.quotation_item_kind as enum ('material', 'labor', 'other');
  end if;
end $$;

create table if not exists public.quotation_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  quotation_id uuid not null references public.quotations (id) on delete cascade,
  line_no integer not null default 1,
  kind public.quotation_item_kind not null default 'other',
  description text not null,
  qty numeric(12,3) not null default 1,
  unit text not null default '式',
  unit_price numeric(12,2) not null default 0,
  amount numeric(12,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint quotation_items_qty_nonneg check (qty >= 0),
  constraint quotation_items_unit_price_nonneg check (unit_price >= 0),
  constraint quotation_items_amount_nonneg check (amount >= 0),
  constraint quotation_items_line_unique unique (quotation_id, line_no)
);

create index if not exists quotation_items_quote_idx
  on public.quotation_items (quotation_id, line_no);

alter table public.quotation_items enable row level security;

drop policy if exists "quotation_items_org_all" on public.quotation_items;
create policy "quotation_items_org_all"
  on public.quotation_items for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop trigger if exists trg_set_org_quotation_items on public.quotation_items;
create trigger trg_set_org_quotation_items
  before insert on public.quotation_items
  for each row execute function public.set_org_id_from_profile();

create or replace function public.protect_frozen_quotation_items()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  frozen_flag boolean;
begin
  select q.frozen into frozen_flag
  from public.quotations q
  where q.id = coalesce(new.quotation_id, old.quotation_id);

  if coalesce(frozen_flag, false) then
    raise exception 'published quotation items are immutable';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_protect_frozen_quotation_items on public.quotation_items;
create trigger trg_protect_frozen_quotation_items
  before insert or update or delete on public.quotation_items
  for each row execute function public.protect_frozen_quotation_items();

create or replace function public.recalc_quotation_amounts_from_items(p_quote_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  q record;
  items_sum numeric(12,2);
  tax_amt numeric(12,2);
  after_amt numeric(12,2);
  rate numeric(8,4);
begin
  select * into q from public.quotations where id = p_quote_id for update;
  if not found then
    return;
  end if;
  if q.frozen or q.status = 'published' then
    return;
  end if;

  select coalesce(sum(amount), 0) into items_sum
  from public.quotation_items
  where quotation_id = p_quote_id;

  rate := coalesce(q.tax_rate, 0.05);
  if q.tax_mode = 'zero' then
    tax_amt := 0;
    after_amt := round(items_sum::numeric, 2);
    rate := 0;
  elsif q.tax_mode = 'exclusive' then
    tax_amt := round((items_sum * rate)::numeric, 2);
    after_amt := round((items_sum + tax_amt)::numeric, 2);
  else
    -- inclusive: items sum is tax-included total
    after_amt := round(items_sum::numeric, 2);
    tax_amt := round((after_amt - after_amt / (1 + rate))::numeric, 2);
  end if;

  update public.quotations
  set
    amount_before_tax = items_sum,
    tax_amount = tax_amt,
    amount_after_tax = after_amt,
    tax_rate = rate
  where id = p_quote_id
    and frozen = false;
end;
$$;

create or replace function public.trg_recalc_quotation_amounts()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.recalc_quotation_amounts_from_items(
    coalesce(new.quotation_id, old.quotation_id)
  );
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_recalc_quotation_amounts on public.quotation_items;
create trigger trg_recalc_quotation_amounts
  after insert or update or delete on public.quotation_items
  for each row execute function public.trg_recalc_quotation_amounts();

-- Quote cases: case-centric workflow, export versions (immutable snapshots).
-- Avoid enum ADD VALUE + immediate use (55P04): use text workflow_status.

alter table public.quotations
  add column if not exists quote_number text,
  add column if not exists workflow_status text,
  add column if not exists customer_name text,
  add column if not exists site_address text,
  add column if not exists discount numeric(12,2) not null default 0,
  add column if not exists notes text,
  add column if not exists payment_terms text,
  add column if not exists valid_until date,
  add column if not exists current_version integer not null default 0,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists last_exported_at timestamptz;

-- Backfill workflow from legacy status
update public.quotations
set workflow_status = case
  when status::text = 'published' then 'exported'
  when status::text = 'void' then 'cancelled'
  else 'editing'
end
where workflow_status is null;

update public.quotations
set quote_number = 'Q-' || upper(substr(replace(id::text, '-', ''), 1, 8))
where quote_number is null;

update public.quotations q
set customer_name = coalesce(
  q.customer_name,
  (select r.customer_name from public.repair_cases r where r.id = q.repair_case_id),
  (select s.customer_name from public.sites s where s.id = q.project_id),
  ''
)
where q.customer_name is null;

update public.quotations q
set site_address = coalesce(
  q.site_address,
  (select s.address from public.sites s where s.id = q.project_id),
  (select s.address from public.sites s
     join public.repair_cases r on r.site_id = s.id
    where r.id = q.repair_case_id),
  ''
)
where q.site_address is null;

alter table public.quotations
  alter column workflow_status set default 'editing';

alter table public.quotations
  alter column workflow_status set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'quotations_workflow_status_check'
  ) then
    alter table public.quotations
      add constraint quotations_workflow_status_check
      check (
        workflow_status in (
          'editing',
          'exported',
          'sent_to_customer',
          'accepted',
          'rejected',
          'cancelled'
        )
      );
  end if;
end $$;

create unique index if not exists quotations_quote_number_org_uidx
  on public.quotations (organization_id, quote_number);

create index if not exists quotations_org_workflow_idx
  on public.quotations (organization_id, workflow_status, updated_at desc);

-- Immutable export snapshots
create table if not exists public.quotation_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  quotation_id uuid not null references public.quotations (id) on delete cascade,
  version_no integer not null,
  quote_number text not null,
  snapshot jsonb not null,
  exported_at timestamptz not null default now(),
  exported_by uuid references public.profiles (id),
  export_format text not null default 'snapshot'
    check (export_format in ('snapshot', 'pdf', 'csv', 'print')),
  constraint quotation_versions_unique unique (quotation_id, version_no)
);

create index if not exists quotation_versions_quote_idx
  on public.quotation_versions (quotation_id, version_no desc);

alter table public.quotation_versions enable row level security;

drop policy if exists "quotation_versions_org_all" on public.quotation_versions;
create policy "quotation_versions_org_all"
  on public.quotation_versions for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop trigger if exists trg_set_org_quotation_versions on public.quotation_versions;
create trigger trg_set_org_quotation_versions
  before insert on public.quotation_versions
  for each row execute function public.set_org_id_from_profile();

-- Versions are immutable
create or replace function public.protect_quotation_version_immutable()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'quotation versions are immutable';
end;
$$;

drop trigger if exists trg_protect_quotation_version on public.quotation_versions;
create trigger trg_protect_quotation_version
  before update or delete on public.quotation_versions
  for each row execute function public.protect_quotation_version_immutable();

-- Live quote items: block only when accepted / cancelled (not “frozen publish”)
create or replace function public.protect_frozen_quotation_items()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  ws text;
begin
  select coalesce(q.workflow_status, 'editing') into ws
  from public.quotations q
  where q.id = coalesce(new.quotation_id, old.quotation_id);

  if ws in ('accepted', 'cancelled') then
    raise exception 'accepted or cancelled quotation items are immutable';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

-- Touch updated_at on quotation header changes
create or replace function public.touch_quotation_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_touch_quotation_updated_at on public.quotations;
create trigger trg_touch_quotation_updated_at
  before update on public.quotations
  for each row execute function public.touch_quotation_updated_at();

-- Recalc still includes discount on header (subtotal from items − discount + tax)
create or replace function public.recalc_quotation_amounts_from_items(p_quote_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  q record;
  items_sum numeric(12,2);
  discount_amt numeric(12,2);
  taxable numeric(12,2);
  tax_amt numeric(12,2);
  after_amt numeric(12,2);
  rate numeric(8,4);
begin
  select * into q from public.quotations where id = p_quote_id for update;
  if not found then
    return;
  end if;
  if coalesce(q.workflow_status, 'editing') in ('accepted', 'cancelled') then
    return;
  end if;

  select coalesce(sum(amount), 0) into items_sum
  from public.quotation_items
  where quotation_id = p_quote_id;

  discount_amt := coalesce(q.discount, 0);
  if discount_amt < 0 then discount_amt := 0; end if;
  taxable := greatest(items_sum - discount_amt, 0);

  rate := coalesce(q.tax_rate, 0.05);
  if q.tax_mode = 'zero' then
    tax_amt := 0;
    after_amt := round(taxable::numeric, 2);
    rate := 0;
  elsif q.tax_mode = 'exclusive' then
    tax_amt := round((taxable * rate)::numeric, 2);
    after_amt := round((taxable + tax_amt)::numeric, 2);
  else
    after_amt := round(taxable::numeric, 2);
    tax_amt := round((after_amt - after_amt / (1 + rate))::numeric, 2);
  end if;

  update public.quotations
  set
    amount_before_tax = items_sum,
    tax_amount = tax_amt,
    amount_after_tax = after_amt,
    tax_rate = rate,
    updated_at = now()
  where id = p_quote_id;
end;
$$;


-- ===== Quote soft-delete (cases + versions) =====
alter table public.quotations
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references public.profiles (id),
  add column if not exists delete_reason text,
  add column if not exists customer_phone text,
  add column if not exists construction_notes text;

alter table public.quotation_versions
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references public.profiles (id),
  add column if not exists delete_reason text;

create index if not exists quotations_not_deleted_idx
  on public.quotations (organization_id, updated_at desc)
  where deleted_at is null;

create index if not exists quotation_versions_not_deleted_idx
  on public.quotation_versions (quotation_id, version_no desc)
  where deleted_at is null;

create or replace function public.protect_quotation_version_immutable()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'quotation versions cannot be hard-deleted';
  end if;

  if tg_op = 'UPDATE' then
    if new.snapshot is distinct from old.snapshot
      or new.version_no is distinct from old.version_no
      or new.quote_number is distinct from old.quote_number
      or new.quotation_id is distinct from old.quotation_id
      or new.organization_id is distinct from old.organization_id
      or new.exported_at is distinct from old.exported_at
      or new.exported_by is distinct from old.exported_by
      or new.export_format is distinct from old.export_format
    then
      raise exception 'quotation version content is immutable';
    end if;
    return new;
  end if;

  return new;
end;
$$;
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

drop policy if exists "customer_credit_notes_org_all" on public.customer_credit_notes;
create policy "customer_credit_notes_org_all"
  on public.customer_credit_notes for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "customer_refunds_org_all" on public.customer_refunds;
create policy "customer_refunds_org_all"
  on public.customer_refunds for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop trigger if exists trg_set_org_customer_credit_notes on public.customer_credit_notes;
create trigger trg_set_org_customer_credit_notes
  before insert on public.customer_credit_notes
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_customer_refunds on public.customer_refunds;
create trigger trg_set_org_customer_refunds
  before insert on public.customer_refunds
  for each row execute function public.set_org_id_from_profile();

-- ===== FIN-006 case operating costs (from migrations/20261111_case_operating_costs.sql) =====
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

-- ===== CRM-001 customers (from migrations/20261111_crm_customers.sql) =====
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  name text not null,
  phone text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id)
);

create index if not exists customers_org_name_idx
  on public.customers (organization_id, name);

create table if not exists public.customer_contacts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  customer_id uuid not null references public.customers (id) on delete cascade,
  name text not null,
  phone text,
  email text,
  is_primary boolean not null default false,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists customer_contacts_customer_idx
  on public.customer_contacts (customer_id, created_at desc);

create table if not exists public.customer_site_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  customer_id uuid not null references public.customers (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint customer_site_links_unique unique (customer_id, site_id)
);

create index if not exists customer_site_links_site_idx
  on public.customer_site_links (site_id);

alter table public.customers enable row level security;
alter table public.customer_contacts enable row level security;
alter table public.customer_site_links enable row level security;

drop policy if exists "customers_org_all" on public.customers;
create policy "customers_org_all"
  on public.customers for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "customer_contacts_org_all" on public.customer_contacts;
create policy "customer_contacts_org_all"
  on public.customer_contacts for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "customer_site_links_org_all" on public.customer_site_links;
create policy "customer_site_links_org_all"
  on public.customer_site_links for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop trigger if exists trg_set_org_customers on public.customers;
create trigger trg_set_org_customers
  before insert on public.customers
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_customer_contacts on public.customer_contacts;
create trigger trg_set_org_customer_contacts
  before insert on public.customer_contacts
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_customer_site_links on public.customer_site_links;
create trigger trg_set_org_customer_site_links
  before insert on public.customer_site_links
  for each row execute function public.set_org_id_from_profile();


-- ===== REP-001 repair cases / visits (from migrations/20261111_repair_cases_visits.sql) =====
alter table public.repair_cases
  add column if not exists case_number text,
  add column if not exists problem_description text,
  add column if not exists status text,
  add column if not exists customer_id uuid references public.customers (id) on delete set null,
  add column if not exists updated_at timestamptz;

update public.repair_cases
set
  problem_description = coalesce(nullif(problem_description, ''), title, '（未填問題）'),
  status = coalesce(status, 'pending_schedule'),
  case_number = coalesce(
    case_number,
    'RC-' || to_char(created_at, 'YYYYMMDD') || '-' || substr(id::text, 1, 4)
  ),
  updated_at = coalesce(updated_at, created_at)
where true;

alter table public.repair_cases
  alter column problem_description set not null,
  alter column status set default 'pending_schedule',
  alter column customer_name drop not null;

do $$ begin
  alter table public.repair_cases
    add constraint repair_cases_status_check
    check (status in (
      'pending_schedule', 'scheduled', 'in_progress', 'pending_confirm',
      'closed', 'paused', 'cancelled'
    ));
exception when duplicate_object then null;
end $$;

create unique index if not exists repair_cases_org_number_uidx
  on public.repair_cases (organization_id, case_number);

create table if not exists public.repair_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  repair_case_id uuid not null references public.repair_cases (id) on delete cascade,
  assignee_user_id uuid not null references public.profiles (id),
  assignee_name text not null,
  note text,
  assigned_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id)
);

create index if not exists repair_assignments_case_idx
  on public.repair_assignments (repair_case_id, assigned_at desc);

create table if not exists public.repair_visits (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  repair_case_id uuid not null references public.repair_cases (id) on delete cascade,
  visitor_user_id uuid not null references public.profiles (id),
  visitor_name text not null,
  note text,
  visited_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id),
  attendance_created boolean not null default false
    check (attendance_created = false)
);

create index if not exists repair_visits_case_idx
  on public.repair_visits (repair_case_id, visited_at desc);

alter table public.repair_assignments enable row level security;
alter table public.repair_visits enable row level security;

drop policy if exists "repair_assignments_org_all" on public.repair_assignments;
create policy "repair_assignments_org_all"
  on public.repair_assignments for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "repair_visits_org_all" on public.repair_visits;
create policy "repair_visits_org_all"
  on public.repair_visits for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop trigger if exists trg_set_org_repair_assignments on public.repair_assignments;
create trigger trg_set_org_repair_assignments
  before insert on public.repair_assignments
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_repair_visits on public.repair_visits;
create trigger trg_set_org_repair_visits
  before insert on public.repair_visits
  for each row execute function public.set_org_id_from_profile();

-- ===== WAR-001 warranties (from migrations/20261111_warranties.sql) =====
create table if not exists public.warranties (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  title text not null,
  site_id uuid references public.sites (id) on delete set null,
  repair_case_id uuid references public.repair_cases (id) on delete set null,
  starts_on date,
  ends_on date,
  scope_notes text,
  exclusion_notes text,
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id)
);

create index if not exists warranties_org_idx
  on public.warranties (organization_id, created_at desc);

create table if not exists public.warranty_assessments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  repair_case_id uuid not null references public.repair_cases (id) on delete cascade,
  warranty_id uuid references public.warranties (id) on delete set null,
  classification text not null check (classification in (
    'covered', 'partial', 'excluded', 'out_of_period', 'not_warranty'
  )),
  rationale text not null,
  assessed_at timestamptz not null default now(),
  assessed_by uuid not null references public.profiles (id),
  assessed_by_name text not null,
  created_at timestamptz not null default now()
);

create index if not exists warranty_assessments_case_idx
  on public.warranty_assessments (repair_case_id, assessed_at desc);

alter table public.warranties enable row level security;
alter table public.warranty_assessments enable row level security;

drop policy if exists "warranties_org_all" on public.warranties;
create policy "warranties_org_all"
  on public.warranties for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "warranty_assessments_org_all" on public.warranty_assessments;
create policy "warranty_assessments_org_all"
  on public.warranty_assessments for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop trigger if exists trg_set_org_warranties on public.warranties;
create trigger trg_set_org_warranties
  before insert on public.warranties
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_warranty_assessments on public.warranty_assessments;
create trigger trg_set_org_warranty_assessments
  before insert on public.warranty_assessments
  for each row execute function public.set_org_id_from_profile();

-- ===== COM-001 complaints (from migrations/20261111_complaints.sql) =====
create table if not exists public.complaints (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  subject text not null,
  detail text,
  status text not null default 'open' check (status in (
    'open', 'investigating', 'escalated', 'resolved', 'closed'
  )),
  site_id uuid references public.sites (id) on delete set null,
  repair_case_id uuid references public.repair_cases (id) on delete set null,
  customer_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id)
);

create index if not exists complaints_org_idx
  on public.complaints (organization_id, created_at desc);

create table if not exists public.related_repair_cases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  from_repair_case_id uuid not null references public.repair_cases (id) on delete cascade,
  to_repair_case_id uuid not null references public.repair_cases (id) on delete cascade,
  note text,
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id),
  constraint related_repair_cases_distinct check (from_repair_case_id <> to_repair_case_id),
  constraint related_repair_cases_unique unique (from_repair_case_id, to_repair_case_id)
);

create index if not exists related_repair_cases_to_idx
  on public.related_repair_cases (to_repair_case_id);

alter table public.complaints enable row level security;
alter table public.related_repair_cases enable row level security;

drop policy if exists "complaints_org_all" on public.complaints;
create policy "complaints_org_all"
  on public.complaints for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "related_repair_cases_org_all" on public.related_repair_cases;
create policy "related_repair_cases_org_all"
  on public.related_repair_cases for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop trigger if exists trg_set_org_complaints on public.complaints;
create trigger trg_set_org_complaints
  before insert on public.complaints
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_related_repair_cases on public.related_repair_cases;
create trigger trg_set_org_related_repair_cases
  before insert on public.related_repair_cases
  for each row execute function public.set_org_id_from_profile();

-- ===== REP-002 material usages (from migrations/20261111_material_usages.sql) =====
create table if not exists public.material_usages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  material_id uuid not null references public.materials (id),
  material_name text not null,
  qty numeric(12,4) not null check (qty > 0),
  unit_cost numeric(12,4) not null check (unit_cost >= 0),
  total_cost numeric(12,2) not null check (total_cost >= 0),
  repair_case_id uuid references public.repair_cases (id) on delete set null,
  site_id uuid references public.sites (id) on delete set null,
  note text,
  client_operation_id text not null,
  posted_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id),
  constraint material_usages_op_org_uidx unique (organization_id, client_operation_id)
);

create index if not exists material_usages_repair_idx
  on public.material_usages (repair_case_id, posted_at desc);

create index if not exists material_usages_material_idx
  on public.material_usages (material_id, posted_at desc);

alter table public.material_usages enable row level security;

drop policy if exists "material_usages_org_all" on public.material_usages;
create policy "material_usages_org_all"
  on public.material_usages for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop trigger if exists trg_set_org_material_usages on public.material_usages;
create trigger trg_set_org_material_usages
  before insert on public.material_usages
  for each row execute function public.set_org_id_from_profile();

-- ===== INV-002 stock ledger (from migrations/20261111_stock_ledger.sql) =====
-- INV-002: immutable stock ledger, locations, balances, reservations.

create table if not exists public.stock_locations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  kind text not null check (kind in ('warehouse', 'site')),
  name text not null,
  site_id uuid references public.sites (id) on delete set null,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);

create unique index if not exists stock_locations_one_default_uidx
  on public.stock_locations (organization_id)
  where is_default;

create table if not exists public.stock_balances (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  material_id uuid not null references public.materials (id),
  location_id uuid not null references public.stock_locations (id),
  qty numeric(14,4) not null default 0 check (qty >= 0),
  updated_at timestamptz not null default now(),
  constraint stock_balances_mat_loc_uidx unique (organization_id, material_id, location_id)
);

create table if not exists public.stock_reservations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  material_id uuid not null references public.materials (id),
  location_id uuid references public.stock_locations (id) on delete set null,
  qty numeric(14,4) not null check (qty > 0),
  status text not null check (status in ('active', 'released', 'consumed')),
  note text,
  client_operation_id text not null,
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id),
  released_at timestamptz,
  constraint stock_reservations_op_org_uidx unique (organization_id, client_operation_id)
);

create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  movement_type text not null check (
    movement_type in (
      'inbound', 'transfer', 'reserve', 'release', 'usage', 'adjust', 'reversal'
    )
  ),
  material_id uuid not null references public.materials (id),
  material_name text not null,
  qty numeric(14,4) not null check (qty > 0),
  unit_cost numeric(14,4) not null check (unit_cost >= 0),
  from_location_id uuid references public.stock_locations (id) on delete set null,
  to_location_id uuid references public.stock_locations (id) on delete set null,
  reservation_id uuid references public.stock_reservations (id) on delete set null,
  note text,
  client_operation_id text not null,
  posted_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id),
  reversal_of uuid references public.stock_movements (id) on delete set null,
  constraint stock_movements_op_org_uidx unique (organization_id, client_operation_id)
);

create index if not exists stock_movements_material_idx
  on public.stock_movements (material_id, posted_at desc);

create index if not exists stock_reservations_material_idx
  on public.stock_reservations (material_id, status);

alter table public.stock_locations enable row level security;
alter table public.stock_balances enable row level security;
alter table public.stock_reservations enable row level security;
alter table public.stock_movements enable row level security;

drop policy if exists "stock_locations_org_all" on public.stock_locations;
create policy "stock_locations_org_all"
  on public.stock_locations for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "stock_balances_org_all" on public.stock_balances;
create policy "stock_balances_org_all"
  on public.stock_balances for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "stock_reservations_org_all" on public.stock_reservations;
create policy "stock_reservations_org_all"
  on public.stock_reservations for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "stock_movements_org_select" on public.stock_movements;
create policy "stock_movements_org_select"
  on public.stock_movements for select to authenticated
  using (organization_id = public.current_user_org_id());

drop policy if exists "stock_movements_org_insert" on public.stock_movements;
create policy "stock_movements_org_insert"
  on public.stock_movements for insert to authenticated
  with check (organization_id = public.current_user_org_id());

-- Immutable ledger: no update/delete via RLS (no policies for update/delete).

drop trigger if exists trg_set_org_stock_locations on public.stock_locations;
create trigger trg_set_org_stock_locations
  before insert on public.stock_locations
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_stock_balances on public.stock_balances;
create trigger trg_set_org_stock_balances
  before insert on public.stock_balances
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_stock_reservations on public.stock_reservations;
create trigger trg_set_org_stock_reservations
  before insert on public.stock_reservations
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_stock_movements on public.stock_movements;
create trigger trg_set_org_stock_movements
  before insert on public.stock_movements
  for each row execute function public.set_org_id_from_profile();

-- ===== INV-001 material master (from migrations/20261111_material_master.sql) =====
-- INV-001: material SKU, tracking mode, units, serials (org-isolated).

alter table public.materials
  add column if not exists sku text,
  add column if not exists tracking_mode text not null default 'quantity',
  add column if not exists base_unit_code text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'materials_tracking_mode_chk'
  ) then
    alter table public.materials
      add constraint materials_tracking_mode_chk
      check (tracking_mode in ('quantity', 'serial'));
  end if;
end $$;

create unique index if not exists materials_org_sku_uidx
  on public.materials (organization_id, sku)
  where sku is not null;

update public.materials
set base_unit_code = coalesce(base_unit_code, unit)
where base_unit_code is null;

create table if not exists public.material_units (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  material_id uuid not null references public.materials (id) on delete cascade,
  code text not null,
  label text not null,
  factor_to_base numeric(14,6) not null check (factor_to_base > 0),
  is_base boolean not null default false,
  constraint material_units_code_uidx unique (organization_id, material_id, code)
);

create table if not exists public.material_serials (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  material_id uuid not null references public.materials (id),
  serial_number text not null,
  status text not null check (status in ('in_stock', 'issued', 'scrapped')),
  unit_cost numeric(14,4) not null check (unit_cost >= 0),
  location_id uuid references public.stock_locations (id) on delete set null,
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id),
  constraint material_serials_org_serial_uidx unique (organization_id, serial_number)
);

create index if not exists material_serials_material_idx
  on public.material_serials (material_id, status);

alter table public.material_units enable row level security;
alter table public.material_serials enable row level security;

drop policy if exists "material_units_org_all" on public.material_units;
create policy "material_units_org_all"
  on public.material_units for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "material_serials_org_all" on public.material_serials;
create policy "material_serials_org_all"
  on public.material_serials for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop trigger if exists trg_set_org_material_units on public.material_units;
create trigger trg_set_org_material_units
  before insert on public.material_units
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_material_serials on public.material_serials;
create trigger trg_set_org_material_serials
  before insert on public.material_serials
  for each row execute function public.set_org_id_from_profile();

-- ===== PET-001 petty cash (from migrations/20261111_petty_cash.sql) =====
-- PET-001 / REV-05: petty cash accounts, top-up requests, disbursements, ledger.

create table if not exists public.petty_cash_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  custodian_user_id uuid not null references public.profiles (id),
  label text not null,
  balance numeric(14,2) not null default 0 check (balance >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.petty_cash_top_up_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  account_id uuid not null references public.petty_cash_accounts (id),
  amount numeric(14,2) not null check (amount > 0),
  reason text not null,
  status text not null check (
    status in ('pending_approval', 'approved', 'rejected', 'disbursed')
  ),
  requested_by uuid not null references public.profiles (id),
  requested_at timestamptz not null default now(),
  approved_by uuid references public.profiles (id),
  approved_at timestamptz,
  rejected_reason text,
  disbursement_id uuid,
  created_at timestamptz not null default now()
);

create table if not exists public.petty_cash_disbursements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  request_id uuid not null references public.petty_cash_top_up_requests (id),
  account_id uuid not null references public.petty_cash_accounts (id),
  amount numeric(14,2) not null check (amount > 0),
  disbursed_by uuid not null references public.profiles (id),
  disbursed_at timestamptz not null default now(),
  note text,
  constraint petty_cash_disbursements_request_uidx unique (request_id)
);

alter table public.petty_cash_top_up_requests
  drop constraint if exists petty_cash_top_up_requests_disbursement_fk;
alter table public.petty_cash_top_up_requests
  add constraint petty_cash_top_up_requests_disbursement_fk
  foreign key (disbursement_id) references public.petty_cash_disbursements (id);

create table if not exists public.petty_cash_ledger_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  account_id uuid not null references public.petty_cash_accounts (id),
  entry_type text not null check (entry_type in ('top_up', 'expense', 'adjust')),
  amount numeric(14,2) not null,
  balance_after numeric(14,2) not null,
  source_type text not null check (source_type in ('disbursement', 'manual')),
  source_id uuid not null,
  note text,
  posted_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id)
);

create index if not exists petty_cash_requests_status_idx
  on public.petty_cash_top_up_requests (organization_id, status, requested_at desc);

alter table public.petty_cash_accounts enable row level security;
alter table public.petty_cash_top_up_requests enable row level security;
alter table public.petty_cash_disbursements enable row level security;
alter table public.petty_cash_ledger_entries enable row level security;

drop policy if exists "petty_cash_accounts_org_all" on public.petty_cash_accounts;
create policy "petty_cash_accounts_org_all"
  on public.petty_cash_accounts for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "petty_cash_requests_org_all" on public.petty_cash_top_up_requests;
create policy "petty_cash_requests_org_all"
  on public.petty_cash_top_up_requests for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "petty_cash_disbursements_org_all" on public.petty_cash_disbursements;
create policy "petty_cash_disbursements_org_all"
  on public.petty_cash_disbursements for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "petty_cash_ledger_org_all" on public.petty_cash_ledger_entries;
create policy "petty_cash_ledger_org_all"
  on public.petty_cash_ledger_entries for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop trigger if exists trg_set_org_petty_cash_accounts on public.petty_cash_accounts;
create trigger trg_set_org_petty_cash_accounts
  before insert on public.petty_cash_accounts
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_petty_cash_requests on public.petty_cash_top_up_requests;
create trigger trg_set_org_petty_cash_requests
  before insert on public.petty_cash_top_up_requests
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_petty_cash_disbursements on public.petty_cash_disbursements;
create trigger trg_set_org_petty_cash_disbursements
  before insert on public.petty_cash_disbursements
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_petty_cash_ledger on public.petty_cash_ledger_entries;
create trigger trg_set_org_petty_cash_ledger
  before insert on public.petty_cash_ledger_entries
  for each row execute function public.set_org_id_from_profile();

-- ===== SUP-001 suppliers (from migrations/20261111_suppliers.sql) =====
-- SUP-001: suppliers, credit limit, purchase supplier link + paid_at.

create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  name text not null,
  credit_limit numeric(14,2),
  payment_terms_days integer not null default 30 check (payment_terms_days >= 0),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.purchases
  add column if not exists supplier_id uuid references public.suppliers (id) on delete set null,
  add column if not exists paid_at timestamptz;

create index if not exists purchases_supplier_idx
  on public.purchases (supplier_id, status);

alter table public.suppliers enable row level security;

drop policy if exists "suppliers_org_all" on public.suppliers;
create policy "suppliers_org_all"
  on public.suppliers for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop trigger if exists trg_set_org_suppliers on public.suppliers;
create trigger trg_set_org_suppliers
  before insert on public.suppliers
  for each row execute function public.set_org_id_from_profile();

-- ===== V1.0 field finance (from migrations/20261111_v1_field_finance.sql) =====
-- V1.0 field expense / cash receipt reports + audit log.

create table if not exists public.expense_reports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  site_id uuid references public.sites (id),
  site_name text not null,
  location_text text,
  item text not null,
  amount numeric(14,2) not null check (amount > 0),
  note text,
  receipt_photo_path text,
  status text not null check (
    status in ('pending_review', 'confirmed', 'returned', 'cancelled')
  ),
  reported_by uuid not null references public.profiles (id),
  reported_by_name text not null,
  reported_at timestamptz not null default now(),
  reviewed_by uuid references public.profiles (id),
  reviewed_at timestamptz,
  review_note text
);

create table if not exists public.cash_receipt_reports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  site_id uuid references public.sites (id),
  site_name text not null,
  location_text text,
  amount numeric(14,2) not null check (amount > 0),
  source_note text,
  proof_photo_path text,
  status text not null check (
    status in ('pending_confirm', 'confirmed', 'returned', 'cancelled')
  ),
  reported_by uuid not null references public.profiles (id),
  reported_by_name text not null,
  reported_at timestamptz not null default now(),
  confirmed_by uuid references public.profiles (id),
  confirmed_at timestamptz,
  confirm_note text
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  action text not null,
  actor_id uuid not null references public.profiles (id),
  actor_name text not null,
  target_type text not null,
  target_id text not null,
  before_json text,
  after_json text,
  result text not null check (result in ('ok', 'error')),
  message text,
  created_at timestamptz not null default now()
);

alter table public.profiles
  add column if not exists nickname text,
  add column if not exists birth_date date,
  add column if not exists job_title text,
  add column if not exists hired_at date,
  add column if not exists account_status text not null default 'active',
  add column if not exists profile_notes text;

create index if not exists expense_reports_status_idx
  on public.expense_reports (organization_id, status, reported_at desc);
create index if not exists cash_receipt_reports_status_idx
  on public.cash_receipt_reports (organization_id, status, reported_at desc);
create index if not exists audit_logs_created_idx
  on public.audit_logs (organization_id, created_at desc);

alter table public.expense_reports enable row level security;
alter table public.cash_receipt_reports enable row level security;
alter table public.audit_logs enable row level security;

drop policy if exists "expense_reports_org_all" on public.expense_reports;
create policy "expense_reports_org_all"
  on public.expense_reports for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "cash_receipt_reports_org_all" on public.cash_receipt_reports;
create policy "cash_receipt_reports_org_all"
  on public.cash_receipt_reports for all to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "audit_logs_org_select" on public.audit_logs;
create policy "audit_logs_org_select"
  on public.audit_logs for select to authenticated
  using (organization_id = public.current_user_org_id());

drop policy if exists "audit_logs_org_insert" on public.audit_logs;
create policy "audit_logs_org_insert"
  on public.audit_logs for insert to authenticated
  with check (organization_id = public.current_user_org_id());

drop trigger if exists trg_set_org_expense_reports on public.expense_reports;
create trigger trg_set_org_expense_reports
  before insert on public.expense_reports
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_cash_receipt_reports on public.cash_receipt_reports;
create trigger trg_set_org_cash_receipt_reports
  before insert on public.cash_receipt_reports
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_audit_logs on public.audit_logs;
create trigger trg_set_org_audit_logs
  before insert on public.audit_logs
  for each row execute function public.set_org_id_from_profile();


-- Boss-configurable spend limits: daily purchase, emergency caps, petty-cash review threshold.

create table if not exists public.org_spend_settings (
  organization_id uuid primary key references public.organizations (id),
  report_review_threshold_ntd numeric(14,2) not null default 3000
    check (report_review_threshold_ntd >= 0),
  emergency_single_limit_ntd numeric(14,2) not null default 5000
    check (emergency_single_limit_ntd > 0),
  emergency_daily_limit_ntd numeric(14,2) not null default 10000
    check (emergency_daily_limit_ntd > 0),
  daily_purchase_limit_ntd numeric(14,2) not null default 0
    check (daily_purchase_limit_ntd >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  constraint org_spend_settings_emergency_daily_ge_single
    check (emergency_daily_limit_ntd >= emergency_single_limit_ntd)
);

comment on table public.org_spend_settings is
  'Org spend limits: daily purchase, emergency single/daily, report review threshold (petty cash).';
comment on column public.org_spend_settings.report_review_threshold_ntd is
  'Field expense / petty cash amounts at or above this need boss review.';
comment on column public.org_spend_settings.daily_purchase_limit_ntd is
  'Per-person daily purchase sum cap; 0 = unlimited.';

alter table public.org_spend_settings enable row level security;

drop policy if exists "org_spend_settings_org_select" on public.org_spend_settings;
create policy "org_spend_settings_org_select"
  on public.org_spend_settings for select to authenticated
  using (organization_id = public.current_user_org_id());

drop policy if exists "org_spend_settings_boss_write" on public.org_spend_settings;
create policy "org_spend_settings_boss_write"
  on public.org_spend_settings for all to authenticated
  using (
    organization_id = public.current_user_org_id()
    and public.current_user_role() in ('boss', 'owner')
  )
  with check (
    organization_id = public.current_user_org_id()
    and public.current_user_role() in ('boss', 'owner')
  );


-- Employee authorized sites + profile field guards for V1.0.

create table if not exists public.site_members (
  organization_id uuid not null references public.organizations (id),
  site_id uuid not null references public.sites (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  primary key (site_id, user_id)
);

create index if not exists site_members_user_idx
  on public.site_members (organization_id, user_id);

comment on table public.site_members is
  'Employees only see sites they are assigned to; boss/owner/admin see all.';

alter table public.site_members enable row level security;

drop policy if exists "site_members_org_select" on public.site_members;
create policy "site_members_org_select"
  on public.site_members for select to authenticated
  using (organization_id = public.current_user_org_id());

drop policy if exists "site_members_boss_write" on public.site_members;
create policy "site_members_boss_write"
  on public.site_members for all to authenticated
  using (
    organization_id = public.current_user_org_id()
    and public.current_user_role() in ('boss', 'owner', 'admin')
  )
  with check (
    organization_id = public.current_user_org_id()
    and public.current_user_role() in ('boss', 'owner', 'admin')
  );

drop trigger if exists trg_set_org_site_members on public.site_members;
create trigger trg_set_org_site_members
  before insert on public.site_members
  for each row execute function public.set_org_id_from_profile();

-- Boss may update teammate profiles (account_status etc.); privileged role/finance still blocked by trigger.
drop policy if exists "profiles_boss_update" on public.profiles;
create policy "profiles_boss_update"
  on public.profiles for update to authenticated
  using (
    organization_id = public.current_user_org_id()
    and public.current_user_role() in ('boss', 'owner')
  )
  with check (
    organization_id = public.current_user_org_id()
    and public.current_user_role() in ('boss', 'owner')
  );

alter table public.profiles
  drop constraint if exists profiles_account_status_check;
alter table public.profiles
  add constraint profiles_account_status_check
  check (account_status in ('active', 'disabled'));

-- ===== Misc field cash (from migrations/20261111_misc_field_cash.sql) =====
-- Misc field cash (加油／餐飲／臨時支援): site optional + free-text location.

alter table public.expense_reports
  alter column site_id drop not null;

alter table public.cash_receipt_reports
  alter column site_id drop not null;

alter table public.expense_reports
  add column if not exists location_text text;

alter table public.cash_receipt_reports
  add column if not exists location_text text;

comment on column public.expense_reports.location_text is
  'Free-text place for misc spend (fuel/meals/etc.) when site_id is null.';
comment on column public.cash_receipt_reports.location_text is
  'Free-text place for misc receipt when site_id is null.';

-- ===== Site receipt progress (from migrations/20261113_cash_receipt_site_progress.sql) =====
alter table public.cash_receipt_reports
  add column if not exists quotation_id uuid references public.quotations (id) on delete set null;

alter table public.cash_receipt_reports
  add column if not exists received_on date;

alter table public.cash_receipt_reports
  add column if not exists site_sequence_no integer;

comment on column public.cash_receipt_reports.quotation_id is
  'Optional accepted quote link; quote may be linked later. Progress is amount-based.';
comment on column public.cash_receipt_reports.received_on is
  'Calendar date money was received (Taipei day). Defaults to reported_at date.';
comment on column public.cash_receipt_reports.site_sequence_no is
  'Nth confirmed receipt for this site; assigned on confirm; not renumbered.';

update public.cash_receipt_reports
set received_on = (reported_at at time zone 'Asia/Taipei')::date
where received_on is null;

create index if not exists cash_receipt_reports_site_seq_idx
  on public.cash_receipt_reports (organization_id, site_id, site_sequence_no);

create index if not exists cash_receipt_reports_received_on_idx
  on public.cash_receipt_reports (organization_id, received_on desc);

-- FIELD-004: attendance corrections (keep originals; approve → effective_*)
create table if not exists public.attendance_corrections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  attendance_id uuid references public.attendance (id) on delete set null,
  proposed_clock_in_at timestamptz not null,
  proposed_clock_out_at timestamptz,
  proposed_site_id uuid references public.sites (id) on delete set null,
  reason text not null,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  original_clock_in_at timestamptz,
  original_clock_out_at timestamptz,
  original_site_id uuid,
  effective_clock_in_at timestamptz,
  effective_clock_out_at timestamptz,
  effective_site_id uuid,
  reviewed_by uuid references public.profiles (id),
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now(),
  constraint attendance_corrections_reason_len check (length(trim(reason)) >= 2),
  constraint attendance_corrections_times check (
    proposed_clock_out_at is null
    or proposed_clock_out_at >= proposed_clock_in_at
  )
);

create index if not exists attendance_corrections_user_created_idx
  on public.attendance_corrections (user_id, created_at desc);

create index if not exists attendance_corrections_org_status_idx
  on public.attendance_corrections (organization_id, status, created_at desc);

alter table public.attendance_corrections enable row level security;

drop policy if exists "attendance_corrections_select_own_or_approver" on public.attendance_corrections;
create policy "attendance_corrections_select_own_or_approver"
  on public.attendance_corrections for select to authenticated
  using (
    organization_id = public.current_user_org_id()
    and (
      user_id = auth.uid()
      or exists (
        select 1 from public.profiles p
        where p.id = auth.uid()
          and p.organization_id = public.current_user_org_id()
          and p.role::text in ('boss', 'owner', 'admin')
      )
    )
  );

drop policy if exists "attendance_corrections_insert_own" on public.attendance_corrections;
create policy "attendance_corrections_insert_own"
  on public.attendance_corrections for insert to authenticated
  with check (
    organization_id = public.current_user_org_id()
    and user_id = auth.uid()
  );

drop policy if exists "attendance_corrections_update_approver" on public.attendance_corrections;
create policy "attendance_corrections_update_approver"
  on public.attendance_corrections for update to authenticated
  using (
    organization_id = public.current_user_org_id()
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.organization_id = public.current_user_org_id()
        and p.role::text in ('boss', 'owner', 'admin')
    )
  )
  with check (organization_id = public.current_user_org_id());

revoke all on table public.attendance_corrections from public, anon;
grant select, insert, update on table public.attendance_corrections to authenticated;

drop trigger if exists trg_set_org_attendance_corrections on public.attendance_corrections;
create trigger trg_set_org_attendance_corrections
  before insert on public.attendance_corrections
  for each row execute function public.set_org_id_from_profile();

comment on table public.attendance_corrections is
  '補打卡：保留原始出勤列；核准後只寫 effective_* 於本表';

-- ===== daily logs + warranty =====
-- FIELD-006 daily construction logs + warranty reminder support

create table if not exists public.daily_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  log_date date not null,
  status text not null default 'draft'
    check (status in ('draft', 'published')),
  body text not null default '',
  summary jsonb not null default '{}'::jsonb,
  current_version integer not null default 0,
  published_at timestamptz,
  published_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (site_id, log_date)
);

create index if not exists daily_logs_org_date_idx
  on public.daily_logs (organization_id, log_date desc);

create table if not exists public.daily_log_versions (
  id uuid primary key default gen_random_uuid(),
  daily_log_id uuid not null references public.daily_logs (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  version integer not null,
  body text not null,
  summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles (id),
  unique (daily_log_id, version)
);

alter table public.daily_logs enable row level security;
alter table public.daily_log_versions enable row level security;

drop policy if exists "daily_logs_select_org" on public.daily_logs;
create policy "daily_logs_select_org"
  on public.daily_logs for select to authenticated
  using (organization_id = public.current_user_org_id());

drop policy if exists "daily_logs_insert_org" on public.daily_logs;
create policy "daily_logs_insert_org"
  on public.daily_logs for insert to authenticated
  with check (organization_id = public.current_user_org_id());

drop policy if exists "daily_logs_update_org" on public.daily_logs;
create policy "daily_logs_update_org"
  on public.daily_logs for update to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id());

drop policy if exists "daily_log_versions_select_org" on public.daily_log_versions;
create policy "daily_log_versions_select_org"
  on public.daily_log_versions for select to authenticated
  using (organization_id = public.current_user_org_id());

drop policy if exists "daily_log_versions_insert_org" on public.daily_log_versions;
create policy "daily_log_versions_insert_org"
  on public.daily_log_versions for insert to authenticated
  with check (organization_id = public.current_user_org_id());

-- Versions are immutable: no update/delete for authenticated
revoke all on table public.daily_logs from public, anon;
revoke all on table public.daily_log_versions from public, anon;
grant select, insert, update on table public.daily_logs to authenticated;
grant select, insert on table public.daily_log_versions to authenticated;

comment on table public.daily_logs is
  'FIELD-006: one construction log per site per calendar day; draft then publish';
comment on table public.daily_log_versions is
  'Immutable published snapshots of daily_logs';

-- location footprints
-- Location footprints (到點打卡／足跡) + allow LINE flow_type=location

alter table public.line_flow_drafts
  drop constraint if exists line_flow_drafts_flow_type_check;

alter table public.line_flow_drafts
  add constraint line_flow_drafts_flow_type_check
  check (
    flow_type in (
      'photo_upload',
      'todos',
      'attendance',
      'purchase',
      'location'
    )
  );

comment on constraint line_flow_drafts_flow_type_check on public.line_flow_drafts is
  'photo/todos/attendance/purchase + location footprints';

create table if not exists public.location_checkins (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  recorded_at timestamptz not null default now(),
  source text not null default 'manual'
    check (source in ('manual', 'line_location', 'line_site', 'web_gps', 'attendance_site')),
  site_id uuid references public.sites (id) on delete set null,
  label text,
  address text,
  latitude double precision,
  longitude double precision,
  note text,
  attendance_id uuid references public.attendance (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint location_checkins_has_place check (
    site_id is not null
    or (latitude is not null and longitude is not null)
    or (address is not null and length(trim(address)) > 0)
    or (label is not null and length(trim(label)) > 0)
  )
);

create index if not exists location_checkins_user_recorded_idx
  on public.location_checkins (user_id, recorded_at desc);

create index if not exists location_checkins_org_recorded_idx
  on public.location_checkins (organization_id, recorded_at desc);

alter table public.location_checkins enable row level security;

drop policy if exists "location_checkins_select_own_or_boss" on public.location_checkins;
create policy "location_checkins_select_own_or_boss"
  on public.location_checkins for select to authenticated
  using (
    organization_id = public.current_user_org_id()
    and (
      user_id = auth.uid()
      or exists (
        select 1 from public.profiles p
        where p.id = auth.uid()
          and p.organization_id = public.current_user_org_id()
          and p.role::text in ('boss', 'owner', 'admin')
      )
    )
  );

drop policy if exists "location_checkins_insert_own" on public.location_checkins;
create policy "location_checkins_insert_own"
  on public.location_checkins for insert to authenticated
  with check (
    organization_id = public.current_user_org_id()
    and user_id = auth.uid()
  );

drop policy if exists "location_checkins_update_boss" on public.location_checkins;
create policy "location_checkins_update_boss"
  on public.location_checkins for update to authenticated
  using (
    organization_id = public.current_user_org_id()
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.organization_id = public.current_user_org_id()
        and p.role::text in ('boss', 'owner', 'admin')
    )
  )
  with check (organization_id = public.current_user_org_id());

revoke all on table public.location_checkins from public, anon;
grant select, insert, update on table public.location_checkins to authenticated;

drop trigger if exists trg_set_org_location_checkins on public.location_checkins;
create trigger trg_set_org_location_checkins
  before insert on public.location_checkins
  for each row execute function public.set_org_id_from_profile();

comment on table public.location_checkins is
  '到點打卡／足跡：使用者主動紀錄時間與位置；不影響薪資與上下班狀態';

-- Profile column grants + web_gps source (20261111_profile_grants_web_gps.sql)

revoke update on table public.profiles from authenticated, anon;
grant update (
  name,
  email,
  phone,
  line_user_id,
  nickname,
  birth_date,
  job_title,
  hired_at,
  account_status,
  profile_notes
) on table public.profiles to authenticated;

alter table public.location_checkins
  drop constraint if exists location_checkins_source_check;

alter table public.location_checkins
  add constraint location_checkins_source_check
  check (source in ('manual', 'line_location', 'line_site', 'web_gps', 'attendance_site'));

-- Keep create-table source list in sync for fresh installs
alter table public.location_checkins
  alter column source set default 'manual';

-- ===== Employee advances (from migrations/20261111_employee_advances.sql) =====
-- Employee advances (代墊): personal pay first, boss batch-settles into expense_reports.

create table if not exists public.employee_advances (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null references public.profiles (id) on delete cascade,
  employee_name text not null,
  site_id uuid references public.sites (id) on delete set null,
  site_name text not null default '雜項（無工地）',
  location_text text,
  item text not null,
  amount numeric(14,2) not null check (amount > 0),
  note text,
  receipt_photo_path text,
  status text not null default 'open'
    check (status in ('open', 'settled', 'cancelled')),
  reported_at timestamptz not null default now(),
  settled_at timestamptz,
  settled_by uuid references public.profiles (id),
  expense_report_id uuid references public.expense_reports (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists employee_advances_org_status_idx
  on public.employee_advances (organization_id, status, reported_at desc);

create index if not exists employee_advances_employee_idx
  on public.employee_advances (employee_id, reported_at desc);

alter table public.employee_advances enable row level security;

drop policy if exists "employee_advances_select_own_or_boss" on public.employee_advances;
create policy "employee_advances_select_own_or_boss"
  on public.employee_advances for select to authenticated
  using (
    organization_id = public.current_user_org_id()
    and (
      employee_id = auth.uid()
      or public.current_user_role() in ('boss', 'owner')
    )
  );

drop policy if exists "employee_advances_insert_own" on public.employee_advances;
create policy "employee_advances_insert_own"
  on public.employee_advances for insert to authenticated
  with check (
    organization_id = public.current_user_org_id()
    and employee_id = auth.uid()
  );

drop policy if exists "employee_advances_update_boss" on public.employee_advances;
create policy "employee_advances_update_boss"
  on public.employee_advances for update to authenticated
  using (
    organization_id = public.current_user_org_id()
    and (
      public.current_user_role() in ('boss', 'owner')
      or (employee_id = auth.uid() and status = 'open')
    )
  )
  with check (organization_id = public.current_user_org_id());

revoke all on table public.employee_advances from public, anon;
grant select, insert, update on table public.employee_advances to authenticated;

drop trigger if exists trg_set_org_employee_advances on public.employee_advances;
create trigger trg_set_org_employee_advances
  before insert on public.employee_advances
  for each row execute function public.set_org_id_from_profile();

comment on table public.employee_advances is
  '員工代墊：登記後由老闆批量核銷成 expense_reports（confirmed）';

-- ===== Salary module (from migrations/20261111_salary_module.sql) =====
-- Salary module V1: per-employee pay settings + line items with confirm/pay flow.

create table if not exists public.employee_pay_settings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  pay_type text not null check (pay_type in ('monthly', 'daily', 'hourly')),
  base_amount numeric(14,0) not null default 0 check (base_amount >= 0),
  effective_from date not null,
  note text,
  updated_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists employee_pay_settings_user_from_uidx
  on public.employee_pay_settings (organization_id, user_id, effective_from);

create index if not exists employee_pay_settings_user_idx
  on public.employee_pay_settings (user_id, effective_from desc);

create table if not exists public.salary_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  user_name text not null,
  period_year int not null check (period_year between 2000 and 2100),
  period_month int not null check (period_month between 1 and 12),
  entry_date date not null,
  category text not null check (
    category in (
      'base',
      'overtime',
      'sales_bonus',
      'case_bonus',
      'other_bonus',
      'deduction',
      'adjustment'
    )
  ),
  amount numeric(14,0) not null check (amount <> 0),
  title text not null,
  note text,
  site_id uuid references public.sites (id) on delete set null,
  site_name text,
  status text not null default 'pending'
    check (status in ('draft', 'pending', 'confirmed', 'paid', 'cancelled')),
  created_by uuid not null references public.profiles (id),
  confirmed_by uuid references public.profiles (id),
  confirmed_at timestamptz,
  paid_by uuid references public.profiles (id),
  paid_at timestamptz,
  cancelled_by uuid references public.profiles (id),
  cancelled_at timestamptz,
  cancel_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists salary_entries_user_period_idx
  on public.salary_entries (organization_id, user_id, period_year, period_month, status);

create index if not exists salary_entries_period_idx
  on public.salary_entries (organization_id, period_year, period_month, status);

-- Immutable correction log when changing confirmed/paid amounts.
create table if not exists public.salary_entry_corrections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  salary_entry_id uuid not null references public.salary_entries (id) on delete cascade,
  before_json text not null,
  after_json text not null,
  reason text not null,
  corrected_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now()
);

create index if not exists salary_entry_corrections_entry_idx
  on public.salary_entry_corrections (salary_entry_id, created_at desc);

alter table public.employee_pay_settings enable row level security;
alter table public.salary_entries enable row level security;
alter table public.salary_entry_corrections enable row level security;

drop policy if exists "pay_settings_select_own_or_boss" on public.employee_pay_settings;
create policy "pay_settings_select_own_or_boss"
  on public.employee_pay_settings for select to authenticated
  using (
    organization_id = public.current_user_org_id()
    and (
      user_id = auth.uid()
      or public.current_user_role() = 'boss'
    )
  );

drop policy if exists "pay_settings_boss_write" on public.employee_pay_settings;
create policy "pay_settings_boss_write"
  on public.employee_pay_settings for all to authenticated
  using (
    organization_id = public.current_user_org_id()
    and public.current_user_role() = 'boss'
  )
  with check (
    organization_id = public.current_user_org_id()
    and public.current_user_role() = 'boss'
  );

drop policy if exists "salary_entries_select_own_or_boss" on public.salary_entries;
create policy "salary_entries_select_own_or_boss"
  on public.salary_entries for select to authenticated
  using (
    organization_id = public.current_user_org_id()
    and (
      user_id = auth.uid()
      or public.current_user_role() = 'boss'
    )
  );

drop policy if exists "salary_entries_boss_write" on public.salary_entries;
create policy "salary_entries_boss_write"
  on public.salary_entries for all to authenticated
  using (
    organization_id = public.current_user_org_id()
    and public.current_user_role() = 'boss'
  )
  with check (
    organization_id = public.current_user_org_id()
    and public.current_user_role() = 'boss'
  );

drop policy if exists "salary_corrections_select_own_or_boss" on public.salary_entry_corrections;
create policy "salary_corrections_select_own_or_boss"
  on public.salary_entry_corrections for select to authenticated
  using (
    organization_id = public.current_user_org_id()
    and (
      public.current_user_role() = 'boss'
      or exists (
        select 1 from public.salary_entries e
        where e.id = salary_entry_id and e.user_id = auth.uid()
      )
    )
  );

drop policy if exists "salary_corrections_boss_insert" on public.salary_entry_corrections;
create policy "salary_corrections_boss_insert"
  on public.salary_entry_corrections for insert to authenticated
  with check (
    organization_id = public.current_user_org_id()
    and public.current_user_role() = 'boss'
  );

revoke all on table public.employee_pay_settings from public, anon;
revoke all on table public.salary_entries from public, anon;
revoke all on table public.salary_entry_corrections from public, anon;
grant select, insert, update, delete on table public.employee_pay_settings to authenticated;
grant select, insert, update on table public.salary_entries to authenticated;
grant select, insert on table public.salary_entry_corrections to authenticated;

drop trigger if exists trg_set_org_employee_pay_settings on public.employee_pay_settings;
create trigger trg_set_org_employee_pay_settings
  before insert on public.employee_pay_settings
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_salary_entries on public.salary_entries;
create trigger trg_set_org_salary_entries
  before insert on public.salary_entries
  for each row execute function public.set_org_id_from_profile();

drop trigger if exists trg_set_org_salary_entry_corrections on public.salary_entry_corrections;
create trigger trg_set_org_salary_entry_corrections
  before insert on public.salary_entry_corrections
  for each row execute function public.set_org_id_from_profile();

comment on table public.employee_pay_settings is
  '員工薪資設定：月薪／日薪／時薪基準；變更僅影響生效日之後';
comment on table public.salary_entries is
  '薪資明細項目：老闆登錄／確認／支付；員工僅可讀自己的資料';
comment on table public.salary_entry_corrections is
  '已確認薪資更正紀錄：保留操作者、時間與原因，不可默默覆寫';

-- ===== Photo delete policies (from migrations/20261111_photo_delete_and_storage.sql) =====
-- Allow org members to hard-delete construction photos (row + storage object).

grant delete on table public.photo_uploads to authenticated;

drop policy if exists "photo_uploads_delete_org" on public.photo_uploads;
create policy "photo_uploads_delete_org"
  on public.photo_uploads for delete to authenticated
  using (organization_id = public.current_user_org_id());

drop policy if exists "site_photos_delete_org" on storage.objects;
create policy "site_photos_delete_org"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'site-photos'
    and (storage.foldername(name))[1] = public.current_user_org_id()::text
  );


-- ===== 20261112_must_change_password =====
-- First-login password change + phone login_id support.

alter table public.profiles
  add column if not exists must_change_password boolean not null default false;

comment on column public.profiles.must_change_password is
  'True when admin created the account with default phone password; cleared after first password change.';

-- Allow phone digits (8–15) or letter-started custom ids.
do $$
begin
  alter table public.profiles
    drop constraint if exists profiles_login_id_format;
exception when undefined_object then
  null;
end $$;

alter table public.profiles
  add constraint profiles_login_id_format
  check (
    login_id is null
    or login_id ~ '^[a-z][a-z0-9._-]{2,31}$'
    or login_id ~ '^[0-9]{8,15}$'
  );

create or replace function public.mark_password_changed()
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.profiles;
begin
  if v_uid is null then
    raise exception '尚未登入';
  end if;
  perform set_config('app.allow_privileged_profile_update', 'on', true);
  update public.profiles
    set must_change_password = false
  where id = v_uid
  returning * into v_row;
  if not found then
    raise exception '找不到個人資料';
  end if;
  return v_row;
end;
$$;

revoke all on function public.mark_password_changed() from public;
grant execute on function public.mark_password_changed() to authenticated;

-- Include must_change_password / login_id in privileged column guard.
create or replace function public.protect_profile_privileged_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if current_setting('app.allow_privileged_profile_update', true) = 'on' then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.organization_id is distinct from old.organization_id
     or new.role is distinct from old.role
     or new.finance_authorized is distinct from old.finance_authorized
     or new.access_template is distinct from old.access_template
     or new.role_group_name is distinct from old.role_group_name
     or new.role_group_id is distinct from old.role_group_id
     or new.features is distinct from old.features
     or new.permission_overrides is distinct from old.permission_overrides
     or new.login_id is distinct from old.login_id
     or new.must_change_password is distinct from old.must_change_password then
    raise exception 'privileged profile fields cannot be changed by clients';
  end if;
  return new;
end;
$$;

notify pgrst, 'reload schema';

-- ===== 20261124_attendance_same_day_auto_close =====
-- Attendance shifts are limited to their clock-in calendar day in Asia/Taipei.
-- Open shifts are closed at 23:59:59 and a cron job handles the midnight rollover.

create or replace function public.attendance_day_end(p_clock_in_at timestamptz)
returns timestamptz
language sql
immutable
strict
set search_path = public
as $$
  select (
    (
      (p_clock_in_at at time zone 'Asia/Taipei')::date
      + interval '1 day'
      - interval '1 second'
    ) at time zone 'Asia/Taipei'
  )
$$;

revoke all on function public.attendance_day_end(timestamptz) from public;
grant execute on function public.attendance_day_end(timestamptz)
  to authenticated, service_role;

create or replace function public.enforce_attendance_same_day()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_day_end timestamptz := public.attendance_day_end(new.clock_in_at);
begin
  if new.clock_out_at is not null and new.clock_out_at > v_day_end then
    new.clock_out_at := v_day_end;
  end if;

  if new.status = 'clocked_in'
     and (new.clock_in_at at time zone 'Asia/Taipei')::date
         < (now() at time zone 'Asia/Taipei')::date then
    new.status := 'clocked_out';
    new.clock_out_at := v_day_end;
    new.note := trim(coalesce(new.note, '') || ' [跨日自動下班]');
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_attendance_same_day() from public;

drop trigger if exists trg_attendance_same_day on public.attendance;
create trigger trg_attendance_same_day
  before insert or update of status, clock_in_at, clock_out_at
  on public.attendance
  for each row execute function public.enforce_attendance_same_day();

update public.attendance
set status = 'clocked_out',
    clock_out_at = public.attendance_day_end(clock_in_at),
    note = case
      when status = 'clocked_in'
        then trim(coalesce(note, '') || ' [跨日自動下班]')
      else note
    end
where (
    status = 'clocked_in'
    and (clock_in_at at time zone 'Asia/Taipei')::date
        < (now() at time zone 'Asia/Taipei')::date
  )
  or clock_out_at > public.attendance_day_end(clock_in_at);

alter table public.attendance
  drop constraint if exists attendance_same_day_check;

alter table public.attendance
  add constraint attendance_same_day_check
  check (
    clock_out_at is null
    or clock_out_at <= public.attendance_day_end(clock_in_at)
  );

create or replace function public.auto_close_my_expired_attendance()
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_closed integer := 0;
begin
  if (select auth.uid()) is null then
    raise exception 'authentication required';
  end if;

  update public.attendance
  set status = 'clocked_out',
      clock_out_at = public.attendance_day_end(clock_in_at),
      note = trim(coalesce(note, '') || ' [跨日自動下班]')
  where status = 'clocked_in'
    and (clock_in_at at time zone 'Asia/Taipei')::date
        < (now() at time zone 'Asia/Taipei')::date
    and user_id = (select auth.uid());

  get diagnostics v_closed = row_count;
  return v_closed;
end;
$$;

revoke all on function public.auto_close_my_expired_attendance() from public;
grant execute on function public.auto_close_my_expired_attendance()
  to authenticated;

comment on function public.auto_close_my_expired_attendance() is
  'Close the signed-in user stale shift at 23:59:59 of its Taipei clock-in day.';

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.auto_close_expired_attendance()
returns integer
language plpgsql
security invoker
set search_path = public, private
as $$
declare
  v_closed integer := 0;
begin
  update public.attendance
  set status = 'clocked_out',
      clock_out_at = public.attendance_day_end(clock_in_at),
      note = trim(coalesce(note, '') || ' [跨日自動下班]')
  where status = 'clocked_in'
    and (clock_in_at at time zone 'Asia/Taipei')::date
        < (now() at time zone 'Asia/Taipei')::date;

  get diagnostics v_closed = row_count;
  return v_closed;
end;
$$;

revoke all on function private.auto_close_expired_attendance() from public;

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

do $$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id
  from cron.job
  where jobname = 'attendance-auto-close-taipei';

  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;

  perform cron.schedule(
    'attendance-auto-close-taipei',
    '0 16 * * *',
    'select private.auto_close_expired_attendance();'
  );
end;
$$;

notify pgrst, 'reload schema';


-- ===== 20261112_admin_delete_member =====
-- Admin purge/delete member profile (account managers). Name confirmation required.

create or replace function public.admin_purge_member_profile(
  p_target_id uuid,
  p_confirm_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_actor public.profiles%rowtype;
  v_target public.profiles%rowtype;
  v_confirm text := trim(coalesce(p_confirm_name, ''));
  v_features jsonb;
  v_overrides jsonb;
  v_allowed boolean := false;
  v_mode text;
begin
  if v_uid is null then
    raise exception '尚未登入';
  end if;
  if p_target_id is null then
    raise exception '缺少目標帳號';
  end if;
  if v_confirm = '' then
    raise exception '請填寫被刪除者姓名以確認';
  end if;

  select * into v_actor from public.profiles where id = v_uid;
  if not found then
    raise exception '找不到管理者資料';
  end if;

  v_features := coalesce(v_actor.features, '{}'::jsonb);
  v_overrides := coalesce(v_actor.permission_overrides, '{}'::jsonb);
  if v_actor.role::text in ('boss', 'owner') then
    v_allowed := true;
  elsif (v_overrides ? 'account') and (v_overrides->>'account')::boolean is true then
    v_allowed := true;
  elsif (v_overrides ? 'account') and (v_overrides->>'account')::boolean is false then
    v_allowed := false;
  elsif (v_features ? 'account') and (v_features->>'account')::boolean is true then
    v_allowed := true;
  end if;
  if not v_allowed then
    raise exception '無權使用帳號管理';
  end if;

  select * into v_target from public.profiles where id = p_target_id;
  if not found then
    raise exception '找不到要刪除的帳號';
  end if;
  if v_target.organization_id is distinct from v_actor.organization_id then
    raise exception '不可刪除其他公司的帳號';
  end if;
  if v_target.id = v_actor.id then
    raise exception '不可刪除自己的帳號';
  end if;
  if v_target.role::text in ('boss', 'owner') then
    raise exception '不可刪除老闆帳號';
  end if;
  if v_confirm is distinct from trim(v_target.name) then
    raise exception '姓名不符，請輸入被刪除者正確姓名';
  end if;

  perform set_config('app.allow_privileged_profile_update', 'on', true);

  begin
    delete from public.profiles where id = v_target.id;
    v_mode := 'hard';
  exception when foreign_key_violation then
    update public.profiles
      set
        account_status = 'disabled',
        login_id = null,
        line_user_id = null,
        phone = null,
        email = null,
        must_change_password = false,
        finance_authorized = false,
        access_template = 'member',
        role_group_id = null,
        role_group_name = null,
        features = '{}'::jsonb,
        permission_overrides = '{}'::jsonb,
        profile_notes = coalesce(profile_notes || E'\n', '') ||
          ('[已刪除帳號 ' || to_char(now() at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI') || ']')
    where id = v_target.id;
    v_mode := 'soft';
  end;

  insert into public.audit_logs (
    organization_id, action, actor_id, actor_name,
    target_type, target_id, before_json, after_json, result, message
  ) values (
    v_actor.organization_id,
    'account.delete',
    v_actor.id,
    v_actor.name,
    'profile',
    v_target.id::text,
    jsonb_build_object(
      'id', v_target.id,
      'name', v_target.name,
      'login_id', v_target.login_id,
      'phone', v_target.phone,
      'role', v_target.role::text
    )::text,
    jsonb_build_object('mode', v_mode)::text,
    'ok',
    case when v_mode = 'hard'
      then '已刪除帳號 ' || v_target.name
      else '已停用並清除登入資料（仍有歷史紀錄關聯）：' || v_target.name
    end
  );

  return jsonb_build_object(
    'ok', true,
    'mode', v_mode,
    'id', v_target.id,
    'name', v_target.name
  );
end;
$$;

revoke all on function public.admin_purge_member_profile(uuid, text) from public;
grant execute on function public.admin_purge_member_profile(uuid, text) to authenticated;

notify pgrst, 'reload schema';


-- ===== 20261112_fix_delete_owner_enum =====
-- Fix admin_purge_member_profile: user_role enum is only boss|employee.
-- Comparing role in ('boss','owner') casts 'owner' to the enum and fails.

create or replace function public.admin_purge_member_profile(
  p_target_id uuid,
  p_confirm_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_actor public.profiles%rowtype;
  v_target public.profiles%rowtype;
  v_confirm text := trim(coalesce(p_confirm_name, ''));
  v_features jsonb;
  v_overrides jsonb;
  v_allowed boolean := false;
  v_mode text;
begin
  if v_uid is null then
    raise exception '尚未登入';
  end if;
  if p_target_id is null then
    raise exception '缺少目標帳號';
  end if;
  if v_confirm = '' then
    raise exception '請填寫被刪除者姓名以確認';
  end if;

  select * into v_actor from public.profiles where id = v_uid;
  if not found then
    raise exception '找不到管理者資料';
  end if;

  v_features := coalesce(v_actor.features, '{}'::jsonb);
  v_overrides := coalesce(v_actor.permission_overrides, '{}'::jsonb);
  if v_actor.role::text in ('boss', 'owner') then
    v_allowed := true;
  elsif (v_overrides ? 'account') and (v_overrides->>'account')::boolean is true then
    v_allowed := true;
  elsif (v_overrides ? 'account') and (v_overrides->>'account')::boolean is false then
    v_allowed := false;
  elsif (v_features ? 'account') and (v_features->>'account')::boolean is true then
    v_allowed := true;
  end if;
  if not v_allowed then
    raise exception '無權使用帳號管理';
  end if;

  select * into v_target from public.profiles where id = p_target_id;
  if not found then
    raise exception '找不到要刪除的帳號';
  end if;
  if v_target.organization_id is distinct from v_actor.organization_id then
    raise exception '不可刪除其他公司的帳號';
  end if;
  if v_target.id = v_actor.id then
    raise exception '不可刪除自己的帳號';
  end if;
  if v_target.role::text in ('boss', 'owner') then
    raise exception '不可刪除老闆帳號';
  end if;
  if v_confirm is distinct from trim(v_target.name) then
    raise exception '姓名不符，請輸入被刪除者正確姓名';
  end if;

  perform set_config('app.allow_privileged_profile_update', 'on', true);

  begin
    delete from public.profiles where id = v_target.id;
    v_mode := 'hard';
  exception when foreign_key_violation then
    update public.profiles
      set
        account_status = 'disabled',
        login_id = null,
        line_user_id = null,
        phone = null,
        email = null,
        must_change_password = false,
        finance_authorized = false,
        access_template = 'member',
        role_group_id = null,
        role_group_name = null,
        features = '{}'::jsonb,
        permission_overrides = '{}'::jsonb,
        profile_notes = coalesce(profile_notes || E'\n', '') ||
          ('[已刪除帳號 ' || to_char(now() at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI') || ']')
    where id = v_target.id;
    v_mode := 'soft';
  end;

  insert into public.audit_logs (
    organization_id, action, actor_id, actor_name,
    target_type, target_id, before_json, after_json, result, message
  ) values (
    v_actor.organization_id,
    'account.delete',
    v_actor.id,
    v_actor.name,
    'profile',
    v_target.id::text,
    jsonb_build_object(
      'id', v_target.id,
      'name', v_target.name,
      'login_id', v_target.login_id,
      'phone', v_target.phone,
      'role', v_target.role::text
    )::text,
    jsonb_build_object('mode', v_mode)::text,
    'ok',
    case when v_mode = 'hard'
      then '已刪除帳號 ' || v_target.name
      else '已停用並清除登入資料（仍有歷史紀錄關聯）：' || v_target.name
    end
  );

  return jsonb_build_object(
    'ok', true,
    'mode', v_mode,
    'id', v_target.id,
    'name', v_target.name
  );
end;
$$;

revoke all on function public.admin_purge_member_profile(uuid, text) from public;
grant execute on function public.admin_purge_member_profile(uuid, text) to authenticated;

notify pgrst, 'reload schema';


-- ===== 20261112_soft_delete_rename_and_hide =====
-- Soft-deleted accounts: rename for clarity; keep history FKs.
-- Also refresh admin_purge_member_profile soft-delete naming.

create or replace function public.admin_purge_member_profile(
  p_target_id uuid,
  p_confirm_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_actor public.profiles%rowtype;
  v_target public.profiles%rowtype;
  v_confirm text := trim(coalesce(p_confirm_name, ''));
  v_features jsonb;
  v_overrides jsonb;
  v_allowed boolean := false;
  v_mode text;
  v_deleted_name text;
begin
  if v_uid is null then
    raise exception '尚未登入';
  end if;
  if p_target_id is null then
    raise exception '缺少目標帳號';
  end if;
  if v_confirm = '' then
    raise exception '請填寫被刪除者姓名以確認';
  end if;

  select * into v_actor from public.profiles where id = v_uid;
  if not found then
    raise exception '找不到管理者資料';
  end if;

  v_features := coalesce(v_actor.features, '{}'::jsonb);
  v_overrides := coalesce(v_actor.permission_overrides, '{}'::jsonb);
  if v_actor.role::text in ('boss', 'owner') then
    v_allowed := true;
  elsif (v_overrides ? 'account') and (v_overrides->>'account')::boolean is true then
    v_allowed := true;
  elsif (v_overrides ? 'account') and (v_overrides->>'account')::boolean is false then
    v_allowed := false;
  elsif (v_features ? 'account') and (v_features->>'account')::boolean is true then
    v_allowed := true;
  end if;
  if not v_allowed then
    raise exception '無權使用帳號管理';
  end if;

  select * into v_target from public.profiles where id = p_target_id;
  if not found then
    raise exception '找不到要刪除的帳號';
  end if;
  if v_target.organization_id is distinct from v_actor.organization_id then
    raise exception '不可刪除其他公司的帳號';
  end if;
  if v_target.id = v_actor.id then
    raise exception '不可刪除自己的帳號';
  end if;
  if v_target.role::text in ('boss', 'owner') then
    raise exception '不可刪除老闆帳號';
  end if;
  if v_confirm is distinct from trim(v_target.name) then
    raise exception '姓名不符，請輸入被刪除者正確姓名';
  end if;

  perform set_config('app.allow_privileged_profile_update', 'on', true);

  begin
    delete from public.profiles where id = v_target.id;
    v_mode := 'hard';
  exception when foreign_key_violation then
    v_deleted_name := trim(v_target.name);
    if v_deleted_name not like '%（已刪除）' then
      v_deleted_name := v_deleted_name || '（已刪除）';
    end if;
    update public.profiles
      set
        name = v_deleted_name,
        account_status = 'disabled',
        login_id = null,
        line_user_id = null,
        phone = null,
        email = null,
        must_change_password = false,
        finance_authorized = false,
        access_template = 'member',
        role_group_id = null,
        role_group_name = null,
        features = '{}'::jsonb,
        permission_overrides = '{}'::jsonb,
        profile_notes = coalesce(profile_notes || E'\n', '') ||
          ('[已刪除帳號 ' || to_char(now() at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI') || ']')
    where id = v_target.id;
    v_mode := 'soft';
  end;

  insert into public.audit_logs (
    organization_id, action, actor_id, actor_name,
    target_type, target_id, before_json, after_json, result, message
  ) values (
    v_actor.organization_id,
    'account.delete',
    v_actor.id,
    v_actor.name,
    'profile',
    v_target.id::text,
    jsonb_build_object(
      'id', v_target.id,
      'name', v_target.name,
      'login_id', v_target.login_id,
      'phone', v_target.phone,
      'role', v_target.role::text
    )::text,
    jsonb_build_object('mode', v_mode)::text,
    'ok',
    case when v_mode = 'hard'
      then '已刪除帳號 ' || v_target.name
      else '已停用並清除登入資料（仍有歷史紀錄關聯）：' || v_target.name
    end
  );

  return jsonb_build_object(
    'ok', true,
    'mode', v_mode,
    'id', v_target.id,
    'name', v_target.name
  );
end;
$$;

revoke all on function public.admin_purge_member_profile(uuid, text) from public;
grant execute on function public.admin_purge_member_profile(uuid, text) to authenticated;

-- One-time: rename existing soft-deleted shells so they don't look like live teammates.
update public.profiles
set name = name || '（已刪除）'
where account_status = 'disabled'
  and login_id is null
  and phone is null
  and coalesce(email, '') = ''
  and name not like '%（已刪除）';

notify pgrst, 'reload schema';

-- ===== 20261112_purge_force_clockout_hide =====
-- On account purge: force clock-out, remove site memberships, then soft/hard delete.
-- Also clean existing soft-deleted shells so they vanish from live UI.

create or replace function public.admin_purge_member_profile(
  p_target_id uuid,
  p_confirm_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_actor public.profiles%rowtype;
  v_target public.profiles%rowtype;
  v_confirm text := trim(coalesce(p_confirm_name, ''));
  v_features jsonb;
  v_overrides jsonb;
  v_allowed boolean := false;
  v_mode text;
  v_deleted_name text;
  v_forced_out int := 0;
  v_sites_cleared int := 0;
begin
  if v_uid is null then
    raise exception '尚未登入';
  end if;
  if p_target_id is null then
    raise exception '缺少目標帳號';
  end if;
  if v_confirm = '' then
    raise exception '請填寫被刪除者姓名以確認';
  end if;

  select * into v_actor from public.profiles where id = v_uid;
  if not found then
    raise exception '找不到管理者資料';
  end if;

  v_features := coalesce(v_actor.features, '{}'::jsonb);
  v_overrides := coalesce(v_actor.permission_overrides, '{}'::jsonb);
  if v_actor.role::text in ('boss', 'owner') then
    v_allowed := true;
  elsif (v_overrides ? 'account') and (v_overrides->>'account')::boolean is true then
    v_allowed := true;
  elsif (v_overrides ? 'account') and (v_overrides->>'account')::boolean is false then
    v_allowed := false;
  elsif (v_features ? 'account') and (v_features->>'account')::boolean is true then
    v_allowed := true;
  end if;
  if not v_allowed then
    raise exception '無權使用帳號管理';
  end if;

  select * into v_target from public.profiles where id = p_target_id;
  if not found then
    raise exception '找不到要刪除的帳號';
  end if;
  if v_target.organization_id is distinct from v_actor.organization_id then
    raise exception '不可刪除其他公司的帳號';
  end if;
  if v_target.id = v_actor.id then
    raise exception '不可刪除自己的帳號';
  end if;
  if v_target.role::text in ('boss', 'owner') then
    raise exception '不可刪除老闆帳號';
  end if;
  if v_confirm is distinct from trim(v_target.name) then
    raise exception '姓名不符，請輸入被刪除者正確姓名';
  end if;

  -- Force clock-out any open shift so they never stay 「上班中」.
  update public.attendance
    set
      status = 'clocked_out',
      clock_out_at = coalesce(clock_out_at, now()),
      note = trim(coalesce(note, '') || ' [刪除帳號強制下班]')
    where user_id = v_target.id
      and status = 'clocked_in';
  get diagnostics v_forced_out = row_count;

  -- Remove live site memberships (history tables keep FKs separately).
  delete from public.site_members where user_id = v_target.id;
  get diagnostics v_sites_cleared = row_count;

  perform set_config('app.allow_privileged_profile_update', 'on', true);

  begin
    delete from public.profiles where id = v_target.id;
    v_mode := 'hard';
  exception when foreign_key_violation then
    v_deleted_name := trim(v_target.name);
    if v_deleted_name not like '%（已刪除）' then
      v_deleted_name := v_deleted_name || '（已刪除）';
    end if;
    update public.profiles
      set
        name = v_deleted_name,
        account_status = 'disabled',
        login_id = null,
        line_user_id = null,
        phone = null,
        email = null,
        must_change_password = false,
        finance_authorized = false,
        access_template = 'member',
        role_group_id = null,
        role_group_name = null,
        features = '{}'::jsonb,
        permission_overrides = '{}'::jsonb,
        profile_notes = coalesce(profile_notes || E'\n', '') ||
          ('[已刪除帳號 ' || to_char(now() at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI') || ']')
    where id = v_target.id;
    v_mode := 'soft';
  end;

  insert into public.audit_logs (
    organization_id, action, actor_id, actor_name,
    target_type, target_id, before_json, after_json, result, message
  ) values (
    v_actor.organization_id,
    'account.delete',
    v_actor.id,
    v_actor.name,
    'profile',
    v_target.id::text,
    jsonb_build_object(
      'id', v_target.id,
      'name', v_target.name,
      'login_id', v_target.login_id,
      'phone', v_target.phone,
      'role', v_target.role::text
    )::text,
    jsonb_build_object(
      'mode', v_mode,
      'forced_clock_out', v_forced_out,
      'site_members_cleared', v_sites_cleared
    )::text,
    'ok',
    case when v_mode = 'hard'
      then '已刪除帳號 ' || v_target.name
      else '已停用並清除登入資料（仍有歷史紀錄關聯）：' || v_target.name
    end
  );

  return jsonb_build_object(
    'ok', true,
    'mode', v_mode,
    'id', v_target.id,
    'name', v_target.name,
    'forced_clock_out', v_forced_out,
    'site_members_cleared', v_sites_cleared
  );
end;
$$;

revoke all on function public.admin_purge_member_profile(uuid, text) from public;
grant execute on function public.admin_purge_member_profile(uuid, text) to authenticated;

-- One-time cleanup for already soft-deleted shells.
update public.attendance a
set
  status = 'clocked_out',
  clock_out_at = coalesce(a.clock_out_at, now()),
  note = trim(coalesce(a.note, '') || ' [刪除帳號強制下班]')
from public.profiles p
where a.user_id = p.id
  and a.status = 'clocked_in'
  and (
    p.account_status = 'disabled'
    or p.name like '%（已刪除）'
  );

delete from public.site_members sm
using public.profiles p
where sm.user_id = p.id
  and (
    p.account_status = 'disabled'
    or p.name like '%（已刪除）'
  );

update public.profiles
set name = name || '（已刪除）'
where account_status = 'disabled'
  and login_id is null
  and phone is null
  and coalesce(email, '') = ''
  and name not like '%（已刪除）';

notify pgrst, 'reload schema';

-- ===== 20261112_detach_profiles_auth_fk =====
-- Allow soft-deleted member shells to keep history while Auth users are fully removed.
-- Previously profiles.id → auth.users(id) ON DELETE CASCADE blocked Auth cleanup
-- (and would cascade-wipe history if Auth were force-deleted).

alter table public.profiles
  drop constraint if exists profiles_id_fkey;

comment on column public.profiles.id is
  'Same UUID as auth.users when the login still exists; may outlive Auth after soft-delete.';

notify pgrst, 'reload schema';

-- ===== 20261112_site_delete_unlink_soft_quotes =====
-- Soft-deleted quotations may drop project_id so closed sites can be hard-deleted.
-- (Re-apply: earlier migration may not have landed on production.)

alter table public.quotations
  drop constraint if exists quotations_project_xor_repair;

alter table public.quotations
  add constraint quotations_project_xor_repair check (
    deleted_at is not null
    or (project_id is not null and repair_case_id is null)
    or (project_id is null and repair_case_id is not null)
  );

alter table public.quotations
  drop constraint if exists quotations_project_id_fkey;

alter table public.quotations
  add constraint quotations_project_id_fkey
  foreign key (project_id) references public.sites (id) on delete set null;

-- Detach any soft-deleted quotes still pointing at sites (unblocks pending deletes).
update public.quotations
set project_id = null
where deleted_at is not null
  and project_id is not null;

notify pgrst, 'reload schema';
