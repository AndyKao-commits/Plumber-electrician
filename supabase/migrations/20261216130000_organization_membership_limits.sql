-- Account-team membership foundation.
-- A person may own one team and join one additional team.  This table is
-- intentionally independent from profiles.organization_id so the current active
-- team model remains intact until team switching is introduced.

CREATE TABLE public.organization_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  relationship text NOT NULL,
  role text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organization_memberships_relationship_check
    CHECK (relationship IN ('owner', 'member')),
  CONSTRAINT organization_memberships_role_check
    CHECK (role IN ('owner', 'admin', 'member')),
  CONSTRAINT organization_memberships_relationship_role_check
    CHECK (
      (relationship = 'owner' AND role = 'owner')
      OR (relationship = 'member' AND role IN ('admin', 'member'))
    ),
  CONSTRAINT organization_memberships_user_organization_key
    UNIQUE (user_id, organization_id)
);

-- These partial unique indexes are the non-bypassable capacity rules.
CREATE UNIQUE INDEX organization_memberships_one_owned_team_per_user
  ON public.organization_memberships (user_id)
  WHERE relationship = 'owner';

CREATE UNIQUE INDEX organization_memberships_one_joined_team_per_user
  ON public.organization_memberships (user_id)
  WHERE relationship = 'member';

-- Existing accounts retain their present team.  Only an original boss/owner is
-- recorded as the team owner; delegated owner-level access becomes administrator
-- in this new three-role model.
INSERT INTO public.organization_memberships (
  user_id,
  organization_id,
  relationship,
  role
)
SELECT
  p.id,
  p.organization_id,
  CASE
    WHEN p.role::text IN ('boss', 'owner') THEN 'owner'
    ELSE 'member'
  END,
  CASE
    WHEN p.role::text IN ('boss', 'owner') THEN 'owner'
    WHEN p.role::text = 'admin' OR p.access_template IN ('owner', 'admin') THEN 'admin'
    ELSE 'member'
  END
FROM public.profiles p
ON CONFLICT (user_id, organization_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.seed_profile_organization_membership()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  INSERT INTO public.organization_memberships (
    user_id,
    organization_id,
    relationship,
    role
  )
  VALUES (
    NEW.id,
    NEW.organization_id,
    CASE WHEN NEW.role::text IN ('boss', 'owner') THEN 'owner' ELSE 'member' END,
    CASE
      WHEN NEW.role::text IN ('boss', 'owner') THEN 'owner'
      WHEN NEW.role::text = 'admin' OR NEW.access_template IN ('owner', 'admin') THEN 'admin'
      ELSE 'member'
    END
  )
  ON CONFLICT (user_id, organization_id) DO NOTHING;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_seed_profile_organization_membership
AFTER INSERT ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.seed_profile_organization_membership();

ALTER TABLE public.organization_memberships ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.organization_memberships FROM anon, authenticated;
GRANT SELECT ON TABLE public.organization_memberships TO authenticated;

CREATE POLICY organization_memberships_read_own
ON public.organization_memberships
FOR SELECT
TO authenticated
USING (user_id = auth.uid());
