-- Authorize physical R2 deletion only after existing business deletion intent.
-- Legacy aliases are not activated here; no managed storage metadata writes.
BEGIN;
CREATE FUNCTION r2_private.mark_delete_pending(p_path text,p_org uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE m r2_private.media_objects%ROWTYPE;
BEGIN
 SELECT * INTO m FROM r2_private.media_objects WHERE object_key=p_path AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND OR m.state NOT IN ('stored','delete_pending') OR
    EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='site-photos' AND o.name=p_path)
 THEN RAISE EXCEPTION '檔案狀態不符，需人工確認' USING ERRCODE='42501'; END IF;
 IF m.state='stored' THEN
   UPDATE r2_private.media_objects SET state='delete_pending',updated_at=clock_timestamp() WHERE id=m.id RETURNING * INTO m;
 END IF;
 RETURN jsonb_build_object('id',m.id,'organization_id',m.organization_id,'object_key',m.object_key,'state',m.state);
END $$;
REVOKE ALL ON FUNCTION r2_private.mark_delete_pending(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION workspace_private.r2_prepare_web_delete(p_path text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_org uuid:=public.current_user_org_id(); v_actor uuid:=auth.uid(); p public.photo_uploads%ROWTYPE;
BEGIN
 IF v_actor IS NULL OR v_org IS NULL OR split_part(p_path,'/',1) IS DISTINCT FROM v_org::text
 OR split_part(p_path,'/',3) IS DISTINCT FROM 'r2'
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
CREATE FUNCTION public.r2_prepare_web_delete(p_path text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT workspace_private.r2_prepare_web_delete(p_path);
$$;
REVOKE ALL ON FUNCTION workspace_private.r2_prepare_web_delete(text),public.r2_prepare_web_delete(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION workspace_private.r2_prepare_web_delete(text),public.r2_prepare_web_delete(text) TO authenticated;

CREATE FUNCTION r2_private.prepare_line_delete(p_org uuid,p_user uuid,p_batch uuid,p_path text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE p public.photo_uploads%ROWTYPE;
BEGIN
 IF p_org IS NULL OR p_user IS NULL OR p_batch IS NULL OR split_part(p_path,'/',1) IS DISTINCT FROM p_org::text
 OR split_part(p_path,'/',2) IS DISTINCT FROM p_user::text OR split_part(p_path,'/',3) IS DISTINCT FROM 'r2'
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
CREATE FUNCTION public.r2_prepare_line_delete(p_org uuid,p_user uuid,p_batch uuid,p_path text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT r2_private.prepare_line_delete(p_org,p_user,p_batch,p_path);
$$;
REVOKE ALL ON FUNCTION r2_private.prepare_line_delete(uuid,uuid,uuid,text),public.r2_prepare_line_delete(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION r2_private.prepare_line_delete(uuid,uuid,uuid,text),public.r2_prepare_line_delete(uuid,uuid,uuid,text) TO service_role;
-- Never re-register an object after a site or finance purge has reserved it.
CREATE OR REPLACE FUNCTION r2_private.guard_r2_photo_registration()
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
   OR EXISTS(SELECT 1 FROM private.site_purge_media_cleanup c WHERE c.storage_path=new.storage_path)
 THEN RAISE EXCEPTION 'R2 檔案未確認或身分不符' USING ERRCODE='42501'; END IF;
 RETURN new;
END $$;
COMMIT;
