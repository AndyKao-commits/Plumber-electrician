begin;
alter table public.nlp_training_cases
  drop constraint if exists nlp_training_cases_expected_slots_check;
alter table public.nlp_training_cases
  add constraint nlp_training_slots_check
  check (jsonb_typeof(expected_slots) = 'object'
    and octet_length(expected_slots::text) <= 1024
    and expected_slots - 'amount' - 'date' - 'time' - 'siteHint' - 'item' - 'task' = '{}'::jsonb);
commit;
