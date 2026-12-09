-- Current production schema reference: 05_quotations.
-- Captured 2026-12-09 from PostgreSQL catalogs; schema only, no business rows.
-- NOT a migration. Do not execute on production or use standalone.
-- Dependencies (types, extensions, functions, grants, other schemas) are not yet fully captured.
-- A fresh-database replay and equivalence check are required before baseline adoption.

CREATE TABLE public."quotation_items" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "quotation_id" uuid NOT NULL,
  "line_no" integer DEFAULT 1 NOT NULL,
  "kind" quotation_item_kind DEFAULT 'other'::quotation_item_kind NOT NULL,
  "description" text NOT NULL,
  "qty" numeric(12,3) DEFAULT 1 NOT NULL,
  "unit" text DEFAULT '式'::text NOT NULL,
  "unit_price" numeric(12,2) DEFAULT 0 NOT NULL,
  "amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."quotation_versions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "quotation_id" uuid NOT NULL,
  "version_no" integer NOT NULL,
  "quote_number" text NOT NULL,
  "snapshot" jsonb NOT NULL,
  "exported_at" timestamp with time zone DEFAULT now() NOT NULL,
  "exported_by" uuid,
  "export_format" text DEFAULT 'snapshot'::text NOT NULL,
  "deleted_at" timestamp with time zone,
  "deleted_by" uuid,
  "delete_reason" text
);

CREATE TABLE public."quotations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "project_id" uuid,
  "title" text NOT NULL,
  "status" quote_status DEFAULT 'draft'::quote_status NOT NULL,
  "tax_mode" tax_mode NOT NULL,
  "tax_rate" numeric(8,4) DEFAULT 0.05 NOT NULL,
  "amount_before_tax" numeric(12,2) DEFAULT 0 NOT NULL,
  "tax_amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "amount_after_tax" numeric(12,2) DEFAULT 0 NOT NULL,
  "frozen" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "published_at" timestamp with time zone,
  "created_by" uuid,
  "quote_number" text,
  "workflow_status" text DEFAULT 'editing'::text NOT NULL,
  "customer_name" text,
  "site_address" text,
  "discount" numeric(12,2) DEFAULT 0 NOT NULL,
  "notes" text,
  "payment_terms" text,
  "valid_until" date,
  "current_version" integer DEFAULT 0 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_exported_at" timestamp with time zone,
  "deleted_at" timestamp with time zone,
  "deleted_by" uuid,
  "delete_reason" text,
  "customer_phone" text,
  "construction_notes" text
);

CREATE TABLE public."billing_document_items" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "billing_document_id" uuid NOT NULL,
  "line_no" integer NOT NULL,
  "description" text NOT NULL,
  "qty" numeric(12,3) DEFAULT 1 NOT NULL,
  "unit" text DEFAULT '式'::text NOT NULL,
  "unit_price" numeric(12,2) DEFAULT 0 NOT NULL,
  "amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."billing_documents" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "quotation_id" uuid NOT NULL,
  "milestone_id" uuid NOT NULL,
  "document_number" text NOT NULL,
  "title" text NOT NULL,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "tax_mode" text NOT NULL,
  "tax_rate" numeric(8,4) DEFAULT 0.05 NOT NULL,
  "amount_before_tax" numeric(12,2) DEFAULT 0 NOT NULL,
  "tax_amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "amount_after_tax" numeric(12,2) DEFAULT 0 NOT NULL,
  "notes" text,
  "snapshot" jsonb,
  "issued_at" timestamp with time zone,
  "issued_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid NOT NULL,
  "voided_at" timestamp with time zone,
  "voided_by" uuid
);

CREATE TABLE public."billing_milestones" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "quotation_id" uuid NOT NULL,
  "code" text NOT NULL,
  "title" text NOT NULL,
  "sequence" integer DEFAULT 1 NOT NULL,
  "planned_amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "status" text DEFAULT 'planned'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid NOT NULL
);

CREATE TABLE public."change_order_items" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "change_order_id" uuid NOT NULL,
  "line_no" integer NOT NULL,
  "kind" text NOT NULL,
  "description" text NOT NULL,
  "qty" numeric(12,3) DEFAULT 1 NOT NULL,
  "unit" text DEFAULT '式'::text NOT NULL,
  "unit_price" numeric(12,2) DEFAULT 0 NOT NULL,
  "amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."change_orders" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "quotation_id" uuid NOT NULL,
  "change_number" text NOT NULL,
  "kind" text NOT NULL,
  "title" text NOT NULL,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "tax_mode" text NOT NULL,
  "tax_rate" numeric(8,4) DEFAULT 0.05 NOT NULL,
  "amount_before_tax" numeric(12,2) DEFAULT 0 NOT NULL,
  "discount" numeric(12,2) DEFAULT 0 NOT NULL,
  "tax_amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "amount_after_tax" numeric(12,2) DEFAULT 0 NOT NULL,
  "notes" text,
  "accepted_at" timestamp with time zone,
  "accepted_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid NOT NULL
);

ALTER TABLE public."quotation_items" ADD CONSTRAINT "quotation_items_amount_nonneg" CHECK ((amount >= (0)::numeric));

ALTER TABLE public."quotation_items" ADD CONSTRAINT "quotation_items_line_unique" UNIQUE (quotation_id, line_no);

ALTER TABLE public."quotation_items" ADD CONSTRAINT "quotation_items_pkey" PRIMARY KEY (id);

ALTER TABLE public."quotation_items" ADD CONSTRAINT "quotation_items_qty_nonneg" CHECK ((qty >= (0)::numeric));

ALTER TABLE public."quotation_items" ADD CONSTRAINT "quotation_items_unit_price_nonneg" CHECK ((unit_price >= (0)::numeric));

CREATE INDEX quotation_items_quote_idx ON public.quotation_items USING btree (quotation_id, line_no);

ALTER TABLE public."quotation_versions" ADD CONSTRAINT "quotation_versions_export_format_check" CHECK ((export_format = ANY (ARRAY['snapshot'::text, 'pdf'::text, 'csv'::text, 'print'::text])));

ALTER TABLE public."quotation_versions" ADD CONSTRAINT "quotation_versions_pkey" PRIMARY KEY (id);

ALTER TABLE public."quotation_versions" ADD CONSTRAINT "quotation_versions_unique" UNIQUE (quotation_id, version_no);

CREATE INDEX quotation_versions_not_deleted_idx ON public.quotation_versions USING btree (quotation_id, version_no DESC) WHERE (deleted_at IS NULL);

CREATE INDEX quotation_versions_quote_idx ON public.quotation_versions USING btree (quotation_id, version_no DESC);

ALTER TABLE public."quotations" ADD CONSTRAINT "quotations_pkey" PRIMARY KEY (id);

ALTER TABLE public."quotations" ADD CONSTRAINT "quotations_workflow_status_check" CHECK ((workflow_status = ANY (ARRAY['editing'::text, 'exported'::text, 'sent_to_customer'::text, 'accepted'::text, 'rejected'::text, 'cancelled'::text])));

CREATE INDEX quotations_not_deleted_idx ON public.quotations USING btree (organization_id, updated_at DESC) WHERE (deleted_at IS NULL);

CREATE INDEX quotations_org_workflow_idx ON public.quotations USING btree (organization_id, workflow_status, updated_at DESC);

CREATE UNIQUE INDEX quotations_quote_number_org_uidx ON public.quotations USING btree (organization_id, quote_number);

ALTER TABLE public."billing_document_items" ADD CONSTRAINT "billing_document_items_line_uidx" UNIQUE (billing_document_id, line_no);

ALTER TABLE public."billing_document_items" ADD CONSTRAINT "billing_document_items_pkey" PRIMARY KEY (id);

ALTER TABLE public."billing_documents" ADD CONSTRAINT "billing_documents_number_org_uidx" UNIQUE (organization_id, document_number);

ALTER TABLE public."billing_documents" ADD CONSTRAINT "billing_documents_pkey" PRIMARY KEY (id);

ALTER TABLE public."billing_documents" ADD CONSTRAINT "billing_documents_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'issued'::text, 'void'::text])));

ALTER TABLE public."billing_documents" ADD CONSTRAINT "billing_documents_tax_mode_check" CHECK ((tax_mode = ANY (ARRAY['exclusive'::text, 'inclusive'::text, 'zero'::text])));

CREATE UNIQUE INDEX billing_documents_issued_milestone_uidx ON public.billing_documents USING btree (milestone_id) WHERE (status = 'issued'::text);

CREATE INDEX billing_documents_quote_idx ON public.billing_documents USING btree (quotation_id, updated_at DESC);

ALTER TABLE public."billing_milestones" ADD CONSTRAINT "billing_milestones_code_uidx" UNIQUE (quotation_id, code);

ALTER TABLE public."billing_milestones" ADD CONSTRAINT "billing_milestones_pkey" PRIMARY KEY (id);

ALTER TABLE public."billing_milestones" ADD CONSTRAINT "billing_milestones_status_check" CHECK ((status = ANY (ARRAY['planned'::text, 'billed'::text, 'cancelled'::text])));

CREATE INDEX billing_milestones_quote_idx ON public.billing_milestones USING btree (quotation_id, sequence);

ALTER TABLE public."change_order_items" ADD CONSTRAINT "change_order_items_kind_check" CHECK ((kind = ANY (ARRAY['material'::text, 'labor'::text, 'other'::text])));

ALTER TABLE public."change_order_items" ADD CONSTRAINT "change_order_items_line_uidx" UNIQUE (change_order_id, line_no);

ALTER TABLE public."change_order_items" ADD CONSTRAINT "change_order_items_pkey" PRIMARY KEY (id);

CREATE INDEX change_order_items_co_idx ON public.change_order_items USING btree (change_order_id, line_no);

ALTER TABLE public."change_orders" ADD CONSTRAINT "change_orders_kind_check" CHECK ((kind = ANY (ARRAY['addition'::text, 'reduction'::text])));

ALTER TABLE public."change_orders" ADD CONSTRAINT "change_orders_number_org_uidx" UNIQUE (organization_id, change_number);

ALTER TABLE public."change_orders" ADD CONSTRAINT "change_orders_pkey" PRIMARY KEY (id);

ALTER TABLE public."change_orders" ADD CONSTRAINT "change_orders_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'sent_to_customer'::text, 'accepted'::text, 'rejected'::text, 'cancelled'::text])));

ALTER TABLE public."change_orders" ADD CONSTRAINT "change_orders_tax_mode_check" CHECK ((tax_mode = ANY (ARRAY['exclusive'::text, 'inclusive'::text, 'zero'::text])));

CREATE INDEX change_orders_org_status_idx ON public.change_orders USING btree (organization_id, status, updated_at DESC);

CREATE INDEX change_orders_quote_idx ON public.change_orders USING btree (quotation_id, updated_at DESC);

ALTER TABLE public."quotation_items" ADD CONSTRAINT "quotation_items_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."quotation_items" ADD CONSTRAINT "quotation_items_quotation_id_fkey" FOREIGN KEY (quotation_id) REFERENCES quotations(id) ON DELETE CASCADE;

ALTER TABLE public."quotation_items" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "quotation_items_feature_gate" ON public."quotation_items" AS RESTRICTIVE FOR ALL TO "authenticated" USING ((current_user_feature_enabled('quotes'::text) AND (EXISTS ( SELECT 1
   FROM quotations q
  WHERE ((q.id = quotation_items.quotation_id) AND (q.organization_id = quotation_items.organization_id)))))) WITH CHECK ((current_user_feature_enabled('quotes'::text) AND (EXISTS ( SELECT 1
   FROM quotations q
  WHERE ((q.id = quotation_items.quotation_id) AND (q.organization_id = quotation_items.organization_id))))));

CREATE POLICY "quotation_items_org_all" ON public."quotation_items" AS PERMISSIVE FOR ALL TO "authenticated" USING ((organization_id = current_user_org_id())) WITH CHECK ((organization_id = current_user_org_id()));

CREATE TRIGGER trg_guard_quotation_item_parent BEFORE UPDATE ON public.quotation_items FOR EACH ROW EXECUTE FUNCTION guard_quotation_item_parent();

CREATE TRIGGER trg_protect_frozen_quotation_items BEFORE INSERT OR DELETE OR UPDATE ON public.quotation_items FOR EACH ROW EXECUTE FUNCTION protect_frozen_quotation_items();

CREATE TRIGGER trg_recalc_quotation_amounts AFTER INSERT OR DELETE OR UPDATE ON public.quotation_items FOR EACH ROW EXECUTE FUNCTION trg_recalc_quotation_amounts();

CREATE TRIGGER trg_set_org_quotation_items BEFORE INSERT ON public.quotation_items FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."quotation_versions" ADD CONSTRAINT "quotation_versions_deleted_by_fkey" FOREIGN KEY (deleted_by) REFERENCES profiles(id);

ALTER TABLE public."quotation_versions" ADD CONSTRAINT "quotation_versions_exported_by_fkey" FOREIGN KEY (exported_by) REFERENCES profiles(id);

ALTER TABLE public."quotation_versions" ADD CONSTRAINT "quotation_versions_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."quotation_versions" ADD CONSTRAINT "quotation_versions_quotation_id_fkey" FOREIGN KEY (quotation_id) REFERENCES quotations(id) ON DELETE CASCADE;

ALTER TABLE public."quotation_versions" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "quotation_versions_feature_gate" ON public."quotation_versions" AS RESTRICTIVE FOR ALL TO "authenticated" USING ((current_user_feature_enabled('quotes'::text) AND (EXISTS ( SELECT 1
   FROM quotations q
  WHERE ((q.id = quotation_versions.quotation_id) AND (q.organization_id = quotation_versions.organization_id)))))) WITH CHECK ((current_user_feature_enabled('quotes'::text) AND (EXISTS ( SELECT 1
   FROM quotations q
  WHERE ((q.id = quotation_versions.quotation_id) AND (q.organization_id = quotation_versions.organization_id))))));

CREATE POLICY "quotation_versions_manager_insert" ON public."quotation_versions" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (exported_by = auth.uid())));

CREATE POLICY "quotation_versions_manager_update" ON public."quotation_versions" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])))) WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text]))));

CREATE POLICY "quotation_versions_org_select" ON public."quotation_versions" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((organization_id = current_user_org_id()));

CREATE TRIGGER trg_authorize_quotation_version_soft_delete BEFORE UPDATE ON public.quotation_versions FOR EACH ROW EXECUTE FUNCTION authorize_quotation_version_soft_delete();

CREATE TRIGGER trg_protect_quotation_version BEFORE DELETE OR UPDATE ON public.quotation_versions FOR EACH ROW EXECUTE FUNCTION protect_quotation_version_immutable();

CREATE TRIGGER trg_set_org_quotation_versions BEFORE INSERT ON public.quotation_versions FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."quotations" ADD CONSTRAINT "quotations_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."quotations" ADD CONSTRAINT "quotations_deleted_by_fkey" FOREIGN KEY (deleted_by) REFERENCES profiles(id);

ALTER TABLE public."quotations" ADD CONSTRAINT "quotations_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."quotations" ADD CONSTRAINT "quotations_project_id_fkey" FOREIGN KEY (project_id) REFERENCES sites(id) ON DELETE SET NULL;

ALTER TABLE public."quotations" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "quotations_feature_gate" ON public."quotations" AS RESTRICTIVE FOR ALL TO "authenticated" USING (current_user_feature_enabled('quotes'::text)) WITH CHECK (current_user_feature_enabled('quotes'::text));

CREATE POLICY "quotations_no_hard_delete" ON public."quotations" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (false);

CREATE POLICY "quotations_org_all" ON public."quotations" AS PERMISSIVE FOR ALL TO "authenticated" USING ((organization_id = current_user_org_id())) WITH CHECK ((organization_id = current_user_org_id()));

CREATE TRIGGER trg_protect_frozen_quotation BEFORE UPDATE ON public.quotations FOR EACH ROW EXECUTE FUNCTION protect_frozen_quotation();

CREATE TRIGGER trg_protect_quotation_privileged_transition BEFORE UPDATE ON public.quotations FOR EACH ROW EXECUTE FUNCTION protect_quotation_privileged_transition();

CREATE TRIGGER trg_require_new_quote_site BEFORE INSERT OR UPDATE OF project_id, organization_id ON public.quotations FOR EACH ROW EXECUTE FUNCTION private.require_new_quote_site();

CREATE TRIGGER trg_set_org_quotations BEFORE INSERT ON public.quotations FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

CREATE TRIGGER trg_touch_quotation_updated_at BEFORE UPDATE ON public.quotations FOR EACH ROW EXECUTE FUNCTION touch_quotation_updated_at();

ALTER TABLE public."billing_document_items" ADD CONSTRAINT "billing_document_items_billing_document_id_fkey" FOREIGN KEY (billing_document_id) REFERENCES billing_documents(id) ON DELETE CASCADE;

ALTER TABLE public."billing_document_items" ADD CONSTRAINT "billing_document_items_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."billing_document_items" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "billing_document_items_manager_all" ON public."billing_document_items" AS PERMISSIVE FOR ALL TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (EXISTS ( SELECT 1
   FROM billing_documents d
  WHERE ((d.id = billing_document_items.billing_document_id) AND (d.organization_id = current_user_org_id())))))) WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (EXISTS ( SELECT 1
   FROM billing_documents d
  WHERE ((d.id = billing_document_items.billing_document_id) AND (d.organization_id = current_user_org_id()))))));

CREATE POLICY "v11_billing_manager_delete" ON public."billing_document_items" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND current_user_feature_enabled('quotes'::text)));

CREATE POLICY "v11_billing_manager_insert" ON public."billing_document_items" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND current_user_feature_enabled('quotes'::text)));

CREATE POLICY "v11_billing_manager_update" ON public."billing_document_items" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND current_user_feature_enabled('quotes'::text))) WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND current_user_feature_enabled('quotes'::text)));

CREATE TRIGGER trg_protect_billing_items BEFORE INSERT OR DELETE OR UPDATE ON public.billing_document_items FOR EACH ROW EXECUTE FUNCTION protect_issued_billing_items();

CREATE TRIGGER trg_set_org_billing_document_items BEFORE INSERT ON public.billing_document_items FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."billing_documents" ADD CONSTRAINT "billing_documents_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."billing_documents" ADD CONSTRAINT "billing_documents_issued_by_fkey" FOREIGN KEY (issued_by) REFERENCES profiles(id);

ALTER TABLE public."billing_documents" ADD CONSTRAINT "billing_documents_milestone_id_fkey" FOREIGN KEY (milestone_id) REFERENCES billing_milestones(id);

ALTER TABLE public."billing_documents" ADD CONSTRAINT "billing_documents_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."billing_documents" ADD CONSTRAINT "billing_documents_quotation_id_fkey" FOREIGN KEY (quotation_id) REFERENCES quotations(id) ON DELETE CASCADE;

ALTER TABLE public."billing_documents" ADD CONSTRAINT "billing_documents_voided_by_fkey" FOREIGN KEY (voided_by) REFERENCES profiles(id);

ALTER TABLE public."billing_documents" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "billing_documents_manager_all" ON public."billing_documents" AS PERMISSIVE FOR ALL TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (EXISTS ( SELECT 1
   FROM billing_milestones m
  WHERE ((m.id = billing_documents.milestone_id) AND (m.quotation_id = billing_documents.quotation_id) AND (m.organization_id = current_user_org_id())))))) WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (EXISTS ( SELECT 1
   FROM billing_milestones m
  WHERE ((m.id = billing_documents.milestone_id) AND (m.quotation_id = billing_documents.quotation_id) AND (m.organization_id = current_user_org_id()))))));

CREATE POLICY "v11_billing_manager_delete" ON public."billing_documents" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND current_user_feature_enabled('quotes'::text)));

CREATE POLICY "v11_billing_manager_insert" ON public."billing_documents" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND current_user_feature_enabled('quotes'::text)));

CREATE POLICY "v11_billing_manager_update" ON public."billing_documents" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND current_user_feature_enabled('quotes'::text))) WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND current_user_feature_enabled('quotes'::text)));

CREATE TRIGGER trg_protect_issued_billing BEFORE DELETE OR UPDATE ON public.billing_documents FOR EACH ROW EXECUTE FUNCTION protect_issued_billing_document();

CREATE TRIGGER trg_set_org_billing_documents BEFORE INSERT ON public.billing_documents FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

CREATE TRIGGER zz_v11_billing_milestone_target BEFORE INSERT OR UPDATE OF milestone_id, quotation_id, organization_id ON public.billing_documents FOR EACH ROW EXECUTE FUNCTION v11_billing_milestone_target();

ALTER TABLE public."billing_milestones" ADD CONSTRAINT "billing_milestones_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."billing_milestones" ADD CONSTRAINT "billing_milestones_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."billing_milestones" ADD CONSTRAINT "billing_milestones_quotation_id_fkey" FOREIGN KEY (quotation_id) REFERENCES quotations(id) ON DELETE CASCADE;

ALTER TABLE public."billing_milestones" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "billing_milestones_manager_all" ON public."billing_milestones" AS PERMISSIVE FOR ALL TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (EXISTS ( SELECT 1
   FROM quotations q
  WHERE ((q.id = billing_milestones.quotation_id) AND (q.organization_id = current_user_org_id())))))) WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (EXISTS ( SELECT 1
   FROM quotations q
  WHERE ((q.id = billing_milestones.quotation_id) AND (q.organization_id = current_user_org_id()))))));

CREATE POLICY "v11_billing_manager_delete" ON public."billing_milestones" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND current_user_feature_enabled('quotes'::text)));

CREATE POLICY "v11_billing_manager_insert" ON public."billing_milestones" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND current_user_feature_enabled('quotes'::text)));

CREATE POLICY "v11_billing_manager_update" ON public."billing_milestones" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND current_user_feature_enabled('quotes'::text))) WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND current_user_feature_enabled('quotes'::text)));

CREATE TRIGGER trg_assert_billing_milestone_parent BEFORE INSERT ON public.billing_milestones FOR EACH ROW EXECUTE FUNCTION assert_billing_parent_accepted();

CREATE TRIGGER trg_set_org_billing_milestones BEFORE INSERT ON public.billing_milestones FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."change_order_items" ADD CONSTRAINT "change_order_items_change_order_id_fkey" FOREIGN KEY (change_order_id) REFERENCES change_orders(id) ON DELETE CASCADE;

ALTER TABLE public."change_order_items" ADD CONSTRAINT "change_order_items_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."change_order_items" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "change_order_items_manager_all" ON public."change_order_items" AS PERMISSIVE FOR ALL TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (EXISTS ( SELECT 1
   FROM change_orders q
  WHERE ((q.id = change_order_items.change_order_id) AND (q.organization_id = current_user_org_id())))))) WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (EXISTS ( SELECT 1
   FROM change_orders q
  WHERE ((q.id = change_order_items.change_order_id) AND (q.organization_id = current_user_org_id()))))));

CREATE TRIGGER trg_protect_change_order_items BEFORE INSERT OR DELETE OR UPDATE ON public.change_order_items FOR EACH ROW EXECUTE FUNCTION protect_accepted_change_order_items();

CREATE TRIGGER trg_recalc_co_on_items AFTER INSERT OR DELETE OR UPDATE ON public.change_order_items FOR EACH ROW EXECUTE FUNCTION trg_recalc_change_order_amounts();

CREATE TRIGGER trg_set_org_change_order_items BEFORE INSERT ON public.change_order_items FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."change_orders" ADD CONSTRAINT "change_orders_accepted_by_fkey" FOREIGN KEY (accepted_by) REFERENCES profiles(id);

ALTER TABLE public."change_orders" ADD CONSTRAINT "change_orders_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."change_orders" ADD CONSTRAINT "change_orders_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."change_orders" ADD CONSTRAINT "change_orders_quotation_id_fkey" FOREIGN KEY (quotation_id) REFERENCES quotations(id) ON DELETE CASCADE;

ALTER TABLE public."change_orders" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "change_orders_manager_all" ON public."change_orders" AS PERMISSIVE FOR ALL TO "authenticated" USING (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (EXISTS ( SELECT 1
   FROM quotations q
  WHERE ((q.id = change_orders.quotation_id) AND (q.organization_id = current_user_org_id())))))) WITH CHECK (((organization_id = current_user_org_id()) AND (current_user_role() = ANY (ARRAY['boss'::text, 'owner'::text, 'admin'::text])) AND (EXISTS ( SELECT 1
   FROM quotations q
  WHERE ((q.id = change_orders.quotation_id) AND (q.organization_id = current_user_org_id()))))));

CREATE TRIGGER trg_assert_co_parent_accepted BEFORE INSERT ON public.change_orders FOR EACH ROW EXECUTE FUNCTION assert_change_order_parent_accepted();

CREATE TRIGGER trg_set_org_change_orders BEFORE INSERT ON public.change_orders FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();
