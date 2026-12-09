-- Current production schema reference: 07_notifications.
-- Captured 2026-12-09 from PostgreSQL catalogs; schema only, no business rows.
-- NOT a migration. Do not execute on production or use standalone.
-- Dependencies (types, extensions, functions, grants, other schemas) are not yet fully captured.
-- A fresh-database replay and equivalence check are required before baseline adoption.

CREATE TABLE public."notices" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "title" text NOT NULL,
  "detail" text DEFAULT ''::text NOT NULL,
  "status" text DEFAULT 'open'::text NOT NULL,
  "unread" boolean DEFAULT true NOT NULL,
  "href" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."org_announcement_dismissals" (
  "announcement_id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "dismissed_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."org_announcements" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "title" text NOT NULL,
  "body" text NOT NULL,
  "published_at" timestamp with time zone DEFAULT now() NOT NULL,
  "published_by" uuid NOT NULL,
  "withdrawn_at" timestamp with time zone
);

ALTER TABLE public."notices" ADD CONSTRAINT "notices_kind_check" CHECK ((kind = ANY (ARRAY['notice'::text, 'todo'::text])));

ALTER TABLE public."notices" ADD CONSTRAINT "notices_pkey" PRIMARY KEY (id);

ALTER TABLE public."org_announcement_dismissals" ADD CONSTRAINT "org_announcement_dismissals_pkey" PRIMARY KEY (announcement_id, user_id);

ALTER TABLE public."org_announcements" ADD CONSTRAINT "org_announcements_body_check" CHECK (((char_length(btrim(body)) >= 1) AND (char_length(btrim(body)) <= 5000)));

ALTER TABLE public."org_announcements" ADD CONSTRAINT "org_announcements_id_organization_id_key" UNIQUE (id, organization_id);

ALTER TABLE public."org_announcements" ADD CONSTRAINT "org_announcements_pkey" PRIMARY KEY (id);

ALTER TABLE public."org_announcements" ADD CONSTRAINT "org_announcements_title_check" CHECK (((char_length(btrim(title)) >= 1) AND (char_length(btrim(title)) <= 100)));

CREATE UNIQUE INDEX org_announcements_current ON public.org_announcements USING btree (organization_id) WHERE (withdrawn_at IS NULL);

ALTER TABLE public."notices" ADD CONSTRAINT "notices_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."notices" ADD CONSTRAINT "notices_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE public."notices" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "notices_own" ON public."notices" AS PERMISSIVE FOR ALL TO "authenticated" USING (((user_id = auth.uid()) AND (organization_id = current_user_org_id()))) WITH CHECK (((user_id = auth.uid()) AND (organization_id = current_user_org_id())));

CREATE TRIGGER trg_audit_own_todo_completion AFTER UPDATE OF status ON public.notices FOR EACH ROW EXECUTE FUNCTION audit_own_todo_completion();

CREATE TRIGGER trg_set_org_notices BEFORE INSERT ON public.notices FOR EACH ROW EXECUTE FUNCTION set_org_id_from_profile();

ALTER TABLE public."org_announcement_dismissals" ADD CONSTRAINT "org_announcement_dismissals_announcement_id_organization_i_fkey" FOREIGN KEY (announcement_id, organization_id) REFERENCES org_announcements(id, organization_id);

ALTER TABLE public."org_announcement_dismissals" ADD CONSTRAINT "org_announcement_dismissals_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE public."org_announcement_dismissals" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "announcement_dismissal_read" ON public."org_announcement_dismissals" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((organization_id = current_user_org_id()) AND (user_id = auth.uid())));

ALTER TABLE public."org_announcements" ADD CONSTRAINT "org_announcements_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id);

ALTER TABLE public."org_announcements" ADD CONSTRAINT "org_announcements_published_by_fkey" FOREIGN KEY (published_by) REFERENCES profiles(id);

ALTER TABLE public."org_announcements" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "announcement_read" ON public."org_announcements" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((organization_id = current_user_org_id()) AND ((withdrawn_at IS NULL) OR current_user_is_boss_like())));
