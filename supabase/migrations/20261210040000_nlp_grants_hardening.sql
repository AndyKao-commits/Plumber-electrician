begin;

-- Supabase default privileges may grant authenticated full table access.
-- RLS does not protect TRUNCATE; keep only the operations needed by managers.
revoke all on table public.nlp_rules, public.nlp_rule_versions,
  public.nlp_unknown_phrases, public.nlp_training_cases from authenticated;

grant select, insert, update, delete on table public.nlp_rules to authenticated;
grant select on table public.nlp_rule_versions to authenticated;
grant select, insert, update, delete on table public.nlp_unknown_phrases to authenticated;
grant select, insert, update, delete on table public.nlp_training_cases to authenticated;

commit;
