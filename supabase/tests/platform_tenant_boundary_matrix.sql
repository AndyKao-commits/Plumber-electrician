-- Disposable CI DB only. Positive fixtures in both teams prevent empty-table
-- false passes. Every operation is scoped to synthetic identities and rolled back.
BEGIN;
INSERT INTO public.organizations(id,name) VALUES
 ('a7100000-0000-4000-8000-000000000001','CI boundary A'),
 ('a7100000-0000-4000-8000-000000000002','CI boundary B');
INSERT INTO auth.users(id,email)
SELECT ('b7100000-0000-4000-8000-00000000000'||i)::uuid,'ci-boundary-'||i||'@example.invalid'
FROM generate_series(1,8) i;
INSERT INTO public.profiles(id,organization_id,name,role,access_template,account_status) VALUES
 ('b7100000-0000-4000-8000-000000000001','a7100000-0000-4000-8000-000000000001','CI A owner','boss','owner','active'),
 ('b7100000-0000-4000-8000-000000000002','a7100000-0000-4000-8000-000000000002','CI B owner','boss','owner','active'),
 ('b7100000-0000-4000-8000-000000000003','a7100000-0000-4000-8000-000000000001','CI A admin','employee','admin','active'),
 ('b7100000-0000-4000-8000-000000000004','a7100000-0000-4000-8000-000000000002','CI B admin','employee','admin','active'),
 ('b7100000-0000-4000-8000-000000000005','a7100000-0000-4000-8000-000000000001','CI A worker','employee','member','active'),
 ('b7100000-0000-4000-8000-000000000006','a7100000-0000-4000-8000-000000000002','CI B worker','employee','member','active'),
 ('b7100000-0000-4000-8000-000000000007','a7100000-0000-4000-8000-000000000001','CI disabled','employee','member','disabled');
-- Account 8 is authenticated but has never been provisioned into a team.
DO $fixtures$
DECLARE i int; org uuid; actor uuid; site uuid; quote uuid; milestone uuid; shift uuid; media_path text;
BEGIN
 FOR i IN 1..2 LOOP
  org:=('a7100000-0000-4000-8000-00000000000'||i)::uuid;
  actor:=('b7100000-0000-4000-8000-00000000000'||i)::uuid;
  site:=('c7100000-0000-4000-8000-00000000000'||i)::uuid;
  quote:=('d7100000-0000-4000-8000-00000000000'||i)::uuid;
  milestone:=('e7100000-0000-4000-8000-00000000000'||i)::uuid;
  shift:=('f7100000-0000-4000-8000-00000000000'||i)::uuid;
  media_path:=org::text||'/'||actor::text||'/boundary.jpg';
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  INSERT INTO public.sites(id,organization_id,name) VALUES(site,org,'CI boundary site');
  INSERT INTO public.quotations(id,organization_id,project_id,title,tax_mode,workflow_status,quote_number,created_by)
    VALUES(quote,org,site,'CI boundary quote','zero','accepted','CI-BOUNDARY-'||i,actor);
  INSERT INTO public.billing_milestones(id,organization_id,quotation_id,code,title,planned_amount,status,created_by)
    VALUES(milestone,org,quote,'CI-BOUNDARY','CI milestone',100,'planned',actor);
  INSERT INTO public.billing_documents(organization_id,quotation_id,milestone_id,document_number,title,status,tax_mode,amount_before_tax,amount_after_tax,snapshot,created_by)
    VALUES(org,quote,milestone,'CI-BOUNDARY-DOC-'||i,'CI billing','draft','zero',100,100,'{}'::jsonb,actor);
  INSERT INTO public.attendance(id,organization_id,user_id,clock_in_at,status,job_type)
    VALUES(shift,org,actor,now(),'clocked_in','project');
  INSERT INTO public.location_checkins(organization_id,user_id,attendance_id,recorded_at,source,latitude,longitude,label)
    VALUES(org,actor,shift,now(),'web_gps',25.03,121.56,'CI location');
  INSERT INTO public.expense_reports(organization_id,site_name,item,amount,status,reported_by,reported_by_name)
    VALUES(org,'CI boundary site','CI expense',100,'pending_review',actor,'CI owner');
  INSERT INTO public.cash_receipt_reports(organization_id,site_id,site_name,amount,status,reported_by,reported_by_name)
    VALUES(org,site,'CI boundary site',100,'pending_confirm',actor,'CI owner');
  INSERT INTO public.salary_entries(organization_id,user_id,user_name,period_year,period_month,entry_date,category,amount,title,status,created_by)
    VALUES(org,('b7100000-0000-4000-8000-00000000000'||(i+4))::uuid,'CI worker',2026,11,'2026-11-01','base',1000,'CI wage','confirmed',actor);
  INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('site-photos',media_path,'{"size":100}');
  INSERT INTO public.photo_uploads(organization_id,uploaded_by,site_id,storage_path,source,status)
    VALUES(org,actor,site,media_path,'app','linked');
  INSERT INTO public.notices(organization_id,user_id,kind,title) VALUES(org,actor,'todo','CI notice');
 END LOOP;
END $fixtures$;

SET LOCAL ROLE authenticated;
DO $matrix$
DECLARE i int; t text; n bigint; org uuid; actor uuid; other_org uuid;
 a uuid:='a7100000-0000-4000-8000-000000000001'; b uuid:='a7100000-0000-4000-8000-000000000002';
 tables text[]:=ARRAY['profiles','sites','attendance','location_checkins','expense_reports','cash_receipt_reports','salary_entries','quotations','billing_documents','photo_uploads','notices'];
BEGIN
 FOR i IN 1..8 LOOP
  actor:=('b7100000-0000-4000-8000-00000000000'||i)::uuid;
  org:=CASE WHEN i>6 THEN NULL WHEN i%2=1 THEN a ELSE b END;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  IF public.current_user_org_id() IS DISTINCT FROM org OR public.workspace_platform_operator() THEN
   RAISE EXCEPTION 'incorrect org/platform authority for synthetic subject %',i;
  END IF;
  FOREACH t IN ARRAY tables LOOP
   EXECUTE format('SELECT count(*) FROM public.%I WHERE organization_id IN ($1,$2) AND organization_id IS DISTINCT FROM $3',t) INTO n USING a,b,org;
   IF n<>0 THEN RAISE EXCEPTION 'cross-team visibility: subject %, table %',i,t; END IF;
   -- Owners must actually see their own populated fixture table.
   IF i<=2 THEN
    EXECUTE format('SELECT count(*) FROM public.%I WHERE organization_id=$1',t) INTO n USING org;
    IF n<1 THEN RAISE EXCEPTION 'missing positive control: subject %, table %',i,t; END IF;
   END IF;
  END LOOP;
  IF i<=6 THEN
   other_org:=CASE WHEN org=a THEN b ELSE a END;
   UPDATE public.sites SET name='CI forbidden change' WHERE organization_id=other_org;
  ELSE
   UPDATE public.sites SET name='CI forbidden change' WHERE organization_id IN (a,b);
  END IF;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>0 THEN RAISE EXCEPTION 'foreign site update: subject %',i; END IF;
 END LOOP;
END $matrix$;
RESET ROLE;

-- Verify the attempted foreign updates did not alter either fixture.
DO $$ BEGIN
 IF (SELECT count(*) FROM public.sites WHERE organization_id IN
 ('a7100000-0000-4000-8000-000000000001','a7100000-0000-4000-8000-000000000002') AND name='CI boundary site')<>2
 THEN RAISE EXCEPTION 'fixture site mutated'; END IF;
END $$;
ROLLBACK;
