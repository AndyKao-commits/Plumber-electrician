-- Organization membership capacity regression.
-- The rules must stay in the database so future web, invitation and LINE flows
-- cannot bypass them.

DO $test$
DECLARE
  owner_user_id uuid := '5d5a0d2a-2e3f-4b10-8a80-000000000001';
  member_user_id uuid := '5d5a0d2a-2e3f-4b10-8a80-000000000002';
  owner_org_id uuid := '8e1c50a0-9f30-4ed0-9c11-000000000001';
  joined_org_id uuid := '8e1c50a0-9f30-4ed0-9c11-000000000002';
  third_org_id uuid := '8e1c50a0-9f30-4ed0-9c11-000000000003';
BEGIN
  INSERT INTO public.organizations (id, name)
  VALUES
    (owner_org_id, 'membership-limit-owner'),
    (joined_org_id, 'membership-limit-joined'),
    (third_org_id, 'membership-limit-third');

  -- New profiles are automatically mapped to their current team.
  INSERT INTO public.profiles (
    id, organization_id, name, role, access_template, account_status
  )
  VALUES
    (owner_user_id, owner_org_id, 'Capacity Owner', 'boss', 'owner', 'active'),
    (member_user_id, owner_org_id, 'Capacity Member', 'employee', 'member', 'active');

  IF NOT EXISTS (
    SELECT 1
    FROM public.organization_memberships
    WHERE user_id = owner_user_id
      AND organization_id = owner_org_id
      AND relationship = 'owner'
      AND role = 'owner'
  ) THEN
    RAISE EXCEPTION 'new owner profile was not seeded into organization_memberships';
  END IF;

  INSERT INTO public.organization_memberships (
    user_id, organization_id, relationship, role
  )
  VALUES (owner_user_id, joined_org_id, 'member', 'admin');

  BEGIN
    INSERT INTO public.organization_memberships (
      user_id, organization_id, relationship, role
    )
    VALUES (owner_user_id, third_org_id, 'member', 'member');
    RAISE EXCEPTION 'second joined team was accepted';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.organization_memberships (
      user_id, organization_id, relationship, role
    )
    VALUES (owner_user_id, third_org_id, 'owner', 'owner');
    RAISE EXCEPTION 'second owned team was accepted';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.organization_memberships (
      user_id, organization_id, relationship, role
    )
    VALUES (member_user_id, third_org_id, 'owner', 'member');
    RAISE EXCEPTION 'invalid owner relationship/role pairing was accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END
$test$;
