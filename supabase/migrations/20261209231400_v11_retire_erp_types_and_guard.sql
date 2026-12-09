-- Remove only unused ERP schema objects. No table rows are changed.
-- RESTRICT prevents accidental removal of dependent objects.
DO $retire$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['purchase_mode','purchase_status','emergency_limit_event_type','protect_purchase_approval_transition'] LOOP
    IF EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND p.prokind IN ('f','p')
        AND NOT (n.nspname='public' AND p.proname='protect_purchase_approval_transition' AND p.pronargs=0)
        AND pg_get_functiondef(p.oid) ~ ('\\m'||target||'\\M')
    ) THEN RAISE EXCEPTION 'Retired ERP object still referenced: %', target; END IF;
  END LOOP;
  IF to_regclass('cron.job') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE command ~ '\\m(purchase_mode|purchase_status|emergency_limit_event_type|protect_purchase_approval_transition)\\M') THEN
      RAISE EXCEPTION 'Retired ERP object referenced by scheduled job';
    END IF;
  END IF;
  DROP FUNCTION IF EXISTS public.protect_purchase_approval_transition() RESTRICT;
  DROP TYPE IF EXISTS public.purchase_mode RESTRICT;
  DROP TYPE IF EXISTS public.purchase_status RESTRICT;
  DROP TYPE IF EXISTS public.emergency_limit_event_type RESTRICT;
END $retire$;
NOTIFY pgrst, 'reload schema';
