-- Current production schema reference: 03_attendance.
-- Captured 2026-12-09 from PostgreSQL catalogs; schema only, no business rows.
-- NOT a migration. Do not execute on production or use standalone.
-- Dependencies (types, extensions, functions, grants, other schemas) are not yet fully captured.
-- A fresh-database replay and equivalence check are required before baseline adoption.

CREATE TABLE public."attendance" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "status" attendance_status DEFAULT 'clocked_in'::attendance_status NOT NULL,
  "clock_in_at" timestamp with time zone DEFAULT now() NOT NULL,
  "clock_out_at" timestamp with time zone,
  "site_id" uuid,
  "job_type" job_type,
  "latitude" double precision,
  "longitude" double precision,
  "note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."attendance_corrections" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "attendance_id" uuid,
  "proposed_clock_in_at" timestamp with time zone NOT NULL,
  "proposed_clock_out_at" timestamp with time zone,
  "proposed_site_id" uuid,
  "reason" text NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "original_clock_in_at" timestamp with time zone,
  "original_clock_out_at" timestamp with time zone,
  "original_site_id" uuid,
  "effective_clock_in_at" timestamp with time zone,
  "effective_clock_out_at" timestamp with time zone,
  "effective_site_id" uuid,
  "reviewed_by" uuid,
  "reviewed_at" timestamp with time zone,
  "review_note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "client_operation_id" uuid
);

CREATE TABLE public."location_checkins" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
  "source" text DEFAULT 'manual'::text NOT NULL,
  "site_id" uuid,
  "label" text,
  "address" text,
  "latitude" double precision,
  "longitude" double precision,
  "note" text,
  "attendance_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE public."attendance" ADD CONSTRAINT "attendance_pkey" PRIMARY KEY (id);

ALTER TABLE public."attendance" ADD CONSTRAINT "attendance_same_day_check" CHECK (((clock_out_at IS NULL) OR (clock_out_at <= attendance_day_end(clock_in_at))));

CREATE INDEX attendance_user_status_idx ON public.attendance USING btree (user_id, status);

ALTER TABLE public."attendance_corrections" ADD CONSTRAINT "attendance_corrections_pkey" PRIMARY KEY (id);

ALTER TABLE public."attendance_corrections" ADD CONSTRAINT "attendance_corrections_reason_len" CHECK ((length(TRIM(BOTH FROM reason)) >= 2));

ALTER TABLE public."attendance_corrections" ADD CONSTRAINT "attendance_corrections_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])));

ALTER TABLE public."attendance_corrections" ADD CONSTRAINT "attendance_corrections_times" CHECK (((proposed_clock_out_at IS NULL) OR (proposed_clock_out_at >= proposed_clock_in_at)));

CREATE UNIQUE INDEX attendance_corrections_operation_unique ON public.attendance_corrections USING btree (organization_id, user_id, client_operation_id);

CREATE INDEX attendance_corrections_org_status_idx ON public.attendance_corrections USING btree (organization_id, status, created_at DESC);

CREATE INDEX attendance_corrections_user_created_idx ON public.attendance_corrections USING btree (user_id, created_at DESC);

ALTER TABLE public."location_checkins" ADD CONSTRAINT "location_checkins_has_place" CHECK (((site_id IS NOT NULL) OR ((latitude IS NOT NULL) AND (longitude IS NOT NULL)) OR ((address IS NOT NULL) AND (length(TRIM(BOTH FROM address)) > 0)) OR ((label IS NOT NULL) AND (length(TRIM(BOTH FROM label)) > 0))));

ALTER TABLE public."location_checkins" ADD CONSTRAINT "location_checkins_pkey" PRIMARY KEY (id);

ALTER TABLE public."location_checkins" ADD CONSTRAINT "location_checkins_source_check" CHECK ((source = ANY (ARRAY['manual'::text, 'line_location'::text, 'line_site'::text, 'web_gps'::text, 'attendance_site'::text])));

CREATE INDEX location_checkins_org_recorded_idx ON public.location_checkins USING btree (organization_id, recorded_at DESC);

CREATE INDEX location_checkins_user_recorded_idx ON public.location_checkins USING btree (user_id, recorded_at DESC);

ALTER TABLE public."attendance" ADD CONSTRAINT "attendance_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."attendance" ADD CONSTRAINT "attendance_site_id_fkey" FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE SET NULL;

ALTER TABLE public."attendance" ADD CONSTRAINT "attendance_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE public."attendance" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "attendance_read_presence_or_own" ON public."attendance" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((organization_id = current_user_org_id()));

CREATE POLICY "attendance_update_own" ON public."attendance" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (((organization_id = current_user_org_id()) AND ((user_id = auth.uid()) OR (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text]))))) WITH CHECK (((organization_id = current_user_org_id()) AND ((user_id = auth.uid()) OR (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])))));

CREATE POLICY "attendance_write_own" ON public."attendance" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((user_id = auth.uid()) AND (organization_id = current_user_org_id())));

CREATE POLICY "v11_attendance_no_direct_delete" ON public."attendance" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (false);

CREATE TRIGGER trg_attendance_same_day BEFORE INSERT OR UPDATE OF status, clock_in_at, clock_out_at ON public.attendance FOR EACH ROW EXECUTE FUNCTION enforce_attendance_same_day();

CREATE TRIGGER trg_guard_direct_attendance_site_change BEFORE UPDATE OF site_id ON public.attendance FOR EACH ROW EXECUTE FUNCTION guard_direct_attendance_site_change();

CREATE TRIGGER trg_set_org_attendance BEFORE INSERT ON public.attendance FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."attendance_corrections" ADD CONSTRAINT "attendance_corrections_attendance_id_fkey" FOREIGN KEY (attendance_id) REFERENCES attendance(id) ON DELETE SET NULL;

ALTER TABLE public."attendance_corrections" ADD CONSTRAINT "attendance_corrections_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."attendance_corrections" ADD CONSTRAINT "attendance_corrections_proposed_site_id_fkey" FOREIGN KEY (proposed_site_id) REFERENCES sites(id) ON DELETE SET NULL;

ALTER TABLE public."attendance_corrections" ADD CONSTRAINT "attendance_corrections_reviewed_by_fkey" FOREIGN KEY (reviewed_by) REFERENCES profiles(id);

ALTER TABLE public."attendance_corrections" ADD CONSTRAINT "attendance_corrections_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE public."attendance_corrections" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "attendance_corrections_insert_own" ON public."attendance_corrections" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((organization_id = current_user_org_id()) AND (user_id = auth.uid())));

CREATE POLICY "attendance_corrections_pending_insert_guard" ON public."attendance_corrections" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK (((organization_id = current_user_org_id()) AND (user_id = auth.uid()) AND (status = 'pending'::text) AND ((attendance_id IS NULL) OR (EXISTS ( SELECT 1
   FROM attendance a
  WHERE ((a.id = attendance_corrections.attendance_id) AND (a.user_id = auth.uid()) AND (a.organization_id = current_user_org_id()))))) AND ((proposed_site_id IS NULL) OR (EXISTS ( SELECT 1
   FROM sites s
  WHERE ((s.id = attendance_corrections.proposed_site_id) AND (s.organization_id = current_user_org_id())))))));

CREATE POLICY "attendance_corrections_select_own_or_approver" ON public."attendance_corrections" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((organization_id = current_user_org_id()) AND ((user_id = auth.uid()) OR (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])))));

CREATE POLICY "attendance_corrections_update_approver" ON public."attendance_corrections" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (((organization_id = current_user_org_id()) AND (status = 'pending'::text) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND ((user_id <> auth.uid()) OR (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text]))))) WITH CHECK (((organization_id = current_user_org_id()) AND (status = 'rejected'::text) AND (reviewed_by = auth.uid()) AND (reviewed_at IS NOT NULL) AND (NULLIF(btrim(review_note), ''::text) IS NOT NULL) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text]))));

CREATE POLICY "v11_attendance_correction_no_direct_delete" ON public."attendance_corrections" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (false);

CREATE POLICY "v11_correction_rejection_only" ON public."attendance_corrections" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING (((organization_id = current_user_org_id()) AND (status = 'pending'::text) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND ((user_id <> auth.uid()) OR (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text]))))) WITH CHECK (((organization_id = current_user_org_id()) AND (status = 'rejected'::text) AND (reviewed_by = auth.uid()) AND (reviewed_at IS NOT NULL) AND (NULLIF(btrim(review_note), ''::text) IS NOT NULL)));

CREATE TRIGGER trg_guard_attendance_correction_operation BEFORE UPDATE ON public.attendance_corrections FOR EACH ROW EXECUTE FUNCTION guard_attendance_correction_operation();

CREATE TRIGGER trg_protect_attendance_correction_review BEFORE UPDATE ON public.attendance_corrections FOR EACH ROW EXECUTE FUNCTION protect_attendance_correction_review();

CREATE TRIGGER trg_set_org_attendance_corrections BEFORE INSERT ON public.attendance_corrections FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."location_checkins" ADD CONSTRAINT "location_checkins_attendance_id_fkey" FOREIGN KEY (attendance_id) REFERENCES attendance(id) ON DELETE SET NULL;

ALTER TABLE public."location_checkins" ADD CONSTRAINT "location_checkins_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."location_checkins" ADD CONSTRAINT "location_checkins_site_id_fkey" FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE SET NULL;

ALTER TABLE public."location_checkins" ADD CONSTRAINT "location_checkins_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE public."location_checkins" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "location_checkins_insert_own" ON public."location_checkins" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((organization_id = current_user_org_id()) AND (user_id = auth.uid())));

CREATE POLICY "location_checkins_select_own_or_boss" ON public."location_checkins" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((organization_id = current_user_org_id()) AND ((user_id = auth.uid()) OR (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])))));

CREATE POLICY "location_checkins_update_boss" ON public."location_checkins" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])))) WITH CHECK ((organization_id = current_user_org_id()));

CREATE POLICY "v11_location_no_direct_delete" ON public."location_checkins" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (false);

CREATE TRIGGER trg_set_org_location_checkins BEFORE INSERT ON public.location_checkins FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

CREATE TRIGGER trg_zz_guard_location_checkin_insert BEFORE INSERT ON public.location_checkins FOR EACH ROW EXECUTE FUNCTION guard_location_checkin_insert();
