begin;

-- Manually reviewed evaluation examples. The input is supplied by an authorized
-- manager after removing personal data; no LINE message is captured automatically.
create table public.nlp_training_cases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  redacted_text text not null check (length(redacted_text) between 1 and 500),
  expected_intent text check (expected_intent is null or expected_intent in (
    'attendance.clock_in', 'attendance.clock_out', 'expense.create', 'expense.advance',
    'receipt.create', 'todo.create', 'todo.query', 'site.query', 'quote.query'
  )),
  expected_status text not null check (expected_status in ('recognized', 'needs_clarification', 'unknown')),
  expected_slots jsonb not null default '{}'::jsonb
    check (jsonb_typeof(expected_slots) = 'object' and octet_length(expected_slots::text) <= 1024
      and expected_slots - 'amount' - 'date' - 'siteHint' - 'item' - 'task' = '{}'::jsonb),
  reference_at timestamptz not null default now(),
  verified boolean not null default false,
  created_by uuid not null references public.profiles(id),
  verified_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint nlp_training_expected_consistency check
    ((expected_intent is null) = (expected_status = 'unknown')),
  constraint nlp_training_verifier_consistency check
    (verified = (verified_by is not null))
);
create index nlp_training_cases_org_idx on public.nlp_training_cases (organization_id, created_at desc);
alter table public.nlp_training_cases enable row level security;

create policy nlp_training_manager_select on public.nlp_training_cases
  for select to authenticated
  using (organization_id = public.current_user_org_id() and public.current_user_is_boss_like());
create policy nlp_training_manager_insert on public.nlp_training_cases
  for insert to authenticated
  with check (organization_id = public.current_user_org_id() and public.current_user_is_boss_like()
    and created_by = auth.uid() and (verified_by is null or verified_by = auth.uid()));
create policy nlp_training_manager_update on public.nlp_training_cases
  for update to authenticated
  using (organization_id = public.current_user_org_id() and public.current_user_is_boss_like())
  with check (organization_id = public.current_user_org_id() and public.current_user_is_boss_like()
    and (verified_by is null or verified_by = auth.uid()));
create policy nlp_training_manager_delete on public.nlp_training_cases
  for delete to authenticated
  using (organization_id = public.current_user_org_id() and public.current_user_is_boss_like());

revoke all on public.nlp_training_cases from public, anon;
grant select, insert, update, delete on public.nlp_training_cases to authenticated;

-- Authorized managers may manually add a minimized unknown phrase.
-- The future LINE handler still has no automatic collection path.
create policy nlp_unknown_manager_insert on public.nlp_unknown_phrases
  for insert to authenticated
  with check (organization_id = public.current_user_org_id() and public.current_user_is_boss_like()
    and status = 'pending' and classified_intent is null and reviewed_by is null);
grant insert on public.nlp_unknown_phrases to authenticated;
alter table public.nlp_unknown_phrases
  add constraint nlp_unknown_review_consistency
  check (
    (status = 'classified' and classified_intent is not null and reviewed_by is not null and reviewed_at is not null)
    or (status <> 'classified' and classified_intent is null)
  );

commit;
