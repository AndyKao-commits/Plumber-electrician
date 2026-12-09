-- Current production schema reference: 04_finance.
-- Captured 2026-12-09 from PostgreSQL catalogs; schema only, no business rows.
-- NOT a migration. Do not execute on production or use standalone.
-- Dependencies (types, extensions, functions, grants, other schemas) are not yet fully captured.
-- A fresh-database replay and equivalence check are required before baseline adoption.

CREATE TABLE public."advance_applications" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "advance_id" uuid NOT NULL,
  "billing_document_id" uuid NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid NOT NULL
);

CREATE TABLE public."case_operating_costs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "quotation_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "description" text NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "status" text DEFAULT 'confirmed'::text NOT NULL,
  "warranty_free" boolean DEFAULT false NOT NULL,
  "confirmed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid NOT NULL
);

CREATE TABLE public."cash_receipt_reports" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "site_id" uuid,
  "site_name" text,
  "amount" numeric(14,2) NOT NULL,
  "source_note" text,
  "proof_photo_path" text,
  "status" text NOT NULL,
  "reported_by" uuid NOT NULL,
  "reported_by_name" text NOT NULL,
  "reported_at" timestamp with time zone DEFAULT now() NOT NULL,
  "confirmed_by" uuid,
  "confirmed_at" timestamp with time zone,
  "confirm_note" text,
  "location_text" text,
  "quotation_id" uuid,
  "received_on" date,
  "site_sequence_no" integer,
  "temporary_location_id" uuid
);

CREATE TABLE public."customer_advances" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "quotation_id" uuid NOT NULL,
  "advance_number" text NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "remaining_amount" numeric(12,2) NOT NULL,
  "status" text DEFAULT 'open'::text NOT NULL,
  "received_at" timestamp with time zone DEFAULT now() NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid NOT NULL
);

CREATE TABLE public."customer_credit_notes" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "quotation_id" uuid NOT NULL,
  "billing_document_id" uuid,
  "credit_number" text NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "reason" text NOT NULL,
  "status" text DEFAULT 'issued'::text NOT NULL,
  "issued_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid NOT NULL
);

CREATE TABLE public."customer_payments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "quotation_id" uuid NOT NULL,
  "payment_number" text NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "method" text NOT NULL,
  "status" text DEFAULT 'confirmed'::text NOT NULL,
  "received_at" timestamp with time zone DEFAULT now() NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid NOT NULL
);

CREATE TABLE public."customer_refunds" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "quotation_id" uuid NOT NULL,
  "payment_id" uuid NOT NULL,
  "refund_number" text NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "method" text NOT NULL,
  "status" text DEFAULT 'confirmed'::text NOT NULL,
  "reason" text NOT NULL,
  "refunded_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid NOT NULL
);

CREATE TABLE public."employee_advances" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "employee_id" uuid NOT NULL,
  "employee_name" text NOT NULL,
  "site_id" uuid,
  "site_name" text,
  "location_text" text,
  "item" text NOT NULL,
  "amount" numeric(14,2) NOT NULL,
  "note" text,
  "receipt_photo_path" text,
  "status" text DEFAULT 'open'::text NOT NULL,
  "reported_at" timestamp with time zone DEFAULT now() NOT NULL,
  "settled_at" timestamp with time zone,
  "settled_by" uuid,
  "expense_report_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "temporary_location_id" uuid
);

CREATE TABLE public."expense_categories" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "name" text NOT NULL,
  "icon" text,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."expense_reports" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "site_id" uuid,
  "site_name" text,
  "item" text NOT NULL,
  "amount" numeric(14,2) NOT NULL,
  "note" text,
  "receipt_photo_path" text,
  "status" text NOT NULL,
  "reported_by" uuid NOT NULL,
  "reported_by_name" text NOT NULL,
  "reported_at" timestamp with time zone DEFAULT now() NOT NULL,
  "reviewed_by" uuid,
  "reviewed_at" timestamp with time zone,
  "review_note" text,
  "location_text" text,
  "expense_category_id" uuid,
  "spent_on" date DEFAULT ((now() AT TIME ZONE 'Asia/Taipei'::text))::date NOT NULL,
  "temporary_location_id" uuid
);

CREATE TABLE public."payment_allocations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "payment_id" uuid NOT NULL,
  "billing_document_id" uuid NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid NOT NULL
);

CREATE TABLE public."receipt_payment_links" (
  "receipt_id" uuid NOT NULL,
  "payment_id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "linked_by" uuid NOT NULL,
  "linked_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE public."advance_applications" ADD CONSTRAINT "advance_applications_amount_check" CHECK ((amount > (0)::numeric));

ALTER TABLE public."advance_applications" ADD CONSTRAINT "advance_applications_pkey" PRIMARY KEY (id);

CREATE INDEX advance_applications_advance_idx ON public.advance_applications USING btree (advance_id);

CREATE INDEX advance_applications_billing_idx ON public.advance_applications USING btree (billing_document_id);

ALTER TABLE public."case_operating_costs" ADD CONSTRAINT "case_operating_costs_amount_check" CHECK ((amount > (0)::numeric));

ALTER TABLE public."case_operating_costs" ADD CONSTRAINT "case_operating_costs_kind_check" CHECK ((kind = ANY (ARRAY['material'::text, 'labor_ops'::text, 'other'::text])));

ALTER TABLE public."case_operating_costs" ADD CONSTRAINT "case_operating_costs_pkey" PRIMARY KEY (id);

ALTER TABLE public."case_operating_costs" ADD CONSTRAINT "case_operating_costs_status_check" CHECK ((status = ANY (ARRAY['confirmed'::text, 'void'::text])));

CREATE INDEX case_operating_costs_quote_idx ON public.case_operating_costs USING btree (quotation_id, confirmed_at DESC);

ALTER TABLE public."cash_receipt_reports" ADD CONSTRAINT "cash_receipt_reports_amount_check" CHECK ((amount > (0)::numeric));

ALTER TABLE public."cash_receipt_reports" ADD CONSTRAINT "cash_receipt_reports_pkey" PRIMARY KEY (id);

ALTER TABLE public."cash_receipt_reports" ADD CONSTRAINT "cash_receipt_reports_site_or_temp_location" CHECK (((site_id IS NULL) OR (temporary_location_id IS NULL)));

ALTER TABLE public."cash_receipt_reports" ADD CONSTRAINT "cash_receipt_reports_status_check" CHECK ((status = ANY (ARRAY['pending_confirm'::text, 'confirmed'::text, 'returned'::text, 'cancelled'::text])));

CREATE INDEX cash_receipt_reports_received_on_idx ON public.cash_receipt_reports USING btree (organization_id, received_on DESC);

CREATE INDEX cash_receipt_reports_site_seq_idx ON public.cash_receipt_reports USING btree (organization_id, site_id, site_sequence_no);

CREATE INDEX cash_receipt_reports_status_idx ON public.cash_receipt_reports USING btree (organization_id, status, reported_at DESC);

CREATE INDEX cash_receipt_reports_temp_location_idx ON public.cash_receipt_reports USING btree (temporary_location_id);

ALTER TABLE public."customer_advances" ADD CONSTRAINT "customer_advances_amount_check" CHECK ((amount > (0)::numeric));

ALTER TABLE public."customer_advances" ADD CONSTRAINT "customer_advances_number_org_uidx" UNIQUE (organization_id, advance_number);

ALTER TABLE public."customer_advances" ADD CONSTRAINT "customer_advances_pkey" PRIMARY KEY (id);

ALTER TABLE public."customer_advances" ADD CONSTRAINT "customer_advances_remaining_amount_check" CHECK ((remaining_amount >= (0)::numeric));

ALTER TABLE public."customer_advances" ADD CONSTRAINT "customer_advances_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text, 'void'::text])));

CREATE INDEX customer_advances_quote_idx ON public.customer_advances USING btree (quotation_id, created_at DESC);

ALTER TABLE public."customer_credit_notes" ADD CONSTRAINT "customer_credit_notes_amount_check" CHECK ((amount > (0)::numeric));

ALTER TABLE public."customer_credit_notes" ADD CONSTRAINT "customer_credit_notes_number_org_uidx" UNIQUE (organization_id, credit_number);

ALTER TABLE public."customer_credit_notes" ADD CONSTRAINT "customer_credit_notes_pkey" PRIMARY KEY (id);

ALTER TABLE public."customer_credit_notes" ADD CONSTRAINT "customer_credit_notes_status_check" CHECK ((status = ANY (ARRAY['issued'::text, 'void'::text])));

CREATE INDEX customer_credit_notes_quote_idx ON public.customer_credit_notes USING btree (quotation_id, issued_at DESC);

ALTER TABLE public."customer_payments" ADD CONSTRAINT "customer_payments_amount_check" CHECK ((amount > (0)::numeric));

ALTER TABLE public."customer_payments" ADD CONSTRAINT "customer_payments_method_check" CHECK ((method = ANY (ARRAY['cash'::text, 'transfer'::text, 'check'::text, 'other'::text])));

ALTER TABLE public."customer_payments" ADD CONSTRAINT "customer_payments_number_org_uidx" UNIQUE (organization_id, payment_number);

ALTER TABLE public."customer_payments" ADD CONSTRAINT "customer_payments_pkey" PRIMARY KEY (id);

ALTER TABLE public."customer_payments" ADD CONSTRAINT "customer_payments_status_check" CHECK ((status = ANY (ARRAY['confirmed'::text, 'void'::text])));

CREATE INDEX customer_payments_quote_idx ON public.customer_payments USING btree (quotation_id, received_at DESC);

ALTER TABLE public."customer_refunds" ADD CONSTRAINT "customer_refunds_amount_check" CHECK ((amount > (0)::numeric));

ALTER TABLE public."customer_refunds" ADD CONSTRAINT "customer_refunds_method_check" CHECK ((method = ANY (ARRAY['cash'::text, 'transfer'::text, 'check'::text, 'other'::text])));

ALTER TABLE public."customer_refunds" ADD CONSTRAINT "customer_refunds_number_org_uidx" UNIQUE (organization_id, refund_number);

ALTER TABLE public."customer_refunds" ADD CONSTRAINT "customer_refunds_pkey" PRIMARY KEY (id);

ALTER TABLE public."customer_refunds" ADD CONSTRAINT "customer_refunds_status_check" CHECK ((status = ANY (ARRAY['confirmed'::text, 'void'::text])));

CREATE INDEX customer_refunds_payment_idx ON public.customer_refunds USING btree (payment_id);

CREATE INDEX customer_refunds_quote_idx ON public.customer_refunds USING btree (quotation_id, refunded_at DESC);

ALTER TABLE public."employee_advances" ADD CONSTRAINT "employee_advances_amount_check" CHECK ((amount > (0)::numeric));

ALTER TABLE public."employee_advances" ADD CONSTRAINT "employee_advances_pkey" PRIMARY KEY (id);

ALTER TABLE public."employee_advances" ADD CONSTRAINT "employee_advances_site_or_temp_location" CHECK (((site_id IS NULL) OR (temporary_location_id IS NULL)));

ALTER TABLE public."employee_advances" ADD CONSTRAINT "employee_advances_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'settled'::text, 'cancelled'::text])));

CREATE INDEX employee_advances_employee_idx ON public.employee_advances USING btree (employee_id, reported_at DESC);

CREATE INDEX employee_advances_org_status_idx ON public.employee_advances USING btree (organization_id, status, reported_at DESC);

CREATE INDEX employee_advances_temp_location_idx ON public.employee_advances USING btree (temporary_location_id);

ALTER TABLE public."expense_categories" ADD CONSTRAINT "expense_categories_name_nonblank" CHECK ((length(TRIM(BOTH FROM name)) > 0));

ALTER TABLE public."expense_categories" ADD CONSTRAINT "expense_categories_pkey" PRIMARY KEY (id);

CREATE INDEX expense_categories_org_active_sort_idx ON public.expense_categories USING btree (organization_id, is_active, sort_order, name);

CREATE UNIQUE INDEX expense_categories_org_name_uq ON public.expense_categories USING btree (organization_id, lower(TRIM(BOTH FROM name)));

ALTER TABLE public."expense_reports" ADD CONSTRAINT "expense_reports_amount_check" CHECK ((amount > (0)::numeric));

ALTER TABLE public."expense_reports" ADD CONSTRAINT "expense_reports_pkey" PRIMARY KEY (id);

ALTER TABLE public."expense_reports" ADD CONSTRAINT "expense_reports_site_or_temp_location" CHECK (((site_id IS NULL) OR (temporary_location_id IS NULL)));

ALTER TABLE public."expense_reports" ADD CONSTRAINT "expense_reports_status_check" CHECK ((status = ANY (ARRAY['pending_review'::text, 'confirmed'::text, 'returned'::text, 'cancelled'::text])));

CREATE INDEX expense_reports_status_idx ON public.expense_reports USING btree (organization_id, status, reported_at DESC);

CREATE INDEX expense_reports_temp_location_idx ON public.expense_reports USING btree (temporary_location_id);

ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_amount_check" CHECK ((amount > (0)::numeric));

ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_pkey" PRIMARY KEY (id);

CREATE INDEX payment_allocations_billing_idx ON public.payment_allocations USING btree (billing_document_id);

CREATE INDEX payment_allocations_payment_idx ON public.payment_allocations USING btree (payment_id);

ALTER TABLE public."receipt_payment_links" ADD CONSTRAINT "receipt_payment_links_payment_id_key" UNIQUE (payment_id);

ALTER TABLE public."receipt_payment_links" ADD CONSTRAINT "receipt_payment_links_pkey" PRIMARY KEY (receipt_id);

ALTER TABLE public."advance_applications" ADD CONSTRAINT "advance_applications_advance_id_fkey" FOREIGN KEY (advance_id) REFERENCES customer_advances(id);

ALTER TABLE public."advance_applications" ADD CONSTRAINT "advance_applications_billing_document_id_fkey" FOREIGN KEY (billing_document_id) REFERENCES billing_documents(id);

ALTER TABLE public."advance_applications" ADD CONSTRAINT "advance_applications_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."advance_applications" ADD CONSTRAINT "advance_applications_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."advance_applications" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "advance_applications_manager_all" ON public."advance_applications" AS PERMISSIVE FOR ALL TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (EXISTS ( SELECT 1
   FROM (customer_advances a
     JOIN billing_documents d ON (((d.quotation_id = a.quotation_id) AND (d.organization_id = a.organization_id))))
  WHERE ((a.id = advance_applications.advance_id) AND (d.id = advance_applications.billing_document_id) AND (a.organization_id = current_user_org_id())))))) WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (EXISTS ( SELECT 1
   FROM (customer_advances a
     JOIN billing_documents d ON (((d.quotation_id = a.quotation_id) AND (d.organization_id = a.organization_id))))
  WHERE ((a.id = advance_applications.advance_id) AND (d.id = advance_applications.billing_document_id) AND (a.organization_id = current_user_org_id()))))));

CREATE TRIGGER trg_guard_billing_allocation_target BEFORE INSERT OR UPDATE ON public.advance_applications FOR EACH ROW EXECUTE FUNCTION guard_billing_allocation_target();

CREATE TRIGGER trg_set_org_advance_applications BEFORE INSERT ON public.advance_applications FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

CREATE TRIGGER zz_v11_advance_document BEFORE INSERT OR UPDATE ON public.advance_applications FOR EACH ROW EXECUTE FUNCTION v11_guard_advance_document();

ALTER TABLE public."case_operating_costs" ADD CONSTRAINT "case_operating_costs_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."case_operating_costs" ADD CONSTRAINT "case_operating_costs_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."case_operating_costs" ADD CONSTRAINT "case_operating_costs_quotation_id_fkey" FOREIGN KEY (quotation_id) REFERENCES quotations(id) ON DELETE CASCADE;

ALTER TABLE public."case_operating_costs" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "case_operating_costs_finance_all" ON public."case_operating_costs" AS PERMISSIVE FOR ALL TO "authenticated" USING (((organization_id = current_user_org_id()) AND current_user_is_boss_like() AND (EXISTS ( SELECT 1
   FROM quotations q
  WHERE ((q.id = case_operating_costs.quotation_id) AND (q.organization_id = current_user_org_id())))))) WITH CHECK (((organization_id = current_user_org_id()) AND current_user_is_boss_like() AND (EXISTS ( SELECT 1
   FROM quotations q
  WHERE ((q.id = case_operating_costs.quotation_id) AND (q.organization_id = current_user_org_id()))))));

CREATE TRIGGER trg_set_org_case_operating_costs BEFORE INSERT ON public.case_operating_costs FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."cash_receipt_reports" ADD CONSTRAINT "cash_receipt_reports_confirmed_by_fkey" FOREIGN KEY (confirmed_by) REFERENCES profiles(id);

ALTER TABLE public."cash_receipt_reports" ADD CONSTRAINT "cash_receipt_reports_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."cash_receipt_reports" ADD CONSTRAINT "cash_receipt_reports_quotation_id_fkey" FOREIGN KEY (quotation_id) REFERENCES quotations(id) ON DELETE SET NULL;

ALTER TABLE public."cash_receipt_reports" ADD CONSTRAINT "cash_receipt_reports_reported_by_fkey" FOREIGN KEY (reported_by) REFERENCES profiles(id);

ALTER TABLE public."cash_receipt_reports" ADD CONSTRAINT "cash_receipt_reports_site_id_fkey" FOREIGN KEY (site_id) REFERENCES sites(id);

ALTER TABLE public."cash_receipt_reports" ADD CONSTRAINT "cash_receipt_reports_temporary_location_id_fkey" FOREIGN KEY (temporary_location_id) REFERENCES temporary_locations(id) ON DELETE RESTRICT;

ALTER TABLE public."cash_receipt_reports" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "cash_receipt_reports_delete_manager" ON public."cash_receipt_reports" AS PERMISSIVE FOR DELETE TO "authenticated" USING (((organization_id = current_user_org_id()) AND current_user_is_boss_like() AND (status = 'cancelled'::text)));

CREATE POLICY "cash_receipt_reports_insert_own" ON public."cash_receipt_reports" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((organization_id = current_user_org_id()) AND (reported_by = auth.uid()) AND (status = 'pending_confirm'::text) AND (confirmed_by IS NULL) AND (confirmed_at IS NULL) AND (site_sequence_no IS NULL)));

CREATE POLICY "cash_receipt_reports_read_own_or_manager" ON public."cash_receipt_reports" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((organization_id = current_user_org_id()) AND ((reported_by = auth.uid()) OR current_user_is_boss_like())));

CREATE POLICY "cash_receipt_reports_update_manager" ON public."cash_receipt_reports" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (((organization_id = current_user_org_id()) AND current_user_is_boss_like())) WITH CHECK (((organization_id = current_user_org_id()) AND current_user_is_boss_like()));

CREATE TRIGGER guard_receipt_history_links BEFORE INSERT OR UPDATE OF site_id, quotation_id ON public.cash_receipt_reports FOR EACH ROW EXECUTE FUNCTION guard_receipt_history_links();

CREATE TRIGGER linked_receipt_guard BEFORE DELETE OR UPDATE ON public.cash_receipt_reports FOR EACH ROW EXECUTE FUNCTION guard_linked_receipt_payment();

CREATE TRIGGER trg_audit_authenticated_receipt AFTER INSERT OR DELETE OR UPDATE ON public.cash_receipt_reports FOR EACH ROW EXECUTE FUNCTION audit_authenticated_field_finance();

CREATE TRIGGER trg_cash_receipt_reports_temp_location BEFORE INSERT OR UPDATE OF site_id, temporary_location_id, organization_id ON public.cash_receipt_reports FOR EACH ROW EXECUTE FUNCTION sync_finance_temporary_location();

CREATE TRIGGER trg_set_org_cash_receipt_reports BEFORE INSERT ON public.cash_receipt_reports FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

CREATE TRIGGER trg_zz_receipt_attachment_delete_intent BEFORE INSERT OR UPDATE OF proof_photo_path ON public.cash_receipt_reports FOR EACH ROW EXECUTE FUNCTION guard_finance_attachment_delete_intent();

ALTER TABLE public."customer_advances" ADD CONSTRAINT "customer_advances_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."customer_advances" ADD CONSTRAINT "customer_advances_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."customer_advances" ADD CONSTRAINT "customer_advances_quotation_id_fkey" FOREIGN KEY (quotation_id) REFERENCES quotations(id) ON DELETE CASCADE;

ALTER TABLE public."customer_advances" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "customer_advances_manager_all" ON public."customer_advances" AS PERMISSIVE FOR ALL TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (EXISTS ( SELECT 1
   FROM quotations q
  WHERE ((q.id = customer_advances.quotation_id) AND (q.organization_id = current_user_org_id())))))) WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (EXISTS ( SELECT 1
   FROM quotations q
  WHERE ((q.id = customer_advances.quotation_id) AND (q.organization_id = current_user_org_id()))))));

CREATE TRIGGER trg_set_org_customer_advances BEFORE INSERT ON public.customer_advances FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."customer_credit_notes" ADD CONSTRAINT "customer_credit_notes_billing_document_id_fkey" FOREIGN KEY (billing_document_id) REFERENCES billing_documents(id);

ALTER TABLE public."customer_credit_notes" ADD CONSTRAINT "customer_credit_notes_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."customer_credit_notes" ADD CONSTRAINT "customer_credit_notes_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."customer_credit_notes" ADD CONSTRAINT "customer_credit_notes_quotation_id_fkey" FOREIGN KEY (quotation_id) REFERENCES quotations(id) ON DELETE CASCADE;

ALTER TABLE public."customer_credit_notes" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "customer_credit_notes_manager_all" ON public."customer_credit_notes" AS PERMISSIVE FOR ALL TO "authenticated" USING (((organization_id = current_user_org_id()) AND current_user_is_boss_like() AND (EXISTS ( SELECT 1
   FROM profiles actor
  WHERE ((actor.id = auth.uid()) AND (COALESCE(actor.account_status, 'active'::text) = 'active'::text) AND (((actor.role)::text = ANY (ARRAY['boss'::text, 'owner'::text])) OR (actor.access_template = 'owner'::text))))) AND (EXISTS ( SELECT 1
   FROM quotations q
  WHERE ((q.id = customer_credit_notes.quotation_id) AND (q.organization_id = customer_credit_notes.organization_id)))) AND ((billing_document_id IS NULL) OR (EXISTS ( SELECT 1
   FROM billing_documents d
  WHERE ((d.id = customer_credit_notes.billing_document_id) AND (d.quotation_id = customer_credit_notes.quotation_id) AND (d.organization_id = customer_credit_notes.organization_id))))))) WITH CHECK (((organization_id = current_user_org_id()) AND current_user_is_boss_like() AND (EXISTS ( SELECT 1
   FROM profiles actor
  WHERE ((actor.id = auth.uid()) AND (COALESCE(actor.account_status, 'active'::text) = 'active'::text) AND (((actor.role)::text = ANY (ARRAY['boss'::text, 'owner'::text])) OR (actor.access_template = 'owner'::text))))) AND (EXISTS ( SELECT 1
   FROM quotations q
  WHERE ((q.id = customer_credit_notes.quotation_id) AND (q.organization_id = customer_credit_notes.organization_id)))) AND ((billing_document_id IS NULL) OR (EXISTS ( SELECT 1
   FROM billing_documents d
  WHERE ((d.id = customer_credit_notes.billing_document_id) AND (d.quotation_id = customer_credit_notes.quotation_id) AND (d.organization_id = customer_credit_notes.organization_id)))))));

CREATE TRIGGER trg_set_org_customer_credit_notes BEFORE INSERT ON public.customer_credit_notes FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."customer_payments" ADD CONSTRAINT "customer_payments_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."customer_payments" ADD CONSTRAINT "customer_payments_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."customer_payments" ADD CONSTRAINT "customer_payments_quotation_id_fkey" FOREIGN KEY (quotation_id) REFERENCES quotations(id) ON DELETE CASCADE;

ALTER TABLE public."customer_payments" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "customer_payments_manager_all" ON public."customer_payments" AS PERMISSIVE FOR ALL TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (EXISTS ( SELECT 1
   FROM quotations q
  WHERE ((q.id = customer_payments.quotation_id) AND (q.organization_id = current_user_org_id())))))) WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (EXISTS ( SELECT 1
   FROM quotations q
  WHERE ((q.id = customer_payments.quotation_id) AND (q.organization_id = current_user_org_id()))))));

CREATE TRIGGER linked_payment_guard BEFORE DELETE OR UPDATE ON public.customer_payments FOR EACH ROW EXECUTE FUNCTION guard_linked_receipt_payment();

CREATE TRIGGER trg_set_org_customer_payments BEFORE INSERT ON public.customer_payments FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."customer_refunds" ADD CONSTRAINT "customer_refunds_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."customer_refunds" ADD CONSTRAINT "customer_refunds_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."customer_refunds" ADD CONSTRAINT "customer_refunds_payment_id_fkey" FOREIGN KEY (payment_id) REFERENCES customer_payments(id);

ALTER TABLE public."customer_refunds" ADD CONSTRAINT "customer_refunds_quotation_id_fkey" FOREIGN KEY (quotation_id) REFERENCES quotations(id) ON DELETE CASCADE;

ALTER TABLE public."customer_refunds" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "customer_refunds_manager_all" ON public."customer_refunds" AS PERMISSIVE FOR ALL TO "authenticated" USING (((organization_id = current_user_org_id()) AND current_user_is_boss_like() AND (EXISTS ( SELECT 1
   FROM profiles actor
  WHERE ((actor.id = auth.uid()) AND (COALESCE(actor.account_status, 'active'::text) = 'active'::text) AND (((actor.role)::text = ANY (ARRAY['boss'::text, 'owner'::text])) OR (actor.access_template = 'owner'::text))))) AND (EXISTS ( SELECT 1
   FROM customer_payments p
  WHERE ((p.id = customer_refunds.payment_id) AND (p.quotation_id = customer_refunds.quotation_id) AND (p.organization_id = customer_refunds.organization_id)))))) WITH CHECK (((organization_id = current_user_org_id()) AND current_user_is_boss_like() AND (EXISTS ( SELECT 1
   FROM profiles actor
  WHERE ((actor.id = auth.uid()) AND (COALESCE(actor.account_status, 'active'::text) = 'active'::text) AND (((actor.role)::text = ANY (ARRAY['boss'::text, 'owner'::text])) OR (actor.access_template = 'owner'::text))))) AND (EXISTS ( SELECT 1
   FROM customer_payments p
  WHERE ((p.id = customer_refunds.payment_id) AND (p.quotation_id = customer_refunds.quotation_id) AND (p.organization_id = customer_refunds.organization_id))))));

CREATE TRIGGER trg_set_org_customer_refunds BEFORE INSERT ON public.customer_refunds FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

CREATE TRIGGER zz_v11_payment_dependency BEFORE INSERT OR UPDATE ON public.customer_refunds FOR EACH ROW EXECUTE FUNCTION v11_guard_payment_dependency();

ALTER TABLE public."employee_advances" ADD CONSTRAINT "employee_advances_employee_id_fkey" FOREIGN KEY (employee_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE public."employee_advances" ADD CONSTRAINT "employee_advances_expense_report_id_fkey" FOREIGN KEY (expense_report_id) REFERENCES expense_reports(id) ON DELETE SET NULL;

ALTER TABLE public."employee_advances" ADD CONSTRAINT "employee_advances_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."employee_advances" ADD CONSTRAINT "employee_advances_settled_by_fkey" FOREIGN KEY (settled_by) REFERENCES profiles(id);

ALTER TABLE public."employee_advances" ADD CONSTRAINT "employee_advances_site_id_fkey" FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE SET NULL;

ALTER TABLE public."employee_advances" ADD CONSTRAINT "employee_advances_temporary_location_id_fkey" FOREIGN KEY (temporary_location_id) REFERENCES temporary_locations(id) ON DELETE RESTRICT;

ALTER TABLE public."employee_advances" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "employee_advances_insert_own" ON public."employee_advances" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((organization_id = current_user_org_id()) AND (employee_id = auth.uid()) AND (status = 'open'::text) AND (settled_at IS NULL) AND (settled_by IS NULL) AND (expense_report_id IS NULL)));

CREATE POLICY "employee_advances_select_own_or_boss" ON public."employee_advances" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((organization_id = current_user_org_id()) AND ((employee_id = auth.uid()) OR current_user_is_boss_like())));

CREATE POLICY "employee_advances_update_boss" ON public."employee_advances" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (((organization_id = current_user_org_id()) AND current_user_is_boss_like())) WITH CHECK (((organization_id = current_user_org_id()) AND current_user_is_boss_like()));

CREATE TRIGGER trg_audit_authenticated_advance AFTER INSERT OR DELETE OR UPDATE ON public.employee_advances FOR EACH ROW EXECUTE FUNCTION audit_authenticated_field_finance();

CREATE TRIGGER trg_employee_advances_temp_location BEFORE INSERT OR UPDATE OF site_id, temporary_location_id, organization_id ON public.employee_advances FOR EACH ROW EXECUTE FUNCTION sync_finance_temporary_location();

CREATE TRIGGER trg_set_org_employee_advances BEFORE INSERT ON public.employee_advances FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

CREATE TRIGGER trg_zz_advance_attachment_delete_intent BEFORE INSERT OR UPDATE OF receipt_photo_path ON public.employee_advances FOR EACH ROW EXECUTE FUNCTION guard_finance_attachment_delete_intent();

ALTER TABLE public."expense_categories" ADD CONSTRAINT "expense_categories_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL;

ALTER TABLE public."expense_categories" ADD CONSTRAINT "expense_categories_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."expense_categories" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "expense_categories_boss_delete" ON public."expense_categories" AS PERMISSIVE FOR DELETE TO "authenticated" USING (((organization_id = current_user_org_id()) AND current_user_is_boss_like()));

CREATE POLICY "expense_categories_boss_insert" ON public."expense_categories" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((organization_id = current_user_org_id()) AND current_user_is_boss_like()));

CREATE POLICY "expense_categories_boss_update" ON public."expense_categories" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (((organization_id = current_user_org_id()) AND current_user_is_boss_like())) WITH CHECK (((organization_id = current_user_org_id()) AND current_user_is_boss_like()));

CREATE POLICY "expense_categories_org_select" ON public."expense_categories" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((organization_id = current_user_org_id()));

ALTER TABLE public."expense_reports" ADD CONSTRAINT "expense_reports_expense_category_id_fkey" FOREIGN KEY (expense_category_id) REFERENCES expense_categories(id) ON DELETE RESTRICT;

ALTER TABLE public."expense_reports" ADD CONSTRAINT "expense_reports_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."expense_reports" ADD CONSTRAINT "expense_reports_reported_by_fkey" FOREIGN KEY (reported_by) REFERENCES profiles(id);

ALTER TABLE public."expense_reports" ADD CONSTRAINT "expense_reports_reviewed_by_fkey" FOREIGN KEY (reviewed_by) REFERENCES profiles(id);

ALTER TABLE public."expense_reports" ADD CONSTRAINT "expense_reports_site_id_fkey" FOREIGN KEY (site_id) REFERENCES sites(id);

ALTER TABLE public."expense_reports" ADD CONSTRAINT "expense_reports_temporary_location_id_fkey" FOREIGN KEY (temporary_location_id) REFERENCES temporary_locations(id) ON DELETE RESTRICT;

ALTER TABLE public."expense_reports" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "expense_reports_delete_manager" ON public."expense_reports" AS PERMISSIVE FOR DELETE TO "authenticated" USING (((organization_id = current_user_org_id()) AND current_user_is_boss_like() AND (status = 'cancelled'::text)));

CREATE POLICY "expense_reports_insert_own" ON public."expense_reports" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((organization_id = current_user_org_id()) AND (reported_by = auth.uid()) AND (amount > (0)::numeric) AND (current_user_is_boss_like() OR ((status = 'pending_review'::text) AND (reviewed_by IS NULL) AND (reviewed_at IS NULL) AND (review_note IS NULL)) OR ((status = 'confirmed'::text) AND (reviewed_by = auth.uid()) AND (reviewed_at IS NOT NULL) AND (amount < COALESCE(( SELECT s.report_review_threshold_ntd
   FROM org_spend_settings s
  WHERE (s.organization_id = expense_reports.organization_id)), (3000)::numeric))))));

CREATE POLICY "expense_reports_read_own_or_manager" ON public."expense_reports" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((organization_id = current_user_org_id()) AND ((reported_by = auth.uid()) OR current_user_is_boss_like())));

CREATE POLICY "expense_reports_update_manager" ON public."expense_reports" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (((organization_id = current_user_org_id()) AND current_user_is_boss_like())) WITH CHECK (((organization_id = current_user_org_id()) AND current_user_is_boss_like()));

CREATE TRIGGER trg_audit_authenticated_expense AFTER INSERT OR DELETE OR UPDATE ON public.expense_reports FOR EACH ROW EXECUTE FUNCTION audit_authenticated_field_finance();

CREATE TRIGGER trg_expense_reports_sync_category BEFORE INSERT OR UPDATE OF item, expense_category_id, organization_id ON public.expense_reports FOR EACH ROW EXECUTE FUNCTION expense_reports_sync_category();

CREATE TRIGGER trg_expense_reports_temp_location BEFORE INSERT OR UPDATE OF site_id, temporary_location_id, organization_id ON public.expense_reports FOR EACH ROW EXECUTE FUNCTION sync_finance_temporary_location();

CREATE TRIGGER trg_guard_settlement_expense BEFORE DELETE OR UPDATE ON public.expense_reports FOR EACH ROW EXECUTE FUNCTION guard_settlement_expense();

CREATE TRIGGER trg_set_org_expense_reports BEFORE INSERT ON public.expense_reports FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

CREATE TRIGGER trg_zz_expense_attachment_delete_intent BEFORE INSERT OR UPDATE OF receipt_photo_path ON public.expense_reports FOR EACH ROW EXECUTE FUNCTION guard_finance_attachment_delete_intent();

ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_billing_document_id_fkey" FOREIGN KEY (billing_document_id) REFERENCES billing_documents(id);

ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_fkey" FOREIGN KEY (payment_id) REFERENCES customer_payments(id) ON DELETE CASCADE;

ALTER TABLE public."payment_allocations" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "payment_allocations_manager_all" ON public."payment_allocations" AS PERMISSIVE FOR ALL TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (EXISTS ( SELECT 1
   FROM (customer_payments p
     JOIN billing_documents d ON (((d.quotation_id = p.quotation_id) AND (d.organization_id = p.organization_id))))
  WHERE ((p.id = payment_allocations.payment_id) AND (d.id = payment_allocations.billing_document_id) AND (p.organization_id = current_user_org_id())))))) WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (EXISTS ( SELECT 1
   FROM (customer_payments p
     JOIN billing_documents d ON (((d.quotation_id = p.quotation_id) AND (d.organization_id = p.organization_id))))
  WHERE ((p.id = payment_allocations.payment_id) AND (d.id = payment_allocations.billing_document_id) AND (p.organization_id = current_user_org_id()))))));

CREATE TRIGGER trg_guard_billing_allocation_target BEFORE INSERT OR UPDATE ON public.payment_allocations FOR EACH ROW EXECUTE FUNCTION guard_billing_allocation_target();

CREATE TRIGGER trg_set_org_payment_allocations BEFORE INSERT ON public.payment_allocations FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

CREATE TRIGGER zz_v11_payment_dependency BEFORE INSERT OR UPDATE ON public.payment_allocations FOR EACH ROW EXECUTE FUNCTION v11_guard_payment_dependency();

ALTER TABLE public."receipt_payment_links" ADD CONSTRAINT "receipt_payment_links_linked_by_fkey" FOREIGN KEY (linked_by) REFERENCES profiles(id);

ALTER TABLE public."receipt_payment_links" ADD CONSTRAINT "receipt_payment_links_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."receipt_payment_links" ADD CONSTRAINT "receipt_payment_links_payment_id_fkey" FOREIGN KEY (payment_id) REFERENCES customer_payments(id) ON DELETE RESTRICT;

ALTER TABLE public."receipt_payment_links" ADD CONSTRAINT "receipt_payment_links_receipt_id_fkey" FOREIGN KEY (receipt_id) REFERENCES cash_receipt_reports(id) ON DELETE RESTRICT;

ALTER TABLE public."receipt_payment_links" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "receipt_payment_links_manager_read" ON public."receipt_payment_links" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((organization_id = current_user_org_id()) AND current_user_is_boss_like()));
