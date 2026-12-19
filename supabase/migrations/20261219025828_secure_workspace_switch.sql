-- A workspace actor is an immutable per-team profile/Auth subject.
-- Never change a profile's organization_id to switch teams: existing RLS,
-- attendance/history, LINE and in-flight requests all depend on that subject.
BEGIN;

CREATE TABLE workspace_private.account_actors (
  account_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
  PRIMARY KEY(account_id, organization_id),
  FOREIGN KEY(account_id, organization_id) REFERENCES public.organization_memberships(user_id,organization_id) ON DELETE RESTRICT,
  CHECK(account_id <> actor_id)
);
ALTER TABLE workspace_private.account_actors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workspace_private.account_actors FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE workspace_private.invites (
  code uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  invited_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role text NOT NULL CHECK(role IN ('admin','member')),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
  consumed_at timestamptz
);
ALTER TABLE workspace_private.invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workspace_private.invites FROM PUBLIC, anon, authenticated, service_role;

-- Private lookup; auth.uid() is the actual current-team actor.
CREATE FUNCTION workspace_private.account_for(p_actor uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $$
  SELECT coalesce((SELECT a.account_id FROM workspace_private.account_actors a WHERE a.actor_id=p_actor),p_actor);
$$;
REVOKE ALL ON FUNCTION workspace_private.account_for(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION workspace_private.current_account()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $$
 SELECT CASE WHEN public.current_user_org_id() IS NOT NULL
 THEN workspace_private.account_for(auth.uid()) END;
$$;
CREATE FUNCTION public.workspace_account_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp
AS $$ SELECT workspace_private.current_account(); $$;
REVOKE ALL ON FUNCTION workspace_private.current_account(),public.workspace_account_id() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION workspace_private.current_account(),public.workspace_account_id() TO authenticated;

-- Existing direct profiles still seed their first membership. Internal actors
-- have a canonical account membership inserted first in the same transaction.
CREATE OR REPLACE FUNCTION public.seed_profile_organization_membership()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM workspace_private.account_actors a WHERE a.actor_id=NEW.id) THEN
  INSERT INTO public.organization_memberships(user_id,organization_id,relationship,role)
  VALUES (NEW.id,NEW.organization_id,
    CASE WHEN NEW.role::text IN ('boss','owner') THEN 'owner' ELSE 'member' END,
    CASE WHEN NEW.role::text IN ('boss','owner') THEN 'owner'
         WHEN NEW.role::text='admin' OR NEW.access_template IN ('owner','admin') THEN 'admin' ELSE 'member' END)
  ON CONFLICT(user_id,organization_id) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.seed_profile_organization_membership() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION workspace_private.list_my_workspaces()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $$
DECLARE v_actor uuid:=auth.uid(); v_account uuid:=workspace_private.account_for(v_actor); v_result jsonb;
BEGIN
 IF v_actor IS NULL OR public.current_user_org_id() IS NULL THEN
  RAISE EXCEPTION '尚未登入或帳號未啟用' USING ERRCODE='42501';
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'user_id',v_actor,'organization_id',m.organization_id,'relationship',m.relationship,
   'role',CASE WHEN m.relationship='owner' THEN 'owner'
     WHEN p.id IS NULL THEN m.role
     WHEN p.role::text='admin' OR p.access_template IN ('owner','admin') THEN 'admin' ELSE 'member' END,
   'switchable',coalesce(p.account_status='active' AND NOT p.must_change_password,false),
   'organizations',jsonb_build_object('name',o.name))
   ORDER BY (m.relationship='owner') DESC,m.created_at),'[]'::jsonb)
 INTO v_result
 FROM public.organization_memberships m
 JOIN public.organizations o ON o.id=m.organization_id
 LEFT JOIN workspace_private.account_actors a ON a.account_id=m.user_id AND a.organization_id=m.organization_id
 LEFT JOIN public.profiles p ON p.id=coalesce(a.actor_id,m.user_id) AND p.organization_id=m.organization_id
 WHERE m.user_id=v_account;
 RETURN v_result;
END $$;

-- Server-only target resolution. No caller-provided target actor or email.
-- A disabled original account may still log in to an active second team.
CREATE FUNCTION public.workspace_switch_target(p_source uuid,p_organization_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $$
DECLARE v_account uuid:=workspace_private.account_for(p_source); v_target jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=p_source AND NOT p.must_change_password
   AND (p.account_status='active' OR p.id=v_account)) THEN
  RAISE EXCEPTION '帳號未啟用或須先變更密碼' USING ERRCODE='42501';
 END IF;
 SELECT jsonb_build_object('actor_id',p.id,'organization_id',p.organization_id)
 INTO v_target
 FROM public.organization_memberships m
 LEFT JOIN workspace_private.account_actors a ON a.account_id=m.user_id AND a.organization_id=m.organization_id
 JOIN public.profiles p ON p.id=coalesce(a.actor_id,m.user_id) AND p.organization_id=m.organization_id
 WHERE m.user_id=v_account AND (p_organization_id IS NULL OR m.organization_id=p_organization_id)
   AND p.account_status='active' AND NOT p.must_change_password
 ORDER BY (p.id=v_account) DESC, m.created_at LIMIT 1;
 IF v_target IS NULL THEN RAISE EXCEPTION '無有效團隊成員資格' USING ERRCODE='42501'; END IF;
 RETURN v_target;
END $$;
REVOKE ALL ON FUNCTION public.workspace_switch_target(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_switch_target(uuid,uuid) TO service_role;

-- Invitations can only be made by the actual team owner. One-time bearer code,
-- expires after 24h, acceptance is explicit and requires an existing account.
CREATE FUNCTION workspace_private.create_invite(p_role text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $$
DECLARE v_row workspace_private.invites%ROWTYPE;
BEGIN
 IF p_role IS NULL OR p_role NOT IN('admin','member') OR NOT EXISTS(
 SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.organization_id=public.current_user_org_id()
 AND p.role::text IN ('boss','owner') AND NOT p.must_change_password) THEN
  RAISE EXCEPTION '僅團隊老闆可邀請成員' USING ERRCODE='42501';
 END IF;
 PERFORM 1 FROM public.profiles WHERE id=auth.uid() FOR UPDATE;
 IF (SELECT count(*) FROM workspace_private.invites WHERE organization_id=public.current_user_org_id()
   AND consumed_at IS NULL AND expires_at>now())>=10 THEN
   RAISE EXCEPTION '尚有 10 組未使用邀請碼，請稍後再試';
 END IF;
 INSERT INTO workspace_private.invites(organization_id,invited_by,role)
 VALUES(public.current_user_org_id(),auth.uid(),p_role) RETURNING * INTO v_row;
 RETURN jsonb_build_object('code',v_row.code,'expires_at',v_row.expires_at);
END $$;
CREATE FUNCTION public.workspace_create_invite(p_role text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp
AS $$ SELECT workspace_private.create_invite(p_role); $$;
REVOKE ALL ON FUNCTION workspace_private.create_invite(text),public.workspace_create_invite(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION workspace_private.create_invite(text),public.workspace_create_invite(text) TO authenticated;

-- Read-only preflight limits unnecessary internal identities. The locked
-- provisioning transaction repeats these checks (preflight is not authority).
CREATE FUNCTION public.workspace_prepare_actor(p_source uuid,p_invite uuid,p_name text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $$
DECLARE v_account uuid:=workspace_private.account_for(p_source); v_invite workspace_private.invites%ROWTYPE; v_rel text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_source AND account_status='active' AND NOT must_change_password)
 OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=v_account AND NOT must_change_password) THEN
  RAISE EXCEPTION '帳號未啟用或須先變更密碼' USING ERRCODE='42501';
 END IF;
 IF p_invite IS NOT NULL THEN
  v_rel:='member';
  SELECT * INTO v_invite FROM workspace_private.invites WHERE code=p_invite;
  IF NOT FOUND OR v_invite.consumed_at IS NOT NULL OR v_invite.expires_at<=now()
   OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=v_invite.invited_by AND p.organization_id=v_invite.organization_id
     AND p.role::text IN ('boss','owner') AND p.account_status='active') THEN
   RAISE EXCEPTION '邀請碼不存在、已使用或已過期' USING ERRCODE='42501';
  END IF;
 ELSE
  v_rel:='owner';
  IF p_name IS NULL OR char_length(trim(p_name)) NOT BETWEEN 2 AND 50 THEN RAISE EXCEPTION '團隊名稱請填寫 2～50 個字'; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public.organization_memberships WHERE user_id=v_account AND (relationship=v_rel OR organization_id=v_invite.organization_id)) THEN
  RAISE EXCEPTION '每個帳號最多擁有一個團隊、加入一個其他團隊' USING ERRCODE='23505';
 END IF;
 RETURN jsonb_build_object('ok',true);
END $$;
REVOKE ALL ON FUNCTION public.workspace_prepare_actor(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_prepare_actor(uuid,uuid,text) TO service_role;

-- Trusted service first creates a random, server-only Auth identity. This
-- transaction claims the invitation/owner slot and creates the corresponding
-- profile. Failed transactions do not consume invitations or membership slots.
CREATE FUNCTION public.workspace_provision_actor(p_source uuid,p_actor uuid,p_email text,p_invite uuid,p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $$
DECLARE v_account uuid:=workspace_private.account_for(p_source);
 v_root public.profiles%ROWTYPE; v_invite workspace_private.invites%ROWTYPE;
 v_org uuid; v_role text; v_relationship text;
BEGIN
 SELECT * INTO v_root FROM public.profiles WHERE id=v_account FOR UPDATE;
 IF NOT FOUND OR v_root.must_change_password OR NOT EXISTS(
  SELECT 1 FROM public.profiles WHERE id=p_source AND account_status='active' AND NOT must_change_password) THEN
  RAISE EXCEPTION '尚未登入或帳號未啟用' USING ERRCODE='42501';
 END IF;
 IF p_actor IS NULL OR p_actor=p_source OR p_actor=v_account
 OR p_email IS NULL OR p_email !~ '^w-[0-9a-f-]{36}@workspace\.eg\.local$'
 OR NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=p_actor AND u.email=p_email)
 OR EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor) THEN
  RAISE EXCEPTION '無效的團隊身分' USING ERRCODE='42501';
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
REVOKE ALL ON FUNCTION public.workspace_provision_actor(uuid,uuid,text,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_provision_actor(uuid,uuid,text,uuid,text) TO service_role;

-- Linked profiles cannot be deleted by a single team's manager: that might
-- destroy the person's login or history in the other team. Disable the
-- membership's own actor via existing team-level status controls instead.
ALTER FUNCTION public.admin_purge_member_profile(uuid,text) RENAME TO admin_purge_unlinked_profile;
REVOKE ALL ON FUNCTION public.admin_purge_unlinked_profile(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.admin_purge_member_profile(p_target_id uuid,p_confirm_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $$
BEGIN
 IF NOT coalesce(public.current_user_is_boss_like(),false) THEN RAISE EXCEPTION '無權使用帳號管理'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=p_target_id AND p.organization_id=public.current_user_org_id()) THEN
  RAISE EXCEPTION '不可刪除其他公司的帳號';
 END IF;
 PERFORM 1 FROM public.profiles WHERE id=p_target_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM workspace_private.account_actors WHERE account_id=p_target_id OR actor_id=p_target_id) THEN
  RAISE EXCEPTION '此帳號另有團隊身分，請停用本團隊成員，不可刪除整個帳號' USING ERRCODE='42501';
 END IF;
 RETURN public.admin_purge_unlinked_profile(p_target_id,p_confirm_name);
END $$;
REVOKE ALL ON FUNCTION public.admin_purge_member_profile(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_purge_member_profile(uuid,text) TO authenticated;

-- Internal Auth identities may refresh/sign in via server-generated one-time
-- tokens but never acquire their own password, phone, or email credentials.
CREATE FUNCTION workspace_private.protect_internal_auth_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  IF EXISTS(SELECT 1 FROM workspace_private.account_actors WHERE account_id=OLD.id OR actor_id=OLD.id) THEN
   RAISE EXCEPTION '不可刪除跨團隊登入身分' USING ERRCODE='42501';
  END IF;
  RETURN OLD;
 END IF;
 IF EXISTS(SELECT 1 FROM workspace_private.account_actors WHERE actor_id=OLD.id)
  AND (NEW.email IS DISTINCT FROM OLD.email OR to_jsonb(NEW)->>'phone' IS DISTINCT FROM to_jsonb(OLD)->>'phone'
    OR NEW.encrypted_password IS DISTINCT FROM OLD.encrypted_password) THEN
  RAISE EXCEPTION '請使用原始帳號管理登入密碼' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION workspace_private.protect_internal_auth_identity() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER protect_internal_workspace_auth BEFORE UPDATE OR DELETE ON auth.users
FOR EACH ROW EXECUTE FUNCTION workspace_private.protect_internal_auth_identity();

-- Platform language training was historically restricted to a team's managers.
-- Preserve the original platform owner only; a new team owner is not a
-- platform operator. Rules and business data stay in the original scope.
CREATE TABLE workspace_private.platform_operators (
  actor_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE RESTRICT
);
ALTER TABLE workspace_private.platform_operators ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workspace_private.platform_operators FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO workspace_private.platform_operators(actor_id)
SELECT id FROM public.profiles WHERE role::text IN ('boss','owner') AND account_status='active'
 AND NOT EXISTS(SELECT 1 FROM workspace_private.account_actors WHERE actor_id=profiles.id);
CREATE FUNCTION workspace_private.is_platform_operator()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $$ SELECT public.current_user_org_id() IS NOT NULL AND EXISTS(
 SELECT 1 FROM workspace_private.platform_operators WHERE actor_id=auth.uid()); $$;
CREATE FUNCTION public.workspace_platform_operator()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp
AS $$ SELECT workspace_private.is_platform_operator(); $$;
REVOKE ALL ON FUNCTION workspace_private.is_platform_operator(),public.workspace_platform_operator() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION workspace_private.is_platform_operator(),public.workspace_platform_operator() TO authenticated;
CREATE POLICY workspace_platform_rules_only ON public.nlp_rules AS RESTRICTIVE FOR ALL TO authenticated
USING ((SELECT workspace_private.is_platform_operator())) WITH CHECK ((SELECT workspace_private.is_platform_operator()));
CREATE POLICY workspace_platform_versions_only ON public.nlp_rule_versions AS RESTRICTIVE FOR ALL TO authenticated
USING ((SELECT workspace_private.is_platform_operator())) WITH CHECK ((SELECT workspace_private.is_platform_operator()));
CREATE POLICY workspace_platform_cases_only ON public.nlp_training_cases AS RESTRICTIVE FOR ALL TO authenticated
USING ((SELECT workspace_private.is_platform_operator())) WITH CHECK ((SELECT workspace_private.is_platform_operator()));
CREATE POLICY workspace_platform_unknown_only ON public.nlp_unknown_phrases AS RESTRICTIVE FOR ALL TO authenticated
USING ((SELECT workspace_private.is_platform_operator())) WITH CHECK ((SELECT workspace_private.is_platform_operator()));

-- Personal cover follows the canonical account; team photographs stay under
-- the active actor organization, as before.
ALTER POLICY personal_workspace_cover_read ON storage.objects USING
 (bucket_id='personal-workspace-covers' AND name=(SELECT workspace_private.current_account())::text||'/cover.jpg');
ALTER POLICY personal_workspace_cover_insert ON storage.objects WITH CHECK
 (bucket_id='personal-workspace-covers' AND name=(SELECT workspace_private.current_account())::text||'/cover.jpg');
ALTER POLICY personal_workspace_cover_update ON storage.objects USING
 (bucket_id='personal-workspace-covers' AND name=(SELECT workspace_private.current_account())::text||'/cover.jpg')
 WITH CHECK (bucket_id='personal-workspace-covers' AND name=(SELECT workspace_private.current_account())::text||'/cover.jpg');
ALTER POLICY personal_workspace_cover_delete ON storage.objects USING
 (bucket_id='personal-workspace-covers' AND name=(SELECT workspace_private.current_account())::text||'/cover.jpg');
ALTER POLICY personal_workspace_cover_isolation ON storage.objects USING
 (bucket_id<>'personal-workspace-covers' OR name=(SELECT workspace_private.current_account())::text||'/cover.jpg')
 WITH CHECK (bucket_id<>'personal-workspace-covers' OR name=(SELECT workspace_private.current_account())::text||'/cover.jpg');

COMMIT;
