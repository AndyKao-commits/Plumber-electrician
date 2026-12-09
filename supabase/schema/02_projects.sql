-- Current production schema reference: 02_projects.
-- Captured 2026-12-09 from PostgreSQL catalogs; schema only, no business rows.
-- NOT a migration. Do not execute on production or use standalone.
-- Dependencies (types, extensions, functions, grants, other schemas) are not yet fully captured.
-- A fresh-database replay and equivalence check are required before baseline adoption.

CREATE TABLE public."site_defects" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "site_id" uuid NOT NULL,
  "reported_by" uuid NOT NULL,
  "title" text NOT NULL,
  "detail" text DEFAULT ''::text NOT NULL,
  "severity" text DEFAULT 'normal'::text NOT NULL,
  "status" text DEFAULT 'open'::text NOT NULL,
  "fixed_at" timestamp with time zone,
  "fixed_by" uuid,
  "fixed_note" text,
  "reinspected_at" timestamp with time zone,
  "reinspected_by" uuid,
  "reinspect_note" text,
  "closed_at" timestamp with time zone,
  "closed_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."site_members" (
  "organization_id" uuid NOT NULL,
  "site_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid
);

CREATE TABLE public."sites" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "name" text NOT NULL,
  "kind" project_kind DEFAULT 'formal'::project_kind NOT NULL,
  "status" project_status DEFAULT 'active'::project_status NOT NULL,
  "address" text,
  "customer_name" text,
  "notes" text,
  "warranty_until" date,
  "version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid,
  "updated_by" uuid
);

CREATE TABLE public."construction_reports" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "site_id" uuid NOT NULL,
  "author_id" uuid NOT NULL,
  "body" text DEFAULT ''::text NOT NULL,
  "photo_upload_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."daily_log_versions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "daily_log_id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "version" integer NOT NULL,
  "body" text NOT NULL,
  "summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid NOT NULL
);

CREATE TABLE public."daily_logs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "site_id" uuid NOT NULL,
  "log_date" date NOT NULL,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "body" text DEFAULT ''::text NOT NULL,
  "summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "current_version" integer DEFAULT 0 NOT NULL,
  "published_at" timestamp with time zone,
  "published_by" uuid,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."photo_uploads" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "uploaded_by" uuid NOT NULL,
  "site_id" uuid,
  "storage_path" text NOT NULL,
  "content_type" text,
  "byte_size" integer,
  "line_message_id" text,
  "source" text DEFAULT 'line'::text NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "batch_id" uuid,
  "photo_type" text,
  "deletion_requested_at" timestamp with time zone,
  "deletion_requested_by" uuid
);

CREATE TABLE public."temporary_locations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "name" text NOT NULL,
  "normalized_name" text NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "merged_into_site_id" uuid,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE public."site_defects" ADD CONSTRAINT "site_defects_pkey" PRIMARY KEY (id);

ALTER TABLE public."site_defects" ADD CONSTRAINT "site_defects_severity_check" CHECK ((severity = ANY (ARRAY['normal'::text, 'safety'::text])));

ALTER TABLE public."site_defects" ADD CONSTRAINT "site_defects_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'fixed'::text, 'reinspected'::text, 'closed'::text])));

CREATE INDEX site_defects_site_status_idx ON public.site_defects USING btree (site_id, status, created_at DESC);

ALTER TABLE public."site_members" ADD CONSTRAINT "site_members_pkey" PRIMARY KEY (site_id, user_id);

CREATE INDEX site_members_user_idx ON public.site_members USING btree (organization_id, user_id);

ALTER TABLE public."sites" ADD CONSTRAINT "sites_pkey" PRIMARY KEY (id);

CREATE INDEX sites_org_updated_idx ON public.sites USING btree (organization_id, updated_at DESC);

ALTER TABLE public."construction_reports" ADD CONSTRAINT "construction_reports_has_content" CHECK (((length(TRIM(BOTH FROM body)) > 0) OR (photo_upload_id IS NOT NULL)));

ALTER TABLE public."construction_reports" ADD CONSTRAINT "construction_reports_pkey" PRIMARY KEY (id);

CREATE INDEX construction_reports_org_created_idx ON public.construction_reports USING btree (organization_id, created_at DESC);

CREATE INDEX construction_reports_site_created_idx ON public.construction_reports USING btree (site_id, created_at DESC);

ALTER TABLE public."daily_log_versions" ADD CONSTRAINT "daily_log_versions_daily_log_id_version_key" UNIQUE (daily_log_id, version);

ALTER TABLE public."daily_log_versions" ADD CONSTRAINT "daily_log_versions_pkey" PRIMARY KEY (id);

ALTER TABLE public."daily_logs" ADD CONSTRAINT "daily_logs_pkey" PRIMARY KEY (id);

ALTER TABLE public."daily_logs" ADD CONSTRAINT "daily_logs_site_id_log_date_key" UNIQUE (site_id, log_date);

ALTER TABLE public."daily_logs" ADD CONSTRAINT "daily_logs_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text])));

CREATE INDEX daily_logs_org_date_idx ON public.daily_logs USING btree (organization_id, log_date DESC);

ALTER TABLE public."photo_uploads" ADD CONSTRAINT "photo_uploads_photo_type_check" CHECK (((photo_type IS NULL) OR (photo_type = ANY (ARRAY['before'::text, 'during'::text, 'after'::text, 'acceptance'::text, 'unclassified'::text]))));

ALTER TABLE public."photo_uploads" ADD CONSTRAINT "photo_uploads_pkey" PRIMARY KEY (id);

ALTER TABLE public."photo_uploads" ADD CONSTRAINT "photo_uploads_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'linked'::text, 'discarded'::text])));

CREATE INDEX photo_uploads_batch_idx ON public.photo_uploads USING btree (batch_id, created_at);

CREATE UNIQUE INDEX photo_uploads_line_message_uidx ON public.photo_uploads USING btree (line_message_id) WHERE (line_message_id IS NOT NULL);

CREATE INDEX photo_uploads_org_created_idx ON public.photo_uploads USING btree (organization_id, created_at DESC);

CREATE INDEX photo_uploads_uploader_idx ON public.photo_uploads USING btree (uploaded_by, created_at DESC);

ALTER TABLE public."temporary_locations" ADD CONSTRAINT "temporary_locations_name_nonblank" CHECK ((length(TRIM(BOTH FROM name)) > 0));

ALTER TABLE public."temporary_locations" ADD CONSTRAINT "temporary_locations_pkey" PRIMARY KEY (id);

CREATE INDEX temporary_locations_org_active_idx ON public.temporary_locations USING btree (organization_id, is_active, name);

CREATE UNIQUE INDEX temporary_locations_org_normalized_uq ON public.temporary_locations USING btree (organization_id, normalized_name);

ALTER TABLE public."site_defects" ADD CONSTRAINT "site_defects_closed_by_fkey" FOREIGN KEY (closed_by) REFERENCES profiles(id);

ALTER TABLE public."site_defects" ADD CONSTRAINT "site_defects_fixed_by_fkey" FOREIGN KEY (fixed_by) REFERENCES profiles(id);

ALTER TABLE public."site_defects" ADD CONSTRAINT "site_defects_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."site_defects" ADD CONSTRAINT "site_defects_reinspected_by_fkey" FOREIGN KEY (reinspected_by) REFERENCES profiles(id);

ALTER TABLE public."site_defects" ADD CONSTRAINT "site_defects_reported_by_fkey" FOREIGN KEY (reported_by) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE public."site_defects" ADD CONSTRAINT "site_defects_site_id_fkey" FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;

ALTER TABLE public."site_defects" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "site_defects_insert_own" ON public."site_defects" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((organization_id = current_user_org_id()) AND (reported_by = auth.uid())));

CREATE POLICY "site_defects_select_org" ON public."site_defects" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((organization_id = current_user_org_id()));

CREATE POLICY "site_defects_update_org" ON public."site_defects" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((organization_id = current_user_org_id())) WITH CHECK ((organization_id = current_user_org_id()));

ALTER TABLE public."site_members" ADD CONSTRAINT "site_members_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."site_members" ADD CONSTRAINT "site_members_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."site_members" ADD CONSTRAINT "site_members_site_id_fkey" FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;

ALTER TABLE public."site_members" ADD CONSTRAINT "site_members_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE public."site_members" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "site_members_boss_write" ON public."site_members" AS PERMISSIVE FOR ALL TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_is_boss_like() OR (current_user_role() = 'admin'::text)))) WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_is_boss_like() OR (current_user_role() = 'admin'::text))));

CREATE POLICY "site_members_org_select" ON public."site_members" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((organization_id = current_user_org_id()));

CREATE POLICY "v11_site_members_no_direct_delete" ON public."site_members" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (false);

CREATE POLICY "v11_site_members_no_direct_insert" ON public."site_members" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK (false);

CREATE POLICY "v11_site_members_no_direct_update" ON public."site_members" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING (false) WITH CHECK (false);

CREATE TRIGGER trg_set_org_site_members BEFORE INSERT ON public.site_members FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."sites" ADD CONSTRAINT "sites_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."sites" ADD CONSTRAINT "sites_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."sites" ADD CONSTRAINT "sites_updated_by_fkey" FOREIGN KEY (updated_by) REFERENCES profiles(id);

ALTER TABLE public."sites" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "sites_delete_feature_gate" ON public."sites" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (current_user_feature_enabled('site_delete'::text));

CREATE POLICY "sites_org_all" ON public."sites" AS PERMISSIVE FOR ALL TO "authenticated" USING ((organization_id = current_user_org_id())) WITH CHECK ((organization_id = current_user_org_id()));

CREATE POLICY "v11_sites_no_direct_delete" ON public."sites" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (false);

CREATE TRIGGER trg_guard_site_details_edit BEFORE UPDATE OF name, customer_name, address ON public.sites FOR EACH ROW EXECUTE FUNCTION guard_site_details_edit();

CREATE TRIGGER trg_protect_site_delete_history BEFORE DELETE ON public.sites FOR EACH ROW EXECUTE FUNCTION assert_empty_site_before_delete();

CREATE TRIGGER trg_set_org_sites BEFORE INSERT ON public.sites FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."construction_reports" ADD CONSTRAINT "construction_reports_author_id_fkey" FOREIGN KEY (author_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE public."construction_reports" ADD CONSTRAINT "construction_reports_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."construction_reports" ADD CONSTRAINT "construction_reports_photo_upload_id_fkey" FOREIGN KEY (photo_upload_id) REFERENCES photo_uploads(id) ON DELETE SET NULL;

ALTER TABLE public."construction_reports" ADD CONSTRAINT "construction_reports_site_id_fkey" FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;

ALTER TABLE public."construction_reports" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "construction_reports_insert_own" ON public."construction_reports" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((organization_id = current_user_org_id()) AND (author_id = auth.uid())));

CREATE POLICY "construction_reports_select_org" ON public."construction_reports" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((organization_id = current_user_org_id()));

CREATE POLICY "v11_report_no_direct_delete" ON public."construction_reports" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (false);

CREATE TRIGGER trg_guard_report_photo_delete_intent BEFORE INSERT OR UPDATE OF photo_upload_id ON public.construction_reports FOR EACH ROW EXECUTE FUNCTION guard_report_photo_delete_intent();

CREATE TRIGGER trg_link_report_photo_atomic BEFORE INSERT ON public.construction_reports FOR EACH ROW EXECUTE FUNCTION link_report_photo_atomic();

ALTER TABLE public."daily_log_versions" ADD CONSTRAINT "daily_log_versions_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."daily_log_versions" ADD CONSTRAINT "daily_log_versions_daily_log_id_fkey" FOREIGN KEY (daily_log_id) REFERENCES daily_logs(id) ON DELETE CASCADE;

ALTER TABLE public."daily_log_versions" ADD CONSTRAINT "daily_log_versions_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."daily_log_versions" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "daily_log_versions_insert_org" ON public."daily_log_versions" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((organization_id = current_user_org_id()));

CREATE POLICY "daily_log_versions_select_org" ON public."daily_log_versions" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((organization_id = current_user_org_id()));

ALTER TABLE public."daily_logs" ADD CONSTRAINT "daily_logs_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."daily_logs" ADD CONSTRAINT "daily_logs_published_by_fkey" FOREIGN KEY (published_by) REFERENCES profiles(id);

ALTER TABLE public."daily_logs" ADD CONSTRAINT "daily_logs_site_id_fkey" FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE;

ALTER TABLE public."daily_logs" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "daily_logs_insert_org" ON public."daily_logs" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((organization_id = current_user_org_id()));

CREATE POLICY "daily_logs_select_org" ON public."daily_logs" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((organization_id = current_user_org_id()));

CREATE POLICY "daily_logs_update_org" ON public."daily_logs" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((organization_id = current_user_org_id())) WITH CHECK ((organization_id = current_user_org_id()));

ALTER TABLE public."photo_uploads" ADD CONSTRAINT "photo_uploads_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."photo_uploads" ADD CONSTRAINT "photo_uploads_site_id_fkey" FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE SET NULL;

ALTER TABLE public."photo_uploads" ADD CONSTRAINT "photo_uploads_uploaded_by_fkey" FOREIGN KEY (uploaded_by) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE public."photo_uploads" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "photo_uploads_delete_guard" ON public."photo_uploads" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (photo_path_allowed(storage_path, true));

CREATE POLICY "photo_uploads_delete_org" ON public."photo_uploads" AS PERMISSIVE FOR DELETE TO "authenticated" USING ((organization_id = current_user_org_id()));

CREATE POLICY "photo_uploads_insert_guard" ON public."photo_uploads" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK (((split_part(storage_path, '/'::text, 1) = (organization_id)::text) AND (split_part(storage_path, '/'::text, 2) = (auth.uid())::text) AND ((site_id IS NULL) OR photo_site_allowed(site_id)) AND
CASE
    WHEN ((source = 'app-receipt'::text) OR (split_part(storage_path, '/'::text, 3) ~~ 'receipt-%'::text)) THEN ((source = 'app-receipt'::text) AND (split_part(storage_path, '/'::text, 3) ~~ 'receipt-%'::text))
    ELSE current_user_feature_enabled('photos'::text)
END));

CREATE POLICY "photo_uploads_insert_own" ON public."photo_uploads" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((organization_id = current_user_org_id()) AND (uploaded_by = auth.uid())));

CREATE POLICY "photo_uploads_read_guard" ON public."photo_uploads" AS RESTRICTIVE FOR SELECT TO "authenticated" USING (photo_path_allowed(storage_path, false));

CREATE POLICY "photo_uploads_select_org" ON public."photo_uploads" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((organization_id = current_user_org_id()));

CREATE POLICY "photo_uploads_update_guard" ON public."photo_uploads" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ((photo_path_allowed(storage_path, true) AND (source IS DISTINCT FROM 'app-receipt'::text))) WITH CHECK ((photo_path_allowed(storage_path, true) AND (source IS DISTINCT FROM 'app-receipt'::text)));

CREATE POLICY "photo_uploads_update_org" ON public."photo_uploads" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((organization_id = current_user_org_id())) WITH CHECK ((organization_id = current_user_org_id()));

CREATE POLICY "v11_photo_metadata_no_direct_delete" ON public."photo_uploads" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (false);

CREATE TRIGGER trg_guard_photo_delete_intent BEFORE INSERT OR UPDATE ON public.photo_uploads FOR EACH ROW EXECUTE FUNCTION guard_photo_delete_intent();

CREATE TRIGGER trg_guard_photo_identity BEFORE UPDATE ON public.photo_uploads FOR EACH ROW EXECUTE FUNCTION guard_photo_identity();

CREATE TRIGGER trg_site_purge_reserved_photo BEFORE INSERT OR UPDATE OF storage_path ON public.photo_uploads FOR EACH ROW EXECUTE FUNCTION private.guard_site_purge_reserved_photo();

ALTER TABLE public."temporary_locations" ADD CONSTRAINT "temporary_locations_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL;

ALTER TABLE public."temporary_locations" ADD CONSTRAINT "temporary_locations_merged_into_site_id_fkey" FOREIGN KEY (merged_into_site_id) REFERENCES sites(id) ON DELETE SET NULL;

ALTER TABLE public."temporary_locations" ADD CONSTRAINT "temporary_locations_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."temporary_locations" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "temporary_locations_boss_update" ON public."temporary_locations" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (((organization_id = current_user_org_id()) AND current_user_is_boss_like())) WITH CHECK (((organization_id = current_user_org_id()) AND current_user_is_boss_like()));

CREATE POLICY "temporary_locations_org_insert" ON public."temporary_locations" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((organization_id = current_user_org_id()));

CREATE POLICY "temporary_locations_org_select" ON public."temporary_locations" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((organization_id = current_user_org_id()));

CREATE POLICY "v11_temporary_location_no_direct_delete" ON public."temporary_locations" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (false);
