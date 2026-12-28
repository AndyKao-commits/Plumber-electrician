-- Keep the original Auth session immutable. A workspace header identifies the
-- intended team for this request only; the session, AAL and membership still
-- need to pass the same protected database lookups.
CREATE FUNCTION workspace_private.candidate_target_profile(p_account uuid,p_session uuid,p_org uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT CASE WHEN p_org IS NOT NULL AND workspace_private.candidate_profile_for(p_account,p_session) IS NOT NULL
 THEN (public.candidate_resolve_workspace(p_account,p_session,p_org)->>'profile_id')::uuid END
$$;
REVOKE ALL ON FUNCTION workspace_private.candidate_target_profile(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION workspace_private.candidate_request_profile_for(p_account uuid,p_session uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_selector text:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-client-info';
BEGIN
 IF v_selector IS NULL OR v_selector NOT LIKE 'eg-workspace/%' THEN
  RETURN workspace_private.candidate_profile_for(p_account,p_session);
 END IF;
 IF v_selector !~* '^eg-workspace/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 THEN RETURN NULL; END IF;
 RETURN workspace_private.candidate_target_profile(p_account,p_session,substring(v_selector FROM 14)::uuid);
END $$;
REVOKE ALL ON FUNCTION workspace_private.candidate_request_profile_for(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION workspace_private.candidate_current_profile()
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_sid text:=auth.jwt()->>'session_id';
BEGIN
 IF v_sid IS NULL OR v_sid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN NULL; END IF;
 IF (auth.jwt()->>'aal') IS DISTINCT FROM workspace_private.candidate_session_aal(auth.uid(),v_sid::uuid) THEN RETURN NULL; END IF;
 RETURN workspace_private.candidate_request_profile_for(auth.uid(),v_sid::uuid);
END $$;

CREATE OR REPLACE FUNCTION public.candidate_register_new_member(
 p_account uuid,p_session uuid,p_aal text,p_actor uuid,p_org uuid,
 p_new uuid,p_request uuid,p_login text,p_name text,p_phone text)
RETURNS public.profiles LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_owner public.profiles%ROWTYPE; v_member public.profiles%ROWTYPE;
BEGIN
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_account FOR SHARE;
 IF NOT FOUND OR p_aal IS NULL OR p_aal IS DISTINCT FROM workspace_private.candidate_session_aal(p_account,p_session)
 OR p_actor IS NULL OR p_actor IS DISTINCT FROM workspace_private.candidate_request_profile_for(p_account,p_session)
 THEN RAISE EXCEPTION 'invalid owner session' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_owner FROM public.profiles WHERE id=p_actor AND organization_id=p_org
 AND role::text IN ('boss','owner') AND account_status='active' AND NOT must_change_password FOR UPDATE;
 IF NOT FOUND OR workspace_private.candidate_request_profile_for(p_account,p_session) IS DISTINCT FROM v_owner.id
 OR p_aal IS DISTINCT FROM workspace_private.candidate_session_aal(p_account,p_session)
 OR NOT EXISTS(SELECT 1 FROM public.organization_memberships WHERE user_id=p_account AND organization_id=p_org AND relationship='owner')
 THEN RAISE EXCEPTION 'owner required' USING ERRCODE='42501'; END IF;
 IF p_new IS NULL OR p_new=p_account OR p_request IS NULL OR p_login IS NULL OR
 NOT (p_login ~ '^[a-z][a-z0-9._-]{5,31}$' OR p_login ~ '^[0-9]{8,15}$')
 OR p_name IS NULL OR char_length(p_name) NOT BETWEEN 1 AND 40 OR btrim(p_name)<>p_name
 OR p_phone IS DISTINCT FROM (CASE WHEN p_login ~ '^[0-9]{8,15}$' THEN p_login ELSE NULL END)
 THEN RAISE EXCEPTION 'invalid member details' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM auth.users u WHERE u.id=p_new AND u.email=p_login||'@login.eg.local'
 AND to_jsonb(u)->'raw_app_meta_data'->>'workspace_member_creation_id'=p_request::text
 AND to_jsonb(u)->'raw_app_meta_data'->>'workspace_member_creation_org'=p_org::text
 FOR SHARE;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM public.profiles WHERE id=p_new)
 OR EXISTS(SELECT 1 FROM workspace_private.account_actors WHERE actor_id=p_new OR account_id=p_new)
 OR EXISTS(SELECT 1 FROM public.organization_memberships WHERE user_id=p_new)
 THEN RAISE EXCEPTION 'new Auth account required' USING ERRCODE='42501'; END IF;
 INSERT INTO public.profiles(id,organization_id,name,role,email,phone,login_id,finance_authorized,
  must_change_password,account_status,access_template)
 VALUES(p_new,p_org,p_name,'employee',p_login||'@login.eg.local',p_phone,p_login,false,true,'active','member')
 RETURNING * INTO v_member;
 IF NOT EXISTS(SELECT 1 FROM public.organization_memberships WHERE user_id=p_new AND organization_id=p_org
 AND relationship='member' AND role='member') THEN RAISE EXCEPTION 'missing member relationship'; END IF;
 INSERT INTO public.audit_logs(organization_id,actor_id,actor_name,action,target_type,target_id,after_json,result)
 VALUES(p_org,v_owner.id,v_owner.name,'account.create','profile',p_new::text,
  jsonb_build_object('role','employee','must_change_password',true)::text,'ok');
 RETURN v_member;
END $$;

CREATE OR REPLACE FUNCTION public.candidate_member_opening_status(
 p_account uuid,p_session uuid,p_aal text,p_actor uuid,p_org uuid,p_request uuid,p_login text,p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_owner uuid; v_id uuid; v_member public.profiles%ROWTYPE;
BEGIN
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_account FOR SHARE;
 IF NOT FOUND OR p_aal IS NULL OR p_aal IS DISTINCT FROM workspace_private.candidate_session_aal(p_account,p_session)
 OR p_actor IS NULL OR p_actor IS DISTINCT FROM workspace_private.candidate_request_profile_for(p_account,p_session)
 THEN RAISE EXCEPTION 'invalid owner session' USING ERRCODE='42501'; END IF;
 SELECT id INTO v_owner FROM public.profiles WHERE id=p_actor AND organization_id=p_org
 AND role::text IN ('boss','owner') AND account_status='active' AND NOT must_change_password FOR SHARE;
 IF NOT FOUND OR workspace_private.candidate_request_profile_for(p_account,p_session) IS DISTINCT FROM v_owner
 OR p_aal IS DISTINCT FROM workspace_private.candidate_session_aal(p_account,p_session)
 OR NOT EXISTS(SELECT 1 FROM public.organization_memberships WHERE user_id=p_account AND organization_id=p_org AND relationship='owner')
 THEN RAISE EXCEPTION 'owner required' USING ERRCODE='42501'; END IF;
 SELECT u.id INTO v_id FROM auth.users u WHERE u.email=p_login||'@login.eg.local'
  AND to_jsonb(u)->'raw_app_meta_data'->>'workspace_member_creation_id'=p_request::text
  AND to_jsonb(u)->'raw_app_meta_data'->>'workspace_member_creation_org'=p_org::text
  AND to_jsonb(u)->'raw_user_meta_data'->>'name'=p_name FOR SHARE;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM workspace_private.account_actors WHERE actor_id=v_id OR account_id=v_id)
 THEN RETURN NULL; END IF;
 SELECT * INTO v_member FROM public.profiles WHERE id=v_id FOR SHARE;
 IF FOUND THEN
  IF v_member.organization_id IS DISTINCT FROM p_org OR v_member.role::text IS DISTINCT FROM 'employee'
  OR v_member.account_status IS DISTINCT FROM 'active' OR v_member.must_change_password IS DISTINCT FROM true
  OR v_member.access_template IS DISTINCT FROM 'member'
  OR NOT EXISTS(SELECT 1 FROM public.organization_memberships WHERE user_id=v_id AND organization_id=p_org
    AND relationship='member' AND role='member')
  OR (SELECT count(*) FROM public.organization_memberships WHERE user_id=v_id)<>1 THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id',v_id,'profile',to_jsonb(v_member));
 END IF;
 IF EXISTS(SELECT 1 FROM public.organization_memberships WHERE user_id=v_id) THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('id',v_id,'profile',NULL);
END $$;

CREATE OR REPLACE FUNCTION public.candidate_reserve_web_media(
 p_account uuid,p_session uuid,p_aal text,p_id uuid,p_org uuid,p_actor uuid,
 p_site uuid,p_purpose text,p_bytes bigint,p_type text,p_sha256 text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF p_aal IS NULL OR p_aal IS DISTINCT FROM workspace_private.candidate_session_aal(p_account,p_session)
 OR p_actor IS NULL OR p_actor IS DISTINCT FROM workspace_private.candidate_request_profile_for(p_account,p_session)
 OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor AND organization_id=p_org)
 OR p_purpose IS NULL OR p_purpose NOT IN ('site_photo','receipt')
 OR workspace_private.r2_media_mode() IS DISTINCT FROM 'r2'
 THEN RAISE EXCEPTION 'invalid web media scope' USING ERRCODE='42501'; END IF;
 RETURN r2_private.reserve_media(p_id,p_org,p_actor,p_site,p_purpose,p_bytes,p_type,p_sha256);
END $$;

CREATE OR REPLACE FUNCTION public.candidate_line_binding_claim(p_code text,p_line text,p_event_ms bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_req workspace_private.candidate_line_bind_requests%ROWTYPE; v_root public.profiles%ROWTYPE;
 v_account uuid; v_confirm text:=replace(gen_random_uuid()::text,'-','');
 v_hash bytea;
BEGIN
 IF p_code IS NULL OR p_code !~ '^[0-9a-f]{32}$' OR p_line IS NULL OR p_line !~ '^U[0-9a-f]{32}$'
 OR p_event_ms IS NULL OR p_event_ms<=0 OR p_event_ms>(extract(epoch from clock_timestamp())*1000)::bigint+300000
 THEN RETURN NULL; END IF;
 v_hash:=sha256(convert_to(p_code,'UTF8'));
 SELECT account_id INTO v_account FROM workspace_private.candidate_line_bind_requests WHERE claim_hash=v_hash;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO v_root FROM public.profiles WHERE id=v_account FOR UPDATE;
 IF NOT FOUND OR v_root.line_user_id IS NOT NULL THEN RETURN NULL; END IF;
 SELECT * INTO v_req FROM workspace_private.candidate_line_bind_requests WHERE account_id=v_account AND claim_hash=v_hash FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM auth.sessions WHERE id=v_req.session_id AND user_id=v_account FOR SHARE;
 IF NOT FOUND OR v_req.confirm_hash IS NOT NULL OR v_req.expires_at<=clock_timestamp()
 OR p_event_ms<floor(extract(epoch from v_req.created_at)*1000)::bigint
 OR workspace_private.candidate_target_profile(v_account,v_req.session_id,
     (SELECT organization_id FROM public.profiles WHERE id=v_req.actor_id)) IS DISTINCT FROM v_req.actor_id
 OR workspace_private.candidate_session_aal(v_account,v_req.session_id) IS DISTINCT FROM v_req.aal
 OR EXISTS(SELECT 1 FROM public.profiles p WHERE p.line_user_id=p_line)
 THEN RETURN NULL; END IF;
 UPDATE workspace_private.candidate_line_bind_requests SET confirm_hash=sha256(convert_to(v_confirm,'UTF8')),claimed_line=p_line
 WHERE account_id=v_account;
 RETURN jsonb_build_object('confirmation',v_confirm);
END $$;
