-- Current production schema reference: 06_payroll.
-- Captured 2026-12-09 from PostgreSQL catalogs; schema only, no business rows.
-- NOT a migration. Do not execute on production or use standalone.
-- Dependencies (types, extensions, functions, grants, other schemas) are not yet fully captured.
-- A fresh-database replay and equivalence check are required before baseline adoption.

CREATE TABLE public."employee_pay_settings" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "pay_type" text NOT NULL,
  "base_amount" numeric(14,0) DEFAULT 0 NOT NULL,
  "effective_from" date NOT NULL,
  "note" text,
  "updated_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."salary_entries" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "user_name" text NOT NULL,
  "period_year" integer NOT NULL,
  "period_month" integer NOT NULL,
  "entry_date" date NOT NULL,
  "category" text NOT NULL,
  "amount" numeric(14,0) NOT NULL,
  "title" text NOT NULL,
  "note" text,
  "site_id" uuid,
  "site_name" text,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "created_by" uuid NOT NULL,
  "confirmed_by" uuid,
  "confirmed_at" timestamp with time zone,
  "paid_by" uuid,
  "paid_at" timestamp with time zone,
  "cancelled_by" uuid,
  "cancelled_at" timestamp with time zone,
  "cancel_reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "source" text,
  "attendance_date" date,
  "day_fraction" numeric(3,1)
);

CREATE TABLE public."salary_entry_corrections" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "salary_entry_id" uuid NOT NULL,
  "before_json" text NOT NULL,
  "after_json" text NOT NULL,
  "reason" text NOT NULL,
  "corrected_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."salary_payments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "employee_id" uuid NOT NULL,
  "employee_name" text NOT NULL,
  "settlement_year" integer NOT NULL,
  "settlement_month" integer NOT NULL,
  "amount" numeric(14,0) NOT NULL,
  "paid_on" date NOT NULL,
  "note" text,
  "created_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."salary_statements" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "employee_id" uuid NOT NULL,
  "period_year" integer NOT NULL,
  "period_month" integer NOT NULL,
  "version" integer NOT NULL,
  "employee_name" text NOT NULL,
  "entries" jsonb NOT NULL,
  "payments" jsonb NOT NULL,
  "status" text DEFAULT 'confirmed'::text NOT NULL,
  "confirmed_by" uuid NOT NULL,
  "confirmed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "released_by" uuid,
  "released_at" timestamp with time zone
);

ALTER TABLE public."employee_pay_settings" ADD CONSTRAINT "employee_pay_settings_base_amount_check" CHECK ((base_amount >= (0)::numeric));

ALTER TABLE public."employee_pay_settings" ADD CONSTRAINT "employee_pay_settings_pay_type_check" CHECK ((pay_type = ANY (ARRAY['monthly'::text, 'daily'::text, 'hourly'::text])));

ALTER TABLE public."employee_pay_settings" ADD CONSTRAINT "employee_pay_settings_pkey" PRIMARY KEY (id);

CREATE UNIQUE INDEX employee_pay_settings_user_from_uidx ON public.employee_pay_settings USING btree (organization_id, user_id, effective_from);

CREATE INDEX employee_pay_settings_user_idx ON public.employee_pay_settings USING btree (user_id, effective_from DESC);

ALTER TABLE public."salary_entries" ADD CONSTRAINT "salary_entries_amount_check" CHECK ((amount <> (0)::numeric));

ALTER TABLE public."salary_entries" ADD CONSTRAINT "salary_entries_category_check" CHECK ((category = ANY (ARRAY['base'::text, 'overtime'::text, 'sales_bonus'::text, 'case_bonus'::text, 'other_bonus'::text, 'deduction'::text, 'adjustment'::text])));

ALTER TABLE public."salary_entries" ADD CONSTRAINT "salary_entries_day_fraction_check" CHECK (((day_fraction IS NULL) OR (day_fraction = ANY (ARRAY[0.5, (1)::numeric]))));

ALTER TABLE public."salary_entries" ADD CONSTRAINT "salary_entries_period_month_check" CHECK (((period_month >= 1) AND (period_month <= 12)));

ALTER TABLE public."salary_entries" ADD CONSTRAINT "salary_entries_period_year_check" CHECK (((period_year >= 2000) AND (period_year <= 2100)));

ALTER TABLE public."salary_entries" ADD CONSTRAINT "salary_entries_pkey" PRIMARY KEY (id);

ALTER TABLE public."salary_entries" ADD CONSTRAINT "salary_entries_source_check" CHECK (((source IS NULL) OR (source = ANY (ARRAY['manual'::text, 'attendance_daily'::text]))));

ALTER TABLE public."salary_entries" ADD CONSTRAINT "salary_entries_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'pending'::text, 'confirmed'::text, 'paid'::text, 'cancelled'::text])));

CREATE UNIQUE INDEX salary_entries_daily_wage_uidx ON public.salary_entries USING btree (organization_id, user_id, attendance_date) WHERE ((source = 'attendance_daily'::text) AND (category = 'base'::text) AND (status IS DISTINCT FROM 'cancelled'::text) AND (attendance_date IS NOT NULL));

CREATE INDEX salary_entries_period_idx ON public.salary_entries USING btree (organization_id, period_year, period_month, status);

CREATE INDEX salary_entries_user_period_idx ON public.salary_entries USING btree (organization_id, user_id, period_year, period_month, status);

ALTER TABLE public."salary_entry_corrections" ADD CONSTRAINT "salary_entry_corrections_pkey" PRIMARY KEY (id);

CREATE INDEX salary_entry_corrections_entry_idx ON public.salary_entry_corrections USING btree (salary_entry_id, created_at DESC);

ALTER TABLE public."salary_payments" ADD CONSTRAINT "salary_payments_amount_check" CHECK ((amount > (0)::numeric));

ALTER TABLE public."salary_payments" ADD CONSTRAINT "salary_payments_pkey" PRIMARY KEY (id);

ALTER TABLE public."salary_payments" ADD CONSTRAINT "salary_payments_settlement_month_check" CHECK (((settlement_month >= 1) AND (settlement_month <= 12)));

ALTER TABLE public."salary_payments" ADD CONSTRAINT "salary_payments_settlement_year_check" CHECK (((settlement_year >= 2000) AND (settlement_year <= 2100)));

CREATE INDEX salary_payments_employee_period_idx ON public.salary_payments USING btree (organization_id, employee_id, settlement_year, settlement_month, paid_on DESC);

ALTER TABLE public."salary_statements" ADD CONSTRAINT "salary_statements_organization_id_employee_id_period_year_p_key" UNIQUE (organization_id, employee_id, period_year, period_month, version);

ALTER TABLE public."salary_statements" ADD CONSTRAINT "salary_statements_period_month_check" CHECK (((period_month >= 1) AND (period_month <= 12)));

ALTER TABLE public."salary_statements" ADD CONSTRAINT "salary_statements_period_year_check" CHECK (((period_year >= 2000) AND (period_year <= 2100)));

ALTER TABLE public."salary_statements" ADD CONSTRAINT "salary_statements_pkey" PRIMARY KEY (id);

ALTER TABLE public."salary_statements" ADD CONSTRAINT "salary_statements_status_check" CHECK ((status = ANY (ARRAY['confirmed'::text, 'released'::text])));

ALTER TABLE public."salary_statements" ADD CONSTRAINT "salary_statements_version_check" CHECK ((version > 0));

ALTER TABLE public."employee_pay_settings" ADD CONSTRAINT "employee_pay_settings_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."employee_pay_settings" ADD CONSTRAINT "employee_pay_settings_updated_by_fkey" FOREIGN KEY (updated_by) REFERENCES profiles(id);

ALTER TABLE public."employee_pay_settings" ADD CONSTRAINT "employee_pay_settings_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE public."employee_pay_settings" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "pay_settings_boss_write" ON public."employee_pay_settings" AS PERMISSIVE FOR ALL TO "authenticated" USING (((organization_id = current_user_org_id()) AND current_user_is_boss_like())) WITH CHECK (((organization_id = current_user_org_id()) AND current_user_is_boss_like()));

CREATE POLICY "pay_settings_select_own_or_boss" ON public."employee_pay_settings" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((organization_id = current_user_org_id()) AND ((user_id = auth.uid()) OR current_user_is_boss_like())));

CREATE POLICY "v11_pay_setting_no_direct_delete" ON public."employee_pay_settings" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (false);

CREATE POLICY "v11_pay_setting_no_direct_insert" ON public."employee_pay_settings" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK (false);

CREATE POLICY "v11_pay_setting_no_direct_update" ON public."employee_pay_settings" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING (false) WITH CHECK (false);

CREATE TRIGGER trg_set_org_employee_pay_settings BEFORE INSERT ON public.employee_pay_settings FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."salary_entries" ADD CONSTRAINT "salary_entries_cancelled_by_fkey" FOREIGN KEY (cancelled_by) REFERENCES profiles(id);

ALTER TABLE public."salary_entries" ADD CONSTRAINT "salary_entries_confirmed_by_fkey" FOREIGN KEY (confirmed_by) REFERENCES profiles(id);

ALTER TABLE public."salary_entries" ADD CONSTRAINT "salary_entries_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."salary_entries" ADD CONSTRAINT "salary_entries_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."salary_entries" ADD CONSTRAINT "salary_entries_paid_by_fkey" FOREIGN KEY (paid_by) REFERENCES profiles(id);

ALTER TABLE public."salary_entries" ADD CONSTRAINT "salary_entries_site_id_fkey" FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE SET NULL;

ALTER TABLE public."salary_entries" ADD CONSTRAINT "salary_entries_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE public."salary_entries" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "salary_entries_boss_write" ON public."salary_entries" AS PERMISSIVE FOR ALL TO "authenticated" USING (((organization_id = current_user_org_id()) AND current_user_is_boss_like())) WITH CHECK (((organization_id = current_user_org_id()) AND current_user_is_boss_like()));

CREATE POLICY "salary_entries_select_own_or_boss" ON public."salary_entries" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((organization_id = current_user_org_id()) AND ((user_id = auth.uid()) OR current_user_is_boss_like())));

CREATE POLICY "v11_salary_entry_no_direct_delete" ON public."salary_entries" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (false);

CREATE TRIGGER salary_entries_period_write_guard AFTER INSERT OR DELETE OR UPDATE ON public.salary_entries FOR EACH ROW EXECUTE FUNCTION guard_salary_period_write();

CREATE TRIGGER trg_audit_salary_entry AFTER INSERT OR DELETE OR UPDATE ON public.salary_entries FOR EACH ROW EXECUTE FUNCTION audit_authenticated_salary_write();

CREATE TRIGGER trg_direct_salary_correction BEFORE UPDATE ON public.salary_entries FOR EACH ROW EXECUTE FUNCTION guard_direct_salary_correction();

CREATE TRIGGER trg_set_org_salary_entries BEFORE INSERT ON public.salary_entries FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

CREATE TRIGGER zz_guard_deleted_daily_wage BEFORE INSERT ON public.salary_entries FOR EACH ROW EXECUTE FUNCTION private.guard_deleted_daily_wage();

ALTER TABLE public."salary_entry_corrections" ADD CONSTRAINT "salary_entry_corrections_corrected_by_fkey" FOREIGN KEY (corrected_by) REFERENCES profiles(id);

ALTER TABLE public."salary_entry_corrections" ADD CONSTRAINT "salary_entry_corrections_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."salary_entry_corrections" ADD CONSTRAINT "salary_entry_corrections_salary_entry_id_fkey" FOREIGN KEY (salary_entry_id) REFERENCES salary_entries(id) ON DELETE CASCADE;

ALTER TABLE public."salary_entry_corrections" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "salary_corrections_boss_insert" ON public."salary_entry_corrections" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((organization_id = current_user_org_id()) AND current_user_is_boss_like()));

CREATE POLICY "salary_corrections_select_own_or_boss" ON public."salary_entry_corrections" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_is_boss_like() OR (EXISTS ( SELECT 1
   FROM salary_entries e
  WHERE ((e.id = salary_entry_corrections.salary_entry_id) AND (e.user_id = auth.uid())))))));

CREATE POLICY "v11_salary_correction_no_direct_delete" ON public."salary_entry_corrections" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (false);

CREATE POLICY "v11_salary_correction_no_direct_insert" ON public."salary_entry_corrections" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK (false);

CREATE TRIGGER trg_set_org_salary_entry_corrections BEFORE INSERT ON public.salary_entry_corrections FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."salary_payments" ADD CONSTRAINT "salary_payments_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."salary_payments" ADD CONSTRAINT "salary_payments_employee_id_fkey" FOREIGN KEY (employee_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE public."salary_payments" ADD CONSTRAINT "salary_payments_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."salary_payments" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "salary_payments_boss_write" ON public."salary_payments" AS PERMISSIVE FOR ALL TO "authenticated" USING (((organization_id = current_user_org_id()) AND current_user_is_boss_like())) WITH CHECK (((organization_id = current_user_org_id()) AND current_user_is_boss_like()));

CREATE POLICY "salary_payments_select_own_or_boss" ON public."salary_payments" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((organization_id = current_user_org_id()) AND ((employee_id = auth.uid()) OR current_user_is_boss_like())));

CREATE POLICY "v11_salary_payment_no_direct_delete" ON public."salary_payments" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (false);

CREATE TRIGGER salary_payments_period_write_guard AFTER INSERT OR DELETE OR UPDATE ON public.salary_payments FOR EACH ROW EXECUTE FUNCTION guard_salary_period_write();

CREATE TRIGGER trg_audit_salary_payment AFTER INSERT OR DELETE OR UPDATE ON public.salary_payments FOR EACH ROW EXECUTE FUNCTION audit_authenticated_salary_write();

CREATE TRIGGER trg_set_org_salary_payments BEFORE INSERT ON public.salary_payments FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."salary_statements" ADD CONSTRAINT "salary_statements_employee_id_fkey" FOREIGN KEY (employee_id) REFERENCES profiles(id) ON DELETE RESTRICT;

ALTER TABLE public."salary_statements" ADD CONSTRAINT "salary_statements_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;

ALTER TABLE public."salary_statements" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "salary_statements_read" ON public."salary_statements" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_is_boss_like() OR ((employee_id = auth.uid()) AND (status = 'released'::text)))));
