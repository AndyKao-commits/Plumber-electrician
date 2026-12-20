-- Final provider cutover. All storage.objects contents stay read-only;
-- removing the physical legacy sources is a separate Storage API operation.
BEGIN;
CREATE TABLE r2_private.provider_mode (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 mode text NOT NULL CHECK(mode IN ('legacy','frozen','migrating','r2'))
);
INSERT INTO r2_private.provider_mode(mode) VALUES('legacy');
ALTER TABLE r2_private.provider_mode ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON r2_private.provider_mode FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION workspace_private.r2_media_mode()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT mode FROM r2_private.provider_mode WHERE singleton;
$$;
CREATE FUNCTION public.r2_media_mode()
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT workspace_private.r2_media_mode();
$$;
REVOKE ALL ON FUNCTION workspace_private.r2_media_mode(),public.r2_media_mode() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION workspace_private.r2_media_mode(),public.r2_media_mode() TO authenticated,service_role;
GRANT USAGE ON SCHEMA workspace_private TO service_role;

-- Immutable for normal clients once maintenance begins. Old cached web builds
-- cannot create a legacy object outside the R2 quota ledger.
CREATE POLICY r2_cutover_legacy_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK(bucket_id<>'site-photos' OR public.r2_media_mode()='legacy');
CREATE POLICY r2_cutover_legacy_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
 USING(bucket_id<>'site-photos' OR public.r2_media_mode()='legacy')
 WITH CHECK(bucket_id<>'site-photos' OR public.r2_media_mode()='legacy');
CREATE POLICY r2_cutover_legacy_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
 USING(bucket_id<>'site-photos' OR public.r2_media_mode()='legacy');

-- Only the database operator may transition modes. No public activation RPC.
-- Runtime service functions can read the mode, not change it.
CREATE FUNCTION r2_private.advance_cutover(p_next text)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE current_mode text;
BEGIN
 SELECT mode INTO current_mode FROM r2_private.provider_mode WHERE singleton FOR UPDATE;
 IF current_mode='legacy' AND p_next='frozen' THEN NULL;
 ELSIF current_mode='frozen' AND p_next='legacy' THEN NULL;
 ELSIF current_mode='frozen' AND p_next='migrating' THEN
  -- Hold source catalog stable while verifying the exact copy inventory.
  LOCK TABLE storage.objects IN SHARE MODE;
  IF EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='site-photos' AND NOT EXISTS(
   SELECT 1 FROM r2_private.legacy_copies c WHERE c.source_id=o.id AND c.source_name=o.name
   AND c.source_version=o.version::text AND c.source_updated_at=o.updated_at AND c.state='verified_copy'
   AND c.byte_size::text=o.metadata->>'size' AND c.content_type=o.metadata->>'mimetype'
   AND NOT o.is_delete_marker))
  OR EXISTS(SELECT 1 FROM r2_private.legacy_copies c WHERE c.state<> 'verified_copy' OR NOT EXISTS(
   SELECT 1 FROM storage.objects o WHERE o.bucket_id='site-photos' AND o.id=c.source_id AND o.name=c.source_name
   AND o.version::text=c.source_version AND o.updated_at=c.source_updated_at AND NOT o.is_delete_marker))
  OR EXISTS(SELECT 1 FROM public.line_event_leases WHERE expires_at>clock_timestamp())
  THEN RAISE EXCEPTION 'legacy inventory changed or LINE operation in progress'; END IF;
  UPDATE r2_private.legacy_copies SET state='active' WHERE state='verified_copy';
 ELSIF current_mode='migrating' AND p_next='r2' THEN
  LOCK TABLE storage.objects IN SHARE MODE;
  IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='site-photos')
  OR EXISTS(SELECT 1 FROM r2_private.legacy_copies WHERE state<>'active')
  THEN RAISE EXCEPTION 'legacy objects still present or alias state unconfirmed'; END IF;
 ELSE RAISE EXCEPTION 'invalid provider transition';
 END IF;
 UPDATE r2_private.provider_mode SET mode=p_next WHERE singleton;
 RETURN p_next;
END $$;
REVOKE ALL ON FUNCTION r2_private.advance_cutover(text) FROM PUBLIC,anon,authenticated,service_role;

-- Narrow service-only inventory for the temporary maintenance job. Never
-- return a physical source if its exact catalog snapshot differs.
CREATE FUNCTION r2_private.cutover_inventory()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE m text:=workspace_private.r2_media_mode(); result jsonb;
BEGIN
 IF m NOT IN ('frozen','migrating') THEN RAISE EXCEPTION 'migration not active' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='site-photos' AND NOT EXISTS(
   SELECT 1 FROM r2_private.legacy_copies c WHERE c.source_id=o.id AND c.source_name=o.name
   AND c.source_version=o.version::text AND c.source_updated_at=o.updated_at
   AND c.state=CASE WHEN m='frozen' THEN 'verified_copy' ELSE 'active' END
   AND c.byte_size::text=o.metadata->>'size' AND c.content_type=o.metadata->>'mimetype' AND NOT o.is_delete_marker))
 OR EXISTS(SELECT 1 FROM r2_private.legacy_copies c WHERE c.state IS DISTINCT FROM CASE WHEN m='frozen' THEN 'verified_copy' ELSE 'active' END)
 THEN RAISE EXCEPTION 'source snapshot mismatch'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(c)||jsonb_build_object('source_present',exists(
   SELECT 1 FROM storage.objects o WHERE o.bucket_id='site-photos' AND o.id=c.source_id AND o.name=c.source_name
   AND o.version::text=c.source_version AND o.updated_at=c.source_updated_at AND NOT o.is_delete_marker)) ORDER BY c.source_name),'[]')
 INTO result FROM r2_private.legacy_copies c;
 RETURN jsonb_build_object('mode',m,'sources',result);
END $$;
CREATE FUNCTION public.r2_cutover_inventory()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT r2_private.cutover_inventory();
$$;
REVOKE ALL ON FUNCTION r2_private.cutover_inventory(),public.r2_cutover_inventory() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION r2_private.cutover_inventory(),public.r2_cutover_inventory() TO service_role;

-- Do not allow old metadata registration after maintenance starts, even when
-- a stale service client still has a legacy object name.
CREATE FUNCTION r2_private.block_retired_registration()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF workspace_private.r2_media_mode()<>'legacy' AND split_part(new.storage_path,'/',3)<>'r2'
 AND (tg_op='INSERT' OR new.storage_path IS DISTINCT FROM old.storage_path)
 THEN RAISE EXCEPTION '舊照片儲存已停止' USING ERRCODE='42501'; END IF;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION r2_private.block_retired_registration() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_r2_cutover_retired_registration BEFORE INSERT OR UPDATE OF storage_path ON public.photo_uploads
 FOR EACH ROW EXECUTE FUNCTION r2_private.block_retired_registration();

CREATE OR REPLACE FUNCTION workspace_private.r2_read_locator(p_path text)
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
 -- During source removal the exact legacy row shadows the alias in the
 -- business catalog; the verified R2 copy is already the read provider.
 IF v_key IS NULL AND workspace_private.r2_media_mode()='migrating' THEN
  SELECT c.object_key INTO v_key FROM r2_private.legacy_copies c
  WHERE c.source_name=p_path AND c.state='active'
   AND EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='site-photos'
    AND o.id=c.source_id AND o.name=c.source_name AND o.version::text=c.source_version
    AND o.updated_at=c.source_updated_at AND NOT o.is_delete_marker);
 END IF;
 IF v_key IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('path',p_path,'object_key',v_key);
END $$;
CREATE OR REPLACE FUNCTION r2_private.mark_delete_pending(p_path text,p_org uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE m r2_private.media_objects%ROWTYPE; c r2_private.legacy_copies%ROWTYPE;
BEGIN
 IF workspace_private.r2_media_mode() IN ('frozen','migrating') THEN
  RAISE EXCEPTION '照片儲存切換中' USING ERRCODE='42501';
 END IF;
 IF split_part(p_path,'/',3)<>'r2' THEN
  IF workspace_private.r2_media_mode()<>'r2' OR split_part(p_path,'/',1) IS DISTINCT FROM p_org::text
     OR EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='site-photos' AND o.name=p_path)
  THEN RAISE EXCEPTION '無權清除舊路徑' USING ERRCODE='42501'; END IF;
  SELECT * INTO c FROM r2_private.legacy_copies WHERE source_name=p_path AND state IN ('active','delete_pending') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '找不到已遷移檔案' USING ERRCODE='42501'; END IF;
  UPDATE r2_private.legacy_copies SET state='delete_pending' WHERE source_id=c.source_id AND source_version=c.source_version;
  RETURN jsonb_build_object('id',c.source_id,'organization_id',p_org,'object_key',c.object_key,'state','delete_pending','source_version',c.source_version,'path',p_path);
 END IF;
 SELECT * INTO m FROM r2_private.media_objects WHERE object_key=p_path AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND OR m.state NOT IN ('stored','delete_pending') OR
    EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='site-photos' AND o.name=p_path)
 THEN RAISE EXCEPTION '檔案狀態不符，需人工確認' USING ERRCODE='42501'; END IF;
 IF m.state='stored' THEN
   UPDATE r2_private.media_objects SET state='delete_pending',updated_at=clock_timestamp() WHERE id=m.id RETURNING * INTO m;
 END IF;
 RETURN jsonb_build_object('id',m.id,'organization_id',m.organization_id,'object_key',m.object_key,'state',m.state);
END $$;
CREATE OR REPLACE FUNCTION workspace_private.r2_prepare_web_delete(p_path text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_org uuid:=public.current_user_org_id(); v_actor uuid:=auth.uid(); p public.photo_uploads%ROWTYPE;
BEGIN
 IF v_actor IS NULL OR v_org IS NULL OR split_part(p_path,'/',1) IS DISTINCT FROM v_org::text
 OR (split_part(p_path,'/',3) IS DISTINCT FROM 'r2' AND workspace_private.r2_media_mode()<>'r2')
 OR NOT EXISTS(SELECT 1 FROM public.profiles pr JOIN public.organization_memberships m
   ON m.user_id=workspace_private.account_for(pr.id) AND m.organization_id=pr.organization_id
   WHERE pr.id=v_actor AND pr.organization_id=v_org AND pr.account_status='active' AND NOT pr.must_change_password)
 THEN RAISE EXCEPTION '無權清除檔案' USING ERRCODE='42501'; END IF;
 -- Match the lock order of existing finance/report and photo intent guards:
 -- lock business reference first, then the immutable provider row.
 SELECT * INTO p FROM public.photo_uploads WHERE storage_path=p_path AND organization_id=v_org FOR UPDATE;
 IF FOUND THEN
   PERFORM private.check_construction_photo_delete(ARRAY[p.id]);
   IF p.deletion_requested_at IS NULL OR p.deletion_requested_by IS DISTINCT FROM v_actor
   OR EXISTS(SELECT 1 FROM private.site_purge_media_cleanup c WHERE c.storage_path=p_path AND c.organization_id=v_org)
   THEN RAISE EXCEPTION '請先確認照片刪除' USING ERRCODE='42501'; END IF;
 ELSE
   -- Only a committed, exact-version site purge can delete an unregistered key.
   PERFORM 1 FROM private.site_purge_media_cleanup c
     WHERE c.storage_path=p_path AND c.organization_id=v_org AND c.confirmed_at IS NULL FOR UPDATE;
   IF NOT FOUND OR NOT coalesce(r2_private.purge_cleanup_allowed(p_path),false)
   THEN RAISE EXCEPTION '無有效工地清除紀錄' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN r2_private.mark_delete_pending(p_path,v_org);
END $$;
CREATE OR REPLACE FUNCTION r2_private.prepare_line_delete(p_org uuid,p_user uuid,p_batch uuid,p_path text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE p public.photo_uploads%ROWTYPE;
BEGIN
 IF p_org IS NULL OR p_user IS NULL OR p_batch IS NULL OR split_part(p_path,'/',1) IS DISTINCT FROM p_org::text
 OR split_part(p_path,'/',2) IS DISTINCT FROM p_user::text OR (split_part(p_path,'/',3) IS DISTINCT FROM 'r2' AND workspace_private.r2_media_mode()<>'r2')
 OR NOT EXISTS(SELECT 1 FROM public.profiles pr WHERE pr.id=p_user AND pr.organization_id=p_org)
 THEN RAISE EXCEPTION '草稿身分不符' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM public.photo_uploads WHERE storage_path=p_path AND organization_id=p_org
  AND uploaded_by=p_user AND batch_id=p_batch AND source='line' AND status='pending' FOR UPDATE;
 IF NOT FOUND OR p.deletion_requested_at IS NULL OR p.deletion_requested_by IS DISTINCT FROM p_user
 OR public.photo_path_is_finance(p_path)
 OR EXISTS(SELECT 1 FROM private.site_purge_media_cleanup c WHERE c.storage_path=p_path AND c.organization_id=p_org)
 OR EXISTS(SELECT 1 FROM public.construction_reports r WHERE r.photo_upload_id=p.id)
 THEN RAISE EXCEPTION '草稿照片無有效清除紀錄' USING ERRCODE='42501'; END IF;
 RETURN r2_private.mark_delete_pending(p_path,p_org);
END $$;

CREATE FUNCTION r2_private.confirm_alias_deleted(p_id uuid,p_org uuid,p_path text,p_version text,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c r2_private.legacy_copies%ROWTYPE;
BEGIN
 IF workspace_private.r2_media_mode()<>'r2' OR split_part(p_path,'/',1) IS DISTINCT FROM p_org::text
 OR EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='site-photos' AND o.name=p_path)
 THEN RAISE EXCEPTION '舊檔案清除未確認' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM r2_private.legacy_copies WHERE source_id=p_id AND source_version=p_version AND source_name=p_path
 AND object_key=p_key AND state='delete_pending' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION '舊檔案清除狀態不符' USING ERRCODE='42501'; END IF;
 UPDATE r2_private.legacy_copies SET state='released' WHERE source_id=c.source_id AND source_version=c.source_version;
 RETURN jsonb_build_object('id',c.source_id,'organization_id',p_org,'object_key',c.object_key,'state','released');
END $$;
CREATE FUNCTION public.r2_confirm_alias_deleted(p_id uuid,p_org uuid,p_path text,p_version text,p_key text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT r2_private.confirm_alias_deleted(p_id,p_org,p_path,p_version,p_key);
$$;
REVOKE ALL ON FUNCTION r2_private.confirm_alias_deleted(uuid,uuid,text,text,text),public.r2_confirm_alias_deleted(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION r2_private.confirm_alias_deleted(uuid,uuid,text,text,text),public.r2_confirm_alias_deleted(uuid,uuid,text,text,text) TO service_role;
COMMIT;
