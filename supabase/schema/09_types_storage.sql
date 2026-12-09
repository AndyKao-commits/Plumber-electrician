-- Reference only: current enum definitions and Storage policies. Not a migration.
-- Existing Supabase managed schemas/extensions are prerequisites.
-- Legacy enum names are intentionally captured pending dependency review, not recreated in production.

CREATE TYPE "public"."attendance_status" AS ENUM ('clocked_in', 'clocked_out');
CREATE TYPE "public"."emergency_limit_event_type" AS ENUM ('RESERVE', 'RELEASE', 'ADJUST');
CREATE TYPE "public"."job_type" AS ENUM ('project', 'repair', 'purchase', 'office', 'other');
CREATE TYPE "public"."pay_type" AS ENUM ('monthly', 'daily', 'hourly');
CREATE TYPE "public"."project_kind" AS ENUM ('formal', 'repair');
CREATE TYPE "public"."project_status" AS ENUM ('active', 'pending_close', 'closed', 'warranty');
CREATE TYPE "public"."purchase_mode" AS ENUM ('normal', 'emergency');
CREATE TYPE "public"."purchase_status" AS ENUM ('draft', 'pending_approval', 'approved', 'purchased', 'rejected', 'cancelled');
CREATE TYPE "public"."quotation_item_kind" AS ENUM ('material', 'labor', 'other');
CREATE TYPE "public"."quote_status" AS ENUM ('draft', 'published', 'void');
CREATE TYPE "public"."tax_mode" AS ENUM ('inclusive', 'exclusive', 'zero');
CREATE TYPE "public"."user_role" AS ENUM ('boss', 'employee');

CREATE POLICY "site_photos_delete_guard" ON "storage"."objects" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (((bucket_id <> 'site-photos'::text) OR
CASE
    WHEN site_purge_path_reserved(name) THEN site_purge_cleanup_allowed(name)
    ELSE photo_path_allowed(name, true)
END));

CREATE POLICY "site_photos_delete_org" ON "storage"."objects" AS PERMISSIVE FOR DELETE TO "authenticated" USING (((bucket_id = 'site-photos'::text) AND ((storage.foldername(name))[1] = (current_user_org_id())::text)));

CREATE POLICY "site_photos_insert_own" ON "storage"."objects" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((bucket_id = 'site-photos'::text) AND ((storage.foldername(name))[1] = (current_user_org_id())::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)));

CREATE POLICY "site_photos_read_guard" ON "storage"."objects" AS RESTRICTIVE FOR SELECT TO "authenticated" USING (((bucket_id <> 'site-photos'::text) OR
CASE
    WHEN site_purge_path_reserved(name) THEN site_purge_cleanup_allowed(name)
    ELSE photo_path_allowed(name, false)
END));

CREATE POLICY "site_photos_select_org" ON "storage"."objects" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((bucket_id = 'site-photos'::text) AND ((storage.foldername(name))[1] = (current_user_org_id())::text)));

CREATE POLICY "site_photos_update_guard" ON "storage"."objects" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ((bucket_id <> 'site-photos'::text)) WITH CHECK ((bucket_id <> 'site-photos'::text));

CREATE POLICY "v11_photo_delete_intent" ON "storage"."objects" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (((bucket_id <> 'site-photos'::text) OR
CASE
    WHEN site_purge_path_reserved(name) THEN site_purge_cleanup_allowed(name)
    ELSE construction_photo_remove_allowed(name)
END));

CREATE POLICY "v11_site_purge_reserved_no_upload" ON "storage"."objects" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK (((bucket_id <> 'site-photos'::text) OR (NOT site_purge_path_reserved(name))));
