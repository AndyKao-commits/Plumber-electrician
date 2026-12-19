-- Read-only active-team storage totals and membership names; private account cover.
-- Does NOT change active team or existing site-photos policies.
CREATE SCHEMA workspace_private;
REVOKE ALL ON SCHEMA workspace_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA workspace_private TO authenticated;

CREATE FUNCTION workspace_private.list_my_workspaces()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_org uuid := public.current_user_org_id();
  v_result jsonb;
BEGIN
  IF v_user IS NULL OR v_org IS NULL THEN
    RAISE EXCEPTION '尚未登入或帳號未啟用' USING ERRCODE='42501';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'user_id', m.user_id, 'organization_id', m.organization_id,
    'relationship', m.relationship,
    'role', CASE WHEN m.organization_id = v_org AND m.relationship = 'member'
                THEN CASE WHEN p.access_template IN ('owner','admin') THEN 'admin' ELSE 'member' END
                ELSE m.role END,
    'organizations', jsonb_build_object('name', o.name)
  ) ORDER BY (m.relationship = 'owner') DESC, m.created_at), '[]'::jsonb)
    INTO v_result
  FROM public.organization_memberships m
  JOIN public.organizations o ON o.id=m.organization_id
  JOIN public.profiles p ON p.id=m.user_id
  WHERE m.user_id=v_user AND p.account_status='active';
  RETURN v_result;
END;
$$;

CREATE FUNCTION workspace_private.current_team_storage_usage()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_org uuid := public.current_user_org_id();
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_org IS NULL THEN
    RAISE EXCEPTION '尚未登入或帳號未啟用' USING ERRCODE='42501';
  END IF;
  -- Read catalog metadata only. Include unattached/draft/photo proof objects
  -- because they still occupy storage. Unknown metadata is never counted as zero.
  SELECT jsonb_build_object(
    'organization_id', v_org,
    'used_bytes', coalesce(sum(CASE WHEN o.metadata->>'size' ~ '^[0-9]{1,15}$'
      THEN (o.metadata->>'size')::numeric END),0)::text,
    'object_count', count(*),
    'unknown_size_count', count(*) FILTER (WHERE NOT coalesce(o.metadata->>'size' ~ '^[0-9]{1,15}$',false)),
    'quota_bytes', '2000000000'
  ) INTO v_result
  FROM storage.objects o
  WHERE o.bucket_id='site-photos' AND o.name LIKE v_org::text || '/%'
    AND NOT o.is_delete_marker;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.list_my_workspaces()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT workspace_private.list_my_workspaces(); $$;

CREATE FUNCTION public.current_team_storage_usage()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT workspace_private.current_team_storage_usage(); $$;

REVOKE ALL ON FUNCTION workspace_private.list_my_workspaces(), workspace_private.current_team_storage_usage(),
  public.list_my_workspaces(), public.current_team_storage_usage() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION workspace_private.list_my_workspaces(), workspace_private.current_team_storage_usage(),
  public.list_my_workspaces(), public.current_team_storage_usage() TO authenticated;

-- One fixed JPEG object per active account, separate from team photos and quota.
-- Storage objects themselves are never modified by SQL in application code.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('personal-workspace-covers','personal-workspace-covers',false,200000,ARRAY['image/jpeg']);

CREATE POLICY personal_workspace_cover_read ON storage.objects FOR SELECT TO authenticated
USING (bucket_id='personal-workspace-covers'
  AND name=(SELECT auth.uid())::text || '/cover.jpg'
  AND (SELECT public.current_user_org_id()) IS NOT NULL);
CREATE POLICY personal_workspace_cover_insert ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id='personal-workspace-covers'
  AND name=(SELECT auth.uid())::text || '/cover.jpg'
  AND (SELECT public.current_user_org_id()) IS NOT NULL);
CREATE POLICY personal_workspace_cover_update ON storage.objects FOR UPDATE TO authenticated
USING (bucket_id='personal-workspace-covers'
  AND name=(SELECT auth.uid())::text || '/cover.jpg'
  AND (SELECT public.current_user_org_id()) IS NOT NULL)
WITH CHECK (bucket_id='personal-workspace-covers'
  AND name=(SELECT auth.uid())::text || '/cover.jpg'
  AND (SELECT public.current_user_org_id()) IS NOT NULL);
CREATE POLICY personal_workspace_cover_delete ON storage.objects FOR DELETE TO authenticated
USING (bucket_id='personal-workspace-covers'
  AND name=(SELECT auth.uid())::text || '/cover.jpg'
  AND (SELECT public.current_user_org_id()) IS NOT NULL);
-- Guard against broad permissive policies being added later.
CREATE POLICY personal_workspace_cover_isolation ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
USING (bucket_id<>'personal-workspace-covers' OR
  (name=(SELECT auth.uid())::text || '/cover.jpg' AND (SELECT public.current_user_org_id()) IS NOT NULL))
WITH CHECK (bucket_id<>'personal-workspace-covers' OR
  (name=(SELECT auth.uid())::text || '/cover.jpg' AND (SELECT public.current_user_org_id()) IS NOT NULL));
CREATE POLICY personal_workspace_cover_no_anon ON storage.objects AS RESTRICTIVE FOR ALL TO anon
USING (bucket_id<>'personal-workspace-covers')
WITH CHECK (bucket_id<>'personal-workspace-covers');
