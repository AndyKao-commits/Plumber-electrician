-- Phase 4: provider-aware business catalog. This is not a provider cutover.
-- Never INSERT/UPDATE/DELETE managed storage.objects rows.
BEGIN;

-- A copied legacy object is not authoritative until an explicitly coordinated
-- cutover changes this state. No operator activation endpoint is added here.
ALTER TABLE r2_private.legacy_copies ADD COLUMN state text NOT NULL DEFAULT 'verified_copy'
 CHECK(state IN ('verified_copy','active','delete_pending','released'));
CREATE UNIQUE INDEX r2_legacy_active_source_idx ON r2_private.legacy_copies(source_name)
 WHERE state IN ('active','delete_pending');

-- Keep the old catalog snapshot byte-for-byte equivalent for legacy objects.
-- Uncertain R2 reservations are deliberately "present" for delete confirmation;
-- they are not ready for new references or reads. An exact retained legacy
-- source suppresses its mirror row (one logical file); a conflicting source
-- version remains a second row and therefore prevents destructive purge.
CREATE VIEW r2_private.site_media_catalog WITH (security_invoker=true) AS
 SELECT o.id,o.bucket_id,o.name,o.version::text AS version,
 'supabase'::text AS provider,o.name AS object_key,'stored'::text AS state,
 NOT EXISTS(SELECT 1 FROM r2_private.legacy_copies c WHERE c.source_id=o.id AND c.source_name=o.name
   AND c.source_version=o.version::text AND c.source_updated_at=o.updated_at AND c.state='delete_pending') AS ready,to_jsonb(o) AS catalog_record
 FROM storage.objects o WHERE o.bucket_id='site-photos'
 UNION ALL
 SELECT m.id,'site-photos',m.object_key,m.sha256,'r2',m.object_key,m.state,
 m.state='stored',jsonb_build_object('id',m.id,'bucket_id','site-photos','name',m.object_key,
   'version',m.sha256,'provider','r2','state',m.state,'metadata',jsonb_build_object('size',m.byte_size,'mimetype',m.content_type),
   'created_at',m.created_at,'updated_at',m.updated_at)
 FROM r2_private.media_objects m WHERE m.state<>'released'
 UNION ALL
 SELECT c.source_id,'site-photos',c.source_name,c.source_version,'r2',c.object_key,c.state,
 c.state='active',jsonb_build_object('id',c.source_id,'bucket_id','site-photos','name',c.source_name,
   'version',c.source_version,'provider','r2','state',c.state,'metadata',jsonb_build_object('size',c.byte_size,'mimetype',c.content_type),
   'source_updated_at',c.source_updated_at,'verified_at',c.verified_at)
 FROM r2_private.legacy_copies c WHERE c.state IN ('active','delete_pending')
 AND NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='site-photos'
   AND o.id=c.source_id AND o.name=c.source_name AND o.version::text=c.source_version
   AND o.updated_at=c.source_updated_at AND NOT o.is_delete_marker);
REVOKE ALL ON r2_private.site_media_catalog FROM PUBLIC,anon,authenticated,service_role;

-- A unique ready record is required for a new finance reference. The legacy
-- single-object case is unchanged; duplicate/conflicting versions fail closed.
CREATE FUNCTION r2_private.media_ready(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT count(*)=1 AND coalesce(bool_and(c.ready),false)
 FROM r2_private.site_media_catalog c WHERE c.name=p_path;
$$;
REVOKE ALL ON FUNCTION r2_private.media_ready(text) FROM PUBLIC,anon,authenticated,service_role;

-- Preserve existing quota semantics for legacy sources and include activated
-- copies only once the exact original catalog source is no longer present.
CREATE OR REPLACE FUNCTION r2_private.team_usage(p_org uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 WITH legacy AS (
   SELECT coalesce(sum(CASE WHEN o.metadata->>'size' ~ '^[0-9]{1,15}$'
       THEN (o.metadata->>'size')::numeric END),0) AS used,
     count(*) AS objects,
     count(*) FILTER (WHERE NOT coalesce(o.metadata->>'size' ~ '^[0-9]{1,15}$',false)) AS unknown
   FROM storage.objects o WHERE o.bucket_id='site-photos'
     AND o.name LIKE p_org::text || '/%' AND NOT o.is_delete_marker
 ), r2 AS (
   SELECT coalesce(sum(byte_size) FILTER (WHERE state IN ('stored','delete_pending')),0) AS used,
     coalesce(sum(byte_size) FILTER (WHERE state IN ('reserved','writing')),0) AS reserved,
     count(*) FILTER (WHERE state IN ('stored','delete_pending')) AS objects,
     count(*) FILTER (WHERE state IN ('reserved','writing')) AS reservations,
     count(*) FILTER (WHERE state='writing') AS unresolved,
     count(*) FILTER (WHERE state='delete_pending') AS pending_delete
   FROM r2_private.media_objects WHERE organization_id=p_org AND state<>'released'
 ), migrated AS (
   SELECT coalesce(sum(c.byte_size),0) AS used,count(*) AS objects
   FROM r2_private.legacy_copies c WHERE c.state IN ('active','delete_pending')
     AND c.source_name LIKE p_org::text || '/%'
     AND NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='site-photos' AND o.id=c.source_id
       AND o.name=c.source_name AND o.version::text=c.source_version AND o.updated_at=c.source_updated_at AND NOT o.is_delete_marker)
 )
 SELECT jsonb_build_object('organization_id',p_org,
   'used_bytes',(legacy.used+r2.used+migrated.used)::text,'object_count',legacy.objects+r2.objects+migrated.objects,
   'unknown_size_count',legacy.unknown,'quota_bytes','2000000000',
   'legacy_bytes',legacy.used::text,'r2_bytes',(r2.used+migrated.used)::text,
   'reserved_bytes',r2.reserved::text,'reservation_count',r2.reservations,
   'unresolved_upload_count',r2.unresolved,'pending_delete_count',r2.pending_delete+(
     SELECT count(*) FROM r2_private.legacy_copies c WHERE c.state='delete_pending' AND c.source_name LIKE p_org::text || '/%'))
 FROM legacy CROSS JOIN r2 CROSS JOIN migrated;
$$;

-- Keep normal legacy Storage policy intact. Only R2's reserved logical namespace
-- is excluded from future client-side Supabase uploads.
CREATE POLICY r2_reserved_namespace_no_legacy_upload ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (bucket_id<>'site-photos' OR split_part(name,'/',3)<>'r2');

-- Existing business paths cannot collide with the new reserved namespace.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='site-photos' AND split_part(name,'/',3)='r2')
    OR EXISTS(SELECT 1 FROM public.photo_uploads WHERE split_part(storage_path,'/',3)='r2')
 THEN RAISE EXCEPTION 'R2 logical namespace already occupied'; END IF;
END $$;
CREATE UNIQUE INDEX r2_photo_logical_path_unique ON public.photo_uploads(storage_path)
 WHERE split_part(storage_path,'/',3)='r2';

-- Server-only guard for initial R2 metadata registration. New keys cannot be
-- fabricated by a browser, and cannot bind unverified bytes or another actor.
-- Existing legacy INSERT/UPDATE behavior is unchanged by this trigger.
CREATE FUNCTION r2_private.guard_r2_photo_registration()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE m r2_private.media_objects%ROWTYPE;
BEGIN
 IF tg_op='UPDATE' AND split_part(old.storage_path,'/',3)='r2' THEN
   IF (new.storage_path,new.organization_id,new.uploaded_by,new.source,new.content_type,new.byte_size)
      IS DISTINCT FROM (old.storage_path,old.organization_id,old.uploaded_by,old.source,old.content_type,old.byte_size)
   THEN RAISE EXCEPTION 'R2 檔案識別不可修改' USING ERRCODE='42501'; END IF;
   RETURN new;
 END IF;
 IF split_part(new.storage_path,'/',3)<>'r2' THEN RETURN new; END IF;
 SELECT * INTO m FROM r2_private.media_objects WHERE object_key=new.storage_path FOR UPDATE;
 IF NOT FOUND OR m.state<>'stored' OR m.organization_id IS DISTINCT FROM new.organization_id
   OR m.actor_id IS DISTINCT FROM new.uploaded_by OR m.content_type IS DISTINCT FROM new.content_type
   OR m.byte_size IS DISTINCT FROM new.byte_size OR m.site_id IS DISTINCT FROM new.site_id
   OR new.source IS DISTINCT FROM (CASE m.purpose WHEN 'site_photo' THEN 'app' WHEN 'line_photo' THEN 'line' WHEN 'receipt' THEN 'app-receipt' END)
   OR EXISTS(SELECT 1 FROM public.photo_uploads p WHERE p.storage_path=new.storage_path AND p.id IS DISTINCT FROM new.id)
   OR EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='site-photos' AND o.name=new.storage_path)
 THEN RAISE EXCEPTION 'R2 檔案未確認或身分不符' USING ERRCODE='42501'; END IF;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION r2_private.guard_r2_photo_registration() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_r2_photo_registration BEFORE INSERT OR UPDATE OF storage_path,organization_id,uploaded_by,source,content_type,byte_size
 ON public.photo_uploads FOR EACH ROW EXECUTE FUNCTION r2_private.guard_r2_photo_registration();

-- Unified cleanup evidence, distinct from the actual legacy Storage policy.
-- The physical Storage policy keeps checking storage.objects for exact version.
CREATE FUNCTION r2_private.purge_cleanup_allowed(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(public.current_user_is_boss_like(),false)
 AND coalesce(public.current_user_feature_enabled('site_delete'),false)
 AND auth.uid() IS NOT NULL
 AND (SELECT count(*) FROM r2_private.site_media_catalog o WHERE o.name=p_path)=1
 AND EXISTS(SELECT 1 FROM private.site_purge_media_cleanup c
  JOIN r2_private.site_media_catalog o ON o.name=c.storage_path
   AND o.id=c.object_id AND o.version IS NOT DISTINCT FROM c.object_version
   AND o.state IN ('stored','active','delete_pending')
  WHERE c.storage_path=p_path AND c.organization_id=public.current_user_org_id() AND c.confirmed_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM public.photo_uploads p WHERE p.storage_path=p_path)
 AND NOT EXISTS(SELECT 1 FROM public.expense_reports e WHERE e.receipt_photo_path=p_path)
 AND NOT EXISTS(SELECT 1 FROM public.cash_receipt_reports r WHERE r.proof_photo_path=p_path)
 AND NOT EXISTS(SELECT 1 FROM public.employee_advances a WHERE a.receipt_photo_path=p_path);
$$;
REVOKE ALL ON FUNCTION r2_private.purge_cleanup_allowed(text) FROM PUBLIC,anon,authenticated,service_role;

-- Authenticated locator for the future server signing endpoint. No credentials
-- or signed URLs are returned here. The same photo/business permissions apply,
-- and a registered, ready, non-deleting R2 object is mandatory.
CREATE FUNCTION workspace_private.r2_read_locator(p_path text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_org uuid:=public.current_user_org_id(); v_key text;
BEGIN
 IF auth.uid() IS NULL OR v_org IS NULL OR split_part(p_path,'/',1) IS DISTINCT FROM v_org::text
   OR NOT EXISTS(SELECT 1 FROM public.profiles p JOIN public.organization_memberships m
     ON m.user_id=workspace_private.account_for(p.id) AND m.organization_id=p.organization_id
     WHERE p.id=auth.uid() AND p.organization_id=v_org AND p.account_status='active' AND NOT p.must_change_password)
   OR public.site_purge_path_reserved(p_path) OR NOT coalesce(public.photo_path_allowed(p_path,false),false)
   OR NOT EXISTS(SELECT 1 FROM public.photo_uploads p WHERE p.organization_id=v_org
     AND p.storage_path=p_path AND p.deletion_requested_at IS NULL)
   OR NOT r2_private.media_ready(p_path)
 THEN RETURN NULL; END IF;
 SELECT o.object_key INTO v_key FROM r2_private.site_media_catalog o WHERE o.name=p_path AND o.provider='r2' AND o.ready;
 IF v_key IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('path',p_path,'object_key',v_key);
END $$;
CREATE FUNCTION public.r2_read_locator(p_path text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT workspace_private.r2_read_locator(p_path);
$$;
REVOKE ALL ON FUNCTION workspace_private.r2_read_locator(text),public.r2_read_locator(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION workspace_private.r2_read_locator(text),public.r2_read_locator(text) TO authenticated;

-- Patch only known routine bodies that were verified against production and
-- isolated baseline. Explicit static replacements retain ACL, owners, RLS,
-- signature and unrelated business checks. Abort on drift rather than silently
-- reverting changes made elsewhere.
DO $$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('private.field_finance_media_plan(uuid[],uuid[],uuid[])')) IS DISTINCT FROM '75c05066dfd0cecc14bc0365385f739e' THEN RAISE EXCEPTION 'R2 catalog source drift: private.field_finance_media_plan(uuid[],uuid[],uuid[])'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('private.site_purge_media_plan(uuid)')) IS DISTINCT FROM 'a0529e1dc431b87c592b0eac1724fadc' THEN RAISE EXCEPTION 'R2 catalog source drift: private.site_purge_media_plan(uuid)'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('private.temporary_location_media_plan(uuid)')) IS DISTINCT FROM 'd8506213f252dc4b252cdf4bb4e47025' THEN RAISE EXCEPTION 'R2 catalog source drift: private.temporary_location_media_plan(uuid)'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.confirm_construction_photo_delete(uuid[])')) IS DISTINCT FROM 'dd88a29290e5438676dd631cbff37f29' THEN RAISE EXCEPTION 'R2 catalog source drift: public.confirm_construction_photo_delete(uuid[])'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.confirm_line_draft_media_delete(uuid,uuid,uuid,uuid[])')) IS DISTINCT FROM '09d2137ddc465672f171a8b8394de85c' THEN RAISE EXCEPTION 'R2 catalog source drift: public.confirm_line_draft_media_delete(uuid,uuid,uuid,uuid[])'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.confirm_site_purge_cleanup(uuid)')) IS DISTINCT FROM 'c345945e674788d8241b340e60267dc2' THEN RAISE EXCEPTION 'R2 catalog source drift: public.confirm_site_purge_cleanup(uuid)'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.get_site_purge_cleanup(uuid)')) IS DISTINCT FROM 'ff4dde93fa473b76135d70709fe71ba3' THEN RAISE EXCEPTION 'R2 catalog source drift: public.get_site_purge_cleanup(uuid)'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.guard_finance_attachment_delete_intent()')) IS DISTINCT FROM 'e7f39953281d40bba70c6557ddc0e4f8' THEN RAISE EXCEPTION 'R2 catalog source drift: public.guard_finance_attachment_delete_intent()'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.prepare_construction_photo_delete(uuid[])')) IS DISTINCT FROM 'dab9aa528d1cd8726d2cb0f0014f0f4f' THEN RAISE EXCEPTION 'R2 catalog source drift: public.prepare_construction_photo_delete(uuid[])'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.prepare_line_draft_media_delete(uuid,uuid,uuid)')) IS DISTINCT FROM 'afb55c750d2d2d11a69452347746f461' THEN RAISE EXCEPTION 'R2 catalog source drift: public.prepare_line_draft_media_delete(uuid,uuid,uuid)'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.submit_line_cash_atomic(uuid,uuid,uuid,text)')) IS DISTINCT FROM '66f7b8f3f740fefdbcb3c3033065d712' THEN RAISE EXCEPTION 'R2 catalog source drift: public.submit_line_cash_atomic(uuid,uuid,uuid,text)'; END IF;
END $$;

CREATE OR REPLACE FUNCTION private.field_finance_media_plan(p_expense_ids uuid[], p_receipt_ids uuid[], p_advance_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
 v_org uuid:=public.current_user_org_id();
 v_result jsonb;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then
  raise exception '無權查閱案件附件' using errcode='42501';
 end if;
 with
 site_expenses as (select id,receipt_photo_path from public.expense_reports where organization_id=v_org and id=any(p_expense_ids)),
 site_receipts as (select r.id,r.proof_photo_path from public.cash_receipt_reports r
   where r.organization_id=v_org and r.id=any(p_receipt_ids)),
 site_advances as (select a.id,a.receipt_photo_path from public.employee_advances a where a.organization_id=v_org
   and a.id=any(p_advance_ids)),
 site_submissions as (select d.id,d.profile_id,d.cash_submission_batch_id as batch_id,d.cash_submission_result,d.updated_at from public.line_flow_drafts d
   where d.organization_id=v_org and d.flow_type='purchase' and d.flow_status='completed'
   and ((d.cash_submission_result->>'kind'='expense' and exists(select 1 from site_expenses e where e.id::text=d.cash_submission_result->>'id'))
     or (d.cash_submission_result->>'kind'='receipt' and exists(select 1 from site_receipts r where r.id::text=d.cash_submission_result->>'id')))),
 site_batches as (select batch_id,profile_id from site_submissions where batch_id is not null),
 site_active_drafts as (select d.id,d.profile_id,d.draft_payload,d.flow_type,d.flow_status,d.updated_at from public.line_flow_drafts d where false),
 active_batches as (
  select distinct d.draft_payload->>'batchId' as batch_id,d.profile_id
  from site_active_drafts d where nullif(d.draft_payload->>'batchId','') is not null
 ),
 raw_paths as (
   select receipt_photo_path as path from site_expenses
   union all select proof_photo_path from site_receipts
   union all select receipt_photo_path from site_advances
   union all select p.storage_path from public.photo_uploads p join site_batches b on b.batch_id=p.batch_id and b.profile_id=p.uploaded_by where p.organization_id=v_org
   union all select p.storage_path from public.photo_uploads p join active_batches b on b.batch_id=p.batch_id::text and b.profile_id=p.uploaded_by where p.organization_id=v_org
 ),
 paths as (select distinct path from raw_paths where nullif(btrim(path),'') is not null),
 classified as (
   select x.path,
    exists(select 1 from r2_private.site_media_catalog o where o.bucket_id='site-photos' and o.name=x.path) as catalog_present,
    coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'site_id',p.site_id,'uploaded_by',p.uploaded_by,'source',p.source,'batch_id',p.batch_id,'deletion_requested_at',p.deletion_requested_at,'deletion_requested_by',p.deletion_requested_by) order by p.id) from public.photo_uploads p where p.storage_path=x.path),'[]'::jsonb) as photo_refs,
    coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'organization_id',r.organization_id,'site_id',r.site_id) order by r.id)
      from public.construction_reports r join public.photo_uploads p on p.id=r.photo_upload_id where p.storage_path=x.path),'[]'::jsonb) as report_refs,
    coalesce((select jsonb_agg(o.catalog_record order by o.id) from r2_private.site_media_catalog o where o.bucket_id='site-photos' and o.name=x.path),'[]'::jsonb) as catalog_rows,
    not exists(select 1 from public.photo_uploads p where p.storage_path=x.path and p.organization_id=v_org) as missing_registration,
    exists(select 1 from public.photo_uploads p where p.storage_path=x.path and p.deletion_requested_at is not null) as deletion_in_progress,
    (split_part(x.path,'/',1) is distinct from v_org::text or split_part(x.path,'/',2)='' or split_part(x.path,'/',3)='' or x.path ~ '(^|/)(\.{1,2})(/|$)' or position(chr(92) in x.path)>0
     or exists(select 1 from public.photo_uploads p where p.storage_path=x.path and split_part(x.path,'/',2) is distinct from p.uploaded_by::text)) as invalid_org_prefix,
    (exists(select 1 from public.photo_uploads p where p.storage_path=x.path and (p.organization_id is distinct from v_org or p.site_id is not null))
     or (select count(*) from public.photo_uploads p where p.storage_path=x.path)>1
     or exists(select 1 from public.construction_reports r join public.photo_uploads p on p.id=r.photo_upload_id where p.storage_path=x.path and true)
     or exists(select 1 from public.expense_reports e where e.receipt_photo_path=x.path and not exists(select 1 from site_expenses s where s.id=e.id))
     or exists(select 1 from public.cash_receipt_reports r where r.proof_photo_path=x.path and not exists(select 1 from site_receipts s where s.id=r.id))
     or exists(select 1 from public.employee_advances a where a.receipt_photo_path=x.path and not exists(select 1 from site_advances s where s.id=a.id))
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.cash_submission_batch_id=p.batch_id and d.profile_id=p.uploaded_by and d.organization_id=p.organization_id
       where p.storage_path=x.path and d.cash_submission_result is not null
       and not exists(select 1 from site_batches b where b.batch_id=p.batch_id and b.profile_id=p.uploaded_by and p.organization_id=v_org))
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.organization_id=p.organization_id and d.profile_id=p.uploaded_by and d.cash_submission_batch_id=p.batch_id
       where p.storage_path=x.path and p.batch_id is not null and d.cash_submission_result is null)
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.draft_payload->>'batchId'=p.batch_id::text
       where p.storage_path=x.path and p.batch_id is not null and not exists(select 1 from site_active_drafts a where a.id=d.id))
    ) as shared_or_conflicting
   from paths x
 )
 select jsonb_build_object('submitted_line_batches',(select count(distinct batch_id) from site_batches),
  'submitted_drafts',coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from site_submissions d),'[]'::jsonb),
  'active_drafts',coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from site_active_drafts d),'[]'::jsonb),
  'paths',coalesce(jsonb_agg(jsonb_build_object('path',path,'catalog_present',catalog_present,
   'photo_refs',photo_refs,'report_refs',report_refs,'catalog_rows',catalog_rows,'missing_registration',missing_registration,
   'deletion_in_progress',deletion_in_progress,'invalid_org_prefix',invalid_org_prefix,
   'shared_or_conflicting',shared_or_conflicting,
   'disposition',case when shared_or_conflicting then 'preserve_shared'
     when invalid_org_prefix or missing_registration or deletion_in_progress then 'manual_review'
     when not catalog_present then 'catalog_missing' else 'eligible' end) order by path),'[]'::jsonb))
 into v_result from classified;
 return v_result;
end $function$;

CREATE OR REPLACE FUNCTION private.site_purge_media_plan(p_site_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
 v_org uuid:=public.current_user_org_id();
 v_result jsonb;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false)
 or not exists(select 1 from public.sites where id=p_site_id and organization_id=v_org) then
  raise exception '無權查閱案件附件' using errcode='42501';
 end if;
 with
 site_expenses as (select id,receipt_photo_path from public.expense_reports where organization_id=v_org and site_id=p_site_id),
 site_receipts as (select r.id,r.proof_photo_path from public.cash_receipt_reports r
   where r.organization_id=v_org and (r.site_id=p_site_id or exists(select 1 from public.quotations q where q.id=r.quotation_id and q.organization_id=v_org and q.project_id=p_site_id))),
 site_advances as (select a.id,a.receipt_photo_path from public.employee_advances a where a.organization_id=v_org
   and (a.site_id=p_site_id or exists(select 1 from site_expenses e where e.id=a.expense_report_id))),
 site_submissions as (select d.id,d.profile_id,d.cash_submission_batch_id as batch_id,d.cash_submission_result,d.updated_at from public.line_flow_drafts d
   where d.organization_id=v_org and d.flow_type='purchase' and d.flow_status='completed'
   and ((d.cash_submission_result->>'kind'='expense' and exists(select 1 from site_expenses e where e.id::text=d.cash_submission_result->>'id'))
     or (d.cash_submission_result->>'kind'='receipt' and exists(select 1 from site_receipts r where r.id::text=d.cash_submission_result->>'id')))),
 site_batches as (select batch_id,profile_id from site_submissions where batch_id is not null),
 site_active_drafts as (
  select d.id,d.profile_id,d.draft_payload,d.flow_type,d.flow_status,d.updated_at
  from public.line_flow_drafts d where d.organization_id=v_org
  and d.draft_payload->>'siteId'=p_site_id::text and d.cash_submission_result is null
  and d.cash_submission_batch_id is null and d.flow_type in ('purchase','photo_upload')
  and d.flow_status in ('collecting','awaiting_confirmation','paused')
  and coalesce(d.draft_payload->>'misc','false')='false'
 ),
 active_batches as (
  select distinct d.draft_payload->>'batchId' as batch_id,d.profile_id
  from site_active_drafts d where nullif(d.draft_payload->>'batchId','') is not null
 ),
 raw_paths as (
   select storage_path as path from public.photo_uploads where organization_id=v_org and site_id=p_site_id
   union all select p.storage_path from public.construction_reports r join public.photo_uploads p on p.id=r.photo_upload_id where r.organization_id=v_org and r.site_id=p_site_id
   union all select receipt_photo_path from site_expenses
   union all select proof_photo_path from site_receipts
   union all select receipt_photo_path from site_advances
   union all select p.storage_path from public.photo_uploads p join site_batches b on b.batch_id=p.batch_id and b.profile_id=p.uploaded_by where p.organization_id=v_org
   union all select p.storage_path from public.photo_uploads p join active_batches b on b.batch_id=p.batch_id::text and b.profile_id=p.uploaded_by where p.organization_id=v_org
 ),
 paths as (select distinct path from raw_paths where nullif(btrim(path),'') is not null),
 classified as (
   select x.path,
    exists(select 1 from r2_private.site_media_catalog o where o.bucket_id='site-photos' and o.name=x.path) as catalog_present,
    coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'site_id',p.site_id,'uploaded_by',p.uploaded_by,'source',p.source,'batch_id',p.batch_id,'deletion_requested_at',p.deletion_requested_at,'deletion_requested_by',p.deletion_requested_by) order by p.id) from public.photo_uploads p where p.storage_path=x.path),'[]'::jsonb) as photo_refs,
    coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'organization_id',r.organization_id,'site_id',r.site_id) order by r.id)
      from public.construction_reports r join public.photo_uploads p on p.id=r.photo_upload_id where p.storage_path=x.path),'[]'::jsonb) as report_refs,
    coalesce((select jsonb_agg(o.catalog_record order by o.id) from r2_private.site_media_catalog o where o.bucket_id='site-photos' and o.name=x.path),'[]'::jsonb) as catalog_rows,
    not exists(select 1 from public.photo_uploads p where p.storage_path=x.path and p.organization_id=v_org) as missing_registration,
    exists(select 1 from public.photo_uploads p where p.storage_path=x.path and p.deletion_requested_at is not null) as deletion_in_progress,
    (split_part(x.path,'/',1) is distinct from v_org::text or split_part(x.path,'/',2)='' or split_part(x.path,'/',3)='' or x.path ~ '(^|/)(\.{1,2})(/|$)' or position(chr(92) in x.path)>0
     or exists(select 1 from public.photo_uploads p where p.storage_path=x.path and split_part(x.path,'/',2) is distinct from p.uploaded_by::text)) as invalid_org_prefix,
    (exists(select 1 from public.photo_uploads p where p.storage_path=x.path and (p.organization_id is distinct from v_org or (p.site_id is not null and p.site_id<>p_site_id)))
     or (select count(*) from public.photo_uploads p where p.storage_path=x.path)>1
     or exists(select 1 from public.construction_reports r join public.photo_uploads p on p.id=r.photo_upload_id where p.storage_path=x.path and (r.organization_id is distinct from v_org or r.site_id is distinct from p_site_id))
     or exists(select 1 from public.expense_reports e where e.receipt_photo_path=x.path and not exists(select 1 from site_expenses s where s.id=e.id))
     or exists(select 1 from public.cash_receipt_reports r where r.proof_photo_path=x.path and not exists(select 1 from site_receipts s where s.id=r.id))
     or exists(select 1 from public.employee_advances a where a.receipt_photo_path=x.path and not exists(select 1 from site_advances s where s.id=a.id))
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.cash_submission_batch_id=p.batch_id and d.profile_id=p.uploaded_by and d.organization_id=p.organization_id
       where p.storage_path=x.path and d.cash_submission_result is not null
       and not exists(select 1 from site_batches b where b.batch_id=p.batch_id and b.profile_id=p.uploaded_by and p.organization_id=v_org))
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.organization_id=p.organization_id and d.profile_id=p.uploaded_by and d.cash_submission_batch_id=p.batch_id
       where p.storage_path=x.path and p.batch_id is not null and d.cash_submission_result is null)
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.draft_payload->>'batchId'=p.batch_id::text
       where p.storage_path=x.path and p.batch_id is not null and not exists(select 1 from site_active_drafts a where a.id=d.id))
    ) as shared_or_conflicting
   from paths x
 )
 select jsonb_build_object('submitted_line_batches',(select count(distinct batch_id) from site_batches),
  'submitted_drafts',coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from site_submissions d),'[]'::jsonb),
  'active_drafts',coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from site_active_drafts d),'[]'::jsonb),
  'paths',coalesce(jsonb_agg(jsonb_build_object('path',path,'catalog_present',catalog_present,
   'photo_refs',photo_refs,'report_refs',report_refs,'catalog_rows',catalog_rows,'missing_registration',missing_registration,
   'deletion_in_progress',deletion_in_progress,'invalid_org_prefix',invalid_org_prefix,
   'shared_or_conflicting',shared_or_conflicting,
   'disposition',case when shared_or_conflicting then 'preserve_shared'
     when invalid_org_prefix or missing_registration or deletion_in_progress then 'manual_review'
     when not catalog_present then 'catalog_missing' else 'eligible' end) order by path),'[]'::jsonb))
 into v_result from classified;
 return v_result;
end $function$;

CREATE OR REPLACE FUNCTION private.temporary_location_media_plan(p_temp_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
 v_org uuid:=public.current_user_org_id();
 v_result jsonb;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false)
 or not exists(select 1 from public.temporary_locations where id=p_temp_id and organization_id=v_org) then
  raise exception '無權查閱案件附件' using errcode='42501';
 end if;
 with
 site_expenses as (select id,receipt_photo_path from public.expense_reports where organization_id=v_org and temporary_location_id=p_temp_id),
 site_receipts as (select r.id,r.proof_photo_path from public.cash_receipt_reports r
   where r.organization_id=v_org and r.temporary_location_id=p_temp_id),
 site_advances as (select a.id,a.receipt_photo_path from public.employee_advances a where a.organization_id=v_org
   and a.temporary_location_id=p_temp_id),
 site_submissions as (select d.id,d.profile_id,d.cash_submission_batch_id as batch_id,d.cash_submission_result,d.updated_at from public.line_flow_drafts d
   where d.organization_id=v_org and d.flow_type='purchase' and d.flow_status='completed'
   and ((d.cash_submission_result->>'kind'='expense' and exists(select 1 from site_expenses e where e.id::text=d.cash_submission_result->>'id'))
     or (d.cash_submission_result->>'kind'='receipt' and exists(select 1 from site_receipts r where r.id::text=d.cash_submission_result->>'id')))),
 site_batches as (select batch_id,profile_id from site_submissions where batch_id is not null),
 site_active_drafts as (select d.id,d.profile_id,d.draft_payload,d.flow_type,d.flow_status,d.updated_at from public.line_flow_drafts d where false),
 active_batches as (
  select distinct d.draft_payload->>'batchId' as batch_id,d.profile_id
  from site_active_drafts d where nullif(d.draft_payload->>'batchId','') is not null
 ),
 raw_paths as (
   select receipt_photo_path as path from site_expenses
   union all select proof_photo_path from site_receipts
   union all select receipt_photo_path from site_advances
   union all select p.storage_path from public.photo_uploads p join site_batches b on b.batch_id=p.batch_id and b.profile_id=p.uploaded_by where p.organization_id=v_org
   union all select p.storage_path from public.photo_uploads p join active_batches b on b.batch_id=p.batch_id::text and b.profile_id=p.uploaded_by where p.organization_id=v_org
 ),
 paths as (select distinct path from raw_paths where nullif(btrim(path),'') is not null),
 classified as (
   select x.path,
    exists(select 1 from r2_private.site_media_catalog o where o.bucket_id='site-photos' and o.name=x.path) as catalog_present,
    coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'site_id',p.site_id,'uploaded_by',p.uploaded_by,'source',p.source,'batch_id',p.batch_id,'deletion_requested_at',p.deletion_requested_at,'deletion_requested_by',p.deletion_requested_by) order by p.id) from public.photo_uploads p where p.storage_path=x.path),'[]'::jsonb) as photo_refs,
    coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'organization_id',r.organization_id,'site_id',r.site_id) order by r.id)
      from public.construction_reports r join public.photo_uploads p on p.id=r.photo_upload_id where p.storage_path=x.path),'[]'::jsonb) as report_refs,
    coalesce((select jsonb_agg(o.catalog_record order by o.id) from r2_private.site_media_catalog o where o.bucket_id='site-photos' and o.name=x.path),'[]'::jsonb) as catalog_rows,
    not exists(select 1 from public.photo_uploads p where p.storage_path=x.path and p.organization_id=v_org) as missing_registration,
    exists(select 1 from public.photo_uploads p where p.storage_path=x.path and p.deletion_requested_at is not null) as deletion_in_progress,
    (split_part(x.path,'/',1) is distinct from v_org::text or split_part(x.path,'/',2)='' or split_part(x.path,'/',3)='' or x.path ~ '(^|/)(\.{1,2})(/|$)' or position(chr(92) in x.path)>0
     or exists(select 1 from public.photo_uploads p where p.storage_path=x.path and split_part(x.path,'/',2) is distinct from p.uploaded_by::text)) as invalid_org_prefix,
    (exists(select 1 from public.photo_uploads p where p.storage_path=x.path and (p.organization_id is distinct from v_org or p.site_id is not null))
     or (select count(*) from public.photo_uploads p where p.storage_path=x.path)>1
     or exists(select 1 from public.construction_reports r join public.photo_uploads p on p.id=r.photo_upload_id where p.storage_path=x.path and true)
     or exists(select 1 from public.expense_reports e where e.receipt_photo_path=x.path and not exists(select 1 from site_expenses s where s.id=e.id))
     or exists(select 1 from public.cash_receipt_reports r where r.proof_photo_path=x.path and not exists(select 1 from site_receipts s where s.id=r.id))
     or exists(select 1 from public.employee_advances a where a.receipt_photo_path=x.path and not exists(select 1 from site_advances s where s.id=a.id))
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.cash_submission_batch_id=p.batch_id and d.profile_id=p.uploaded_by and d.organization_id=p.organization_id
       where p.storage_path=x.path and d.cash_submission_result is not null
       and not exists(select 1 from site_batches b where b.batch_id=p.batch_id and b.profile_id=p.uploaded_by and p.organization_id=v_org))
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.organization_id=p.organization_id and d.profile_id=p.uploaded_by and d.cash_submission_batch_id=p.batch_id
       where p.storage_path=x.path and p.batch_id is not null and d.cash_submission_result is null)
     or exists(select 1 from public.photo_uploads p join public.line_flow_drafts d on d.draft_payload->>'batchId'=p.batch_id::text
       where p.storage_path=x.path and p.batch_id is not null and not exists(select 1 from site_active_drafts a where a.id=d.id))
    ) as shared_or_conflicting
   from paths x
 )
 select jsonb_build_object('submitted_line_batches',(select count(distinct batch_id) from site_batches),
  'submitted_drafts',coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from site_submissions d),'[]'::jsonb),
  'active_drafts',coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from site_active_drafts d),'[]'::jsonb),
  'paths',coalesce(jsonb_agg(jsonb_build_object('path',path,'catalog_present',catalog_present,
   'photo_refs',photo_refs,'report_refs',report_refs,'catalog_rows',catalog_rows,'missing_registration',missing_registration,
   'deletion_in_progress',deletion_in_progress,'invalid_org_prefix',invalid_org_prefix,
   'shared_or_conflicting',shared_or_conflicting,
   'disposition',case when shared_or_conflicting then 'preserve_shared'
     when invalid_org_prefix or missing_registration or deletion_in_progress then 'manual_review'
     when not catalog_present then 'catalog_missing' else 'eligible' end) order by path),'[]'::jsonb))
 into v_result from classified;
 return v_result;
end $function$;

CREATE OR REPLACE FUNCTION public.confirm_construction_photo_delete(p_ids uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_count integer;
begin
 perform private.check_construction_photo_delete(p_ids);
 if exists(select 1 from public.photo_uploads p where p.id=any(p_ids)
 and (p.deletion_requested_at is null or p.deletion_requested_by is distinct from auth.uid()
 or exists(select 1 from r2_private.site_media_catalog o where o.bucket_id='site-photos' and o.name=p.storage_path)))
 then raise exception '照片檔案尚未確認刪除，請重新整理後人工確認'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 select p.organization_id,'photo.delete',auth.uid(),a.name,'photo_upload',p.id::text,
 jsonb_build_object('storagePath',p.storage_path,'siteId',p.site_id,'uploadedBy',p.uploaded_by)::text,'ok'
 from public.photo_uploads p join public.profiles a on a.id=auth.uid() where p.id=any(p_ids);
 delete from public.photo_uploads where id=any(p_ids);
 get diagnostics v_count=row_count;
 if v_count<>cardinality(p_ids) then raise exception '照片紀錄刪除未完成'; end if;
 return v_count;
end $function$;

CREATE OR REPLACE FUNCTION public.confirm_line_draft_media_delete(p_org uuid, p_user uuid, p_batch uuid, p_ids uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_count integer;
begin
 if p_ids is null or cardinality(p_ids)=0 or array_position(p_ids,null) is not null or cardinality(p_ids)<>(select count(distinct x) from unnest(p_ids) x) then raise exception '草稿照片識別無效'; end if;
 perform 1 from public.photo_uploads p where id=any(p_ids) and organization_id=p_org and uploaded_by=p_user and batch_id=p_batch and status='pending' and source='line' order by id for update;
 get diagnostics v_count=row_count;
 if v_count<>cardinality(p_ids) or exists(select 1 from public.photo_uploads p where id=any(p_ids) and (
 p.deletion_requested_at is null or p.deletion_requested_by is distinct from p_user
 or public.photo_path_is_finance(p.storage_path)
 or exists(select 1 from public.construction_reports r where r.photo_upload_id=p.id)
 or exists(select 1 from r2_private.site_media_catalog o where o.bucket_id='site-photos' and o.name=p.storage_path)
 )) then raise exception '草稿照片刪除未確認'; end if;
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
 select p.organization_id,'photo.draft_delete',p_user,a.name,'photo_upload',p.id::text,jsonb_build_object('storagePath',p.storage_path,'batchId',p.batch_id)::text,'ok'
 from public.photo_uploads p join public.profiles a on a.id=p_user where p.id=any(p_ids);
 delete from public.photo_uploads where id=any(p_ids);
 get diagnostics v_count=row_count;
 if v_count<>cardinality(p_ids) then raise exception '草稿照片刪除未完成'; end if;
 return v_count;
end $function$;

CREATE OR REPLACE FUNCTION public.confirm_site_purge_cleanup(p_site_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_rows jsonb; v_count integer;
begin
 v_rows:=public.get_site_purge_cleanup(p_site_id);
 perform 1 from private.site_purge_media_cleanup c where c.site_id=p_site_id and c.organization_id=v_org order by c.storage_path for update;
 if exists(select 1 from private.site_purge_media_cleanup c where c.site_id=p_site_id and c.organization_id=v_org and c.confirmed_at is null
  and (exists(select 1 from r2_private.site_media_catalog o where o.bucket_id='site-photos' and o.name=c.storage_path)
   or exists(select 1 from public.photo_uploads p where p.storage_path=c.storage_path)
   or exists(select 1 from public.expense_reports e where e.receipt_photo_path=c.storage_path)
   or exists(select 1 from public.cash_receipt_reports r where r.proof_photo_path=c.storage_path)
   or exists(select 1 from public.employee_advances a where a.receipt_photo_path=c.storage_path)))
 then raise exception '附件尚未確認清除，請人工核對'; end if;
 update private.site_purge_media_cleanup set confirmed_at=now()
 where site_id=p_site_id and organization_id=v_org and confirmed_at is null;
 get diagnostics v_count=row_count;
 if v_count>0 then
  insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,before_json,result)
  select v_org,'site.media_cleanup',auth.uid(),p.name,'site',p_site_id::text,jsonb_build_object('confirmed_count',v_count)::text,'ok'
  from public.profiles p where p.id=auth.uid() and p.organization_id=v_org;
 end if;
 return v_count;
end $function$;

CREATE OR REPLACE FUNCTION public.get_site_purge_cleanup(p_site_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_org uuid:=public.current_user_org_id(); v_rows jsonb;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false)
 or not coalesce(public.current_user_feature_enabled('site_delete'),false)
 or not exists(select 1 from private.site_purge_media_cleanup c where c.site_id=p_site_id and c.organization_id=v_org)
 then raise exception '找不到附件清除紀錄或無權操作' using errcode='42501'; end if;
 if exists(select 1 from private.site_purge_media_cleanup c join r2_private.site_media_catalog o on o.bucket_id='site-photos' and o.name=c.storage_path
  where c.site_id=p_site_id and c.organization_id=v_org and c.confirmed_at is null
   and not r2_private.purge_cleanup_allowed(c.storage_path))
 then raise exception '附件已變更或重新引用，請人工確認'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('storage_path',c.storage_path,'object_exists',
  exists(select 1 from r2_private.site_media_catalog o where o.bucket_id='site-photos' and o.name=c.storage_path))
  order by c.storage_path),'[]'::jsonb) into v_rows
 from private.site_purge_media_cleanup c where c.site_id=p_site_id and c.organization_id=v_org and c.confirmed_at is null;
 return v_rows;
end $function$;

CREATE OR REPLACE FUNCTION public.guard_finance_attachment_delete_intent()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_path text; v_old_path text; v_requested timestamptz;
begin
 if tg_table_name='cash_receipt_reports' then
  v_path:=new.proof_photo_path;
  if tg_op='UPDATE' then v_old_path:=old.proof_photo_path; end if;
 else
  v_path:=new.receipt_photo_path;
  if tg_op='UPDATE' then v_old_path:=old.receipt_photo_path; end if;
 end if;
 if nullif(btrim(v_path),'') is null or (tg_op='UPDATE' and v_path is not distinct from v_old_path) then return new; end if;
 select p.deletion_requested_at into v_requested from public.photo_uploads p
 where p.organization_id=new.organization_id and p.storage_path=v_path for update;
 if not found or v_requested is not null or not r2_private.media_ready(v_path) then raise exception '帳務附件不存在或正在刪除，請重新確認'; end if;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION public.prepare_construction_photo_delete(p_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_result jsonb;
begin
 perform private.check_construction_photo_delete(p_ids);
 update public.photo_uploads set deletion_requested_at=coalesce(deletion_requested_at,clock_timestamp()),deletion_requested_by=auth.uid()
 where id=any(p_ids);
 select jsonb_agg(jsonb_build_object('id',p.id,'storage_path',p.storage_path,'object_exists',
   exists(select 1 from r2_private.site_media_catalog o where o.bucket_id='site-photos' and o.name=p.storage_path)) order by p.id)
 into v_result from public.photo_uploads p where p.id=any(p_ids);
 return v_result;
end $function$;

CREATE OR REPLACE FUNCTION public.prepare_line_draft_media_delete(p_org uuid, p_user uuid, p_batch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_ids uuid[]; v_result jsonb;
begin
 if p_org is null or p_user is null or p_batch is null or not exists(select 1 from public.profiles where id=p_user and organization_id=p_org) then raise exception '草稿身分不符'; end if;
 perform 1 from public.photo_uploads p where p.organization_id=p_org and p.uploaded_by=p_user and p.batch_id=p_batch and p.status='pending' and p.source='line' order by p.id for update;
 select coalesce(array_agg(p.id order by p.id),array[]::uuid[]) into v_ids from public.photo_uploads p
 where p.organization_id=p_org and p.uploaded_by=p_user and p.batch_id=p_batch and p.status='pending' and p.source='line'
 and not public.photo_path_is_finance(p.storage_path)
 and not exists(select 1 from public.construction_reports r where r.photo_upload_id=p.id);
 if exists(select 1 from public.photo_uploads p where p.id=any(v_ids) and (
  split_part(p.storage_path,'/',1) is distinct from p_org::text or split_part(p.storage_path,'/',2) is distinct from p_user::text
  or nullif(btrim(p.storage_path),'') is null
  or exists(select 1 from public.photo_uploads other where other.storage_path=p.storage_path and other.id<>p.id)
  or (p.deletion_requested_at is not null and p.deletion_requested_by is distinct from p_user)
 )) then raise exception '草稿照片路徑或刪除身分不符'; end if;
 update public.photo_uploads set deletion_requested_at=coalesce(deletion_requested_at,clock_timestamp()),deletion_requested_by=p_user where id=any(v_ids);
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'storage_path',p.storage_path,'object_exists',
 exists(select 1 from r2_private.site_media_catalog o where o.bucket_id='site-photos' and o.name=p.storage_path)) order by p.id),'[]'::jsonb) into v_result
 from public.photo_uploads p where id=any(v_ids);
 return v_result;
end $function$;

CREATE OR REPLACE FUNCTION public.submit_line_cash_atomic(p_draft_id uuid, p_org uuid, p_user uuid, p_line_user_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
 d public.line_flow_drafts%rowtype;
 a public.profiles%rowtype;
 p jsonb;
 v_kind text; v_site uuid; v_site_name text; v_location text; v_item text;
 v_batch uuid; v_path text; v_paths text[];
 v_amount numeric(14,2); v_threshold numeric(14,2); v_needs_review boolean;
 v_result jsonb; v_id uuid; v_status text; v_place text; v_count integer;
begin
 select * into a from public.profiles where id=p_user and organization_id=p_org and line_user_id=p_line_user_id and coalesce(account_status,'active')='active';
 if not found or nullif(p_line_user_id,'') is null then raise exception 'LINE 身分驗證失敗' using errcode='42501'; end if;
 select * into d from public.line_flow_drafts where id=p_draft_id and organization_id=p_org and profile_id=p_user and line_user_id=p_line_user_id and flow_type='purchase' for update;
 if not found then raise exception '找不到記帳草稿' using errcode='42501'; end if;
 if d.cash_submission_result is not null then return d.cash_submission_result; end if;
 if not d.cash_atomic_ready then raise exception '舊版記帳草稿需先由管理員確認是否已送出'; end if;
 if d.flow_status not in ('collecting','awaiting_confirmation','paused') or coalesce(d.current_step,'') not in ('attach_receipt','confirm') or d.last_activity_at < clock_timestamp()-interval '24 hours' then raise exception '記帳草稿未達送出條件或已過期'; end if;
 p:=d.draft_payload;
 v_kind:=p->>'kind';
 if coalesce(v_kind,'') not in ('expense','receipt') then raise exception '記帳類型無效'; end if;
 if coalesce(p->>'amount','') !~ '^[0-9]+([.][0-9]{1,2})?$' then raise exception '金額無效'; end if;
 v_amount:=(p->>'amount')::numeric;
 if v_amount<=0 then raise exception '金額無效'; end if;
 if coalesce(p->>'misc','false')='true' or nullif(p->>'siteId','') is null then
  v_site_name:='雜項（無工地）';
 else
  v_site:=(p->>'siteId')::uuid;
  select name into v_site_name from public.sites where id=v_site and organization_id=p_org and status in ('active','pending_close','warranty') for update;
  if not found or (not(coalesce(a.role::text,'') in ('boss','owner','admin') or coalesce(a.access_template,'') in ('owner','admin'))
   and exists(select 1 from public.site_members where organization_id=p_org)
   and not exists(select 1 from public.site_members where organization_id=p_org and site_id=v_site and user_id=p_user)) then raise exception '無權存取此工地' using errcode='42501'; end if;
 end if;
 v_location:=nullif(btrim(p->>'locationText'),'');
 v_place:=v_site_name||case when v_location is null then '' else '（'||v_location||'）' end;
 v_batch:=nullif(p->>'batchId','')::uuid;
 v_path:=coalesce(nullif(p->>'receiptPhotoPath',''),nullif(p->'receiptPaths'->>0,''));
 if p ? 'receiptPaths' and jsonb_typeof(p->'receiptPaths') <> 'array' then raise exception '收據清單無效'; end if;
 select coalesce(array_agg(distinct x),array[]::text[]) into v_paths from jsonb_array_elements_text(coalesce(p->'receiptPaths','[]'::jsonb)) x;
 if v_path is not null and not(v_path=any(v_paths)) then v_paths:=array_append(v_paths,v_path); end if;
 if cardinality(v_paths)>0 or v_batch is not null then
  if v_batch is null then raise exception '收據缺少批次識別'; end if;
  perform 1 from public.photo_uploads q where q.organization_id=p_org and q.uploaded_by=p_user and q.batch_id=v_batch order by q.id for update;
  if exists(select 1 from public.photo_uploads q where q.organization_id=p_org and q.uploaded_by=p_user and q.batch_id=v_batch and (
   q.status<>'pending' or q.source<>'line' or q.deletion_requested_at is not null or public.photo_path_is_finance(q.storage_path)
   or split_part(q.storage_path,'/',1) is distinct from p_org::text or split_part(q.storage_path,'/',2) is distinct from p_user::text
   or not r2_private.media_ready(q.storage_path)
  )) or exists(select 1 from unnest(v_paths) x where not exists(select 1 from public.photo_uploads q where q.organization_id=p_org and q.uploaded_by=p_user and q.batch_id=v_batch and q.storage_path=x)) then raise exception '收據附件尚未確認，請重新確認草稿'; end if;
  if v_path is null then raise exception '收據缺少主要附件識別'; end if;
 end if;
 if v_kind='expense' then
  v_item:=btrim(coalesce(p->>'item',''));
  if length(v_item)<2 then raise exception '支出項目缺失'; end if;
  select report_review_threshold_ntd into v_threshold from public.org_spend_settings where organization_id=p_org;
  v_threshold:=coalesce(v_threshold,3000);
  v_needs_review:=v_amount>=v_threshold;
  v_status:=case when v_needs_review then 'pending_review' else 'confirmed' end;
  insert into public.expense_reports(organization_id,site_id,site_name,location_text,item,amount,receipt_photo_path,status,reported_by,reported_by_name,reviewed_by,reviewed_at,review_note)
  values(p_org,v_site,v_site_name,v_location,v_item,v_amount,v_path,v_status,p_user,a.name,
   case when v_needs_review then null else p_user end,case when v_needs_review then null else now() end,
   case when v_needs_review then null else '小額免審（門檻 NT$'||v_threshold::text||'）' end) returning id into v_id;
 else
  v_needs_review:=true; v_status:='pending_confirm';
  insert into public.cash_receipt_reports(organization_id,site_id,site_name,location_text,amount,source_note,proof_photo_path,status,reported_by,reported_by_name)
  values(p_org,v_site,v_site_name,v_location,v_amount,nullif(p->>'sourceNote',''),v_path,v_status,p_user,a.name) returning id into v_id;
 end if;
 if v_batch is not null then
  update public.photo_uploads set status='linked' where organization_id=p_org and uploaded_by=p_user and batch_id=v_batch;
 end if;
 v_result:=jsonb_build_object('id',v_id,'kind',v_kind,'status',v_status,'amount',v_amount,'item',v_item,'placeLabel',v_place);
 insert into public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,after_json,result)
 values(p_org,v_kind||'.create',p_user,a.name,case when v_kind='expense' then 'expense_report' else 'cash_receipt' end,v_id::text,
 (v_result||jsonb_build_object('source','line','draftId',d.id,'batchId',v_batch))::text,'ok');
 if v_needs_review then
  insert into public.notices(organization_id,user_id,kind,title,detail,status,unread,href)
  select p_org,b.id,'todo',case when v_kind='expense' then '支出待審核：'||v_item else '收款待確認：NT$'||v_amount::text end,
  'NT$'||v_amount::text||' · '||v_place||'（LINE）','open',true,'/expenses' from public.profiles b
  where b.organization_id=p_org and b.id<>p_user and coalesce(b.account_status,'active')='active'
  and (b.role::text in ('boss','owner') or b.access_template='owner');
 end if;
 update public.line_flow_drafts set flow_status='completed',current_step=null,draft_payload='{}'::jsonb,paused_at=null,expires_at=null,last_activity_at=now(),updated_at=now(),
 cash_submission_result=v_result,cash_submission_batch_id=v_batch where id=d.id;
 if not found then raise exception '草稿完成失敗'; end if;
 return v_result;
end $function$;

COMMIT;
