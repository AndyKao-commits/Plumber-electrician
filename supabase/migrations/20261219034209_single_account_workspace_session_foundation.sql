-- Phase 1 only: additive authorization foundation. No existing policy, login,
-- business RPC or deployed switching endpoint depends on this yet.
-- One Auth account; immutable, server-assigned team context per Auth session.
BEGIN;
CREATE TABLE workspace_private.session_workspaces (
  session_id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(account_id,organization_id)
    REFERENCES public.organization_memberships(user_id,organization_id) ON DELETE RESTRICT
);
ALTER TABLE workspace_private.session_workspaces ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workspace_private.session_workspaces FROM PUBLIC,anon,authenticated,service_role;

-- Use verified JWT claims populated by the API, never caller headers or mutable
-- user metadata. Invalid or absent session IDs fail closed.
CREATE FUNCTION workspace_private.jwt_session_id()
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp
AS $$
DECLARE v_claims jsonb; v_session text;
BEGIN
  v_claims:=coalesce(nullif(current_setting('request.jwt.claim',true),''),
                     nullif(current_setting('request.jwt.claims',true),''))::jsonb;
  v_session:=v_claims->>'session_id';
  IF v_session IS NULL OR v_session !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN RETURN NULL; END IF;
  RETURN v_session::uuid;
EXCEPTION WHEN invalid_text_representation THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION workspace_private.jwt_session_id() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION workspace_private.session_is_live(p_account uuid,p_session uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $$
 SELECT EXISTS(SELECT 1 FROM auth.sessions s WHERE s.id=p_session AND s.user_id=p_account
  AND (s.not_after IS NULL OR s.not_after>now()));
$$;
REVOKE ALL ON FUNCTION workspace_private.session_is_live(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- A business actor ID identifies a team membership/profile, not an Auth user.
-- Ordinary password login is scoped to the primary profile. New switched
-- sessions are scoped before their tokens are released to the browser.
CREATE FUNCTION workspace_private.resolve_team_actor()
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $$
DECLARE v_account uuid:=auth.uid(); v_session uuid:=workspace_private.jwt_session_id();
 v_binding workspace_private.session_workspaces%ROWTYPE; v_actor uuid;
BEGIN
 IF v_account IS NULL OR v_session IS NULL OR NOT workspace_private.session_is_live(v_account,v_session) THEN RETURN NULL; END IF;
 -- An internal legacy persona can never masquerade as a canonical account.
 IF EXISTS(SELECT 1 FROM workspace_private.account_actors WHERE actor_id=v_account) THEN RETURN NULL; END IF;
 SELECT * INTO v_binding FROM workspace_private.session_workspaces WHERE session_id=v_session;
 IF FOUND THEN
   IF v_binding.account_id<>v_account THEN RETURN NULL; END IF;
   SELECT p.id INTO v_actor
   FROM public.organization_memberships m
   JOIN public.profiles p ON p.id=v_binding.actor_id AND p.organization_id=m.organization_id
   LEFT JOIN workspace_private.account_actors a ON a.account_id=m.user_id AND a.organization_id=m.organization_id
   WHERE m.user_id=v_account AND m.organization_id=v_binding.organization_id
     AND p.id=coalesce(a.actor_id,m.user_id) AND p.account_status='active';
   -- Do not fall back to the primary team when a bound membership is disabled.
   RETURN v_actor;
 END IF;
 SELECT p.id INTO v_actor FROM public.profiles p
 JOIN public.organization_memberships m ON m.user_id=p.id AND m.organization_id=p.organization_id
 WHERE p.id=v_account AND p.account_status='active';
 RETURN v_actor;
END $$;
REVOKE ALL ON FUNCTION workspace_private.resolve_team_actor() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION workspace_private.resolve_team_actor() TO authenticated;

CREATE FUNCTION public.workspace_session_actor_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp
AS $$ SELECT workspace_private.resolve_team_actor(); $$;
REVOKE ALL ON FUNCTION public.workspace_session_actor_id() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.workspace_session_actor_id() TO authenticated;

-- Only the trusted switching service calls this for a BRAND NEW session
-- verified by Auth; it must bind before returning any access/refresh tokens.
-- Account and target are independently checked, and the session cannot be
-- rebound. This routine must not be exposed through an end-user RPC.
CREATE FUNCTION public.workspace_bind_fresh_session(p_account uuid,p_session uuid,p_organization_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $$
DECLARE v_target jsonb; v_actor uuid;
BEGIN
 IF p_account IS NULL OR p_session IS NULL OR p_organization_id IS NULL
  OR EXISTS(SELECT 1 FROM workspace_private.account_actors WHERE actor_id=p_account)
  OR NOT workspace_private.session_is_live(p_account,p_session)
  OR NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=p_session AND user_id=p_account
     AND created_at BETWEEN now()-interval '2 minutes' AND now()+interval '5 seconds') THEN
  RAISE EXCEPTION '無效的團隊登入工作階段' USING ERRCODE='42501';
 END IF;
 -- Locks root profile, serializing with membership provisioning and removal.
 PERFORM 1 FROM public.profiles WHERE id=p_account FOR UPDATE;
 v_target:=public.workspace_switch_target(p_account,p_organization_id);
 v_actor:=(v_target->>'actor_id')::uuid;
 INSERT INTO workspace_private.session_workspaces(session_id,account_id,organization_id,actor_id)
 VALUES(p_session,p_account,p_organization_id,v_actor);
 RETURN v_target;
END $$;
REVOKE ALL ON FUNCTION public.workspace_bind_fresh_session(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.workspace_bind_fresh_session(uuid,uuid,uuid) TO service_role;

-- Provision a team profile only; no second Auth user is created. The final
-- switching service will derive p_account/p_source from the verified session.
CREATE FUNCTION public.workspace_provision_membership(p_account uuid,p_source uuid,p_invite uuid,p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $$
DECLARE v_account uuid:=workspace_private.account_for(p_source); p_actor uuid:=gen_random_uuid();
 v_root public.profiles%ROWTYPE; v_invite workspace_private.invites%ROWTYPE;
 v_org uuid; v_role text; v_relationship text;
BEGIN
 IF p_account IS NULL OR v_account IS DISTINCT FROM p_account
 OR EXISTS(SELECT 1 FROM workspace_private.account_actors WHERE actor_id=p_account)
 OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_account) THEN
  RAISE EXCEPTION '無效的個人帳號' USING ERRCODE='42501';
 END IF;
 SELECT * INTO v_root FROM public.profiles WHERE id=v_account FOR UPDATE;
 IF NOT FOUND OR v_root.must_change_password OR NOT EXISTS(
  SELECT 1 FROM public.profiles WHERE id=p_source AND account_status='active' AND NOT must_change_password) THEN
  RAISE EXCEPTION '尚未登入或帳號未啟用' USING ERRCODE='42501';
 END IF;
 IF p_invite IS NOT NULL THEN
  SELECT * INTO v_invite FROM workspace_private.invites WHERE code=p_invite FOR UPDATE;
  IF NOT FOUND OR v_invite.consumed_at IS NOT NULL OR v_invite.expires_at<=now()
   OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=v_invite.invited_by AND p.organization_id=v_invite.organization_id
     AND p.role::text IN ('boss','owner') AND p.account_status='active') THEN
   RAISE EXCEPTION '邀請碼不存在、已使用或已過期' USING ERRCODE='42501';
  END IF;
  v_org:=v_invite.organization_id; v_role:=v_invite.role; v_relationship:='member';
 ELSE
  IF p_name IS NULL OR char_length(trim(p_name)) NOT BETWEEN 2 AND 50 THEN RAISE EXCEPTION '團隊名稱請填寫 2～50 個字'; END IF;
  v_relationship:='owner'; v_role:='owner';
  INSERT INTO public.organizations(name) VALUES(trim(p_name)) RETURNING id INTO v_org;
 END IF;
 IF EXISTS(SELECT 1 FROM public.organization_memberships WHERE user_id=v_account AND (relationship=v_relationship OR organization_id=v_org)) THEN
  RAISE EXCEPTION '每個帳號最多擁有一個團隊、加入一個其他團隊' USING ERRCODE='23505';
 END IF;
 INSERT INTO public.organization_memberships(user_id,organization_id,relationship,role)
 VALUES(v_account,v_org,v_relationship,v_role);
 INSERT INTO workspace_private.account_actors(account_id,organization_id,actor_id) VALUES(v_account,v_org,p_actor);
 INSERT INTO public.profiles(id,organization_id,name,role,access_template,account_status,must_change_password,finance_authorized)
 VALUES(p_actor,v_org,v_root.name,CASE WHEN v_relationship='owner' THEN 'boss'::public.user_role ELSE 'employee'::public.user_role END,
   v_role,'active',false,false);
 IF p_invite IS NOT NULL THEN UPDATE workspace_private.invites SET consumed_at=now() WHERE code=p_invite; END IF;
 INSERT INTO public.audit_logs(organization_id,actor_id,actor_name,action,target_type,target_id,result)
 VALUES(v_org,p_actor,v_root.name,CASE WHEN p_invite IS NULL THEN 'workspace.create' ELSE 'workspace.join' END,'profile',p_actor,'ok');
 RETURN jsonb_build_object('actor_id',p_actor,'organization_id',v_org);
END $$;
REVOKE ALL ON FUNCTION public.workspace_provision_membership(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.workspace_provision_membership(uuid,uuid,uuid,text) TO service_role;


COMMIT;
