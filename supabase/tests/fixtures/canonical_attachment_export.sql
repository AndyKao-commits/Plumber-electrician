-- Candidate only: inventory of registered, currently readable R2 attachments.
-- The browser still uses the existing authenticated per-file R2 read handler.
CREATE FUNCTION public.candidate_export_attachment_manifest(p_organization uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_account uuid:=auth.uid(); v_actor uuid; v_owner public.profiles%ROWTYPE;
 v_files jsonb; v_count bigint; v_blocked bigint; v_unregistered bigint;
BEGIN
 IF v_account IS NULL OR p_organization IS NULL THEN RAISE EXCEPTION 'owner required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.profiles WHERE id=v_account FOR UPDATE;
 v_actor:=workspace_private.candidate_current_profile();
 SELECT p.* INTO v_owner FROM public.profiles p
 JOIN public.organization_memberships m ON m.user_id=v_account AND m.organization_id=p.organization_id
 WHERE p.id=v_actor AND p.organization_id=p_organization AND p.role::text IN ('boss','owner')
 AND p.account_status='active' AND NOT p.must_change_password AND m.relationship='owner' FOR UPDATE OF p,m;
 IF NOT FOUND OR workspace_private.candidate_current_profile() IS DISTINCT FROM v_owner.id THEN
  RAISE EXCEPTION 'owner required' USING ERRCODE='42501';
 END IF;
 -- One logical path per file even if historical metadata has multiple rows.
 -- Use the same locator and its exact ledger hash, not caller-supplied keys.
 WITH registered AS MATERIALIZED (
  SELECT DISTINCT ON (p.storage_path) p.id,p.storage_path
  FROM public.photo_uploads p WHERE p.organization_id=p_organization
  ORDER BY p.storage_path,p.id LIMIT 10001
 ), located AS MATERIALIZED (
  SELECT p.*,public.r2_read_locator(p.storage_path)->>'object_key' AS object_key FROM registered p
 ), inventory AS (
  SELECT p.id,p.storage_path AS path,
   coalesce(m.byte_size,c.byte_size) AS byte_size,
   coalesce(m.sha256,c.sha256) AS sha256,
   coalesce(m.content_type,c.content_type) AS content_type
  FROM located p
  LEFT JOIN r2_private.media_objects m ON m.object_key=p.object_key AND m.organization_id=p_organization
   AND m.object_key=p.storage_path AND m.state='stored'
  LEFT JOIN r2_private.legacy_copies c ON c.object_key=p.object_key AND c.source_name=p.storage_path
   AND split_part(c.source_name,'/',1)=p_organization::text AND c.state='active'
 )
 SELECT count(*),count(*) FILTER (WHERE byte_size IS NULL OR byte_size>15728640),
  coalesce(jsonb_agg(to_jsonb(i) ORDER BY path) FILTER (WHERE byte_size BETWEEN 1 AND 15728640),'[]'::jsonb)
 INTO v_count,v_blocked,v_files FROM inventory i;
 IF v_count>10000 OR octet_length(v_files::text)>8000000 THEN RAISE EXCEPTION 'manifest exceeds safe limit' USING ERRCODE='54000'; END IF;
 SELECT count(*) INTO v_unregistered FROM (
  SELECT object_key AS path FROM r2_private.media_objects WHERE organization_id=p_organization AND state<>'released'
  UNION
  SELECT source_name FROM r2_private.legacy_copies WHERE split_part(source_name,'/',1)=p_organization::text AND state IN ('active','delete_pending')
 ) m WHERE NOT EXISTS(SELECT 1 FROM public.photo_uploads p WHERE p.organization_id=p_organization AND p.storage_path=m.path);
 INSERT INTO public.audit_logs(organization_id,actor_id,actor_name,action,target_type,target_id,result)
 VALUES(v_owner.organization_id,v_owner.id,v_owner.name,'workspace.attachment_export','organization',v_owner.organization_id::text,'ok');
 RETURN jsonb_build_object('format','eg-team-attachments-v1','organization_id',p_organization,
  'registered_count',v_count,'blocked_count',v_blocked,'unregistered_count',v_unregistered,'files',v_files);
END $$;
REVOKE ALL ON FUNCTION public.candidate_export_attachment_manifest(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_export_attachment_manifest(uuid) TO authenticated;
