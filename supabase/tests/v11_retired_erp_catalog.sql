-- Verify the four ERP catalog objects are absent after the isolated cleanup.
DO $check$
BEGIN
 IF EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname IN ('purchase_mode','purchase_status','emergency_limit_event_type')) OR to_regprocedure('public.protect_purchase_approval_transition()') IS NOT NULL THEN
  RAISE EXCEPTION 'Retired ERP catalog objects remain';
 END IF;
END $check$;
