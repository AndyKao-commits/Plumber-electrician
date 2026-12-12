begin;

-- Extend only the managed semantic intent whitelist. Existing rules and examples remain unchanged.
alter table public.nlp_rules
  drop constraint nlp_rules_intent_id_check,
  add constraint nlp_rules_intent_id_check check (intent_id in ('attendance.clock_in', 'attendance.clock_out', 'expense.create', 'expense.advance',
  'receipt.create', 'todo.create', 'todo.query', 'site.query', 'quote.query',
  'photo.upload', 'location.record'));

alter table public.nlp_training_cases
  drop constraint nlp_training_cases_expected_intent_check,
  add constraint nlp_training_cases_expected_intent_check
    check (expected_intent is null or expected_intent in ('attendance.clock_in', 'attendance.clock_out', 'expense.create', 'expense.advance',
  'receipt.create', 'todo.create', 'todo.query', 'site.query', 'quote.query',
  'photo.upload', 'location.record'));

alter table public.nlp_unknown_phrases
  drop constraint nlp_unknown_phrases_classified_intent_check,
  add constraint nlp_unknown_phrases_classified_intent_check
    check (classified_intent is null or classified_intent in ('attendance.clock_in', 'attendance.clock_out', 'expense.create', 'expense.advance',
  'receipt.create', 'todo.create', 'todo.query', 'site.query', 'quote.query',
  'photo.upload', 'location.record'));

commit;
