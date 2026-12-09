-- Current production schema reference: 08_line.
-- Captured 2026-12-09 from PostgreSQL catalogs; schema only, no business rows.
-- NOT a migration. Do not execute on production or use standalone.
-- Dependencies (types, extensions, functions, grants, other schemas) are not yet fully captured.
-- A fresh-database replay and equivalence check are required before baseline adoption.

CREATE TABLE public."line_bind_codes" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "profile_id" uuid NOT NULL,
  "code" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "consumed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."line_event_leases" (
  "line_user_id" text NOT NULL,
  "token" uuid NOT NULL,
  "expires_at" timestamp with time zone NOT NULL
);

CREATE TABLE public."line_flow_drafts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "profile_id" uuid NOT NULL,
  "line_user_id" text NOT NULL,
  "flow_type" text NOT NULL,
  "flow_status" text DEFAULT 'collecting'::text NOT NULL,
  "current_step" text,
  "draft_payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "last_activity_at" timestamp with time zone DEFAULT now() NOT NULL,
  "paused_at" timestamp with time zone,
  "expires_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "cash_atomic_ready" boolean DEFAULT true NOT NULL,
  "cash_submission_result" jsonb,
  "cash_submission_batch_id" uuid
);

ALTER TABLE public."line_bind_codes" ADD CONSTRAINT "line_bind_codes_code_format" CHECK ((code ~ '^[A-Z0-9]{6}$'::text));

ALTER TABLE public."line_bind_codes" ADD CONSTRAINT "line_bind_codes_pkey" PRIMARY KEY (id);

CREATE UNIQUE INDEX line_bind_codes_code_active_uidx ON public.line_bind_codes USING btree (code) WHERE (consumed_at IS NULL);

CREATE INDEX line_bind_codes_profile_idx ON public.line_bind_codes USING btree (profile_id, created_at DESC);

ALTER TABLE public."line_event_leases" ADD CONSTRAINT "line_event_leases_pkey" PRIMARY KEY (line_user_id);

ALTER TABLE public."line_flow_drafts" ADD CONSTRAINT "line_flow_drafts_flow_status_check" CHECK ((flow_status = ANY (ARRAY['idle'::text, 'collecting'::text, 'awaiting_confirmation'::text, 'processing'::text, 'completed'::text, 'cancelled'::text, 'paused'::text, 'expired'::text])));

ALTER TABLE public."line_flow_drafts" ADD CONSTRAINT "line_flow_drafts_flow_type_check" CHECK ((flow_type = ANY (ARRAY['photo_upload'::text, 'todos'::text, 'attendance'::text, 'purchase'::text, 'location'::text])));

ALTER TABLE public."line_flow_drafts" ADD CONSTRAINT "line_flow_drafts_pkey" PRIMARY KEY (id);

CREATE UNIQUE INDEX line_cash_submission_batch_unique ON public.line_flow_drafts USING btree (cash_submission_batch_id) WHERE (cash_submission_batch_id IS NOT NULL);

CREATE UNIQUE INDEX line_flow_drafts_one_active_uidx ON public.line_flow_drafts USING btree (line_user_id) WHERE (flow_status = ANY (ARRAY['collecting'::text, 'awaiting_confirmation'::text, 'processing'::text, 'paused'::text]));

CREATE INDEX line_flow_drafts_org_idx ON public.line_flow_drafts USING btree (organization_id, flow_status);

CREATE INDEX line_flow_drafts_profile_idx ON public.line_flow_drafts USING btree (profile_id, updated_at DESC);

ALTER TABLE public."line_bind_codes" ADD CONSTRAINT "line_bind_codes_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."line_bind_codes" ADD CONSTRAINT "line_bind_codes_profile_id_fkey" FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE public."line_bind_codes" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "line_bind_codes_select_own" ON public."line_bind_codes" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((profile_id = auth.uid()));

ALTER TABLE public."line_event_leases" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."line_flow_drafts" ADD CONSTRAINT "line_flow_drafts_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."line_flow_drafts" ADD CONSTRAINT "line_flow_drafts_profile_id_fkey" FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE public."line_flow_drafts" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "line_flow_drafts_select_own" ON public."line_flow_drafts" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((organization_id = current_user_org_id()) AND (profile_id = auth.uid())));

CREATE TRIGGER trg_guard_line_draft_site_exists BEFORE INSERT OR UPDATE OF draft_payload, flow_status ON public.line_flow_drafts FOR EACH ROW EXECUTE FUNCTION private.guard_line_draft_site_exists();
