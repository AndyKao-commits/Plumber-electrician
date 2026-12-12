begin;

-- NLP management data only. No grants to execute business actions or user-supplied SQL.
create table public.nlp_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  rule_key text not null check (length(rule_key) between 3 and 80 and rule_key ~ '^[a-z0-9_.-]+$'),
  kind text not null check (kind in ('intent', 'synonym', 'example')),
  intent_id text not null check (intent_id in (
    'attendance.clock_in', 'attendance.clock_out', 'expense.create', 'expense.advance',
    'receipt.create', 'todo.create', 'todo.query', 'site.query', 'quote.query'
  )),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 2048),
  priority integer not null default 0 check (priority between -100 and 100),
  enabled boolean not null default false,
  revision integer not null default 1 check (revision > 0),
  created_by uuid not null references public.profiles(id),
  updated_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, rule_key)
);
create index nlp_rules_active_idx on public.nlp_rules (organization_id, kind, priority desc) where enabled;

create table public.nlp_rule_versions (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  rule_id uuid not null,
  revision integer not null,
  change_kind text not null check (change_kind in ('created', 'updated', 'deleted')),
  snapshot jsonb not null,
  changed_by uuid not null references public.profiles(id),
  changed_at timestamptz not null default now(),
  unique (rule_id, revision)
);
create index nlp_rule_versions_org_idx on public.nlp_rule_versions (organization_id, rule_id, revision desc);

-- Only a trusted future API may send minimized, redacted text here.
-- There is no client INSERT policy and no automatic capture in the LINE webhook.
create table public.nlp_unknown_phrases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  redacted_text text not null check (length(redacted_text) between 1 and 500),
  status text not null default 'pending' check (status in ('pending', 'classified', 'discarded')),
  classified_intent text check (classified_intent is null or classified_intent in (
    'attendance.clock_in', 'attendance.clock_out', 'expense.create', 'expense.advance',
    'receipt.create', 'todo.create', 'todo.query', 'site.query', 'quote.query'
  )),
  created_at timestamptz not null default now(),
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz
);
create index nlp_unknown_pending_idx on public.nlp_unknown_phrases (organization_id, created_at desc) where status = 'pending';

create function public.nlp_record_rule_version()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_actor uuid;
  v_row public.nlp_rules;
begin
  v_actor := auth.uid();
  if v_actor is null then
    raise exception 'NLP rule edits require an authenticated actor';
  end if;
  if TG_OP = 'UPDATE' then
    if new.id <> old.id or new.organization_id <> old.organization_id
      or new.rule_key <> old.rule_key or new.created_by <> old.created_by
      or new.created_at <> old.created_at then
      raise exception 'NLP rule identity is immutable';
    end if;
    new.revision := old.revision + 1;
    new.updated_at := now();
    new.updated_by := v_actor;
    return new;
  elsif TG_OP = 'INSERT' then
    new.revision := 1;
    new.created_by := v_actor;
    new.updated_by := v_actor;
    return new;
  end if;
  return old;
end;
$$;

create function public.nlp_append_rule_version()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_row public.nlp_rules;
begin
  if TG_OP = 'DELETE' then v_row := old; else v_row := new; end if;
  insert into public.nlp_rule_versions
    (organization_id, rule_id, revision, change_kind, snapshot, changed_by)
  values
    (v_row.organization_id, v_row.id,
     case when TG_OP = 'DELETE' then v_row.revision + 1 else v_row.revision end,
     case TG_OP when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end,
     to_jsonb(v_row), auth.uid());
  return null;
end;
$$;
create trigger nlp_rule_before_write before insert or update or delete on public.nlp_rules
  for each row execute function public.nlp_record_rule_version();
create trigger nlp_rule_after_write after insert or update or delete on public.nlp_rules
  for each row execute function public.nlp_append_rule_version();

alter table public.nlp_rules enable row level security;
alter table public.nlp_rule_versions enable row level security;
alter table public.nlp_unknown_phrases enable row level security;

create policy nlp_rules_manager_select on public.nlp_rules
  for select to authenticated
  using (organization_id = public.current_user_org_id() and public.current_user_is_boss_like());
create policy nlp_rules_manager_insert on public.nlp_rules
  for insert to authenticated
  with check (organization_id = public.current_user_org_id() and public.current_user_is_boss_like());
create policy nlp_rules_manager_update on public.nlp_rules
  for update to authenticated
  using (organization_id = public.current_user_org_id() and public.current_user_is_boss_like())
  with check (organization_id = public.current_user_org_id() and public.current_user_is_boss_like());
create policy nlp_rules_manager_delete on public.nlp_rules
  for delete to authenticated
  using (organization_id = public.current_user_org_id() and public.current_user_is_boss_like());

create policy nlp_versions_manager_read on public.nlp_rule_versions
  for select to authenticated
  using (organization_id = public.current_user_org_id() and public.current_user_is_boss_like());
create policy nlp_unknown_manager_read on public.nlp_unknown_phrases
  for select to authenticated
  using (organization_id = public.current_user_org_id() and public.current_user_is_boss_like());
create policy nlp_unknown_manager_update on public.nlp_unknown_phrases
  for update to authenticated
  using (organization_id = public.current_user_org_id() and public.current_user_is_boss_like())
  with check (organization_id = public.current_user_org_id() and public.current_user_is_boss_like());
create policy nlp_unknown_manager_delete on public.nlp_unknown_phrases
  for delete to authenticated
  using (organization_id = public.current_user_org_id() and public.current_user_is_boss_like());

revoke all on public.nlp_rules, public.nlp_rule_versions, public.nlp_unknown_phrases from public, anon;
grant select, insert, update, delete on public.nlp_rules to authenticated;
grant select on public.nlp_rule_versions to authenticated;
grant select, update, delete on public.nlp_unknown_phrases to authenticated;
revoke execute on function public.nlp_record_rule_version() from public, anon, authenticated;
revoke execute on function public.nlp_append_rule_version() from public, anon, authenticated;

commit;
