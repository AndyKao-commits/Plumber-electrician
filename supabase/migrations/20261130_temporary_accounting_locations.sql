create table if not exists public.temporary_locations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  normalized_name text not null,
  is_active boolean not null default true,
  merged_into_site_id uuid references public.sites(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint temporary_locations_name_nonblank check (length(trim(name)) > 0)
);

create unique index if not exists temporary_locations_org_normalized_uq
  on public.temporary_locations (organization_id, normalized_name);
create index if not exists temporary_locations_org_active_idx
  on public.temporary_locations (organization_id, is_active, name);

alter table public.temporary_locations enable row level security;

drop policy if exists temporary_locations_org_select on public.temporary_locations;
create policy temporary_locations_org_select
on public.temporary_locations for select to authenticated
using (organization_id = public.current_user_org_id());

drop policy if exists temporary_locations_org_insert on public.temporary_locations;
create policy temporary_locations_org_insert
on public.temporary_locations for insert to authenticated
with check (organization_id = public.current_user_org_id());

drop policy if exists temporary_locations_boss_update on public.temporary_locations;
create policy temporary_locations_boss_update
on public.temporary_locations for update to authenticated
using (
  organization_id = public.current_user_org_id()
  and public.current_user_is_boss_like()
)
with check (
  organization_id = public.current_user_org_id()
  and public.current_user_is_boss_like()
);

grant select, insert, update on public.temporary_locations to authenticated;

alter table public.expense_reports
  add column if not exists temporary_location_id uuid
  references public.temporary_locations(id) on delete restrict;
alter table public.cash_receipt_reports
  add column if not exists temporary_location_id uuid
  references public.temporary_locations(id) on delete restrict;
alter table public.employee_advances
  add column if not exists temporary_location_id uuid
  references public.temporary_locations(id) on delete restrict;

create index if not exists expense_reports_temp_location_idx
  on public.expense_reports (temporary_location_id);
create index if not exists cash_receipt_reports_temp_location_idx
  on public.cash_receipt_reports (temporary_location_id);
create index if not exists employee_advances_temp_location_idx
  on public.employee_advances (temporary_location_id);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname='expense_reports_site_or_temp_location'
  ) then
    alter table public.expense_reports
      add constraint expense_reports_site_or_temp_location
      check (site_id is null or temporary_location_id is null);
  end if;
  if not exists (
    select 1 from pg_constraint where conname='cash_receipt_reports_site_or_temp_location'
  ) then
    alter table public.cash_receipt_reports
      add constraint cash_receipt_reports_site_or_temp_location
      check (site_id is null or temporary_location_id is null);
  end if;
  if not exists (
    select 1 from pg_constraint where conname='employee_advances_site_or_temp_location'
  ) then
    alter table public.employee_advances
      add constraint employee_advances_site_or_temp_location
      check (site_id is null or temporary_location_id is null);
  end if;
end $$;

alter table public.employee_advances alter column site_name drop default;

create or replace function public.normalize_temporary_location_name(p_name text)
returns text
language sql
immutable
set search_path = public
as $$
  select lower(regexp_replace(trim(coalesce(p_name,'')), '\s+', ' ', 'g'));
$$;

create or replace function public.upsert_temporary_location(p_name text)
returns table (
  id uuid,
  name text,
  merged_into_site_id uuid,
  is_active boolean
)
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_org uuid := public.current_user_org_id();
  v_norm text := public.normalize_temporary_location_name(p_name);
begin
  if auth.uid() is null then raise exception '尚未登入'; end if;
  if v_org is null then raise exception '找不到所屬組織'; end if;
  if v_norm = '' then raise exception '請輸入地點名稱'; end if;

  return query
  select t.id, t.name, t.merged_into_site_id, t.is_active
  from public.temporary_locations t
  where t.organization_id = v_org
    and t.normalized_name = v_norm
  limit 1;

  if found then
    return;
  end if;

  begin
    insert into public.temporary_locations (
      organization_id, name, normalized_name, created_by
    )
    values (v_org, trim(p_name), v_norm, auth.uid());
  exception when unique_violation then
    null;
  end;

  return query
  select t.id, t.name, t.merged_into_site_id, t.is_active
  from public.temporary_locations t
  where t.organization_id = v_org
    and t.normalized_name = v_norm
  limit 1;
end;
$$;

revoke all on function public.upsert_temporary_location(text) from public, anon;
grant execute on function public.upsert_temporary_location(text) to authenticated;

create or replace function public.sync_finance_temporary_location()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_temp public.temporary_locations%rowtype;
  v_site_name text;
begin
  if new.site_id is not null then
    new.temporary_location_id := null;
    return new;
  end if;

  if new.temporary_location_id is null then
    new.site_name := null;
    return new;
  end if;

  select * into v_temp
  from public.temporary_locations
  where id = new.temporary_location_id
    and organization_id = new.organization_id;

  if not found then
    raise exception '暫存地點不屬於目前組織';
  end if;

  if v_temp.merged_into_site_id is not null then
    select s.name into v_site_name
    from public.sites s
    where s.id = v_temp.merged_into_site_id
      and s.organization_id = new.organization_id;

    if v_site_name is not null then
      new.site_id := v_temp.merged_into_site_id;
      new.site_name := v_site_name;
      new.temporary_location_id := null;
      return new;
    end if;
  end if;

  if not v_temp.is_active then
    raise exception '此暫存地點已停用';
  end if;

  new.site_name := v_temp.name;
  return new;
end;
$$;

drop trigger if exists trg_expense_reports_temp_location on public.expense_reports;
create trigger trg_expense_reports_temp_location
before insert or update of site_id, temporary_location_id, organization_id
on public.expense_reports
for each row execute function public.sync_finance_temporary_location();

drop trigger if exists trg_cash_receipt_reports_temp_location on public.cash_receipt_reports;
create trigger trg_cash_receipt_reports_temp_location
before insert or update of site_id, temporary_location_id, organization_id
on public.cash_receipt_reports
for each row execute function public.sync_finance_temporary_location();

drop trigger if exists trg_employee_advances_temp_location on public.employee_advances;
create trigger trg_employee_advances_temp_location
before insert or update of site_id, temporary_location_id, organization_id
on public.employee_advances
for each row execute function public.sync_finance_temporary_location();

insert into public.temporary_locations (
  organization_id, name, normalized_name, created_by
)
select
  x.organization_id,
  min(trim(x.location_text)),
  public.normalize_temporary_location_name(x.location_text),
  null
from (
  select organization_id, location_text from public.expense_reports
  where site_id is null and nullif(trim(location_text),'') is not null
  union all
  select organization_id, location_text from public.cash_receipt_reports
  where site_id is null and nullif(trim(location_text),'') is not null
  union all
  select organization_id, location_text from public.employee_advances
  where site_id is null and nullif(trim(location_text),'') is not null
) x
group by x.organization_id, public.normalize_temporary_location_name(x.location_text)
on conflict (organization_id, normalized_name) do nothing;

update public.expense_reports e
set temporary_location_id = t.id, site_name = t.name
from public.temporary_locations t
where e.site_id is null and e.temporary_location_id is null
  and nullif(trim(e.location_text),'') is not null
  and t.organization_id = e.organization_id
  and t.normalized_name = public.normalize_temporary_location_name(e.location_text);

update public.cash_receipt_reports r
set temporary_location_id = t.id, site_name = t.name
from public.temporary_locations t
where r.site_id is null and r.temporary_location_id is null
  and nullif(trim(r.location_text),'') is not null
  and t.organization_id = r.organization_id
  and t.normalized_name = public.normalize_temporary_location_name(r.location_text);

update public.employee_advances a
set temporary_location_id = t.id, site_name = t.name
from public.temporary_locations t
where a.site_id is null and a.temporary_location_id is null
  and nullif(trim(a.location_text),'') is not null
  and t.organization_id = a.organization_id
  and t.normalized_name = public.normalize_temporary_location_name(a.location_text);

update public.employee_advances
set site_name = null
where site_id is null
  and temporary_location_id is null
  and site_name = '雜項（無工地）';

create or replace function public.merge_temporary_location_into_site(
  p_temporary_location_id uuid,
  p_site_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_org uuid := public.current_user_org_id();
  v_temp public.temporary_locations%rowtype;
  v_site public.sites%rowtype;
  v_exp_count integer := 0;
  v_rc_count integer := 0;
  v_adv_count integer := 0;
  v_receipt_ids uuid[];
  v_seq_base integer := 0;
  v_actor_name text := '管理者';
begin
  if auth.uid() is null then raise exception '尚未登入'; end if;
  if not public.current_user_is_boss_like() then
    raise exception '僅老闆／管理者可合併暫存地點';
  end if;

  select * into v_temp
  from public.temporary_locations
  where id = p_temporary_location_id and organization_id = v_org
  for update;
  if not found then raise exception '找不到暫存地點'; end if;
  if v_temp.merged_into_site_id is not null then raise exception '此暫存地點已合併'; end if;

  select * into v_site
  from public.sites
  where id = p_site_id and organization_id = v_org;
  if not found then raise exception '找不到目標工地'; end if;

  select coalesce(max(site_sequence_no),0) into v_seq_base
  from public.cash_receipt_reports
  where site_id = p_site_id and status = 'confirmed';

  select array_agg(id) into v_receipt_ids
  from public.cash_receipt_reports
  where organization_id = v_org
    and temporary_location_id = p_temporary_location_id;

  update public.expense_reports
  set site_id = p_site_id,
      site_name = v_site.name,
      temporary_location_id = null,
      location_text = case
        when public.normalize_temporary_location_name(location_text) = v_temp.normalized_name then null
        else location_text
      end
  where organization_id = v_org
    and temporary_location_id = p_temporary_location_id;
  get diagnostics v_exp_count = row_count;

  update public.cash_receipt_reports
  set site_id = p_site_id,
      site_name = v_site.name,
      temporary_location_id = null,
      location_text = case
        when public.normalize_temporary_location_name(location_text) = v_temp.normalized_name then null
        else location_text
      end
  where organization_id = v_org
    and temporary_location_id = p_temporary_location_id;
  get diagnostics v_rc_count = row_count;

  if v_receipt_ids is not null then
    with ranked as (
      select id,
        row_number() over (order by received_on nulls last, reported_at, id) as rn
      from public.cash_receipt_reports
      where id = any(v_receipt_ids)
        and status = 'confirmed'
        and site_sequence_no is null
    )
    update public.cash_receipt_reports r
    set site_sequence_no = v_seq_base + ranked.rn
    from ranked
    where r.id = ranked.id;
  end if;

  update public.employee_advances
  set site_id = p_site_id,
      site_name = v_site.name,
      temporary_location_id = null,
      location_text = case
        when public.normalize_temporary_location_name(location_text) = v_temp.normalized_name then null
        else location_text
      end
  where organization_id = v_org
    and temporary_location_id = p_temporary_location_id;
  get diagnostics v_adv_count = row_count;

  update public.temporary_locations
  set is_active = false,
      merged_into_site_id = p_site_id,
      updated_at = now()
  where id = p_temporary_location_id and organization_id = v_org;

  select coalesce(name,'管理者') into v_actor_name
  from public.profiles where id = auth.uid();

  insert into public.audit_logs (
    organization_id, action, actor_id, actor_name, target_type, target_id,
    before_json, after_json, result, message
  )
  values (
    v_org, 'temporary_location.merge', auth.uid(), v_actor_name,
    'temporary_location', p_temporary_location_id::text,
    jsonb_build_object('temporaryLocation', v_temp.name)::text,
    jsonb_build_object(
      'siteId', p_site_id, 'siteName', v_site.name,
      'expenseCount', v_exp_count, 'receiptCount', v_rc_count,
      'advanceCount', v_adv_count
    )::text,
    'ok', '將暫存地點合併至正式工地'
  );

  return jsonb_build_object(
    'temporaryLocationId', p_temporary_location_id,
    'temporaryLocationName', v_temp.name,
    'siteId', p_site_id,
    'siteName', v_site.name,
    'expenseCount', v_exp_count,
    'receiptCount', v_rc_count,
    'advanceCount', v_adv_count
  );
end;
$$;

revoke all on function public.merge_temporary_location_into_site(uuid, uuid)
  from public, anon;
grant execute on function public.merge_temporary_location_into_site(uuid, uuid)
  to authenticated;
