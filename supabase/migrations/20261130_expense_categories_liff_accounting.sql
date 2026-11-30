create table if not exists public.expense_categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  icon text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint expense_categories_name_nonblank check (length(trim(name)) > 0)
);

create unique index if not exists expense_categories_org_name_uq
  on public.expense_categories (organization_id, lower(trim(name)));
create index if not exists expense_categories_org_active_sort_idx
  on public.expense_categories (organization_id, is_active, sort_order, name);

alter table public.expense_categories enable row level security;

drop policy if exists expense_categories_org_select on public.expense_categories;
create policy expense_categories_org_select on public.expense_categories
for select to authenticated
using (organization_id = public.current_user_org_id());

drop policy if exists expense_categories_boss_insert on public.expense_categories;
create policy expense_categories_boss_insert on public.expense_categories
for insert to authenticated
with check (
  organization_id = public.current_user_org_id()
  and public.current_user_is_boss_like()
);

drop policy if exists expense_categories_boss_update on public.expense_categories;
create policy expense_categories_boss_update on public.expense_categories
for update to authenticated
using (
  organization_id = public.current_user_org_id()
  and public.current_user_is_boss_like()
)
with check (
  organization_id = public.current_user_org_id()
  and public.current_user_is_boss_like()
);

drop policy if exists expense_categories_boss_delete on public.expense_categories;
create policy expense_categories_boss_delete on public.expense_categories
for delete to authenticated
using (
  organization_id = public.current_user_org_id()
  and public.current_user_is_boss_like()
);

grant select on public.expense_categories to authenticated;
grant insert, update, delete on public.expense_categories to authenticated;

alter table public.expense_reports
  add column if not exists expense_category_id uuid references public.expense_categories(id) on delete restrict,
  add column if not exists spent_on date not null default ((now() at time zone 'Asia/Taipei')::date);

alter table public.expense_reports alter column site_name drop not null;
alter table public.cash_receipt_reports alter column site_name drop not null;

update public.expense_reports
set site_name = null
where site_id is null and site_name = '雜項（無工地）';

update public.cash_receipt_reports
set site_name = null
where site_id is null and site_name = '雜項（無工地）';

create or replace function public.expense_reports_sync_category()
returns trigger language plpgsql security invoker set search_path = public
as $$
begin
  if new.expense_category_id is null and nullif(trim(new.item), '') is not null then
    select c.id into new.expense_category_id
    from public.expense_categories c
    where c.organization_id = new.organization_id
      and lower(trim(c.name)) = lower(trim(new.item))
    limit 1;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_expense_reports_sync_category on public.expense_reports;
create trigger trg_expense_reports_sync_category
before insert or update of item, expense_category_id, organization_id
on public.expense_reports
for each row execute function public.expense_reports_sync_category();

insert into public.expense_categories
  (organization_id, name, icon, sort_order, is_active)
select o.id, v.name, v.icon, v.sort_order, true
from public.organizations o
cross join (values
  ('加油','⛽',10), ('餐飲','🍽️',20), ('材料','🧱',30), ('裝備','🦺',40),
  ('工具','🧰',50), ('停車','🅿️',60), ('交通','🚕',70), ('車輛維修','🚐',80),
  ('設備租借','🏗️',90), ('外包工資','👷',100), ('廢棄物清運','🚚',110), ('運費','📦',120),
  ('通訊費','📱',130), ('租金','🏠',140), ('保險規費','🧾',150), ('雜支','⋯',160)
) as v(name, icon, sort_order)
on conflict (organization_id, lower(trim(name))) do nothing;

update public.expense_reports e
set expense_category_id = c.id
from public.expense_categories c
where e.expense_category_id is null
  and c.organization_id = e.organization_id
  and (
    lower(trim(e.item)) = lower(trim(c.name))
    or (c.name = '餐飲' and e.item in ('吃飯','餐費','便當'))
    or (c.name = '材料' and e.item in ('電線','六寸灣頭'))
  );
