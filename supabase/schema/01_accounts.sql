-- Current production schema reference: accounts and organizations.
-- Captured 2026-12-09 from PostgreSQL catalogs; schema only, no business rows.
-- NOT a migration. Do not execute on production or use standalone.
-- Dependencies (types, extensions, functions, grants, other schemas) are not yet fully captured.
-- A fresh-database replay and equivalence check are required before baseline adoption.

CREATE TABLE public."audit_logs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "action" text NOT NULL,
  "actor_id" uuid NOT NULL,
  "actor_name" text NOT NULL,
  "target_type" text NOT NULL,
  "target_id" text NOT NULL,
  "before_json" text,
  "after_json" text,
  "result" text NOT NULL,
  "message" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."org_role_groups" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "name" text NOT NULL,
  "template" text NOT NULL,
  "finance_authorized" boolean DEFAULT false NOT NULL,
  "permissions" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid
);

CREATE TABLE public."org_spend_settings" (
  "organization_id" uuid NOT NULL,
  "report_review_threshold_ntd" numeric(14,2) DEFAULT 3000 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by" uuid,
  "line_visitor_rich_menu_id" text,
  "line_staff_rich_menu_id" text,
  "line_admin_work_rich_menu_id" text,
  "line_admin_manage_rich_menu_id" text,
  "line_admin_work_alias_id" text,
  "line_admin_manage_alias_id" text,
  "line_rich_menu_updated_at" timestamp with time zone
);

CREATE TABLE public."organizations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "timezone" text DEFAULT 'Asia/Taipei'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."profiles" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "name" text NOT NULL,
  "role" user_role DEFAULT 'employee'::user_role NOT NULL,
  "email" text,
  "phone" text,
  "pay_type" pay_type,
  "line_user_id" text,
  "finance_authorized" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "nickname" text,
  "birth_date" date,
  "job_title" text,
  "hired_at" date,
  "account_status" text DEFAULT 'active'::text NOT NULL,
  "profile_notes" text,
  "role_group_name" text,
  "access_template" text,
  "role_group_id" uuid,
  "features" jsonb,
  "permission_overrides" jsonb,
  "login_id" text,
  "must_change_password" boolean DEFAULT false NOT NULL
);

ALTER TABLE public."audit_logs" ADD CONSTRAINT "audit_logs_pkey" PRIMARY KEY (id);

ALTER TABLE public."audit_logs" ADD CONSTRAINT "audit_logs_result_check" CHECK ((result = ANY (ARRAY['ok'::text, 'error'::text])));

CREATE INDEX audit_logs_created_idx ON public.audit_logs USING btree (organization_id, created_at DESC);

ALTER TABLE public."org_role_groups" ADD CONSTRAINT "org_role_groups_organization_id_name_key" UNIQUE (organization_id, name);

ALTER TABLE public."org_role_groups" ADD CONSTRAINT "org_role_groups_pkey" PRIMARY KEY (id);

ALTER TABLE public."org_role_groups" ADD CONSTRAINT "org_role_groups_template_check" CHECK ((template = ANY (ARRAY['owner'::text, 'admin'::text, 'member'::text, 'finance'::text])));

ALTER TABLE public."org_spend_settings" ADD CONSTRAINT "org_spend_settings_pkey" PRIMARY KEY (organization_id);

ALTER TABLE public."org_spend_settings" ADD CONSTRAINT "org_spend_settings_report_review_threshold_ntd_check" CHECK ((report_review_threshold_ntd >= (0)::numeric));

ALTER TABLE public."organizations" ADD CONSTRAINT "organizations_pkey" PRIMARY KEY (id);

ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_access_template_check" CHECK (((access_template IS NULL) OR (access_template = ANY (ARRAY['owner'::text, 'admin'::text, 'member'::text]))));

ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_account_status_check" CHECK ((account_status = ANY (ARRAY['active'::text, 'disabled'::text])));

ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_line_user_id_key" UNIQUE (line_user_id);

ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_login_id_format" CHECK (((login_id IS NULL) OR (login_id ~ '^[a-z][a-z0-9._-]{2,31}$'::text) OR (login_id ~ '^[0-9]{8,15}$'::text)));

ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_pkey" PRIMARY KEY (id);

CREATE UNIQUE INDEX profiles_login_id_unique ON public.profiles USING btree (login_id) WHERE (login_id IS NOT NULL);

ALTER TABLE public."audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY (actor_id) REFERENCES profiles(id);

ALTER TABLE public."audit_logs" ADD CONSTRAINT "audit_logs_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."audit_logs" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "audit_logs_org_insert" ON public."audit_logs" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((organization_id = current_user_org_id()));

CREATE POLICY "audit_logs_org_select" ON public."audit_logs" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((organization_id = current_user_org_id()));

CREATE POLICY "v11_audit_actor_insert" ON public."audit_logs" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK (((organization_id = current_user_org_id()) AND (actor_id = auth.uid())));

CREATE POLICY "v11_audit_owner_read" ON public."audit_logs" AS RESTRICTIVE FOR SELECT TO "authenticated" USING (((organization_id = current_user_org_id()) AND current_user_is_boss_like()));

CREATE TRIGGER trg_set_org_audit_logs BEFORE INSERT ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."org_role_groups" ADD CONSTRAINT "org_role_groups_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."org_role_groups" ADD CONSTRAINT "org_role_groups_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."org_role_groups" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "org_role_groups_boss_write" ON public."org_role_groups" AS PERMISSIVE FOR ALL TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text])))) WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text]))));

CREATE POLICY "org_role_groups_org_select" ON public."org_role_groups" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((organization_id = current_user_org_id()));

CREATE TRIGGER trg_set_org_org_role_groups BEFORE INSERT ON public.org_role_groups FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."org_spend_settings" ADD CONSTRAINT "org_spend_settings_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."org_spend_settings" ADD CONSTRAINT "org_spend_settings_updated_by_fkey" FOREIGN KEY (updated_by) REFERENCES profiles(id);

ALTER TABLE public."org_spend_settings" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "org_spend_settings_boss_write" ON public."org_spend_settings" AS PERMISSIVE FOR ALL TO "authenticated" USING (((organization_id = current_user_org_id()) AND current_user_is_boss_like())) WITH CHECK (((organization_id = current_user_org_id()) AND current_user_is_boss_like()));

CREATE POLICY "org_spend_settings_org_select" ON public."org_spend_settings" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((organization_id = current_user_org_id()));

CREATE TRIGGER trg_audit_spend_setting_write AFTER INSERT OR UPDATE ON public.org_spend_settings FOR EACH ROW EXECUTE FUNCTION audit_spend_setting_write();

CREATE TRIGGER trg_guard_org_spend_settings_insert BEFORE INSERT ON public.org_spend_settings FOR EACH ROW EXECUTE FUNCTION guard_org_spend_settings_insert();

CREATE TRIGGER trg_guard_org_spend_settings_write BEFORE DELETE OR UPDATE ON public.org_spend_settings FOR EACH ROW EXECUTE FUNCTION guard_org_spend_settings_write();

ALTER TABLE public."organizations" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "organizations_member_read" ON public."organizations" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((id = current_user_org_id()));

CREATE POLICY "v11_no_client_org_create" ON public."organizations" AS RESTRICTIVE FOR INSERT TO "anon", "authenticated" WITH CHECK (false);

ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_role_group_id_fkey" FOREIGN KEY (role_group_id) REFERENCES org_role_groups(id) ON DELETE SET NULL;

ALTER TABLE public."profiles" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "profiles_boss_update" ON public."profiles" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (((organization_id = current_user_org_id()) AND current_user_is_boss_like())) WITH CHECK (((organization_id = current_user_org_id()) AND current_user_is_boss_like()));

CREATE POLICY "profiles_read_same_org" ON public."profiles" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((organization_id = current_user_org_id()));

CREATE POLICY "profiles_update_own" ON public."profiles" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (((id = auth.uid()) AND (organization_id = current_user_org_id()))) WITH CHECK (((id = auth.uid()) AND (organization_id = current_user_org_id())));

CREATE POLICY "v11_no_client_profile_create" ON public."profiles" AS RESTRICTIVE FOR INSERT TO "anon", "authenticated" WITH CHECK (false);

CREATE TRIGGER trg_guard_audit_profile_update AFTER UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION guard_audit_profile_update();

CREATE TRIGGER trg_protect_profile_privileged_columns BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION protect_profile_privileged_columns();
