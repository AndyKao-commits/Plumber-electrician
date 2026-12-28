-- Canonical workspace identity migration candidate. Apply in one transaction.
-- Requires the coordinated release procedure before any hosted application.

-- Read the prerequisites only after excluding concurrent writers. The two
-- membership relations need ACCESS EXCLUSIVE for their foreign-key changes.
SET LOCAL lock_timeout = '3s';
LOCK TABLE public.organization_memberships, workspace_private.account_actors
 IN ACCESS EXCLUSIVE MODE NOWAIT;
LOCK TABLE auth.users, public.profiles, public.line_bind_codes,
 public.line_event_leases, public.line_flow_drafts,
 r2_private.legacy_copies, r2_private.media_objects
 IN SHARE ROW EXCLUSIVE MODE NOWAIT;

DO $release_isolation$
BEGIN
 IF current_setting('transaction_isolation') <> 'read committed' THEN
  RAISE EXCEPTION 'Canonical cutover requires READ COMMITTED' USING ERRCODE='55000';
 END IF;
END
$release_isolation$;

CREATE TEMP TABLE canonical_release_counts ON COMMIT DROP AS
SELECT (SELECT count(*) FROM auth.users) AS auth_users,
 (SELECT count(*) FROM public.organization_memberships) AS memberships;

-- Candidate only: loaded by a rollback-only CI test. Not a production migration.
-- Auth sub = person; profile ID = immutable team-specific payroll/business actor.
-- A new Auth session is designated BEFORE its credentials leave the trusted
-- server. Existing sessions must never be re-designated. No client header or
-- editable JWT metadata drives authorization.
-- Stop before even creating the candidate schema on an unsupported legacy
-- baseline. Callers must run the complete candidate install in one transaction.
-- Begin canonical_cutover_preflight.sql
-- Candidate-only preflight for the observed zero-legacy-actor deployment.
-- No permanent function, no identity reassignment, no Auth credential/session
-- mutation. Run again under a coordinated write freeze before any real cutover.
CREATE OR REPLACE FUNCTION pg_temp.canonical_cutover_inventory()
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object(
  'legacy_actor_links', (SELECT count(*) FROM workspace_private.account_actors),
  'internal_auth_emails', (SELECT count(*) FROM auth.users WHERE lower(email) LIKE '%@workspace.eg.local'),
  'extra_team_memberships', (SELECT count(*) FROM public.organization_memberships m
      JOIN public.profiles p ON p.id=m.user_id WHERE m.organization_id<>p.organization_id),
  'missing_home_memberships', (SELECT count(*) FROM public.profiles p
      WHERE NOT EXISTS(SELECT 1 FROM public.organization_memberships m
        WHERE m.user_id=p.id AND m.organization_id=p.organization_id)),
  'active_profiles_without_auth', (SELECT count(*) FROM public.profiles p
      WHERE p.account_status='active' AND NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=p.id)),
  'non_disabled_memberships_without_auth', (SELECT count(*) FROM public.organization_memberships m
      LEFT JOIN public.profiles p ON p.id=m.user_id
      WHERE NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=m.user_id)
       AND (p.id IS NULL OR p.account_status<>'disabled')),
  'account_actor_accounts_without_auth', (SELECT count(*) FROM workspace_private.account_actors a
      WHERE NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=a.account_id)),
  'reconcilable_disabled_memberships_without_auth', (SELECT count(*) FROM public.organization_memberships m
      JOIN public.profiles p ON p.id=m.user_id AND p.organization_id=m.organization_id
      WHERE p.account_status='disabled'
       AND NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=m.user_id)),
  'auth_without_profile', (SELECT count(*) FROM auth.users u
      WHERE NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=u.id)),
  'unlinked_profiles_with_line', (SELECT count(*) FROM public.profiles p
      WHERE p.line_user_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=p.id)),
  'unfinished_line_drafts', (SELECT count(*) FROM public.line_flow_drafts
      WHERE flow_status IN ('collecting','awaiting_confirmation','processing','paused')),
  'live_line_leases', (SELECT count(*) FROM public.line_event_leases WHERE expires_at>now()),
  'live_legacy_bind_codes', (SELECT count(*) FROM public.line_bind_codes WHERE consumed_at IS NULL AND expires_at>now()),
  'unfinished_r2_objects', (SELECT count(*) FROM r2_private.media_objects WHERE state IN ('reserved','writing','delete_pending')),
  'unfinished_r2_aliases', (SELECT count(*) FROM r2_private.legacy_copies WHERE state='delete_pending'),
  -- Non-blocking: archived profiles can retain business history without Auth.
  'preserved_disabled_profiles_without_auth', (SELECT count(*) FROM public.profiles p
      WHERE p.account_status='disabled' AND NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=p.id))
 );
$$;

CREATE OR REPLACE FUNCTION pg_temp.assert_canonical_cutover_ready()
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE blockers jsonb;
BEGIN
 SELECT coalesce(jsonb_object_agg(key,value),'{}'::jsonb) INTO blockers
 FROM jsonb_each(pg_temp.canonical_cutover_inventory())
 WHERE key NOT IN ('preserved_disabled_profiles_without_auth','reconcilable_disabled_memberships_without_auth')
  AND value<> '0'::jsonb;
 IF blockers<>'{}'::jsonb THEN
  -- Counts only; never log login identifiers, LINE IDs, tokens or business rows.
  RAISE EXCEPTION 'canonical cutover requires manual reconciliation: %', blockers USING ERRCODE='55000';
 END IF;
END $$;
-- End canonical_cutover_preflight.sql
SELECT pg_temp.assert_canonical_cutover_ready();

-- Disabled profiles without Auth remain immutable business-history actors, but
-- cannot occupy a live account membership once account IDs are rooted in
-- auth.users. Move only that explicitly inventoried legacy shape to a private
-- departure record in the same rollbackable transaction.
CREATE TABLE workspace_private.candidate_departed_memberships (
 membership_id uuid PRIMARY KEY,
 account_id uuid NOT NULL,
 organization_id uuid NOT NULL,
 profile_id uuid NOT NULL UNIQUE,
 departed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_membership boolean NOT NULL DEFAULT false
);
ALTER TABLE workspace_private.candidate_departed_memberships ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workspace_private.candidate_departed_memberships FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO workspace_private.candidate_departed_memberships(
 membership_id,account_id,organization_id,profile_id,last_membership)
SELECT m.id,m.user_id,m.organization_id,p.id,true
FROM public.organization_memberships m
JOIN public.profiles p ON p.id=m.user_id AND p.organization_id=m.organization_id
WHERE p.account_status='disabled'
 AND NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=m.user_id);
-- Preserve the full original row for a separately reviewed rollback after commit.
-- This archive is separate from departure records created by normal team use.
CREATE TABLE workspace_private.candidate_cutover_membership_archive (
 membership_id uuid PRIMARY KEY,
 original_row jsonb NOT NULL
);
ALTER TABLE workspace_private.candidate_cutover_membership_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workspace_private.candidate_cutover_membership_archive FROM PUBLIC,anon,authenticated,service_role;
WITH removed AS (
 DELETE FROM public.organization_memberships m
 USING workspace_private.candidate_departed_memberships d
 WHERE m.id=d.membership_id AND m.user_id=d.account_id AND m.organization_id=d.organization_id
 RETURNING m.*
)
INSERT INTO workspace_private.candidate_cutover_membership_archive(membership_id,original_row)
SELECT removed.id,to_jsonb(removed) FROM removed;

-- Canonical account identifiers belong to auth.users, not to one team's
-- business profile. Validation is immediate after legacy reconciliation; a
-- half-migrated NOT VALID constraint is not an acceptable release state.
ALTER TABLE public.organization_memberships
 DROP CONSTRAINT organization_memberships_user_id_fkey,
 ADD CONSTRAINT organization_memberships_user_id_fkey
  FOREIGN KEY(user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE workspace_private.account_actors
 DROP CONSTRAINT account_actors_account_id_fkey,
 ADD CONSTRAINT account_actors_account_id_fkey
  FOREIGN KEY(account_id) REFERENCES auth.users(id) ON DELETE RESTRICT;

CREATE TABLE workspace_private.candidate_session_scopes (
  session_id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  profile_id uuid NOT NULL
);
ALTER TABLE workspace_private.candidate_session_scopes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workspace_private.candidate_session_scopes FROM PUBLIC,anon,authenticated,service_role;

-- Departed membership snapshots preserve the canonical-to-historical actor link.
CREATE OR REPLACE FUNCTION workspace_private.account_for(p_actor uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce((SELECT a.account_id FROM workspace_private.account_actors a WHERE a.actor_id=p_actor),
 (SELECT d.account_id FROM workspace_private.candidate_departed_memberships d WHERE d.profile_id=p_actor),p_actor)
$$;

-- Read current Auth assurance from the protected catalog, rather than
-- trusting the caller's declared AAL or an older signed claim alone.
-- An AAL1 session is ineligible as soon as a factor is verified. An AAL2
-- session must still have its verified factor on the same Auth account.
CREATE FUNCTION workspace_private.candidate_session_aal(p_account uuid,p_session uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT s.aal::text FROM auth.sessions s
 WHERE s.id=p_session AND s.user_id=p_account AND (s.not_after IS NULL OR s.not_after>now())
 AND (
  (s.aal::text='aal1' AND NOT EXISTS(SELECT 1 FROM auth.mfa_factors f
    WHERE f.user_id=p_account AND f.status::text='verified'))
  OR (s.aal::text='aal2' AND EXISTS(SELECT 1 FROM auth.mfa_factors f
    WHERE f.id=s.factor_id AND f.user_id=p_account AND f.status::text='verified'))
 )
$$;
REVOKE ALL ON FUNCTION workspace_private.candidate_session_aal(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- A last-team departure invalidates every earlier session, including unbound
-- sessions. Dual-team departure does not invalidate the surviving team.
CREATE FUNCTION workspace_private.candidate_after_last_departure(p_account uuid,p_session uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM auth.sessions s WHERE s.id=p_session AND s.user_id=p_account AND s.created_at IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM workspace_private.candidate_departed_memberships d
  WHERE d.account_id=p_account AND d.last_membership AND d.departed_at>=s.created_at))
$$;
REVOKE ALL ON FUNCTION workspace_private.candidate_after_last_departure(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Only the trusted switch service may bind a fresh session. The verified
-- session must belong to the same canonical account; membership is checked
-- again on every request. A scope row is deliberately retained as a tombstone
-- if the session or membership is revoked, preventing silent fallback to A.
CREATE FUNCTION public.candidate_bind_workspace_session(p_account uuid,p_source_session uuid,p_session uuid,p_org uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_profile uuid; v_session_count int; v_source_aal text; v_fresh_aal text;
BEGIN
 IF p_account IS NULL OR p_source_session IS NULL OR p_session IS NULL OR p_org IS NULL OR p_source_session=p_session
 OR NOT workspace_private.candidate_after_last_departure(p_account,p_source_session)
 OR NOT workspace_private.candidate_after_last_departure(p_account,p_session)
 OR EXISTS(SELECT 1 FROM workspace_private.account_actors WHERE actor_id=p_account)
 OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_account)
 OR EXISTS(SELECT 1 FROM public.profiles WHERE id=p_account AND must_change_password) THEN
  RAISE EXCEPTION 'invalid canonical session' USING ERRCODE='42501';
 END IF;
 -- Hold both existing Auth rows through the binding transaction. Never
 -- bind with an expired, revoked, foreign, or reused source session.
 SELECT count(*) INTO v_session_count FROM (
  SELECT s.id FROM auth.sessions s WHERE s.id IN (p_source_session,p_session)
   AND s.user_id=p_account AND (s.not_after IS NULL OR s.not_after>now())
  ORDER BY s.id FOR SHARE
 ) valid_sessions;
 v_source_aal:=workspace_private.candidate_session_aal(p_account,p_source_session);
 v_fresh_aal:=workspace_private.candidate_session_aal(p_account,p_session);
 IF v_session_count<>2 OR v_source_aal IS NULL OR v_fresh_aal IS DISTINCT FROM v_source_aal OR (EXISTS(SELECT 1 FROM workspace_private.candidate_session_scopes WHERE session_id=p_source_session)
 AND workspace_private.candidate_profile_for(p_account,p_source_session) IS NULL)
 THEN RAISE EXCEPTION 'invalid source or fresh session' USING ERRCODE='42501'; END IF;
 -- Unbound password login may select an active second team even if its
 -- original team disabled the canonical profile; bound disabled scopes deny.
 SELECT p.id INTO v_profile
 FROM public.organization_memberships m
 LEFT JOIN workspace_private.account_actors a ON a.account_id=m.user_id AND a.organization_id=m.organization_id
 JOIN public.profiles p ON p.id=coalesce(a.actor_id,m.user_id) AND p.organization_id=m.organization_id
 WHERE m.user_id=p_account AND m.organization_id=p_org AND p.account_status='active' AND NOT p.must_change_password;
 IF v_profile IS NULL THEN RAISE EXCEPTION 'invalid membership' USING ERRCODE='42501'; END IF;
 INSERT INTO workspace_private.candidate_session_scopes(session_id,account_id,organization_id,profile_id)
 VALUES(p_session,p_account,p_org,v_profile);
 RETURN v_profile;
END $$;
REVOKE ALL ON FUNCTION public.candidate_bind_workspace_session(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_bind_workspace_session(uuid,uuid,uuid,uuid) TO service_role;

CREATE FUNCTION workspace_private.candidate_profile_for(p_account uuid,p_session uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_scope workspace_private.candidate_session_scopes%ROWTYPE; v_profile uuid;
BEGIN
 IF p_account IS NULL OR p_session IS NULL
 OR workspace_private.candidate_session_aal(p_account,p_session) IS NULL
 OR NOT workspace_private.candidate_after_last_departure(p_account,p_session)
 OR EXISTS(SELECT 1 FROM workspace_private.account_actors WHERE actor_id=p_account)
 OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_account)
 OR EXISTS(SELECT 1 FROM public.profiles WHERE id=p_account AND must_change_password) THEN RETURN NULL; END IF;
 SELECT * INTO v_scope FROM workspace_private.candidate_session_scopes WHERE session_id=p_session;
 IF FOUND THEN
  IF v_scope.account_id IS DISTINCT FROM p_account THEN RETURN NULL; END IF;
  SELECT p.id INTO v_profile
  FROM public.organization_memberships m
  LEFT JOIN workspace_private.account_actors a ON a.account_id=m.user_id AND a.organization_id=m.organization_id
  JOIN public.profiles p ON p.id=coalesce(a.actor_id,m.user_id) AND p.organization_id=m.organization_id
  WHERE m.user_id=p_account AND m.organization_id=v_scope.organization_id
   AND p.id=v_scope.profile_id AND p.account_status='active' AND NOT p.must_change_password;
  RETURN v_profile;
 END IF;
 -- While the original home profile exists, an unbound login may resolve
 -- only that profile. Disabled home-team fallback remains an explicit,
 -- separately authorized flow. After completed dissolution physically removes
 -- the home profile, the same Auth identity may resolve its one surviving team.
 IF EXISTS(SELECT 1 FROM public.profiles WHERE id=p_account) THEN
  SELECT p.id INTO v_profile FROM public.profiles p
  JOIN public.organization_memberships m ON m.user_id=p.id AND m.organization_id=p.organization_id
  WHERE p.id=p_account AND p.account_status='active' AND NOT p.must_change_password;
 ELSE
  SELECT p.id INTO v_profile
  FROM public.organization_memberships m
  LEFT JOIN workspace_private.account_actors a
   ON a.account_id=m.user_id AND a.organization_id=m.organization_id
  JOIN public.profiles p ON p.id=coalesce(a.actor_id,m.user_id)
   AND p.organization_id=m.organization_id
  WHERE m.user_id=p_account AND p.account_status='active' AND NOT p.must_change_password
  ORDER BY (m.relationship='owner') DESC,m.created_at LIMIT 1;
 END IF;
 RETURN v_profile;
END $$;
REVOKE ALL ON FUNCTION workspace_private.candidate_profile_for(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION workspace_private.candidate_current_profile()
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_sid text:=auth.jwt()->>'session_id';
BEGIN
 IF v_sid IS NULL OR v_sid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN NULL; END IF;
 IF (auth.jwt()->>'aal') IS DISTINCT FROM workspace_private.candidate_session_aal(auth.uid(),v_sid::uuid) THEN RETURN NULL; END IF;
 RETURN workspace_private.candidate_profile_for(auth.uid(),v_sid::uuid);
END $$;
REVOKE ALL ON FUNCTION workspace_private.candidate_current_profile() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION workspace_private.candidate_current_profile() TO authenticated;

-- Browser bootstrap verifies the current team profile independently of the
-- Auth subject. No target/account/actor arguments are accepted.
CREATE FUNCTION public.candidate_current_workspace()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('account_id',auth.uid(),'profile_id',p.id,'organization_id',p.organization_id)
 FROM public.profiles p WHERE p.id=workspace_private.candidate_current_profile()
$$;
REVOKE ALL ON FUNCTION public.candidate_current_workspace() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_current_workspace() TO authenticated;

-- First login is a separate, restricted bootstrap. No business scope or
-- arbitrary profile argument is granted while the default password is active.
CREATE FUNCTION public.candidate_initial_password_status()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_sid text:=auth.jwt()->>'session_id';
BEGIN
 IF auth.uid() IS NULL OR v_sid IS NULL OR v_sid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 THEN RETURN NULL; END IF;
 IF workspace_private.candidate_session_aal(auth.uid(),v_sid::uuid) IS NULL
 OR (auth.jwt()->>'aal') IS DISTINCT FROM workspace_private.candidate_session_aal(auth.uid(),v_sid::uuid)
 OR EXISTS(SELECT 1 FROM workspace_private.account_actors WHERE actor_id=auth.uid())
 OR EXISTS(SELECT 1 FROM workspace_private.candidate_session_scopes WHERE session_id=v_sid::uuid)
 THEN RETURN NULL; END IF;
 RETURN (
  SELECT jsonb_build_object('id',p.id,'organization_id',p.organization_id,'name',p.name,
   'role',p.role,'login_id',p.login_id,'phone',p.phone,'created_at',p.created_at,'must_change_password',true)
  FROM public.profiles p JOIN public.organization_memberships m
   ON m.user_id=p.id AND m.organization_id=p.organization_id
  WHERE p.id=auth.uid() AND p.account_status='active' AND p.must_change_password
 );
END $$;
REVOKE ALL ON FUNCTION public.candidate_initial_password_status() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_initial_password_status() TO authenticated;

-- Legacy direct unlock is not an acceptable proof that Auth updated a password.
REVOKE EXECUTE ON FUNCTION public.mark_password_changed() FROM PUBLIC,anon,authenticated;
-- Only the trusted credential-change handler may finalize after the Auth
-- update succeeds and global session revocation is confirmed in the catalog.
CREATE FUNCTION public.candidate_finish_initial_password(p_account uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_root public.profiles%ROWTYPE;
BEGIN
 SELECT * INTO v_root FROM public.profiles WHERE id=p_account FOR UPDATE;
 IF NOT FOUND OR v_root.account_status<>'active' OR NOT v_root.must_change_password
 OR EXISTS(SELECT 1 FROM workspace_private.account_actors WHERE actor_id=p_account)
 OR NOT EXISTS(SELECT 1 FROM public.organization_memberships m WHERE m.user_id=p_account AND m.organization_id=v_root.organization_id)
 OR EXISTS(SELECT 1 FROM auth.sessions WHERE user_id=p_account)
 THEN RETURN false; END IF;
 PERFORM set_config('app.allow_privileged_profile_update','on',true);
 UPDATE public.profiles SET must_change_password=false WHERE id=p_account;
 PERFORM set_config('app.allow_privileged_profile_update','',true);
 INSERT INTO public.audit_logs(organization_id,actor_id,actor_name,action,target_type,target_id,result)
 VALUES(v_root.organization_id,p_account,v_root.name,'account.password.initial_changed','profile',p_account,'ok');
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.candidate_finish_initial_password(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_finish_initial_password(uuid) TO service_role;

-- Service-only preflight before Auth issuance. Binding independently
-- rechecks the same source and target after issuance; no TOCTOU authority.
CREATE FUNCTION public.candidate_resolve_workspace(p_account uuid,p_source_session uuid,p_org uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_current uuid;
BEGIN
 IF p_account IS NULL OR p_source_session IS NULL
 OR workspace_private.candidate_session_aal(p_account,p_source_session) IS NULL
 OR NOT workspace_private.candidate_after_last_departure(p_account,p_source_session)
 OR EXISTS(SELECT 1 FROM workspace_private.account_actors WHERE actor_id=p_account)
 OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_account)
 OR EXISTS(SELECT 1 FROM public.profiles WHERE id=p_account AND must_change_password)
 THEN RETURN NULL; END IF;
 v_current:=workspace_private.candidate_profile_for(p_account,p_source_session);
 IF v_current IS NULL AND EXISTS(SELECT 1 FROM workspace_private.candidate_session_scopes WHERE session_id=p_source_session)
 THEN RETURN NULL; END IF;
 RETURN (
  SELECT jsonb_build_object('profile_id',p.id,'organization_id',p.organization_id)
  FROM public.organization_memberships m
  LEFT JOIN workspace_private.account_actors a ON a.account_id=m.user_id AND a.organization_id=m.organization_id
  JOIN public.profiles p ON p.id=coalesce(a.actor_id,m.user_id) AND p.organization_id=m.organization_id
  WHERE m.user_id=p_account AND (p_org IS NULL OR m.organization_id=p_org)
   AND p.account_status='active' AND NOT p.must_change_password
  ORDER BY (p.id=v_current) DESC NULLS LAST, (p.id=p_account) DESC, (m.relationship='owner') DESC, p.id
  LIMIT 1
 );
END $$;
REVOKE ALL ON FUNCTION public.candidate_resolve_workspace(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_resolve_workspace(uuid,uuid,uuid) TO service_role;

-- Discovery only for a fresh, unbound login whose original profile is disabled.
-- It grants no business scope. The switch endpoint reauthenticates and binds
-- a distinct session with the same assurance and verified membership.
CREATE FUNCTION public.candidate_login_fallback_target()
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_sid text:=auth.jwt()->>'session_id'; v_target jsonb;
BEGIN
 IF auth.uid() IS NULL OR v_sid IS NULL OR v_sid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 THEN RETURN NULL; END IF;
 IF workspace_private.candidate_session_aal(auth.uid(),v_sid::uuid) IS NULL
 OR (auth.jwt()->>'aal') IS DISTINCT FROM workspace_private.candidate_session_aal(auth.uid(),v_sid::uuid)
 OR EXISTS(SELECT 1 FROM workspace_private.account_actors WHERE actor_id=auth.uid())
 OR EXISTS(SELECT 1 FROM workspace_private.candidate_session_scopes WHERE session_id=v_sid::uuid)
 THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND account_status='disabled' AND NOT must_change_password)
 THEN RETURN NULL; END IF;
 v_target:=public.candidate_resolve_workspace(auth.uid(),v_sid::uuid,NULL);
 IF (v_target->>'profile_id')::uuid IS DISTINCT FROM auth.uid() THEN RETURN (v_target->>'organization_id')::uuid; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.candidate_login_fallback_target() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_login_fallback_target() TO authenticated;

-- Only a fresh verified session of an account which voluntarily left its
-- last team may redeem a new invitation without a current business scope.
CREATE FUNCTION workspace_private.candidate_rejoinable_session(p_account uuid,p_session uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT workspace_private.candidate_session_aal(p_account,p_session) IS NOT NULL
 AND workspace_private.candidate_after_last_departure(p_account,p_session)
 AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=p_account
  AND p.account_status='disabled' AND NOT p.must_change_password)
 AND EXISTS(SELECT 1 FROM workspace_private.candidate_departed_memberships d
  WHERE d.account_id=p_account AND d.last_membership)
 AND NOT EXISTS(SELECT 1 FROM public.organization_memberships m WHERE m.user_id=p_account)
 AND NOT EXISTS(SELECT 1 FROM workspace_private.account_actors a WHERE a.actor_id=p_account)
 AND NOT EXISTS(SELECT 1 FROM workspace_private.candidate_session_scopes s WHERE s.session_id=p_session)
$$;
REVOKE ALL ON FUNCTION workspace_private.candidate_rejoinable_session(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Provisioning now creates only a team profile, never an Auth user. All
-- invitation/slot changes are atomic and the canonical account is locked.
CREATE FUNCTION public.candidate_provision_workspace(p_account uuid,p_session uuid,p_invite uuid,p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_root public.profiles%ROWTYPE; v_invite workspace_private.invites%ROWTYPE;
 v_profile uuid:=gen_random_uuid(); v_org uuid; v_role text; v_rel text;
BEGIN
 SELECT * INTO v_root FROM public.profiles WHERE id=p_account FOR UPDATE;
 IF NOT FOUND OR (workspace_private.candidate_profile_for(p_account,p_session) IS NULL
 AND NOT (p_invite IS NOT NULL AND p_name IS NULL AND workspace_private.candidate_rejoinable_session(p_account,p_session)))
 OR (p_invite IS NULL)=(p_name IS NULL) THEN RAISE EXCEPTION 'invalid source or action' USING ERRCODE='42501'; END IF;
 IF p_invite IS NOT NULL THEN
  SELECT * INTO v_invite FROM workspace_private.invites WHERE code=p_invite FOR UPDATE;
  IF NOT FOUND OR v_invite.consumed_at IS NOT NULL OR v_invite.expires_at<=now()
   OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=v_invite.invited_by AND p.organization_id=v_invite.organization_id AND p.role::text IN ('boss','owner') AND p.account_status='active' AND NOT p.must_change_password)
   THEN RAISE EXCEPTION 'invalid invite' USING ERRCODE='42501'; END IF;
  v_org:=v_invite.organization_id; v_role:=v_invite.role; v_rel:='member';
 ELSE
  IF char_length(trim(p_name)) NOT BETWEEN 2 AND 50 THEN RAISE EXCEPTION 'invalid team name' USING ERRCODE='22023'; END IF;
  v_role:='owner'; v_rel:='owner';
 END IF;
 IF EXISTS(SELECT 1 FROM public.organization_memberships WHERE user_id=p_account AND (relationship=v_rel OR organization_id=v_org)) THEN RAISE EXCEPTION 'team limit' USING ERRCODE='23505'; END IF;
 IF v_rel='owner' THEN INSERT INTO public.organizations(name) VALUES(trim(p_name)) RETURNING id INTO v_org; END IF;
 INSERT INTO public.organization_memberships(user_id,organization_id,relationship,role) VALUES(p_account,v_org,v_rel,v_role);
 INSERT INTO workspace_private.account_actors(account_id,organization_id,actor_id) VALUES(p_account,v_org,v_profile);
 INSERT INTO public.profiles(id,organization_id,name,role,access_template,account_status,must_change_password,finance_authorized)
 VALUES(v_profile,v_org,v_root.name,CASE WHEN v_rel='owner' THEN 'boss'::public.user_role ELSE 'employee'::public.user_role END,v_role,'active',false,false);
 IF p_invite IS NOT NULL THEN UPDATE workspace_private.invites SET consumed_at=now() WHERE code=p_invite; END IF;
 INSERT INTO public.audit_logs(organization_id,actor_id,actor_name,action,target_type,target_id,result)
 VALUES(v_org,v_profile,v_root.name,CASE WHEN v_invite.code IS NULL THEN 'workspace.create' ELSE 'workspace.join' END,'profile',v_profile,'ok');
 RETURN jsonb_build_object('profile_id',v_profile,'organization_id',v_org);
END $$;
REVOKE ALL ON FUNCTION public.candidate_provision_workspace(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_provision_workspace(uuid,uuid,uuid,text) TO service_role;

-- Authenticated browser entry: derive account AND session from the verified
-- request; never permit the client to designate an actor, role or organization.
CREATE FUNCTION public.candidate_provision_my_workspace(p_invite uuid,p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF workspace_private.candidate_current_profile() IS NULL THEN
  RAISE EXCEPTION 'invalid source' USING ERRCODE='42501';
 END IF;
 RETURN public.candidate_provision_workspace(auth.uid(),(auth.jwt()->>'session_id')::uuid,p_invite,p_name);
END $$;
REVOKE ALL ON FUNCTION public.candidate_provision_my_workspace(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_provision_my_workspace(uuid,text) TO authenticated;

CREATE FUNCTION public.candidate_rejoin_departed_workspace(p_invite uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_sid text:=auth.jwt()->>'session_id'; v_aal text;
BEGIN
 IF p_invite IS NULL OR v_sid IS NULL OR v_sid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 THEN RAISE EXCEPTION 'invalid invitation or session' USING ERRCODE='42501'; END IF;
 v_aal:=workspace_private.candidate_session_aal(auth.uid(),v_sid::uuid);
 IF v_aal IS NULL OR (auth.jwt()->>'aal') IS DISTINCT FROM v_aal
 OR NOT workspace_private.candidate_rejoinable_session(auth.uid(),v_sid::uuid)
 THEN RAISE EXCEPTION 'fresh departed account required' USING ERRCODE='42501'; END IF;
 RETURN public.candidate_provision_workspace(auth.uid(),v_sid::uuid,p_invite,NULL);
END $$;
REVOKE ALL ON FUNCTION public.candidate_rejoin_departed_workspace(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_rejoin_departed_workspace(uuid) TO authenticated;

-- The inviter is the scoped business profile, not the canonical Auth subject.
-- Serialize invitation issuance against the current owner profile.
CREATE OR REPLACE FUNCTION workspace_private.create_invite(p_role text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_actor uuid:=workspace_private.candidate_current_profile(); v_org uuid;
 v_row workspace_private.invites%ROWTYPE;
BEGIN
 SELECT p.organization_id INTO v_org FROM public.profiles p
 WHERE p.id=v_actor AND p.role::text IN ('boss','owner')
 AND p.account_status='active' AND NOT p.must_change_password FOR UPDATE;
 IF NOT FOUND OR p_role IS NULL OR p_role NOT IN ('admin','member') THEN
  RAISE EXCEPTION '僅團隊老闆可邀請成員' USING ERRCODE='42501';
 END IF;
 IF (SELECT count(*) FROM workspace_private.invites WHERE organization_id=v_org
   AND consumed_at IS NULL AND expires_at>now())>=10 THEN
  RAISE EXCEPTION '尚有 10 組未使用邀請碼，請稍後再試';
 END IF;
 INSERT INTO workspace_private.invites(organization_id,invited_by,role)
 VALUES(v_org,v_actor,p_role) RETURNING * INTO v_row;
 RETURN jsonb_build_object('code',v_row.code,'expires_at',v_row.expires_at);
END $$;


-- Team-local suspension preserves all business records and the one Auth
-- identity. Only the actual owner of this scope can change a non-owner.
CREATE FUNCTION public.candidate_set_member_status(p_target uuid,p_status text)
RETURNS public.profiles LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_actor uuid:=workspace_private.candidate_current_profile();
 v_owner public.profiles%ROWTYPE; v_target public.profiles%ROWTYPE; v_before text;
BEGIN
 IF p_status IS NULL OR p_status NOT IN ('active','disabled') OR p_target IS NULL OR p_target=v_actor
 THEN RAISE EXCEPTION 'invalid member status action' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_owner FROM public.profiles WHERE id=v_actor AND role::text IN ('boss','owner')
   AND account_status='active' AND NOT must_change_password FOR UPDATE;
 IF NOT FOUND OR workspace_private.candidate_current_profile() IS DISTINCT FROM v_owner.id
 THEN RAISE EXCEPTION 'owner required' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_target FROM public.profiles WHERE id=p_target AND organization_id=v_owner.organization_id
   AND role::text NOT IN ('boss','owner') FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(
  SELECT 1 FROM public.organization_memberships m
  LEFT JOIN workspace_private.account_actors a ON a.account_id=m.user_id AND a.organization_id=m.organization_id
  WHERE m.organization_id=v_owner.organization_id AND m.relationship='member'
   AND coalesce(a.actor_id,m.user_id)=v_target.id)
 THEN RAISE EXCEPTION 'invalid target membership' USING ERRCODE='42501'; END IF;
 v_before:=v_target.account_status;
 IF v_before IS DISTINCT FROM p_status THEN
  UPDATE public.profiles SET account_status=p_status WHERE id=v_target.id RETURNING * INTO v_target;
  INSERT INTO public.audit_logs(organization_id,actor_id,actor_name,action,target_type,target_id,before_json,after_json,result)
  VALUES(v_owner.organization_id,v_owner.id,v_owner.name,'permission.update','profile',v_target.id::text,
   jsonb_build_object('account_status',v_before)::text,jsonb_build_object('account_status',p_status)::text,'ok');
 END IF;
 RETURN v_target;
END $$;
REVOKE ALL ON FUNCTION public.candidate_set_member_status(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_set_member_status(uuid,text) TO authenticated;

-- Voluntary departure is initiated from the surviving owned team, or the
-- sole joined team itself. The latter revokes all pre-departure sessions.
-- Bind the request to the exact membership instance, not just an org ID.
CREATE FUNCTION public.candidate_leave_joined_workspace(p_membership uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_account uuid:=auth.uid(); v_source uuid; v_owned_org uuid;
 v_member public.organization_memberships%ROWTYPE; v_profile public.profiles%ROWTYPE; v_last boolean;
BEGIN
 IF p_membership IS NULL OR v_account IS NULL THEN RAISE EXCEPTION 'invalid departure' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.profiles WHERE id=v_account FOR UPDATE;
 v_source:=workspace_private.candidate_current_profile();
 SELECT p.organization_id INTO v_owned_org FROM public.profiles p
 JOIN public.organization_memberships m ON m.user_id=v_account AND m.organization_id=p.organization_id
 WHERE p.id=v_source AND p.role::text IN ('boss','owner') AND p.account_status='active'
 AND NOT p.must_change_password AND m.relationship='owner' FOR UPDATE OF p,m;
 v_last:=v_owned_org IS NULL;
 SELECT * INTO v_member FROM public.organization_memberships WHERE id=p_membership AND user_id=v_account
 AND relationship='member' AND (v_last OR organization_id<>v_owned_org) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid departure membership' USING ERRCODE='42501'; END IF;
 SELECT p.* INTO v_profile FROM public.profiles p
 WHERE p.id=coalesce((SELECT a.actor_id FROM workspace_private.account_actors a
 WHERE a.account_id=v_account AND a.organization_id=v_member.organization_id),v_account)
 AND p.organization_id=v_member.organization_id AND p.role::text NOT IN ('boss','owner') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid departure profile' USING ERRCODE='42501'; END IF;
 IF v_last AND (v_source IS DISTINCT FROM v_profile.id OR
  (SELECT count(*) FROM public.organization_memberships WHERE user_id=v_account)<>1)
 THEN RAISE EXCEPTION 'switch to owned team first' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.attendance WHERE user_id=v_profile.id AND organization_id=v_member.organization_id AND status='clocked_in')
 OR EXISTS(SELECT 1 FROM public.line_flow_drafts WHERE profile_id=v_profile.id AND organization_id=v_member.organization_id
 AND flow_status IN ('collecting','awaiting_confirmation','processing','paused'))
 OR EXISTS(SELECT 1 FROM r2_private.media_objects WHERE actor_id=v_profile.id AND organization_id=v_member.organization_id
 AND state IN ('reserved','writing','delete_pending'))
 THEN RAISE EXCEPTION 'unfinished team work' USING ERRCODE='55000'; END IF;
 INSERT INTO workspace_private.candidate_departed_memberships(membership_id,account_id,organization_id,profile_id,last_membership)
 VALUES(v_member.id,v_account,v_member.organization_id,v_profile.id,v_last);
 UPDATE public.profiles SET account_status='disabled' WHERE id=v_profile.id;
 -- Remove only the live mapping/slot. Retain every profile and business row.
 DELETE FROM workspace_private.account_actors WHERE account_id=v_account AND organization_id=v_member.organization_id;
 DELETE FROM public.organization_memberships WHERE id=v_member.id;
 INSERT INTO public.audit_logs(organization_id,actor_id,actor_name,action,target_type,target_id,before_json,after_json,result)
 VALUES(v_member.organization_id,v_profile.id,v_profile.name,'workspace.leave','profile',v_profile.id::text,
 jsonb_build_object('membership_id',v_member.id,'account_status',v_profile.account_status)::text,
 jsonb_build_object('account_status','disabled','membership_removed',true)::text,'ok');
 RETURN v_member.organization_id;
END $$;
REVOKE ALL ON FUNCTION public.candidate_leave_joined_workspace(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_leave_joined_workspace(uuid) TO authenticated;

-- Rejoining uses a fresh invitation and a fresh team profile; old bound
-- sessions, permissions and history must never become active again.
CREATE FUNCTION workspace_private.candidate_guard_departed_profile()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.account_status='active' AND EXISTS(SELECT 1 FROM workspace_private.candidate_departed_memberships d WHERE d.profile_id=NEW.id)
 THEN RAISE EXCEPTION 'departed profile cannot be reactivated' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION workspace_private.candidate_guard_departed_profile() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER candidate_guard_departed_profile BEFORE UPDATE OF account_status ON public.profiles
 FOR EACH ROW EXECUTE FUNCTION workspace_private.candidate_guard_departed_profile();

-- Serialize new open shifts / R2 reservations against departure's profile
-- lock. A pre-exit in-flight operation completes first or is refused after
-- suspension. Stored media and historical attendance remain untouched.
CREATE FUNCTION workspace_private.candidate_guard_open_attendance()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.status='clocked_in' THEN
  PERFORM 1 FROM public.profiles p WHERE p.id=NEW.user_id AND p.organization_id=NEW.organization_id
  AND p.account_status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'inactive attendance actor' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION workspace_private.candidate_guard_open_attendance() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER candidate_guard_open_attendance BEFORE INSERT ON public.attendance
 FOR EACH ROW EXECUTE FUNCTION workspace_private.candidate_guard_open_attendance();

CREATE FUNCTION workspace_private.candidate_guard_pending_media()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.state IN ('reserved','writing') THEN
  PERFORM 1 FROM public.profiles p WHERE p.id=NEW.actor_id AND p.organization_id=NEW.organization_id
  AND p.account_status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'inactive media actor' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION workspace_private.candidate_guard_pending_media() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER candidate_guard_pending_media BEFORE INSERT OR UPDATE OF state ON r2_private.media_objects
 FOR EACH ROW EXECUTE FUNCTION workspace_private.candidate_guard_pending_media();

-- Only the trusted account-creation service may register a newly created
-- Auth account. Revalidate the exact owner scope after external Auth I/O.
-- Profile, membership trigger and audit are one database transaction.
CREATE FUNCTION public.candidate_register_new_member(
 p_account uuid,p_session uuid,p_aal text,p_actor uuid,p_org uuid,
 p_new uuid,p_request uuid,p_login text,p_name text,p_phone text)
RETURNS public.profiles LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_owner public.profiles%ROWTYPE; v_member public.profiles%ROWTYPE;
BEGIN
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_account FOR SHARE;
 IF NOT FOUND OR p_aal IS NULL OR p_aal IS DISTINCT FROM workspace_private.candidate_session_aal(p_account,p_session)
 OR p_actor IS NULL OR p_actor IS DISTINCT FROM workspace_private.candidate_profile_for(p_account,p_session)
 THEN RAISE EXCEPTION 'invalid owner session' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_owner FROM public.profiles WHERE id=p_actor AND organization_id=p_org
 AND role::text IN ('boss','owner') AND account_status='active' AND NOT must_change_password FOR UPDATE;
 IF NOT FOUND OR workspace_private.candidate_profile_for(p_account,p_session) IS DISTINCT FROM v_owner.id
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
REVOKE ALL ON FUNCTION public.candidate_register_new_member(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_register_new_member(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text) TO service_role;

-- Read only the exact opening request. No password resets, global account
-- search, or reuse of an unrelated Auth user. An orphan may be registered
-- with the original request after the service proves its original password.
CREATE FUNCTION public.candidate_member_opening_status(
 p_account uuid,p_session uuid,p_aal text,p_actor uuid,p_org uuid,p_request uuid,p_login text,p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_owner uuid; v_id uuid; v_member public.profiles%ROWTYPE;
BEGIN
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_account FOR SHARE;
 IF NOT FOUND OR p_aal IS NULL OR p_aal IS DISTINCT FROM workspace_private.candidate_session_aal(p_account,p_session)
 OR p_actor IS NULL OR p_actor IS DISTINCT FROM workspace_private.candidate_profile_for(p_account,p_session)
 THEN RAISE EXCEPTION 'invalid owner session' USING ERRCODE='42501'; END IF;
 SELECT id INTO v_owner FROM public.profiles WHERE id=p_actor AND organization_id=p_org
 AND role::text IN ('boss','owner') AND account_status='active' AND NOT must_change_password FOR SHARE;
 IF NOT FOUND OR workspace_private.candidate_profile_for(p_account,p_session) IS DISTINCT FROM v_owner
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
REVOKE ALL ON FUNCTION public.candidate_member_opening_status(uuid,uuid,text,uuid,uuid,uuid,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_member_opening_status(uuid,uuid,text,uuid,uuid,uuid,text,text) TO service_role;

-- No direct authenticated status writes, including those from the old UI.
-- Other profile columns retain their original RLS and audit protections.
CREATE FUNCTION workspace_private.candidate_guard_member_status()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF current_user='authenticated' AND NEW.account_status IS DISTINCT FROM OLD.account_status
 THEN RAISE EXCEPTION 'use scoped member status operation' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION workspace_private.candidate_guard_member_status() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER candidate_guard_member_status BEFORE UPDATE OF account_status ON public.profiles
 FOR EACH ROW EXECUTE FUNCTION workspace_private.candidate_guard_member_status();

-- LINE identity belongs only to the canonical account. Team profile IDs
-- are resolved from current membership, never from a postback or a copied
-- line_user_id. One context per private chat; no draft is transferred.
CREATE TABLE workspace_private.candidate_line_contexts (
 line_user_id text PRIMARY KEY,
 account_id uuid NOT NULL,
 profile_id uuid,
 organization_id uuid,
 epoch uuid NOT NULL DEFAULT gen_random_uuid(),
 explicit_choice boolean NOT NULL DEFAULT false,
 selected_event_ms bigint NOT NULL DEFAULT 0,
 CHECK ((profile_id IS NULL)=(organization_id IS NULL))
);
ALTER TABLE workspace_private.candidate_line_contexts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workspace_private.candidate_line_contexts FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION workspace_private.candidate_line_members(p_account uuid)
RETURNS TABLE(profile_id uuid,organization_id uuid,team_name text,profile_name text,role text,access_template text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT p.id,m.organization_id,o.name,p.name,p.role::text,p.access_template
 FROM public.organization_memberships m
 JOIN public.organizations o ON o.id=m.organization_id
 LEFT JOIN workspace_private.account_actors a ON a.account_id=m.user_id AND a.organization_id=m.organization_id
 JOIN public.profiles p ON p.id=coalesce(a.actor_id,m.user_id) AND p.organization_id=m.organization_id
 WHERE m.user_id=p_account AND p.account_status='active' AND NOT p.must_change_password
$$;
REVOKE ALL ON FUNCTION workspace_private.candidate_line_members(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Shared authorization for native LINE write RPCs. A revoked selection
-- is not silently redirected to the canonical root or another valid team.
CREATE FUNCTION workspace_private.candidate_line_profile(p_line text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT c.profile_id FROM workspace_private.candidate_line_contexts c
 JOIN public.profiles root ON root.id=c.account_id AND root.line_user_id=c.line_user_id AND NOT root.must_change_password
 JOIN auth.users u ON u.id=root.id
 JOIN workspace_private.candidate_line_members(root.id) m ON m.profile_id=c.profile_id AND m.organization_id=c.organization_id
 WHERE c.line_user_id=p_line AND NOT EXISTS(SELECT 1 FROM workspace_private.account_actors a WHERE a.actor_id=root.id)
 AND (c.explicit_choice OR (SELECT count(*) FROM public.organization_memberships om WHERE om.user_id=root.id)=1)
$$;
REVOKE ALL ON FUNCTION workspace_private.candidate_line_profile(text) FROM PUBLIC,anon,authenticated,service_role;

-- Called by trusted signed-webhook processing only, within the per-LINE-user
-- event lease. Membership is rechecked even if a previously issued epoch
-- is presented. A selection event never resumes/replays the triggering action.
CREATE FUNCTION public.candidate_line_route(p_line text,p_event_ms bigint,p_org uuid DEFAULT NULL,p_epoch uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_root public.profiles%ROWTYPE; v_ctx workspace_private.candidate_line_contexts%ROWTYPE;
 v_target record; v_choices jsonb; v_count int; v_draft public.line_flow_drafts%ROWTYPE; v_profile uuid;
BEGIN
 IF nullif(p_line,'') IS NULL OR char_length(p_line)>200 OR p_event_ms IS NULL OR p_event_ms<=0 OR
  p_event_ms>(extract(epoch from clock_timestamp())*1000)::bigint+300000 OR (p_org IS NULL)<>(p_epoch IS NULL)
 THEN RETURN jsonb_build_object('status','blocked'); END IF;
 SELECT p.* INTO v_root FROM public.profiles p WHERE p.line_user_id=p_line FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unbound'); END IF;
 IF v_root.must_change_password OR EXISTS(SELECT 1 FROM workspace_private.account_actors a WHERE a.actor_id=v_root.id)
 OR NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=v_root.id)
 THEN RETURN jsonb_build_object('status','blocked'); END IF;
 SELECT count(*) INTO v_count FROM public.organization_memberships m WHERE m.user_id=v_root.id;
 SELECT coalesce(jsonb_agg(jsonb_build_object('organization_id',m.organization_id,'name',m.team_name) ORDER BY m.organization_id),'[]'::jsonb)
 INTO v_choices FROM workspace_private.candidate_line_members(v_root.id) m;
 IF v_count NOT BETWEEN 1 AND 2 OR jsonb_array_length(v_choices)=0 THEN RETURN jsonb_build_object('status','blocked'); END IF;

 INSERT INTO workspace_private.candidate_line_contexts(line_user_id,account_id)
 VALUES(p_line,v_root.id) ON CONFLICT(line_user_id) DO NOTHING;
 SELECT * INTO v_ctx FROM workspace_private.candidate_line_contexts WHERE line_user_id=p_line FOR UPDATE;
 IF v_ctx.account_id<>v_root.id THEN RETURN jsonb_build_object('status','blocked'); END IF;
 -- Keep existing one-active-draft invariant across teams. In particular,
 -- the selection path must not move, cancel or delete another team's media.
 SELECT * INTO v_draft FROM public.line_flow_drafts d WHERE d.line_user_id=p_line
 AND d.flow_status IN ('collecting','awaiting_confirmation','processing','paused') FOR UPDATE;
 IF p_event_ms<=v_ctx.selected_event_ms THEN RETURN jsonb_build_object('status','stale'); END IF;

 IF p_org IS NOT NULL THEN
  IF v_ctx.epoch<>p_epoch THEN RETURN jsonb_build_object('status','stale'); END IF;
  SELECT * INTO v_target FROM workspace_private.candidate_line_members(v_root.id) m WHERE m.organization_id=p_org;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','blocked'); END IF;
  IF v_draft.id IS NOT NULL AND (v_draft.profile_id<>v_target.profile_id OR v_draft.organization_id<>p_org)
   THEN RETURN jsonb_build_object('status','draft'); END IF;
  UPDATE workspace_private.candidate_line_contexts SET profile_id=v_target.profile_id,organization_id=p_org,
   epoch=gen_random_uuid(),explicit_choice=true,selected_event_ms=p_event_ms WHERE line_user_id=p_line RETURNING * INTO v_ctx;
 ELSIF v_ctx.profile_id IS NULL AND NOT v_ctx.explicit_choice AND v_count=1 AND jsonb_array_length(v_choices)=1 THEN
  SELECT * INTO v_target FROM workspace_private.candidate_line_members(v_root.id);
  IF v_draft.id IS NOT NULL AND (v_draft.profile_id<>v_target.profile_id OR v_draft.organization_id<>v_target.organization_id)
   THEN RETURN jsonb_build_object('status','draft'); END IF;
  UPDATE workspace_private.candidate_line_contexts SET profile_id=v_target.profile_id,organization_id=v_target.organization_id,
   selected_event_ms=p_event_ms-1 WHERE line_user_id=p_line RETURNING * INTO v_ctx;
 END IF;

 v_profile:=workspace_private.candidate_line_profile(p_line);
 IF v_profile IS NULL THEN
  -- Once an existing selection has become ineligible, invalidate the old
  -- buttons and require a fresh explicit choice, even with one team left.
  IF v_ctx.profile_id IS NOT NULL THEN
   UPDATE workspace_private.candidate_line_contexts SET profile_id=NULL,organization_id=NULL,
    epoch=gen_random_uuid(),explicit_choice=true,selected_event_ms=p_event_ms WHERE line_user_id=p_line RETURNING * INTO v_ctx;
  END IF;
  RETURN jsonb_build_object('status','choose','epoch',v_ctx.epoch,'choices',v_choices);
 END IF;
 IF v_draft.id IS NOT NULL AND (v_draft.profile_id<>v_profile OR v_draft.organization_id<>v_ctx.organization_id)
 THEN RETURN jsonb_build_object('status','draft'); END IF;
 SELECT * INTO v_target FROM workspace_private.candidate_line_members(v_root.id) m WHERE m.profile_id=v_profile AND m.organization_id=v_ctx.organization_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','blocked'); END IF;
 RETURN jsonb_build_object('status','ready','epoch',v_ctx.epoch,'choices',v_choices,'team_name',v_target.team_name,'draft_type',v_draft.flow_type,
  'profile',jsonb_build_object('id',v_target.profile_id,'organization_id',v_target.organization_id,'name',v_target.profile_name,
  'role',v_target.role,'access_template',v_target.access_template,'line_user_id',p_line));
END $$;
REVOKE ALL ON FUNCTION public.candidate_line_route(text,bigint,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_line_route(text,bigint,uuid,uuid) TO service_role;

-- Read-only handoff assertion: the chat epoch is an anti-stale scope
-- marker, NOT a credential. Auth session, AAL, active membership and the
-- bound LINE identity must independently resolve to the same team profile.
-- Static rich-menu routes omit the epoch, but still require an active chat
-- selection and explicit confirmation on the web; never select a team here.
CREATE FUNCTION public.candidate_liff_scope(p_epoch uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('profile_id',c.profile_id,'organization_id',c.organization_id,
   'team_name',o.name,'epoch',c.epoch)
 FROM workspace_private.candidate_line_contexts c
 JOIN public.profiles root ON root.id=c.account_id AND root.line_user_id=c.line_user_id
 JOIN public.organizations o ON o.id=c.organization_id
 WHERE c.account_id=auth.uid()
 AND c.profile_id=workspace_private.candidate_current_profile()
 AND c.profile_id=workspace_private.candidate_line_profile(c.line_user_id)
 AND (p_epoch IS NULL OR c.epoch=p_epoch)
 AND NOT EXISTS(SELECT 1 FROM public.line_flow_drafts d WHERE d.line_user_id=c.line_user_id
   AND d.flow_status IN ('collecting','awaiting_confirmation','processing','paused'))
$$;
REVOKE ALL ON FUNCTION public.candidate_liff_scope(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_liff_scope(uuid) TO authenticated;

-- Invalidate on team suspension or root credential/binding changes, even
-- when no LINE event arrives during the suspension. Never delete drafts.
CREATE FUNCTION workspace_private.candidate_invalidate_line_context()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.account_status IS DISTINCT FROM OLD.account_status AND NEW.account_status<>'active'
 OR NEW.must_change_password IS DISTINCT FROM OLD.must_change_password AND NEW.must_change_password
 OR NEW.line_user_id IS DISTINCT FROM OLD.line_user_id THEN
  UPDATE workspace_private.candidate_line_contexts c SET profile_id=NULL,organization_id=NULL,
   epoch=gen_random_uuid(),explicit_choice=true,
   selected_event_ms=greatest(c.selected_event_ms,(extract(epoch from clock_timestamp())*1000)::bigint)
  WHERE (c.profile_id=NEW.id AND (NEW.account_status<>'active' OR NEW.must_change_password))
   OR (c.account_id=NEW.id AND (NEW.must_change_password OR NEW.line_user_id IS DISTINCT FROM OLD.line_user_id));
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION workspace_private.candidate_invalidate_line_context() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER candidate_invalidate_line_context AFTER UPDATE OF account_status,must_change_password,line_user_id
 ON public.profiles FOR EACH ROW EXECUTE FUNCTION workspace_private.candidate_invalidate_line_context();

-- Candidate account-wide LINE linking. No raw User ID from the browser, no
-- legacy six-character code, no replacement of another account's binding.
-- Both one-time secrets are hashed; the second is returned only in the
-- private signed LINE reply. The initiating, still-authorized web session
-- must confirm. No personal LINE identifier is exposed by the status RPC.
CREATE TABLE workspace_private.candidate_line_bind_requests (
 account_id uuid PRIMARY KEY,
 session_id uuid NOT NULL,
 actor_id uuid NOT NULL,
 aal text NOT NULL,
 claim_hash bytea UNIQUE NOT NULL,
 confirm_hash bytea,
 claimed_line text,
 created_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 CHECK ((confirm_hash IS NULL)=(claimed_line IS NULL))
);
ALTER TABLE workspace_private.candidate_line_bind_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workspace_private.candidate_line_bind_requests FROM PUBLIC,anon,authenticated,service_role;

-- Old RPCs and direct profile edits do not prove possession of a LINE chat.
REVOKE EXECUTE ON FUNCTION public.create_line_bind_code() FROM PUBLIC,anon,authenticated,service_role;
REVOKE EXECUTE ON FUNCTION public.consume_line_bind_code(text,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION workspace_private.candidate_guard_line_binding()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 -- Distinct procedural branches are intentional: never access a private
 -- catalog (even via a planned subquery) for an ordinary profile insert or
 -- unchanged LINE column. OLD is not a valid record on INSERT.
 IF TG_OP='INSERT' THEN
  IF NEW.line_user_id IS NULL THEN RETURN NEW; END IF;
 ELSE
  IF NEW.line_user_id IS NOT DISTINCT FROM OLD.line_user_id THEN RETURN NEW; END IF;
 END IF;
 IF current_user IN ('anon','authenticated','service_role') THEN
  RAISE EXCEPTION 'LINE binding requires verified canonical flow' USING ERRCODE='42501';
 END IF;
 IF NEW.line_user_id IS NOT NULL AND EXISTS(SELECT 1 FROM workspace_private.account_actors a WHERE a.actor_id=NEW.id) THEN
  RAISE EXCEPTION 'LINE binding belongs to canonical root' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION workspace_private.candidate_guard_line_binding() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER candidate_guard_line_binding BEFORE INSERT OR UPDATE OF line_user_id ON public.profiles
 FOR EACH ROW EXECUTE FUNCTION workspace_private.candidate_guard_line_binding();

CREATE FUNCTION public.candidate_line_binding_status()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('bound',root.line_user_id IS NOT NULL)
 FROM public.profiles root
 WHERE root.id=auth.uid() AND workspace_private.candidate_current_profile() IS NOT NULL
$$;
REVOKE ALL ON FUNCTION public.candidate_line_binding_status() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_line_binding_status() TO authenticated;

CREATE FUNCTION public.candidate_line_binding_start()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_actor uuid; v_root public.profiles%ROWTYPE; v_code text:=replace(gen_random_uuid()::text,'-','');
 v_now timestamptz:=clock_timestamp(); v_sid uuid;
BEGIN
 SELECT * INTO v_root FROM public.profiles WHERE id=auth.uid() FOR UPDATE;
 v_actor:=workspace_private.candidate_current_profile();
 IF NOT FOUND OR v_actor IS NULL OR v_root.line_user_id IS NOT NULL
 THEN RAISE EXCEPTION 'invalid LINE bind scope or already bound' USING ERRCODE='42501'; END IF;
 v_sid:=(auth.jwt()->>'session_id')::uuid;
 INSERT INTO workspace_private.candidate_line_bind_requests(account_id,session_id,actor_id,aal,claim_hash,created_at,expires_at)
 VALUES(v_root.id,v_sid,v_actor,auth.jwt()->>'aal',sha256(convert_to(v_code,'UTF8')),v_now,v_now+interval '5 minutes')
 ON CONFLICT(account_id) DO UPDATE SET session_id=excluded.session_id,actor_id=excluded.actor_id,aal=excluded.aal,
 claim_hash=excluded.claim_hash,confirm_hash=NULL,claimed_line=NULL,created_at=excluded.created_at,expires_at=excluded.expires_at;
 RETURN jsonb_build_object('code',v_code,'expires_at',v_now+interval '5 minutes');
END $$;
REVOKE ALL ON FUNCTION public.candidate_line_binding_start() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_line_binding_start() TO authenticated;

CREATE FUNCTION public.candidate_line_binding_claim(p_code text,p_line text,p_event_ms bigint)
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
 OR workspace_private.candidate_profile_for(v_account,v_req.session_id) IS DISTINCT FROM v_req.actor_id
 OR workspace_private.candidate_session_aal(v_account,v_req.session_id) IS DISTINCT FROM v_req.aal
 OR EXISTS(SELECT 1 FROM public.profiles p WHERE p.line_user_id=p_line)
 THEN RETURN NULL; END IF;
 UPDATE workspace_private.candidate_line_bind_requests SET confirm_hash=sha256(convert_to(v_confirm,'UTF8')),claimed_line=p_line
 WHERE account_id=v_account;
 RETURN jsonb_build_object('confirmation',v_confirm);
END $$;
REVOKE ALL ON FUNCTION public.candidate_line_binding_claim(text,text,bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_line_binding_claim(text,text,bigint) TO service_role;

CREATE FUNCTION public.candidate_line_binding_confirm(p_confirmation text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_req workspace_private.candidate_line_bind_requests%ROWTYPE; v_root public.profiles%ROWTYPE; v_actor public.profiles%ROWTYPE;
BEGIN
 IF p_confirmation IS NULL OR p_confirmation !~ '^[0-9a-f]{32}$' THEN RETURN false; END IF;
 SELECT * INTO v_root FROM public.profiles WHERE id=auth.uid() FOR UPDATE;
 IF NOT FOUND OR v_root.line_user_id IS NOT NULL THEN RETURN false; END IF;
 SELECT * INTO v_req FROM workspace_private.candidate_line_bind_requests WHERE account_id=v_root.id FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM auth.sessions WHERE id=v_req.session_id AND user_id=v_root.id FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO v_actor FROM public.profiles WHERE id=v_req.actor_id FOR SHARE;
 IF NOT FOUND OR v_req.expires_at<=clock_timestamp() OR v_req.confirm_hash IS DISTINCT FROM sha256(convert_to(p_confirmation,'UTF8'))
 OR v_req.session_id::text IS DISTINCT FROM (auth.jwt()->>'session_id')
 OR v_req.aal IS DISTINCT FROM (auth.jwt()->>'aal')
 OR workspace_private.candidate_current_profile() IS DISTINCT FROM v_req.actor_id THEN RETURN false; END IF;
 -- Serialize competing confirmations for one LINE identity. Never overwrite a
 -- prior binding or attach drafts left by a different account.
 PERFORM pg_advisory_xact_lock(hashtextextended(v_req.claimed_line,77311));
 IF EXISTS(SELECT 1 FROM public.profiles p WHERE p.line_user_id=v_req.claimed_line)
 OR EXISTS(SELECT 1 FROM public.line_flow_drafts d WHERE d.line_user_id=v_req.claimed_line
  AND d.flow_status IN ('collecting','awaiting_confirmation','processing','paused')
  AND workspace_private.account_for(d.profile_id) IS DISTINCT FROM v_root.id)
 THEN RETURN false; END IF;
 UPDATE public.profiles SET line_user_id=v_req.claimed_line WHERE id=v_root.id;
 INSERT INTO workspace_private.candidate_line_contexts(line_user_id,account_id,selected_event_ms)
 VALUES(v_req.claimed_line,v_root.id,(extract(epoch from clock_timestamp())*1000)::bigint)
 ON CONFLICT(line_user_id) DO UPDATE SET account_id=excluded.account_id,profile_id=NULL,organization_id=NULL,
  explicit_choice=false,epoch=gen_random_uuid(),selected_event_ms=greatest(candidate_line_contexts.selected_event_ms,excluded.selected_event_ms);
 DELETE FROM workspace_private.candidate_line_bind_requests WHERE account_id=v_root.id;
 INSERT INTO public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,result)
 VALUES(v_actor.organization_id,'line.bind',v_actor.id,v_actor.name,'profile',v_actor.id::text,'ok');
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.candidate_line_binding_confirm(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_line_binding_confirm(text) TO authenticated;

CREATE FUNCTION public.candidate_line_binding_unlink()
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_root public.profiles%ROWTYPE; v_actor public.profiles%ROWTYPE;
BEGIN
 SELECT * INTO v_root FROM public.profiles WHERE id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO v_actor FROM public.profiles WHERE id=workspace_private.candidate_current_profile() FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 DELETE FROM workspace_private.candidate_line_bind_requests WHERE account_id=v_root.id;
 IF v_root.line_user_id IS NULL THEN RETURN true; END IF;
 -- Existing context invalidation rotates epoch atomically. Preserve unfinished
 -- drafts and all history. No messaging API network call or background retry.
 UPDATE public.profiles SET line_user_id=NULL WHERE id=v_root.id;
 INSERT INTO public.audit_logs(organization_id,action,actor_id,actor_name,target_type,target_id,result)
 VALUES(v_actor.organization_id,'line.unbind',v_actor.id,v_actor.name,'profile',v_actor.id::text,'ok');
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.candidate_line_binding_unlink() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_line_binding_unlink() TO authenticated;

-- Do not rely on an earlier Edge lookup for draft writes. Bind each draft
-- to the selected current team; immutable ownership also protects a draft
-- when an account switches or is suspended mid-operation.
CREATE FUNCTION workspace_private.candidate_guard_line_draft()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.profile_id IS DISTINCT FROM OLD.profile_id OR
  NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.line_user_id IS DISTINCT FROM OLD.line_user_id)
 THEN RAISE EXCEPTION 'immutable LINE draft scope' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.profiles WHERE id=workspace_private.account_for(NEW.profile_id) FOR SHARE;
 PERFORM 1 FROM public.profiles WHERE id=NEW.profile_id AND organization_id=NEW.organization_id FOR SHARE;
 PERFORM 1 FROM workspace_private.candidate_line_contexts WHERE line_user_id=NEW.line_user_id FOR SHARE;
 IF workspace_private.candidate_line_profile(NEW.line_user_id) IS DISTINCT FROM NEW.profile_id
 OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=NEW.profile_id AND p.organization_id=NEW.organization_id)
 THEN RAISE EXCEPTION 'invalid LINE draft scope' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION workspace_private.candidate_guard_line_draft() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER candidate_guard_line_draft BEFORE INSERT OR UPDATE ON public.line_flow_drafts
 FOR EACH ROW EXECUTE FUNCTION workspace_private.candidate_guard_line_draft();

-- Preserve the existing atomic todo ownership and audit predicates, but
-- check the selected canonical LINE profile instead of a duplicated binding.
DO $$
DECLARE definition text;
BEGIN
 SELECT pg_get_functiondef('public.complete_line_todo_atomic(uuid,uuid,uuid,text)'::regprocedure) INTO definition;
 IF position('line_user_id=p_line_user_id' IN definition)=0 THEN RAISE EXCEPTION 'candidate LINE todo dependency changed'; END IF;
 EXECUTE replace(definition,'line_user_id=p_line_user_id','id=workspace_private.candidate_line_profile(p_line_user_id)');
END $$;

-- Narrow integration spike over existing functions only. This allowlist is
-- explicitly NOT a general catalog rewrite or migration generator.
DO $$
DECLARE signature text; definition text;
BEGIN
 FOREACH signature IN ARRAY ARRAY[
  'public.current_user_org_id()','public.current_user_role()','public.current_user_is_boss_like()',
  'public.current_user_feature_enabled(text)','workspace_private.is_platform_operator()',
  'public.guard_audit_profile_update()',
  'public.clock_in_with_address_atomic(double precision,double precision,text,text)',
  'public.clock_out_with_address_atomic(double precision,double precision,text,text)',
  'public.audit_authenticated_field_finance()','public.audit_authenticated_salary_write()','public.audit_own_todo_completion()',
  'public.create_assigned_todo_atomic(uuid,text,text,text)','public.create_notices_for_roles(text[],text,text,text,text,boolean,boolean)',
  'public.assign_attendance_site_atomic(uuid)','public.approve_attendance_correction_atomic(uuid)',
  'public.protect_attendance_correction_review()','public.review_cash_receipt_atomic(uuid,text,text)',
  'public.cancel_employee_advance_atomic(uuid,text)','public.settle_employee_advances_atomic(uuid[],text)',
  'public.upsert_employee_pay_setting_atomic(uuid,text,numeric,date,text)',
  'public.confirm_salary_statement(uuid,integer,integer)','public.release_salary_statement(uuid)',
  'public.correct_salary_entry_atomic(uuid,numeric,text,text,boolean,text,timestamptz)',
  'public.photo_path_allowed(text,boolean)','public.photo_site_allowed(uuid)',
  'private.check_construction_photo_delete(uuid[])','public.prepare_construction_photo_delete(uuid[])',
  'public.confirm_construction_photo_delete(uuid[])','workspace_private.r2_read_locator(text)',
  'workspace_private.r2_prepare_web_delete(text)',
  'public.protect_issued_billing_document()','public.protect_quotation_privileged_transition()',
  'public.authorize_quotation_version_soft_delete()','public.get_quote_version_delete_preview(uuid)',
  'public.delete_quote_version_confirmed(uuid,jsonb)','private.quote_delete_scope(uuid)',
  'public.delete_quote_confirmed(uuid,jsonb)','private.billing_delete_scope(text,uuid)',
  'public.delete_billing_confirmed(text,uuid,jsonb)','private.site_finance_purge_allowed(text,uuid,uuid)',
  'public.link_receipt_payment(uuid,uuid,text)','public.void_linked_receipt_payment(uuid,text)',
  'private.receipt_payment_void_active(uuid,uuid)'
 ] LOOP
  SELECT pg_get_functiondef(signature::regprocedure) INTO definition;
  IF position('auth.uid()' IN definition)=0 THEN RAISE EXCEPTION 'candidate dependency changed: %',signature; END IF;
  EXECUTE replace(definition,'auth.uid()','workspace_private.candidate_current_profile()');
 END LOOP;
END $$;
-- The exact membership ID is read-only and changes on a new invitation.
CREATE OR REPLACE FUNCTION workspace_private.list_my_workspaces()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_actor uuid:=workspace_private.candidate_current_profile(); v_result jsonb;
BEGIN
 IF v_actor IS NULL OR public.current_user_org_id() IS NULL THEN
  RAISE EXCEPTION '尚未登入或帳號未啟用' USING ERRCODE='42501';
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object(
 'user_id',v_actor,'membership_id',m.id,'organization_id',m.organization_id,'relationship',m.relationship,
 'role',CASE WHEN m.relationship='owner' THEN 'owner' WHEN p.id IS NULL THEN m.role
 WHEN p.role::text='admin' OR p.access_template IN ('owner','admin') THEN 'admin' ELSE 'member' END,
 'switchable',coalesce(p.account_status='active' AND NOT p.must_change_password,false),
 'organizations',jsonb_build_object('name',o.name))
 ORDER BY (m.relationship='owner') DESC,m.created_at),'[]'::jsonb)
 INTO v_result FROM public.organization_memberships m
 JOIN public.organizations o ON o.id=m.organization_id
 LEFT JOIN workspace_private.account_actors a ON a.account_id=m.user_id AND a.organization_id=m.organization_id
 LEFT JOIN public.profiles p ON p.id=coalesce(a.actor_id,m.user_id) AND p.organization_id=m.organization_id
 WHERE m.user_id=auth.uid();
 RETURN v_result;
END $$;

-- Explicitly reviewed business-profile policies. Preserve original role,
-- permissive/restrictive status, operations and every other predicate.
-- Do not replace auth.uid() in account identity/LINE/platform policies here.
DO $policies$
DECLARE p record; old_using text; old_check text; stmt text;
BEGIN
 FOR p IN SELECT * FROM (VALUES
 ('attendance','attendance_update_own'),('attendance','attendance_write_own'),
 ('attendance_corrections','attendance_corrections_insert_own'),
 ('attendance_corrections','attendance_corrections_pending_insert_guard'),
 ('attendance_corrections','attendance_corrections_select_own_or_approver'),
 ('attendance_corrections','attendance_corrections_update_approver'),
 ('attendance_corrections','v11_correction_rejection_only'),
 ('line_flow_drafts','line_flow_drafts_select_own'),
 ('location_checkins','location_checkins_select_own_or_boss'),('location_checkins','location_checkins_insert_own'),
 ('audit_logs','v11_audit_actor_insert'),('profiles','profiles_update_own'),
 ('cash_receipt_reports','cash_receipt_reports_insert_own'),('cash_receipt_reports','cash_receipt_reports_read_own_or_manager'),
 ('employee_advances','employee_advances_insert_own'),('employee_advances','employee_advances_select_own_or_boss'),
 ('expense_reports','expense_reports_insert_own'),('expense_reports','expense_reports_read_own_or_manager'),
 ('employee_pay_settings','pay_settings_select_own_or_boss'),
 ('salary_entries','salary_entries_select_own_or_boss'),('salary_entry_corrections','salary_corrections_select_own_or_boss'),
 ('salary_payments','salary_payments_select_own_or_boss'),('salary_statements','salary_statements_read'),
 ('notices','notices_own'),
 ('photo_uploads','photo_uploads_insert_guard'),('photo_uploads','photo_uploads_insert_own'),
 ('quotation_versions','quotation_versions_manager_insert'),
 ('customer_credit_notes','customer_credit_notes_manager_all'),('customer_refunds','customer_refunds_manager_all')
 ) AS targets(rel,pol) LOOP
  SELECT pg_get_expr(polqual,polrelid),pg_get_expr(polwithcheck,polrelid) INTO STRICT old_using,old_check
  FROM pg_policy WHERE polrelid=format('public.%I',p.rel)::regclass AND polname=p.pol;
  IF position('auth.uid()' IN coalesce(old_using,'')||coalesce(old_check,''))=0
  THEN RAISE EXCEPTION 'candidate policy dependency changed: %/%',p.rel,p.pol; END IF;
  stmt:=format('ALTER POLICY %I ON public.%I',p.pol,p.rel);
  IF old_using IS NOT NULL THEN stmt:=stmt||' USING ('||replace(old_using,'auth.uid()','workspace_private.candidate_current_profile()')||')'; END IF;
  IF old_check IS NOT NULL THEN stmt:=stmt||' WITH CHECK ('||replace(old_check,'auth.uid()','workspace_private.candidate_current_profile()')||')'; END IF;
  EXECUTE stmt;
 END LOOP;
END $policies$;

-- Web upload reservation is service-only, but must still bind the verified
-- Auth session to the actual team profile at the authorization boundary.
-- Unlike the legacy upload adapter, Auth sub is not the business actor.
CREATE FUNCTION public.candidate_reserve_web_media(
 p_account uuid,p_session uuid,p_aal text,p_id uuid,p_org uuid,p_actor uuid,
 p_site uuid,p_purpose text,p_bytes bigint,p_type text,p_sha256 text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF p_aal IS NULL OR p_aal IS DISTINCT FROM workspace_private.candidate_session_aal(p_account,p_session)
 OR p_actor IS NULL OR p_actor IS DISTINCT FROM workspace_private.candidate_profile_for(p_account,p_session)
 OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor AND organization_id=p_org)
 OR p_purpose IS NULL OR p_purpose NOT IN ('site_photo','receipt')
 OR workspace_private.r2_media_mode() IS DISTINCT FROM 'r2'
 THEN RAISE EXCEPTION 'invalid web media scope' USING ERRCODE='42501'; END IF;
 RETURN r2_private.reserve_media(p_id,p_org,p_actor,p_site,p_purpose,p_bytes,p_type,p_sha256);
END $$;
REVOKE ALL ON FUNCTION public.candidate_reserve_web_media(uuid,uuid,text,uuid,uuid,uuid,uuid,text,bigint,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_reserve_web_media(uuid,uuid,text,uuid,uuid,uuid,uuid,text,bigint,text,text)
 TO service_role;

-- Recheck the chat epoch and exact active photo draft after downloading the
-- LINE content, before reserving/claiming R2, and again before registration.
-- A scope revoked during external I/O cannot create a business photo row.
-- An already-started PUT is not canceled or silently released.
CREATE FUNCTION workspace_private.candidate_assert_line_media(
 p_line text,p_epoch uuid,p_batch uuid,p_photo_type text,p_org uuid,p_actor uuid,p_site uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF p_line IS NULL OR p_epoch IS NULL OR p_batch IS NULL OR p_site IS NULL OR p_actor IS NULL OR p_org IS NULL
 OR p_photo_type IS NULL OR p_photo_type NOT IN ('before','during','after','acceptance','unclassified')
 OR workspace_private.r2_media_mode() IS DISTINCT FROM 'r2'
 THEN RAISE EXCEPTION 'invalid LINE media scope' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.profiles WHERE line_user_id=p_line FOR SHARE;
 PERFORM 1 FROM public.profiles WHERE id=p_actor AND organization_id=p_org FOR SHARE;
 PERFORM 1 FROM workspace_private.candidate_line_contexts WHERE line_user_id=p_line AND epoch=p_epoch
 AND profile_id=p_actor AND organization_id=p_org FOR SHARE;
 IF NOT FOUND OR workspace_private.candidate_line_profile(p_line) IS DISTINCT FROM p_actor
 THEN RAISE EXCEPTION 'invalid LINE media scope' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.line_flow_drafts WHERE line_user_id=p_line AND profile_id=p_actor AND organization_id=p_org
 AND flow_type='photo_upload' AND flow_status='collecting' AND current_step='receiving'
 AND (expires_at IS NULL OR expires_at>clock_timestamp())
 AND draft_payload->>'batchId'=p_batch::text AND draft_payload->>'siteId'=p_site::text
 AND draft_payload->>'photoType'=p_photo_type FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid LINE photo draft' USING ERRCODE='42501'; END IF;
 PERFORM r2_private.assert_actor(p_actor,p_org,p_site,'line_photo');
END $$;
REVOKE ALL ON FUNCTION workspace_private.candidate_assert_line_media(text,uuid,uuid,text,uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.candidate_reserve_line_media(
 p_line text,p_epoch uuid,p_batch uuid,p_photo_type text,p_id uuid,p_org uuid,p_actor uuid,
 p_site uuid,p_purpose text,p_bytes bigint,p_type text,p_sha256 text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF p_purpose IS DISTINCT FROM 'line_photo' THEN RAISE EXCEPTION 'invalid LINE media purpose' USING ERRCODE='42501'; END IF;
 PERFORM workspace_private.candidate_assert_line_media(p_line,p_epoch,p_batch,p_photo_type,p_org,p_actor,p_site);
 RETURN r2_private.reserve_media(p_id,p_org,p_actor,p_site,p_purpose,p_bytes,p_type,p_sha256);
END $$;
CREATE FUNCTION public.candidate_claim_line_media(
 p_line text,p_epoch uuid,p_batch uuid,p_photo_type text,p_id uuid,p_org uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v r2_private.media_objects%ROWTYPE;
BEGIN
 SELECT * INTO v FROM r2_private.media_objects WHERE id=p_id AND organization_id=p_org AND purpose='line_photo' AND state='reserved';
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid LINE media reservation' USING ERRCODE='42501'; END IF;
 PERFORM workspace_private.candidate_assert_line_media(p_line,p_epoch,p_batch,p_photo_type,p_org,v.actor_id,v.site_id);
 RETURN r2_private.transition_media(p_id,p_org,'claim');
END $$;
CREATE FUNCTION public.candidate_register_line_media(
 p_line text,p_epoch uuid,p_batch uuid,p_photo_type text,p_id uuid,p_org uuid,p_message text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v r2_private.media_objects%ROWTYPE; registered uuid;
BEGIN
 SELECT * INTO v FROM r2_private.media_objects WHERE id=p_id AND organization_id=p_org AND purpose='line_photo' AND state='stored';
 IF NOT FOUND OR nullif(p_message,'') IS NULL THEN RAISE EXCEPTION 'invalid LINE stored media' USING ERRCODE='42501'; END IF;
 PERFORM workspace_private.candidate_assert_line_media(p_line,p_epoch,p_batch,p_photo_type,p_org,v.actor_id,v.site_id);
 -- Ensure deletion cannot transition this object while registering it.
 PERFORM 1 FROM r2_private.media_objects WHERE id=p_id AND organization_id=p_org AND state='stored' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'LINE stored media changed' USING ERRCODE='42501'; END IF;
 INSERT INTO public.photo_uploads(organization_id,uploaded_by,site_id,storage_path,content_type,byte_size,line_message_id,source,status,batch_id,photo_type)
 VALUES(p_org,v.actor_id,v.site_id,v.object_key,v.content_type,v.byte_size,p_message,'line','pending',p_batch,p_photo_type)
 RETURNING id INTO registered;
 RETURN registered;
END $$;
REVOKE ALL ON FUNCTION public.candidate_reserve_line_media(text,uuid,uuid,text,uuid,uuid,uuid,uuid,text,bigint,text,text),
 public.candidate_claim_line_media(text,uuid,uuid,text,uuid,uuid),
 public.candidate_register_line_media(text,uuid,uuid,text,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_reserve_line_media(text,uuid,uuid,text,uuid,uuid,uuid,uuid,text,bigint,text,text),
 public.candidate_claim_line_media(text,uuid,uuid,text,uuid,uuid),
 public.candidate_register_line_media(text,uuid,uuid,text,uuid,uuid,text) TO service_role;


-- Authenticated callers may only schedule/cancel. Permanent deletion is not exposed.
CREATE TABLE workspace_private.workspace_closure_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,requested_by uuid NOT NULL,
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),scheduled_for timestamptz NOT NULL DEFAULT clock_timestamp()+interval '7 days',
 cancelled_at timestamptz,cancelled_by uuid,objects_prepared_at timestamptz,completed_at timestamptz);
CREATE UNIQUE INDEX workspace_closure_one_active ON workspace_private.workspace_closure_requests(organization_id)
 WHERE cancelled_at IS NULL AND completed_at IS NULL;
ALTER TABLE workspace_private.workspace_closure_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workspace_private.workspace_closure_requests FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.candidate_workspace_closure_status(p_organization uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $closure$
DECLARE v_actor uuid:=workspace_private.candidate_current_profile();v_owner public.profiles%ROWTYPE;
BEGIN
 SELECT * INTO v_owner FROM public.profiles WHERE id=v_actor AND organization_id=p_organization AND role::text IN ('boss','owner') AND account_status='active' AND NOT must_change_password;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.organization_memberships WHERE user_id=auth.uid() AND organization_id=p_organization AND relationship='owner')
 THEN RAISE EXCEPTION 'owner required' USING ERRCODE='42501'; END IF;
 RETURN (SELECT jsonb_build_object('request_id',id,'organization_id',organization_id,'requested_at',requested_at,'scheduled_for',scheduled_for,'can_cancel',objects_prepared_at IS NULL)
 FROM workspace_private.workspace_closure_requests WHERE organization_id=p_organization AND cancelled_at IS NULL AND completed_at IS NULL);
END $closure$;
CREATE FUNCTION public.candidate_request_workspace_closure(p_organization uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $closure$
DECLARE v_actor uuid:=workspace_private.candidate_current_profile();v_owner public.profiles%ROWTYPE;v_request workspace_private.workspace_closure_requests%ROWTYPE;
BEGIN
 SELECT * INTO v_owner FROM public.profiles WHERE id=v_actor AND organization_id=p_organization AND role::text IN ('boss','owner') AND account_status='active' AND NOT must_change_password FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.organization_memberships WHERE user_id=auth.uid() AND organization_id=p_organization AND relationship='owner')
 THEN RAISE EXCEPTION 'owner required' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM workspace_private.workspace_closure_requests WHERE organization_id=p_organization AND cancelled_at IS NULL AND completed_at IS NULL)
 THEN RAISE EXCEPTION 'closure already requested' USING ERRCODE='55000'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE organization_id=p_organization AND actor_id=v_actor AND action='workspace.export' AND result='ok' AND created_at>=clock_timestamp()-interval '24 hours')
 OR NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE organization_id=p_organization AND actor_id=v_actor AND action='workspace.attachment_export' AND result='ok' AND created_at>=clock_timestamp()-interval '24 hours')
 THEN RAISE EXCEPTION 'recent exports required' USING ERRCODE='55000'; END IF;
 IF EXISTS(SELECT 1 FROM public.attendance WHERE organization_id=p_organization AND status='clocked_in')
 OR EXISTS(SELECT 1 FROM public.line_flow_drafts WHERE organization_id=p_organization AND flow_status IN ('collecting','awaiting_confirmation','processing','paused'))
 OR EXISTS(SELECT 1 FROM r2_private.media_objects WHERE organization_id=p_organization AND state IN ('reserved','writing','delete_pending'))
 THEN RAISE EXCEPTION 'unfinished team work' USING ERRCODE='55000'; END IF;
 INSERT INTO workspace_private.workspace_closure_requests(organization_id,requested_by) VALUES(p_organization,v_actor) RETURNING * INTO v_request;
 INSERT INTO public.audit_logs(organization_id,actor_id,actor_name,action,target_type,target_id,after_json,result)
 VALUES(p_organization,v_actor,v_owner.name,'workspace.closure.request','organization',v_request.id::text,jsonb_build_object('scheduled_for',v_request.scheduled_for)::text,'ok');
 RETURN jsonb_build_object('request_id',v_request.id,'organization_id',v_request.organization_id,'requested_at',v_request.requested_at,'scheduled_for',v_request.scheduled_for,'can_cancel',true);
END $closure$;
CREATE FUNCTION public.candidate_cancel_workspace_closure(p_request uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $closure$
DECLARE v_actor uuid:=workspace_private.candidate_current_profile();v_owner public.profiles%ROWTYPE;v_request workspace_private.workspace_closure_requests%ROWTYPE;
BEGIN
 SELECT * INTO v_request FROM workspace_private.workspace_closure_requests WHERE id=p_request AND cancelled_at IS NULL AND completed_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'active closure request required' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_owner FROM public.profiles WHERE id=v_actor AND organization_id=v_request.organization_id AND role::text IN ('boss','owner') AND account_status='active' AND NOT must_change_password FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.organization_memberships WHERE user_id=auth.uid() AND organization_id=v_request.organization_id AND relationship='owner')
 THEN RAISE EXCEPTION 'owner required' USING ERRCODE='42501'; END IF;
 IF v_request.objects_prepared_at IS NOT NULL
 THEN RAISE EXCEPTION 'closure execution already started' USING ERRCODE='55000'; END IF;
 UPDATE workspace_private.workspace_closure_requests SET cancelled_at=clock_timestamp(),cancelled_by=v_actor WHERE id=v_request.id;
 INSERT INTO public.audit_logs(organization_id,actor_id,actor_name,action,target_type,target_id,before_json,after_json,result)
 VALUES(v_request.organization_id,v_actor,v_owner.name,'workspace.closure.cancel','organization',v_request.id::text,jsonb_build_object('scheduled_for',v_request.scheduled_for)::text,jsonb_build_object('cancelled',true)::text,'ok');
 RETURN true;
END $closure$;
-- The destructive worker must first obtain a bounded, service-only plan.
-- This function does not delete DB rows, Auth identities, or R2 objects.
CREATE FUNCTION public.candidate_workspace_closure_execution_plan(p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $closure$
DECLARE
 v_request workspace_private.workspace_closure_requests%ROWTYPE;
 v_blockers text[]:=ARRAY[]::text[];
 v_manifest jsonb:='[]'::jsonb;
 v_object_count bigint:=0;
BEGIN
 SELECT * INTO v_request FROM workspace_private.workspace_closure_requests
 WHERE id=p_request AND cancelled_at IS NULL AND completed_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'active closure request required' USING ERRCODE='42501'; END IF;
 IF v_request.scheduled_for>clock_timestamp() THEN v_blockers:=array_append(v_blockers,'waiting_period'); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE organization_id=v_request.organization_id
  AND action='workspace.backup.restore_verified' AND target_id=v_request.id::text
  AND result='ok' AND created_at>=v_request.requested_at)
 THEN v_blockers:=array_append(v_blockers,'restore_not_verified'); END IF;
 IF EXISTS(SELECT 1 FROM public.attendance WHERE organization_id=v_request.organization_id AND status='clocked_in')
 OR EXISTS(SELECT 1 FROM public.line_flow_drafts WHERE organization_id=v_request.organization_id
  AND flow_status IN ('collecting','awaiting_confirmation','processing','paused'))
 OR EXISTS(SELECT 1 FROM r2_private.media_objects WHERE organization_id=v_request.organization_id
  AND state IN ('reserved','writing','delete_pending'))
 THEN v_blockers:=array_append(v_blockers,'unfinished_work'); END IF;
 SELECT count(*),coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.kind,x.logical_path),'[]'::jsonb)
 INTO v_object_count,v_manifest FROM (
  SELECT 'media'::text AS kind,object_key AS logical_path,object_key,byte_size,sha256
  FROM r2_private.media_objects WHERE organization_id=v_request.organization_id AND state<>'released'
  UNION ALL
  SELECT 'legacy'::text,source_name,object_key,byte_size,sha256
  FROM r2_private.legacy_copies
  WHERE split_part(source_name,'/',1)=v_request.organization_id::text AND state IN ('active','delete_pending')
  ORDER BY kind,logical_path LIMIT 10001
 ) x;
 IF v_object_count>10000 THEN RAISE EXCEPTION 'deletion manifest exceeds safe limit' USING ERRCODE='54000'; END IF;
 RETURN jsonb_build_object('request_id',v_request.id,'organization_id',v_request.organization_id,
  'scheduled_for',v_request.scheduled_for,'ready',cardinality(v_blockers)=0,
  'blockers',to_jsonb(v_blockers),'object_count',v_object_count,'objects',v_manifest);
END $closure$;

REVOKE ALL ON FUNCTION public.candidate_workspace_closure_status(uuid),public.candidate_request_workspace_closure(uuid),public.candidate_cancel_workspace_closure(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_workspace_closure_status(uuid),public.candidate_request_workspace_closure(uuid),public.candidate_cancel_workspace_closure(uuid) TO authenticated;
CREATE TABLE workspace_private.workspace_closure_object_receipts (
 request_id uuid NOT NULL REFERENCES workspace_private.workspace_closure_requests(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('media','legacy')),object_key text NOT NULL,logical_path text NOT NULL,
 byte_size bigint,sha256 text,status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','deleting','deleted')),
 lease_token uuid,lease_until timestamptz,attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 deleted_at timestamptz,receipt text,PRIMARY KEY(request_id,kind,object_key));
ALTER TABLE workspace_private.workspace_closure_object_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workspace_private.workspace_closure_object_receipts FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.candidate_prepare_workspace_closure_objects(p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $closure$
DECLARE v_plan jsonb;v_request workspace_private.workspace_closure_requests%ROWTYPE;v_total bigint;v_pending bigint;v_deleting bigint;v_deleted bigint;
BEGIN
 v_plan:=public.candidate_workspace_closure_execution_plan(p_request);
 IF NOT (v_plan->>'ready')::boolean THEN RAISE EXCEPTION 'closure plan not ready' USING ERRCODE='55000'; END IF;
 SELECT * INTO v_request FROM workspace_private.workspace_closure_requests
 WHERE id=p_request AND cancelled_at IS NULL AND completed_at IS NULL FOR UPDATE;
 INSERT INTO workspace_private.workspace_closure_object_receipts(request_id,kind,object_key,logical_path,byte_size,sha256)
 SELECT p_request,'media',object_key,object_key,byte_size,sha256::text FROM r2_private.media_objects
 WHERE organization_id=v_request.organization_id AND state<>'released'
 ON CONFLICT(request_id,kind,object_key) DO NOTHING;
 INSERT INTO workspace_private.workspace_closure_object_receipts(request_id,kind,object_key,logical_path,byte_size,sha256)
 SELECT p_request,'legacy',object_key,source_name,byte_size,sha256::text FROM r2_private.legacy_copies
 WHERE split_part(source_name,'/',1)=v_request.organization_id::text AND state IN ('active','delete_pending')
 ON CONFLICT(request_id,kind,object_key) DO NOTHING;
 UPDATE workspace_private.workspace_closure_requests SET objects_prepared_at=coalesce(objects_prepared_at,clock_timestamp()) WHERE id=p_request;
 SELECT count(*),count(*) FILTER(WHERE status='pending'),count(*) FILTER(WHERE status='deleting'),count(*) FILTER(WHERE status='deleted')
 INTO v_total,v_pending,v_deleting,v_deleted FROM workspace_private.workspace_closure_object_receipts WHERE request_id=p_request;
 RETURN jsonb_build_object('request_id',p_request,'total',v_total,'pending',v_pending,'deleting',v_deleting,'deleted',v_deleted);
END $closure$;

CREATE FUNCTION public.candidate_claim_workspace_closure_objects(p_request uuid,p_limit integer DEFAULT 10)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $closure$
DECLARE v_lease uuid:=gen_random_uuid();v_objects jsonb;
BEGIN
 IF p_limit<1 OR p_limit>25 THEN RAISE EXCEPTION 'invalid closure batch size' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM workspace_private.workspace_closure_requests
  WHERE id=p_request AND cancelled_at IS NULL AND completed_at IS NULL)
 THEN RAISE EXCEPTION 'active closure request required' USING ERRCODE='42501'; END IF;
 UPDATE workspace_private.workspace_closure_object_receipts
 SET status='pending',lease_token=NULL,lease_until=NULL
 WHERE request_id=p_request AND status='deleting' AND lease_until<clock_timestamp();
 WITH picked AS (
  SELECT request_id,kind,object_key FROM workspace_private.workspace_closure_object_receipts
  WHERE request_id=p_request AND status='pending' ORDER BY kind,object_key LIMIT p_limit FOR UPDATE SKIP LOCKED
 ),claimed AS (
  UPDATE workspace_private.workspace_closure_object_receipts r SET status='deleting',lease_token=v_lease,
   lease_until=clock_timestamp()+interval '5 minutes',attempts=attempts+1
  FROM picked p WHERE r.request_id=p.request_id AND r.kind=p.kind AND r.object_key=p.object_key
  RETURNING r.kind,r.object_key,r.logical_path,r.byte_size,r.sha256,r.attempts
 )
 SELECT coalesce(jsonb_agg(to_jsonb(claimed) ORDER BY kind,object_key),'[]'::jsonb) INTO v_objects FROM claimed;
 RETURN jsonb_build_object('request_id',p_request,'lease_token',v_lease,'objects',v_objects);
END $closure$;

CREATE FUNCTION public.candidate_record_workspace_object_deleted(p_request uuid,p_lease uuid,p_kind text,p_object_key text,p_receipt text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $closure$
DECLARE v_rows integer;v_existing text;v_pending bigint;v_deleting bigint;v_deleted bigint;
BEGIN
 IF p_lease IS NULL OR p_kind NOT IN ('media','legacy') OR length(btrim(coalesce(p_object_key,'')))<1
 OR length(btrim(coalesce(p_receipt,'')))<8 OR length(p_receipt)>2048
 THEN RAISE EXCEPTION 'invalid deletion receipt' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM workspace_private.workspace_closure_requests
  WHERE id=p_request AND cancelled_at IS NULL AND completed_at IS NULL)
 THEN RAISE EXCEPTION 'active closure request required' USING ERRCODE='42501'; END IF;
 UPDATE workspace_private.workspace_closure_object_receipts SET status='deleted',deleted_at=clock_timestamp(),
  receipt=p_receipt,lease_token=NULL,lease_until=NULL
 WHERE request_id=p_request AND kind=p_kind AND object_key=p_object_key
  AND status='deleting' AND lease_token=p_lease AND lease_until>=clock_timestamp();
 GET DIAGNOSTICS v_rows=ROW_COUNT;
 IF v_rows=0 THEN
  SELECT receipt INTO v_existing FROM workspace_private.workspace_closure_object_receipts
  WHERE request_id=p_request AND kind=p_kind AND object_key=p_object_key AND status='deleted';
  IF NOT FOUND THEN RAISE EXCEPTION 'active object lease required' USING ERRCODE='42501'; END IF;
  IF v_existing IS DISTINCT FROM p_receipt THEN RAISE EXCEPTION 'deletion receipt mismatch' USING ERRCODE='55000'; END IF;
 END IF;
 SELECT count(*) FILTER(WHERE status='pending'),count(*) FILTER(WHERE status='deleting'),count(*) FILTER(WHERE status='deleted')
 INTO v_pending,v_deleting,v_deleted FROM workspace_private.workspace_closure_object_receipts WHERE request_id=p_request;
 RETURN jsonb_build_object('request_id',p_request,'pending',v_pending,'deleting',v_deleting,'deleted',v_deleted,'idempotent',v_rows=0);
END $closure$;

CREATE FUNCTION public.candidate_workspace_closure_object_status(p_request uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $closure$
 SELECT jsonb_build_object('request_id',p_request,'total',count(*),
  'pending',count(*) FILTER(WHERE status='pending'),'deleting',count(*) FILTER(WHERE status='deleting'),
  'deleted',count(*) FILTER(WHERE status='deleted'))
 FROM workspace_private.workspace_closure_object_receipts WHERE request_id=p_request
 AND EXISTS(SELECT 1 FROM workspace_private.workspace_closure_requests
  WHERE id=p_request AND cancelled_at IS NULL AND completed_at IS NULL)
$closure$;

REVOKE ALL ON FUNCTION public.candidate_workspace_closure_execution_plan(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_workspace_closure_execution_plan(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.candidate_prepare_workspace_closure_objects(uuid),
 public.candidate_claim_workspace_closure_objects(uuid,integer),
 public.candidate_record_workspace_object_deleted(uuid,uuid,text,text,text),
 public.candidate_workspace_closure_object_status(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_prepare_workspace_closure_objects(uuid),
 public.candidate_claim_workspace_closure_objects(uuid,integer),
 public.candidate_record_workspace_object_deleted(uuid,uuid,text,text,text),
 public.candidate_workspace_closure_object_status(uuid) TO service_role;

CREATE TABLE workspace_private.workspace_closure_final_audit (
 request_id uuid PRIMARY KEY,organization_id uuid NOT NULL,owner_account_id uuid NOT NULL,
 completed_at timestamptz NOT NULL,deleted_rows bigint NOT NULL,r2_receipts bigint NOT NULL,
 preserved_auth_ids uuid[] NOT NULL);
ALTER TABLE workspace_private.workspace_closure_final_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workspace_private.workspace_closure_final_audit FROM PUBLIC,anon,authenticated,service_role;

-- Immutable finance triggers keep their normal protection. A private,
-- transaction-scoped row exists only while the service-only finalizer runs
-- after export, restore and verified R2 receipt gates have all passed.
CREATE TABLE workspace_private.workspace_closure_tx_context (
 transaction_id bigint PRIMARY KEY,request_id uuid NOT NULL,organization_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE workspace_private.workspace_closure_tx_context ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workspace_private.workspace_closure_tx_context FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.site_finance_purge_allowed(p_relation text,p_id uuid,p_org uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $closure$
 SELECT EXISTS(
  SELECT 1 FROM private.site_finance_purge_context c
  JOIN public.sites s ON s.id=c.site_id AND s.organization_id=c.organization_id
  WHERE c.transaction_id=txid_current()
   AND c.actor_id=workspace_private.candidate_current_profile()
   AND c.organization_id=p_org AND c.organization_id=public.current_user_org_id()
   AND public.current_user_is_boss_like()
   AND c.relation_name=p_relation AND c.row_id=p_id
 ) OR EXISTS(
  SELECT 1 FROM workspace_private.workspace_closure_tx_context c
  JOIN workspace_private.workspace_closure_requests r
   ON r.id=c.request_id AND r.organization_id=c.organization_id
  WHERE c.transaction_id=txid_current() AND c.organization_id=p_org
   AND r.cancelled_at IS NULL AND r.completed_at IS NULL
   AND r.objects_prepared_at IS NOT NULL
 )
$closure$;

CREATE FUNCTION public.candidate_finalize_workspace_closure(p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $closure$
DECLARE
 v_request workspace_private.workspace_closure_requests%ROWTYPE;v_plan jsonb;v_owner_account uuid;
 v_auth_ids uuid[];v_missing bigint;v_receipts bigint;v_deleted bigint:=0;v_rows bigint;
 v_progress bigint;v_remaining bigint;v_round integer;v_remaining_tables jsonb:='[]'::jsonb;
 v_profile_references jsonb:='[]'::jsonb;spec record;
BEGIN
 SELECT * INTO v_request FROM workspace_private.workspace_closure_requests
 WHERE id=p_request AND cancelled_at IS NULL AND completed_at IS NULL FOR UPDATE;
 IF NOT FOUND OR v_request.objects_prepared_at IS NULL
 THEN RAISE EXCEPTION 'prepared active closure required' USING ERRCODE='55000'; END IF;
 v_plan:=public.candidate_workspace_closure_execution_plan(p_request);
 IF NOT (v_plan->>'ready')::boolean THEN RAISE EXCEPTION 'closure plan not ready' USING ERRCODE='55000'; END IF;
 SELECT count(*) INTO v_missing FROM (
  SELECT 'media'::text kind,object_key FROM r2_private.media_objects
   WHERE organization_id=v_request.organization_id AND state<>'released'
  UNION ALL
  SELECT 'legacy',object_key FROM r2_private.legacy_copies
   WHERE split_part(source_name,'/',1)=v_request.organization_id::text AND state IN ('active','delete_pending')
 ) o WHERE NOT EXISTS(SELECT 1 FROM workspace_private.workspace_closure_object_receipts r
  WHERE r.request_id=p_request AND r.kind=o.kind AND r.object_key=o.object_key AND r.status='deleted');
 IF v_missing<>0 OR EXISTS(SELECT 1 FROM workspace_private.workspace_closure_object_receipts
  WHERE request_id=p_request AND status<>'deleted')
 THEN RAISE EXCEPTION 'verified R2 deletion receipts required' USING ERRCODE='55000'; END IF;
 SELECT count(*) INTO v_receipts FROM workspace_private.workspace_closure_object_receipts WHERE request_id=p_request;
 SELECT m.user_id INTO v_owner_account FROM public.organization_memberships m
 WHERE m.organization_id=v_request.organization_id AND m.relationship='owner' LIMIT 1;
 IF v_owner_account IS NULL THEN RAISE EXCEPTION 'owner account required' USING ERRCODE='55000'; END IF;
 SELECT coalesce(array_agg(DISTINCT user_id),'{}'::uuid[]) INTO v_auth_ids
 FROM public.organization_memberships WHERE organization_id=v_request.organization_id;
 IF NOT (v_owner_account=ANY(v_auth_ids)) THEN v_auth_ids:=array_append(v_auth_ids,v_owner_account); END IF;
 INSERT INTO workspace_private.workspace_closure_tx_context(transaction_id,request_id,organization_id)
 VALUES(txid_current(),p_request,v_request.organization_id);

 -- Break the nullable, same-tenant profiles.role_group_id ->
 -- org_role_groups.created_by FK cycle. This remains inside the atomic closure
 -- transaction and rolls back with every later assertion.
 UPDATE public.profiles SET role_group_id=NULL
 WHERE organization_id=v_request.organization_id AND role_group_id IS NOT NULL;

 -- Delete only rows carrying the exact tenant column. FK failures are retried
 -- after their child tables; unresolved or unscoped references roll back all work.
 FOR v_round IN 1..100 LOOP
  v_progress:=0;
  FOR spec IN
   SELECT n.nspname schema_name,c.relname table_name
   FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
   JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attname='organization_id' AND NOT a.attisdropped
   WHERE c.relkind IN ('r','p') AND n.nspname IN ('public','private','workspace_private','r2_private')
    AND NOT (n.nspname='public' AND c.relname='organizations')
    AND NOT (n.nspname='workspace_private' AND c.relname IN ('workspace_closure_requests','workspace_closure_final_audit','workspace_closure_tx_context'))
   ORDER BY n.nspname,c.relname
  LOOP
   BEGIN
    EXECUTE format('DELETE FROM %I.%I WHERE organization_id=$1',spec.schema_name,spec.table_name)
     USING v_request.organization_id;
    GET DIAGNOSTICS v_rows=ROW_COUNT;v_progress:=v_progress+v_rows;v_deleted:=v_deleted+v_rows;
   EXCEPTION WHEN foreign_key_violation THEN NULL;
   END;
  END LOOP;
  EXIT WHEN v_progress=0;
 END LOOP;
 v_remaining:=0;
 FOR spec IN
  SELECT n.nspname schema_name,c.relname table_name
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attname='organization_id' AND NOT a.attisdropped
  WHERE c.relkind IN ('r','p') AND n.nspname IN ('public','private','workspace_private','r2_private')
   AND NOT (n.nspname='public' AND c.relname='organizations')
   AND NOT (n.nspname='workspace_private' AND c.relname IN ('workspace_closure_requests','workspace_closure_final_audit','workspace_closure_tx_context'))
 LOOP
  EXECUTE format('SELECT count(*) FROM %I.%I WHERE organization_id=$1',spec.schema_name,spec.table_name)
   INTO v_rows USING v_request.organization_id;
  v_remaining:=v_remaining+v_rows;
  IF v_rows<>0 THEN
   v_remaining_tables:=v_remaining_tables||jsonb_build_array(jsonb_build_object(
    'schema',spec.schema_name,'table',spec.table_name,'rows',v_rows));
  END IF;
 END LOOP;
 IF v_remaining<>0 THEN
  FOR spec IN
   SELECT child_ns.nspname schema_name,child.relname table_name,child_col.attname column_name
   FROM pg_catalog.pg_constraint fk
   JOIN pg_catalog.pg_class child ON child.oid=fk.conrelid
   JOIN pg_catalog.pg_namespace child_ns ON child_ns.oid=child.relnamespace
   JOIN pg_catalog.pg_attribute child_col ON child_col.attrelid=child.oid AND child_col.attnum=fk.conkey[1]
   WHERE fk.contype='f' AND fk.confrelid='public.profiles'::regclass
    AND cardinality(fk.conkey)=1 AND cardinality(fk.confkey)=1
  LOOP
   EXECUTE format('SELECT count(*) FROM %I.%I c JOIN public.profiles p ON c.%I=p.id WHERE p.organization_id=$1',
    spec.schema_name,spec.table_name,spec.column_name)
    INTO v_rows USING v_request.organization_id;
   IF v_rows<>0 THEN
    v_profile_references:=v_profile_references||jsonb_build_array(jsonb_build_object(
     'schema',spec.schema_name,'table',spec.table_name,'column',spec.column_name,'rows',v_rows));
   END IF;
  END LOOP;
  RAISE EXCEPTION 'tenant rows remain after ordered cleanup: %, profile references: %',
   v_remaining_tables,v_profile_references USING ERRCODE='55000';
 END IF;
 DELETE FROM r2_private.legacy_copies WHERE split_part(source_name,'/',1)=v_request.organization_id::text;
 GET DIAGNOSTICS v_rows=ROW_COUNT;v_deleted:=v_deleted+v_rows;
 DELETE FROM public.organizations WHERE id=v_request.organization_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'organization deletion not confirmed' USING ERRCODE='55000'; END IF;
 v_deleted:=v_deleted+1;
 IF EXISTS(SELECT 1 FROM public.profiles WHERE organization_id=v_request.organization_id)
 OR EXISTS(SELECT 1 FROM public.organization_memberships WHERE organization_id=v_request.organization_id)
 OR EXISTS(SELECT 1 FROM public.organizations WHERE id=v_request.organization_id)
 THEN RAISE EXCEPTION 'tenant identity rows remain' USING ERRCODE='55000'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(v_auth_ids) a(id) WHERE NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=a.id))
 THEN RAISE EXCEPTION 'Auth identity was not preserved' USING ERRCODE='55000'; END IF;
 DELETE FROM workspace_private.workspace_closure_object_receipts WHERE request_id=p_request;
 DELETE FROM workspace_private.workspace_closure_tx_context
  WHERE transaction_id=txid_current() AND request_id=p_request AND organization_id=v_request.organization_id;
 IF FOUND IS NOT TRUE THEN RAISE EXCEPTION 'closure transaction context missing' USING ERRCODE='55000'; END IF;
 INSERT INTO workspace_private.workspace_closure_final_audit(request_id,organization_id,owner_account_id,completed_at,deleted_rows,r2_receipts,preserved_auth_ids)
 VALUES(p_request,v_request.organization_id,v_owner_account,clock_timestamp(),v_deleted,v_receipts,v_auth_ids);
 UPDATE workspace_private.workspace_closure_requests SET completed_at=clock_timestamp() WHERE id=p_request;
 RETURN jsonb_build_object('request_id',p_request,'organization_id',v_request.organization_id,
  'completed',true,'deleted_rows',v_deleted,'r2_receipts',v_receipts,'auth_preserved',cardinality(v_auth_ids));
END $closure$;
REVOKE ALL ON FUNCTION public.candidate_finalize_workspace_closure(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_finalize_workspace_closure(uuid) TO service_role;

-- Installed only at the end of the candidate database contract. A configured
-- Edge runtime cannot activate against a legacy or incomplete database.
CREATE FUNCTION public.candidate_runtime_contract()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT 'canonical-v1'::text;
$$;
REVOKE ALL ON FUNCTION public.candidate_runtime_contract() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_runtime_contract() TO service_role;

-- The old service must not create or switch to a second Auth identity once
-- the candidate schema is active, even if a legacy Edge instance is running.
REVOKE EXECUTE ON FUNCTION public.workspace_prepare_actor(uuid,uuid,text),
 public.workspace_provision_actor(uuid,uuid,text,uuid,text),
 public.workspace_switch_target(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
-- Candidate web/LINE reservation RPCs already recheck source scope and call
-- the private function as their definer. Block the old service reservation
-- wrapper as well; an older Edge worker cannot reserve with root identity.
REVOKE EXECUTE ON FUNCTION public.r2_reserve_media(uuid,uuid,uuid,uuid,text,bigint,text,text),
 r2_private.reserve_media(uuid,uuid,uuid,uuid,text,bigint,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Account destruction cannot be a team-level operation under one Auth.
-- The legacy server must not reach profile purge or Auth deletion.
REVOKE EXECUTE ON FUNCTION public.admin_purge_member_profile(uuid,text),
 public.admin_purge_unlinked_profile(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- Begin canonical_team_export.sql
-- Candidate only: bounded, owner-only business export. No credentials, arbitrary
-- query parameters, signed URLs, external I/O or persistent export staging.
CREATE FUNCTION workspace_private.candidate_team_export_snapshot(p_org uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE spec record; v_sql text; v_count bigint; v_bytes bigint; v_total bigint:=0;
 v_rows jsonb; v_records jsonb:='{}'; v_counts jsonb:='{}';
BEGIN
 -- Static projections: new tables/columns are never automatically exposed.
 FOR spec IN SELECT * FROM (VALUES
  ('audit_logs','public','audit_logs','organization_id','"id","organization_id","action","actor_id","actor_name","target_type","target_id","result","created_at"'),
  ('org_role_groups','public','org_role_groups','organization_id','"id","organization_id","name","template","finance_authorized","permissions","created_at","created_by"'),
  ('org_spend_settings','public','org_spend_settings','organization_id','"organization_id","report_review_threshold_ntd","updated_at","updated_by"'),
  ('organizations','public','organizations','id','"id","name","timezone","created_at"'),
  ('profiles','public','profiles','organization_id','"id","organization_id","name","role","pay_type","finance_authorized","created_at","nickname","job_title","hired_at","account_status","role_group_name","access_template","role_group_id","features","permission_overrides"'),
  ('site_defects','public','site_defects','organization_id','"id","organization_id","site_id","reported_by","title","detail","severity","status","fixed_at","fixed_by","fixed_note","reinspected_at","reinspected_by","reinspect_note","closed_at","closed_by","created_at"'),
  ('site_members','public','site_members','organization_id','"organization_id","site_id","user_id","created_at","created_by"'),
  ('sites','public','sites','organization_id','"id","organization_id","name","kind","status","address","customer_name","notes","warranty_until","version","created_at","updated_at","created_by","updated_by"'),
  ('construction_reports','public','construction_reports','organization_id','"id","organization_id","site_id","author_id","body","photo_upload_id","created_at"'),
  ('daily_log_versions','public','daily_log_versions','organization_id','"id","daily_log_id","organization_id","version","body","summary","created_at","created_by"'),
  ('daily_logs','public','daily_logs','organization_id','"id","organization_id","site_id","log_date","status","body","summary","current_version","published_at","published_by","updated_at","created_at"'),
  ('photo_uploads','public','photo_uploads','organization_id','"id","organization_id","uploaded_by","site_id","storage_path","content_type","byte_size","source","status","note","created_at","batch_id","photo_type","deletion_requested_at","deletion_requested_by"'),
  ('temporary_locations','public','temporary_locations','organization_id','"id","organization_id","name","normalized_name","is_active","merged_into_site_id","created_by","created_at","updated_at"'),
  ('attendance','public','attendance','organization_id','"id","organization_id","user_id","status","clock_in_at","clock_out_at","site_id","job_type","latitude","longitude","note","created_at"'),
  ('attendance_corrections','public','attendance_corrections','organization_id','"id","organization_id","user_id","attendance_id","proposed_clock_in_at","proposed_clock_out_at","proposed_site_id","reason","status","original_clock_in_at","original_clock_out_at","original_site_id","effective_clock_in_at","effective_clock_out_at","effective_site_id","reviewed_by","reviewed_at","review_note","created_at","client_operation_id"'),
  ('location_checkins','public','location_checkins','organization_id','"id","organization_id","user_id","recorded_at","source","site_id","label","address","latitude","longitude","note","attendance_id","created_at"'),
  ('advance_applications','public','advance_applications','organization_id','"id","organization_id","advance_id","billing_document_id","amount","created_at","created_by"'),
  ('case_operating_costs','public','case_operating_costs','organization_id','"id","organization_id","quotation_id","kind","description","amount","status","warranty_free","confirmed_at","created_at","created_by"'),
  ('cash_receipt_reports','public','cash_receipt_reports','organization_id','"id","organization_id","site_id","site_name","amount","source_note","proof_photo_path","status","reported_by","reported_by_name","reported_at","confirmed_by","confirmed_at","confirm_note","location_text","quotation_id","received_on","site_sequence_no","temporary_location_id"'),
  ('customer_advances','public','customer_advances','organization_id','"id","organization_id","quotation_id","advance_number","amount","remaining_amount","status","received_at","notes","created_at","created_by"'),
  ('customer_credit_notes','public','customer_credit_notes','organization_id','"id","organization_id","quotation_id","billing_document_id","credit_number","amount","reason","status","issued_at","created_at","created_by"'),
  ('customer_payments','public','customer_payments','organization_id','"id","organization_id","quotation_id","payment_number","amount","method","status","received_at","notes","created_at","created_by"'),
  ('customer_refunds','public','customer_refunds','organization_id','"id","organization_id","quotation_id","payment_id","refund_number","amount","method","status","reason","refunded_at","created_at","created_by"'),
  ('employee_advances','public','employee_advances','organization_id','"id","organization_id","employee_id","employee_name","site_id","site_name","location_text","item","amount","note","receipt_photo_path","status","reported_at","settled_at","settled_by","expense_report_id","created_at","temporary_location_id"'),
  ('expense_categories','public','expense_categories','organization_id','"id","organization_id","name","icon","sort_order","is_active","created_by","created_at","updated_at"'),
  ('expense_reports','public','expense_reports','organization_id','"id","organization_id","site_id","site_name","item","amount","note","receipt_photo_path","status","reported_by","reported_by_name","reported_at","reviewed_by","reviewed_at","review_note","location_text","expense_category_id","spent_on","temporary_location_id"'),
  ('payment_allocations','public','payment_allocations','organization_id','"id","organization_id","payment_id","billing_document_id","amount","created_at","created_by"'),
  ('receipt_payment_links','public','receipt_payment_links','organization_id','"receipt_id","payment_id","organization_id","linked_by","linked_at"'),
  ('quotation_items','public','quotation_items','organization_id','"id","organization_id","quotation_id","line_no","kind","description","qty","unit","unit_price","amount","created_at","updated_at"'),
  ('quotation_versions','public','quotation_versions','organization_id','"id","organization_id","quotation_id","version_no","quote_number","snapshot","exported_at","exported_by","export_format","deleted_at","deleted_by","delete_reason"'),
  ('quotations','public','quotations','organization_id','"id","organization_id","project_id","title","status","tax_mode","tax_rate","amount_before_tax","tax_amount","amount_after_tax","frozen","created_at","published_at","created_by","quote_number","workflow_status","customer_name","site_address","discount","notes","payment_terms","valid_until","current_version","updated_at","last_exported_at","deleted_at","deleted_by","delete_reason","customer_phone","construction_notes"'),
  ('billing_document_items','public','billing_document_items','organization_id','"id","organization_id","billing_document_id","line_no","description","qty","unit","unit_price","amount","created_at"'),
  ('billing_documents','public','billing_documents','organization_id','"id","organization_id","quotation_id","milestone_id","document_number","title","status","tax_mode","tax_rate","amount_before_tax","tax_amount","amount_after_tax","notes","snapshot","issued_at","issued_by","created_at","updated_at","created_by","voided_at","voided_by"'),
  ('billing_milestones','public','billing_milestones','organization_id','"id","organization_id","quotation_id","code","title","sequence","planned_amount","status","created_at","updated_at","created_by"'),
  ('change_order_items','public','change_order_items','organization_id','"id","organization_id","change_order_id","line_no","kind","description","qty","unit","unit_price","amount","created_at","updated_at"'),
  ('change_orders','public','change_orders','organization_id','"id","organization_id","quotation_id","change_number","kind","title","status","tax_mode","tax_rate","amount_before_tax","discount","tax_amount","amount_after_tax","notes","accepted_at","accepted_by","created_at","updated_at","created_by"'),
  ('employee_pay_settings','public','employee_pay_settings','organization_id','"id","organization_id","user_id","pay_type","base_amount","effective_from","note","updated_by","created_at","updated_at"'),
  ('salary_entries','public','salary_entries','organization_id','"id","organization_id","user_id","user_name","period_year","period_month","entry_date","category","amount","title","note","site_id","site_name","status","created_by","confirmed_by","confirmed_at","paid_by","paid_at","cancelled_by","cancelled_at","cancel_reason","created_at","updated_at","source","attendance_date","day_fraction"'),
  ('salary_entry_corrections','public','salary_entry_corrections','organization_id','"id","organization_id","salary_entry_id","before_json","after_json","reason","corrected_by","created_at"'),
  ('salary_payments','public','salary_payments','organization_id','"id","organization_id","employee_id","employee_name","settlement_year","settlement_month","amount","paid_on","note","created_by","created_at"'),
  ('salary_statements','public','salary_statements','organization_id','"id","organization_id","employee_id","period_year","period_month","version","employee_name","entries","payments","status","confirmed_by","confirmed_at","released_by","released_at"'),
  ('notices','public','notices','organization_id','"id","organization_id","user_id","kind","title","detail","status","unread","created_at"'),
  ('org_announcement_dismissals','public','org_announcement_dismissals','organization_id','"announcement_id","organization_id","user_id","dismissed_at"'),
  ('org_announcements','public','org_announcements','organization_id','"id","organization_id","title","body","published_at","published_by","withdrawn_at"'),
  ('r2_media_objects','r2_private','media_objects','organization_id','id,organization_id,actor_id,site_id,purpose,object_key,content_type,byte_size,sha256,state,created_at,updated_at')
 ) AS t(export_key,schema_name,table_name,scope_column,projection) LOOP
  v_sql:=format('SELECT %s FROM %I.%I WHERE %I=$1 LIMIT 10001',
   spec.projection,spec.schema_name,spec.table_name,spec.scope_column);
  -- Check size before aggregation, within the same stable MVCC snapshot.
  EXECUTE 'SELECT count(*),coalesce(sum(octet_length(to_jsonb(q)::text)),0) FROM ('||v_sql||') q'
   INTO v_count,v_bytes USING p_org;
  v_total:=v_total+v_bytes+v_count*2+256;
  IF v_count>10000 OR v_total>8000000 THEN
   RAISE EXCEPTION 'team export exceeds safe limit' USING ERRCODE='54000';
  END IF;
  EXECUTE 'SELECT coalesce(jsonb_agg(to_jsonb(q)),''[]''::jsonb) FROM ('||v_sql||') q'
   INTO v_rows USING p_org;
  v_records:=v_records||jsonb_build_object(spec.export_key,v_rows);
  v_counts:=v_counts||jsonb_build_object(spec.export_key,v_count);
 END LOOP;
 RETURN jsonb_build_object('format','eg-team-records-v1','organization_id',p_org,
  'exported_at',statement_timestamp(),'attachments_included',false,'records',v_records,'counts',v_counts);
END $$;
REVOKE ALL ON FUNCTION workspace_private.candidate_team_export_snapshot(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.candidate_export_team_records(p_organization uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_account uuid:=auth.uid(); v_actor uuid; v_owner public.profiles%ROWTYPE; v_export jsonb;
BEGIN
 IF v_account IS NULL OR p_organization IS NULL THEN RAISE EXCEPTION 'owner required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.profiles WHERE id=v_account FOR UPDATE;
 v_actor:=workspace_private.candidate_current_profile();
 SELECT p.* INTO v_owner FROM public.profiles p
 JOIN public.organization_memberships m ON m.user_id=v_account AND m.organization_id=p.organization_id
 WHERE p.id=v_actor AND p.organization_id=p_organization AND p.role::text IN ('boss','owner')
  AND p.account_status='active' AND NOT p.must_change_password AND m.relationship='owner'
 FOR UPDATE OF p,m;
 IF NOT FOUND OR workspace_private.candidate_current_profile() IS DISTINCT FROM v_owner.id THEN
  RAISE EXCEPTION 'owner required' USING ERRCODE='42501';
 END IF;
 v_export:=workspace_private.candidate_team_export_snapshot(v_owner.organization_id);
 IF octet_length(v_export::text)>8000000 THEN RAISE EXCEPTION 'team export exceeds safe limit' USING ERRCODE='54000'; END IF;
 INSERT INTO public.audit_logs(organization_id,actor_id,actor_name,action,target_type,target_id,result)
 VALUES(v_owner.organization_id,v_owner.id,v_owner.name,'workspace.export','organization',v_owner.organization_id::text,'ok');
 RETURN v_export::text;
END $$;
REVOKE ALL ON FUNCTION public.candidate_export_team_records(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.candidate_export_team_records(uuid) TO authenticated;
-- End canonical_team_export.sql

-- Begin canonical_attachment_export.sql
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
-- End canonical_attachment_export.sql

-- Abort the same transaction if identity, membership, or ACL checks fail.
DO $release_check$
BEGIN
 IF (SELECT count(*) FROM auth.users) <>
      (SELECT auth_users FROM pg_temp.canonical_release_counts)
 OR (SELECT count(*) FROM public.organization_memberships) +
      (SELECT count(*) FROM workspace_private.candidate_cutover_membership_archive) <>
      (SELECT memberships FROM pg_temp.canonical_release_counts)
 OR 2 <> (
  SELECT count(*) FROM pg_catalog.pg_constraint
  WHERE confrelid='auth.users'::regclass AND contype='f' AND convalidated
    AND ((conrelid='public.organization_memberships'::regclass
          AND conname='organization_memberships_user_id_fkey')
      OR (conrelid='workspace_private.account_actors'::regclass
          AND conname='account_actors_account_id_fkey'))
 )
 OR public.candidate_runtime_contract() IS DISTINCT FROM 'canonical-v1'
 OR NOT has_function_privilege('service_role','public.candidate_runtime_contract()','EXECUTE')
 OR has_function_privilege('anon','public.candidate_runtime_contract()','EXECUTE')
 OR has_function_privilege('authenticated','public.candidate_runtime_contract()','EXECUTE')
 OR has_function_privilege('service_role','public.workspace_switch_target(uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'Canonical cutover final checks failed' USING ERRCODE='55000'; END IF;
END
$release_check$;
