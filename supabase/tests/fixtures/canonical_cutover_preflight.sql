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
